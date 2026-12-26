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
    if (!id || id === selectedSectorId) return;
    selectedSectorId = id;
    statusNotice = "";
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

  function updateHexInfoStrip() {
    const el = container.querySelector("#campHexInfo");
    if (!el) return;
    if (mapMode !== "25d") {
      el.style.display = "none";
      return;
    }
    el.style.display = "flex";
    if (!selectedHexInfo) {
      el.innerHTML = `<span><b>Сетка 5 км (83×47)</b> · нажмите на гекс или сектор на 2.5D-карте</span>`;
      return;
    }
    const h = selectedHexInfo;
    const ownerTxt = OWNER_LABEL[h.owner] || (h.owner === "neutral" ? "Нейтральная зона" : h.owner);
    const secTxt = h.liveSector?.name || h.sector?.name || h.oblast || "—";
    const cityTxt = h.nearestCity ? ` · р-н ${esc(h.nearestCity.name)} (${h.nearestCity.distKm.toFixed(1)} км)` : "";
    el.innerHTML = `<span><b>Гекс [${h.col}, ${h.row}]</b> · ${h.lat.toFixed(2)}°N, ${h.lon.toFixed(2)}°E · ${h.elevM} м · <b>${esc(secTxt)}</b> (${esc(ownerTxt)})${cityTxt}</span>`;
  }

  function syncMapModeUi() {
    const is25d = mapMode === "25d";
    const host25d = container.querySelector("#campMap25dHost");
    const canvas2d = container.querySelector("#campMapCanvas");
    const attr2d = container.querySelector(".camp-map-attr");
    const btnMode = container.querySelector("#campToggle25d");
    const btnTopo = container.querySelector("#campTopoBtn");
    const btnAngle = container.querySelector("#campCamAngle");
    const hintEl = container.querySelector("#campMapHint");

    if (host25d) host25d.style.display = is25d ? "block" : "none";
    if (canvas2d) canvas2d.style.display = is25d ? "none" : "block";
    if (attr2d) attr2d.style.display = is25d ? "none" : "block";
    if (btnMode) {
      btnMode.textContent = is25d ? "2D" : "2.5D";
      btnMode.title = is25d ? "Переключить на плоскую 2D-карту" : "Переключить на 2.5D-рельеф (гексы 5 км)";
      btnMode.classList.toggle("active", is25d);
    }
    if (btnTopo) {
      // Стратегическая 2.5D-карта ТВД рисуется без топоподложки (setTopoUnderlay — no-op), поэтому кнопка скрыта.
      btnTopo.style.display = "none";
      btnTopo.hidden = true;
    }
    if (btnAngle) {
      btnAngle.style.display = is25d ? "" : "none";
      const isTop = geo25d && geo25d.getPreset() === "top";
      btnAngle.textContent = isTop ? "2.5D" : "Сверху";
      btnAngle.classList.toggle("active", !!isTop);
    }
    if (hintEl) {
      hintEl.textContent = is25d
        ? "Сетка 5 км (83×47) · нажмите на гекс/сектор · тяните/щипок — камера"
        : "Нажмите на сектор для приказов · тяните карту, колесо/щипок — масштаб";
    }
    updateHexInfoStrip();
  }

  async function ensureGeo25dReady() {
    const host = container.querySelector("#campMap25dHost");
    if (!host) return;
    if (!geo25d) {
      geo25d = createGeo25dCampaignView(host, {
        onSectorSelect(secId) {
          if (secId && secId !== selectedSectorId) {
            selectedSectorId = secId;
            statusNotice = "";
            updatePanels();
          }
        },
        onHexSelect(info) {
          selectedHexInfo = info;
          updateHexInfoStrip();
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

  function renderMissionList() {
    const box = container.querySelector("#campMissionList");
    if (!box) return;
    if (!missionList.length) { box.innerHTML = ""; box.style.display = "none"; return; }
    box.innerHTML = `
      <div class="camp-missions-head">
        <h3>Готовые миссии</h3>
        <span>Выберите миссию — откроется планирование (MDMP)</span>
      </div>
      <div class="camp-missions-grid">
        ${missionList.map((m) => {
          const isTut = m.category === "tutorial";
          const diffCls = isTut ? "tutorial" : (m.difficulty === "hard" ? "hard" : "medium");
          return `<article class="camp-mission-card ${isTut ? "tutorial" : ""}" data-mission-card="${esc(m.id)}">
            <div class="camp-mission-title">${isTut ? "🎓 " : ""}${esc(m.shortTitle || m.title)}</div>
            <div class="mission-badges">
              <span class="mission-badge ${diffCls}">${esc(m.difficultyLabel || "")}</span>
              <span class="mission-badge">${esc(m.scaleLabel || "")}</span>
            </div>
            <p class="camp-mission-desc">${esc(m.summary || "")}</p>
            <button type="button" class="stage-btn primary camp-mission-plan" data-plan-mission="${esc(m.id)}">Планировать →</button>
          </article>`;
        }).join("")}
      </div>`;
    box.querySelectorAll("[data-plan-mission]").forEach((btn) => {
      btn.addEventListener("click", () => planMission(btn.getAttribute("data-plan-mission")));
    });
  }

  function updatePanels() {
    const state = getState();
    detectSalients(state);
    const tier = computeTrustTier(state.trust);
    const co = state.carryOver;
    const selSector = state.sectors.find((s) => s.id === selectedSectorId) || state.sectors[0];
    if (selSector) selectedSectorId = selSector.id;
    const allowed = selSector ? getAllowedActions(state, selSector.id) : { actions: [] };
    const trustClass = state.trust >= 55 ? "trust-high" : state.trust < 30 ? "trust-low" : "";

    const statStrip = container.querySelector("#campStatStrip");
    if (statStrip) {
      statStrip.innerHTML = `
        <span class="stat-pill">Ход кампании: <b>${state.turn}</b></span>
        <span class="stat-pill">Очки победы (ОП): <b>${state.vp}</b></span>
        <span class="stat-pill ${trustClass}">Доверие: <b>${state.trust}/100</b> (${esc(tier.label)})</span>
        ${onStartTutorial ? '<button id="campOpenTut" class="stage-btn dark" type="button">🎓 Обучение</button>' : ""}
        <button id="campOpenRef" class="stage-btn dark" type="button">Справочник MDMP/TLP</button>
        <button id="campReset" class="stage-btn dark" type="button" title="Сбросить тестовую кампанию">Сброс</button>
      `;
      statStrip.querySelector("#campOpenTut")?.addEventListener("click", () => {
        const tutId = campaignData.tutorialScenarioId || "tutorial_full_mechanics";
        if (missionList.some((x) => x.id === tutId)) planMission(tutId);
        else { close(); if (onStartTutorial) onStartTutorial(); }
      });
      statStrip.querySelector("#campOpenRef")?.addEventListener("click", () => {
        if (onOpenReference) onOpenReference();
      });
      statStrip.querySelector("#campReset")?.addEventListener("click", () => {
        const fresh = resetCampaignState(campaignData);
        setState(fresh);
        statusNotice = "Кампания сброшена к исходной архивной ЛБЗ марта 2022.";
        selectedHexInfo = null;
        render();
      });
    }

    const side = container.querySelector("#campSidePanel");
    if (side && selSector) {
      side.innerHTML = `
        ${statusNotice ? `<div class="paper-card" style="border-top-color:#16a34a;background:#f0fdf4;font-size:12px;">${esc(statusNotice)}</div>` : ""}

        <div class="paper-card">
          <h3>${esc(selSector.name)}</h3>
          <div class="paper-meta">
            <span class="meta-tag ${esc(selSector.owner)}">${esc(OWNER_LABEL[selSector.owner] || selSector.owner)}</span>
            <span class="meta-tag">ОП: ${selSector.importance}${selSector.vpClaimed ? " (получены)" : ""}</span>
            <span class="meta-tag">Разведка: ${selSector.intelLevel}/2</span>
          </div>
          <div style="font-size:12px;color:#334155;line-height:1.4">
            <div><b>Полоса:</b> ${esc(LANE_NAMES[selSector.lane] || selSector.lane)}</div>
            <div><b>Область:</b> ${esc(selSector.oblast || "")}</div>
            <div><b>Местность:</b> ${esc(selSector.terrainTag)}</div>
            <div><b>Оценка противника:</b> ${esc(selSector.enemyStrengthEst)}</div>
            ${selSector.enemyCoaHint ? `<div style="color:#1e40af;margin-top:3px"><b>Разведсводка:</b> ${esc(selSector.enemyCoaHint)}</div>` : ""}
          </div>
          ${allowed.flankWarning ? `<div class="salient-alert">⚠ ${esc(allowed.flankWarning)}</div>` : ""}
          <div class="action-stack">
            ${allowed.actions
              .map(
                (act) => `<button class="stage-btn ${act.isCombat ? "primary" : ""}" data-action="${esc(act.id)}" ${act.enabled ? "" : "disabled"}>
                  <span>${esc(act.label)}</span>
                  <small>${esc(act.reason)}</small>
                </button>`
              )
              .join("")}
          </div>
        </div>

        <div class="paper-card">
          <h3>Доверие старшего штаба: ${state.trust}/100</h3>
          <div class="trust-bar-track"><div class="trust-bar-fill" style="width:${state.trust}%"></div></div>
          <div style="font-size:12px;font-weight:600;color:#1e3a5f">${esc(tier.label)} (${esc(tier.range)})</div>
          <ul class="trust-benefits">
            <li><b>Приданные силы:</b> до ${tier.maxAttachments} (${tier.attachments.map((a) => esc(a.role)).join(", ")})</li>
            <li><b>Приоритет снабжения:</b> ×${tier.resupplyMultiplier}</li>
            <li><b>Запросы ОВгП старшего штаба:</b> ${tier.fireSupportRequests} за бой</li>
            <li><b>Свобода решений:</b> ${esc(tier.commandFreedomLabel)}</li>
          </ul>
          <div class="trust-log">
            ${state.trustLog
              .slice(0, 5)
              .map((e) => `<div>Ход ${e.turn}: <b>${e.delta >= 0 ? "+" : ""}${e.delta}</b> → ${e.trustAfter} (${esc(e.reason)})</div>`)
              .join("")}
          </div>
        </div>

        ${selSector && (selSector.historicalNote || selSector.scenarioId) ? `<div class="paper-card"><h3>Оперативная сводка сектора${selSector.phase ? " · Фаза " + selSector.phase : ""}</h3>${selSector.historicalNote ? "<p style=\"margin:0 0 6px;font-size:12px;line-height:1.4\">" + esc(selSector.historicalNote) + "</p>" : ""}${selSector.enemyRole ? "<div style=\"font-size:11.5px;color:#7f1d1d;margin-bottom:6px\"><b>Противник:</b> " + esc(selSector.enemyRole) + "</div>" : ""}${selSector.scenarioId ? "<button id=\"campDirectScen\" class=\"stage-btn\" type=\"button\" style=\"width:100%\">▶ Планировать бой в секторе (MDMP)</button>" : ""}</div>` : ""}

        <div class="paper-card">
          <h3>Состояние батальона (перенос между боями)</h3>
          <div class="carryover-grid">
            <div class="co-cell">Л/с<b>${co.personnelPct}%</b></div>
            <div class="co-cell">Усталость<b>${co.fatigue}/100</b></div>
            <div class="co-cell">БК<b>${co.ammoPct}%</b></div>
            <div class="co-cell">Топливо<b>${co.fuelPct}%</b></div>
            <div class="co-cell">Техника<b>${co.vehiclesPct}%</b></div>
            <div class="co-cell">Опыт<b>${co.experience}/100</b></div>
          </div>
        </div>
      `;

      side.querySelector("#campDirectScen")?.addEventListener("click", () => {
        if (selSector && selSector.scenarioId) planSector(selSector.id, "defend");
      });
      side.querySelectorAll("[data-action]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const actId = btn.getAttribute("data-action");
          if (actId === "recon" || actId === "rest_resupply") {
            const res = resolveNonCombatAction(state, selSector.id, actId);
            statusNotice = res.message;
            render();
          } else {
            planSector(selSector.id, actId);
          }
        });
      });
    }

    if (mapMode === "25d" && geo25d) {
      geo25d.syncCampaignState(state, selectedSectorId);
    } else if (mapMode === "2d" && map) {
      scheduleDraw();
    }
    updateHexInfoStrip();
  }

  function mountShell() {
    container.innerHTML = `
      <header class="stage-topbar">
        <button id="campBackMenu" class="stage-btn dark" type="button">← В меню</button>
        <div class="title-block">
          <h2>ТВД · Кампания «Битва за Киев»</h2>
          <small>Житомирська · Київська · Чернігівська обл. · ${esc(campaignData.source?.status || "")}</small>
        </div>
        <div class="stage-stat-strip" id="campStatStrip"></div>
      </header>

      <section class="camp-missions" id="campMissionList" aria-label="Готовые миссии кампании"></section>

      <div class="campaign-body">
        <section class="flot-map-card">
          <div class="flot-map-head">
            <div class="flot-legend">
              <span><i style="background:#93c5fd"></i>ЗСУ</span>
              <span><i style="background:#fcd34d"></i>Бои (спорный)</span>
              <span><i style="background:#fca5a5"></i>РФ</span>
              <span><b style="color:#7f1d1d">---</b> Архивная ЛБЗ DeepStateMap (03.2022)</span>
            </div>
            <span id="campMapHint">Сетка 5 км (83×47) · нажмите на гекс/сектор</span>
          </div>
          <div class="flot-svg-wrap flot-canvas-wrap" id="campMapWrap">
            <div id="campMap25dHost" class="camp-25d-host" aria-label="2.5D-карта Північного ТВД с гексами 5 км"></div>
            <canvas id="campMapCanvas" role="img" aria-label="Карта ЛБЗ Північного театру (березень 2022), топооснова OpenTopoMap"></canvas>
            <div class="camp-map-toolbar" aria-label="Режимы карты ТВД">
              <button id="campToggle25d" type="button" class="active" title="Переключить 2.5D / 2D">2D</button>
              <button id="campTopoBtn" type="button" title="Включить классическую топоподложку (офлайн)">Топокарта</button>
              <button id="campCamAngle" type="button" title="Переключить угол камеры 2.5D / Сверху">Сверху</button>
            </div>
            <div class="camp-map-controls" aria-label="Управление картой">
              <button id="campZoomIn" type="button" title="Приблизить" aria-label="Приблизить">+</button>
              <button id="campZoomOut" type="button" title="Отдалить" aria-label="Отдалить">−</button>
              <button id="campViewReset" type="button" class="wide" title="Сброс вида">Сброс</button>
            </div>
            <div id="campHexInfo" class="camp-hex-info"></div>
            <div class="camp-map-attr" title="Map data © OpenStreetMap contributors, SRTM | Map style © OpenTopoMap (CC-BY-SA)">© <a href="https://opentopomap.org" target="_blank" rel="noopener">OpenTopoMap</a> (CC-BY-SA) · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a></div>
          </div>
        </section>

        <aside class="campaign-side" id="campSidePanel"></aside>
      </div>
    `;

    container.querySelector("#campBackMenu")?.addEventListener("click", () => {
      close();
      if (onBackToMenu) onBackToMenu();
    });
    container.querySelector("#campToggle25d")?.addEventListener("click", () => {
      setMapMode(mapMode === "25d" ? "2d" : "25d");
    });
    container.querySelector("#campTopoBtn")?.addEventListener("click", () => {
      if (!geo25d) return;
      geo25d.setTopoUnderlay(!geo25d.getTopoUnderlay());
      syncMapModeUi();
    });
    container.querySelector("#campCamAngle")?.addEventListener("click", () => {
      if (!geo25d) return;
      geo25d.setPreset(geo25d.getPreset() === "top" ? "25d" : "top");
      syncMapModeUi();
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

    shellMounted = true;
  }

  function render() {
    if (!shellMounted) {
      mountShell();
      renderMissionList();
      updatePanels();
      setMapMode(mapMode);
    } else {
      updatePanels();
    }
  }

  return { open, close, render, planMission };
}
