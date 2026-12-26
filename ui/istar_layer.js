// ui/istar_layer.js — слой ISTAR для тактической карты FragO (Этап 1).
// Контакты разведки (уровень обнаружения формой значка, круг ошибки положения, давность),
// зоны NAI / TAI (подготовка Этапа 2), мобильная карточка контакта и нижняя панель матрицы задач ISTAR.
// Чистый ES-модуль без зависимостей: координаты берутся из переданного view (например, ui/map.js).

export const ISTAR_LEVELS = ["detected", "identified", "confirmed"];

export const ISTAR_LEVEL_LABELS = {
  detected: "Обнаружен",
  identified: "Опознан",
  confirmed: "Подтверждён",
};

export const ISTAR_LEVEL_HINTS = {
  detected: "Контакт не классифицирован",
  identified: "Определён тип цели",
  confirmed: "Цель подтверждена несколькими источниками",
};

export const ISTAR_UNIT_TYPE_LABELS = {
  armor: "Бронетехника",
  tank: "Танки",
  mech: "Механизированный отряд",
  infantry: "Пехота",
  airassault: "Десантно-штурмовой отряд",
  arty: "Артиллерия",
  artillery: "Артиллерия",
  mortar: "Миномёты",
  atgm: "ПТРК",
  manpads: "ПЗРК",
  airdefense: "ПВО",
  recon: "Разведка",
  air: "Авиация / БпЛА",
  uav: "БпЛА",
  helicopter: "Вертолёты",
  hq: "Пункт управления",
  engineer: "Инженерный отряд",
  logistics: "Тыл / снабжение",
  vehicle: "Автотранспорт",
  unknown: "Тип не установлен",
};

export const MAX_ISTAR_ZONES = 3;

const SQRT3 = Math.sqrt(3);
const HOSTILE_FILL = "#ff8080";
const HOSTILE_FILL_SOFT = "#f2a3a3";
const HOSTILE_STROKE = "#3b0a0a";
const INK = "#1c0b0b";

// ---------------------------------------------------------------------------
// Утилиты данных
// ---------------------------------------------------------------------------

function num(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function firstNum(...vals) {
  for (const v of vals) {
    const n = num(v);
    if (n !== null) return n;
  }
  return null;
}

function firstStr(...vals) {
  for (const v of vals) {
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return null;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

/** Гекс из разных форм: [col,row] | {col,row} | {q,r} | {x,y}. */
export function normalizeHex(h) {
  if (!h) return null;
  if (Array.isArray(h)) {
    const c = num(h[0]), r = num(h[1]);
    return c !== null && r !== null ? [c, r] : null;
  }
  if (typeof h === "object") {
    const c = firstNum(h.col, h.q, h.x, h.c);
    const r = firstNum(h.row, h.r, h.y);
    return c !== null && r !== null ? [c, r] : null;
  }
  return null;
}

/** Уровень контакта: detected | identified | confirmed (принимает русские и числовые варианты). */
export function normalizeLevel(contact) {
  const c = contact || {};
  let raw = c.level ?? c.confidenceLevel ?? c.detectionLevel ?? c.identification ?? c.contactLevel;
  if (raw === undefined && typeof c.confidence === "string") raw = c.confidence;
  if (raw === undefined && typeof c.contact === "string" && c.contact !== "lost") raw = c.contact;
  if (typeof raw === "number") {
    if (raw >= 3 || raw >= 0.85) return "confirmed";
    if (raw >= 2 || raw >= 0.5) return "identified";
    return "detected";
  }
  const s = String(raw ?? "").toLowerCase().trim();
  if (!s) {
    const cn = num(c.confidence);
    if (cn !== null) return cn >= 0.85 ? "confirmed" : cn >= 0.5 ? "identified" : "detected";
    return "detected";
  }
  if (/confirm|подтверж|verified|positive/.test(s)) return "confirmed";
  if (/identif|опознан|распознан|classified|recogni/.test(s)) return "identified";
  return "detected";
}

export function isLastKnown(contact) {
  const c = contact || {};
  if (c.last_known === true || c.lastKnown === true || c.stale === true || c.lost === true) return true;
  const st = String(c.status ?? c.state ?? c.contact ?? "").toLowerCase();
  return st === "last_known" || st === "lastknown" || st === "lost";
}

export function contactAgeTurns(contact) {
  const c = contact || {};
  const a = firstNum(c.ageTurns, c.age_turns, c.contactAge, c.age, c.delayTurns, c.delay_turns, c.delay);
  return a === null ? 0 : Math.max(0, Math.round(a));
}

export function contactErrorHexes(contact) {
  const c = contact || {};
  const e = firstNum(c.errorHexes, c.errorRadiusHexes, c.cepHexes, c.positionErrorHexes, c.error_hexes, c.positionError, c.errorRadius);
  return e === null ? 0 : Math.max(0, e);
}

function contactSource(c) {
  const s = c.source ?? c.sensor ?? c.sourceName ?? c.observer;
  if (Array.isArray(s)) return s.map((x) => (typeof x === "object" ? (x.name || x.id || "") : x)).filter(Boolean).join(", ") || null;
  if (s && typeof s === "object") return firstStr(s.name, s.label, s.id);
  return firstStr(s);
}

function contactUnitType(c) {
  const t = c.unitType ?? c.type ?? c.kind ?? c.symbol ?? c.unit_type;
  if (t && typeof t === "object") return firstStr(t.id, t.type, t.name);
  return firstStr(t);
}

export function unitTypeLabel(type) {
  if (!type) return ISTAR_UNIT_TYPE_LABELS.unknown;
  const k = String(type).toLowerCase();
  return ISTAR_UNIT_TYPE_LABELS[k] || String(type);
}

function pluralHex(n) {
  if (!Number.isInteger(n)) return "гекса";
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return "гексов";
  if (b === 1) return "гекс";
  if (b >= 2 && b <= 4) return "гекса";
  return "гексов";
}

function fmtNum(n) {
  if (n === null || n === undefined) return "—";
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10).replace(".", ",");
}

// ---------------------------------------------------------------------------
// Адаптер координат view
// ---------------------------------------------------------------------------

function pt(p) {
  if (!p) return null;
  if (Array.isArray(p)) return Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [p[0], p[1]] : null;
  if (typeof p === "object" && Number.isFinite(p.x) && Number.isFinite(p.y)) return [p.x, p.y];
  return null;
}

/**
 * Приводит view к { hexToScreen(col,row), stepPx, vertexPx, dpr }.
 * Поддерживает: view.hexToScreen, view.center (как у ui/map.js), view.map.center,
 * view.hexToWorld + camera/scale/offset, либо прямые экранные x/y у объектов + hexRadiusPx.
 */
export function resolveView(view, ctx) {
  const v = view || {};
  const map = v.map && typeof v.map === "object" ? v.map : null;
  let hexToScreen = null;

  const direct = typeof v.hexToScreen === "function" ? v.hexToScreen
    : typeof v.center === "function" ? v.center
    : typeof v.hexCenter === "function" ? v.hexCenter
    : map && typeof map.hexToScreen === "function" ? map.hexToScreen
    : map && typeof map.center === "function" ? map.center
    : null;

  if (direct) {
    const owner = (direct === v.hexToScreen || direct === v.center || direct === v.hexCenter) ? v : map;
    hexToScreen = (c, r) => pt(direct.call(owner, c, r));
  } else if (typeof v.hexToWorld === "function") {
    const cam = v.camera || {};
    const scale = firstNum(v.scale, cam.scale, cam.zoom, 1) || 1;
    const off = pt(v.offset) || pt(cam.offset) || [firstNum(v.offsetX, cam.offsetX, 0), firstNum(v.offsetY, cam.offsetY, 0)];
    const camPos = pt(cam) || [firstNum(cam.x, 0), firstNum(cam.y, 0)];
    hexToScreen = (c, r) => {
      const w = pt(v.hexToWorld(c, r));
      if (!w) return null;
      return [(w[0] - camPos[0]) * scale + off[0], (w[1] - camPos[1]) * scale + off[1]];
    };
  }

  // Расстояние между центрами соседних гексов в экранных пикселях.
  let stepPx = firstNum(v.hexStepPx, v.hexSpacingPx, v.hexSizePx);
  if (stepPx === null) {
    const csFn = typeof v.cellSize === "function" ? v.cellSize : map && typeof map.cellSize === "function" ? map.cellSize : null;
    if (csFn) {
      const cs = csFn.call(typeof v.cellSize === "function" ? v : map);
      stepPx = Array.isArray(cs) ? num(cs[0]) : num(cs);
    }
  }
  if (stepPx === null && hexToScreen) {
    const a = hexToScreen(10, 10), b = hexToScreen(12, 10);
    if (a && b) stepPx = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
  }
  const radiusPx = firstNum(v.hexRadiusPx, v.hexRadius);
  if (stepPx === null && radiusPx !== null) stepPx = radiusPx * SQRT3;
  if (stepPx === null || !(stepPx > 0)) stepPx = 32;

  const dpr = firstNum(v.dpr, v.pixelRatio, 1) || 1;
  const canvas = ctx && ctx.canvas ? ctx.canvas : null;
  return {
    hexToScreen,
    stepPx,
    vertexPx: stepPx / SQRT3,
    dpr,
    width: canvas ? canvas.width / dpr : (typeof window !== "undefined" ? window.innerWidth : 1000),
    height: canvas ? canvas.height / dpr : (typeof window !== "undefined" ? window.innerHeight : 800),
    raw: v,
  };
}

function objectScreen(obj, rv) {
  const o = obj || {};
  const sp = pt(o.screen) || pt(o.screenPos);
  if (sp) return sp;
  const sx = firstNum(o.sx, o.screenX, o.px), sy = firstNum(o.sy, o.screenY, o.py);
  if (sx !== null && sy !== null) return [sx, sy];
  const hex = normalizeHex(o.hex) || normalizeHex(o.position) || normalizeHex(o.pos)
    || (firstNum(o.col, o.q) !== null ? normalizeHex({ col: firstNum(o.col, o.q), row: firstNum(o.row, o.r) }) : null)
    || (firstNum(o.x) !== null && firstNum(o.y) !== null ? [num(o.x), num(o.y)] : null);
  if (hex && rv.hexToScreen && o.coords !== "screen") {
    const p = rv.hexToScreen(hex[0], hex[1]);
    if (p) return p;
  }
  if (hex && (!rv.hexToScreen || o.coords === "screen")) return hex;
  return null;
}

function objectHex(obj) {
  const o = obj || {};
  return normalizeHex(o.hex) || normalizeHex(o.position) || normalizeHex(o.pos)
    || (firstNum(o.col, o.q) !== null && firstNum(o.row, o.r) !== null ? [firstNum(o.col, o.q), firstNum(o.row, o.r)] : null)
    || (firstNum(o.x) !== null && firstNum(o.y) !== null && o.coords !== "screen" ? [num(o.x), num(o.y)] : null);
}

// ---------------------------------------------------------------------------
// Рисование контактов
// ---------------------------------------------------------------------------

function hexPath(ctx, cx, cy, rv, col, row, scale = 1) {
  // Вершины flat-top гекса через проекцию, если она есть (учитывает неравный масштаб X/Y карты).
  const c = rv.hexToScreen && col !== undefined ? rv.hexToScreen(col, row) : null;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    let x, y;
    if (c && col !== undefined) {
      const S = rv.vertexPx;
      const p = rv.hexToScreen(col, row);
      // смещение вершины в метрах пропорционально; берём локальный масштаб по осям
      const ex = rv.hexToScreen(col + 2, row), ey = rv.hexToScreen(col, row + 1);
      const kx = ex ? Math.hypot(ex[0] - p[0], ex[1] - p[1]) / (3 * rv.vertexPx) : 1;
      const ky = ey ? Math.abs(ey[1] - p[1]) / rv.stepPx : 1;
      x = cx + Math.cos(a) * S * kx * scale;
      y = cy + Math.sin(a) * S * ky * scale;
    } else {
      x = cx + Math.cos(a) * rv.vertexPx * scale;
      y = cy + Math.sin(a) * rv.vertexPx * scale;
    }
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function diamondPath(ctx, cx, cy, rx, ry) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
}

function drawGlyph(ctx, kind, cx, cy, w, h) {
  const k = String(kind || "").toLowerCase();
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = Math.max(1.4, w * 0.11);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const L = cx - w / 2, R = cx + w / 2, T = cy - h / 2, B = cy + h / 2;
  ctx.beginPath();
  if (k === "infantry" || k === "airassault" || k === "mech_infantry") {
    ctx.moveTo(L, T); ctx.lineTo(R, B);
    ctx.moveTo(R, T); ctx.lineTo(L, B);
    if (k === "airassault") { ctx.moveTo(L, cy); ctx.lineTo(R, cy); }
    ctx.stroke();
  } else if (k === "mech" || k === "armor" || k === "tank" || k === "vehicle") {
    ctx.ellipse(cx, cy, w * 0.46, h * 0.42, 0, 0, Math.PI * 2);
    ctx.stroke();
    if (k === "tank" || k === "armor") { ctx.moveTo(cx, cy); ctx.lineTo(R + w * 0.05, cy - h * 0.1); ctx.stroke(); }
  } else if (k === "arty" || k === "artillery" || k === "mortar") {
    ctx.arc(cx, cy, Math.max(2, w * 0.2), 0, Math.PI * 2);
    ctx.fill();
    if (k === "mortar") { ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, T - h * 0.25); ctx.stroke(); }
  } else if (k === "atgm") {
    ctx.moveTo(L, cy); ctx.lineTo(R, cy);
    ctx.moveTo(R - w * 0.3, cy - h * 0.35); ctx.lineTo(R, cy); ctx.lineTo(R - w * 0.3, cy + h * 0.35);
    ctx.stroke();
  } else if (k === "manpads" || k === "airdefense" || k === "air_defense") {
    ctx.arc(cx, B, w * 0.5, Math.PI, 0);
    ctx.moveTo(cx, B); ctx.lineTo(cx, T);
    ctx.stroke();
  } else if (k === "recon") {
    ctx.moveTo(L, B); ctx.lineTo(R, T);
    ctx.stroke();
  } else if (k === "air" || k === "uav" || k === "helicopter" || k === "drone") {
    ctx.moveTo(L, cy + h * 0.25);
    ctx.quadraticCurveTo(cx - w * 0.25, T, cx, cy);
    ctx.quadraticCurveTo(cx + w * 0.25, T, R, cy + h * 0.25);
    ctx.stroke();
  } else if (k === "hq" || k === "command" || k === "command_post") {
    ctx.moveTo(L + w * 0.1, B); ctx.lineTo(L + w * 0.1, T);
    ctx.lineTo(R, T + h * 0.25); ctx.lineTo(L + w * 0.1, cy + h * 0.05);
    ctx.stroke();
  } else if (k === "engineer") {
    ctx.moveTo(L, T); ctx.lineTo(L, B); ctx.lineTo(R, B); ctx.lineTo(R, T);
    ctx.moveTo(L, cy); ctx.lineTo(R, cy);
    ctx.stroke();
  } else if (k === "logistics" || k === "supply") {
    ctx.moveTo(L, cy); ctx.lineTo(R, cy);
    ctx.stroke();
  } else {
    ctx.font = "800 " + Math.round(h * 1.25) + "px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("?", cx, cy + h * 0.05);
  }
  ctx.restore();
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

function drawBadge(ctx, text, cx, cy, opts = {}) {
  ctx.save();
  const fs = opts.fontSize || 10;
  ctx.font = "700 " + fs + "px system-ui, sans-serif";
  const w = Math.ceil(ctx.measureText(text).width) + 8;
  const h = fs + 5;
  roundRect(ctx, cx - w / 2, cy - h / 2, w, h, h / 2);
  ctx.fillStyle = opts.bg || "rgba(18, 22, 18, 0.86)";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = opts.border || "rgba(255, 255, 255, 0.28)";
  ctx.stroke();
  ctx.fillStyle = opts.color || "#f1f5f9";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, cx, cy + 0.5);
  ctx.restore();
  return [w, h];
}

function ageAlpha(age, lastKnown) {
  let a = age <= 0 ? 1 : age === 1 ? 0.86 : age === 2 ? 0.72 : age === 3 ? 0.6 : 0.5;
  if (lastKnown) a = Math.min(a, 0.62);
  return a;
}

/**
 * Отрисовка контактов ISTAR на 2D-контексте.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Array<object>} contacts
 * @param {object} view — адаптер координат (см. resolveView) + опции:
 *   selectedId, showErrorCircles=true, showAgeBadges=true, showLabels=false, symbolSizePx, maxContacts
 * @returns {Array<{contact, x, y, radius, level, lastKnown}>} экранные позиции для hit-test
 */
export function renderIstarContacts(ctx, contacts, view = {}) {
  const out = [];
  if (!ctx || !Array.isArray(contacts)) return out;
  const rv = resolveView(view, ctx);
  const mobile = rv.width <= 640;
  const baseSize = firstNum(view.symbolSizePx) ?? Math.max(mobile ? 24 : 22, Math.min(46, rv.stepPx * 0.95));
  const showErr = view.showErrorCircles !== false;
  const showAge = view.showAgeBadges !== false;
  const selectedId = view.selectedId ?? view.selectedContactId ?? null;

  ctx.save();
  if (rv.dpr !== 1) ctx.scale(rv.dpr, rv.dpr);

  // Сначала круги ошибки (под значками)
  const placed = [];
  for (const c of contacts) {
    if (!c || c.hidden === true) continue;
    const p = objectScreen(c, rv);
    if (!p) continue;
    placed.push({ c, p });
  }

  if (showErr) {
    for (const { c, p } of placed) {
      const err = contactErrorHexes(c);
      if (err <= 0) continue;
      const lastKnown = isLastKnown(c);
      const age = contactAgeTurns(c);
      const r = Math.max(err * rv.stepPx, baseSize * 0.7);
      ctx.save();
      ctx.globalAlpha = ageAlpha(age, lastKnown) * 0.9;
      ctx.beginPath();
      ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
      ctx.fillStyle = lastKnown ? "rgba(148, 163, 184, 0.08)" : "rgba(239, 68, 68, 0.09)";
      ctx.fill();
      ctx.setLineDash(lastKnown ? [2, 4] : [5, 4]);
      ctx.lineWidth = mobile ? 1.4 : 1.2;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
      ctx.stroke();
      ctx.setLineDash(lastKnown ? [2, 4] : [5, 4]);
      ctx.lineWidth = mobile ? 0.9 : 0.8;
      ctx.strokeStyle = lastKnown ? "rgba(71, 85, 105, 0.85)" : "rgba(153, 27, 27, 0.8)";
      ctx.stroke();
      ctx.restore();
    }
  }

  for (const { c, p } of placed) {
    const [x, y] = p;
    if (x < -120 || y < -120 || x > rv.width + 120 || y > rv.height + 120) continue;
    const level = normalizeLevel(c);
    const lastKnown = isLastKnown(c);
    const age = contactAgeTurns(c);
    const size = baseSize;
    const hw = size * 0.62; // полуширина ромба
    const hh = size * 0.46; // полувысота ромба
    const hex = objectHex(c);
    const selected = selectedId !== null && (c.id === selectedId || c === selectedId);

    ctx.save();
    ctx.globalAlpha = ageAlpha(age, lastKnown);
    ctx.lineJoin = "round";

    if (selected) {
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(x, y, size * 0.95, 0, Math.PI * 2);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.strokeStyle = "rgba(0,0,0,0.7)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, size * 0.95 + 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (lastKnown) {
      // Призрак последней известной позиции: пунктирное кольцо вокруг значка
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, size * 0.82, 0, Math.PI * 2);
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = "rgba(30, 41, 59, 0.85)";
      ctx.stroke();
      ctx.restore();
    }

    if (level === "detected") {
      // Обнаружен: разомкнутый пунктирный круг + пунктирный ромб без заливки + «?»
      ctx.save();
      if (lastKnown) ctx.setLineDash([4, 3]); else ctx.setLineDash([5, 3.5]);
      ctx.lineWidth = Math.max(1.8, size * 0.075);
      ctx.strokeStyle = "#7f1d1d";
      ctx.beginPath();
      ctx.arc(x, y, size * 0.6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = Math.max(1.2, size * 0.05);
      ctx.strokeStyle = HOSTILE_FILL;
      diamondPath(ctx, x, y, hw * 0.78, hh * 0.78);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = "800 " + Math.round(size * 0.62) + "px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.strokeText("?", x, y + 1);
      ctx.fillStyle = "#7f1d1d";
      ctx.fillText("?", x, y + 1);
      ctx.restore();
    } else if (level === "identified") {
      // Опознан: тактический ромб противника с одинарной рамкой и значком типа
      diamondPath(ctx, x, y, hw, hh);
      ctx.fillStyle = lastKnown ? HOSTILE_FILL_SOFT : HOSTILE_FILL;
      ctx.fill();
      if (lastKnown) ctx.setLineDash([4, 3]);
      ctx.lineWidth = Math.max(1.6, size * 0.07);
      ctx.strokeStyle = HOSTILE_STROKE;
      ctx.stroke();
      ctx.setLineDash([]);
      drawGlyph(ctx, contactUnitType(c), x, y, size * 0.62, size * 0.4);
    } else {
      // Подтверждён: двойная сплошная рамка ромба, угловые засечки, значок типа
      diamondPath(ctx, x, y, hw * 1.06, hh * 1.06);
      ctx.fillStyle = lastKnown ? HOSTILE_FILL_SOFT : HOSTILE_FILL;
      ctx.fill();
      ctx.lineWidth = Math.max(2, size * 0.085);
      ctx.strokeStyle = HOSTILE_STROKE;
      if (lastKnown) ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      diamondPath(ctx, x, y, hw * 0.8, hh * 0.8);
      ctx.lineWidth = Math.max(1.1, size * 0.045);
      ctx.strokeStyle = "rgba(59, 10, 10, 0.9)";
      ctx.stroke();
      // Засечки в вершинах
      ctx.lineWidth = Math.max(1.6, size * 0.07);
      ctx.strokeStyle = HOSTILE_STROKE;
      const t = size * 0.16;
      ctx.beginPath();
      ctx.moveTo(x, y - hh * 1.06); ctx.lineTo(x, y - hh * 1.06 - t);
      ctx.moveTo(x, y + hh * 1.06); ctx.lineTo(x, y + hh * 1.06 + t);
      ctx.moveTo(x - hw * 1.06, y); ctx.lineTo(x - hw * 1.06 - t, y);
      ctx.moveTo(x + hw * 1.06, y); ctx.lineTo(x + hw * 1.06 + t, y);
      ctx.stroke();
      drawGlyph(ctx, contactUnitType(c), x, y, size * 0.56, size * 0.36);
    }
    ctx.restore();

    // Бейдж давности
    if (showAge && (age > 0 || lastKnown)) {
      const txt = lastKnown ? (age > 0 ? "посл. −" + age + " х." : "посл.") : "−" + age + " х.";
      ctx.save();
      ctx.globalAlpha = Math.max(0.7, ageAlpha(age, lastKnown));
      drawBadge(ctx, txt, x + size * 0.62, y - size * 0.62, {
        fontSize: mobile ? 10 : 9.5,
        bg: lastKnown ? "rgba(51, 65, 85, 0.9)" : "rgba(18, 22, 18, 0.86)",
      });
      ctx.restore();
    }

    if (view.showLabels && (c.label || c.name)) {
      ctx.save();
      ctx.font = "700 10px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      const label = String(c.label || c.name);
      ctx.strokeText(label, x, y + size * 0.72);
      ctx.fillStyle = "#1f2937";
      ctx.fillText(label, x, y + size * 0.72);
      ctx.restore();
    }

    out.push({
      contact: c, id: c.id ?? null, x, y,
      radius: Math.max(22, size * 0.85),
      level, lastKnown, ageTurns: age, hex,
    });
  }
  ctx.restore();
  return out;
}

// ---------------------------------------------------------------------------
// Зоны NAI / TAI
// ---------------------------------------------------------------------------

function zoneKind(z) {
  const s = String(z.kind ?? z.type ?? z.zoneType ?? z.category ?? z.id ?? z.label ?? "").toUpperCase();
  if (s.includes("TAI") || s.includes("ЦРП") || s.includes("РАЙОН ЦЕЛ")) return "TAI";
  return "NAI";
}

function zonePointsScreen(z, rv) {
  const pts = z.polygon || z.points || z.vertices || z.outline;
  if (!Array.isArray(pts) || pts.length < 3) return null;
  const screen = z.coords === "screen" || z.polygonSpace === "screen";
  const out = [];
  for (const p of pts) {
    const h = normalizeHex(p);
    if (!h) continue;
    if (!screen && rv.hexToScreen) {
      const s = rv.hexToScreen(h[0], h[1]);
      if (s) out.push(s);
    } else out.push(h);
  }
  return out.length >= 3 ? out : null;
}

function zoneHexList(z) {
  const list = z.hexes || z.cells || z.hexList;
  if (!Array.isArray(list)) return null;
  const out = list.map(normalizeHex).filter(Boolean);
  return out.length ? out : null;
}

function offsetNeighbors(col, row) {
  const odd = col & 1;
  return odd
    ? [[col + 1, row + 1], [col + 1, row], [col, row - 1], [col - 1, row], [col - 1, row + 1], [col, row + 1]]
    : [[col + 1, row], [col + 1, row - 1], [col, row - 1], [col - 1, row - 1], [col - 1, row], [col, row + 1]];
}

function diskHexes(center, radius) {
  const [c0, r0] = center;
  const R = Math.max(0, Math.round(radius));
  const seen = new Set([c0 + "," + r0]);
  let frontier = [[c0, r0]];
  const all = [[c0, r0]];
  for (let i = 0; i < R; i++) {
    const next = [];
    for (const [c, r] of frontier) {
      for (const [nc, nr] of offsetNeighbors(c, r)) {
        const k = nc + "," + nr;
        if (!seen.has(k)) { seen.add(k); next.push([nc, nr]); all.push([nc, nr]); }
      }
    }
    frontier = next;
  }
  return all;
}

const ZONE_STYLE = {
  NAI: { stroke: "rgba(29, 78, 216, 0.95)", halo: "rgba(255, 255, 255, 0.75)", fill: "rgba(59, 130, 246, 0.10)", dash: [7, 4], pill: "rgba(30, 58, 138, 0.92)" },
  TAI: { stroke: "rgba(180, 83, 9, 0.95)", halo: "rgba(255, 255, 255, 0.75)", fill: "rgba(245, 158, 11, 0.11)", dash: [2, 3.5], pill: "rgba(120, 53, 15, 0.92)" },
};

/**
 * Отрисовка зон NAI / TAI (до maxZones, по умолчанию 3).
 * Геометрия: hexes | center(+radiusHexes) | polygon.
 * @returns {Array<{zone, kind, label, x, y}>}
 */
export function renderIstarZones(ctx, zones, view = {}) {
  const out = [];
  if (!ctx || !Array.isArray(zones)) return out;
  const rv = resolveView(view, ctx);
  const mobile = rv.width <= 640;
  const maxZones = Math.max(0, firstNum(view.maxZones) ?? MAX_ISTAR_ZONES);
  const counters = { NAI: 0, TAI: 0 };
  const list = zones.filter((z) => z && z.hidden !== true).slice(0, maxZones);

  ctx.save();
  if (rv.dpr !== 1) ctx.scale(rv.dpr, rv.dpr);

  for (const z of list) {
    const kind = zoneKind(z);
    counters[kind] += 1;
    const idx = firstNum(z.index, z.number, z.n) ?? counters[kind];
    const label = firstStr(z.label, z.name) && /^(NAI|TAI)/i.test(String(z.label || z.name))
      ? String(z.label || z.name)
      : kind + "-" + idx;
    const st = ZONE_STYLE[kind];
    const active = z.active === true || z.selected === true || (view.selectedZoneId != null && z.id === view.selectedZoneId);
    let anchor = null;

    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    const hexes = zoneHexList(z);
    const poly = !hexes ? zonePointsScreen(z, rv) : null;
    const centerHex = !hexes && !poly
      ? (normalizeHex(z.center) || (firstNum(z.col, z.q) !== null ? [firstNum(z.col, z.q), firstNum(z.row, z.r)] : null)
        || (firstNum(z.x) !== null && firstNum(z.y) !== null && z.coords !== "screen" ? [num(z.x), num(z.y)] : null))
      : null;
    const radius = firstNum(z.radiusHexes, z.radius, z.radius_hexes, 0) ?? 0;

    const strokeOutline = () => {
      ctx.save();
      ctx.setLineDash([]);
      ctx.lineWidth = (mobile ? 3.2 : 2.8) + (active ? 1 : 0);
      ctx.strokeStyle = st.halo;
      ctx.stroke();
      ctx.setLineDash(kind === "NAI" ? st.dash.map((d) => d * (mobile ? 1.15 : 1)) : st.dash.map((d) => d * (mobile ? 1.2 : 1)));
      ctx.lineWidth = (mobile ? 1.8 : 1.5) + (active ? 0.8 : 0);
      ctx.strokeStyle = st.stroke;
      ctx.stroke();
      ctx.restore();
    };

    if (hexes || centerHex) {
      const cells = hexes || diskHexes(centerHex, radius);
      const set = new Set(cells.map(([c, r]) => c + "," + r));
      // Заливка гексов зоны
      ctx.fillStyle = st.fill;
      for (const [c, r] of cells) {
        const p = rv.hexToScreen ? rv.hexToScreen(c, r) : [c, r];
        if (!p) continue;
        hexPath(ctx, p[0], p[1], rv, rv.hexToScreen ? c : undefined, r, 1.0);
        ctx.fill();
      }
      // Внешний контур: только грани, у которых сосед не входит в зону
      ctx.beginPath();
      let sx = 0, sy = 0, n = 0, topY = Infinity;
      for (const [c, r] of cells) {
        const p = rv.hexToScreen ? rv.hexToScreen(c, r) : [c, r];
        if (!p) continue;
        sx += p[0]; sy += p[1]; n++;
        const nb = offsetNeighbors(c, r);
        for (let i = 0; i < 6; i++) {
          const [nc, nr] = nb[i];
          // направление к соседу: угол середины ребра
          const q = rv.hexToScreen ? rv.hexToScreen(nc, nr) : null;
          let mx, my;
          if (q) { mx = (p[0] + q[0]) / 2; my = (p[1] + q[1]) / 2; }
          else continue;
          if (my - rv.vertexPx < topY) topY = my - rv.vertexPx;
          if (set.has(nc + "," + nr)) continue;
          // ребро перпендикулярно направлению на соседа
          const dx = q[0] - p[0], dy = q[1] - p[1];
          const len = Math.hypot(dx, dy) || 1;
          const tx = -dy / len, ty = dx / len;
          const half = (len / SQRT3) / 2 * 1.0; // половина стороны = (step/sqrt3)/... сторона = S = step/sqrt3
          void half;
          const side2 = (rv.vertexPx) / 2;
          ctx.moveTo(mx + tx * side2, my + ty * side2);
          ctx.lineTo(mx - tx * side2, my - ty * side2);
        }
      }
      strokeOutline();
      if (n) anchor = [sx / n, Number.isFinite(topY) ? topY : sy / n];
      if (n && Number.isFinite(topY)) anchor = [sx / n, topY];
    } else if (poly) {
      ctx.beginPath();
      poly.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.closePath();
      ctx.fillStyle = st.fill;
      ctx.fill();
      strokeOutline();
      const cx = poly.reduce((a, p) => a + p[0], 0) / poly.length;
      const topY = Math.min(...poly.map((p) => p[1]));
      anchor = [cx, topY];
    } else {
      const p = objectScreen(z, rv);
      if (p) {
        const r = Math.max(radius, 0.5) * rv.stepPx + rv.vertexPx;
        ctx.beginPath();
        ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
        ctx.fillStyle = st.fill;
        ctx.fill();
        strokeOutline();
        anchor = [p[0], p[1] - r];
      }
    }
    ctx.restore();

    if (anchor) {
      const fs = mobile ? 11 : 10.5;
      ctx.save();
      ctx.font = "800 " + fs + "px system-ui, sans-serif";
      const w = Math.ceil(ctx.measureText(label).width) + 12;
      const h = fs + 7;
      const lx = Math.max(w / 2 + 2, Math.min(rv.width - w / 2 - 2, anchor[0]));
      const ly = Math.max(h / 2 + 2, anchor[1] - h / 2 - 2);
      roundRect(ctx, lx - w / 2, ly - h / 2, w, h, h / 2);
      ctx.fillStyle = st.pill;
      ctx.fill();
      ctx.lineWidth = active ? 2 : 1;
      ctx.strokeStyle = active ? "#ffffff" : "rgba(255, 255, 255, 0.55)";
      ctx.stroke();
      ctx.fillStyle = "#f8fafc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, lx, ly + 0.5);
      ctx.restore();
      out.push({ zone: z, id: z.id ?? null, kind, label, x: anchor[0], y: anchor[1] });
    }
  }
  ctx.restore();
  return out;
}

// ---------------------------------------------------------------------------
// DOM: карточка контакта и нижняя панель
// ---------------------------------------------------------------------------

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = String(text);
  return e;
}

function mountTarget(container) {
  if (!container) return document.body;
  if (typeof container === "string") return document.querySelector(container) || document.body;
  return container;
}

function row(label, value, extraCls) {
  const r = el("div", "istar-kv" + (extraCls ? " " + extraCls : ""));
  r.appendChild(el("span", "istar-kv-label", label));
  const v = el("span", "istar-kv-value");
  if (value instanceof Node) v.appendChild(value); else v.textContent = value === null || value === undefined || value === "" ? "—" : String(value);
  r.appendChild(v);
  return r;
}

function levelBadge(level) {
  const b = el("span", "istar-level-badge istar-level-" + level);
  const ico = el("span", "istar-level-ico istar-level-ico-" + level);
  ico.setAttribute("aria-hidden", "true");
  b.appendChild(ico);
  b.appendChild(el("span", null, ISTAR_LEVEL_LABELS[level]));
  return b;
}

function fillContactCard(card, contact, options) {
  const c = contact || {};
  const level = normalizeLevel(c);
  const lastKnown = isLastKnown(c);
  const age = contactAgeTurns(c);
  const err = contactErrorHexes(c);
  const hex = objectHex(c);
  const type = contactUnitType(c);
  const body = card.querySelector(".istar-card-body");
  const title = card.querySelector(".istar-card-title");
  const sub = card.querySelector(".istar-card-sub");

  const name = firstStr(c.label, c.name, c.title);
  title.textContent = name || (level === "detected" ? "Неопознанный контакт" : "Контакт противника");
  sub.textContent = firstStr(c.id) ? "ISTAR · " + c.id : "ISTAR · контакт разведки";

  body.textContent = "";
  const badges = el("div", "istar-card-badges");
  badges.appendChild(levelBadge(level));
  if (lastKnown) badges.appendChild(el("span", "istar-badge istar-badge-last", "Последняя известная позиция"));
  body.appendChild(badges);
  body.appendChild(el("p", "istar-card-hint", ISTAR_LEVEL_HINTS[level]));

  body.appendChild(row("Источник", contactSource(c)));
  const obs = firstNum(c.observedTurn, c.observed_turn, c.turn, c.seenTurn, c.lastSeenTurn);
  body.appendChild(row("Ход наблюдения", obs === null ? null : "ход " + obs));
  const delay = firstNum(c.delayTurns, c.delay_turns, c.delay);
  let ageText = age > 0 ? age + " ход. назад" : "текущий ход";
  if (delay !== null && firstNum(c.ageTurns, c.contactAge, c.age) === null) ageText = delay > 0 ? "задержка " + delay + " ход." : "без задержки";
  else if (delay !== null) ageText += " · задержка " + delay + " ход.";
  body.appendChild(row("Давность", ageText));
  const conf = c.confidence;
  let confText = ISTAR_LEVEL_LABELS[level];
  if (typeof conf === "number") confText += " · " + Math.round(conf <= 1 ? conf * 100 : conf) + "%";
  else if (typeof conf === "string" && conf.trim() && !/detected|identified|confirmed/i.test(conf)) confText += " · " + conf.trim();
  body.appendChild(row("Достоверность", confText));
  body.appendChild(row("Ошибка положения", err > 0 ? "±" + fmtNum(err) + " " + pluralHex(err) : "в пределах гекса"));
  if (level !== "detected" || type) body.appendChild(row("Тип цели", level === "detected" && !type ? "не установлен" : unitTypeLabel(type)));
  if (hex) body.appendChild(row("Гекс", "(" + hex[0] + ", " + hex[1] + ")"));
  const side = firstStr(c.side);
  if (side) body.appendChild(row("Сторона", side === "rf" ? "ВС РФ" : side === "zsu" ? "ЗСУ" : side));
  const note = firstStr(c.note, c.notes, c.comment);
  if (note) body.appendChild(row("Примечание", note));
  if (lastKnown) {
    body.appendChild(el("p", "istar-card-note", "Контакт потерян: показана последняя известная позиция, цель могла переместиться."));
  }

  const actions = card.querySelector(".istar-card-actions");
  actions.textContent = "";
  const acts = Array.isArray(options.actions) ? options.actions : [];
  for (const a of acts) {
    if (!a || !a.label) continue;
    const b = el("button", "istar-btn", a.label);
    b.type = "button";
    b.addEventListener("click", () => { if (typeof a.onClick === "function") a.onClick(c); });
    actions.appendChild(b);
  }
  actions.hidden = acts.length === 0;
}

/**
 * Мобильная карточка контакта.
 * @param {object} contact
 * @param {object} options — container, onClose, actions [{label, onClick}], anchor {x,y} (десктоп)
 * @returns {{el: HTMLElement, update(contact): void, close(): void, contact: object}}
 */
export function openContactCard(contact, options = {}) {
  const host = mountTarget(options.container);
  if (options.replace !== false) {
    host.querySelectorAll(":scope > .istar-card").forEach((n) => n.remove());
  }
  const card = el("section", "istar-card");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "false");
  card.setAttribute("aria-label", "Карточка контакта ISTAR");

  const head = el("header", "istar-card-head");
  const titles = el("div", "istar-card-titles");
  titles.appendChild(el("span", "istar-card-sub istar-kicker"));
  titles.appendChild(el("h3", "istar-card-title"));
  head.appendChild(titles);
  const closeBtn = el("button", "istar-close", "×");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Закрыть карточку контакта");
  head.appendChild(closeBtn);
  card.appendChild(head);
  card.appendChild(el("div", "istar-card-body"));
  const actions = el("div", "istar-card-actions");
  card.appendChild(actions);

  let closed = false;
  const onKey = (e) => { if (e.key === "Escape") ctl.close(); };
  const onDocPointer = (e) => {
    if (options.closeOnOutside === false) return;
    if (!card.contains(e.target) && !(e.target.closest && e.target.closest(".istar-sheet, .istar-sheet-backdrop"))) ctl.close();
  };

  const ctl = {
    el: card,
    contact,
    update(next) {
      ctl.contact = next || ctl.contact;
      fillContactCard(card, ctl.contact, options);
      return ctl;
    },
    close() {
      if (closed) return;
      closed = true;
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDocPointer, true);
      card.classList.remove("istar-open");
      card.remove();
      if (typeof options.onClose === "function") options.onClose(ctl.contact);
    },
  };
  closeBtn.addEventListener("click", () => ctl.close());

  fillContactCard(card, contact, options);
  host.appendChild(card);

  if (options.anchor && window.innerWidth > 760) {
    const a = pt(options.anchor);
    if (a) {
      card.classList.add("istar-card-anchored");
      const w = card.offsetWidth || 320, h = card.offsetHeight || 260;
      const left = Math.max(8, Math.min(window.innerWidth - w - 8, a[0] + 18));
      const top = Math.max(8, Math.min(window.innerHeight - h - 8, a[1] - h / 2));
      card.style.left = left + "px";
      card.style.top = top + "px";
    }
  }
  requestAnimationFrame(() => card.classList.add("istar-open"));
  document.addEventListener("keydown", onKey);
  setTimeout(() => { if (!closed) document.addEventListener("pointerdown", onDocPointer, true); }, 0);
  return ctl;
}

// ---- Матрица задач ----

function normalizeMatrix(data) {
  const d = data || {};
  let tasks = [];
  if (Array.isArray(d)) tasks = d;
  else if (Array.isArray(d.tasks)) tasks = d.tasks;
  else if (Array.isArray(d.rows)) tasks = d.rows;
  else if (Array.isArray(d.items)) tasks = d.items;
  const zones = Array.isArray(d.zones) ? d.zones : [];
  const assets = Array.isArray(d.assets) ? d.assets : Array.isArray(d.sensors) ? d.sensors : [];
  return { title: firstStr(d.title) || "Матрица задач ISTAR", turn: firstNum(d.turn), tasks, zones, assets, note: firstStr(d.note, d.summary) };
}

function zoneLabelOf(z, i) {
  if (!z) return null;
  if (typeof z === "string") return z;
  const l = firstStr(z.label, z.name);
  if (l) return l;
  const kind = zoneKind(z);
  const m = String(z.id ?? "").match(/(NAI|TAI)\s*-?\s*(\d+)/i);
  if (m && m[1].toUpperCase() === kind) return kind + "-" + Number(m[2]);
  return kind + "-" + (firstNum(z.index, z.number) ?? i + 1);
}

function statusInfo(t) {
  const s = String(t.status ?? t.coverage ?? t.state ?? "").toLowerCase();
  if (t.done === true || /done|complete|выполн|закрыт/.test(s)) return ["Выполнено", "done"];
  if (t.active === true || /active|progress|ведётся|ведется|в работе|наблюд/.test(s)) return ["Ведётся", "active"];
  if (/partial|частич/.test(s)) return ["Частично", "partial"];
  if (/gap|нет|none|не покрыт|uncovered/.test(s)) return ["Не покрыто", "gap"];
  if (/planned|план|назнач|assigned/.test(s)) return ["Запланировано", "planned"];
  if (typeof t.coverage === "number") {
    const p = Math.round(t.coverage <= 1 ? t.coverage * 100 : t.coverage);
    return [p + "%", p >= 80 ? "done" : p >= 40 ? "partial" : "gap"];
  }
  return [s ? String(t.status ?? t.coverage) : "Не назначено", "planned"];
}

function priorityLabel(p) {
  const n = num(p);
  if (n !== null) return "П" + n;
  const s = String(p ?? "").toLowerCase();
  if (!s) return null;
  if (/high|высок/.test(s)) return "Высокий";
  if (/med|сред/.test(s)) return "Средний";
  if (/low|низ/.test(s)) return "Низкий";
  return String(p);
}

function assetName(a, assets) {
  if (a && typeof a === "object") return firstStr(a.name, a.label, a.id) || "—";
  const found = assets.find((x) => x && (x.id === a));
  if (found) return firstStr(found.name, found.label, found.id);
  return firstStr(a) || "—";
}

/**
 * Нижняя выдвижная панель матрицы задач ISTAR.
 * @param {object|Array} matrixData — {title, turn, tasks:[{id,name,zone|zoneId|nai|tai,asset|assets,priority,status|coverage,enabled}], zones, assets}
 * @param {object} options — container, open=true, onAssign(task), onSelectZone(zone), onToggleTask(task, enabled), onClose
 * @returns {{el, backdrop, open(), close(), update(data), destroy(), isOpen(): boolean}}
 */
export function renderTaskMatrixSheet(matrixData, options = {}) {
  const host = mountTarget(options.container);
  if (options.replace !== false) {
    host.querySelectorAll(":scope > .istar-sheet, :scope > .istar-sheet-backdrop").forEach((n) => n.remove());
  }
  const backdrop = el("div", "istar-sheet-backdrop");
  const sheet = el("section", "istar-sheet");
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-label", "Матрица задач ISTAR");
  sheet.setAttribute("aria-modal", "false");

  const handle = el("div", "istar-sheet-handle");
  handle.appendChild(el("span"));
  handle.setAttribute("aria-hidden", "true");
  sheet.appendChild(handle);

  const head = el("header", "istar-sheet-head");
  const titles = el("div", "istar-sheet-titles");
  const kicker = el("span", "istar-kicker", "ISTAR · разведка и наблюдение");
  const h3 = el("h3", "istar-sheet-title");
  titles.appendChild(kicker);
  titles.appendChild(h3);
  head.appendChild(titles);
  const closeBtn = el("button", "istar-close", "×");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Закрыть матрицу задач ISTAR");
  head.appendChild(closeBtn);
  sheet.appendChild(head);

  const body = el("div", "istar-sheet-body");
  sheet.appendChild(body);

  let data = matrixData;
  let opened = false;
  let destroyed = false;

  const onKey = (e) => { if (e.key === "Escape" && opened) ctl.close(); };

  function build() {
    const m = normalizeMatrix(data);
    h3.textContent = m.title + (m.turn !== null ? " · ход " + m.turn : "");
    body.textContent = "";

    // Сводка по зонам
    if (m.zones.length) {
      const zr = el("div", "istar-zone-chips");
      m.zones.slice(0, Math.max(MAX_ISTAR_ZONES, m.zones.length)).forEach((z, i) => {
        const kind = zoneKind(typeof z === "string" ? { id: z } : z);
        const chip = el("button", "istar-zone-chip istar-zone-chip-" + kind.toLowerCase());
        chip.type = "button";
        chip.appendChild(el("span", "istar-zone-chip-mark istar-zone-chip-mark-" + kind.toLowerCase()));
        chip.appendChild(el("span", null, zoneLabelOf(z, i)));
        chip.addEventListener("click", () => { if (typeof options.onSelectZone === "function") options.onSelectZone(z); });
        zr.appendChild(chip);
      });
      body.appendChild(zr);
    }
    if (m.note) body.appendChild(el("p", "istar-sheet-note", m.note));

    if (!m.tasks.length) {
      body.appendChild(el("p", "istar-empty", "Задачи ISTAR пока не заданы."));
      return;
    }

    const list = el("ul", "istar-task-list");
    m.tasks.forEach((t, i) => {
      const li = el("li", "istar-task");
      const top = el("div", "istar-task-top");
      const nameWrap = el("div", "istar-task-name-wrap");
      const pr = priorityLabel(t.priority);
      if (pr) nameWrap.appendChild(el("span", "istar-priority", pr));
      nameWrap.appendChild(el("span", "istar-task-name", firstStr(t.name, t.title, t.task, t.label, t.id) || "Задача " + (i + 1)));
      top.appendChild(nameWrap);
      const [stText, stCls] = statusInfo(t);
      top.appendChild(el("span", "istar-status istar-status-" + stCls, stText));
      li.appendChild(top);

      const meta = el("div", "istar-task-meta");
      const zoneRefs = [];
      const pushZ = (v) => { if (v !== undefined && v !== null && v !== "") zoneRefs.push(v); };
      if (Array.isArray(t.zones)) t.zones.forEach(pushZ); else pushZ(t.zones);
      pushZ(t.zone); pushZ(t.zoneId); pushZ(t.nai); pushZ(t.tai);
      if (zoneRefs.length) {
        const zw = el("div", "istar-task-zones");
        zw.appendChild(el("span", "istar-meta-label", "Зона"));
        zoneRefs.forEach((zr) => {
          const zObj = typeof zr === "object" ? zr : (m.zones.find((z) => z && (z.id === zr || z.label === zr)) || zr);
          const kind = zoneKind(typeof zObj === "string" ? { id: zObj } : zObj);
          const b = el("button", "istar-zone-tag istar-zone-tag-" + kind.toLowerCase(), zoneLabelOf(zObj, 0));
          b.type = "button";
          b.addEventListener("click", () => { if (typeof options.onSelectZone === "function") options.onSelectZone(zObj); });
          zw.appendChild(b);
        });
        meta.appendChild(zw);
      }
      const assetList = Array.isArray(t.assets) ? t.assets : (t.asset ?? t.sensor ?? t.sensors) !== undefined ? [].concat(t.asset ?? t.sensor ?? t.sensors) : [];
      const aw = el("div", "istar-task-assets");
      aw.appendChild(el("span", "istar-meta-label", "Средство"));
      aw.appendChild(el("span", "istar-meta-value", assetList.length ? assetList.map((a) => assetName(a, m.assets)).join(", ") : "не назначено"));
      meta.appendChild(aw);
      const pir = firstStr(t.pir, t.indicator, t.question);
      if (pir) {
        const pw = el("div", "istar-task-pir");
        pw.appendChild(el("span", "istar-meta-label", "Признак"));
        pw.appendChild(el("span", "istar-meta-value", pir));
        meta.appendChild(pw);
      }
      li.appendChild(meta);

      const actionsRow = el("div", "istar-task-actions");
      if (typeof options.onToggleTask === "function" || t.enabled !== undefined) {
        const tg = el("button", "istar-btn istar-toggle");
        tg.type = "button";
        const setState = (on) => {
          tg.setAttribute("aria-pressed", on ? "true" : "false");
          tg.classList.toggle("istar-toggle-on", on);
          tg.textContent = on ? "Включена" : "Выключена";
        };
        setState(t.enabled !== false);
        tg.addEventListener("click", () => {
          const on = tg.getAttribute("aria-pressed") !== "true";
          setState(on);
          t.enabled = on;
          if (typeof options.onToggleTask === "function") options.onToggleTask(t, on);
        });
        actionsRow.appendChild(tg);
      }
      if (typeof options.onAssign === "function" || options.showAssign) {
        const ab = el("button", "istar-btn istar-btn-primary", assetList.length ? "Изменить" : "Назначить");
        ab.type = "button";
        ab.addEventListener("click", () => options.onAssign(t));
        actionsRow.appendChild(ab);
      }
      if (actionsRow.childNodes.length) li.appendChild(actionsRow);
      list.appendChild(li);
    });
    body.appendChild(list);

    if (m.assets.length) {
      const sec = el("div", "istar-assets");
      sec.appendChild(el("h4", "istar-assets-title", "Средства разведки"));
      const ul = el("ul", "istar-assets-list");
      for (const a of m.assets) {
        const li = el("li", "istar-asset");
        li.appendChild(el("span", "istar-asset-name", assetName(a, m.assets)));
        const st = a && typeof a === "object" ? firstStr(a.status, a.state, a.availability) : null;
        if (st) li.appendChild(el("span", "istar-asset-status", st));
        ul.appendChild(li);
      }
      sec.appendChild(ul);
      body.appendChild(sec);
    }
  }

  // Свайп вниз по ручке/шапке закрывает панель
  let dragY = null;
  const onDown = (e) => { dragY = e.clientY; };
  const onUp = (e) => {
    if (dragY !== null && e.clientY - dragY > 60) ctl.close();
    dragY = null;
  };
  handle.addEventListener("pointerdown", onDown);
  handle.addEventListener("pointerup", onUp);
  head.addEventListener("pointerdown", (e) => { if (!e.target.closest("button")) onDown(e); });
  head.addEventListener("pointerup", onUp);

  const ctl = {
    el: sheet,
    backdrop,
    isOpen: () => opened,
    open() {
      if (destroyed) return ctl;
      opened = true;
      sheet.classList.add("istar-open");
      backdrop.classList.add("istar-open");
      sheet.setAttribute("aria-hidden", "false");
      return ctl;
    },
    close() {
      if (!opened) return ctl;
      opened = false;
      sheet.classList.remove("istar-open");
      backdrop.classList.remove("istar-open");
      sheet.setAttribute("aria-hidden", "true");
      if (typeof options.onClose === "function") options.onClose();
      return ctl;
    },
    update(next) {
      if (next !== undefined) data = next;
      build();
      return ctl;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      opened = false;
      document.removeEventListener("keydown", onKey);
      sheet.remove();
      backdrop.remove();
    },
  };
  closeBtn.addEventListener("click", () => ctl.close());
  backdrop.addEventListener("click", () => ctl.close());

  build();
  host.appendChild(backdrop);
  host.appendChild(sheet);
  document.addEventListener("keydown", onKey);
  if (options.open !== false) requestAnimationFrame(() => ctl.open());
  else sheet.setAttribute("aria-hidden", "true");
  return ctl;
}

// ---------------------------------------------------------------------------
// Контроллер слоя
// ---------------------------------------------------------------------------

/**
 * Контроллер слоя ISTAR.
 * @param {object} options
 *   canvas | ctx — холст тактической карты (или готовый контекст)
 *   view — адаптер координат (ui/map.js подходит напрямую: center, cellSize)
 *   contacts, zones, matrix
 *   container — куда монтировать карточку/панель (по умолчанию body)
 *   bindPointer=false — повесить pointerup на canvas для выбора контакта
 *   visible=true, showZones=true, showContacts=true
 *   onContactSelect(contact, hit), onZoneSelect(zone), onAssign, onToggleTask, onChange
 */
export function createIstarLayer(options = {}) {
  const canvas = options.canvas || (options.ctx && options.ctx.canvas) || null;
  const ctx = options.ctx || (canvas ? canvas.getContext("2d") : null);
  const state = {
    contacts: Array.isArray(options.contacts) ? options.contacts.slice() : [],
    zones: Array.isArray(options.zones) ? options.zones.slice() : [],
    matrix: options.matrix ?? null,
    view: options.view || null,
    visible: options.visible !== false,
    showContacts: options.showContacts !== false,
    showZones: options.showZones !== false,
    selectedId: null,
    selectedZoneId: null,
  };
  let hits = [];
  let zoneHits = [];
  let card = null;
  let sheet = null;
  let destroyed = false;

  function currentView(extra) {
    const base = typeof state.view === "function" ? state.view() : state.view;
    return Object.assign({}, base || {}, {
      selectedId: state.selectedId,
      selectedZoneId: state.selectedZoneId,
      maxZones: options.maxZones,
    }, extra || {});
  }

  const layer = {
    get contacts() { return state.contacts; },
    get zones() { return state.zones; },
    get selectedContact() { return state.contacts.find((c) => c && c.id === state.selectedId) || null; },

    setView(view) { state.view = view; return layer; },
    setContacts(list) { state.contacts = Array.isArray(list) ? list.slice() : []; return layer; },
    setZones(list) { state.zones = Array.isArray(list) ? list.slice() : []; return layer; },
    setMatrix(m) { state.matrix = m; if (sheet) sheet.update(m); return layer; },
    setVisible(v) { state.visible = !!v; return layer; },
    setSelected(id) { state.selectedId = id; return layer; },

    /** Обновить данные: {contacts, zones, matrix, view, visible, selectedId}. */
    update(patch = {}) {
      if (Array.isArray(patch)) state.contacts = patch.slice();
      else {
        if (Array.isArray(patch.contacts)) state.contacts = patch.contacts.slice();
        if (Array.isArray(patch.zones)) state.zones = patch.zones.slice();
        if (patch.matrix !== undefined) { state.matrix = patch.matrix; if (sheet) sheet.update(patch.matrix); }
        if (patch.view !== undefined) state.view = patch.view;
        if (patch.visible !== undefined) state.visible = !!patch.visible;
        if (patch.selectedId !== undefined) state.selectedId = patch.selectedId;
      }
      if (card && layer.selectedContact) card.update(layer.selectedContact);
      if (typeof options.onChange === "function") options.onChange(layer);
      return layer;
    },

    /** Нарисовать зоны и контакты. targetCtx — необязательный контекст (иначе ctx из options). */
    render(targetCtx, view) {
      const c = targetCtx || ctx;
      if (!c || destroyed || !state.visible) return { contacts: [], zones: [] };
      const v = currentView(view);
      zoneHits = state.showZones ? renderIstarZones(c, state.zones, v) : [];
      hits = state.showContacts ? renderIstarContacts(c, state.contacts, v) : [];
      return { contacts: hits, zones: zoneHits };
    },

    /** Контакт под экранной точкой (CSS-пиксели canvas) или null. */
    hitTest(x, y, tolerancePx) {
      let best = null, bestD = Infinity;
      for (const h of hits) {
        const r = Math.max(h.radius, tolerancePx || 0, 22);
        const d = Math.hypot(h.x - x, h.y - y);
        if (d <= r && d < bestD) { best = h; bestD = d; }
      }
      return best;
    },
    pickContact(x, y, tolerancePx) {
      const h = layer.hitTest(x, y, tolerancePx);
      return h ? h.contact : null;
    },
    hitTestZone(x, y) {
      let best = null, bestD = Infinity;
      for (const z of zoneHits) {
        const d = Math.hypot(z.x - x, z.y - y);
        if (d <= 28 && d < bestD) { best = z; bestD = d; }
      }
      return best;
    },

    openContactCard(contact, opts = {}) {
      const c = contact || layer.selectedContact;
      if (!c) return null;
      if (c.id !== undefined) state.selectedId = c.id;
      if (card) { card.close(); card = null; }
      const hit = hits.find((h) => h.contact === c);
      card = openContactCard(c, Object.assign({
        container: options.container,
        anchor: hit ? [hit.x, hit.y] : undefined,
      }, opts, {
        onClose: (cc) => {
          card = null;
          state.selectedId = null;
          if (typeof opts.onClose === "function") opts.onClose(cc);
          if (typeof options.onCardClose === "function") options.onCardClose(cc);
        },
      }));
      return card;
    },
    closeContactCard() { if (card) card.close(); card = null; return layer; },

    /** Выбор контакта по точке: выделяет и открывает карточку. Возвращает контакт или null. */
    selectAt(x, y, tolerancePx) {
      const h = layer.hitTest(x, y, tolerancePx);
      if (!h) {
        const z = layer.hitTestZone(x, y);
        if (z) {
          state.selectedZoneId = z.zone.id ?? null;
          if (typeof options.onZoneSelect === "function") options.onZoneSelect(z.zone, z);
          return null;
        }
        return null;
      }
      state.selectedId = h.contact.id ?? null;
      if (options.openCardOnSelect !== false) layer.openContactCard(h.contact);
      if (typeof options.onContactSelect === "function") options.onContactSelect(h.contact, h);
      return h.contact;
    },

    renderTaskMatrixSheet(matrixData, opts = {}) {
      const m = matrixData ?? state.matrix ?? { tasks: [] };
      state.matrix = m;
      if (sheet) sheet.destroy();
      sheet = renderTaskMatrixSheet(m, Object.assign({
        container: options.container,
        onAssign: options.onAssign,
        onToggleTask: options.onToggleTask,
        onSelectZone: options.onZoneSelect ? (z) => options.onZoneSelect(z) : undefined,
      }, opts, {
        onClose: () => {
          if (typeof opts.onClose === "function") opts.onClose();
          if (typeof options.onSheetClose === "function") options.onSheetClose();
        },
      }));
      return sheet;
    },
    openTaskMatrix(matrixData, opts) {
      if (sheet && matrixData === undefined) { sheet.open(); return sheet; }
      return layer.renderTaskMatrixSheet(matrixData, opts);
    },
    closeTaskMatrix() { if (sheet) sheet.close(); return layer; },
    get card() { return card; },
    get sheet() { return sheet; },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (card) card.close();
      if (sheet) sheet.destroy();
      card = null; sheet = null;
      if (canvas && pointerHandler) {
        canvas.removeEventListener("pointerdown", downHandler);
        canvas.removeEventListener("pointerup", pointerHandler);
      }
      hits = []; zoneHits = [];
    },
  };

  let pointerHandler = null, downHandler = null;
  if (canvas && options.bindPointer) {
    let down = null;
    downHandler = (e) => { down = [e.clientX, e.clientY]; };
    pointerHandler = (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]);
      down = null;
      if (moved > 8) return;
      const rect = canvas.getBoundingClientRect();
      const sx = (canvas.width / (rect.width || 1)) / (firstNum(options.dpr, 1) || 1);
      const sy = (canvas.height / (rect.height || 1)) / (firstNum(options.dpr, 1) || 1);
      layer.selectAt((e.clientX - rect.left) * sx, (e.clientY - rect.top) * sy);
    };
    canvas.addEventListener("pointerdown", downHandler);
    canvas.addEventListener("pointerup", pointerHandler);
  }

  return layer;
}

export default {
  createIstarLayer,
  renderIstarContacts,
  renderIstarZones,
  openContactCard,
  renderTaskMatrixSheet,
};
