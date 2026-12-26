// ui/map.js — карта OpenTopoMap на canvas: тайлы, перетаскивание, масштаб z12–17,
// перевод координат гекса 100 м (flat-top odd-q, 185×120) в экран, гексовая сетка и слой проходимости.
// Игровых правил здесь нет: слои игры рисует app.js через переданный drawOverlay.

import {
  HEX_D, HEX_S, HEX_COLS, HEX_ROWS,
  GEO_NORTH, GEO_WEST, GEO_KY, GEO_KX,
  hexCenterM, latLngToHex,
} from "../engine/hex.js";

export const COLS = HEX_COLS, ROWS = HEX_ROWS;
const NORTH = GEO_NORTH, WEST = GEO_WEST;
const EAST_M = HEX_S + (COLS - 1) * 1.5 * HEX_S + HEX_S;
const SOUTH_M = HEX_D / 2 + HEX_D / 2 + (ROWS - 1) * HEX_D + HEX_D / 2;
const SOUTH = NORTH - SOUTH_M / GEO_KY;
const EAST = WEST + EAST_M / GEO_KX;

function mercX(lon, z) { return (lon + 180) / 360 * 256 * Math.pow(2, z); }
function mercY(lat, z) {
  const r = lat * Math.PI / 180;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 256 * Math.pow(2, z);
}
function lonOf(x, z) { return x / (256 * Math.pow(2, z)) * 360 - 180; }
function latOf(y, z) {
  const n = Math.PI - 2 * Math.PI * y / (256 * Math.pow(2, z));
  return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

export function createMap(canvas, opts = {}) {
  const ctx = canvas.getContext("2d");
  let zoom = 15, cx = 0, cy = 0;
  let cells = null, groundState = "dry";
  let showGrid = true, showDebug = false, showTopoUnderlay = true;
  const tiles = new Map();
  let tilesLoaded = 0, tilesFailed = 0;
  let drawOverlay = opts.drawOverlay || null;
  let onStatus = opts.onStatus || null;
  let pending = false;

  // Кэш смещений 6 вершин гекса в экранных пикселях для текущего zoom
  let cachedZoom = -1;
  let vertsPx = [[0,0],[0,0],[0,0],[0,0],[0,0],[0,0]];
  let vertsFillPx = [[0,0],[0,0],[0,0],[0,0],[0,0],[0,0]];
  let pxPer100X = 1, pxPer100Y = 1;

  function ensureScaleCache() {
    if (cachedZoom === zoom) return;
    cachedZoom = zoom;
    const lat0 = NORTH - (SOUTH_M / 2) / GEO_KY;
    const lon0 = WEST + (EAST_M / 2) / GEO_KX;
    const x0 = mercX(lon0, zoom), y0 = mercY(lat0, zoom);
    pxPer100X = mercX(lon0 + 100 / GEO_KX, zoom) - x0;
    pxPer100Y = mercY(lat0 - 100 / GEO_KY, zoom) - y0;
    const rx = (HEX_S / 100) * pxPer100X;
    const ry = (HEX_S / 100) * pxPer100Y;
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      const dx = Math.cos(a) * rx, dy = Math.sin(a) * ry;
      vertsPx[i] = [dx, dy];
      vertsFillPx[i] = [dx * 1.02, dy * 1.02];
    }
  }

  function metersToScreen(mx, my) {
    const lat = NORTH - my / GEO_KY;
    const lon = WEST + mx / GEO_KX;
    return [mercX(lon, zoom) - cx + canvas.width / 2, mercY(lat, zoom) - cy + canvas.height / 2];
  }

  function center(col, row) {
    const [mx, my] = hexCenterM(col, row);
    return metersToScreen(mx, my);
  }

  // Плавная интерполяция между двумя гексами (или по дробной координате) для анимации
  function centerF(fx, fy) {
    if (Array.isArray(fx) && Array.isArray(fy)) {
      const [mx1, my1] = hexCenterM(fx[0], fx[1]);
      const [mx2, my2] = hexCenterM(fy[0], fy[1]);
      return metersToScreen(mx1, my1);
    }
    const c = Math.round(fx), r = Math.round(fy);
    if (Math.abs(fx - c) < 1e-6 && Math.abs(fy - r) < 1e-6) return center(c, r);
    const mx = HEX_S + fx * 1.5 * HEX_S;
    const c0 = Math.floor(fx), t = fx - c0;
    const o0 = (c0 & 1) ? 50 : 0, o1 = ((c0 + 1) & 1) ? 50 : 0;
    const my = 50 + fy * 100 + o0 + (o1 - o0) * t;
    return metersToScreen(mx, my);
  }

  function centerLerp(fromHex, toHex, t) {
    const [mx1, my1] = hexCenterM(fromHex[0], fromHex[1]);
    const [mx2, my2] = hexCenterM(toHex[0], toHex[1]);
    return metersToScreen(mx1 + (mx2 - mx1) * t, my1 + (my2 - my1) * t);
  }

  function corner(col, row) {
    ensureScaleCache();
    const [px, py] = center(col, row);
    return [px - vertsPx[0][0], py - Math.abs(vertsPx[1][1])];
  }

  function cellSize() {
    ensureScaleCache();
    return [pxPer100X, pxPer100Y];
  }

  function traceHex(c, col, row, scale = 1) {
    ensureScaleCache();
    const [px, py] = center(col, row);
    const v = scale === 1 ? vertsPx : vertsFillPx;
    if (scale !== 1 && scale !== 1.02) {
      c.moveTo(px + vertsPx[0][0] * scale, py + vertsPx[0][1] * scale);
      for (let i = 1; i < 6; i++) c.lineTo(px + vertsPx[i][0] * scale, py + vertsPx[i][1] * scale);
    } else {
      c.moveTo(px + v[0][0], py + v[0][1]);
      for (let i = 1; i < 6; i++) c.lineTo(px + v[i][0], py + v[i][1]);
    }
    c.closePath();
  }

  function fillHex(c, col, row, scale = 1.02) {
    c.beginPath();
    traceHex(c, col, row, scale);
    c.fill();
  }

  function strokeHex(c, col, row, scale = 1) {
    c.beginPath();
    traceHex(c, col, row, scale);
    c.stroke();
  }

  function cellAtScreen(sx, sy) {
    const wx = sx + cx - canvas.width / 2, wy = sy + cy - canvas.height / 2;
    const lon = lonOf(wx, zoom), lat = latOf(wy, zoom);
    const [col, row] = latLngToHex(lat, lon);
    if (col < 0 || row < 0 || col >= COLS || row >= ROWS) return null;
    return [col, row];
  }

  function resize() {
    canvas.width = window.innerWidth; canvas.height = window.innerHeight;
    draw();
  }

  function centerOn(col, row, z) {
    if (z) zoom = Math.max(12, Math.min(17, z));
    const [mx, my] = hexCenterM(Math.round(col), Math.round(row));
    const lat = NORTH - my / GEO_KY, lon = WEST + mx / GEO_KX;
    cx = mercX(lon, zoom); cy = mercY(lat, zoom);
    draw();
  }

  function fitAll() {
    for (let z = 17; z >= 11; z--) {
      const w = mercX(EAST, z) - mercX(WEST, z), h = mercY(SOUTH, z) - mercY(NORTH, z);
      if (w <= canvas.width - 20 && h <= canvas.height - 20) { zoom = Math.max(12, z); break; }
    }
    centerOn(Math.floor(COLS / 2), Math.floor(ROWS / 2));
  }

  function setZoom(z, sx, sy) {
    z = Math.max(12, Math.min(17, z));
    if (z === zoom) return;
    if (sx === undefined) { sx = canvas.width / 2; sy = canvas.height / 2; }
    const wx = sx + cx - canvas.width / 2, wy = sy + cy - canvas.height / 2;
    const k = Math.pow(2, z - zoom);
    zoom = z;
    cx = wx * k - sx + canvas.width / 2;
    cy = wy * k - sy + canvas.height / 2;
    draw();
  }
  function panBy(dx, dy) { cx += dx; cy += dy; draw(); }
  function setCenterPx(x, y) { cx = x; cy = y; draw(); }
  function getCenterPx() { return [cx, cy]; }

  function tile(z, x, y) {
    const key = z + "/" + x + "/" + y;
    let t = tiles.get(key);
    if (t) return t;
    const img = new Image();
    t = { img, ok: false };
    img.onload = () => { t.ok = true; tilesLoaded++; draw(); status(); };
    img.onerror = () => { t.failed = true; tilesFailed++; status(); };
    const sub = "abc"[(x + y) % 3];
    img.src = "https://" + sub + ".tile.opentopomap.org/" + z + "/" + x + "/" + y + ".png";
    tiles.set(key, t);
    return t;
  }

  function drawTiles() {
    const n = Math.pow(2, zoom);
    const left = cx - canvas.width / 2, top = cy - canvas.height / 2;
    const x0 = Math.floor(left / 256), x1 = Math.floor((left + canvas.width) / 256);
    const y0 = Math.floor(top / 256), y1 = Math.floor((top + canvas.height) / 256);
    let want = 0, have = 0;
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
      if (tx < 0 || ty < 0 || tx >= n || ty >= n) continue;
      want++;
      const t = tile(zoom, tx, ty);
      if (t.ok) { have++; ctx.drawImage(t.img, Math.round(tx * 256 - left), Math.round(ty * 256 - top)); }
    }
    window.__tiles = { want, have, loaded: tilesLoaded, failed: tilesFailed };
  }

  function visibleRange() {
    const lonA = lonOf(cx - canvas.width / 2, zoom), latA = latOf(cy - canvas.height / 2, zoom);
    const lonB = lonOf(cx + canvas.width / 2, zoom), latB = latOf(cy + canvas.height / 2, zoom);
    const mxA = (lonA - WEST) * GEO_KX, myA = (NORTH - latA) * GEO_KY;
    const mxB = (lonB - WEST) * GEO_KX, myB = (NORTH - latB) * GEO_KY;
    const stepX = 1.5 * HEX_S;
    return {
      c0: Math.max(0, Math.floor((mxA - HEX_S) / stepX) - 2),
      c1: Math.min(COLS, Math.ceil((mxB - HEX_S) / stepX) + 2),
      r0: Math.max(0, Math.floor(myA / HEX_D) - 2),
      r1: Math.min(ROWS, Math.ceil(myB / HEX_D) + 2),
    };
  }

  function vPass(c) { const p = c.vehicle.passableByGround; return p ? p[groundState] : c.vehicle.passable; }
  function mult(m) { return m.multiplierByGround ? m.multiplierByGround[groundState] : m.multiplier; }
  function debugColor(c) {
    const v = c.vehicle;
    if (!vPass(c)) return "rgba(200,30,30,.24)";
    if (v.mode === "road") {
      if (c.roadSurface === "dirt") return "rgba(150,110,50,.24)";
      if (c.roadSurface === "firm") return "rgba(190,170,90,.24)";
      return "rgba(40,160,60,.18)";
    }
    if (mult(v) < 1) return "rgba(240,130,20,.24)";
    return "rgba(230,200,40,.14)";
  }

  function forEachVisible(fn) {
    const v = visibleRange();
    for (let r = v.r0; r < v.r1; r++) for (let c = v.c0; c < v.c1; c++) {
      fn(c, r);
    }
  }

  function drawDebug() {
    if (!cells) return;
    forEachVisible((c, r) => {
      ctx.fillStyle = debugColor(cells[r][c]);
      fillHex(ctx, c, r, 1.02);
    });
  }

  function drawGrid() {
    ensureScaleCache();
    ctx.save();
    ctx.strokeStyle = "rgba(24, 30, 26, 0.22)";
    ctx.lineWidth = zoom >= 15 ? 0.75 : 0.55;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    forEachVisible((c, r) => {
      traceHex(ctx, c, r, 1);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    const p0 = metersToScreen(0, 0), p1 = metersToScreen(EAST_M, SOUTH_M);
    ctx.strokeStyle = "rgba(180,0,0,.8)"; ctx.lineWidth = 2;
    ctx.strokeRect(p0[0], p0[1], p1[0] - p0[0], p1[1] - p0[1]);
  }

  function drawTacticalBase() {
    if (!cells) return;
    const colors = {
      forest: "#98b882",
      buildings: "#c6bab2",
      road: "#d8c89e",
      runway: "#adb4bc",
      water: "#7cb4dc",
      marsh: "#a2c6ba",
      bridge: "#c8b288",
      railway: "#9e988e",
      field: "#d9d6c0",
    };
    forEachVisible((c, r) => {
      const cell = cells[r][c];
      ctx.fillStyle = colors[cell && cell.terrain] || "#d9d6c0";
      fillHex(ctx, c, r, 1.03);
    });
  }

  function drawNow() {
    pending = false;
    if (canvas.style.display === "none") return;
    ctx.fillStyle = "#d8d4c8";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (showTopoUnderlay) drawTiles();
    else drawTacticalBase();
    if (showDebug) drawDebug();
    if (showGrid) drawGrid();
    if (drawOverlay) drawOverlay(ctx);
  }
  function draw() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(drawNow);
  }
  function status() {
    if (onStatus) onStatus({ zoom, tiles: window.__tiles || {}, tilesFailed });
  }

  return {
    ctx, corner, center, centerF, centerLerp, cellSize, cellAtScreen,
    traceHex, fillHex, strokeHex,
    resize, centerOn, fitAll, setZoom, panBy,
    setCenterPx, getCenterPx, draw, visibleRange, forEachVisible,
    get zoom() { return zoom; },
    setCells(c, g) { cells = c; if (g) groundState = g; },
    cell(col, row) { return cells && cells[row] ? cells[row][col] : null; },
    setGrid(v) { showGrid = v; draw(); },
    setDebug(v) { showDebug = v; draw(); },
    setTopoUnderlay(v) { showTopoUnderlay = !!v; draw(); },
    get showGrid() { return showGrid; },
    get showDebug() { return showDebug; },
    get showTopoUnderlay() { return showTopoUnderlay; },
    setOverlay(fn) { drawOverlay = fn; },
    tileStats: () => window.__tiles || {},
  };
}


/**
 * Отрисовка инженерного слоя (минные поля, уровни фортификации, разрушение зданий) на 2D-карте.
 */
export function drawEngineeringOverlay(ctx, map, v) {
  const eng = v && v.engineering;
  if (!eng || !map) return;

  // 1. Минные поля (свои и обнаруженные)
  for (const mf of (eng.minefields || [])) {
    const [px, py] = map.center(mf.q, mf.r);
    const sz = Math.max(8, map.cellSize() * 0.42);
    ctx.save();
    if (mf.breached) {
      ctx.fillStyle = "rgba(34, 197, 94, 0.16)";
      ctx.strokeStyle = "rgba(22, 163, 74, 0.85)";
      ctx.setLineDash([4, 3]);
    } else if (!mf.armed) {
      ctx.fillStyle = "rgba(59, 130, 246, 0.14)";
      ctx.strokeStyle = "rgba(37, 99, 235, 0.85)";
      ctx.setLineDash([3, 3]);
    } else {
      ctx.fillStyle = mf.type === "at" ? "rgba(217, 119, 6, 0.13)" : "rgba(220, 38, 38, 0.11)";
      ctx.strokeStyle = mf.type === "at" ? "rgba(180, 83, 9, 0.90)" : "rgba(185, 28, 28, 0.90)";
    }
    ctx.lineWidth = 1.6;
    map.fillHex(ctx, mf.q, mf.r, 0.92);
    map.strokeHex(ctx, mf.q, mf.r, 0.88);
    ctx.setLineDash([]);

    // Тонкая диагональная штриховка для боевого неразминированного поля
    if (!mf.breached && mf.armed) {
      ctx.beginPath();
      ctx.moveTo(px - sz * 0.6, py - sz * 0.4);
      ctx.lineTo(px + sz * 0.6, py + sz * 0.4);
      ctx.moveTo(px + sz * 0.6, py - sz * 0.4);
      ctx.lineTo(px - sz * 0.6, py + sz * 0.4);
      ctx.strokeStyle = "rgba(185, 28, 28, 0.45)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    const label = mf.breached ? "ПРОХ" : (!mf.armed ? "БЕЗП" : (mf.type === "controllable" ? "УМП" : mf.type === "at" ? "ПТМ" : mf.type === "ap" ? "ППМ" : "МИН"));
    ctx.font = "700 9px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = mf.breached ? "#14532d" : (!mf.armed ? "#1e3a8a" : "#7f1d1d");
    ctx.fillText(label, px, py + sz * 0.55);
    ctx.restore();
  }

  // 2. Уровни инженерной подготовки обороны (ОК1 / ОК2 / ОК3)
  for (const f of (eng.fortifications || [])) {
    if (!f.shortRu) continue;
    const [px, py] = map.center(f.q, f.r);
    const sz = Math.max(8, map.cellSize() * 0.42);
    ctx.save();
    ctx.fillStyle = "rgba(63, 98, 18, 0.85)";
    ctx.fillRect(px - 13, py - sz - 6, 26, 11);
    ctx.font = "700 8px system-ui, sans-serif";
    ctx.fillStyle = "#ecfccb";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(f.shortRu, px, py - sz - 0.5);
    ctx.restore();
  }
}
