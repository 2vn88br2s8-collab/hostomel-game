/*
 * order140_svg.js — генератор SVG тактичних знаків за ВКДП 5(3)-00(01).02
 * (наказ Головнокомандувача ЗСУ № 140 від 11.09.2020).
 *
 * Чистий ES-модуль: без залежностей, без DOM. Працює в браузері та в Node.
 *   import { renderOrder140Svg } from "./order140_svg.js";
 *   const svg = renderOrder140Svg(spec, { size: 160 });
 *
 * Система координат: центр обрамлення = (0, 0), одиниця — L (за замовчуванням 40 px).
 * Пропорції обрамлень — табл. 7, сектори восьмикутника 0,3L / 0,4L / 0,3L — рис. 9.
 */

export const ORDER140_SVG_VERSION = "0.2.0";

/* ------------------------------------------------------------------ */
/* Довідкові таблиці (дублюють data/symbols/order140_catalog.json)      */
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
  friendly: { line: "#00ffff", fill: "#80e0ff", hand: "синій" },
  hostile:  { line: "#ff0000", fill: "#ff8080", hand: "червоний" },
  neutral:  { line: "#00ff00", fill: "#aaffaa", hand: "зелений" },
  unknown:  { line: "#ffff00", fill: "#ffff80", hand: "жовтий" },
};

export const ECHELONS = {
  team:       { uk: "Розрахунок/екіпаж", glyph: "team" },
  squad:      { uk: "Відділення", glyph: "dots", n: 1 },
  section:    { uk: "Секція", glyph: "dots", n: 2 },
  platoon:    { uk: "Взвод", glyph: "dots", n: 3 },
  company:    { uk: "Рота/батарея", glyph: "bars", n: 1 },
  battalion:  { uk: "Батальйон/дивізіон", glyph: "bars", n: 2 },
  regiment:   { uk: "Полк", glyph: "bars", n: 3 },
  brigade:    { uk: "Бригада", glyph: "x", n: 1 },
  division:   { uk: "Дивізія", glyph: "x", n: 2 },
  corps:      { uk: "Корпус, ОТУ, МК, КМП", glyph: "x", n: 3 },
  army:       { uk: "ОК, ОУВ, ПвК, Армія", glyph: "x", n: 4 },
  army_group: { uk: "Види та роди ЗС України, група армій", glyph: "x", n: 5 },
  armed_forces:{ uk: "Збройні Сили України", glyph: "x", n: 6 },
  command:    { uk: "Командування", glyph: "plus", n: 2 },
};

export const COMBAT_EFFECTIVENESS = {
  full:     { uk: "Повністю боєздатний", color: "#00b000" },
  minor:    { uk: "Боєздатний з незначними вадами", color: "#ffe000" },
  ineffective: { uk: "У бою неефективний", color: "#ff0000" },
  restore:  { uk: "Потребує відновлення", color: "#000000" },
};

/* ------------------------------------------------------------------ */
/* Утиліти                                                             */
/* ------------------------------------------------------------------ */

const SW = 0.028; // товщина лінії в частках L
const f = (v) => {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? "0" : String(r);
};
const esc = (s) => String(s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function path(d, o = {}) {
  const stroke = o.stroke === undefined ? "#000" : o.stroke;
  const fill = o.fill === undefined ? "none" : o.fill;
  let s = '<path d="' + d + '" fill="' + fill + '"';
  if (stroke !== "none") s += ' stroke="' + stroke + '" stroke-width="' + f((o.w || 1.32) * SW) + '" stroke-linecap="round" stroke-linejoin="round"';
  if (o.dash) s += ' stroke-dasharray="' + o.dash + '"';
  if (o.opacity !== undefined) s += ' opacity="' + o.opacity + '"';
  return s + "/>";
}
const line = (x1, y1, x2, y2, o = {}) => path("M" + f(x1) + " " + f(y1) + "L" + f(x2) + " " + f(y2), o);
function circle(cx, cy, r, o = {}) {
  const stroke = o.stroke === undefined ? "#000" : o.stroke;
  const fill = o.fill === undefined ? "none" : o.fill;
  let s = '<circle cx="' + f(cx) + '" cy="' + f(cy) + '" r="' + f(r) + '" fill="' + fill + '"';
  if (stroke !== "none") s += ' stroke="' + stroke + '" stroke-width="' + f((o.w || 1.32) * SW) + '"';
  if (o.dash) s += ' stroke-dasharray="' + o.dash + '"';
  return s + "/>";
}
function ellipse(cx, cy, rx, ry, o = {}) {
  const stroke = o.stroke === undefined ? "#000" : o.stroke;
  const fill = o.fill === undefined ? "none" : o.fill;
  let s = '<ellipse cx="' + f(cx) + '" cy="' + f(cy) + '" rx="' + f(rx) + '" ry="' + f(ry) + '" fill="' + fill + '"';
  if (stroke !== "none") s += ' stroke="' + stroke + '" stroke-width="' + f((o.w || 1.32) * SW) + '"';
  return s + "/>";
}
function text(x, y, str, o = {}) {
  const anchor = o.anchor || "middle";
  const size = o.size || 11;
  return '<text x="' + f(x) + '" y="' + f(y) + '" font-family="' + (o.font || "Arial, Helvetica, sans-serif") +
    '" font-size="' + f(size) + '" text-anchor="' + anchor + '" fill="' + (o.fill || "#000") + '"' +
    (o.bold ? ' font-weight="bold"' : "") + (o.baseline ? ' dominant-baseline="' + o.baseline + '"' : "") +
    ">" + esc(str) + "</text>";
}
const poly = (pts, close = true) => pts.map((p, i) => (i ? "L" : "M") + f(p[0]) + " " + f(p[1])).join("") + (close ? "Z" : "");

/* ------------------------------------------------------------------ */
/* Обрамлення                                                          */
/* ------------------------------------------------------------------ */

// Повертає { d, closed, box:{x0,y0,x1,y1}, top, bottom }
function frameGeometry(shapeClass, kind, dimension) {
  // kind: unit | equipment | installation | activity
  let base;
  if (shapeClass === "friendly") {
    if (kind === "equipment") base = "circle";
    else if (kind === "activity") base = "activityFriendly";
    else base = "rect"; // unit, installation
  } else if (shapeClass === "hostile") base = "diamond";
  else if (shapeClass === "neutral") base = "square";
  else base = "quatrefoil";

  const air = dimension === "air" || dimension === "space";
  const sub = dimension === "subsurface";

  if (base === "rect") {
    const x = 0.75, y = 0.5;
    let d;
    if (air) d = "M" + f(-x) + " " + f(y) + "L" + f(-x) + " " + f(-y) + "L" + f(x) + " " + f(-y) + "L" + f(x) + " " + f(y);
    else if (sub) d = "M" + f(-x) + " " + f(-y) + "L" + f(-x) + " " + f(y) + "L" + f(x) + " " + f(y) + "L" + f(x) + " " + f(-y);
    else d = "M" + f(-x) + " " + f(-y) + "H" + f(x) + "V" + f(y) + "H" + f(-x) + "Z";
    return { d, closed: !air && !sub, box: { x0: -x, y0: -y, x1: x, y1: y }, shape: "rectangle" };
  }
  if (base === "square") {
    const x = 0.55, y = 0.55;
    let d;
    if (air) d = "M" + f(-x) + " " + f(y) + "L" + f(-x) + " " + f(-y) + "L" + f(x) + " " + f(-y) + "L" + f(x) + " " + f(y);
    else if (sub) d = "M" + f(-x) + " " + f(-y) + "L" + f(-x) + " " + f(y) + "L" + f(x) + " " + f(y) + "L" + f(x) + " " + f(-y);
    else d = "M" + f(-x) + " " + f(-y) + "H" + f(x) + "V" + f(y) + "H" + f(-x) + "Z";
    return { d, closed: !air && !sub, box: { x0: -x, y0: -y, x1: x, y1: y }, shape: "square" };
  }
  if (base === "circle") {
    const r = 0.6;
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
    // прямокутник зі скругленими кутами (діяльність) — спрощено
    const x = 0.75, y = 0.5, rr = 0.18;
    const d = "M" + f(-x + rr) + " " + f(-y) + "H" + f(x - rr) + "A" + f(rr) + " " + f(rr) + " 0 0 1 " + f(x) + " " + f(-y + rr) +
      "V" + f(y - rr) + "A" + f(rr) + " " + f(rr) + " 0 0 1 " + f(x - rr) + " " + f(y) + "H" + f(-x + rr) +
      "A" + f(rr) + " " + f(rr) + " 0 0 1 " + f(-x) + " " + f(y - rr) + "V" + f(-y + rr) + "A" + f(rr) + " " + f(rr) + " 0 0 1 " + f(-x + rr) + " " + f(-y) + "Z";
    return { d, closed: true, box: { x0: -x, y0: -y, x1: x, y1: y }, shape: "rounded-rectangle" };
  }
  // quatrefoil (чотирилисник)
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
  const ext = a + b;
  return { d, closed: !air && !sub, box: { x0: -ext, y0: -b - a * 0.55, x1: ext, y1: b + a * 0.55 }, shape: "quatrefoil" };
}

/* ------------------------------------------------------------------ */
/* Позначки (основний сектор)                                          */
/* ------------------------------------------------------------------ */
// Координати в частках L, центр (0,0). Малюються чорним.

const K = { stroke: "#000" };

function iconInfantry() {
  return line(-0.42, -0.2, 0.42, 0.2, K) + line(-0.42, 0.2, 0.42, -0.2, K);
}
function iconArmor() {
  return ellipse(0, 0, 0.4, 0.17, K);
}
function iconMech() {
  return ellipse(0, 0, 0.4, 0.17, K) + line(-0.42, -0.2, 0.42, 0.2, K) + line(-0.42, 0.2, 0.42, -0.2, K);
}
function iconRecon() {
  return line(-0.45, 0.22, 0.45, -0.22, K);
}
function iconAntitank() {
  return path(poly([[-0.2, 0.2], [0.2, 0.2], [0, -0.2]]), K);
}
function iconMortar() {
  return line(0, 0.2, 0, -0.2, K) + path("M" + f(-0.09) + " " + f(-0.1) + "L0 " + f(-0.22) + "L" + f(0.09) + " " + f(-0.1), K) +
    circle(0, 0.2, 0.045, { fill: "#000", stroke: "none" });
}
function iconArtillery() {
  return circle(0, 0, 0.11, { fill: "#000", stroke: "none" });
}
function iconArtillerySp() {
  // самохідна артилерія: кружок усередині овалу (6.2.2)
  return ellipse(0, 0, 0.34, 0.16, K) + circle(0, 0, 0.11, { fill: "#000", stroke: "none" });
}
function iconAirDefence() {
  return path("M" + f(-0.36) + " " + f(0.16) + "A" + f(0.36) + " " + f(0.36) + " 0 0 1 " + f(0.36) + " " + f(0.16), K);
}
function iconEngineer() {
  // «місток»: верхня перекладина, дві стійки вниз і середня стійка (6.5, інженерно-саперний взвод)
  return path("M" + f(-0.34) + " " + f(-0.1) + "H" + f(0.34) + "M" + f(-0.34) + " " + f(-0.1) + "V" + f(0.2) + "M" + f(0.34) + " " + f(-0.1) + "V" + f(0.2) + "M0 " + f(-0.1) + "V" + f(0.22), K);
}
function iconSignal() {
  // діагональ від лівого верхнього до правого нижнього кута зі зламом-блискавкою (6.2.7)
  return path("M" + f(-0.68) + " " + f(-0.42) + "L" + f(-0.1) + " " + f(-0.02) + "L" + f(-0.02) + " " + f(-0.12) + "L" + f(0.1) + " " + f(0.04) + "L" + f(0.68) + " " + f(0.42), K);
}
function iconMedical() {
  return path("M" + f(-0.07) + " " + f(-0.26) + "H" + f(0.07) + "V" + f(-0.07) + "H" + f(0.26) + "V" + f(0.07) + "H" + f(0.07) + "V" + f(0.26) +
    "H" + f(-0.07) + "V" + f(0.07) + "H" + f(-0.26) + "V" + f(-0.07) + "H" + f(-0.07) + "Z", { fill: "#000", stroke: "none" });
}
function iconSupply() {
  // горизонтальна лінія вздовж нижньої частини обрамлення (6.8.3, батальйон матеріального забезпечення)
  return line(-0.75, 0.28, 0.75, 0.28, K);
}
function iconMaintenance() {
  // горизонтальна риска з дугоподібними закінченнями (6.8.1, ремонтно-відновлювальна частина)
  return path("M" + f(-0.26) + " 0H" + f(0.26), K) +
    path("M" + f(-0.26) + " " + f(-0.12) + "C" + f(-0.4) + " " + f(-0.12) + " " + f(-0.4) + " " + f(0.12) + " " + f(-0.26) + " " + f(0.12), K) +
    path("M" + f(0.26) + " " + f(-0.12) + "C" + f(0.4) + " " + f(-0.12) + " " + f(0.4) + " " + f(0.12) + " " + f(0.26) + " " + f(0.12), K);
}
function iconHqUnit() {
  return iconInfantry();
}
function iconSniper() {
  return line(-0.3, 0, 0.3, 0, K) + line(-0.3, -0.1, -0.3, 0.1, K) + line(0.3, -0.1, 0.3, 0.1, K);
}
function iconUav() {
  // товста «галочка» вершиною вниз (батарея БПЛА, 6.2.2)
  return path("M" + f(-0.34) + " " + f(-0.1) + "L0 " + f(0.12) + "L" + f(0.34) + " " + f(-0.1), { stroke: "#000", w: 3.2 });
}
function iconHelicopter() {
  // «метелик»: дві дуги
  return path("M" + f(-0.05) + " " + f(-0.16) + "C" + f(-0.4) + " " + f(-0.2) + " " + f(-0.4) + " " + f(0.2) + " " + f(-0.05) + " " + f(0.16) + "Z", K) +
    path("M" + f(0.05) + " " + f(-0.16) + "C" + f(0.4) + " " + f(-0.2) + " " + f(0.4) + " " + f(0.2) + " " + f(0.05) + " " + f(0.16) + "Z", K);
}
function iconFixedWing() {
  return path("M0 " + f(-0.24) + "V" + f(0.2) + "M" + f(-0.34) + " " + f(0.02) + "H" + f(0.34) + "M" + f(-0.12) + " " + f(0.2) + "H" + f(0.12), K);
}
function iconMissile() {
  // «підкова»: дуга вгорі, дві вертикалі вниз і середня вертикаль (ракетна бригада, 6.2.2)
  return path("M" + f(-0.13) + " " + f(0.2) + "V" + f(-0.04) + "A" + f(0.13) + " " + f(0.13) + " 0 0 1 " + f(0.13) + " " + f(-0.04) + "V" + f(0.2), K) +
    line(0, -0.17, 0, 0.2, K);
}
function iconRadar() {
  // дуга вздовж низу обрамлення і знак радіолокації у верхній частині (окрема радіолокаційна рота, 6.3.3)
  return path("M" + f(-0.72) + " " + f(0.46) + "Q0 " + f(0.02) + " " + f(0.72) + " " + f(0.46), K) +
    path("M" + f(-0.1) + " " + f(-0.34) + "L" + f(-0.02) + " " + f(-0.2) + "L" + f(0.06) + " " + f(-0.34) + "L" + f(0.14) + " " + f(-0.2), K) +
    path("M" + f(-0.12) + " " + f(-0.16) + "Q" + f(-0.02) + " " + f(-0.02) + " " + f(0.12) + " " + f(-0.14), K);
}
function iconEw() {
  // вертикальна лінія від верхньої кромки до перевернутого трикутника (вузол РЕБ, 6.7)
  return line(0, -0.48, 0, 0.02, K) +
    path(poly([[-0.2, 0.02], [0.2, 0.02], [0, 0.26]]), K);
}
function iconNbc() {
  // дві крапки, від яких лінії перехрещуються і сходять дугами вниз (ХБРЯ)
  return circle(-0.22, -0.06, 0.05, { fill: "#000", stroke: "none" }) +
    circle(0.22, -0.06, 0.05, { fill: "#000", stroke: "none" }) +
    path("M" + f(-0.16) + " " + f(-0.04) + "L" + f(0.1) + " " + f(0.02) + "Q" + f(0.2) + " " + f(0.08) + " " + f(0.18) + " " + f(0.24), K) +
    path("M" + f(0.16) + " " + f(-0.04) + "L" + f(-0.1) + " " + f(0.02) + "Q" + f(-0.2) + " " + f(0.08) + " " + f(-0.18) + " " + f(0.24), K);
}
function iconText(str) {
  return text(0, 0, str, { size: 0.26, bold: true, baseline: "central" });
}

// Позначки зразків ОВТ (розділ 5.6 / 6.2.8), малюються в колі або без обрамлення
function eqTank(cls) {
  let s = ellipse(0, -0.02, 0.34, 0.16, K);
  const n = cls === "light" ? 1 : cls === "medium" ? 2 : cls === "heavy" ? 3 : 0;
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 0.1;
    s += line(x, -0.15, x, 0.11, K);
  }
  return s;
}
function eqRifle() { return line(0, -0.24, 0, 0.24, K) + line(-0.08, 0.24, 0.08, 0.24, K); }
function eqMg(cls) {
  let s = line(0, -0.24, 0, 0.2, K) + line(-0.1, 0.2, 0.1, 0.2, K);
  const n = cls === "light" ? 1 : cls === "heavy" ? 3 : 2;
  for (let i = 0; i < n; i++) {
    const y = -0.16 + i * 0.08;
    s += line(-0.07, y, 0.07, y, K);
  }
  return s;
}
function eqGrenadeLauncher(kind) {
  let s = line(0, -0.22, 0, 0.22, K);
  if (kind === "light") s += path("M" + f(-0.08) + " " + f(-0.12) + "L0 " + f(-0.22) + "L" + f(0.08) + " " + f(-0.12), K);
  else if (kind === "multi") s += path("M" + f(-0.08) + " " + f(-0.1) + "L0 " + f(-0.22) + "L" + f(0.08) + " " + f(-0.1), K) + path("M" + f(-0.08) + " " + f(0.0) + "L0 " + f(-0.12) + "L" + f(0.08) + " " + f(0.0), K);
  else if (kind === "heavy") s += path("M" + f(-0.08) + " " + f(-0.08) + "L0 " + f(-0.22) + "L" + f(0.08) + " " + f(-0.08), K) + path("M" + f(-0.08) + " " + f(0.02) + "L0 " + f(-0.12) + "L" + f(0.08) + " " + f(0.02), K) + path("M" + f(-0.08) + " " + f(0.12) + "L0 " + f(-0.02) + "L" + f(0.08) + " " + f(0.12), K);
  else s += path("M" + f(-0.08) + " " + f(-0.1) + "L0 " + f(-0.22) + "L" + f(0.08) + " " + f(-0.1), K);
  s += line(-0.08, 0.22, 0.08, 0.22, K);
  return s;
}
function eqAtRocket(cls) {
  let s = line(0, -0.22, 0, 0.22, K) + path("M" + f(-0.08) + " " + f(-0.1) + "L0 " + f(-0.22) + "L" + f(0.08) + " " + f(-0.1), K);
  const n = cls === "light" ? 1 : cls === "heavy" ? 3 : 2;
  for (let i = 0; i < n; i++) {
    const y = 0.02 + i * 0.07;
    s += line(-0.08, y, 0.08, y, K);
  }
  return s;
}
function eqAtGun() {
  return line(-0.26, 0.1, 0.26, -0.1, K) + circle(-0.12, 0.16, 0.05, K) + circle(0.12, 0.16, 0.05, K);
}
function eqHowitzer(sp, cls) {
  let s = line(-0.22, 0, 0.22, 0, K) + line(-0.22, -0.1, -0.22, 0.1, K) + line(0.22, -0.1, 0.22, 0.1, K);
  const n = cls === "light" ? 1 : cls === "heavy" ? 3 : 2;
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 0.08;
    s += line(x, -0.1, x, 0.1, K);
  }
  if (sp) s += line(-0.3, 0.2, 0.3, 0.2, K);
  else { s += circle(-0.12, 0.16, 0.045, K); s += circle(0.12, 0.16, 0.045, K); }
  return s;
}
function eqMortar(cls) {
  let s = line(0, -0.22, 0, 0.18, K) + path("M" + f(-0.08) + " " + f(-0.1) + "L0 " + f(-0.22) + "L" + f(0.08) + " " + f(-0.1), K);
  s += circle(0, 0.2, 0.045, { fill: "#000", stroke: "none" });
  const n = cls === "light" ? 1 : cls === "heavy" ? 3 : cls === "medium" ? 2 : 0;
  for (let i = 0; i < n; i++) {
    const y = -0.02 + i * 0.07;
    s += line(-0.07, y, 0.07, y, K);
  }
  return s;
}
function eqRocketLauncher() {
  return path(poly([[0, -0.24], [0.1, -0.08], [0.1, 0.18], [-0.1, 0.18], [-0.1, -0.08]]), K) + line(-0.16, 0.18, 0.16, 0.18, K);
}
function eqManpads() {
  return line(0, -0.22, 0, 0.16, K) + path("M" + f(-0.08) + " " + f(-0.1) + "L0 " + f(-0.22) + "L" + f(0.08) + " " + f(-0.1), K) +
    circle(0, 0.2, 0.045, { fill: "#000", stroke: "none" });
}
function eqApc(tracked) {
  let s = path("M" + f(-0.32) + " " + f(0.1) + "L" + f(-0.24) + " " + f(-0.12) + "L" + f(0.24) + " " + f(-0.12) + "L" + f(0.32) + " " + f(0.1) + "Z", K);
  if (tracked) s += line(-0.3, 0.2, 0.3, 0.2, K);
  else { s += circle(-0.16, 0.18, 0.045, K); s += circle(0.16, 0.18, 0.045, K); }
  return s;
}
function eqVehicle() {
  return path(poly([[-0.3, 0.1], [-0.3, -0.1], [0.12, -0.1], [0.3, 0.02], [0.3, 0.1]]), K) +
    circle(-0.16, 0.17, 0.045, K) + circle(0.16, 0.17, 0.045, K);
}

export const ICONS = {
  // підрозділи
  infantry: { uk: "Піхота / мотопіхота", kind: "unit", draw: iconInfantry },
  mechanized: { uk: "Механізований (бронетехніка + піхота)", kind: "unit", draw: iconMech },
  armor: { uk: "Бронетанковий / танковий", kind: "unit", draw: iconArmor },
  recon: { uk: "Розвідувальний", kind: "unit", draw: iconRecon },
  antitank: { uk: "Протитанковий", kind: "unit", draw: iconAntitank },
  mortar: { uk: "Мінометний", kind: "unit", draw: iconMortar },
  artillery: { uk: "Артилерійський", kind: "unit", draw: iconArtillery },
  artillery_self_propelled: { uk: "Самохідна артилерія", kind: "unit", draw: iconArtillerySp },
  air_defence: { uk: "Протиповітряна оборона", kind: "unit", draw: iconAirDefence },
  engineer: { uk: "Інженерний", kind: "unit", draw: iconEngineer },
  signal: { uk: "Зв'язок", kind: "unit", draw: iconSignal },
  medical: { uk: "Медичний", kind: "unit", draw: iconMedical },
  supply: { uk: "Матеріальне забезпечення", kind: "unit", draw: iconSupply },
  maintenance: { uk: "Ремонтно-відновлювальний", kind: "unit", draw: iconMaintenance },
  sniper: { uk: "Снайперський", kind: "unit", draw: iconSniper },
  uav: { uk: "Безпілотні літальні апарати", kind: "unit", draw: iconUav },
  helicopter: { uk: "Вертолітний підрозділ", kind: "unit", draw: iconHelicopter },
  aviation: { uk: "Авіаційний підрозділ", kind: "unit", draw: iconFixedWing },
  missile: { uk: "Ракетний", kind: "unit", draw: iconMissile },
  radar: { uk: "Радіолокаційний", kind: "unit", draw: iconRadar },
  ew: { uk: "Радіоелектронна боротьба", kind: "unit", draw: iconEw },
  nbc: { uk: "РХБ захист", kind: "unit", draw: iconNbc },
  sof: { uk: "Сили спеціальних операцій", kind: "unit", draw: () => iconText("SOF") },
  headquarters: { uk: "Підрозділ управління", kind: "unit", draw: iconHqUnit },
  none: { uk: "Без позначки", kind: "unit", draw: () => "" },
  // зразки ОВТ
  eq_tank: { uk: "Танк", kind: "equipment", draw: (s) => eqTank(s.sizeClass) },
  eq_rifle: { uk: "Гвинтівка / стрілецька зброя", kind: "equipment", draw: eqRifle },
  eq_mg: { uk: "Кулемет", kind: "equipment", draw: (s) => eqMg(s.sizeClass || "medium") },
  eq_grenade_launcher: { uk: "Гранатомет", kind: "equipment", draw: (s) => eqGrenadeLauncher(s.glKind) },
  eq_at_rocket: { uk: "Протитанкова ракета / гранатомет", kind: "equipment", draw: (s) => eqAtRocket(s.sizeClass) },
  eq_at_gun: { uk: "Протитанкова гармата", kind: "equipment", draw: eqAtGun },
  eq_howitzer: { uk: "Гаубиця, що буксирується", kind: "equipment", draw: (s) => eqHowitzer(false, s.sizeClass) },
  eq_sp_howitzer: { uk: "Самохідна гаубиця", kind: "equipment", draw: (s) => eqHowitzer(true, s.sizeClass) },
  eq_mortar: { uk: "Міномет", kind: "equipment", draw: (s) => eqMortar(s.sizeClass) },
  eq_rocket_launcher: { uk: "Ракетна пускова установка", kind: "equipment", draw: eqRocketLauncher },
  eq_manpads: { uk: "ПЗРК", kind: "equipment", draw: eqManpads },
  eq_apc: { uk: "БТР", kind: "equipment", draw: () => eqApc(false) },
  eq_ifv: { uk: "БМП", kind: "equipment", draw: () => eqApc(true) },
  eq_vehicle: { uk: "Автомобіль", kind: "equipment", draw: eqVehicle },
  eq_helicopter: { uk: "Вертоліт", kind: "equipment", draw: iconHelicopter },
  eq_uav: { uk: "БПЛА", kind: "equipment", draw: iconUav },
  eq_radar: { uk: "Радіолокаційна станція", kind: "equipment", draw: iconRadar },
};

/* ------------------------------------------------------------------ */
/* Модифікатори секторів 1 і 2                                         */
/* ------------------------------------------------------------------ */

function modAirAssault() { // «галочка» вершиною вниз
  return path("M" + f(-0.12) + " " + f(-0.3) + "L0 " + f(-0.2) + "L" + f(0.12) + " " + f(-0.3), K);
}
function modAirborne() { // дві дуги парашута знизу
  return path("M" + f(-0.2) + " " + f(0.24) + "A" + f(0.1) + " " + f(0.1) + " 0 0 1 0 " + f(0.24), K) +
    path("M0 " + f(0.24) + "A" + f(0.1) + " " + f(0.1) + " 0 0 1 " + f(0.2) + " " + f(0.24), K);
}
function modAirmobile() { // сектор 2: горизонтальна лінія з прогином униз (6.5)
  return path("M" + f(-0.72) + " " + f(0.26) + "H" + f(-0.08) + "L0 " + f(0.36) + "L" + f(0.08) + " " + f(0.26) + "H" + f(0.72), K);
}
function modWheeled() { // колеса БТР
  return circle(-0.16, 0.3, 0.045, K) + circle(0, 0.3, 0.045, K) + circle(0.16, 0.3, 0.045, K);
}
function modMountain() { // трикутник (гірський)
  return path(poly([[-0.1, 0.3], [0.1, 0.3], [0, 0.18]]), { fill: "#000", stroke: "none" });
}
function modArctic() {
  return path("M" + f(-0.12) + " " + f(-0.26) + "L0 " + f(-0.34) + "L" + f(0.12) + " " + f(-0.26), K);
}
function modAmphibious() {
  // хвиля морської піхоти йде через основний сектор, а не лише через сектор 2 (6.4)
  return path("M" + f(-0.74) + " " + f(0.02) + "Q" + f(-0.62) + " " + f(-0.1) + " " + f(-0.5) + " " + f(0.02) + "T" + f(-0.26) + " " + f(0.02) + "T" + f(-0.02) + " " + f(0.02) + "T" + f(0.22) + " " + f(0.02) + "T" + f(0.46) + " " + f(0.02) + "T" + f(0.7) + " " + f(0.02), K);
}
function modReactive() { // сектор 1: подвійна «галочка» вершинами вгору (реактивна артилерія, 6.2.2)
  return path("M" + f(-0.1) + " " + f(-0.2) + "L0 " + f(-0.3) + "L" + f(0.1) + " " + f(-0.2), K) +
    path("M" + f(-0.1) + " " + f(-0.3) + "L0 " + f(-0.4) + "L" + f(0.1) + " " + f(-0.3), K);
}
function modLauncher() { // сектор 1: одна «галочка» вершиною вгору (розрахунок пускової установки)
  return path("M" + f(-0.1) + " " + f(-0.24) + "L0 " + f(-0.36) + "L" + f(0.1) + " " + f(-0.24), K);
}
function modMarine() { // сектор 1: якір (морська піхота, 6.4)
  return circle(0, -0.4, 0.035, K) +
    line(0, -0.36, 0, -0.2, K) +
    line(-0.08, -0.32, 0.08, -0.32, K) +
    path("M" + f(-0.1) + " " + f(-0.26) + "Q" + f(-0.1) + " " + f(-0.18) + " 0 " + f(-0.18) + "Q" + f(0.1) + " " + f(-0.18) + " " + f(0.1) + " " + f(-0.26), K);
}
function modControl() { // сектор 2: малий хрест із вістрями (взвод управління)
  const o = { stroke: "#000", w: 1.1 };
  return line(-0.09, 0.36, 0.09, 0.36, o) + line(0, 0.28, 0, 0.44, o) +
    path("M" + f(-0.09) + " " + f(0.33) + "L" + f(-0.14) + " " + f(0.36) + "L" + f(-0.09) + " " + f(0.39), o) +
    path("M" + f(0.09) + " " + f(0.33) + "L" + f(0.14) + " " + f(0.36) + "L" + f(0.09) + " " + f(0.39), o) +
    path("M" + f(-0.035) + " " + f(0.28) + "L0 " + f(0.23) + "L" + f(0.035) + " " + f(0.28), o) +
    path("M" + f(-0.035) + " " + f(0.44) + "L0 " + f(0.49) + "L" + f(0.035) + " " + f(0.44), o);
}
function modTextTop(str) { return text(0, -0.27, str, { size: 0.18, bold: true, baseline: "central" }); }
function modTextBottom(str) { return text(0, 0.28, str, { size: 0.18, bold: true, baseline: "central" }); }

export const SECTOR1_MODIFIERS = {
  air_assault: { uk: "Штурмовий (десантно-штурмовий, гірсько-штурмовий)", draw: modAirAssault },
  reactive: { uk: "Реактивний", draw: modReactive },
  launcher: { uk: "Пускова установка", draw: modLauncher },
  marine: { uk: "Морська піхота (якір)", draw: modMarine },
  text: { uk: "Текстовий модифікатор", draw: (s) => modTextTop(s.sector1Text || "") },
};
export const SECTOR2_MODIFIERS = {
  airborne: { uk: "Парашутно-десантний", draw: modAirborne },
  airmobile: { uk: "Аеромобільний", draw: modAirmobile },
  wheeled: { uk: "На БТР / колісних бронеавтомобілях", draw: modWheeled },
  mountain: { uk: "Гірський", draw: modMountain },
  control: { uk: "Управління", draw: modControl },
  amphibious: { uk: "Хвиля морської піхоти (через основний сектор)", draw: modAmphibious },
  text: { uk: "Текстовий модифікатор", draw: (s) => modTextBottom(s.sector2Text || "") },
};

/* ------------------------------------------------------------------ */
/* Мобільність (поле R, рис. 15)                                        */
/* ------------------------------------------------------------------ */

function mobilityGlyph(id, y, color) {
  const o = { stroke: color };
  const w = 0.3;
  switch (id) {
    case "wheeled_limited":
      return line(-w, y, w, y, o) + circle(-w, y + 0.06, 0.04, o) + circle(w, y + 0.06, 0.04, o);
    case "wheeled_cross_country":
      return line(-w, y, w, y, o) + circle(-w, y + 0.06, 0.04, o) + circle(0, y + 0.06, 0.04, o) + circle(w, y + 0.06, 0.04, o);
    case "tracked":
      return path("M" + f(-w) + " " + f(y) + "H" + f(w) + "A" + f(0.05) + " " + f(0.05) + " 0 0 1 " + f(w) + " " + f(y + 0.1) + "H" + f(-w) + "A" + f(0.05) + " " + f(0.05) + " 0 0 1 " + f(-w) + " " + f(y) + "Z", o);
    case "half_tracked":
      return line(-w, y, 0.05, y, o) + circle(-w, y + 0.06, 0.04, o) +
        path("M" + f(0.02) + " " + f(y) + "H" + f(w) + "A" + f(0.05) + " " + f(0.05) + " 0 0 1 " + f(w) + " " + f(y + 0.1) + "H" + f(0.02) + "A" + f(0.05) + " " + f(0.05) + " 0 0 1 " + f(0.02) + " " + f(y) + "Z", o);
    case "towed":
      return line(-w, y, w, y, o) + circle(-w, y + 0.06, 0.04, o) + circle(w, y + 0.06, 0.04, o);
    case "rail":
      return line(-w, y, w, y, o) + circle(-0.22, y + 0.06, 0.035, o) + circle(-0.12, y + 0.06, 0.035, o) + circle(0.12, y + 0.06, 0.035, o) + circle(0.22, y + 0.06, 0.035, o);
    case "ski":
      return path("M" + f(-w) + " " + f(y + 0.06) + "Q" + f(-w - 0.06) + " " + f(y + 0.06) + " " + f(-w - 0.04) + " " + f(y) + "H" + f(w), o);
    case "sled":
      return path("M" + f(-w - 0.04) + " " + f(y) + "Q" + f(-w - 0.08) + " " + f(y + 0.08) + " " + f(-w) + " " + f(y + 0.08) + "H" + f(w) + "Q" + f(w + 0.08) + " " + f(y + 0.08) + " " + f(w + 0.04) + " " + f(y), o);
    case "pack_animal":
      return path("M" + f(-0.12) + " " + f(y + 0.1) + "L" + f(-0.06) + " " + f(y) + "L0 " + f(y + 0.1) + "L" + f(0.06) + " " + f(y) + "L" + f(0.12) + " " + f(y + 0.1), o);
    case "barge":
      return path("M" + f(-w) + " " + f(y) + "Q0 " + f(y + 0.16) + " " + f(w) + " " + f(y), o);
    case "amphibious":
      return path("M" + f(-w) + " " + f(y + 0.05) + "Q" + f(-w + 0.075) + " " + f(y - 0.02) + " " + f(-w + 0.15) + " " + f(y + 0.05) + "T" + f(-w + 0.3) + " " + f(y + 0.05) + "T" + f(-w + 0.45) + " " + f(y + 0.05) + "T" + f(w) + " " + f(y + 0.05), o);
    default:
      return "";
  }
}

export const MOBILITY = {
  wheeled_limited: "Колісний (обмеженої прохідності)",
  wheeled_cross_country: "Колісний (позашляховик)",
  tracked: "Гусеничний",
  half_tracked: "Комбінований (колісний та гусеничний)",
  towed: "На буксирній тязі",
  rail: "Залізничний",
  ski: "Лижний",
  sled: "Санний",
  pack_animal: "В'ючний",
  barge: "Понтонний",
  amphibious: "Амфібійний",
};

/* ------------------------------------------------------------------ */
/* Ешелон та верхні ампліфікатори                                      */
/* ------------------------------------------------------------------ */

function echelonGlyph(id, cx, y, color) {
  const e = ECHELONS[id];
  if (!e) return "";
  const o = { stroke: color, w: 1.8 };
  if (e.glyph === "dots") {
    let s = "";
    for (let i = 0; i < e.n; i++) s += circle(cx + (i - (e.n - 1) / 2) * 0.13, y, 0.045, { fill: color, stroke: "none" });
    return s;
  }
  if (e.glyph === "bars") {
    let s = "";
    for (let i = 0; i < e.n; i++) {
      const x = cx + (i - (e.n - 1) / 2) * 0.1;
      s += line(x, y - 0.09, x, y + 0.09, o);
    }
    return s;
  }
  if (e.glyph === "x") {
    let s = "";
    for (let i = 0; i < e.n; i++) {
      const x = cx + (i - (e.n - 1) / 2) * 0.17;
      s += line(x - 0.07, y - 0.08, x + 0.07, y + 0.08, o) + line(x - 0.07, y + 0.08, x + 0.07, y - 0.08, o);
    }
    return s;
  }
  if (e.glyph === "team") {
    return circle(cx, y, 0.07, o) + line(cx - 0.07, y + 0.07, cx + 0.07, y - 0.07, o);
  }
  if (e.glyph === "plus") {
    let s = "";
    for (let i = 0; i < 2; i++) {
      const x = cx + (i - 0.5) * 0.16;
      s += line(x - 0.06, y, x + 0.06, y, o) + line(x, y - 0.06, x, y + 0.06, o);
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
 * @param {object} [opts] { size, L, background, monochrome, idPrefix, title }
 * @returns {string} SVG
 */
export function renderOrder140Svg(spec = {}, opts = {}) {
  const L = opts.L || 40;
  const warnings = [];
  const affKey = AFFILIATIONS[spec.affiliation] ? spec.affiliation : "friendly";
  if (spec.affiliation && !AFFILIATIONS[spec.affiliation]) warnings.push("unknown affiliation: " + spec.affiliation);
  const aff = AFFILIATIONS[affKey];
  const kind = spec.kind || (spec.icon && ICONS[spec.icon] ? ICONS[spec.icon].kind : "unit");
  const dimension = spec.dimension || "land";
  const planned = spec.status === "planned" || spec.status === "anticipated";
  const dashed = aff.dashed || planned;
  const palette = COLORS[aff.color];
  const mono = !!opts.monochrome || spec.colorMode === "mono";
  const framed = spec.frame !== "none" && !(kind === "equipment" && spec.frame === undefined && spec.unframed);
  const showFrame = spec.frame === "none" ? false : true;
  const showOutline = spec.outline !== false;

  const geo = frameGeometry(aff.shape, kind, dimension);
  const fillColor = spec.fill === false || mono ? "none" : (spec.fillColor || palette.fill);
  const unframedColor = { friendly: "#0090c0", hostile: "#e00000", neutral: "#00a000", unknown: "#c8a000" }[aff.color];
  const iconColor = mono ? "#000" : (kind === "equipment" && !showFrame ? (spec.standardIconColor ? palette.line : unframedColor) : "#000");
  const frameStroke = "#000";

  const parts = [];

  // Обрамлення + заливка
  if (showFrame) {
    if (geo.closed && fillColor !== "none") parts.push(path(geo.d, { fill: fillColor, stroke: "none" }));
    if (!showOutline) {
      // контур вимкнено
    } else if (dashed && (aff.dashed)) {
      // біло-чорний пунктир (рис. 2): біла підкладка + чорний пунктир
      parts.push(path(geo.d, { stroke: "#fff", w: 2.6, dash: "0.1 0.1" }));
      parts.push(path(geo.d, { stroke: "#000", w: 2.0, dash: "0.1 0.1" }));
    } else if (dashed) {
      parts.push(path(geo.d, { stroke: frameStroke, w: 2.0, dash: "0.14 0.09" }));
    } else if (showOutline) {
      parts.push(path(geo.d, { stroke: frameStroke, w: 2.0 }));
    }
  }

  // Індикатор хибності / макет (AB): пунктирний «дах» над обрамленням
  const top = geo.box.y0;
  const bottom = geo.box.y1;
  if (spec.feintDummy) {
    const w = (geo.box.x1 - geo.box.x0) / 2;
    parts.push(path("M" + f(-w) + " " + f(top) + "L0 " + f(top - 0.42) + "L" + f(w) + " " + f(top), { stroke: "#000", w: 1.8, dash: "0.12 0.08" }));
  }

  // Позначка
  const iconId = spec.icon || (kind === "equipment" ? "eq_tank" : "infantry");
  const iconDef = ICONS[iconId];
  if (spec.iconText && (!iconDef || iconId === "none")) {
    parts.push(iconText(spec.iconText));
  } else if (iconDef) {
    const g = iconDef.draw(spec);
    parts.push(iconColor === "#000" ? g : '<g stroke="' + iconColor + '" fill="' + iconColor + '">' + g.replace(/stroke="#000"/g, 'stroke="' + iconColor + '"').replace(/fill="#000"/g, 'fill="' + iconColor + '"') + "</g>");
  } else if (spec.iconText) {
    parts.push(iconText(spec.iconText));
  } else if (iconId) {
    warnings.push("unknown icon: " + iconId);
  }

  // Сектор 1 / сектор 2
  if (spec.sector1) {
    const m = SECTOR1_MODIFIERS[spec.sector1];
    if (m) parts.push(m.draw(spec));
    else if (spec.sector1 === "airmobile") parts.push(modAirmobile()); // сумісність: аеромобільний — сектор 2
    else if (spec.sector1 === "sof") parts.push(iconText("SOF"));
    else if (spec.sector1 === "uav") parts.push(modTextTop("БПЛА"));
    else warnings.push("unknown sector1: " + spec.sector1);
  }
  if (spec.sector2) {
    const m = SECTOR2_MODIFIERS[spec.sector2];
    if (m) parts.push(m.draw(spec)); else warnings.push("unknown sector2: " + spec.sector2);
  }

  // Установа (AC): риска під верхньою кромкою
  if (spec.installation) {
    parts.push(line(geo.box.x0, top + 0.12, geo.box.x1, top + 0.12, { stroke: "#000", w: 1.6 }));
  }

  // Ешелон (B), зведений підрозділ (D) — над обрамленням
  let above = top - 0.14;
  if (spec.taskForce) {
    const w = 0.32;
    parts.push(path("M" + f(-w) + " " + f(top - 0.1) + "V" + f(top - 0.3) + "H" + f(w) + "V" + f(top - 0.1), { stroke: "#000", w: 1.8 }));
    above = top - 0.3;
  }
  if (spec.echelon) {
    const y = (spec.taskForce ? top - 0.3 : top) - 0.16;
    parts.push(echelonGlyph(spec.echelon, 0, y, "#000"));
    if (!ECHELONS[spec.echelon]) warnings.push("unknown echelon: " + spec.echelon);
  }

  // Посилення / послаблення (F) — праворуч над обрамленням
  if (spec.reinforced && spec.reinforced !== "none") {
    const x = geo.box.x1 + 0.18;
    const y = top - 0.02;
    const sym = spec.reinforced === "reinforced" ? "+" : spec.reinforced === "reduced" ? "−" : "±";
    parts.push(text(x, y, sym, { size: 0.3, bold: true, anchor: "start", baseline: "central" }));
  }

  // Позначка штабу (S): вертикальна лінія вниз від лівого краю
  let staffBottom = bottom;
  if (spec.hqStaff || kind === "command_post") {
    const x = geo.box.x0;
    parts.push(line(x, bottom, x, bottom + 0.9, { stroke: "#000", w: 2.0 }));
    staffBottom = bottom + 0.9;
  }

  // Мобільність (R)
  let below = bottom;
  if (spec.mobility) {
    parts.push(mobilityGlyph(spec.mobility, bottom + 0.08, "#000"));
    below = bottom + 0.24;
    if (!MOBILITY[spec.mobility]) warnings.push("unknown mobility: " + spec.mobility);
  }

  // Боєздатність (AL)
  if (spec.combatEffectiveness && COMBAT_EFFECTIVENESS[spec.combatEffectiveness]) {
    const c = COMBAT_EFFECTIVENESS[spec.combatEffectiveness].color;
    const y = below + 0.1;
    parts.push('<rect x="' + f(geo.box.x0) + '" y="' + f(y) + '" width="' + f(geo.box.x1 - geo.box.x0) + '" height="' + f(0.12) + '" fill="' + c + '" stroke="#000" stroke-width="' + f(SW) + '"/>');
    below = y + 0.12;
  }

  // Напрямок руху (Q)
  if (spec.direction !== undefined && spec.direction !== null && spec.direction !== false) {
    const ang = typeof spec.direction === "number" ? spec.direction : 0;
    const rad = (ang - 90) * Math.PI / 180;
    const sx = 0, sy = below + 0.02;
    const len = 0.9;
    const ex = sx + Math.cos(rad) * len, ey = sy + Math.sin(rad) * len;
    parts.push(line(sx, sy, ex, ey, { stroke: "#000", w: 1.8 }));
    const ah = 0.1;
    const a1 = rad + Math.PI * 0.85, a2 = rad - Math.PI * 0.85;
    parts.push(path("M" + f(ex + Math.cos(a1) * ah) + " " + f(ey + Math.sin(a1) * ah) + "L" + f(ex) + " " + f(ey) + "L" + f(ex + Math.cos(a2) * ah) + " " + f(ey + Math.sin(a2) * ah), { stroke: "#000", w: 1.8 }));
    if (spec.directionLabel) parts.push(text(ex + 0.08, ey, String(spec.directionLabel), { size: 0.22, anchor: "start", baseline: "central" }));
  }

  // Текстові поля ампліфікаторів
  const fields = spec.fields || {};
  const fs = 0.24;
  const leftX = geo.box.x0 - 0.1;
  const rightX = geo.box.x1 + 0.1;
  const rows = [
    { y: top + 0.02, left: ["AR", "W"], right: ["F_text"] },
    { y: top + 0.3, left: ["X", "Y"], right: ["G"] },
    { y: 0.12, left: ["V", "AD", "AE", "AF"], right: ["H", "AF"] },
    { y: bottom - 0.12, left: ["T"], right: ["M"] },
    { y: bottom + 0.16, left: ["Z"], right: ["J", "K", "P"] },
  ];
  const join = (keys) => keys.map((k) => fields[k]).filter((v) => v !== undefined && v !== null && v !== "").join("  ");
  // верх: AO, C, кількість
  if (fields.AO) parts.push(text(0, top - (spec.feintDummy ? 0.55 : 0.42) - (spec.echelon || spec.taskForce ? 0.25 : 0), fields.AO, { size: fs, baseline: "central" }));
  if (fields.C) parts.push(text(0, top - 0.1 - (spec.echelon ? 0.28 : 0), fields.C, { size: fs, baseline: "central" }));
  if (fields.W || fields.AR) parts.push(text(leftX, top - 0.02, join(["AR", "W"]), { size: fs, anchor: "end", baseline: "central" }));
  if (fields.X || fields.Y) parts.push(text(leftX, top + 0.28, join(["X", "Y"]), { size: fs, anchor: "end", baseline: "central" }));
  const leftMid = join(["V", "AD", "AE"]);
  if (leftMid) parts.push(text(leftX, 0.02, leftMid, { size: fs, anchor: "end", baseline: "central" }));
  if (fields.T) parts.push(text(leftX, bottom - 0.1, fields.T, { size: fs, anchor: "end", baseline: "central" }));
  if (fields.Z) parts.push(text(leftX, bottom + 0.18, fields.Z, { size: fs, anchor: "end", baseline: "central" }));
  if (fields.G) parts.push(text(rightX, top + 0.28, fields.G, { size: fs, anchor: "start", baseline: "central" }));
  const rightMid = join(["H", "AF"]);
  if (rightMid) parts.push(text(rightX, 0.02, rightMid, { size: fs, anchor: "start", baseline: "central" }));
  if (fields.M) parts.push(text(rightX, bottom - 0.1, fields.M, { size: fs, anchor: "start", baseline: "central" }));
  const rightLow = join(["J", "K", "P"]);
  if (rightLow) parts.push(text(rightX, bottom + 0.18, rightLow, { size: fs, anchor: "start", baseline: "central" }));
  if (fields.AC) parts.push(text(0, top + 0.08, fields.AC, { size: 0.18, baseline: "central" }));
  if (fields.AA) parts.push(text(0, 0, fields.AA, { size: 0.26, bold: true, baseline: "central" }));

  // Межі полотна
  const hasLeft = fields.W || fields.AR || fields.X || fields.Y || leftMid || fields.T || fields.Z;
  const hasRight = fields.G || rightMid || fields.M || rightLow || (spec.reinforced && spec.reinforced !== "none");
  let x0 = geo.box.x0 - (hasLeft ? 1.3 : 0.25);
  let x1 = geo.box.x1 + (hasRight ? 1.3 : 0.3);
  let y0 = top - 0.25 - (spec.echelon || spec.taskForce ? 0.3 : 0) - (spec.feintDummy ? 0.45 : 0) - (fields.AO || fields.C ? 0.3 : 0);
  let y1 = Math.max(bottom, staffBottom) + 0.25 + (spec.mobility ? 0.25 : 0) + (spec.combatEffectiveness ? 0.25 : 0) +
    (spec.direction !== undefined && spec.direction !== null && spec.direction !== false ? 1.0 : 0);

  const vbW = (x1 - x0) * L, vbH = (y1 - y0) * L;
  const size = opts.size;
  let widthAttr = f(vbW), heightAttr = f(vbH);
  if (size) {
    const scale = size / Math.max(vbW, vbH);
    widthAttr = f(vbW * scale); heightAttr = f(vbH * scale);
  }
  const bg = opts.background ? '<rect x="' + f(x0 * L) + '" y="' + f(y0 * L) + '" width="' + f(vbW) + '" height="' + f(vbH) + '" fill="' + esc(opts.background) + '"/>' : "";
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
  hq:          { kind: "unit", icon: "infantry", hqStaff: false, note: "штаб: у грі — хрест піхоти в рамці (ui/symbols.js)" },
  infantry:    { kind: "unit", icon: "infantry" },
  airborne:    { kind: "unit", icon: "infantry", sector2: "airborne" },
  airassault:  { kind: "unit", icon: "infantry", sector1: "air_assault" },
  armor:       { kind: "unit", icon: "armor" },
  armour:      { kind: "unit", icon: "armor" },
  bmd:         { kind: "unit", icon: "mechanized", sector2: "airborne" },
  mech:        { kind: "unit", icon: "mechanized" },
  atgm:        { kind: "unit", icon: "antitank" },
  antitank:    { kind: "unit", icon: "antitank" },
  manpads:     { kind: "unit", icon: "air_defence" },
  airdefence:  { kind: "unit", icon: "air_defence" },
  mortar:      { kind: "unit", icon: "mortar" },
  recon:       { kind: "unit", icon: "recon" },
  artillery:   { kind: "unit", icon: "artillery" },
  command_post:{ kind: "command_post", icon: "none", hqStaff: true },
  helicopter:  { kind: "unit", icon: "helicopter" },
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

/** spec для значка окремого бійця v4 (rifle, mg, rpg, sniper, atgm, manpads, gl, medic, cmd) */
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
