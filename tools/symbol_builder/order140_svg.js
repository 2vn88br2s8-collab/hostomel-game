/*
 * order140_svg.js — генератор SVG тактичних знаків за ВКДП 5(3)-00(01).02
 * (наказ Головнокомандувача ЗСУ № 140 від 11.09.2020) у пропорціях APP-6 / MIL-STD-2525.
 *
 * Чистий ES-модуль: без залежностей, без DOM, 100% офлайн. Працює в браузері та в Node.
 *   import { renderOrder140Svg } from "./order140_svg.js";
 *   const svg = renderOrder140Svg(spec, { size: 160 });
 *
 * Система координат: центр обрамлення = (0, 0), одиниця — L (за замовчуванням 40 px).
 * Пропорції обрамлень: 1.5:1 прямокутник (±0.75×±0.50), ромб (r=0.72), квадрат (±0.55),
 * чотирилисник, коло (r=0.60); базова товщина штриха SW = 0.04 L.
 */

export const ORDER140_SVG_VERSION = "0.3.0";

/* ------------------------------------------------------------------ */
/* Довідкові таблиці                                                   */
/* ------------------------------------------------------------------ */

export const AFFILIATIONS = {
  friendly:          { uk: "Дружній",            shape: "friendly", dashed: false, color: "friendly" },
  assumed_friendly:  { uk: "Очікувано дружній",  shape: "friendly", dashed: true,  color: "friendly" },
  hostile:           { uk: "Ворожий",            shape: "hostile",  dashed: false, color: "hostile" },
  suspect:           { uk: "Підозрілий",         shape: "hostile",  dashed: true,  color: "hostile" },
  neutral:           { uk: "Нейтральний",        shape: "neutral",  dashed: false, color: "neutral" },
  unknown:           { uk: "Невідомий",          shape: "unknown",  dashed: false, color: "unknown" },
  pending:           { uk: "Невизначений",       shape: "unknown",  dashed: true,  color: "unknown" },
};

export const COLORS = {
  friendly: { line: "#00a8e8", fill: "#80e0ff", hand: "синій" },
  hostile:  { line: "#ff0000", fill: "#ff8080", hand: "червоний" },
  neutral:  { line: "#00c800", fill: "#aaffaa", hand: "зелений" },
  unknown:  { line: "#e6c200", fill: "#ffff80", hand: "жовтий" },
};

export const ECHELONS = {
  team:         { uk: "Екіпаж / підгрупа (Ø)", glyph: "team" },
  squad:        { uk: "Відділення (●)", glyph: "dots", n: 1 },
  section:      { uk: "Секція (●●)", glyph: "dots", n: 2 },
  platoon:      { uk: "Взвод (●●●)", glyph: "dots", n: 3 },
  company:      { uk: "Рота / батарея (I)", glyph: "bars", n: 1 },
  battalion:    { uk: "Батальйон / дивізіон (II)", glyph: "bars", n: 2 },
  regiment:     { uk: "Полк (III)", glyph: "bars", n: 3 },
  brigade:      { uk: "Бригада (X)", glyph: "x", n: 1 },
  division:     { uk: "Дивізія (XX)", glyph: "x", n: 2 },
  corps:        { uk: "Корпус, ОТУ, МК, КМП (XXX)", glyph: "x", n: 3 },
  army:         { uk: "ОК, ОУВ, ПвК, Армія (XXXX)", glyph: "x", n: 4 },
  army_group:   { uk: "Види та роди ЗС, група армій (XXXXX)", glyph: "x", n: 5 },
  armed_forces: { uk: "Збройні Сили (XXXXXX)", glyph: "x", n: 6 },
  command:      { uk: "Командування (++)", glyph: "plus", n: 2 },
};

const ECHELON_ALIASES = {
  crew: "team",
  subgroup: "team",
  fireteam: "team",
  detachment: "platoon",
  battery: "company",
  troop: "company",
  squadron: "battalion",
  group: "regiment",
};

export const COMBAT_EFFECTIVENESS = {
  full:        { uk: "Повністю боєздатний", color: "#00b000" },
  minor:       { uk: "Боєздатний з незначними вадами", color: "#ffe000" },
  ineffective: { uk: "У бою неефективний", color: "#ff0000" },
  restore:     { uk: "Потребує відновлення", color: "#000000" },
};

/* ------------------------------------------------------------------ */
/* Утиліти                                                             */
/* ------------------------------------------------------------------ */

const BASE_SW = 0.04; // базова товщина лінії (4% від L, як у APP-6 / milsymbol)
const f = (v) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
};
const esc = (s) => String(s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function makePrimitives(sw) {
  function path(d, o = {}) {
    const stroke = o.stroke === undefined ? "#000" : o.stroke;
    const fill = o.fill === undefined ? "none" : o.fill;
    let s = '<path d="' + d + '" fill="' + fill + '"';
    if (stroke !== "none") {
      const cap = o.cap || "round";
      const join = o.join || "round";
      s += ' stroke="' + stroke + '" stroke-width="' + f((o.w || 1) * sw) +
        '" stroke-linecap="' + cap + '" stroke-linejoin="' + join + '"';
      if (join === "miter") s += ' stroke-miterlimit="4"';
    }
    if (o.dash) s += ' stroke-dasharray="' + o.dash + '"';
    if (o.opacity !== undefined) s += ' opacity="' + o.opacity + '"';
    return s + "/>";
  }
  const line = (x1, y1, x2, y2, o = {}) => path("M" + f(x1) + " " + f(y1) + "L" + f(x2) + " " + f(y2), o);
  function circle(cx, cy, r, o = {}) {
    const stroke = o.stroke === undefined ? "#000" : o.stroke;
    const fill = o.fill === undefined ? "none" : o.fill;
    let s = '<circle cx="' + f(cx) + '" cy="' + f(cy) + '" r="' + f(r) + '" fill="' + fill + '"';
    if (stroke !== "none") s += ' stroke="' + stroke + '" stroke-width="' + f((o.w || 1) * sw) + '"';
    if (o.dash) s += ' stroke-dasharray="' + o.dash + '"';
    return s + "/>";
  }
  function ellipse(cx, cy, rx, ry, o = {}) {
    const stroke = o.stroke === undefined ? "#000" : o.stroke;
    const fill = o.fill === undefined ? "none" : o.fill;
    let s = '<ellipse cx="' + f(cx) + '" cy="' + f(cy) + '" rx="' + f(rx) + '" ry="' + f(ry) + '" fill="' + fill + '"';
    if (stroke !== "none") s += ' stroke="' + stroke + '" stroke-width="' + f((o.w || 1) * sw) + '"';
    return s + "/>";
  }
  function text(x, y, str, o = {}) {
    const anchor = o.anchor || "middle";
    const size = o.size || 0.24;
    return '<text x="' + f(x) + '" y="' + f(y) + '" font-family="' + (o.font || "Arial, Helvetica, sans-serif") +
      '" font-size="' + f(size) + '" text-anchor="' + anchor + '" fill="' + (o.fill || "#000") + '"' +
      (o.bold ? ' font-weight="bold"' : "") + (o.baseline ? ' dominant-baseline="' + o.baseline + '"' : "") +
      ">" + esc(str) + "</text>";
  }
  return { path, line, circle, ellipse, text };
}

const DEFAULT_P = makePrimitives(BASE_SW);
const poly = (pts, close = true) => pts.map((p, i) => (i ? "L" : "M") + f(p[0]) + " " + f(p[1])).join("") + (close ? "Z" : "");

/* ------------------------------------------------------------------ */
/* Обрамлення (APP-6 / MIL-STD-2525)                                   */
/* ------------------------------------------------------------------ */

function frameGeometry(shapeClass, kind, dimension) {
  let base;
  if (shapeClass === "friendly") {
    if (kind === "equipment") base = "circle";
    else if (kind === "activity") base = "activityFriendly";
    else base = "rect";
  } else if (shapeClass === "hostile") base = "diamond";
  else if (shapeClass === "neutral") base = "square";
  else base = "quatrefoil";

  const air = dimension === "air" || dimension === "space";
  const sub = dimension === "subsurface";

  if (base === "rect") {
    const x = 0.75, y = 0.50;
    let d;
    if (air) d = "M" + f(-x) + " " + f(y) + "V" + f(-y) + "H" + f(x) + "V" + f(y);
    else if (sub) d = "M" + f(-x) + " " + f(-y) + "V" + f(y) + "H" + f(x) + "V" + f(-y);
    else d = "M" + f(-x) + " " + f(-y) + "H" + f(x) + "V" + f(y) + "H" + f(-x) + "Z";
    return { d, closed: !air && !sub, box: { x0: -x, y0: -y, x1: x, y1: y }, shape: "rectangle" };
  }
  if (base === "square") {
    const x = 0.55, y = 0.55;
    let d;
    if (air) d = "M" + f(-x) + " " + f(y) + "V" + f(-y) + "H" + f(x) + "V" + f(y);
    else if (sub) d = "M" + f(-x) + " " + f(-y) + "V" + f(y) + "H" + f(x) + "V" + f(-y);
    else d = "M" + f(-x) + " " + f(-y) + "H" + f(x) + "V" + f(y) + "H" + f(-x) + "Z";
    return { d, closed: !air && !sub, box: { x0: -x, y0: -y, x1: x, y1: y }, shape: "square" };
  }
  if (base === "circle") {
    const r = 0.60;
    let d;
    if (air) d = "M" + f(-r) + " 0A" + f(r) + " " + f(r) + " 0 0 1 " + f(r) + " 0";
    else if (sub) d = "M" + f(-r) + " 0A" + f(r) + " " + f(r) + " 0 0 0 " + f(r) + " 0";
    else d = "M" + f(-r) + " 0A" + f(r) + " " + f(r) + " 0 1 0 " + f(r) + " 0A" + f(r) + " " + f(r) + " 0 1 0 " + f(-r) + " 0Z";
    return { d, closed: !air && !sub, box: { x0: -r, y0: -r, x1: r, y1: r }, shape: "circle" };
  }
  if (base === "diamond") {
    const r = 0.72;
    let d;
    if (air) d = "M" + f(-r) + " 0L0 " + f(-r) + "L" + f(r) + " 0";
    else if (sub) d = "M" + f(-r) + " 0L0 " + f(r) + "L" + f(r) + " 0";
    else d = "M0 " + f(-r) + "L" + f(r) + " 0L0 " + f(r) + "L" + f(-r) + " 0Z";
    return { d, closed: !air && !sub, box: { x0: -r, y0: -r, x1: r, y1: r }, shape: "diamond" };
  }
  if (base === "activityFriendly") {
    const x = 0.75, y = 0.50, rr = 0.16;
    const d = "M" + f(-x + rr) + " " + f(-y) + "H" + f(x - rr) +
      "A" + f(rr) + " " + f(rr) + " 0 0 1 " + f(x) + " " + f(-y + rr) +
      "V" + f(y - rr) + "A" + f(rr) + " " + f(rr) + " 0 0 1 " + f(x - rr) + " " + f(y) +
      "H" + f(-x + rr) + "A" + f(rr) + " " + f(rr) + " 0 0 1 " + f(-x) + " " + f(y - rr) +
      "V" + f(-y + rr) + "A" + f(rr) + " " + f(rr) + " 0 0 1 " + f(-x + rr) + " " + f(-y) + "Z";
    return { d, closed: true, box: { x0: -x, y0: -y, x1: x, y1: y }, shape: "rounded-rectangle" };
  }
  // quatrefoil (чотирилисник — APP-6 Unknown)
  const a = 0.36, b = 0.34;
  let d;
  if (air) {
    d = "M" + f(-a - b) + " 0A" + f(b) + " " + f(b) + " 0 0 1 " + f(-a) + " " + f(-b) +
      "A" + f(a) + " " + f(a) + " 0 0 1 " + f(a) + " " + f(-b) +
      "A" + f(b) + " " + f(b) + " 0 0 1 " + f(a + b) + " 0";
  } else if (sub) {
    d = "M" + f(-a - b) + " 0A" + f(b) + " " + f(b) + " 0 0 0 " + f(-a) + " " + f(b) +
      "A" + f(a) + " " + f(a) + " 0 0 0 " + f(a) + " " + f(b) +
      "A" + f(b) + " " + f(b) + " 0 0 0 " + f(a + b) + " 0";
  } else {
    d = "M" + f(-a) + " " + f(-b) +
      "A" + f(a) + " " + f(a) + " 0 0 1 " + f(a) + " " + f(-b) +
      "A" + f(b) + " " + f(b) + " 0 0 1 " + f(a) + " " + f(b) +
      "A" + f(a) + " " + f(a) + " 0 0 1 " + f(-a) + " " + f(b) +
      "A" + f(b) + " " + f(b) + " 0 0 1 " + f(-a) + " " + f(-b) + "Z";
  }
  const extX = a + b;
  const extY = b + a;
  return { d, closed: !air && !sub, box: { x0: -extX, y0: -extY, x1: extX, y1: extY }, shape: "quatrefoil" };
}

// Опорні координати всередині обрамлення для повнорозмірних (full-frame) знаків
function frameAnchors(shape, framed) {
  if (!framed) {
    return {
      dx: 0.44, dy: 0.28,
      atX: 0.36, atY: 0.26, atTop: -0.26,
      adX: 0.44, adY: 0.24, adC: -0.10,
      supX: 0.50, supY: 0.22,
      hqX: 0.50, hqY: -0.22,
      medX: 0.34, medY: 0.34,
      waveX: 0.52,
    };
  }
  switch (shape) {
    case "square":
      return {
        dx: 0.55, dy: 0.55,
        atX: 0.55, atY: 0.55, atTop: -0.55,
        adX: 0.55, adY: 0.55, adC: 0.12,
        supX: 0.55, supY: 0.22,
        hqX: 0.55, hqY: -0.22,
        medX: 0.55, medY: 0.55,
        waveX: 0.53,
      };
    case "diamond":
      return {
        dx: 0.36, dy: 0.36,
        atX: 0.36, atY: 0.36, atTop: -0.72,
        adX: 0.42, adY: 0.30, adC: 0.04,
        supX: 0.50, supY: 0.22,
        hqX: 0.50, hqY: -0.22,
        medX: 0.72, medY: 0.72,
        waveX: 0.58,
      };
    case "quatrefoil":
      return {
        dx: 0.48, dy: 0.34,
        atX: 0.46, atY: 0.34, atTop: -0.68,
        adX: 0.46, adY: 0.34, adC: 0.08,
        supX: 0.62, supY: 0.22,
        hqX: 0.62, hqY: -0.22,
        medX: 0.68, medY: 0.68,
        waveX: 0.60,
      };
    case "circle":
      return {
        dx: 0.424, dy: 0.424,
        atX: 0.424, atY: 0.424, atTop: -0.60,
        adX: 0.48, adY: 0.36, adC: 0.06,
        supX: 0.558, supY: 0.22,
        hqX: 0.558, hqY: -0.22,
        medX: 0.60, medY: 0.60,
        waveX: 0.56,
      };
    default: // rectangle, rounded-rectangle
      return {
        dx: 0.75, dy: 0.50,
        atX: 0.75, atY: 0.50, atTop: -0.50,
        adX: 0.75, adY: 0.50, adC: 0.08,
        supX: 0.75, supY: 0.22,
        hqX: 0.75, hqY: -0.22,
        medX: 0.75, medY: 0.50,
        waveX: 0.72,
      };
  }
}

/* ------------------------------------------------------------------ */
/* Позначки (основний сектор, пропорції APP-6 / milsymbol)             */
/* ------------------------------------------------------------------ */

const K = { stroke: "#000" };
const KF = { fill: "#000", stroke: "none" };
const KM = { stroke: "#000", join: "miter", cap: "butt" };

function armorStadium(P, rx = 0.25, ry = 0.20, cy = 0) {
  // Канонічний стадіон бронетехніки APP-6 (flat top/bottom + напівкруглі торці)
  const cap = ry * 1.25;
  return P.path(
    "M" + f(rx) + " " + f(cy - ry) +
    "C" + f(rx + cap) + " " + f(cy - ry) + " " + f(rx + cap) + " " + f(cy + ry) + " " + f(rx) + " " + f(cy + ry) +
    "L" + f(-rx) + " " + f(cy + ry) +
    "C" + f(-rx - cap) + " " + f(cy + ry) + " " + f(-rx - cap) + " " + f(cy - ry) + " " + f(-rx) + " " + f(cy - ry) + "Z",
    K
  );
}

function iconInfantry(spec, ctx) {
  const { P, A } = ctx;
  return P.path("M" + f(-A.dx) + " " + f(-A.dy) + "L" + f(A.dx) + " " + f(A.dy) +
    "M" + f(-A.dx) + " " + f(A.dy) + "L" + f(A.dx) + " " + f(-A.dy), KM);
}
function iconArmor(spec, ctx) {
  const scale = ctx.shape === "diamond" ? 0.82 : 1;
  return armorStadium(ctx.P, 0.25 * scale, 0.20 * scale, 0);
}
function iconMech(spec, ctx) {
  const scale = ctx.shape === "diamond" ? 0.80 : 1;
  return iconInfantry(spec, ctx) + armorStadium(ctx.P, 0.25 * scale, 0.20 * scale, 0);
}
function iconRecon(spec, ctx) {
  const { P, A } = ctx;
  return P.line(-A.dx, A.dy, A.dx, -A.dy, KM);
}
function iconAntitank(spec, ctx) {
  const { P, A } = ctx;
  return P.path("M" + f(-A.atX) + " " + f(A.atY) + "L0 " + f(A.atTop) + "L" + f(A.atX) + " " + f(A.atY), { stroke: "#000", join: "miter", cap: "round" });
}
function iconMortar(spec, ctx) {
  const { P } = ctx;
  return P.path("M0 " + f(0.11) + "V" + f(-0.20) + "M" + f(-0.10) + " " + f(-0.10) + "L0 " + f(-0.21) + "L" + f(0.10) + " " + f(-0.10), K) +
    P.circle(0, 0.165, 0.055, K);
}
function iconArtillery(spec, ctx) {
  return ctx.P.circle(0, 0, 0.15, KF);
}
function iconArtillerySp(spec, ctx) {
  const scale = ctx.shape === "diamond" ? 0.82 : 1;
  return armorStadium(ctx.P, 0.25 * scale, 0.20 * scale, 0) + ctx.P.circle(0, 0, 0.125 * scale, KF);
}
function iconAirDefence(spec, ctx) {
  const { P, A } = ctx;
  return P.path("M" + f(-A.adX) + " " + f(A.adY) + "C" + f(-A.adX) + " " + f(A.adC) + " " + f(A.adX) + " " + f(A.adC) + " " + f(A.adX) + " " + f(A.adY), KM);
}
function iconEngineer(spec, ctx) {
  // Канонічний Е-місток APP-6 (60..140, 83..118, середня стійка до 110)
  return ctx.P.path("M" + f(-0.36) + " " + f(0.17) + "V" + f(-0.17) + "H" + f(0.36) + "V" + f(0.17) + "M0 " + f(-0.17) + "V" + f(0.10), { stroke: "#000", join: "miter", cap: "round" });
}
function iconSignal(spec, ctx) {
  // Канонічна блискавка зв'язку APP-6: від верхнього лівого кута через вертикальний злам до нижнього правого
  const { P, A } = ctx;
  return P.path("M" + f(-A.dx) + " " + f(-A.dy) + "L0 " + f(0.10) + "V" + f(-0.10) + "L" + f(A.dx) + " " + f(A.dy), KM);
}
function iconMedical(spec, ctx) {
  const { P, A, framed } = ctx;
  if (framed) {
    return P.path("M" + f(-A.medX) + " 0H" + f(A.medX) + "M0 " + f(-A.medY) + "V" + f(A.medY), KM);
  }
  return P.path("M" + f(-0.08) + " " + f(-0.26) + "H" + f(0.08) + "V" + f(-0.08) + "H" + f(0.26) + "V" + f(0.08) +
    "H" + f(0.08) + "V" + f(0.26) + "H" + f(-0.08) + "V" + f(0.08) + "H" + f(-0.26) + "V" + f(-0.08) + "H" + f(-0.08) + "Z", KF);
}
function iconSupply(spec, ctx) {
  const { P, A } = ctx;
  return P.line(-A.supX, A.supY, A.supX, A.supY, KM);
}
function iconMaintenance(spec, ctx) {
  // Канонічний гайковий ключ APP-6: губки відкриті назовні
  return ctx.P.path(
    "M" + f(-0.30) + " " + f(-0.10) + "C" + f(-0.18) + " " + f(-0.10) + " " + f(-0.18) + " " + f(0.10) + " " + f(-0.30) + " " + f(0.10) +
    "M" + f(-0.21) + " 0H" + f(0.21) +
    "M" + f(0.30) + " " + f(-0.10) + "C" + f(0.18) + " " + f(-0.10) + " " + f(0.18) + " " + f(0.10) + " " + f(0.30) + " " + f(0.10),
    K
  );
}
function iconHqUnit(spec, ctx) {
  const { P, A, framed } = ctx;
  if (!framed) {
    // Для значка командира без рамки — чіткий прапорець управління
    return P.path("M" + f(-0.14) + " " + f(0.24) + "V" + f(-0.24) + "H" + f(0.20) + "L" + f(0.08) + " " + f(-0.09) + "L" + f(0.20) + " " + f(0.06) + "H" + f(-0.14), K);
  }
  return P.line(-A.hqX, A.hqY, A.hqX, A.hqY, KM);
}
function iconSniper(spec, ctx) {
  // Прицільна сітка APP-6
  return ctx.P.path("M" + f(-0.36) + " " + f(-0.12) + "H" + f(-0.09) + "M" + f(0.09) + " " + f(-0.12) + "H" + f(0.36) + "M0 " + f(-0.08) + "V" + f(0.18), K);
}
function iconUav(spec, ctx) {
  // Канонічне крило БПЛА APP-6 (залитий стрілоподібний силует)
  return ctx.P.path("M" + f(-0.38) + " " + f(-0.14) + "L0 " + f(0.04) + "L" + f(0.38) + " " + f(-0.14) + "V" + f(-0.06) + "L0 " + f(0.16) + "L" + f(-0.38) + " " + f(-0.06) + "Z", KF);
}
function iconUgv(spec, ctx) {
  // Наземний роботизований комплекс: БПЛА-крило + три колеса знизу
  return iconUav(spec, ctx) +
    ctx.P.circle(-0.20, 0.28, 0.05, K) + ctx.P.circle(0, 0.28, 0.05, K) + ctx.P.circle(0.20, 0.28, 0.05, K);
}
function iconHelicopter(spec, ctx) {
  // Канонічний «метелик» армійської авіації APP-6
  return ctx.P.path("M" + f(-0.38) + " " + f(-0.15) + "L0 0L" + f(0.38) + " " + f(-0.15) + "V" + f(0.15) + "L0 0L" + f(-0.38) + " " + f(0.15) + "Z", KF);
}
function iconFixedWing(spec, ctx) {
  // Канонічний пропелер авіації APP-6
  return ctx.P.path("M0 0L" + f(0.28) + " " + f(-0.12) + "C" + f(0.42) + " " + f(-0.12) + " " + f(0.42) + " " + f(0.12) + " " + f(0.28) + " " + f(0.12) +
    "L0 0L" + f(-0.28) + " " + f(0.12) + "C" + f(-0.42) + " " + f(0.12) + " " + f(-0.42) + " " + f(-0.12) + " " + f(-0.28) + " " + f(-0.12) + "Z", KF);
}
function iconMissile(spec, ctx) {
  // Канонічна арка ракети APP-6
  return ctx.P.path("M0 " + f(-0.18) + "V" + f(0.20) + "M" + f(-0.11) + " " + f(0.20) + "V" + f(-0.08) +
    "C" + f(-0.11) + " " + f(-0.21) + " " + f(0.11) + " " + f(-0.21) + " " + f(0.11) + " " + f(-0.08) + "V" + f(0.20), K);
}
function iconRadar(spec, ctx) {
  // Канонічна антена + блискавка РЛС APP-6
  return ctx.P.path("M" + f(-0.24) + " " + f(-0.04) + "L" + f(0.02) + " " + f(-0.26) + "V" + f(-0.04) + "L" + f(0.28) + " " + f(-0.26), K) +
    ctx.P.path("M" + f(-0.28) + " " + f(-0.24) + "C" + f(-0.28) + " " + f(0.06) + " " + f(-0.12) + " " + f(0.20) + " " + f(0.22) + " " + f(0.20), K);
}
function iconEw(spec, ctx) {
  // Знак РЕБ (Наказ № 140): вертикаль від верхньої кромки до перевернутого трикутника
  return ctx.P.line(0, -0.34, 0, 0.02, K) +
    ctx.P.path(poly([[-0.19, 0.02], [0.19, 0.02], [0, 0.24]]), { stroke: "#000", join: "miter" });
}
function iconNbc(spec, ctx) {
  // Канонічні схрещені реторти РХБЗ APP-6
  return ctx.P.path(
    "M" + f(-0.24) + " " + f(0.20) + "C" + f(-0.24) + " " + f(0.04) + " " + f(-0.12) + " " + f(-0.12) + " " + f(0.34) + " " + f(-0.15) +
    "M" + f(0.24) + " " + f(0.20) + "C" + f(0.24) + " " + f(0.04) + " " + f(0.12) + " " + f(-0.12) + " " + f(-0.34) + " " + f(-0.15),
    K
  ) + ctx.P.circle(-0.31, -0.09, 0.055, KF) + ctx.P.circle(0.31, -0.09, 0.055, KF);
}
function iconText(str, P = DEFAULT_P) {
  return P.text(0, 0, str, { size: 0.28, bold: true, baseline: "central" });
}

/* ------------------------------------------------------------------ */
/* Позначки зразків ОВТ (APP-6 / Наказ № 140)                          */
/* ------------------------------------------------------------------ */

function eqTank(cls, ctx) {
  const { P } = ctx;
  let s = armorStadium(P, 0.22, 0.16, 0);
  const n = cls === "light" ? 1 : cls === "medium" ? 2 : cls === "heavy" ? 3 : 0;
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 0.11;
    s += P.line(x, -0.14, x, 0.14, K);
  }
  return s;
}
function eqRifle(spec, ctx) {
  const { P } = ctx;
  return P.path("M0 " + f(-0.28) + "V" + f(0.28) + "M" + f(-0.11) + " " + f(-0.16) + "L0 " + f(-0.28) + "L" + f(0.11) + " " + f(-0.16), K);
}
function eqMg(cls, ctx) {
  const { P } = ctx;
  let s = P.path("M0 " + f(-0.28) + "V" + f(0.26) + "M" + f(-0.11) + " " + f(-0.16) + "L0 " + f(-0.28) + "L" + f(0.11) + " " + f(-0.16) + "M" + f(-0.14) + " " + f(0.26) + "H" + f(0.14), K);
  const n = cls === "light" ? 1 : cls === "heavy" ? 3 : 2;
  for (let i = 0; i < n; i++) {
    const y = -0.08 + i * 0.095;
    s += P.line(-0.085, y, 0.085, y, K);
  }
  return s;
}
function eqGrenadeLauncher(kind, ctx) {
  const { P } = ctx;
  let s = P.path("M0 " + f(-0.28) + "V" + f(0.26) + "M" + f(-0.11) + " " + f(0.26) + "H" + f(0.11), K);
  const chevrons = kind === "heavy" ? 3 : kind === "multi" ? 2 : 1;
  for (let i = 0; i < chevrons; i++) {
    const y = -0.28 + i * 0.11;
    s += P.path("M" + f(-0.10) + " " + f(y + 0.10) + "L0 " + f(y) + "L" + f(0.10) + " " + f(y + 0.10), K);
  }
  if (!kind) s += P.circle(0, 0.04, 0.08, K);
  return s;
}
function eqAtRocket(cls, ctx) {
  const { P } = ctx;
  let s = P.path("M0 " + f(-0.28) + "V" + f(0.26) + "M" + f(-0.11) + " " + f(-0.16) + "L0 " + f(-0.28) + "L" + f(0.11) + " " + f(-0.16), K);
  const n = cls === "light" ? 1 : cls === "heavy" ? 3 : 2;
  for (let i = 0; i < n; i++) {
    const y = 0.02 + i * 0.085;
    s += P.line(-0.10, y, 0.10, y, K);
  }
  return s;
}
function eqAtGun(spec, ctx) {
  const { P } = ctx;
  return P.path("M" + f(-0.26) + " " + f(0.10) + "L" + f(0.26) + " " + f(-0.14), K) +
    P.circle(-0.12, 0.18, 0.06, K) + P.circle(0.12, 0.18, 0.06, K);
}
function eqHowitzer(sp, cls, ctx) {
  const { P } = ctx;
  let s = P.path("M0 " + f(-0.26) + "V" + f(0.14) + "M" + f(-0.16) + " " + f(-0.14) + "V" + f(0.14) + "M" + f(0.16) + " " + f(-0.14) + "V" + f(0.14), K);
  const n = cls === "light" ? 1 : cls === "heavy" ? 3 : 2;
  for (let i = 0; i < n; i++) {
    const y = -0.09 + i * 0.08;
    s += P.line(-0.08, y, 0.08, y, K);
  }
  if (sp) s += armorStadium(P, 0.22, 0.06, 0.24);
  else s += P.circle(0, 0.22, 0.07, K);
  return s;
}
function eqMortar(cls, ctx) {
  const { P } = ctx;
  let s = P.path("M0 " + f(-0.28) + "V" + f(0.14) + "M" + f(-0.11) + " " + f(-0.16) + "L0 " + f(-0.28) + "L" + f(0.11) + " " + f(-0.16), K) +
    P.circle(0, 0.21, 0.065, K);
  const n = cls === "light" ? 1 : cls === "heavy" ? 3 : cls === "medium" ? 2 : 0;
  for (let i = 0; i < n; i++) {
    const y = -0.06 + i * 0.08;
    s += P.line(-0.085, y, 0.085, y, K);
  }
  return s;
}
function eqRocketLauncher(spec, ctx) {
  const { P } = ctx;
  return P.path("M" + f(-0.12) + " " + f(-0.14) + "L0 " + f(-0.28) + "L" + f(0.12) + " " + f(-0.14) +
    "M" + f(-0.12) + " " + f(-0.03) + "L0 " + f(-0.17) + "L" + f(0.12) + " " + f(-0.03) +
    "M0 " + f(-0.16) + "V" + f(0.24) + "M" + f(-0.16) + " " + f(0.24) + "H" + f(0.16), K);
}
function eqManpads(spec, ctx) {
  const { P } = ctx;
  return P.path("M0 " + f(-0.28) + "V" + f(0.14) + "M" + f(-0.11) + " " + f(-0.16) + "L0 " + f(-0.28) + "L" + f(0.11) + " " + f(-0.16), K) +
    P.path("M" + f(-0.14) + " " + f(0.24) + "A" + f(0.14) + " " + f(0.14) + " 0 0 1 " + f(0.14) + " " + f(0.24), K);
}
function eqApc(tracked, ctx) {
  const { P } = ctx;
  let s = P.path("M" + f(-0.34) + " " + f(0.08) + "L" + f(-0.24) + " " + f(-0.14) + "H" + f(0.24) + "L" + f(0.34) + " " + f(0.08) + "Z", { stroke: "#000", join: "miter" });
  if (tracked) s += armorStadium(P, 0.24, 0.055, 0.21);
  else s += P.circle(-0.18, 0.19, 0.055, K) + P.circle(0, 0.19, 0.055, K) + P.circle(0.18, 0.19, 0.055, K);
  return s;
}
function eqVehicle(spec, ctx) {
  const { P } = ctx;
  return P.path(poly([[-0.32, 0.10], [-0.32, -0.12], [0.12, -0.12], [0.32, 0.01], [0.32, 0.10]]), { stroke: "#000", join: "miter" }) +
    P.circle(-0.17, 0.19, 0.055, K) + P.circle(0.17, 0.19, 0.055, K);
}

export const ICONS = {
  // підрозділи
  infantry:                 { uk: "Піхота / мотопіхота", kind: "unit", draw: iconInfantry },
  mechanized:               { uk: "Механізований (бронетехніка + піхота)", kind: "unit", draw: iconMech },
  armor:                    { uk: "Бронетанковий / танковий", kind: "unit", draw: iconArmor },
  recon:                    { uk: "Розвідувальний", kind: "unit", draw: iconRecon },
  antitank:                 { uk: "Протитанковий", kind: "unit", draw: iconAntitank },
  mortar:                   { uk: "Мінометний", kind: "unit", draw: iconMortar },
  artillery:                { uk: "Артилерійський", kind: "unit", draw: iconArtillery },
  artillery_self_propelled: { uk: "Самохідна артилерія", kind: "unit", draw: iconArtillerySp },
  air_defence:              { uk: "Протиповітряна оборона", kind: "unit", draw: iconAirDefence },
  engineer:                 { uk: "Інженерний", kind: "unit", draw: iconEngineer },
  signal:                   { uk: "Зв'язок", kind: "unit", draw: iconSignal },
  medical:                  { uk: "Медичний", kind: "unit", draw: iconMedical },
  supply:                   { uk: "Матеріальне забезпечення", kind: "unit", draw: iconSupply },
  maintenance:              { uk: "Ремонтно-відновлювальний", kind: "unit", draw: iconMaintenance },
  sniper:                   { uk: "Снайперський", kind: "unit", draw: iconSniper },
  uav:                      { uk: "Безпілотні літальні апарати", kind: "unit", draw: iconUav },
  ugv:                      { uk: "Наземні роботизовані комплекси (НРК)", kind: "unit", draw: iconUgv },
  helicopter:               { uk: "Вертолітний підрозділ", kind: "unit", draw: iconHelicopter },
  aviation:                 { uk: "Авіаційний підрозділ", kind: "unit", draw: iconFixedWing },
  missile:                  { uk: "Ракетний", kind: "unit", draw: iconMissile },
  radar:                    { uk: "Радіолокаційний", kind: "unit", draw: iconRadar },
  ew:                       { uk: "Радіоелектронна боротьба", kind: "unit", draw: iconEw },
  nbc:                      { uk: "РХБ захист", kind: "unit", draw: iconNbc },
  sof:                      { uk: "Сили спеціальних операцій", kind: "unit", draw: (s, ctx) => iconText("SOF", ctx.P) },
  headquarters:             { uk: "Підрозділ управління", kind: "unit", draw: iconHqUnit },
  none:                     { uk: "Без позначки", kind: "unit", draw: () => "" },
  // зразки ОВТ
  eq_tank:                  { uk: "Танк", kind: "equipment", draw: (s, ctx) => eqTank(s.sizeClass, ctx) },
  eq_rifle:                 { uk: "Гвинтівка / стрілецька зброя", kind: "equipment", draw: eqRifle },
  eq_mg:                    { uk: "Кулемет", kind: "equipment", draw: (s, ctx) => eqMg(s.sizeClass || "medium", ctx) },
  eq_grenade_launcher:      { uk: "Гранатомет", kind: "equipment", draw: (s, ctx) => eqGrenadeLauncher(s.glKind, ctx) },
  eq_at_rocket:             { uk: "Протитанкова ракета / гранатомет", kind: "equipment", draw: (s, ctx) => eqAtRocket(s.sizeClass, ctx) },
  eq_at_gun:                { uk: "Протитанкова гармата", kind: "equipment", draw: eqAtGun },
  eq_howitzer:              { uk: "Гаубиця, що буксирується", kind: "equipment", draw: (s, ctx) => eqHowitzer(false, s.sizeClass, ctx) },
  eq_sp_howitzer:           { uk: "Самохідна гаубиця", kind: "equipment", draw: (s, ctx) => eqHowitzer(true, s.sizeClass, ctx) },
  eq_mortar:                { uk: "Міномет", kind: "equipment", draw: (s, ctx) => eqMortar(s.sizeClass, ctx) },
  eq_rocket_launcher:       { uk: "Ракетна пускова установка", kind: "equipment", draw: eqRocketLauncher },
  eq_manpads:               { uk: "ПЗРК", kind: "equipment", draw: eqManpads },
  eq_apc:                   { uk: "БТР", kind: "equipment", draw: (s, ctx) => eqApc(false, ctx) },
  eq_ifv:                   { uk: "БМП", kind: "equipment", draw: (s, ctx) => eqApc(true, ctx) },
  eq_vehicle:               { uk: "Автомобіль", kind: "equipment", draw: eqVehicle },
  eq_helicopter:            { uk: "Вертоліт", kind: "equipment", draw: iconHelicopter },
  eq_uav:                   { uk: "БПЛА", kind: "equipment", draw: iconUav },
  eq_radar:                 { uk: "Радіолокаційна станція", kind: "equipment", draw: iconRadar },
};

const ICON_ALIASES = {
  air_defense: "air_defence",
  airdefence: "air_defence",
  armour: "armor",
  hq: "headquarters",
  mech: "mechanized",
  cbrn: "nbc",
};

/* ------------------------------------------------------------------ */
/* Модифікатори секторів 1 і 2                                         */
/* ------------------------------------------------------------------ */

function modAirAssault(spec, ctx) {
  return ctx.P.path("M" + f(-0.16) + " " + f(-0.34) + "L0 " + f(-0.22) + "L" + f(0.16) + " " + f(-0.34), K);
}
function modAirborne(spec, ctx) {
  // Канонічні крила чайки APP-6 (M75,140 C75,125 100,125 100,140 C100,125 125,125 125,140)
  return ctx.P.path("M" + f(-0.24) + " " + f(0.39) + "C" + f(-0.24) + " " + f(0.24) + " 0 " + f(0.24) + " 0 " + f(0.39) +
    "C0 " + f(0.24) + " " + f(0.24) + " " + f(0.24) + " " + f(0.24) + " " + f(0.39), K);
}
function modAirmobile(spec, ctx) {
  const x = ctx.A.supX * 0.94;
  return ctx.P.path("M" + f(-x) + " " + f(0.26) + "H" + f(-0.10) + "L0 " + f(0.38) + "L" + f(0.10) + " " + f(0.26) + "H" + f(x), K);
}
function modWheeled(spec, ctx) {
  return ctx.P.circle(-0.22, 0.31, 0.055, K) + ctx.P.circle(0, 0.31, 0.055, K) + ctx.P.circle(0.22, 0.31, 0.055, K);
}
function modMountain(spec, ctx) {
  return ctx.P.path(poly([[-0.14, 0.40], [0.14, 0.40], [0, 0.21]]), KF);
}
function modAmphibious(spec, ctx) {
  const x = ctx.A.waveX;
  const step = x / 3;
  let d = "M" + f(-x) + " " + f(0.02);
  for (let i = 0; i < 6; i++) {
    const x1 = -x + i * step + step * 0.5;
    const x2 = -x + (i + 1) * step;
    const cy = i % 2 === 0 ? -0.10 : 0.14;
    d += "Q" + f(x1) + " " + f(cy) + " " + f(x2) + " " + f(0.02);
  }
  return ctx.P.path(d, K);
}
function modReactive(spec, ctx) {
  return ctx.P.path("M" + f(-0.12) + " " + f(-0.20) + "L0 " + f(-0.31) + "L" + f(0.12) + " " + f(-0.20) +
    "M" + f(-0.12) + " " + f(-0.31) + "L0 " + f(-0.42) + "L" + f(0.12) + " " + f(-0.31), K);
}
function modLauncher(spec, ctx) {
  return ctx.P.path("M" + f(-0.12) + " " + f(-0.24) + "L0 " + f(-0.37) + "L" + f(0.12) + " " + f(-0.24), K);
}
function modMarine(spec, ctx) {
  const { P } = ctx;
  return P.circle(0, -0.40, 0.036, K) +
    P.line(0, -0.36, 0, -0.20, K) +
    P.line(-0.085, -0.32, 0.085, -0.32, K) +
    P.path("M" + f(-0.11) + " " + f(-0.26) + "Q" + f(-0.11) + " " + f(-0.18) + " 0 " + f(-0.18) + "Q" + f(0.11) + " " + f(-0.18) + " " + f(0.11) + " " + f(-0.26), K);
}
function modControl(spec, ctx) {
  const { P } = ctx;
  const o = { stroke: "#000", w: 0.85 };
  return P.line(-0.09, 0.34, 0.09, 0.34, o) + P.line(0, 0.26, 0, 0.42, o) +
    P.path("M" + f(-0.08) + " " + f(0.31) + "L" + f(-0.13) + " " + f(0.34) + "L" + f(-0.08) + " " + f(0.37), o) +
    P.path("M" + f(0.08) + " " + f(0.31) + "L" + f(0.13) + " " + f(0.34) + "L" + f(0.08) + " " + f(0.37), o) +
    P.path("M" + f(-0.03) + " " + f(0.27) + "L0 " + f(0.22) + "L" + f(0.03) + " " + f(0.27), o) +
    P.path("M" + f(-0.03) + " " + f(0.41) + "L0 " + f(0.46) + "L" + f(0.03) + " " + f(0.41), o);
}
function modTextTop(str, P = DEFAULT_P) { return P.text(0, -0.30, str, { size: 0.19, bold: true, baseline: "central" }); }
function modTextBottom(str, P = DEFAULT_P) { return P.text(0, 0.31, str, { size: 0.19, bold: true, baseline: "central" }); }

export const SECTOR1_MODIFIERS = {
  air_assault: { uk: "Штурмовий (десантно-штурмовий, гірсько-штурмовий)", draw: modAirAssault },
  reactive:    { uk: "Реактивний", draw: modReactive },
  launcher:    { uk: "Пускова установка", draw: modLauncher },
  marine:      { uk: "Морська піхота (якір)", draw: modMarine },
  text:        { uk: "Текстовий модифікатор", draw: (s, ctx) => modTextTop(s.sector1Text || "", ctx.P) },
};
export const SECTOR2_MODIFIERS = {
  airborne:   { uk: "Парашутно-десантний", draw: modAirborne },
  airmobile:  { uk: "Аеромобільний", draw: modAirmobile },
  wheeled:    { uk: "На БТР / колісних бронеавтомобілях", draw: modWheeled },
  mountain:   { uk: "Гірський", draw: modMountain },
  control:    { uk: "Управління", draw: modControl },
  amphibious: { uk: "Хвиля морської піхоти (через основний сектор)", draw: modAmphibious },
  text:       { uk: "Текстовий модифікатор", draw: (s, ctx) => modTextBottom(s.sector2Text || "", ctx.P) },
};

/* ------------------------------------------------------------------ */
/* Мобільність (поле R)                                                */
/* ------------------------------------------------------------------ */

function mobilityGlyph(id, y, color, P) {
  const o = { stroke: color, w: 0.95 };
  const w = 0.36;
  const r = 0.048;
  switch (id) {
    case "wheeled_limited":
      return P.line(-w, y, w, y, o) + P.circle(-w + 0.04, y + r + 0.02, r, o) + P.circle(w - 0.04, y + r + 0.02, r, o);
    case "wheeled_cross_country":
      return P.line(-w, y, w, y, o) + P.circle(-w + 0.04, y + r + 0.02, r, o) + P.circle(0, y + r + 0.02, r, o) + P.circle(w - 0.04, y + r + 0.02, r, o);
    case "tracked":
      return P.path("M" + f(-w) + " " + f(y) + "H" + f(w) + "A" + f(0.055) + " " + f(0.055) + " 0 0 1 " + f(w) + " " + f(y + 0.11) +
        "H" + f(-w) + "A" + f(0.055) + " " + f(0.055) + " 0 0 1 " + f(-w) + " " + f(y) + "Z", o);
    case "half_tracked":
      return P.line(-w, y, 0.04, y, o) + P.circle(-w + 0.04, y + r + 0.02, r, o) +
        P.path("M" + f(0.02) + " " + f(y) + "H" + f(w) + "A" + f(0.055) + " " + f(0.055) + " 0 0 1 " + f(w) + " " + f(y + 0.11) +
          "H" + f(0.02) + "A" + f(0.055) + " " + f(0.055) + " 0 0 1 " + f(0.02) + " " + f(y) + "Z", o);
    case "towed":
      return P.line(-w, y, w, y, o) + P.circle(-w + 0.04, y + r + 0.02, r, o) + P.circle(w - 0.04, y + r + 0.02, r, o);
    case "rail":
      return P.line(-w, y, w, y, o) + P.circle(-0.26, y + r + 0.02, 0.04, o) + P.circle(-0.15, y + r + 0.02, 0.04, o) +
        P.circle(0.15, y + r + 0.02, 0.04, o) + P.circle(0.26, y + r + 0.02, 0.04, o);
    case "ski":
      return P.path("M" + f(-w - 0.05) + " " + f(y + 0.02) + "Q" + f(-w - 0.04) + " " + f(y + 0.09) + " " + f(-w + 0.04) + " " + f(y + 0.09) + "H" + f(w), o);
    case "sled":
      return P.path("M" + f(-w - 0.05) + " " + f(y) + "Q" + f(-w - 0.08) + " " + f(y + 0.09) + " " + f(-w) + " " + f(y + 0.09) +
        "H" + f(w) + "Q" + f(w + 0.08) + " " + f(y + 0.09) + " " + f(w + 0.05) + " " + f(y), o);
    case "pack_animal":
      return P.path("M" + f(-0.14) + " " + f(y + 0.11) + "L" + f(-0.07) + " " + f(y) + "L0 " + f(y + 0.11) + "L" + f(0.07) + " " + f(y) + "L" + f(0.14) + " " + f(y + 0.11), o);
    case "barge":
      return P.path("M" + f(-w) + " " + f(y) + "Q0 " + f(y + 0.17) + " " + f(w) + " " + f(y), o);
    case "amphibious":
      return P.path("M" + f(-w) + " " + f(y + 0.05) + "Q" + f(-w + 0.09) + " " + f(y - 0.03) + " " + f(-w + 0.18) + " " + f(y + 0.05) +
        "T" + f(-w + 0.36) + " " + f(y + 0.05) + "T" + f(-w + 0.54) + " " + f(y + 0.05) + "T" + f(w) + " " + f(y + 0.05), o);
    default:
      return "";
  }
}

export const MOBILITY = {
  wheeled_limited:       "Колісний (обмеженої прохідності)",
  wheeled_cross_country: "Колісний (позашляховик)",
  tracked:               "Гусеничний",
  half_tracked:          "Комбінований (колісний та гусеничний)",
  towed:                 "На буксирній тязі",
  rail:                  "Залізничний",
  ski:                   "Лижний",
  sled:                  "Санний",
  pack_animal:           "В'ючний",
  barge:                 "Понтонний",
  amphibious:            "Амфібійний",
};

/* ------------------------------------------------------------------ */
/* Ешелон (B) та верхні ампліфікатори (APP-6 / milsymbol)              */
/* ------------------------------------------------------------------ */

function resolveEchelon(id) {
  if (!id) return null;
  if (ECHELONS[id]) return id;
  const low = String(id).toLowerCase();
  if (ECHELONS[low]) return low;
  if (ECHELON_ALIASES[low]) return ECHELON_ALIASES[low];
  return null;
}

function echelonHalfWidth(id) {
  const e = ECHELONS[id];
  if (!e) return 0;
  if (e.glyph === "team") return 0.18;
  if (e.glyph === "dots") return ((e.n - 1) / 2) * 0.24 + 0.075;
  if (e.glyph === "bars") return ((e.n - 1) / 2) * 0.17 + 0.04;
  if (e.glyph === "x") return ((e.n - 1) / 2) * 0.28 + 0.11;
  if (e.glyph === "plus") return 0.24;
  return 0.16;
}

function echelonGlyph(id, cx, y, color, P) {
  const e = ECHELONS[id];
  if (!e) return "";
  const o = { stroke: color, w: 1.05, cap: "round" };
  if (e.glyph === "team") {
    // Ø — коло з діагональним перекресленням (milsymbol: r=15, M80,-10 L120,-30)
    return P.circle(cx, y, 0.115, o) + P.line(cx - 0.155, y + 0.085, cx + 0.155, y - 0.085, o);
  }
  if (e.glyph === "dots") {
    // ●, ●●, ●●● — чіткі заповнені круги (milsymbol: r=7.5, крок 24..30)
    let s = "";
    const step = 0.24;
    for (let i = 0; i < e.n; i++) {
      s += P.circle(cx + (i - (e.n - 1) / 2) * step, y, 0.068, { fill: color, stroke: "none" });
    }
    return s;
  }
  if (e.glyph === "bars") {
    // I, II, III — вертикальні риски (milsymbol: h=25, крок 17..20)
    let s = "";
    const step = 0.17;
    for (let i = 0; i < e.n; i++) {
      const x = cx + (i - (e.n - 1) / 2) * step;
      s += P.line(x, y - 0.115, x, y + 0.115, o);
    }
    return s;
  }
  if (e.glyph === "x") {
    // X .. XXXXXX — хрести (milsymbol: 22×22, крок 28)
    let s = "";
    const step = 0.28;
    const h = 0.105;
    for (let i = 0; i < e.n; i++) {
      const x = cx + (i - (e.n - 1) / 2) * step;
      s += P.path("M" + f(x - h) + " " + f(y - h) + "L" + f(x + h) + " " + f(y + h) +
        "M" + f(x - h) + " " + f(y + h) + "L" + f(x + h) + " " + f(y - h), o);
    }
    return s;
  }
  if (e.glyph === "plus") {
    // ++ — командування
    let s = "";
    const h = 0.095;
    for (let i = 0; i < 2; i++) {
      const x = cx + (i - 0.5) * 0.26;
      s += P.path("M" + f(x - h) + " " + f(y) + "H" + f(x + h) + "M" + f(x) + " " + f(y - h) + "V" + f(y + h), o);
    }
    return s;
  }
  return "";
}

/* ------------------------------------------------------------------ */
/* Головна функція                                                     */
/* ------------------------------------------------------------------ */

/**
 * @param {object} spec  symbolSpec
 * @param {object|number} [opts] { size, L, strokeWidth, background, monochrome, idPrefix, title } або число size
 * @returns {string} SVG
 */
export function renderOrder140Svg(spec = {}, opts = {}) {
  if (typeof opts === "number") opts = { size: opts };
  opts = opts || {};
  spec = spec || {};

  const L = opts.L || 40;
  // Нормалізація opts.strokeWidth (збереження сумісності з викликами strokeWidth: 2.5..2.8 у 2.5D)
  const swScale = typeof opts.strokeWidth === "number" && opts.strokeWidth > 0
    ? Math.max(0.65, Math.min(1.6, opts.strokeWidth / 2.6))
    : 1;
  const sw = BASE_SW * swScale;
  const P = makePrimitives(sw);

  const warnings = [];
  const affKey = AFFILIATIONS[spec.affiliation] ? spec.affiliation : "friendly";
  if (spec.affiliation && !AFFILIATIONS[spec.affiliation]) warnings.push("unknown affiliation: " + spec.affiliation);
  const aff = AFFILIATIONS[affKey];

  // Аліаси для сумісності з Редактором батальйону
  const rawIcon = spec.icon;
  const mappedIcon = rawIcon && ICON_ALIASES[rawIcon] ? ICON_ALIASES[rawIcon] : rawIcon;
  const kind = spec.kind || (mappedIcon && ICONS[mappedIcon] ? ICONS[mappedIcon].kind : "unit");
  const dimension = spec.dimension || "land";
  const planned = spec.status === "planned" || spec.status === "anticipated";
  const dashed = aff.dashed || planned;
  const palette = COLORS[aff.color];
  const mono = !!opts.monochrome || spec.colorMode === "mono";
  const showFrame = spec.frame === "none" ? false : true;
  const showOutline = spec.outline !== false;

  const geo = frameGeometry(aff.shape, kind, dimension);
  const anchors = frameAnchors(geo.shape, showFrame);
  const ctx = { P, A: anchors, shape: geo.shape, framed: showFrame, geo };

  const fillColor = spec.fill === false || mono ? "none" : (spec.fillColor || palette.fill);
  const unframedColor = { friendly: "#0090c0", hostile: "#e00000", neutral: "#00a000", unknown: "#c8a000" }[aff.color];
  const iconColor = mono ? "#000" : (kind === "equipment" && !showFrame ? (spec.standardIconColor ? palette.line : unframedColor) : "#000");
  const frameStroke = "#000";

  const parts = [];

  // 1. Заливка обрамлення (під знаками)
  if (showFrame && geo.closed && fillColor !== "none") {
    parts.push(P.path(geo.d, { fill: fillColor, stroke: "none" }));
  }

  // 2. Позначка (основний сектор)
  const iconId = mappedIcon || (kind === "equipment" ? "eq_tank" : "infantry");
  const iconDef = ICONS[iconId];
  const applyIconColor = (g) => {
    if (!g || iconColor === "#000") return g;
    return g.replace(/stroke="#000"/g, 'stroke="' + iconColor + '"').replace(/fill="#000"/g, 'fill="' + iconColor + '"');
  };

  if (spec.iconText && (!iconDef || iconId === "none")) {
    parts.push(applyIconColor(iconText(spec.iconText, P)));
  } else if (iconDef) {
    parts.push(applyIconColor(iconDef.draw(spec, ctx)));
  } else if (spec.iconText) {
    parts.push(applyIconColor(iconText(spec.iconText, P)));
  } else if (iconId) {
    warnings.push("unknown icon: " + iconId);
  }

  // 3. Модифікатори секторів 1 і 2 (підтримка modifier1 / modifier2 як аліасів)
  const sec1 = spec.sector1 || spec.modifier1;
  const sec2 = spec.sector2 || spec.modifier2;
  if (sec1) {
    const m = SECTOR1_MODIFIERS[sec1];
    if (m) parts.push(applyIconColor(m.draw(spec, ctx)));
    else if (sec1 === "airmobile") parts.push(applyIconColor(modAirmobile(spec, ctx)));
    else if (sec1 === "sof") parts.push(applyIconColor(iconText("SOF", P)));
    else if (sec1 === "uav") parts.push(applyIconColor(modTextTop("БПЛА", P)));
    else warnings.push("unknown sector1: " + sec1);
  }
  if (sec2) {
    const m = SECTOR2_MODIFIERS[sec2];
    if (m) parts.push(applyIconColor(m.draw(spec, ctx)));
    else warnings.push("unknown sector2: " + sec2);
  }

  // 4. Установа (AC): верхня суцільна планка
  const top = geo.box.y0;
  const bottom = geo.box.y1;
  if (spec.installation) {
    const iw = Math.min(0.28, (geo.box.x1 - geo.box.x0) * 0.25);
    parts.push('<rect x="' + f(-iw) + '" y="' + f(top - 0.10) + '" width="' + f(iw * 2) + '" height="0.10" fill="#000"/>');
  }

  // 5. Контур обрамлення (поверх повнорозмірних іконок, щоб стики були ідеально чистими)
  if (showFrame && showOutline) {
    const frameJoin = geo.shape === "rectangle" || geo.shape === "square" || geo.shape === "diamond" ? "miter" : "round";
    if (dashed && aff.dashed) {
      parts.push(P.path(geo.d, { stroke: "#fff", w: 1.55, dash: "0.11 0.11", join: frameJoin, cap: "butt" }));
      parts.push(P.path(geo.d, { stroke: "#000", w: 1.15, dash: "0.11 0.11", join: frameJoin, cap: "butt" }));
    } else if (dashed) {
      parts.push(P.path(geo.d, { stroke: frameStroke, w: 1.15, dash: "0.14 0.09", join: frameJoin, cap: "butt" }));
    } else {
      parts.push(P.path(geo.d, { stroke: frameStroke, w: 1.15, join: frameJoin, cap: "round" }));
    }
  }

  // 6. Ешелон (B) та зведений підрозділ / тактична група (D) — над обрамленням
  const echId = resolveEchelon(spec.echelon);
  if (spec.echelon && !echId) warnings.push("unknown echelon: " + spec.echelon);

  let topUsed = top - (spec.installation ? 0.10 : 0);
  const echY = topUsed - 0.20;
  let echHalfW = 0;

  if (echId) {
    parts.push(echelonGlyph(echId, 0, echY, "#000", P));
    echHalfW = echelonHalfWidth(echId);
    topUsed = echY - 0.14;
  }

  if (spec.taskForce) {
    // Канонічна скоба Task Force APP-6 охоплює ешелон зверху
    const tfHalfW = Math.max(0.42, echHalfW + 0.14);
    const tfTop = echId ? echY - 0.19 : topUsed - 0.34;
    parts.push(P.path("M" + f(-tfHalfW) + " " + f(top) + "V" + f(tfTop) + "H" + f(tfHalfW) + "V" + f(top), { stroke: "#000", w: 1.1, join: "miter", cap: "round" }));
    topUsed = Math.min(topUsed, tfTop - 0.04);
    echHalfW = Math.max(echHalfW, tfHalfW);
  }

  // 7. Індикатор хибності / макет (AB): пунктирний «дах» над обрамленням та ешелоном
  if (spec.feintDummy) {
    const w = (geo.box.x1 - geo.box.x0) / 2;
    const apexY = Math.min(top - 0.44, topUsed - 0.26);
    parts.push(P.path("M" + f(-w) + " " + f(top) + "L0 " + f(apexY) + "L" + f(w) + " " + f(top), { stroke: "#000", w: 1.05, dash: "0.12 0.08", join: "miter" }));
    topUsed = apexY - 0.04;
  }

  // 8. Посилення / послаблення (F) — праворуч над обрамленням
  if (spec.reinforced && spec.reinforced !== "none") {
    const x = geo.box.x1 + 0.16;
    const y = top - 0.04;
    const sym = spec.reinforced === "reinforced" ? "+" : spec.reinforced === "reduced" ? "−" : "±";
    parts.push(P.text(x, y, sym, { size: 0.32, bold: true, anchor: "start", baseline: "central" }));
  }

  // 9. Позначка штабу (S): вертикальна лінія вниз від лівого краю (підтримка spec.hq як аліасу)
  let staffBottom = bottom;
  const hasHqStaff = spec.hqStaff !== undefined ? !!spec.hqStaff : (!!spec.hq || kind === "command_post");
  if (hasHqStaff) {
    const x = geo.box.x0;
    const startY = geo.shape === "diamond" || geo.shape === "circle" || geo.shape === "quatrefoil" ? 0 : bottom;
    parts.push(P.line(x, startY, x, bottom + 0.90, { stroke: "#000", w: 1.15 }));
    staffBottom = bottom + 0.90;
  }

  // 10. Мобільність (R)
  let below = bottom;
  if (spec.mobility) {
    parts.push(mobilityGlyph(spec.mobility, bottom + 0.09, "#000", P));
    below = bottom + 0.25;
    if (!MOBILITY[spec.mobility]) warnings.push("unknown mobility: " + spec.mobility);
  }

  // 11. Боєздатність (AL)
  if (spec.combatEffectiveness && COMBAT_EFFECTIVENESS[spec.combatEffectiveness]) {
    const c = COMBAT_EFFECTIVENESS[spec.combatEffectiveness].color;
    const y = below + 0.10;
    parts.push('<rect x="' + f(geo.box.x0) + '" y="' + f(y) + '" width="' + f(geo.box.x1 - geo.box.x0) + '" height="0.12" fill="' + c + '" stroke="#000" stroke-width="' + f(sw * 0.7) + '"/>');
    below = y + 0.12;
  }

  // 12. Напрямок руху (Q)
  let dirExtX0 = 0, dirExtX1 = 0, dirExtY0 = 0, dirExtY1 = 0;
  if (spec.direction !== undefined && spec.direction !== null && spec.direction !== false) {
    const ang = typeof spec.direction === "number" ? spec.direction : 0;
    const rad = (ang - 90) * Math.PI / 180;
    const sx = 0, sy = below + 0.03;
    const len = 0.85;
    const ex = sx + Math.cos(rad) * len, ey = sy + Math.sin(rad) * len;
    parts.push(P.line(sx, sy, ex, ey, { stroke: "#000", w: 1.05 }));
    const ah = 0.11;
    const a1 = rad + Math.PI * 0.82, a2 = rad - Math.PI * 0.82;
    parts.push(P.path("M" + f(ex + Math.cos(a1) * ah) + " " + f(ey + Math.sin(a1) * ah) + "L" + f(ex) + " " + f(ey) + "L" + f(ex + Math.cos(a2) * ah) + " " + f(ey + Math.sin(a2) * ah), { stroke: "#000", w: 1.05 }));
    if (spec.directionLabel) parts.push(P.text(ex + 0.08, ey, String(spec.directionLabel), { size: 0.22, anchor: "start", baseline: "central" }));
    dirExtX0 = Math.min(0, ex - 0.15);
    dirExtX1 = Math.max(0, ex + (spec.directionLabel ? 0.65 : 0.15));
    dirExtY0 = Math.min(0, ey - 0.15);
    dirExtY1 = Math.max(0, ey + 0.15);
  }

  // 13. Текстові поля ампліфікаторів
  const fields = spec.fields || {};
  const fs = 0.24;
  const leftX = geo.box.x0 - 0.12;
  const rightX = geo.box.x1 + 0.12;
  const join = (keys) => keys.map((k) => fields[k]).filter((v) => v !== undefined && v !== null && v !== "").join("  ");

  if (fields.C) {
    const cy = topUsed - 0.14;
    parts.push(P.text(0, cy, fields.C, { size: fs, baseline: "central" }));
    topUsed = cy - 0.14;
  }
  if (fields.AO) {
    const aoy = topUsed - 0.16;
    parts.push(P.text(0, aoy, fields.AO, { size: fs, baseline: "central" }));
    topUsed = aoy - 0.14;
  }
  if (fields.W || fields.AR) parts.push(P.text(leftX, top - 0.02, join(["AR", "W"]), { size: fs, anchor: "end", baseline: "central" }));
  if (fields.X || fields.Y) parts.push(P.text(leftX, top + 0.28, join(["X", "Y"]), { size: fs, anchor: "end", baseline: "central" }));
  const leftMid = join(["V", "AD", "AE"]);
  if (leftMid) parts.push(P.text(leftX, 0.02, leftMid, { size: fs, anchor: "end", baseline: "central" }));
  if (fields.T) parts.push(P.text(leftX, bottom - 0.10, fields.T, { size: fs, anchor: "end", baseline: "central" }));
  if (fields.Z) parts.push(P.text(leftX, bottom + 0.18, fields.Z, { size: fs, anchor: "end", baseline: "central" }));
  if (fields.G) parts.push(P.text(rightX, top + 0.28, fields.G, { size: fs, anchor: "start", baseline: "central" }));
  const rightMid = join(["H", "AF"]);
  if (rightMid) parts.push(P.text(rightX, 0.02, rightMid, { size: fs, anchor: "start", baseline: "central" }));
  if (fields.M) parts.push(P.text(rightX, bottom - 0.10, fields.M, { size: fs, anchor: "start", baseline: "central" }));
  const rightLow = join(["J", "K", "P"]);
  if (rightLow) parts.push(P.text(rightX, bottom + 0.18, rightLow, { size: fs, anchor: "start", baseline: "central" }));
  if (fields.AC) parts.push(P.text(0, top + 0.09, fields.AC, { size: 0.18, baseline: "central" }));
  if (fields.AA) parts.push(P.text(0, 0, fields.AA, { size: 0.26, bold: true, baseline: "central" }));

  // 14. Збалансовані межі полотна (оптичне центрування)
  const hasLeft = !!(fields.W || fields.AR || fields.X || fields.Y || leftMid || fields.T || fields.Z);
  const hasRight = !!(fields.G || rightMid || fields.M || rightLow || (spec.reinforced && spec.reinforced !== "none"));
  const pad = 0.20;
  let x0 = Math.min(geo.box.x0 - (hasLeft ? 1.30 : pad), -echHalfW - pad, dirExtX0 - pad);
  let x1 = Math.max(geo.box.x1 + (hasRight ? 1.30 : pad), echHalfW + pad, dirExtX1 + pad);
  let y0 = Math.min(topUsed - pad, dirExtY0 - pad);
  let y1 = Math.max(bottom, staffBottom, below, dirExtY1) + pad + (fields.Z || rightLow ? 0.14 : 0);

  const vbW = (x1 - x0) * L;
  const vbH = (y1 - y0) * L;
  const size = opts.size;
  let widthAttr = f(vbW), heightAttr = f(vbH);
  if (size) {
    const scale = size / Math.max(vbW, vbH);
    widthAttr = f(vbW * scale);
    heightAttr = f(vbH * scale);
  }
  const bg = opts.background
    ? '<rect x="' + f(x0 * L) + '" y="' + f(y0 * L) + '" width="' + f(vbW) + '" height="' + f(vbH) + '" fill="' + esc(opts.background) + '"/>'
    : "";
  const title = opts.title || spec.title;
  const meta = (title ? "<title>" + esc(title) + "</title>" : "") +
    (warnings.length ? "<desc>" + esc("warnings: " + warnings.join("; ")) + "</desc>" : "");
  return '<svg xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet" width="' + widthAttr + '" height="' + heightAttr + '" viewBox="' +
    f(x0 * L) + " " + f(y0 * L) + " " + f(vbW) + " " + f(vbH) + '">' + meta + bg +
    '<g transform="scale(' + f(L) + ')">' + parts.join("") + "</g></svg>";
}

/* ------------------------------------------------------------------ */
/* Відповідність ключам гри FragO                                      */
/* ------------------------------------------------------------------ */

export const GAME_SYMBOL_MAP = {
  hq:           { kind: "unit", icon: "infantry", hqStaff: false, note: "штаб: у грі — хрест піхоти в рамці" },
  infantry:     { kind: "unit", icon: "infantry" },
  airborne:     { kind: "unit", icon: "infantry", sector2: "airborne" },
  airassault:   { kind: "unit", icon: "infantry", sector1: "air_assault" },
  armor:        { kind: "unit", icon: "armor" },
  armour:       { kind: "unit", icon: "armor" },
  bmd:          { kind: "unit", icon: "mechanized", sector2: "airborne" },
  mech:         { kind: "unit", icon: "mechanized" },
  atgm:         { kind: "unit", icon: "antitank" },
  antitank:     { kind: "unit", icon: "antitank" },
  manpads:      { kind: "unit", icon: "air_defence" },
  airdefence:   { kind: "unit", icon: "air_defence" },
  mortar:       { kind: "unit", icon: "mortar" },
  recon:        { kind: "unit", icon: "recon" },
  artillery:    { kind: "unit", icon: "artillery" },
  command_post: { kind: "command_post", icon: "none", hqStaff: true },
  helicopter:   { kind: "unit", icon: "helicopter" },
};

export const SOLDIER_ICON_MAP = {
  rifle:   { kind: "equipment", icon: "eq_rifle", frame: "none" },
  mg:      { kind: "equipment", icon: "eq_mg", sizeClass: "medium", frame: "none" },
  rpg:     { kind: "equipment", icon: "eq_at_rocket", sizeClass: "light", frame: "none" },
  sniper:  { kind: "equipment", icon: "eq_rifle", frame: "none", fields: { AF: "СНП" } },
  atgm:    { kind: "equipment", icon: "eq_at_rocket", sizeClass: "medium", frame: "none" },
  manpads: { kind: "equipment", icon: "eq_manpads", frame: "none" },
  gl:      { kind: "equipment", icon: "eq_grenade_launcher", glKind: "light", frame: "none" },
  medic:   { kind: "equipment", icon: "medical", frame: "none" },
  cmd:     { kind: "equipment", icon: "headquarters", frame: "none" },
};

function sideToAffiliation(side) {
  if (!side) return "friendly";
  const s = String(side).toLowerCase();
  if (["rf", "hostile", "enemy", "red"].includes(s)) return "hostile";
  if (["neutral"].includes(s)) return "neutral";
  if (["unknown"].includes(s)) return "unknown";
  return "friendly";
}

/** spec для ключа знака гри (hq, infantry, airborne, armor, bmd, atgm, manpads, mortar, recon, artillery, ...) */
export function specFromGameKey(key, o = {}) {
  const base = GAME_SYMBOL_MAP[key] || GAME_SYMBOL_MAP.infantry;
  const spec = Object.assign({}, base, {
    affiliation: sideToAffiliation(o.affiliation || o.side),
  });
  if (o.echelon) spec.echelon = o.echelon;
  if (o.status) spec.status = o.status;
  if (o.fields) spec.fields = Object.assign({}, spec.fields, o.fields);
  delete spec.note;
  return spec;
}

/** spec для значка окремого бійця (rifle, mg, rpg, sniper, atgm, manpads, gl, medic, cmd) */
export function specFromSoldierIcon(key, o = {}) {
  const base = SOLDIER_ICON_MAP[key] || SOLDIER_ICON_MAP.rifle;
  const spec = Object.assign({}, base, {
    affiliation: sideToAffiliation(o.affiliation || o.side),
  });
  if (o.framed) delete spec.frame;
  if (o.fields) spec.fields = Object.assign({}, spec.fields, o.fields);
  return spec;
}

export function renderGameSymbol(key, o = {}, opts = {}) {
  return renderOrder140Svg(specFromGameKey(key, o), opts);
}
export function renderSoldierIcon(key, o = {}, opts = {}) {
  return renderOrder140Svg(specFromSoldierIcon(key, o), opts);
}

export default renderOrder140Svg;
