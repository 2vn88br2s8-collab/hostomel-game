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
import { parseFmap } from "../tools/geo_25d/src/map/FmapReader.js";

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

// --- Сетка 5-км гексов 2.5D-карты (north_theater.fmap): та же геометрия для 2D OpenTopoMap ---
const NORTH_FMAP_URL = "./tools/geo_25d/data/north_theater.fmap";
// Глобальная пунктирная сетка видна, когда шаг 5-км гекса на экране ≥ этого порога (px).
const HEX_SHOW_PX_2D = 20;
const SQRT3_OVER_3 = Math.sqrt(3) / 3;
// Заливка контроля заметно прозрачная (0.14–0.22): топооснова, дороги, реки и подписи читаются сквозь неё.
const HEX_FILL_2D = {
  zsu: "rgba(37, 99, 235, 0.18)",
  rf: "rgba(220, 38, 38, 0.18)",
  contested: "rgba(245, 158, 11, 0.21)",
};
const HEX_BADGE_STROKE = {
  zsu: "#60a5fa",
  rf: "#f87171",
  contested: "#fbbf24",
};
const HEX_BADGE_SUB = {
  zsu: "#93c5fd",
  rf: "#fca5a5",
  contested: "#fcd34d",
};
const HEX_OWNER_SHORT = { zsu: "ЗСУ", rf: "РФ", contested: "Бои" };

function axialToOffset(q, r) {
  return [q, r + ((q - (q & 1)) / 2)];
}
function cubeRound(qf, rf) {
  const x = qf, z = rf, y = -x - z;
  let rx = Math.round(x), ry = Math.round(y), rz = Math.round(z);
  const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dy > dz) ry = -rx - rz;
  else rz = -rx - ry;
  return [rx, rz];
}

// Модель сетки: те же формулы, что в tools/geo_25d/src/map/MapLoader.js (flat-top, odd-q).
function buildHexModel(fmap) {
  const hg = fmap.hexGrid;
  const pr = fmap.projection;
  if (!hg || !pr) return null;
  const cosA = [], sinA = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    cosA.push(hg.hexS * Math.cos(a));
    sinA.push(hg.hexS * Math.sin(a));
  }
  const centerM = (col, row) => [
    hg.hexS + col * 1.5 * hg.hexS,
    hg.hexD / 2 + row * hg.hexD + ((col & 1) ? hg.hexD / 2 : 0),
  ];
  const mToHex = (mx, my) => {
    const px = mx - hg.hexS;
    const py = my - hg.hexD / 2;
    const q = ((2 / 3) * px) / hg.hexS;
    const r = ((-1 / 3) * px + SQRT3_OVER_3 * py) / hg.hexS;
    const [aq, ar] = cubeRound(q, r);
    const [col, row] = axialToOffset(aq, ar);
    if (col < 0 || col >= hg.cols || row < 0 || row >= hg.rows) return null;
    return [col, row];
  };
  const mToLonLat = (mx, my) => [pr.geoWest + mx / pr.geoKx, pr.geoNorth - my / pr.geoKy];
  const lonLatToM = (lon, lat) => [(lon - pr.geoWest) * pr.geoKx, (pr.geoNorth - lat) * pr.geoKy];
  const fmapSectors = fmap.campaign?.sectors || [];
  const sectorOf = (col, row) => {
    const ch = hg.sectorIdx?.[row * hg.cols + col];
    const i = ch && ch !== "." ? Number(ch) : -1;
    return i >= 0 ? fmapSectors[i] || null : null;
  };
  const hostomel = new Set((hg.hostomelHexes || []).map(([c, r]) => c + "," + r));

  // Центроиды секторов — среднее центров их гексов (как в 2.5D).
  const acc = fmapSectors.map(() => ({ sx: 0, sy: 0, n: 0 }));
  for (let r = 0; r < hg.rows; r++) {
    for (let c = 0; c < hg.cols; c++) {
      const sec = sectorOf(c, r);
      if (!sec) continue;
      const i = fmapSectors.indexOf(sec);
      const [mx, my] = centerM(c, r);
      acc[i].sx += mx; acc[i].sy += my; acc[i].n += 1;
    }
  }
  const centroids = new Map();
  fmapSectors.forEach((sec, i) => {
    if (acc[i].n > 0) centroids.set(sec.id, centerM && mToLonLat(acc[i].sx / acc[i].n, acc[i].sy / acc[i].n));
  });

  const dem = fmap.dem;
  const elevAt = (mx, my) => {
    if (!dem?.heights) return null;
    const u = clamp(mx / pr.widthM, 0, 1) * (dem.cols - 1);
    const v = clamp(my / pr.heightM, 0, 1) * (dem.rows - 1);
    const c0 = Math.floor(u), r0 = Math.floor(v);
    const c1 = Math.min(dem.cols - 1, c0 + 1), r1 = Math.min(dem.rows - 1, r0 + 1);
    const fu = u - c0, fv = v - r0;
    const H = dem.heights;
    return (H[r0 * dem.cols + c0] * (1 - fu) + H[r0 * dem.cols + c1] * fu) * (1 - fv)
      + (H[r1 * dem.cols + c0] * (1 - fu) + H[r1 * dem.cols + c1] * fu) * fv;
  };

  return { hg, cosA, sinA, centerM, mToHex, mToLonLat, lonLatToM, sectorOf, hostomel, centroids, elevAt, landmarks: fmap.campaign?.landmarks || [] };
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
  let selectedHex2d = null; // [col, row] гекса, по которому тапнули в 2D
  let hexModel = null;
  let hexLoadPromise = null;
  let shellMounted = false;
  let activeSheet = null; // null | "sector" | "battles" | "hq"
  let legendOpen = false;

  const dataSectorById = new Map((campaignData.sectors || []).map((s) => [s.id, s]));
  let scoreExplainOpen = false;
  let sectorChosen = false; // гексы выбранного сектора показываем только после явного выбора

  // Бои, которые действительно относятся к сектору: миссия из списка боёв, чей sectorId == id сектора.
  // Поле sector.scenarioId в данных — запасная привязка к чужому бою (Мощун/Мост), её не используем для показа.
  function dedicatedMissionsFor(sectorId) {
    return (Array.isArray(missions) ? missions : []).filter((m) => m && m.sectorId === sectorId && m.category !== "tutorial");
  }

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

    // Сетка 5-км гексов — та же, что в 2.5D (north_theater.fmap). Прямоугольных рамок секторов нет.
    if (hexModel) {
      drawHexGrid2d(ctx, w, h, state, proj);
      drawFrontline2d(ctx, proj, state);
      drawSectorBadges2d(ctx, w, h, state, proj);
      drawSettlementLabels2d(ctx, w, h, proj, map.labelBoxes || []);
    } else {
      map.sectorShapes = [];
      map.labelBoxes = [];
      ensureHexGridReady();
    }
  }

  function ensureHexGridReady() {
    if (hexModel || hexLoadPromise) return hexLoadPromise;
    hexLoadPromise = fetch(NORTH_FMAP_URL)
      .then((res) => {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.text();
      })
      .then((txt) => parseFmap(txt, { verifyHash: false }))
      .then((fmap) => {
        hexModel = buildHexModel(fmap);
        window.__camp2dHex = { cols: hexModel?.hg.cols, rows: hexModel?.hg.rows, spacingM: hexModel?.hg.spacingM };
        scheduleDraw();
      })
      .catch((err) => {
        hexLoadPromise = null;
        console.warn("ТВД 2D: не удалось загрузить сетку 5-км гексов", err);
      });
    return hexLoadPromise;
  }

  // Владелец гекса: живой сектор кампании, иначе исходная раскраска fmap (как в 2.5D).
  function hexOwner2d(col, row, liveById) {
    const hm = hexModel;
    const { hg } = hm;
    if (col < 0 || row < 0 || col >= hg.cols || row >= hg.rows) return null;
    const sec = hm.sectorOf(col, row);
    const live = sec ? liveById.get(sec.id) : null;
    if (live?.owner) return live.owner;
    const ch = hg.owners?.[row * hg.cols + col];
    return ch === "Z" ? "zsu" : ch === "R" ? "rf" : ch === "C" ? "contested" : "neutral";
  }

  function hexPath2d(ctx, col, row, proj) {
    const hm = hexModel;
    const [cx, cy] = hm.centerM(col, row);
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const [lon, lat] = hm.mToLonLat(cx + hm.cosA[i], cy + hm.sinA[i]);
      const [x, y] = proj(lon, lat);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function drawHexGrid2d(ctx, w, h, state, proj) {
    const hm = hexModel;
    const { hg } = hm;
    const liveById = new Map((state.sectors || []).map((s) => [s.id, s]));
    const shapes = [];
    const selectedCells = [];

    // 1) Прозрачная заливка контроля по гексам.
    for (let r = 0; r < hg.rows; r++) {
      for (let c = 0; c < hg.cols; c++) {
        const sec = hm.sectorOf(c, r);
        const live = sec ? liveById.get(sec.id) : null;
        const owner = hexOwner2d(c, r, liveById);
        const isSelSec = sectorChosen && !!(live && live.id === selectedSectorId);
        const isHover = !!(live && live.id === hoverSectorId && !isSelSec);
        if (sec) shapes.push({ id: sec.id, col: c, row: r });
        const fill = HEX_FILL_2D[owner];
        if (fill) {
          hexPath2d(ctx, c, r, proj);
          ctx.fillStyle = fill;
          ctx.fill();
        }
        if (isSelSec) {
          hexPath2d(ctx, c, r, proj);
          ctx.fillStyle = "rgba(251, 191, 36, 0.10)";
          ctx.fill();
          selectedCells.push([c, r]);
        } else if (isHover) {
          hexPath2d(ctx, c, r, proj);
          ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
          ctx.fill();
        }
      }
    }
    map.sectorShapes = shapes;

    // 2) Сама сетка: минимальная толщина, пунктир. Каждое ребро рисуется один раз.
    //    На обзорном (дальнем) масштабе глобальная сетка скрыта — рельеф, реки и города читаются.
    //    Появляется плавно, когда 5-км гекс на экране становится крупнее порога.
    const spacingPx = hexSpacingPx2d(proj);
    const gridAlpha = clamp((spacingPx - HEX_SHOW_PX_2D) / 6, 0, 1);
    window.__camp2dHexView = { zoom: Math.round(view.zoom * 100) / 100, spacingPx: Math.round(spacingPx * 10) / 10, globalHexes: gridAlpha > 0, gridAlpha: Math.round(gridAlpha * 100) / 100, selectedSectorHexes: sectorChosen ? selectedSectorId : null };
    ctx.save();
    ctx.globalAlpha = gridAlpha;
    ctx.strokeStyle = "rgba(28, 36, 28, 0.62)";
    ctx.lineWidth = 0.6;
    ctx.lineCap = "butt";
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    if (gridAlpha <= 0) { ctx.restore(); } else {
    for (let r = 0; r < hg.rows; r++) {
      for (let c = 0; c < hg.cols; c++) {
        const [cx, cy] = hm.centerM(c, r);
        for (let e = 0; e < 6; e++) {
          if (e >= 3 && c > 0 && r > 0) continue;
          const i1 = (e + 1) % 6;
          const [lon0, lat0] = hm.mToLonLat(cx + hm.cosA[e], cy + hm.sinA[e]);
          const [lon1, lat1] = hm.mToLonLat(cx + hm.cosA[i1], cy + hm.sinA[i1]);
          const [x0, y0] = proj(lon0, lat0);
          const [x1, y1] = proj(lon1, lat1);
          if (Math.max(x0, x1) < -20 || Math.min(x0, x1) > w + 20 || Math.max(y0, y1) < -20 || Math.min(y0, y1) > h + 20) continue;
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
        }
      }
    }
    ctx.stroke();
    ctx.restore();
    }

    // 3) Выбранный сектор — чуть ярче пунктирный контур его гексов; тапнутый гекс — ещё ярче.
    if (selectedCells.length && sectorChosen) {
      ctx.save();
      ctx.strokeStyle = "rgba(180, 83, 9, 0.98)";
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 3]);
      for (const [c, r] of selectedCells) {
        hexPath2d(ctx, c, r, proj);
        ctx.stroke();
      }
      ctx.restore();
    }
    if (selectedHex2d) {
      const [c, r] = selectedHex2d;
      ctx.save();
      hexPath2d(ctx, c, r, proj);
      ctx.fillStyle = "rgba(251, 191, 36, 0.16)";
      ctx.fill();
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 2.5]);
      ctx.stroke();
      ctx.restore();
    }
    ctx.setLineDash([]);
  }

  // Размер 5-км гекса на экране (расстояние между центрами соседних по столбцу гексов), px.
  function hexSpacingPx2d(proj) {
    const hm = hexModel;
    const c = Math.floor(hm.hg.cols / 2);
    const r = Math.floor(hm.hg.rows / 2);
    const c2 = c + 1 < hm.hg.cols ? c + 1 : c - 1;
    const a = hm.centerM(c, r);
    const b = hm.centerM(c2, r);
    const [x0, y0] = proj(...hm.mToLonLat(a[0], a[1]));
    const [x1, y1] = proj(...hm.mToLonLat(b[0], b[1]));
    return Math.hypot(x1 - x0, y1 - y0);
  }

  // ---- ЛБС: живая граница гексов (ЗСУ/спорные) ↔ РФ, как в 2.5D ----
  function sideOf2d(owner) {
    if (owner === "rf") return "rf";
    if (owner === "zsu" || owner === "contested") return "ua";
    return "neutral";
  }

  function collectFrontEdges2d(liveById) {
    const hm = hexModel;
    const { hg } = hm;
    const edges = [];
    const seen = new Set();
    for (let r = 0; r < hg.rows; r++) {
      for (let c = 0; c < hg.cols; c++) {
        const side = sideOf2d(hexOwner2d(c, r, liveById));
        if (side === "neutral") continue;
        const [cx, cy] = hm.centerM(c, r);
        for (let e = 0; e < 6; e++) {
          const i1 = (e + 1) % 6;
          const x0 = cx + hm.cosA[e], y0 = cy + hm.sinA[e];
          const x1 = cx + hm.cosA[i1], y1 = cy + hm.sinA[i1];
          const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
          const nb = hm.mToHex(mx + (mx - cx) * 0.3, my + (my - cy) * 0.3);
          if (!nb || (nb[0] === c && nb[1] === r)) continue;
          const other = sideOf2d(hexOwner2d(nb[0], nb[1], liveById));
          if (other === "neutral" || other === side) continue;
          const k0 = Math.round(x0) + "," + Math.round(y0);
          const k1 = Math.round(x1) + "," + Math.round(y1);
          const key = k0 < k1 ? k0 + "|" + k1 : k1 + "|" + k0;
          if (seen.has(key)) continue;
          seen.add(key);
          edges.push([x0, y0, x1, y1]);
        }
      }
    }
    return edges;
  }

  function chainEdges2d(edges) {
    const key = (x, y) => Math.round(x) + "," + Math.round(y);
    const adj = new Map();
    const pts = new Map();
    edges.forEach((e, i) => {
      const a = key(e[0], e[1]), b = key(e[2], e[3]);
      pts.set(a, [e[0], e[1]]);
      pts.set(b, [e[2], e[3]]);
      if (!adj.has(a)) adj.set(a, []);
      if (!adj.has(b)) adj.set(b, []);
      adj.get(a).push({ i, to: b });
      adj.get(b).push({ i, to: a });
    });
    const used = new Array(edges.length).fill(false);
    const chains = [];
    const walk = (start) => {
      const chain = [pts.get(start)];
      let cur = start;
      for (;;) {
        const nxt = (adj.get(cur) || []).find((l) => !used[l.i]);
        if (!nxt) break;
        used[nxt.i] = true;
        chain.push(pts.get(nxt.to));
        cur = nxt.to;
        if (cur === start) break;
      }
      if (chain.length >= 2) chains.push(chain);
    };
    for (const [k, links] of adj) if (links.length !== 2) walk(k);
    for (let i = 0; i < edges.length; i++) {
      if (!used[i]) walk(key(edges[i][0], edges[i][1]));
    }
    return chains;
  }

  function smoothChain2d(chain, iterations = 2) {
    let pts = chain;
    const closed = pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1;
    for (let it = 0; it < iterations; it++) {
      if (pts.length < 3) break;
      const out = [];
      if (!closed) out.push(pts[0]);
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
        out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
      }
      if (!closed) out.push(pts[pts.length - 1]);
      else out.push(out[0]);
      pts = out;
    }
    return pts;
  }

  function relaxChain2d(chain, radiusM = 4600, stepM = 700) {
    if (chain.length < 3) return chain;
    const closed = chain.length > 3 && Math.hypot(chain[0][0] - chain[chain.length - 1][0], chain[0][1] - chain[chain.length - 1][1]) < 1;
    const rs = [chain[0]];
    for (let i = 0; i < chain.length - 1; i++) {
      const a = chain[i], b = chain[i + 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.round(len / stepM));
      for (let k = 1; k <= n; k++) rs.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    }
    const n = rs.length;
    const rad = Math.max(1, Math.round(radiusM / stepM));
    const out = [];
    const last = closed ? n - 1 : n;
    for (let i = 0; i < last; i++) {
      if (!closed && (i === 0 || i === last - 1)) { out.push(rs[i]); continue; }
      let sx = 0, sy = 0, wsum = 0;
      for (let d = -rad; d <= rad; d++) {
        let j = i + d;
        if (closed) j = ((j % last) + last) % last;
        else if (j < 0 || j >= last) continue;
        const wt = 1 - Math.abs(d) / (rad + 1);
        sx += rs[j][0] * wt; sy += rs[j][1] * wt; wsum += wt;
      }
      out.push([sx / wsum, sy / wsum]);
    }
    if (closed) out.push(out[0]);
    return out;
  }

  function drawFrontline2d(ctx, proj, state) {
    const hm = hexModel;
    const liveById = new Map((state.sectors || []).map((s) => [s.id, s]));
    const lines = chainEdges2d(collectFrontEdges2d(liveById)).map((ch) => smoothChain2d(relaxChain2d(ch), 2));
    const stroke = (width, color) => {
      ctx.beginPath();
      for (const line of lines) {
        line.forEach(([mx, my], i) => {
          const [lon, lat] = hm.mToLonLat(mx, my);
          const [x, y] = proj(lon, lat);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
      }
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    };
    ctx.save();
    ctx.setLineDash([]);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // Архивная ЛБЗ — тонкий тёмно-красный ориентир под живой линией.
    for (const seg of flotSegments()) {
      if (!seg || seg.length < 2) continue;
      const pts = seg.map(([lon, lat]) => proj(lon, lat));
      ctx.strokeStyle = "rgba(90, 10, 10, 0.45)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
    if (lines.length) {
      stroke(6, "rgba(255, 59, 47, 0.22)");
      stroke(3.6, "rgba(40, 4, 4, 0.85)");
      stroke(2.2, "rgba(239, 32, 24, 1)");
      stroke(0.8, "rgba(255, 214, 190, 0.9)");
    }
    ctx.restore();
    map.frontLines = lines.length;
  }

  // Подписи населённых пунктов поверх топокарты: тёмная полупрозрачная плашка, светлый текст ≥ 12 px.
  function drawSettlementLabels2d(ctx, w, h, proj, avoid = []) {
    const list = campaignData.landmarks || [];
    if (!list.length) return;
    // На узком мобильном обзорном виде свои подписи пунктов не рисуем: плашки секторов и так плотные,
    // а названия городов есть на самой топокарте.
    if (w < 560 && view.zoom < 8.2) { window.__camp2dCities = []; return; }
    const narrow = w < 560;
    const font = (narrow ? "700 12px" : "700 12.5px") + " system-ui, sans-serif";
    ctx.save();
    ctx.font = font;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.setLineDash([]);
    const placed = [];
    const boxes = [];
    for (const lm of list) {
      if (lm.lon == null || lm.lat == null) continue;
      const [x, y] = proj(lm.lon, lm.lat);
      if (x < -40 || y < -20 || x > w + 40 || y > h + 20) continue;
      const air = lm.kind === "airfield";
      const name = String(lm.name || "");
      const tw = ctx.measureText(name).width;
      const bw = Math.ceil(tw + (narrow ? 20 : 22));
      const bh = narrow ? 19 : 21;
      // Подпись справа-снизу от точки, чтобы не закрывать сам пункт.
      let bx = x + 6;
      let by = y + 5;
      if (bx + bw > w - 3) bx = x - 6 - bw;
      bx = clamp(bx, 3, Math.max(3, w - bw - 3));
      by = clamp(by, 28, Math.max(28, h - bh - 64));
      const overlaps = (p) => bx < p.x + p.w + 2 && bx + bw + 2 > p.x && by < p.y + p.h + 2 && by + bh + 2 > p.y;
      // Не перекрываем плашки секторов: пробуем другие стороны от точки, иначе пропускаем подпись.
      const cands = [[x + 6, y + 5], [x + 6, y - 5 - bh], [x - 6 - bw, y + 5], [x - 6 - bw, y - 5 - bh]];
      let placedOk = false;
      for (const [cx0, cy0] of cands) {
        bx = clamp(cx0, 3, Math.max(3, w - bw - 3));
        by = clamp(cy0, 28, Math.max(28, h - bh - 64));
        if (!avoid.some(overlaps) && !placed.some(overlaps)) { placedOk = true; break; }
      }
      if (!placedOk) continue;
      placed.push({ x: bx, y: by, w: bw, h: bh });
      boxes.push({ x: bx, y: by, w: bw, h: bh, name, air, px: x, py: y });
    }
    for (const b of boxes) {
      ctx.fillStyle = b.air ? "#fbbf24" : "#93c5fd";
      ctx.beginPath();
      ctx.arc(b.px, b.py, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(10, 14, 10, 0.8)";
      ctx.lineWidth = 1;
      ctx.stroke();
      roundRect(ctx, b.x, b.y, b.w, b.h, 6);
      ctx.fillStyle = "rgba(18, 24, 18, 0.84)";
      ctx.fill();
      ctx.strokeStyle = b.air ? "rgba(251, 191, 36, 0.7)" : "rgba(243, 244, 238, 0.28)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
      ctx.shadowBlur = 2;
      ctx.fillStyle = b.air ? "#fde68a" : "#f3f4ee";
      ctx.fillText(b.name, b.x + (narrow ? 7 : 8), b.y + b.h / 2 + 0.5);
      ctx.shadowBlur = 0;
    }
    ctx.restore();
    window.__camp2dCities = boxes.map((b) => b.name);
  }

  // Компактные полупрозрачные тёмно-оливковые плашки секторов в центроидах (как бейджи 2.5D).
  function drawSectorBadges2d(ctx, w, h, state, proj) {
    const hm = hexModel;
    const narrow = w < 560;
    const nameFont = (narrow ? "700 12px" : "700 13.5px") + " system-ui, sans-serif";
    const subFont = (narrow ? "600 10.5px" : "600 12px") + " system-ui, sans-serif";
    const maxTextW = narrow ? 160 : 220;
    const boxes = [];
    const fit = (txt) => {
      if (ctx.measureText(txt).width <= maxTextW) return txt;
      let t = txt;
      while (t.length > 2 && ctx.measureText(t + "…").width > maxTextW) t = t.slice(0, -1);
      return t.trimEnd() + "…";
    };
    for (const sec of state.sectors) {
      const ll = hm.centroids.get(sec.id) || sectorLabelGeo(sec);
      let shortName = String(sec.name || sec.id).split("(")[0].trim();
      const sub = (HEX_OWNER_SHORT[sec.owner] || sec.owner) + " · ОП " + sec.importance + (sec.vpClaimed ? " ✓" : "") + (sec.salientVulnerable ? " · ⚠" : "");
      ctx.font = nameFont;
      shortName = fit(shortName);
      const w1 = ctx.measureText(shortName).width;
      ctx.font = subFont;
      const w2 = ctx.measureText(sub).width;
      const bw = Math.ceil(Math.max(w1, w2) + (narrow ? 14 : 18));
      const bh = narrow ? 33 : 38;
      const [ax, ay] = proj(ll[0], ll[1]);
      boxes.push({ id: sec.id, sec, shortName, sub, bw, bh, ax, ay, x: ax - bw / 2, y: ay - bh / 2 });
    }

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
        b.y = clamp(b.y, 30, Math.max(30, h - b.bh - 70));
      }
      if (!moved) break;
    }

    ctx.setLineDash([]);
    for (const b of boxes) {
      const sec = b.sec;
      const isSel = sec.id === selectedSectorId;
      const cx = b.x + b.bw / 2;
      const cy = b.y + b.bh / 2;
      if (Math.hypot(cx - b.ax, cy - b.ay) > Math.max(b.bw, b.bh) * 0.55) {
        ctx.beginPath();
        ctx.moveTo(b.ax, b.ay);
        ctx.lineTo(cx, cy);
        ctx.strokeStyle = "rgba(24, 28, 23, 0.55)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      roundRect(ctx, b.x, b.y, b.bw, b.bh, 8);
      ctx.fillStyle = isSel && sectorChosen ? "rgba(23, 37, 64, 0.9)" : "rgba(18, 24, 18, 0.84)";
      ctx.fill();
      ctx.strokeStyle = isSel && sectorChosen ? "#93c5fd" : HEX_BADGE_STROKE[sec.owner] || "#94a3b8";
      ctx.lineWidth = isSel && sectorChosen ? 1.8 : 1;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
      ctx.shadowBlur = 2;
      ctx.font = nameFont;
      ctx.fillStyle = "#f3f4ee";
      ctx.fillText(b.shortName, cx, b.y + b.bh * 0.35);
      ctx.font = subFont;
      ctx.fillStyle = HEX_BADGE_SUB[sec.owner] || "#e2e8f0";
      ctx.fillText(b.sub, cx, b.y + b.bh * 0.72);
      ctx.restore();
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

  function screenToLonLat(sx, sy) {
    const [wx, wy] = screenToWorld(sx, sy);
    const scale = TILE * Math.pow(2, view.zoom);
    const lon = (wx / scale) * 360 - 180;
    const yy = Math.PI * (1 - (2 * wy) / scale);
    const lat = (180 / Math.PI) * Math.atan(Math.sinh(yy));
    return [lon, lat];
  }

  // Гекс 5-км сетки под точкой экрана (обратная проекция Меркатора → локальные метры fmap).
  function hexAtScreen(sx, sy) {
    if (!hexModel || !map) return null;
    const [lon, lat] = screenToLonLat(sx, sy);
    const [mx, my] = hexModel.lonLatToM(lon, lat);
    return hexModel.mToHex(mx, my);
  }

  function labelAt(sx, sy) {
    for (const b of (map && map.labelBoxes) || []) {
      if (sx >= b.x && sx <= b.x + b.w && sy >= b.y && sy <= b.y + b.h) return b.id;
    }
    return null;
  }

  function sectorAt(sx, sy) {
    if (!map) return null;
    const lab = labelAt(sx, sy);
    if (lab) return lab;
    const hex = hexAtScreen(sx, sy);
    if (!hex) return null;
    const sec = hexModel.sectorOf(hex[0], hex[1]);
    return sec ? sec.id : null;
  }

  // Сведения о гексе для шторки сектора — тот же формат, что отдаёт 2.5D (onHexSelect).
  function buildHexInfo2d(col, row) {
    const hm = hexModel;
    const sec = hm.sectorOf(col, row);
    const [mx, my] = hm.centerM(col, row);
    const [lon, lat] = hm.mToLonLat(mx, my);
    const ch = hm.hg.owners?.[row * hm.hg.cols + col] || "N";
    const baseOwner = ch === "Z" ? "zsu" : ch === "R" ? "rf" : ch === "C" ? "contested" : "neutral";
    const live = sec ? (getState().sectors || []).find((s) => s.id === sec.id) : null;
    const elev = hm.elevAt(mx, my);
    let nearestCity = null;
    let best = Infinity;
    for (const lm of hm.landmarks) {
      const lx = lm.mx ?? lm.m?.[0] ?? lm.x;
      const ly = lm.my ?? lm.m?.[1] ?? lm.y;
      if (lx == null || ly == null) continue;
      const d = Math.hypot(mx - lx, my - ly);
      if (d < best) { best = d; nearestCity = { name: lm.name, distKm: d / 1000 }; }
    }
    return {
      col, row, sector: sec, liveSector: live || null,
      owner: live ? live.owner : baseOwner,
      oblast: sec?.oblast || (lon < 29.55 ? "Житомирська обл." : lon < 30.85 ? "Київська обл." : "Чернігівська обл."),
      nearestCity,
      isHostomel: hm.hostomel.has(col + "," + row) || sec?.id === "hostomel_bucha_irpin",
      lat, lon, mx, my,
      elevM: elev == null ? null : Math.round(elev),
    };
  }

  function selectSector(id) {
    if (!id) return;
    selectedSectorId = id;
    sectorChosen = true;
    statusNotice = "";
    activeSheet = "sector";
    render();
  }

  // Тап по 2D-карте: плашка сектора или любой 5-км гекс выбирает свой сектор.
  function handleMapTap2d(sx, sy) {
    if (!map) return;
    const lab = labelAt(sx, sy);
    const hex = hexAtScreen(sx, sy);
    if (lab) {
      selectedHex2d = null;
      if (hexModel) {
        const ll = hexModel.centroids.get(lab);
        if (ll) {
          const [mx, my] = hexModel.lonLatToM(ll[0], ll[1]);
          const ch = hexModel.mToHex(mx, my);
          if (ch) {
            selectedHex2d = ch;
            selectedHexInfo = buildHexInfo2d(ch[0], ch[1]);
          }
        }
      }
      selectSector(lab);
      return;
    }
    if (!hex) return;
    const sec = hexModel.sectorOf(hex[0], hex[1]);
    selectedHex2d = hex;
    selectedHexInfo = buildHexInfo2d(hex[0], hex[1]);
    if (sec) selectSector(sec.id);
    else scheduleDraw();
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
        handleMapTap2d(x, y);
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
    sectorChosen = true;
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
    const seg2d = container.querySelector("#campMode2d");
    const seg25d = container.querySelector("#campMode25d");
    const btnAngle = container.querySelector("#campCamAngle");

    if (host25d) host25d.style.display = is25d ? "block" : "none";
    if (canvas2d) canvas2d.style.display = is25d ? "none" : "block";
    if (attr2d) attr2d.style.display = is25d ? "none" : "block";
    if (seg2d) {
      seg2d.classList.toggle("active", !is25d);
      seg2d.setAttribute("aria-pressed", is25d ? "false" : "true");
    }
    if (seg25d) {
      seg25d.classList.toggle("active", is25d);
      seg25d.setAttribute("aria-pressed", is25d ? "true" : "false");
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
        missions: missionList,
        onSectorSelect(secId) {
          if (!secId) return;
          selectedSectorId = secId;
          sectorChosen = true;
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
      geo25d.syncCampaignState(getState(), selectedSectorId, sectorChosen);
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
      ensureHexGridReady();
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
    // Только собственный бой сектора; чужой бой по запасной привязке не запускаем.
    const m = dedicatedMissionsFor(sectorId)[0] || null;
    if (!m) {
      statusNotice = "Бой пока не готов";
      updatePanels();
      return;
    }
    const scenId = m.id;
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
    const isNonCombatAction = (a) => !!a.nonCombat || a.isCombat === false;
    const combatActions = allowed.actions.filter((a) => !isNonCombatAction(a));
    const nonCombatActions = allowed.actions.filter((a) => isNonCombatAction(a));
    const primaryCombat = combatActions[0] || null;
    const secondaryCombat = combatActions.slice(1);
    const secData = dataSectorById.get(selSector.id) || selSector;
    const dedicated = dedicatedMissionsFor(selSector.id);
    const linkedMission = dedicated[0] || null;
    const sectorMissions = missionList.filter((m) => m.sectorId === selSector.id && !dedicated.includes(m));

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

      ${dedicated.length ? dedicated.map((dm) => `
        <div class="tvd-linked-mission">
          <div class="tvd-linked-label">Исторический бой сектора</div>
          <div class="tvd-linked-title">⚔ ${esc(dm.shortTitle || dm.title)}</div>
          <div class="tvd-linked-sub">${esc(dm.scaleLabel || "")} · ${esc(dm.date || "")}</div>
        </div>
      `).join("") : `
        <div class="tvd-linked-mission tvd-battle-not-ready" data-battle-not-ready="1">
          <div class="tvd-linked-label">Бой сектора</div>
          <div class="tvd-linked-title">Бой пока не готов</div>
          <div class="tvd-linked-sub">Для этого сектора ещё нет своего сценария боя. Разведка и другие действия штаба доступны.</div>
        </div>
      `}

      <div class="tvd-sheet-actions">
        ${primaryCombat && dedicated.length ? `
          <button type="button" class="tvd-sheet-btn primary wide" data-act="${esc(primaryCombat.type || primaryCombat.id)}" data-noncombat="0">
            <span>⚔ Планировать бой · ${esc(String(primaryCombat.label || "").split(" (")[0])} →</span>
            <small>${esc(primaryCombat.desc)}</small>
          </button>
        ` : ""}

        ${secondaryCombat.length || nonCombatActions.length ? `
          <div class="tvd-sheet-subactions">
            ${(dedicated.length ? secondaryCombat : []).map((a) => `
              <button type="button" class="tvd-sheet-btn" data-act="${esc(a.type || a.id)}" data-noncombat="0">
                <span>${esc(a.label)}</span>
                <small>${esc(a.desc)}</small>
              </button>
            `).join("")}
            ${nonCombatActions.map((a) => `
              <button type="button" class="tvd-sheet-btn ghost" data-act="${esc(a.type || a.id)}" data-noncombat="1">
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

    const scorePop = container.querySelector("#campScoreExplain");
    if (scorePop) scorePop.classList.toggle("open", !!scoreExplainOpen);
    statusPill?.setAttribute("aria-expanded", scoreExplainOpen ? "true" : "false");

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
      geo25d.syncCampaignState(state, selectedSectorId, sectorChosen);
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
          <canvas id="campMapCanvas" role="img" aria-label="2D-топокарта Северного ТВД с гексами 5 км"></canvas>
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
            <div class="camp-mode-seg" id="campModeSeg" role="group" aria-label="Режим карты ТВД">
              <button id="campMode2d" class="camp-mode-seg-btn" type="button" data-map-mode="2d" aria-pressed="false" title="2D-топокарта OpenTopoMap">2D</button>
              <button id="campMode25d" class="camp-mode-seg-btn active" type="button" data-map-mode="25d" aria-pressed="true" title="2.5D-рельеф">2.5D</button>
            </div>
            <button id="campCamAngle" class="tvd-glass-btn compact" type="button" title="Угол камеры">Сверху</button>
          </div>
        </div>

        <!-- Плавающий верхний правый статус-пил -->
        <div class="tvd-hud-tr">
          <button id="campStatusPill" class="tvd-status-pill" type="button" aria-expanded="false" aria-controls="campScoreExplain" title="ОП — Очки победы (контроль секторов и исход боёв). Дов. — Доверие штаба (доступ к резервам, технике и поддержке). Нажмите, чтобы показать пояснение."></button>
          <div id="campScoreExplain" class="camp-score-explain" role="note" aria-label="Что значат ОП и Дов.">
            <div><b>ОП</b> — Очки победы <span>(контроль секторов и исход боёв)</span></div>
            <div><b>Дов.</b> — Доверие штаба <span>(доступ к резервам, технике и поддержке)</span></div>
            <div class="camp-score-colors"><span><i class="zsu"></i>синий — ЗСУ</span><span><i class="contested"></i>жёлтый — бои</span><span><i class="rf"></i>красный — РФ</span></div>
          </div>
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
    container.querySelector("#campMode2d")?.addEventListener("click", () => {
      if (mapMode !== "2d") setMapMode("2d");
    });
    container.querySelector("#campMode25d")?.addEventListener("click", () => {
      if (mapMode !== "25d") setMapMode("25d");
    });
    container.querySelector("#campCamAngle")?.addEventListener("click", () => {
      if (!geo25d) return;
      geo25d.setPreset(geo25d.getPreset() === "top" ? "25d" : "top");
      syncMapModeUi();
    });
    container.querySelector("#campStatusPill")?.addEventListener("click", () => {
      scoreExplainOpen = !scoreExplainOpen;
      updatePanels();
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
