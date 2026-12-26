// ui/campaign_screen.js — Уровень 1: интерактивная карта ЛБЗ на тайлах OpenTopoMap
// (Житомирская, Киевская, Черниговская обл.), сектора по 3 полосам, доверие 0–100,
// очки победы и перенос состояния.

import {
  computeTrustTier,
  getAllowedActions,
  resolveNonCombatAction,
  resetCampaignState,
  detectSalients,
} from "../engine/campaign.js";
import { ensureCampaignEconomy, countSupplyNodes } from "../engine/campaign.js";
import { computeTurnIncome, DEFAULT_ECONOMY } from "../engine/economy.js";
import { createGeo25dCampaignView } from "./geo25d_campaign_view.js";

const OWNER_FILL = {
  zsu: "rgba(37, 99, 235, 0.30)",
  rf: "rgba(220, 38, 38, 0.28)",
  contested: "rgba(245, 158, 11, 0.34)",
};
const OWNER_FILL_HOVER = {
  zsu: "rgba(37, 99, 235, 0.44)",
  rf: "rgba(220, 38, 38, 0.42)",
  contested: "rgba(245, 158, 11, 0.48)",
};
const OWNER_STROKE = {
  zsu: "#1d4ed8",
  rf: "#b91c1c",
  contested: "#b45309",
};
const OWNER_LABEL = {
  zsu: "Контроль ЗСУ",
  rf: "Контроль РФ",
  contested: "Спорный сектор (бои)",
};
const LANE_NAMES = {
  left: "Левая полоса (Житомирщина — запад Киевщины)",
  center: "Центральная полоса (Киевщина — Гостомель/Ирпень)",
  right: "Правая полоса (Левый берег — Черниговщина)",
};

const TILE = 256;
const DEFAULT_BOUNDS = [28.1, 50.15, 33.1, 51.95]; // minLon, minLat, maxLon, maxLat
const MIN_ZOOM = 6.5;
const MAX_ZOOM = 11.5;
const TILE_MIN_Z = 6;
const TILE_MAX_Z = 12;

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// --- Web Mercator (мировые пиксели тайловой сетки 256·2^z) ---
function lonToWorldX(lon, z) {
  return ((lon + 180) / 360) * TILE * Math.pow(2, z);
}
function latToWorldY(lat, z) {
  const s = Math.sin((clamp(lat, -85.05, 85.05) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * Math.pow(2, z);
}

function pointInPolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export function initCampaignScreen({
  container,
  campaignData,
  getState,
  setState,
  onBackToMenu,
  onOpenMdmp,
  onOpenReference,
  onStartTutorial,
  onLaunchDirectScenario,
  missions = [],
  onPlanMission,
}) {
  let selectedSectorId = "hostomel_bucha_irpin";
  let statusNotice = "";

  // Состояние вида карты сохраняется между перерисовками панелей.
  const view = { lon: 30.6, lat: 51.05, zoom: 8, fitted: false, userMoved: false };
  const tiles = new Map();
  let hoverSectorId = null;
  let map = null; // { canvas, ctx, wrap, w, h, dpr, ro, sectorShapes, labelBoxes }
  let rafId = 0;
  let mapMode = "25d";
  let geo25d = null;
  let selectedHexInfo = null;
  let shellMounted = false;
  let activeSheet = null; // null | "sector" | "battles" | "hq"
  let legendOpen = false;

  const dataSectorById = new Map((campaignData.sectors || []).map((s) => [s.id, s]));

  // Геометрия сектора: geoPolygon из данных; запасной вариант — перевод старых svg-координат.
  function sectorGeoPolygon(sec) {
    const src = dataSectorById.get(sec.id) || sec;
    if (Array.isArray(src.geoPolygon) && src.geoPolygon.length >= 3) return src.geoPolygon;
    const b = campaignData.bounds;
    const vb = campaignData.viewBox || { width: 960, height: 560 };
    return (src.polygon || []).map(([x, y]) => [
      b.minLon + (x / vb.width) * (b.maxLon - b.minLon),
      b.maxLat - (y / vb.height) * (b.maxLat - b.minLat),
    ]);
  }
  function sectorLabelGeo(sec) {
    const src = dataSectorById.get(sec.id) || sec;
    if (Array.isArray(src.labelGeo)) return src.labelGeo;
    const poly = sectorGeoPolygon(sec);
    const lon = poly.reduce((a, p) => a + p[0], 0) / poly.length;
    const lat = poly.reduce((a, p) => a + p[1], 0) / poly.length;
    return [lon, lat];
  }
  function flotSegments() {
    const f = campaignData.flot || {};
    if (Array.isArray(f.geoSegments) && f.geoSegments.length) return f.geoSegments;
    return Array.isArray(f.geo) ? [f.geo] : [];
  }

  function open() {
    container.classList.add("open");
    container.setAttribute("aria-hidden", "false");
    render();
  }

  function destroyGeo25d() {
    if (geo25d) {
      geo25d.dispose();
      geo25d = null;
    }
    if (window.__campGeo25d) window.__campGeo25d = null;
  }

  function close() {
    container.classList.remove("open");
    container.setAttribute("aria-hidden", "true");
    destroyMap();
    destroyGeo25d();
    shellMounted = false;
    activeSheet = null;
    legendOpen = false;
    container.innerHTML = "";
  }

  function destroyMap() {
    if (map && map.ro) map.ro.disconnect();
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    map = null;
  }

  // ---------- Тайлы ----------
  function tile(z, x, y) {
    const key = z + "/" + x + "/" + y;
    let t = tiles.get(key);
    if (t) return t;
    const img = new Image();
    t = { img, ok: false, failed: false, fallback: false };
    img.onload = () => {
      t.ok = true;
      scheduleDraw();
    };
    img.onerror = () => {
      if (!t.fallback) {
        t.fallback = true;
        img.src = "https://tile.openstreetmap.org/" + z + "/" + x + "/" + y + ".png";
      } else {
        t.failed = true;
        scheduleDraw();
      }
    };
    const sub = "abc"[(x + y) % 3];
    img.src = "https://" + sub + ".tile.opentopomap.org/" + z + "/" + x + "/" + y + ".png";
    tiles.set(key, t);
    if (tiles.size > 600) {
      for (const k of tiles.keys()) {
        if (tiles.size <= 450) break;
        tiles.delete(k);
      }
    }
    return t;
  }

  function drawGridFallback(ctx, w, h) {
    ctx.fillStyle = "#e9e1cc";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "rgba(120, 100, 70, 0.22)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 40) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
    }
    for (let y = 0; y <= h; y += 40) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
    }
    ctx.stroke();
  }

  function drawTiles(ctx, w, h, left, top) {
    const z = clamp(Math.floor(view.zoom), TILE_MIN_Z, TILE_MAX_Z);
    const k = Math.pow(2, view.zoom - z); // масштаб тайлов уровня z на экране
    const size = TILE * k;
    const n = Math.pow(2, z);
    const l = left / k;
    const t = top / k;
    const x0 = Math.floor(l / TILE);
    const x1 = Math.floor((l + w / k) / TILE);
    const y0 = Math.floor(t / TILE);
    const y1 = Math.floor((t + h / k) / TILE);
    let want = 0;
    let have = 0;
    let failed = 0;
    for (let ty = y0; ty <= y1; ty++) {
      if (ty < 0 || ty >= n) continue;
      for (let tx = x0; tx <= x1; tx++) {
        want++;
        const wx = ((tx % n) + n) % n;
        const tl = tile(z, wx, ty);
        const dx = tx * size - left;
        const dy = ty * size - top;
        if (tl.ok) {
          have++;
          ctx.drawImage(tl.img, dx, dy, size + 0.6, size + 0.6);
        } else {
          if (tl.failed) failed++;
          if (z > TILE_MIN_Z) {
            // Пока тайл грузится — увеличенный родительский тайл, если он уже есть.
            const parent = tiles.get(z - 1 + "/" + (wx >> 1) + "/" + (ty >> 1));
            if (parent && parent.ok) {
              const sx = (wx & 1) * (TILE / 2);
              const sy = (ty & 1) * (TILE / 2);
              ctx.drawImage(parent.img, sx, sy, TILE / 2, TILE / 2, dx, dy, size + 0.6, size + 0.6);
            }
          }
        }
      }
    }
    window.__campTiles = { z, want, have, failed };
  }

  // ---------- Отрисовка ----------
  function scheduleDraw() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      draw();
    });
  }

  function fitView(w, h) {
    const b = (campaignData.mapView && campaignData.mapView.bounds) || DEFAULT_BOUNDS;
    const [minLon, minLat, maxLon, maxLat] = b;
    const padX = w < 520 ? 10 : 26;
    const padTop = 34;
    const padBottom = 18;
    const x0 = lonToWorldX(minLon, 0);
    const x1 = lonToWorldX(maxLon, 0);
    const y0 = latToWorldY(maxLat, 0);
    const y1 = latToWorldY(minLat, 0);
    const zx = Math.log2(Math.max(50, w - padX * 2) / (x1 - x0));
    const zy = Math.log2(Math.max(50, h - padTop - padBottom) / (y1 - y0));
    view.zoom = clamp(Math.min(zx, zy), MIN_ZOOM, MAX_ZOOM);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2 + (padBottom - padTop) / 2 / Math.pow(2, view.zoom);
    view.lon = (cx / TILE) * 360 - 180;
    const yy = Math.PI - (2 * Math.PI * cy) / TILE;
    view.lat = (180 / Math.PI) * Math.atan(Math.sinh(yy));
    view.fitted = true;
  }

  function resizeCanvas() {
    if (!map) return;
    const rect = map.wrap.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (w === map.w && h === map.h && dpr === map.dpr) return;
    map.w = w;
    map.h = h;
    map.dpr = dpr;
    map.canvas.width = Math.round(w * dpr);
    map.canvas.height = Math.round(h * dpr);
    if (!view.fitted || !view.userMoved) fitView(w, h);
    draw();
  }

  function draw() {
    if (!map || !map.canvas.isConnected) return;
    const { ctx, w, h, dpr } = map;
    if (!w || !h) return;
    const state = getState();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawGridFallback(ctx, w, h);

    const z = view.zoom;
    const cxw = lonToWorldX(view.lon, z);
    const cyw = latToWorldY(view.lat, z);
    const left = cxw - w / 2;
    const top = cyw - h / 2;
    const proj = (lon, lat) => [lonToWorldX(lon, z) - left, latToWorldY(lat, z) - top];

    drawTiles(ctx, w, h, left, top);

    // Сектора
    const shapes = [];
    for (const sec of state.sectors) {
      const pts = sectorGeoPolygon(sec).map(([lon, lat]) => proj(lon, lat));
      shapes.push({ id: sec.id, pts });
      const isSel = sec.id === selectedSectorId;
      const isHover = sec.id === hoverSectorId;
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = isHover
        ? OWNER_FILL_HOVER[sec.owner] || OWNER_FILL_HOVER.contested
        : OWNER_FILL[sec.owner] || OWNER_FILL.contested;
      ctx.fill();
      ctx.lineJoin = "round";
      ctx.strokeStyle = isSel ? "#fbbf24" : OWNER_STROKE[sec.owner] || "#374151";
      ctx.lineWidth = isSel ? 3.5 : isHover ? 2.6 : 1.6;
      ctx.stroke();
      if (isSel) {
        ctx.strokeStyle = "rgba(120, 53, 15, 0.9)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    map.sectorShapes = shapes;

    // Историческая ЛБЗ марта 2022 (архив DeepStateMap)
    for (const seg of flotSegments()) {
      if (!seg || seg.length < 2) continue;
      const pts = seg.map(([lon, lat]) => proj(lon, lat));
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.setLineDash([]);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = 6;
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      ctx.strokeStyle = "#7f1d1d";
      ctx.lineWidth = 3.2;
      ctx.setLineDash([11, 6]);
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Ориентиры — точки; подписи населённых пунктов даёт сама топооснова.
    for (const lm of campaignData.landmarks || []) {
      if (typeof lm.lon !== "number" || typeof lm.lat !== "number") continue;
      if (lm.kind !== "city" && lm.kind !== "airfield") continue;
      const [x, y] = proj(lm.lon, lm.lat);
      if (x < -10 || y < -10 || x > w + 10 || y > h + 10) continue;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = lm.kind === "airfield" ? "#b91c1c" : "#1f2937";
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    }

    drawSectorLabels(ctx, w, h, state, proj);
    drawLaneLabels(ctx, w);
  }

  function drawLaneLabels(ctx, w) {
    const narrow = w < 560;
    const labels = narrow
      ? ["← ЛЕВАЯ", "ЦЕНТР", "ПРАВАЯ →"]
      : ["← ЛЕВАЯ (Житомирщина)", "ЦЕНТР (Киев — Гостомель)", "ПРАВАЯ (Черниговщина) →"];
    ctx.font = (narrow ? "700 10px" : "700 11.5px") + " system-ui, sans-serif";
    ctx.textBaseline = "middle";
    const xs = [w * 0.17, w * 0.5, w * 0.83];
    labels.forEach((txt, i) => {
      const tw = ctx.measureText(txt).width;
      const x = clamp(xs[i], tw / 2 + 6, w - tw / 2 - 6);
      roundRect(ctx, x - tw / 2 - 6, 5, tw + 12, 19, 9);
      ctx.fillStyle = "rgba(255, 253, 245, 0.82)";
      ctx.fill();
      ctx.fillStyle = i === 1 ? "#1e3a8a" : "#374151";
      ctx.textAlign = "center";
      ctx.fillText(txt, x, 15);
    });
    ctx.textAlign = "left";
  }

  function drawSectorLabels(ctx, w, h, state, proj) {
    const narrow = w < 560;
    const nameFont = (narrow ? "700 10px" : "700 11px") + " system-ui, sans-serif";
    const subFont = (narrow ? "600 9px" : "600 9.5px") + " system-ui, sans-serif";
    const boxes = [];
    for (const sec of state.sectors) {
      const shortName = sec.name.split("(")[0].trim();
      const sub = "ОП " + sec.importance + (sec.vpClaimed ? " ✓" : "") + " · Разв. " + sec.intelLevel + "/2";
      ctx.font = nameFont;
      const w1 = ctx.measureText(shortName).width;
      ctx.font = subFont;
      const w2 = ctx.measureText(sub).width;
      const bw = Math.ceil(Math.max(w1, w2) + (narrow ? 12 : 16));
      const bh = narrow ? 28 : 31;
      const [ax, ay] = proj(...sectorLabelGeo(sec));
      boxes.push({ id: sec.id, sec, shortName, sub, bw, bh, ax, ay, x: ax - bw / 2, y: ay - bh / 2 });
    }

    // Разведение подписей: минимальный сдвиг по оси наименьшего перекрытия.
    const gap = 4;
    for (let iter = 0; iter < 40; iter++) {
      let moved = false;
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i];
          const b = boxes[j];
          const ox = (a.bw + b.bw) / 2 + gap - Math.abs(a.x + a.bw / 2 - (b.x + b.bw / 2));
          const oy = (a.bh + b.bh) / 2 + gap - Math.abs(a.y + a.bh / 2 - (b.y + b.bh / 2));
          if (ox <= 0 || oy <= 0) continue;
          moved = true;
          if (oy <= ox) {
            const dir = a.y + a.bh / 2 <= b.y + b.bh / 2 ? -1 : 1;
            a.y += (dir * oy) / 2;
            b.y -= (dir * oy) / 2;
          } else {
            const dir = a.x + a.bw / 2 <= b.x + b.bw / 2 ? -1 : 1;
            a.x += (dir * ox) / 2;
            b.x -= (dir * ox) / 2;
          }
        }
      }
      for (const b of boxes) {
        b.x = clamp(b.x, 3, Math.max(3, w - b.bw - 3));
        b.y = clamp(b.y, 28, Math.max(28, h - b.bh - 3));
      }
      if (!moved) break;
    }

    for (const b of boxes) {
      const sec = b.sec;
      const isSel = sec.id === selectedSectorId;
      const stroke = OWNER_STROKE[sec.owner] || "#374151";
      const cx = b.x + b.bw / 2;
      const cy = b.y + b.bh / 2;
      if (Math.hypot(cx - b.ax, cy - b.ay) > Math.max(b.bw, b.bh) * 0.55) {
        ctx.beginPath();
        ctx.moveTo(b.ax, b.ay);
        ctx.lineTo(cx, cy);
        ctx.strokeStyle = "rgba(31, 41, 55, 0.6)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.25)";
      ctx.shadowBlur = 3;
      ctx.shadowOffsetY = 1;
      roundRect(ctx, b.x, b.y, b.bw, b.bh, 6);
      ctx.fillStyle = isSel ? "rgba(255, 251, 235, 0.96)" : "rgba(255, 253, 245, 0.9)";
      ctx.fill();
      ctx.restore();
      roundRect(ctx, b.x, b.y, b.bw, b.bh, 6);
      ctx.strokeStyle = isSel ? "#d97706" : stroke;
      ctx.lineWidth = isSel ? 2.4 : 1.2;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = nameFont;
      ctx.fillStyle = "#111827";
      ctx.fillText(b.shortName, cx, b.y + b.bh * 0.34);
      ctx.font = subFont;
      ctx.fillStyle = "#374151";
      ctx.fillText(b.sub, cx, b.y + b.bh * 0.72);
      if (sec.salientVulnerable) {
        const bx = b.x + b.bw - 2;
        const by = b.y + 1;
        ctx.beginPath();
        ctx.arc(bx, by, 8, 0, Math.PI * 2);
        ctx.fillStyle = "#dc2626";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#fff";
        ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.font = "800 11px system-ui, sans-serif";
        ctx.fillText("!", bx, by + 0.5);
      }
    }
    ctx.textAlign = "left";
    map.labelBoxes = boxes.map((b) => ({ id: b.id, x: b.x, y: b.y, w: b.bw, h: b.bh }));
    window.__campLabels = map.labelBoxes;
  }

  // ---------- Взаимодействие ----------
  function localPoint(ev) {
    const r = map.canvas.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
  }

  function screenToWorld(sx, sy) {
    const z = view.zoom;
    return [lonToWorldX(view.lon, z) + sx - map.w / 2, latToWorldY(view.lat, z) + sy - map.h / 2];
  }

  function setCenterFromWorld(wx, wy) {
    const z = view.zoom;
    const scale = TILE * Math.pow(2, z);
    view.lon = (wx / scale) * 360 - 180;
    const yy = Math.PI * (1 - (2 * wy) / scale);
    view.lat = clamp((180 / Math.PI) * Math.atan(Math.sinh(yy)), -80, 84);
  }

  function panByPx(dx, dy) {
    const z = view.zoom;
    const wx = lonToWorldX(view.lon, z) - dx;
    const wy = latToWorldY(view.lat, z) - dy;
    setCenterFromWorld(wx, wy);
    view.userMoved = true;
    scheduleDraw();
  }

  function zoomAt(nz, sx, sy) {
    nz = clamp(nz, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(nz - view.zoom) < 1e-4) return;
    const [wx, wy] = screenToWorld(sx, sy);
    const k = Math.pow(2, nz - view.zoom);
    const nwx = wx * k - sx + map.w / 2;
    const nwy = wy * k - sy + map.h / 2;
    view.zoom = nz;
    setCenterFromWorld(nwx, nwy);
    view.userMoved = true;
    scheduleDraw();
  }

  function sectorAt(sx, sy) {
    if (!map || !map.sectorShapes) return null;
    for (const b of map.labelBoxes || []) {
      if (sx >= b.x && sx <= b.x + b.w && sy >= b.y && sy <= b.y + b.h) return b.id;
    }
    for (const s of map.sectorShapes) {
      if (pointInPolygon(sx, sy, s.pts)) return s.id;
    }
    return null;
  }

  function selectSector(id) {
    if (!id) return;
    selectedSectorId = id;
    statusNotice = "";
    activeSheet = "sector";
    render();
  }

  function attachMap() {
    destroyMap();
    const wrap = container.querySelector("#campMapWrap");
    const canvas = container.querySelector("#campMapCanvas");
    if (!wrap || !canvas) return;
    map = { canvas, ctx: canvas.getContext("2d"), wrap, w: 0, h: 0, dpr: 1, ro: null, sectorShapes: null, labelBoxes: null };
    if (typeof ResizeObserver !== "undefined") {
      map.ro = new ResizeObserver(() => resizeCanvas());
      map.ro.observe(wrap);
    }
    resizeCanvas();
    if (!map || !map.w || map.w < 2) requestAnimationFrame(() => resizeCanvas());

    const pointers = new Map();
    let gesture = null;

    const pinchInfo = () => {
      const pts = [...pointers.values()];
      const mx = (pts[0].x + pts[1].x) / 2;
      const my = (pts[0].y + pts[1].y) / 2;
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      return { mx, my, dist };
    };

    canvas.addEventListener("pointerdown", (ev) => {
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      if (canvas.setPointerCapture) canvas.setPointerCapture(ev.pointerId);
      const [x, y] = localPoint(ev);
      pointers.set(ev.pointerId, { x, y });
      if (pointers.size === 1) {
        gesture = { kind: "pan", moved: false, startX: x, startY: y, lastX: x, lastY: y, touch: ev.pointerType !== "mouse" };
        canvas.classList.add("dragging");
      } else if (pointers.size === 2) {
        const p = pinchInfo();
        gesture = { kind: "pinch", moved: true, dist: p.dist, mx: p.mx, my: p.my };
      }
      ev.preventDefault();
    });

    canvas.addEventListener("pointermove", (ev) => {
      if (!map) return;
      const [x, y] = localPoint(ev);
      if (!pointers.has(ev.pointerId)) {
        if (ev.pointerType === "mouse") {
          const id = sectorAt(x, y);
          canvas.style.cursor = id ? "pointer" : "grab";
          if (id !== hoverSectorId) {
            hoverSectorId = id;
            scheduleDraw();
          }
        }
        return;
      }
      pointers.set(ev.pointerId, { x, y });
      if (!gesture) return;
      if (gesture.kind === "pinch" && pointers.size >= 2) {
        const p = pinchInfo();
        panByPx(p.mx - gesture.mx, p.my - gesture.my);
        zoomAt(view.zoom + Math.log2(p.dist / gesture.dist), p.mx, p.my);
        gesture.dist = p.dist;
        gesture.mx = p.mx;
        gesture.my = p.my;
        return;
      }
      if (gesture.kind === "pan") {
        const threshold = gesture.touch ? 10 : 8;
        if (!gesture.moved && Math.hypot(x - gesture.startX, y - gesture.startY) >= threshold) gesture.moved = true;
        if (gesture.moved) panByPx(x - gesture.lastX, y - gesture.lastY);
        gesture.lastX = x;
        gesture.lastY = y;
      }
    });

    const endPointer = (ev, cancelled) => {
      if (!pointers.has(ev.pointerId)) return;
      const [x, y] = localPoint(ev);
      pointers.delete(ev.pointerId);
      if (gesture && gesture.kind === "pan" && !gesture.moved && !cancelled && pointers.size === 0) {
        selectSector(sectorAt(x, y));
        return;
      }
      if (pointers.size === 1) {
        const [p] = [...pointers.values()];
        gesture = { kind: "pan", moved: true, startX: p.x, startY: p.y, lastX: p.x, lastY: p.y, touch: true };
      } else if (pointers.size === 0) {
        gesture = null;
        canvas.classList.remove("dragging");
      }
    };
    canvas.addEventListener("pointerup", (ev) => endPointer(ev, false));
    canvas.addEventListener("pointercancel", (ev) => endPointer(ev, true));
    canvas.addEventListener("pointerleave", (ev) => {
      if (ev.pointerType === "mouse" && hoverSectorId) {
        hoverSectorId = null;
        scheduleDraw();
      }
    });
    canvas.addEventListener(
      "wheel",
      (ev) => {
        ev.preventDefault();
        if (!map) return;
        const [x, y] = localPoint(ev);
        const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 100 : 1;
        const dz = clamp((-ev.deltaY * unit) / 400, -0.8, 0.8);
        zoomAt(view.zoom + dz, x, y);
      },
      { passive: false }
    );
    canvas.addEventListener("dblclick", (ev) => {
      if (!map) return;
      const [x, y] = localPoint(ev);
      zoomAt(view.zoom + 0.8, x, y);
    });

  }

  function setSheet(next) {
    activeSheet = next || null;
    if (activeSheet) legendOpen = false;
    updatePanels();
  }

  function focusSectorOnMap(sectorId, openDrawer = true) {
    if (!sectorId) return;
    selectedSectorId = sectorId;
    statusNotice = "";
    if (mapMode === "25d" && geo25d) {
      geo25d.focusSector(sectorId);
    } else if (map) {
      const sec = (getState().sectors || []).find((s) => s.id === sectorId);
      if (sec) {
        const [lon, lat] = sectorLabelGeo(sec);
        view.lon = lon;
        view.lat = lat;
        view.zoom = Math.max(view.zoom, 8.6);
        view.userMoved = true;
        scheduleDraw();
      }
    }
    if (openDrawer) activeSheet = "sector";
    updatePanels();
  }

  function syncMapModeUi() {
    const is25d = mapMode === "25d";
    const host25d = container.querySelector("#campMap25dHost");
    const canvas2d = container.querySelector("#campMapCanvas");
    const attr2d = container.querySelector(".camp-map-attr");
    const btnMode = container.querySelector("#campToggle25d");
    const btnAngle = container.querySelector("#campCamAngle");

    if (host25d) host25d.style.display = is25d ? "block" : "none";
    if (canvas2d) canvas2d.style.display = is25d ? "none" : "block";
    if (attr2d) attr2d.style.display = is25d ? "none" : "block";
    if (btnMode) {
      btnMode.textContent = is25d ? "2D" : "2.5D";
      btnMode.title = is25d ? "Переключить на 2D-карту" : "Переключить на 2.5D-рельеф";
      btnMode.classList.toggle("active", is25d);
    }
    if (btnAngle) {
      btnAngle.style.display = is25d ? "flex" : "none";
      const isTop = geo25d && geo25d.getPreset() === "top";
      btnAngle.textContent = isTop ? "2.5D" : "Сверху";
      btnAngle.classList.toggle("active", !!isTop);
    }
  }

  async function ensureGeo25dReady() {
    const host = container.querySelector("#campMap25dHost");
    if (!host) return;
    if (!geo25d) {
      geo25d = createGeo25dCampaignView(host, {
        onSectorSelect(secId) {
          if (!secId) return;
          selectedSectorId = secId;
          statusNotice = "";
          activeSheet = "sector";
          legendOpen = false;
          updatePanels();
        },
        onHexSelect(info) {
          selectedHexInfo = info;
          if (activeSheet === "sector") updatePanels();
        },
      });
      window.__campGeo25d = geo25d;
    }
    geo25d.setActive(true);
    await geo25d.init();
    if (geo25d) {
      geo25d.syncCampaignState(getState(), selectedSectorId);
      syncMapModeUi();
    }
  }

  function setMapMode(next) {
    const target = next === "2d" ? "2d" : "25d";
    mapMode = target;
    if (target === "25d") {
      destroyMap();
      syncMapModeUi();
      ensureGeo25dReady();
    } else {
      if (geo25d) geo25d.setActive(false);
      syncMapModeUi();
      attachMap();
      scheduleDraw();
    }
  }

  const missionList = Array.isArray(missions) ? missions : [];

  function planMission(missionId) {
    const m = missionList.find((x) => x.id === missionId);
    if (!m) return;
    close();
    if (onPlanMission) onPlanMission(m);
    else if (onOpenMdmp) onOpenMdmp(m.sectorId || selectedSectorId, "defend", { scenarioId: m.id, mission: m });
  }

  function planSector(sectorId, missionType) {
    const sec = (campaignData.sectors || []).find((x) => x.id === sectorId);
    const scenId = sec && sec.scenarioId;
    const m = missionList.find((x) => x.id === scenId) || null;
    close();
    if (onPlanMission) onPlanMission(m, { sectorId, missionType, scenarioId: scenId });
    else if (onOpenMdmp) onOpenMdmp(sectorId, missionType, { scenarioId: scenId, mission: m });
  }

  function renderMissionListHtml() {
    if (!missionList.length) return '<p class="camp-sheet-muted">Нет доступных миссий.</p>';
    return missionList.map((m) => {
      const isTut = m.category === "tutorial";
      const diffCls = isTut ? "tutorial" : (m.difficulty === "hard" ? "hard" : "medium");
      const secName = (campaignData.sectors || []).find((s) => s.id === m.sectorId)?.name || "";
      return `<article class="tvd-battle-item ${isTut ? "tutorial" : ""}" data-mission-card="${esc(m.id)}">
        <div class="tvd-battle-item-top">
          <div class="tvd-battle-item-title">${isTut ? "🎓 " : "⚔ "}${esc(m.shortTitle || m.title)}</div>
          <span class="tvd-diff-pill ${diffCls}">${esc(m.difficultyLabel || "")}</span>
        </div>
        <div class="tvd-battle-item-meta">${esc(m.scaleLabel || "")}${secName ? " · " + esc(secName.split("(")[0].trim()) : ""}</div>
        <p class="tvd-battle-item-desc">${esc(m.summary || "")}</p>
        <div class="tvd-battle-item-actions">
          ${m.sectorId ? `<button type="button" class="tvd-sheet-btn ghost" data-focus-sector="${esc(m.sectorId)}">На карте</button>` : ""}
          <button type="button" class="tvd-sheet-btn primary" data-plan-mission="${esc(m.id)}">Планировать →</button>
        </div>
      </article>`;
    }).join("");
  }

  function renderSectorSheetHtml(state, selSector) {
    if (!selSector) return "";
    const allowed = getAllowedActions(state, selSector.id);
    const combatActions = allowed.actions.filter((a) => !a.nonCombat);
    const nonCombatActions = allowed.actions.filter((a) => a.nonCombat);
    const primaryCombat = combatActions[0] || null;
    const secondaryCombat = combatActions.slice(1);
    const secData = dataSectorById.get(selSector.id) || selSector;
    const linkedMission = secData.scenarioId ? missionList.find((m) => m.id === secData.scenarioId) : null;
    const sectorMissions = missionList.filter((m) => m.sectorId === selSector.id && (!linkedMission || m.id !== linkedMission.id));

    const hexBit = selectedHexInfo && selectedHexInfo.sector?.id === selSector.id
      ? `<span class="tvd-meta-tag">Гекс [${selectedHexInfo.col},${selectedHexInfo.row}] · ${selectedHexInfo.elevM} м</span>`
      : "";

    return `
      <div class="tvd-sheet-head">
        <div>
          <span class="tvd-sheet-kicker">${esc(selSector.oblast || "Северный ТВД")}</span>
          <h3>${esc(selSector.name)}</h3>
        </div>
        <button type="button" class="tvd-sheet-close" id="campSheetClose" aria-label="Закрыть">×</button>
      </div>

      ${statusNotice ? `<div class="tvd-notice">${esc(statusNotice)}</div>` : ""}

      <div class="tvd-meta-row">
        <span class="tvd-meta-tag ${esc(selSector.owner)}">${esc(OWNER_LABEL[selSector.owner] || selSector.owner)}</span>
        <span class="tvd-meta-tag">ОП ${selSector.importance}${selSector.vpClaimed ? " ✓" : ""}</span>
        <span class="tvd-meta-tag">Разведка ${selSector.intelLevel}/2</span>
        ${hexBit}
      </div>

      ${selSector.salientVulnerable
        ? '<div class="tvd-salient-alert">⚠ Опасность флангового охвата: соседние сектора под контролем РФ.</div>'
        : ""}

      <div class="tvd-brief-grid">
        <div><span>Местность</span><b>${esc(selSector.terrainTag || "—")}</b></div>
        <div><span>Противник</span><b>${esc(selSector.enemyStrengthEst || "—")}</b></div>
      </div>

      ${linkedMission ? `
        <div class="tvd-linked-mission">
          <div class="tvd-linked-label">Исторический бой сектора</div>
          <div class="tvd-linked-title">⚔ ${esc(linkedMission.shortTitle || linkedMission.title)}</div>
          <div class="tvd-linked-sub">${esc(linkedMission.scaleLabel || "")} · ${esc(linkedMission.date || "")}</div>
        </div>
      ` : ""}

      <div class="tvd-sheet-actions">
        ${primaryCombat ? `
          <button type="button" class="tvd-sheet-btn primary wide" data-act="${esc(primaryCombat.type)}" data-noncombat="0">
            <span>⚔ Планировать бой · ${esc(String(primaryCombat.label || "").split(" (")[0])} →</span>
            <small>${esc(primaryCombat.desc)}</small>
          </button>
        ` : ""}

        ${secondaryCombat.length || nonCombatActions.length ? `
          <div class="tvd-sheet-subactions">
            ${secondaryCombat.map((a) => `
              <button type="button" class="tvd-sheet-btn" data-act="${esc(a.type)}" data-noncombat="0">
                <span>${esc(a.label)}</span>
                <small>${esc(a.desc)}</small>
              </button>
            `).join("")}
            ${nonCombatActions.map((a) => `
              <button type="button" class="tvd-sheet-btn ghost" data-act="${esc(a.type)}" data-noncombat="1">
                <span>${esc(a.label)}</span>
                <small>${esc(a.desc)}</small>
              </button>
            `).join("")}
          </div>
        ` : ""}

        ${sectorMissions.length ? `
          <div class="tvd-extra-missions">
            ${sectorMissions.map((m) => `
              <button type="button" class="tvd-sheet-btn ghost" data-plan-mission="${esc(m.id)}">
                ${m.category === "tutorial" ? "🎓 " : "⚔ "}${esc(m.shortTitle || m.title)} →
              </button>
            `).join("")}
          </div>
        ` : ""}
      </div>
    `;
  }

  function renderEconomyLedgerHtml(state) {
    ensureCampaignEconomy(state);
    const econ = state.economy;
    const side = state.playerSide || "zsu";
    const es = econ.sides[side] || { supplyPoints: 0 };
    const nodes = countSupplyNodes(state, side);
    const inc = computeTurnIncome(nodes, DEFAULT_ECONOMY);
    const catRu = {
      turn_income: "Доход за ход", node_bonus: "Узлы снабжения", purchase: "Покупка", ammo: "Боеприпасы",
      fuel: "Топливо", evacuate: "Эвакуация", repair: "Ремонт", replacement: "Замена техники",
    };
    const rows = (econ.ledger || []).filter((e) => e.side === side).slice().reverse();
    const enemy = side === "zsu" ? "rf" : "zsu";
    const enemyEs = econ.sides[enemy] || { supplyPoints: 0 };
    const rowsHtml = rows.length ? rows.map((e) => `
            <div class="tvd-econ-row ${e.type}">
              <span class="t">Ход ${e.turn}</span>
              <span class="c">${esc(e.label || catRu[e.category] || e.category)}</span>
              <span class="a">${e.type === "income" ? "+" : "−"}${e.amount}</span>
              <span class="b">${e.balanceAfter}</span>
            </div>`).join("") : '<div class="tvd-econ-empty">Записей пока нет</div>';
    return `
      <section class="tvd-econ" aria-label="Журнал доходов и расходов (ОС)">
        <div class="tvd-econ-head"><b>Журнал доходов и расходов (ОС)</b><span class="tvd-econ-tag">допущение</span></div>
        <div class="tvd-econ-stats">
          <div class="tvd-econ-stat os"><span>Очки снабжения (ОС)</span><b>${es.supplyPoints}</b></div>
          <div class="tvd-econ-stat op"><span>Очки победы (ОП)</span><b>${state.vp}</b></div>
        </div>
        <div class="tvd-econ-income">Доход за ход: <b>${inc.base}</b> + узлы <b>${nodes}</b> × 20 = <b>+${inc.nodeBonus}</b> (не более +60) → <b>${inc.total} ОС</b></div>
        <div class="tvd-econ-income muted">Противник (${enemy === "rf" ? "РФ" : "ЗСУ"}): ${enemyEs.supplyPoints} ОС · правила и доход одинаковы для обеих сторон</div>
        <div class="tvd-econ-ledger" tabindex="0">${rowsHtml}</div>
      </section>`;
  }

  function renderHqSheetHtml(state) {
    const tier = computeTrustTier(state.trust);
    const co = state.carryOver;
    const trustPct = clamp(state.trust, 0, 100);
    return `
      <div class="tvd-sheet-head">
        <div>
          <span class="tvd-sheet-kicker">Штаб операции · Фаза ${state.phase || 1}</span>
          <h3>Состояние кампании</h3>
        </div>
        <button type="button" class="tvd-sheet-close" id="campSheetClose" aria-label="Закрыть">×</button>
      </div>

      <div class="tvd-hq-stats">
        <div class="tvd-hq-stat"><span>Ход</span><b>${state.turn}</b></div>
        <div class="tvd-hq-stat"><span>Очки победы</span><b>${state.vp}</b></div>
        <div class="tvd-hq-stat"><span>Доверие</span><b>${state.trust}/100</b></div>
      </div>

      <div class="tvd-trust-card">
        <div class="tvd-trust-row">
          <span>Доверие командования</span>
          <b>${esc(tier.label)}</b>
        </div>
        <div class="tvd-trust-track"><div class="tvd-trust-fill" style="width:${trustPct}%"></div></div>
        <div class="tvd-trust-benefits">
          <span>ОВгП: +${tier.fireSupportRequests}</span>
          <span>Приданные: до ${tier.attachmentsAllowed}</span>
          <span>Свобода: ${esc(tier.commandFreedomLabel)}</span>
        </div>
      </div>

      ${renderEconomyLedgerHtml(state)}

      <div class="tvd-co-grid">
        <div class="tvd-co-cell"><span>Боеприпасы</span><b>${Math.round(co.ammoPct)}%</b></div>
        <div class="tvd-co-cell"><span>Топливо</span><b>${Math.round(co.fuelPct)}%</b></div>
        <div class="tvd-co-cell"><span>Резервы</span><b>${co.reserves}</b></div>
        <div class="tvd-co-cell"><span>Инж. комплект</span><b>${co.engineeringKit}</b></div>
      </div>

      ${(state.trustLog || []).length ? `
        <div class="tvd-trust-log">
          ${(state.trustLog || []).slice(-3).reverse().map((e) =>
            `<div>Ход ${e.turn}: <b>${e.delta >= 0 ? "+" : ""}${e.delta}</b> — ${esc(e.reason)}</div>`
          ).join("")}
        </div>
      ` : ""}

      <div class="tvd-sheet-actions">
        <button id="campReset" type="button" class="tvd-sheet-btn danger">↺ Сбросить кампанию</button>
      </div>
    `;
  }

  function updatePanels() {
    const state = getState();
    detectSalients(state);
    const selSector = state.sectors.find((s) => s.id === selectedSectorId) || state.sectors[0];
    if (selSector) selectedSectorId = selSector.id;

    // Обновляем верхний правый статус-пил
    const statusPill = container.querySelector("#campStatusPill");
    if (statusPill) {
      statusPill.innerHTML = `Ход <b>${state.turn}</b> · ОП <b>${state.vp}</b> · Дов. <b>${state.trust}</b>`;
    }

    // Подсказка тапа (видна, пока нет открытой шторки)
    const tapHint = container.querySelector("#campTapHint");
    if (tapHint) {
      tapHint.classList.toggle("hidden", !!activeSheet || legendOpen);
    }

    // Легенда
    const legendPop = container.querySelector("#campLegendPop");
    if (legendPop) {
      legendPop.classList.toggle("open", !!legendOpen);
    }

    // Активные кнопки дока
    container.querySelector("#campDockBattles")?.classList.toggle("active", activeSheet === "battles");
    container.querySelector("#campDockHq")?.classList.toggle("active", activeSheet === "hq");
    container.querySelector("#campDockLegend")?.classList.toggle("active", !!legendOpen);

    // Шторка / боковой ящик
    const backdrop = container.querySelector("#campSheetBackdrop");
    const sheet = container.querySelector("#campSheet");
    const sheetBody = container.querySelector("#campSheetBody");
    if (backdrop && sheet && sheetBody) {
      const open = !!activeSheet;
      backdrop.classList.toggle("open", open);
      sheet.classList.toggle("open", open);
      sheet.setAttribute("aria-hidden", open ? "false" : "true");

      if (activeSheet === "sector") {
        sheetBody.innerHTML = renderSectorSheetHtml(state, selSector);
        sheetBody.querySelector("#campSheetClose")?.addEventListener("click", () => setSheet(null));
        sheetBody.querySelectorAll("[data-act]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const act = btn.getAttribute("data-act");
            const isNonCombat = btn.getAttribute("data-noncombat") === "1";
            if (isNonCombat) {
              const res = resolveNonCombatAction(state, selSector.id, act);
              statusNotice = res.message || "Действие выполнено.";
              setState(state);
              updatePanels();
            } else {
              planSector(selSector.id, act);
            }
          });
        });
        sheetBody.querySelectorAll("[data-plan-mission]").forEach((btn) => {
          btn.addEventListener("click", () => planMission(btn.getAttribute("data-plan-mission")));
        });
      } else if (activeSheet === "battles") {
        sheetBody.innerHTML = `
          <div class="tvd-sheet-head">
            <div>
              <span class="tvd-sheet-kicker">Северный ТВД · Выбор боя</span>
              <h3>Бои на карте</h3>
            </div>
            <button type="button" class="tvd-sheet-close" id="campSheetClose" aria-label="Закрыть">×</button>
          </div>
          <div id="campMissionList" class="tvd-battles-list">${renderMissionListHtml()}</div>
        `;
        sheetBody.querySelector("#campSheetClose")?.addEventListener("click", () => setSheet(null));
        sheetBody.querySelectorAll("[data-plan-mission]").forEach((btn) => {
          btn.addEventListener("click", () => planMission(btn.getAttribute("data-plan-mission")));
        });
        sheetBody.querySelectorAll("[data-focus-sector]").forEach((btn) => {
          btn.addEventListener("click", () => focusSectorOnMap(btn.getAttribute("data-focus-sector"), true));
        });
      } else if (activeSheet === "hq") {
        sheetBody.innerHTML = renderHqSheetHtml(state);
        sheetBody.querySelector("#campSheetClose")?.addEventListener("click", () => setSheet(null));
        sheetBody.querySelector("#campReset")?.addEventListener("click", () => {
          const fresh = resetCampaignState(campaignData);
          setState(fresh);
          statusNotice = "Кампания сброшена к исходной ЛБЗ.";
          selectedHexInfo = null;
          updatePanels();
        });
      }
    }

    if (mapMode === "25d" && geo25d) {
      geo25d.syncCampaignState(state, selectedSectorId);
    } else if (mapMode === "2d" && map) {
      scheduleDraw();
    }
  }

  function mountShell() {
    container.innerHTML = `
      <div class="tvd-viewport">
        <!-- Полноэкранная карта ТВД (100dvh, без перехвата прокрутки страницы) -->
        <div class="tvd-map-layer" id="campMapWrap">
          <div id="campMap25dHost" class="camp-25d-host" aria-label="2.5D-карта Северного ТВД с гексами 5 км"></div>
          <canvas id="campMapCanvas" role="img" aria-label="2D-карта ЛБЗ Северного ТВД"></canvas>
          <div class="camp-map-attr" title="OpenTopoMap / OpenStreetMap">© OpenTopoMap · © OpenStreetMap</div>
        </div>

        <!-- Плавающий верхний левый HUD -->
        <div class="tvd-hud-tl">
          <div class="tvd-hud-row">
            <button id="campBackMenu" class="tvd-glass-btn icon" type="button" title="В главное меню" aria-label="В главное меню">←</button>
            <div class="tvd-title-pill">
              <strong>ТВД · Битва за Киев</strong>
            </div>
          </div>
          <div class="tvd-mode-stack" aria-label="Режимы карты ТВД">
            <button id="campToggle25d" class="tvd-glass-btn compact active" type="button" title="Переключить 2.5D / 2D">2D</button>
            <button id="campCamAngle" class="tvd-glass-btn compact" type="button" title="Угол камеры">Сверху</button>
          </div>
        </div>

        <!-- Плавающий верхний правый статус-пил -->
        <div class="tvd-hud-tr">
          <button id="campStatusPill" class="tvd-status-pill" type="button" title="Штаб и состояние кампании"></button>
        </div>

        <!-- Подсказка выбора боя на карте -->
        <div id="campTapHint" class="tvd-tap-hint">Нажмите на сектор для выбора боя</div>

        <!-- Плавающий вертикальный зум (+ / − / ⌖) -->
        <div class="tvd-zoom-stack" aria-label="Масштаб карты">
          <button id="campZoomIn" class="tvd-glass-btn icon" type="button" title="Приблизить" aria-label="Приблизить">+</button>
          <button id="campZoomOut" class="tvd-glass-btn icon" type="button" title="Отдалить" aria-label="Отдалить">−</button>
          <button id="campViewReset" class="tvd-glass-btn icon" type="button" title="Сброс вида" aria-label="Сброс вида"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10" cy="10" r="5.5"/><path d="M10 2v2.5M10 15.5V18M2 10h2.5M15.5 10H18"/></svg></button>
        </div>

        <!-- Компактная легенда-поповер -->
        <div id="campLegendPop" class="tvd-legend-pop" aria-label="Легенда карты ТВД">
          <span><i style="background:rgba(37,99,235,0.65);border-color:#60a5fa"></i>ЗСУ</span>
          <span><i style="background:rgba(245,158,11,0.72);border-color:#fbbf24"></i>Бои / спорный</span>
          <span><i style="background:rgba(220,38,38,0.68);border-color:#f87171"></i>РФ</span>
          <span><i style="background:#ef4444;border-color:#fecaca;height:4px;border-radius:2px"></i>Линия фронта (ЛБС)</span>
        </div>

        <!-- Выдвижная шторка (мобильный) / правый тактический ящик (десктоп) -->
        <div id="campSheetBackdrop" class="tvd-sheet-backdrop"></div>
        <aside id="campSheet" class="tvd-sheet" aria-hidden="true">
          <div class="tvd-sheet-handle" aria-hidden="true"><span></span></div>
          <div id="campSheetBody" class="tvd-sheet-body"></div>
        </aside>

        <!-- Нижний тактический док (56px, стиль тактического HUD) -->
        <nav id="campBottomDock" class="tvd-bottom-dock" aria-label="Навигация ТВД">
          <button id="campDockBattles" class="tvd-dock-btn" type="button">
            <span class="tvd-dock-ico" aria-hidden="true">⚔</span>
            <span>Бои на карте</span>
          </button>
          <button id="campDockHq" class="tvd-dock-btn" type="button">
            <span class="tvd-dock-ico" aria-hidden="true">★</span>
            <span>Штаб</span>
          </button>
          <button id="campDockTut" class="tvd-dock-btn" type="button">
            <span class="tvd-dock-ico" aria-hidden="true">🎓</span>
            <span>Обучение</span>
          </button>
          <button id="campDockLegend" class="tvd-dock-btn" type="button">
            <span class="tvd-dock-ico" aria-hidden="true">▤</span>
            <span>Легенда</span>
          </button>
        </nav>
      </div>
    `;

    container.querySelector("#campBackMenu")?.addEventListener("click", () => {
      close();
      if (onBackToMenu) onBackToMenu();
    });
    container.querySelector("#campToggle25d")?.addEventListener("click", () => {
      setMapMode(mapMode === "25d" ? "2d" : "25d");
    });
    container.querySelector("#campCamAngle")?.addEventListener("click", () => {
      if (!geo25d) return;
      geo25d.setPreset(geo25d.getPreset() === "top" ? "25d" : "top");
      syncMapModeUi();
    });
    container.querySelector("#campStatusPill")?.addEventListener("click", () => {
      setSheet(activeSheet === "hq" ? null : "hq");
    });
    container.querySelector("#campZoomIn")?.addEventListener("click", () => {
      if (mapMode === "25d" && geo25d) geo25d.zoomBy(0.76);
      else if (map) zoomAt(view.zoom + 0.5, map.w / 2, map.h / 2);
    });
    container.querySelector("#campZoomOut")?.addEventListener("click", () => {
      if (mapMode === "25d" && geo25d) geo25d.zoomBy(1.32);
      else if (map) zoomAt(view.zoom - 0.5, map.w / 2, map.h / 2);
    });
    container.querySelector("#campViewReset")?.addEventListener("click", () => {
      if (mapMode === "25d" && geo25d) {
        geo25d.resetView();
      } else if (map) {
        view.userMoved = false;
        fitView(map.w, map.h);
        scheduleDraw();
      }
    });
    container.querySelector("#campSheetBackdrop")?.addEventListener("click", () => {
      setSheet(null);
    });
    container.querySelector("#campDockBattles")?.addEventListener("click", () => {
      setSheet(activeSheet === "battles" ? null : "battles");
    });
    container.querySelector("#campDockHq")?.addEventListener("click", () => {
      setSheet(activeSheet === "hq" ? null : "hq");
    });
    container.querySelector("#campDockTut")?.addEventListener("click", () => {
      const tutId = campaignData.tutorialScenarioId || "tutorial_full_mechanics";
      if (missionList.some((x) => x.id === tutId)) planMission(tutId);
      else { close(); if (onStartTutorial) onStartTutorial(); }
    });
    container.querySelector("#campDockLegend")?.addEventListener("click", () => {
      legendOpen = !legendOpen;
      if (legendOpen) activeSheet = null;
      updatePanels();
    });

    shellMounted = true;
  }

  function render() {
    if (!shellMounted) {
      mountShell();
      updatePanels();
      setMapMode(mapMode);
    } else {
      updatePanels();
    }
  }

  return { open, close, render, planMission, focusSector: focusSectorOnMap };
}
