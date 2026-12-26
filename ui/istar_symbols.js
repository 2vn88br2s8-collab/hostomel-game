/**
 * ui/istar_symbols.js — значки контактов ISTAR (этап 1) для FragO.
 *
 * Чистый ES-модуль без зависимостей, полностью офлайн: возвращает строки inline-SVG.
 * Уровень контакта читается по ФОРМЕ значка, а не только по цвету (монохром / дальтонизм):
 *   detected   — пунктирный круг (принадлежность неизвестна) или пунктирный ромб/прямоугольник с «?»;
 *   identified — пунктирная тактическая рамка принадлежности + силуэт типа;
 *   confirmed  — чёткая сплошная двойная тактическая рамка + силуэт типа + знак эшелона/состава;
 *   last_known — тонкая точечная «призрачная» рамка, значок часов, пониженная непрозрачность.
 * Давность (ageTurns) — затухание непрозрачности, дуга свежести и плашка «+Nх» / «Nм».
 * Ошибка положения — пунктирное кольцо радиусом errorRadiusHex гексов.
 *
 * Цвета принадлежности совпадают со знаками игры: ЗСУ — прямоугольник #80e0ff,
 * РФ — ромб #ff8080; неизвестная принадлежность — круг, нейтральная — квадрат.
 */

/** Уровни контакта в порядке отображения. */
export const ISTAR_LEVELS = Object.freeze(["detected", "identified", "confirmed", "last_known"]);

/** Метаданные уровней: подписи, форма, тип штриха. */
export const ISTAR_LEVEL_META = Object.freeze({
  detected: Object.freeze({
    id: "detected", label: "обнаружен", description: "обнаружен — что-то есть",
    shape: "dashed_circle_question", stroke: "dashed", showsType: false, showsEchelon: false,
  }),
  identified: Object.freeze({
    id: "identified", label: "опознан", description: "опознан — тип",
    shape: "dashed_tactical_frame_type", stroke: "dashed", showsType: true, showsEchelon: false,
  }),
  confirmed: Object.freeze({
    id: "confirmed", label: "подтверждён", description: "подтверждён — тип и состав",
    shape: "solid_double_tactical_frame_type_echelon", stroke: "solid", showsType: true, showsEchelon: true,
  }),
  last_known: Object.freeze({
    id: "last_known", label: "последнее известное положение", description: "последнее известное положение",
    shape: "dotted_ghost_frame_clock", stroke: "dotted", showsType: true, showsEchelon: false,
  }),
});

/** Принадлежность: форма рамки и цвет. */
export const ISTAR_AFFILIATION = Object.freeze({
  zsu: Object.freeze({ frame: "rect", fill: "#80e0ff", label: "ЗСУ" }),
  friendly: Object.freeze({ frame: "rect", fill: "#80e0ff", label: "свои" }),
  rf: Object.freeze({ frame: "diamond", fill: "#ff8080", label: "РФ" }),
  hostile: Object.freeze({ frame: "diamond", fill: "#ff8080", label: "противник" }),
  neutral: Object.freeze({ frame: "square", fill: "#aaffaa", label: "нейтральный" }),
  unknown: Object.freeze({ frame: "circle", fill: "#ffff80", label: "неизвестно" }),
});

/** Типы целей, для которых есть силуэт. */
export const ISTAR_TYPES = Object.freeze([
  "infantry", "armor", "mech", "apc", "artillery", "mortar", "recon", "uav",
  "truck", "sam", "hq", "mlrs", "unknown",
]);

/** Метаданные типов: русская подпись. */
export const ISTAR_TYPE_META = Object.freeze({
  infantry: Object.freeze({ label: "пехота" }),
  armor: Object.freeze({ label: "танки / бронетехника" }),
  mech: Object.freeze({ label: "механизированные (БМП/БМД)" }),
  apc: Object.freeze({ label: "БТР" }),
  artillery: Object.freeze({ label: "артиллерия" }),
  mortar: Object.freeze({ label: "миномёты" }),
  recon: Object.freeze({ label: "разведка" }),
  uav: Object.freeze({ label: "БПЛА" }),
  truck: Object.freeze({ label: "транспорт / тыл" }),
  sam: Object.freeze({ label: "ПВО" }),
  hq: Object.freeze({ label: "штаб / пункт управления" }),
  mlrs: Object.freeze({ label: "РСЗО" }),
  unknown: Object.freeze({ label: "тип неизвестен" }),
});

/** Эшелоны: точки / штрихи над рамкой (как в тактических знаках). */
export const ISTAR_ECHELON_META = Object.freeze({
  team: Object.freeze({ kind: "dots", n: 0, label: "расчёт / группа" }),
  squad: Object.freeze({ kind: "dots", n: 1, label: "отделение" }),
  section: Object.freeze({ kind: "dots", n: 2, label: "секция" }),
  platoon: Object.freeze({ kind: "dots", n: 3, label: "взвод" }),
  company: Object.freeze({ kind: "bars", n: 1, label: "рота" }),
  battalion: Object.freeze({ kind: "bars", n: 2, label: "батальон" }),
  regiment: Object.freeze({ kind: "bars", n: 3, label: "полк" }),
  brigade: Object.freeze({ kind: "x", n: 1, label: "бригада" }),
});

const TYPE_ALIASES = {
  armour: "armor", tank: "armor", tanks: "armor",
  ifv: "mech", bmd: "mech", bmp: "mech", mechanized: "mech",
  btr: "apc",
  arty: "artillery", spg: "artillery",
  airdefence: "sam", airdefense: "sam", manpads: "sam", ad: "sam",
  logistics: "truck", supply: "truck",
  command_post: "hq", command: "hq",
  infantry_fighting_vehicle: "mech",
  airassault: "infantry", airborne: "infantry",
  drone: "uav",
};

const INK = "#000000";
const DEFAULT_SIZE = 48;
const DEFAULT_TURN_MINUTES = 12;

function num(v, fallback) {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : fallback;
}
function f(v) {
  const n = num(v, 0);
  return (Math.round(n * 100) / 100).toString();
}
function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

function normLevel(level) {
  const l = String(level == null ? "detected" : level).toLowerCase();
  return ISTAR_LEVELS.includes(l) ? l : "detected";
}
function normAffiliation(aff) {
  const a = String(aff == null ? "unknown" : aff).toLowerCase();
  if (a === "ua" || a === "ukr") return ISTAR_AFFILIATION.zsu;
  return ISTAR_AFFILIATION[a] || ISTAR_AFFILIATION.unknown;
}
function normType(type) {
  if (type == null || type === "") return "unknown";
  const t = String(type).toLowerCase();
  if (ISTAR_TYPES.includes(t)) return t;
  return TYPE_ALIASES[t] || "unknown";
}

/**
 * Непрозрачность значка по давности: 1 при ageTurns = 0, плавно до 0,35.
 * @param {number} ageTurns
 * @returns {number}
 */
export function stalenessOpacity(ageTurns) {
  const a = Math.max(0, num(ageTurns, 0));
  return Math.round(clamp(1 - a * 0.07, 0.35, 1) * 1000) / 1000;
}

/**
 * Подпись давности: «+Nх» (ходы) или «Nм» (минуты, если unit = "minutes").
 * @param {number} ageTurns
 * @param {{unit?: "turns"|"minutes", turnMinutes?: number}} [opts]
 * @returns {string}
 */
export function formatAgeLabel(ageTurns, opts = {}) {
  const a = Math.max(0, Math.round(num(ageTurns, 0)));
  if (a === 0) return "";
  if (opts && opts.unit === "minutes") {
    const tm = Math.max(1, num(opts.turnMinutes, DEFAULT_TURN_MINUTES));
    return String(a * tm) + "м";
  }
  return "+" + a + "х";
}

/* ---------- геометрия рамок (центр 0,0; полуширина рамки ≈ 20) ---------- */

function framePath(frame, k) {
  const s = k == null ? 1 : k;
  switch (frame) {
    case "rect":
      return '<rect x="' + f(-20 * s) + '" y="' + f(-13 * s) + '" width="' + f(40 * s) + '" height="' + f(26 * s) + '" rx="0.5"/>';
    case "diamond":
      return '<polygon points="0,' + f(-20 * s) + " " + f(24 * s) + ",0 0," + f(20 * s) + " " + f(-24 * s) + ',0"/>';
    case "square":
      return '<rect x="' + f(-16 * s) + '" y="' + f(-16 * s) + '" width="' + f(32 * s) + '" height="' + f(32 * s) + '"/>';
    case "circle":
    default:
      return '<circle cx="0" cy="0" r="' + f(17 * s) + '"/>';
  }
}

function frameTop(frame) {
  if (frame === "rect") return -13;
  if (frame === "diamond") return -20;
  if (frame === "square") return -16;
  return -17;
}

/* ---------- силуэты типов (вписаны в ~22×12 вокруг центра) ---------- */

function typeIcon(type) {
  const K = INK;
  const st = ' fill="none" stroke="' + K + '" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';
  switch (type) {
    case "infantry": // перекрещенные линии — пехота
      return '<path d="M-11 -6 L11 6 M-11 6 L11 -6"' + st + '/>';
    case "armor": // гусеничный овал — бронетехника
      return '<ellipse cx="0" cy="0" rx="11" ry="5.5"' + st + '/>';
    case "mech": // овал + перекрестье пехоты — механизированные
      return '<ellipse cx="0" cy="0" rx="11" ry="6"' + st + '/><path d="M-7 -3.5 L7 3.5 M-7 3.5 L7 -3.5" fill="none" stroke="' + K + '" stroke-width="1.2" stroke-linecap="round"/>';
    case "apc": // овал на колёсах — БТР
      return '<ellipse cx="0" cy="-1.5" rx="11" ry="4.5"' + st + '/>'
        + '<circle cx="-6.5" cy="5" r="1.8" fill="' + K + '"/><circle cx="0" cy="5" r="1.8" fill="' + K + '"/><circle cx="6.5" cy="5" r="1.8" fill="' + K + '"/>';
    case "artillery": // точка — артиллерия
      return '<circle cx="0" cy="0" r="3.6" fill="' + K + '"/>';
    case "mortar": // точка со стрелкой вверх — миномёт
      return '<circle cx="0" cy="3" r="3" fill="' + K + '"/><path d="M0 0 L0 -7 M-2.5 -4.5 L0 -7 L2.5 -4.5"' + st + ' stroke-width="1.4"/>';
    case "recon": // одна диагональ — разведка
      return '<path d="M-10 6 L10 -6"' + st + '/>';
    case "uav": // силуэт беспилотника
      return '<path d="M-11 1 L-3 -1 L0 -5 L3 -1 L11 1 L3 1 L1.5 5 L-1.5 5 L-3 1 Z" fill="' + K + '"/>';
    case "truck": // колёсная машина
      return '<rect x="-10" y="-5" width="14" height="7"' + st + '/><path d="M4 -2 L8 -2 L10 1 L10 2 L4 2 Z"' + st + ' stroke-width="1.3"/>'
        + '<circle cx="-6" cy="4.5" r="1.8" fill="' + K + '"/><circle cx="6.5" cy="4.5" r="1.8" fill="' + K + '"/>';
    case "sam": // дуга «купола» — ПВО
      return '<path d="M-10 5 A10 10 0 0 1 10 5"' + st + '/><path d="M-10 5 L10 5"' + st + '/>';
    case "hq": // флажок — штаб
      return '<path d="M-6 7 L-6 -7 L7 -7 L7 0 L-6 0"' + st + '/>';
    case "mlrs": // три стрелки вверх — РСЗО
      return '<path d="M-7 6 L-7 -4 M-9 -2 L-7 -5 L-5 -2 M0 6 L0 -4 M-2 -2 L0 -5 L2 -2 M7 6 L7 -4 M5 -2 L7 -5 L9 -2"' + st + ' stroke-width="1.4"/>';
    case "unknown":
    default:
      return '<text x="0" y="0.5" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" font-weight="700" font-size="13" fill="' + K + '">?</text>';
  }
}

function questionMark() {
  return '<text x="0" y="0.8" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" font-weight="700" font-size="18" fill="' + INK + '">?</text>';
}

function clockMark(x, y, r) {
  return '<g class="istar-clock"><circle cx="' + f(x) + '" cy="' + f(y) + '" r="' + f(r) + '" fill="#ffffff" stroke="' + INK + '" stroke-width="1.2"/>'
    + '<path d="M' + f(x) + " " + f(y - r * 0.6) + " L" + f(x) + " " + f(y) + " L" + f(x + r * 0.5) + " " + f(y + r * 0.25) + '" fill="none" stroke="' + INK + '" stroke-width="1.1" stroke-linecap="round"/></g>';
}

function echelonBadge(echelon, strength, top) {
  const parts = [];
  const e = echelon == null ? null : ISTAR_ECHELON_META[String(echelon).toLowerCase()];
  const y = top - 4;
  if (e) {
    if (e.kind === "dots") {
      const gap = 5;
      for (let i = 0; i < e.n; i++) {
        const x = (i - (e.n - 1) / 2) * gap;
        parts.push('<circle cx="' + f(x) + '" cy="' + f(y) + '" r="1.7" fill="' + INK + '"/>');
      }
    } else if (e.kind === "bars") {
      const gap = 4;
      for (let i = 0; i < e.n; i++) {
        const x = (i - (e.n - 1) / 2) * gap;
        parts.push('<path d="M' + f(x) + " " + f(y - 3.5) + " L" + f(x) + " " + f(y + 3.5) + '" stroke="' + INK + '" stroke-width="1.6"/>');
      }
    } else if (e.kind === "x") {
      parts.push('<path d="M-3 ' + f(y - 3) + " L3 " + f(y + 3) + " M-3 " + f(y + 3) + " L3 " + f(y - 3) + '" stroke="' + INK + '" stroke-width="1.6"/>');
    }
  }
  const s = num(strength, null);
  if (s != null && s >= 0) {
    parts.push('<text x="22" y="' + f(top + 1) + '" text-anchor="start" font-family="sans-serif" font-size="7" font-weight="700" fill="' + INK + '">' + esc(Math.round(s)) + "</text>");
  }
  return parts.length ? '<g class="istar-echelon">' + parts.join("") + "</g>" : "";
}

function freshnessArc(ageTurns, maxAge) {
  const a = Math.max(0, num(ageTurns, 0));
  if (a === 0) return "";
  const m = Math.max(1, num(maxAge, 8));
  const frac = clamp(1 - a / m, 0, 1);
  const r = 27;
  // дуга от «12 часов» по часовой стрелке, длина пропорциональна оставшейся свежести
  const ang = frac * Math.PI * 2;
  let arc = "";
  if (frac > 0.001) {
    const x2 = Math.sin(ang) * r;
    const y2 = -Math.cos(ang) * r;
    const large = frac > 0.5 ? 1 : 0;
    arc = frac >= 0.999
      ? '<circle cx="0" cy="0" r="' + r + '" fill="none" stroke="#555555" stroke-width="1.4"/>'
      : '<path d="M0 ' + f(-r) + " A" + r + " " + r + " 0 " + large + " 1 " + f(x2) + " " + f(y2) + '" fill="none" stroke="#555555" stroke-width="1.4" stroke-linecap="round"/>';
  }
  return '<g class="istar-freshness"><circle cx="0" cy="0" r="' + r + '" fill="none" stroke="#bbbbbb" stroke-width="0.8"/>' + arc + "</g>";
}

function ageBadge(ageTurns, opts) {
  const label = formatAgeLabel(ageTurns, opts);
  if (!label) return "";
  const w = 6 + label.length * 4.2;
  return '<g class="istar-age"><rect x="' + f(14) + '" y="' + f(15) + '" width="' + f(w) + '" height="9" rx="2" fill="#ffffff" stroke="' + INK + '" stroke-width="0.8"/>'
    + '<text x="' + f(14 + w / 2) + '" y="' + f(19.7) + '" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" font-size="6.5" font-weight="700" fill="' + INK + '">' + esc(label) + "</text></g>";
}


function legendInner(inner) {
  // убрать внешнюю группу масштаба size/64 — легенда масштабирует сама
  let t = inner.replace(/<g transform="scale\([^)]*\)">/, "<g>");
  return t;
}

function svgOpen(w, h, vbX, vbY, cls, extra) {
  return '<svg xmlns="http://www.w3.org/2000/svg" class="' + cls + '" width="' + f(w) + '" height="' + f(h)
    + '" viewBox="' + f(vbX) + " " + f(vbY) + " " + f(w) + " " + f(h) + '"' + (extra || "") + ">";
}

/**
 * Значок контакта ISTAR.
 * @param {object} [contact] { level, affiliation|side, type, echelon, strength, ageTurns, errorRadiusHex, ghost }
 * @param {object} [options] { size=48, monochrome=false, showAge=true, ageUnit="turns", turnMinutes=12,
 *                             maxAgeTurns=8, showFreshness=true, showErrorCircle=false, hexRadiusPx }
 * @returns {string} inline SVG
 */
export function renderContactSymbolSvg(contact = {}, options = {}) {
  const c = contact || {};
  const o = options || {};
  const level = normLevel(c.level);
  const aff = normAffiliation(c.affiliation != null ? c.affiliation : c.side);
  const type = normType(c.type);
  const age = Math.max(0, num(c.ageTurns, 0));
  const size = Math.max(8, num(o.size, DEFAULT_SIZE));
  const mono = !!o.monochrome;
  const fill = mono ? "#ffffff" : aff.fill;

  // detected: принадлежность обычно неизвестна → пунктирный круг; если известна — пунктирная рамка принадлежности
  let frame = aff.frame;
  if (level === "detected" && aff === ISTAR_AFFILIATION.unknown) frame = "circle";
  if (level === "last_known" && aff === ISTAR_AFFILIATION.unknown && (c.previousLevel == null || normLevel(c.previousLevel) === "detected")) frame = "circle";

  const errHex = Math.max(0, num(c.errorRadiusHex, 0));
  const showErr = !!o.showErrorCircle && errHex > 0;
  const hexPx = Math.max(1, num(o.hexRadiusPx, size / 2));
  const half = showErr ? Math.max(32, errHex * hexPx + 4) : 32;
  const box = half * 2;

  const body = [];
  if (showErr) {
    body.push(errorCircleBody(errHex, hexPx, level, mono));
  }

  let opacity = stalenessOpacity(age);
  if (level === "last_known") opacity = Math.min(opacity, 0.6);

  const g = [];
  const shapeAttrs = (strokeW, dash, strokeColor) =>
    ' fill="' + fill + '" stroke="' + (strokeColor || INK) + '" stroke-width="' + f(strokeW) + '"' + (dash ? ' stroke-dasharray="' + dash + '"' : "") + ' stroke-linejoin="round"';

  if (level === "detected") {
    g.push('<g class="istar-frame"' + shapeAttrs(1.8, "4 2.5") + ">" + framePath(frame) + "</g>");
    g.push(questionMark());
  } else if (level === "identified") {
    g.push('<g class="istar-frame"' + shapeAttrs(1.8, "4 2.5") + ">" + framePath(frame) + "</g>");
    g.push('<g class="istar-type">' + typeIcon(type) + "</g>");
  } else if (level === "confirmed") {
    g.push('<g class="istar-frame istar-frame-outer"' + shapeAttrs(2.6, null) + ">" + framePath(frame) + "</g>");
    g.push('<g class="istar-frame istar-frame-inner" fill="none" stroke="' + INK + '" stroke-width="1">' + framePath(frame, 0.86) + "</g>");
    g.push('<g class="istar-type">' + typeIcon(type) + "</g>");
    g.push(echelonBadge(c.echelon, c.strength, frameTop(frame)));
  } else { // last_known
    g.push('<g class="istar-frame"' + shapeAttrs(1.2, "1.2 2.2", "#333333") + ">" + framePath(frame) + "</g>");
    const prev = c.previousLevel == null ? null : normLevel(c.previousLevel);
    const showType = type !== "unknown" && prev !== "detected";
    g.push('<g class="istar-type">' + (showType ? typeIcon(type) : questionMark()) + "</g>");
    // диагональная «призрачная» черта через рамку — признак устаревшего положения
    g.push('<path class="istar-stale-slash" d="M-22 18 L22 -18" stroke="#333333" stroke-width="0.9" stroke-dasharray="2 2" fill="none"/>');
    g.push(clockMark(17, -16, 5));
  }

  if (c.ghost) {
    g.push('<text x="-24" y="22" text-anchor="middle" font-family="sans-serif" font-size="7" fill="' + INK + '">?</text>');
  }

  body.push('<g class="istar-contact istar-level-' + level + '" opacity="' + f(opacity) + '">' + g.join("") + "</g>");

  if (o.showFreshness !== false) body.push(freshnessArc(age, o.maxAgeTurns));
  if (o.showAge !== false) body.push(ageBadge(age, { unit: o.ageUnit, turnMinutes: o.turnMinutes }));

  const title = ISTAR_LEVEL_META[level].description
    + (level !== "detected" && type !== "unknown" ? ", " + ISTAR_TYPE_META[type].label : "")
    + (age > 0 ? ", давность " + formatAgeLabel(age, { unit: o.ageUnit, turnMinutes: o.turnMinutes }) : "");

  return svgOpen(showErr ? box : size, showErr ? box : size, -half, -half, "istar-symbol istar-level-" + level,
    ' data-level="' + level + '" role="img" aria-label="' + esc(title) + '"')
    + "<title>" + esc(title) + "</title>"
    + (showErr ? body.join("") : '<g transform="scale(' + f(size / 64) + ')">' + body.join("") + "</g>")
    + "</svg>";
}

/* ---------- круг ошибки положения ---------- */

function errorCircleBody(errHex, hexPx, level, mono) {
  const r = errHex * hexPx;
  const color = mono ? INK : "#d04000";
  const dash = level === "last_known" ? "1.5 3" : "5 3";
  const parts = [];
  parts.push('<circle class="istar-error-fill" cx="0" cy="0" r="' + f(r) + '" fill="' + color + '" fill-opacity="0.08"/>');
  parts.push('<circle class="istar-error-ring" cx="0" cy="0" r="' + f(r) + '" fill="none" stroke="' + color + '" stroke-width="1.6" stroke-dasharray="' + dash + '"/>');
  // засечки по сторонам света
  const t = Math.min(5, Math.max(2, r * 0.12));
  parts.push('<path class="istar-error-ticks" d="'
    + "M0 " + f(-r - t) + " L0 " + f(-r + t)
    + " M0 " + f(r - t) + " L0 " + f(r + t)
    + " M" + f(-r - t) + " 0 L" + f(-r + t) + " 0"
    + " M" + f(r - t) + " 0 L" + f(r + t) + ' 0" stroke="' + color + '" stroke-width="1.4" fill="none"/>');
  // центральное перекрестье
  parts.push('<path class="istar-error-center" d="M-3 0 L3 0 M0 -3 L0 3" stroke="' + color + '" stroke-width="1.2" fill="none"/>');
  return '<g class="istar-error">' + parts.join("") + "</g>";
}

/**
 * Круг ошибки положения контакта в гексах (отдельный слой карты).
 * Радиус в пикселях = errorRadiusHex × hexSpacingPx (расстояние между центрами соседних гексов).
 * При errorRadiusHex = 0 рисуется только центральное перекрестье.
 * @param {object} [opts] { errorRadiusHex=0, hexRadiusPx, hexSpacingPx, level, monochrome=false,
 *                          padding=6, showLabel=true, center=(svg центр) }
 * @returns {string} inline SVG
 */
export function renderErrorCircleSvg(opts = {}) {
  const o = opts || {};
  const errHex = Math.max(0, num(o.errorRadiusHex, 0));
  const hexPx = Math.max(1, num(o.hexSpacingPx, num(o.hexRadiusPx, 24)));
  const pad = Math.max(0, num(o.padding, 6));
  const level = o.level == null ? null : normLevel(o.level);
  const r = errHex * hexPx;
  const labelH = o.showLabel === false ? 0 : 12;
  const half = Math.max(12, r + pad + 5);
  const w = half * 2;
  const h = half * 2 + labelH;
  let inner = errHex > 0
    ? errorCircleBody(errHex, hexPx, level, !!o.monochrome)
    : '<g class="istar-error"><path class="istar-error-center" d="M-4 0 L4 0 M0 -4 L0 4" stroke="' + (o.monochrome ? INK : "#d04000") + '" stroke-width="1.4" fill="none"/></g>';
  if (labelH) {
    inner += '<text x="0" y="' + f(half + 3) + '" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" font-size="9" fill="' + INK + '">±' + f(errHex) + " гекс.</text>";
  }
  return svgOpen(w, h, -half, -half, "istar-error-circle", ' data-error-hex="' + f(errHex) + '" role="img" aria-label="' + esc("ошибка положения ±" + f(errHex) + " гекс.") + '"')
    + inner + "</svg>";
}

/**
 * Значок контакта вместе с кругом ошибки (удобно для наложения на карту).
 * @param {object} contact как в renderContactSymbolSvg
 * @param {object} [options] как в renderContactSymbolSvg + { hexRadiusPx }
 * @returns {string} inline SVG
 */
export function renderContactWithErrorSvg(contact = {}, options = {}) {
  return renderContactSymbolSvg(contact, Object.assign({}, options, { showErrorCircle: true }));
}

/**
 * Компактная легенда уровней контакта.
 * @param {object} [options] { iconSize=40, monochrome=false, affiliation="hostile", type="armor", echelon="platoon" }
 * @returns {string} inline SVG
 */
export function renderIstarLegendSvg(options = {}) {
  const o = options || {};
  const icon = Math.max(16, num(o.iconSize, 40));
  const rowH = icon + 8;
  const w = icon + 250;
  const h = rowH * ISTAR_LEVELS.length + 6;
  const rows = ISTAR_LEVELS.map((lvl, i) => {
    const meta = ISTAR_LEVEL_META[lvl];
    const sample = {
      level: lvl,
      affiliation: lvl === "detected" ? "unknown" : (o.affiliation || "hostile"),
      type: o.type || "armor",
      echelon: o.echelon || "platoon",
      previousLevel: lvl === "last_known" ? "identified" : undefined,
      ageTurns: lvl === "last_known" ? 5 : 0,
    };
    const sym = renderContactSymbolSvg(sample, { size: icon, monochrome: !!o.monochrome, showFreshness: false });
    const inner = sym.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
    const y = 3 + i * rowH;
    return '<g transform="translate(' + f(4 + icon / 2) + " " + f(y + 4 + icon / 2) + ") scale(" + f(icon / 64) + ')">' + legendInner(inner)+ "</g>"
      + '<text x="' + f(icon + 14) + '" y="' + f(y + 4 + icon / 2 - 4) + '" font-family="sans-serif" font-size="12" font-weight="700" fill="' + INK + '">' + esc(meta.label) + "</text>"
      + '<text x="' + f(icon + 14) + '" y="' + f(y + 4 + icon / 2 + 10) + '" font-family="sans-serif" font-size="10" fill="#333333">' + esc(meta.description) + "</text>";
  });
  return '<svg xmlns="http://www.w3.org/2000/svg" class="istar-legend" width="' + f(w) + '" height="' + f(h) + '" viewBox="0 0 ' + f(w) + " " + f(h) + '" role="img" aria-label="Легенда уровней контакта">'
    + rows.join("") + "</svg>";
}

/**
 * SVG → data URI (для отрисовки на canvas через Image).
 * @param {string} svg
 * @returns {string}
 */
export function svgToDataUri(svg) {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(String(svg == null ? "" : svg));
}

/**
 * Создаёт DOM-элемент из SVG-строки (только в браузере; без DOM возвращает null).
 * @param {string} svg
 * @returns {SVGElement|null}
 */
export function svgToElement(svg) {
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(String(svg == null ? "" : svg), "image/svg+xml");
  return doc && doc.documentElement ? doc.documentElement : null;
}

export default {
  ISTAR_LEVELS,
  ISTAR_LEVEL_META,
  ISTAR_AFFILIATION,
  ISTAR_TYPES,
  ISTAR_TYPE_META,
  ISTAR_ECHELON_META,
  stalenessOpacity,
  formatAgeLabel,
  renderContactSymbolSvg,
  renderErrorCircleSvg,
  renderContactWithErrorSvg,
  renderIstarLegendSvg,
  svgToDataUri,
  svgToElement,
};
