import { hexDistM } from "../engine/hex.js";
import { weaponIconSvg, WEAPON_ICON_RU } from "./weapon_icons.js";
import { drawOrder140Unit, drawOrder140Soldier } from "./order140_bridge.js";
// ui/panels.js — панели интерфейса: погода VWTF, сведения о клетке, легенда отладки,
// карточка отряда, разбор движения в клетку, журнал хода. Только отображение.

export const $ = (id) => document.getElementById(id);
export const GROUND_RU = { dry: "сухой", wet: "влажный", frozen: "мёрзлый", mud: "грязь" };
export const SURF_RU = { paved: "мощёная (асфальт/бетон)", firm: "гравий/уплотнённая", dirt: "грунтовка" };
const FOG = { none: "нет", haze: "дымка", mist: "туманная дымка", fog: "туман" };
const RC = { runway: "ВПП/рулёжка", major: "главная дорога", minor: "второстепенная дорога", street: "улица", service: "проезд", track: "грунтовая дорога" };
export const REGIME_RU = { march: "марш", combat: "бой", covert: "скрытно" };
export const SIDE_RU = { rf: "РФ", zsu: "ЗСУ" };
const TAG_RU = { confirmed: "подтверждено", disputed: "спорно", assumption: "допущение", dict: "спорно" };

export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const num = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? "—" : (Math.round(v * Math.pow(10, d)) / Math.pow(10, d)).toString().replace(".", ","));

/** Время хода: начало + (ход − 1) × длительность хода. */
export function clockFor(turn, startLocalTime = "11:00", turnMinutes = 12) {
  const [h, m] = startLocalTime.split(":").map(Number);
  const t = h * 60 + m + (turn - 1) * turnMinutes;
  return String(Math.floor(t / 60) % 24).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");
}

export function showWeather(weather, turn) {
  if (!weather) return;
  const wt = weather.turns.find((t) => t.turn === turn) || weather.turns[weather.turns.length - 1] || weather.turns[0];
  const w = Object.assign({ turn: wt.turn, localTime: wt.localTime, metar: wt.metar }, wt.conditions || wt);
  $("wturn").textContent = w.turn;
  $("wtime").textContent = w.localTime + " (местное)";
  const gust = w.wind.gustMps == null ? "порывы не указаны" : "порывы " + w.wind.gustMps + " м/с";
  const rows = [
    ["Видимость", w.visibilityM >= 10000 ? "≥ 10 км (9999)" : w.visibilityM + " м"],
    ["Ветер", (w.wind.dirDeg == null ? "направление переменное" : w.wind.dirDeg + "°") + ", " + w.wind.speedMps + " м/с, " + gust],
    ["Температура", (w.temperatureC > 0 ? "+" : "") + w.temperatureC + " °C"],
    ["Туман", FOG[w.fog.kind] + (w.fog.kind === "none" ? "" : ", интенсивность " + w.fog.intensity)],
  ];
  if (weather.ground) {
    rows.push(["Грунт (доп. поле)", (GROUND_RU[weather.ground.state] || weather.ground.state) + " — " + (TAG_RU[weather.ground.tag] || weather.ground.tag)]);
  }
  $("wtable").innerHTML = rows.map((r) => "<tr><td>" + r[0] + "</td><td>" + r[1] + "</td></tr>").join("");
  $("wsrc").textContent = "UKKM: " + w.metar + " — подтверждено";
}

export function cellInfoHtml(col, row, c, groundState) {
  const vPass = (cc) => { const p = cc.vehicle.passableByGround; return p ? p[groundState] : cc.vehicle.passable; };
  const mult = (m) => (m.multiplierByGround ? m.multiplierByGround[groundState] : m.multiplier);
  const byGround = (m) => {
    if (!m.multiplierByGround) return "";
    const b = m.multiplierByGround;
    return " <span class=\"muted\">(сухой " + b.dry + ", влажный " + b.wet + ", мёрзлый " + b.frozen + ", грязь " + b.mud + ")</span>";
  };
  const v = c.vehicle, i = c.infantry;
  return "<b>Клетка " + col + ", " + row + "</b> <button id=\"infoClose\" style=\"float:right\">×</button><br>" +
    "Застройка " + c.buildingDensity + " % · посадки " + c.treeCover + " % · вода " + c.water + " % · болото " + c.marsh + " %<br>" +
    "Дорога: " + (c.roadClass ? RC[c.roadClass] : "нет") + (c.bridge ? " · мост" : "") +
      (c.roadSurface ? " · покрытие: " + SURF_RU[c.roadSurface] : "") + "<br>" +
    "Состояние грунта: " + (GROUND_RU[groundState] || groundState) + "<br>" +
    "Техника: " + (vPass(c) ? (v.mode === "road" ? "марш по дороге" : "вне дорог") + ", множитель " + mult(v) : "непроходимо") + byGround(v) + "<br>" +
    "Пехота: " + (i.mode === "road" ? "марш по дороге" : "вне дорог") + ", множитель " + mult(i) + byGround(i);
}

/** Карточка отряда. */
const STATE_RU = { steady: "устойчив", suppressed: "подавлен", withdrawing: "отходит", incapable: "небоеспособен" };
export const stateRu = (u) => (u && (u.moraleState && /[а-я]/i.test(u.moraleState) ? u.moraleState : STATE_RU[u.moraleStateCode || u.moraleState])) || null;
const OC_RU = { continue: "продолжать", halt: "встать", withdraw: "отойти" };

function suppressionBar(sup) {
  const v = Math.max(0, Math.min(100, Number(sup) || 0));
  return "<span class='supBar' title='Подавление " + num(v, 0) + " из 100' style='position:relative;display:inline-block;vertical-align:middle;width:64px;height:6px;background:#e3e3dc;border:1px solid #aaa;margin-left:4px'>" +
    "<span style='position:absolute;left:0;top:0;bottom:0;width:" + v + "%;background:" + (v >= 40 ? "#b5651d" : "#8a8f6a") + "'></span>" +
    "<span style='position:absolute;left:40%;top:-1px;bottom:-1px;border-left:1px dashed #555'></span></span>";
}

function strengthHtml(u) {
  const c = u.composition;
  if (!c) return "";
  const p = c.personnel || {};
  const parts = [];
  if (typeof p.authorized === "number") parts.push("личный состав " + (typeof p.current === "number" ? p.current : p.authorized) + " из " + p.authorized);
  else parts.push("личный состав: численность неизвестна");
  for (const e of c.equipment || []) {
    const cnt = typeof e.count === "number" ? e.count : null;
    const pres = typeof e.present === "number" ? e.present : cnt;
    parts.push(esc(e.name || e.id) + " " + (pres === null ? "?" : pres) + " из " + (cnt === null ? "?" : cnt));
  }
  return "<div class='strength'>" + parts.join(" · ") + "</div>";
}

function moraleHtml(u) {
  const st = stateRu(u);
  if (!st && typeof u.suppression !== "number") return "";
  return "<div class='moraleLine'>Состояние: <b>" + esc(st || "—") + "</b>" +
    "" +
    (typeof u.suppression === "number" ? " · подавление " + num(u.suppression, 0) + suppressionBar(u.suppression) : "") + "</div>";
}

export function firePrepText(fp) {
  if (!fp || fp.cancel) return "";
  return "огонь по условию: сектор " + Math.round(fp.sector.azimuth) + "°, ширина " + Math.round(fp.sector.width) + "°, дальность " + fp.rangeTiles + " кл.";
}


const WEAPON_SHORT = {
  ak74: "АК", pkm: "ПКМ", svd: "СВД", nsv: "НСВ", ags17: "АГС",
  rpg7_pg7vl: "РПГ-7", rpg7_pg7vr: "РПГ-7ВР", rpg7_tbg7v: "ТБГ-7", rpg7_og7v: "ОГ-7",
  rpg26: "РПГ-26", rpo_a: "РПО-А", fagot: "Фагот", konkurs: "Конкурс", kornet: "Корнет",
  stugna: "Стугна", korsar: "Корсар", nlaw: "NLAW", javelin: "Javelin",
  igla: "Игла", strela2m: "Стрела", stinger: "Stinger",
  "2a42": "2А42", bmd4m: "БМД-4М", "2a28": "2А28", mortar82: "82-мм", mortar120: "120-мм",
};

function supplyAndConditionHtml(u) {
  if (!u || !u.supply) return "";
  const sup = u.supply;
  const load = u.carryLoad;
  const ammoItems = Object.entries(sup.ammo || {}).map(([wid, cnt]) => {
    const cls = cnt <= 0 ? "wOver" : "";
    return "<span class='v4Tag " + cls + "'>" + esc(WEAPON_SHORT[wid] || wid) + ": " + cnt + "</span>";
  });
  const fuelItems = Object.entries(sup.fuelL || {}).map(([vid, l]) => {
    const cls = l <= 0 ? "wOver" : "";
    return "<span class='v4Tag " + cls + "'>⛽ " + esc(vid.toUpperCase()) + " " + num(l, 0) + " л</span>";
  });
  let loadHtml = "";
  if (load) {
    const cls = load.zone === "overloaded" ? "wOver" : (load.zone === "heavy" ? "wWarn" : "wOk");
    loadHtml = "<span class='v4Tag " + cls + "' title='Носимый вес на бойца (≤20 норма, 20–50 штраф, >50 стоп)'>⚖ " + num(load.kgPerSoldier, 1) + " кг</span>";
    if (load.overloaded) loadHtml += " <button id='btnDropCargo' type='button' style='font-size:10px;padding:1px 4px'>Сбросить груз</button>";
  }
  const wfHtml = "<span class='v4Tag'>💧 " + num(sup.waterL, 1) + " л · 🍞 " + num(sup.foodKg, 1) + " кг</span>";

  let condHtml = "";
  if (u.condition) {
    const c = u.condition;
    const fmt = (lbl, v) => {
      const cls = v >= 80 ? "cCrit" : (v >= 50 ? "cWarn" : "muted");
      return "<span class='" + cls + "'>" + lbl + " " + Math.round(v) + "</span>";
    };
    condHtml = "<div class='v4Row' style='margin-top:2px'>Сост.: " +
      fmt("Уст", c.fatigue || 0) +
      fmt("Сон", c.sleepDeprivation || 0) +
      fmt("Хол", c.cold || 0) +
      fmt("Вод", c.dehydration || 0) +
      fmt("Гол", c.hunger || 0) +
      (u.xp ? " <span class='muted'>· опыт " + u.xp + "</span>" : "") +
      "</div>";
  }

  const iconNote = u.splitRole
    ? "<div class='muted' style='margin-top:1px'>" + weaponIconSvg(u.weaponIcon, 12) + esc(WEAPON_ICON_RU[u.weaponIcon] || u.weaponIcon || "") + " (" + esc(u.splitRole) + ")</div>"
    : "";

  return "<div class='v4Box'><div class='v4Row'>БК: " + (ammoItems.length ? ammoItems.join("") : "—") + fuelItems.join("") + "</div>" +
    "<div class='v4Row' style='margin-top:2px'>" + loadHtml + wfHtml + "</div>" +
    condHtml + iconNote + "</div>";
}

export function unitCardHtml(u, order, cell, own, extra = {}) {
  if (!u) return "<i>Отряд не выбран. Щёлкните по своему знаку.</i>";
  if (u.contact === "detected") {
    // противник: только то, что отдаёт viewFor (состояние словами; численности и подавления там нет)
    const st = stateRu(u);
    return "<div class='cardHead'><canvas id='cardSym' width='96' height='72'></canvas><div><b>" + esc(u.name) + "</b><br>" +
      SIDE_RU[u.side] + " · обнаруженный противник<br>клетка " + u.x + ":" + u.y +
      (st ? "<br>состояние: " + esc(st) : "") +
      (u.morale !== undefined ? "<br>мораль " + u.morale : "") + "</div></div>" +
      "<div class='muted'>Выберите свой отряд и щёлкните по этому знаку — откроется разбор обнаружения. В режиме «Огонь» щелчок выбирает цель.</div>";
  }
  const sp = u.speedKmh || {};
  const mob = u.mobility === "vehicle" ? "техника" : (u.mobility === "air" ? "воздух" : "пешком");
  let orderText = "нет";
  if (order) {
    if (order.type === "observe") orderText = "наблюдение, направление " + Math.round(order.azimuth) + "°, ширина " + Math.round(order.width) + "°";
    else if (order.type === "fire") {
      const t = order.target || {};
      orderText = "огонь " + (t.unitId ? "по цели «" + esc(extra.targetName || "обнаруженный противник") + "»" : "по клетке " + t.x + ":" + t.y) + (order.weapon ? ", оружие " + esc(order.weapon) : "");
    }
    else if (order.type === "rest") orderText = "отдых (на месте)";
    else if (order.type === "sleep") orderText = "сон (прерывается при контакте/огне)";
    else if (order.type === "breakContact") orderText = "разрыв контакта → " + order.to[0] + ":" + order.to[1] + (order.coverBy && order.coverBy.length ? " (прикрытие: " + order.coverBy.join(", ") + ")" : " (своё прикрытие)") + (order.hasCover === false ? " ⚠ нет укрытия" : "");
    else if (order.type === "hold" || !order.path || !order.path.length) orderText = "удерживать";
    else {
      const last = order.path[order.path.length - 1];
      orderText = (order.type === "covertMove" ? "скрытное движение" : "движение" + (order.mode === "combat" ? " (боевой режим)" : "")) +
        " в клетку " + last[0] + ":" + last[1] + ", шагов " + order.path.length +
        (order.cost !== undefined ? ", расход " + num(order.cost * 100, 0) + " % хода" : "");
    }
    if (order.onContact) orderText += "; при контакте: " + (OC_RU[order.onContact.action] || order.onContact.action) +
      (order.onContact.action === "withdraw" && order.onContact.to ? " в " + order.onContact.to[0] + ":" + order.onContact.to[1] : "");
  }
  const fp = extra.firePrep;
  const oc = !order || !order.onContact ? extra.onContact : null;
  return "<div class='cardHead'><canvas id='cardSym' width='96' height='72'></canvas><div><b>" + esc(u.name) + "</b> · " +
    SIDE_RU[u.side] + " · " + mob + "<br>клетка " + u.x + ":" + u.y + (cell ? " · застройка " + cell.buildingDensity + " %, посадки " + cell.treeCover + " %" : "") + "</div></div>" +
    strengthHtml(u) + moraleHtml(u) + supplyAndConditionHtml(u) +
    "<div class='spd' style='display:block'>км/ч: марш <b>" + num(sp.marchRoad ?? sp.march) + "</b>, вне дорог <b>" + num(sp.marchOffRoad) + "</b>, бой <b>" + num(sp.combat) + "</b>, скрытно <b>" + num(sp.covert) + "</b></div><div class='muted'>обзор " + u.sight + "</div>" +
    "<div>Приказ: " + orderText + "</div>" +
    (fp ? "<div>" + esc(firePrepText(fp)) + "</div>" : "") +
    (oc && oc.action !== "continue" ? "<div class='muted'>При контакте (для следующего движения): " + (OC_RU[oc.action] || oc.action) + (oc.to ? " в " + oc.to[0] + ":" + oc.to[1] : " — укажите точку на карте") + "</div>" : "");
}

const COVER_RU = {
  open: "открыто", prone: "лёжа на открытом месте", trench: "окоп", bunker: "блиндаж",
  brick_1: "кирпичная стена в 1 кирпич", brick_2: "кирпичная стена в 2 кирпича", brick_2_5: "кирпичная стена в 2,5 кирпича",
  concrete: "железобетон", btr_side: "борт БТР", bmp_front: "лоб БМП/БМД", bmp_side: "борт БМП/БМД", tank_front: "лоб танка", tank_side: "борт танка",
};
const FIRE_REASON_RU = {
  outOfRange: "цель вне дальности оружия", losBlocked: "линия огня перекрыта", noWeapon: "нет подходящего оружия",
  notDetected: "цель не обнаружена", noTarget: "нет цели",
};
const MOD_RU = [
  ["kMoveTarget", "цель движется"],
  ["kPosture", "положение цели"],
  ["kShooterSuppressed", "стрелок подавлен"],
  ["kShooterMoved", "стрелок двигался / огонь по условию в движении"],
  ["kVisibility", "видимость цели"],
  ["kCoverExposure", "открытость за укрытием"],
  ["kSupport", "поддержка пулемёта"],
  ["kCondition", "состояние бойцов"],
  ["kBreakContact", "разрыв контакта цели"],
];
const MOD_SHORT = {
  kMoveTarget: "цель движется", kPosture: "положение цели", kShooterSuppressed: "стрелок подавлен",
  kShooterMoved: "стрелок двигался", kVisibility: "видимость", kCoverExposure: "открытость за укрытием", kSupport: "поддержка пулемёта", kCondition: "состояние", kBreakContact: "разрыв контакта",
};
const pct = (v) => (v === null || v === undefined ? "—" : num(v * 100, 0) + " %");

/**
 * Разбор шанса попадания из game.previewFire (formats.md 10). Показывается до подтверждения приказа «Огонь».
 * pf — pendingFire из orders.js.
 */
export function fireBreakdownHtml(pf, shooter) {
  if (!pf) return "<span class='muted'>Щёлкните по обнаруженному противнику — цель приказа «Огонь».</span>";
  const bd = pf.bd;
  const tname = pf.target.unitId ? "«" + esc(pf.targetName || "обнаруженный противник") + "»" : (pf.marker ? "маркер " : "клетка ") + pf.target.x + ":" + pf.target.y;
  if (!bd) return "<div>Цель: " + tname + "</div><div class='muted'>Расчёта нет: цель недоступна для огня.</div>";
  const rows = [];
  rows.push(["Дальность", num(bd.distanceM, 0) + " м (" + num(bd.distanceTiles, 1) + " кл.), действ. до " + num(bd.rEffM, 0) + " м"]);
  rows.push(["Оружие", esc(bd.weaponName || bd.weaponId || "—")]);
  rows.push(["Базовый шанс", pct(bd.pBase)]);
  const m = bd.modifiers || {};
  const mods = [];
  for (const [k, label] of MOD_RU) {
    if (m[k] === undefined) continue;
    mods.push("× " + num(m[k], 2) + " " + esc(MOD_SHORT[k] || label));
  }
  if (mods.length) rows.push(["Множители", "<span class='fbMods'>" + mods.join(" · ") + "</span>", true]);
  rows.push(["Укрытие цели", esc(COVER_RU[bd.cover] || bd.cover || "—") + (bd.isArmor ? " (броня" + (bd.armorArc ? ", " + (bd.armorArc === "front" ? "лоб" : bd.armorArc === "side" ? "борт" : bd.armorArc) : "") + ")" : "")]);
  rows.push(["Шанс пробить укрытие", pct(bd.pPenetrate)]);
  rows.push(["<b>Итог: шанс попадания</b>", "<b>" + pct(bd.pHit) + "</b>"]);
  let html = "<div>Цель: " + tname + (shooter ? " · стрелок: " + esc(shooter.name) : "") + "</div>";
  html += "<table class='fireBd' style='width:100%;border-collapse:collapse'>" + rows.map((r) => r[2] ? "<tr><td colspan='2' class='fbModsRow'><span class='muted'>" + r[0] + ":</span> " + r[1] + "</td></tr>" : "<tr><td>" + r[0] + "</td><td style='text-align:right'>" + r[1] + "</td></tr>").join("") + "</table>";
  if (!bd.ok) html += "<div style='color:#a03030'>Огонь невозможен: " + esc(FIRE_REASON_RU[bd.reason] || bd.reason || "—") + "</div>";
  const aw = (bd.availableWeapons || []).filter((w) => w.role !== "support");
  if (aw.length > 1) {
    html += "<div>Оружие: <select id='fireWeapon'>" + aw.map((w) => "<option value='" + esc(w.id) + "'" + (w.id === bd.weaponId ? " selected" : "") + ">" +
      esc(w.name || w.id) + " (" + pct(w.pHit) + ")</option>").join("") + "</select></div>";
  }
  return html;
}

export function drawCardSymbol(u) {
  const c = $("cardSym");
  if (!c || !u) return;
  const cc = c.getContext("2d");
  cc.clearRect(0, 0, c.width, c.height);
  const isSingle = u.splitRole === "single" || (u.composition && u.composition.personnel && u.composition.personnel.current === 1);
  if (isSingle && u.weaponIcon) {
    drawOrder140Soldier(cc, c.width / 2, c.height / 2, u.weaponIcon, u.side, 44);
  } else {
    drawOrder140Unit(cc, c.width / 2, c.height / 2, u, 44);
  }
}

/**
 * Разбор движения в клетку под курсором (N-U1).
 * ex — результат game.explainMove; pv — предпросмотр пути или null; cell — клетка cells.json.
 */
export function explainHtml(u, x, y, ex, pv, cell, orderTypeRu) {
  if (!ex) return "";
  const road = ex.road ? "дорога" + (cell && cell.roadSurface ? ", " + (SURF_RU[cell.roadSurface] || cell.roadSurface) : "") + (cell && cell.bridge ? ", мост" : "") : "вне дорог";
  let dist = "";
  if (pv && pv.path) dist = num(pv.distanceM ?? pv.distanceTiles * 100, 0) + " м по маршруту, расход " + num(pv.cost * 100, 0) + " % хода";
  else if (u && u.x === x && u.y === y) dist = "0 м (клетка отряда)";
  else dist = "недостижима за этот ход (по прямой " + num(hexDistM(u.x, u.y, x, y), 0) + " м)";
  const item = (k, v) => "<span class='muted'>" + k + "</span> <b>" + v + "</b>";
  return "<div class='exTitle'><b>" + esc(u.name) + " → " + x + ":" + y + "</b> · " + orderTypeRu + (ex.passable ? "" : " · <b>непроходимо</b>") + "</div>" +
    "<div class='exGrid'>" +
    "<div>" + item("Режим", REGIME_RU[ex.regime] || ex.regime) + "</div>" +
    "<div>" + item("Контакт", ex.inContact ? "да" : "нет") + "</div>" +
    "<div class='wide'>" + item("Дорога", road) + "</div>" +
    "<div>" + item("База", num(ex.baseSpeedKmh) + " км/ч") + "</div>" +
    "<div>" + item("Множитель", "×" + num(ex.multiplier, 2)) + "</div>" +
    "<div>" + item("Скорость", num(ex.speedKmh, 2) + " км/ч") + "</div>" +
    "<div>" + item("Клеток/ход", num(ex.tilesPerTurn, 1)) + "</div>" +
    "<div>" + item("Грунт", GROUND_RU[ex.ground] || ex.ground) + "</div>" +
    "<div class='wide'>" + item("Расстояние", dist) + "</div>" +
    "</div>";
}

let flashTimer = null;
export function flash(msg, ms = 3000) {
  const el = $("flash");
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { el.style.display = "none"; }, ms);
}

const LIGHT_RU_P = { day: "день", twilight: "сумерки", night: "ночь" };
const SECTOR_MODE_RU_P = { stationary: "стоит", movedCovert: "скрытное движение", movedOpen: "открытое движение", observe: "наблюдение" };
const MOVE_RU_P = { stationary: "стоит", movedOpen: "двигался открыто", movedCovert: "двигался скрытно", open: "открыто", covert: "скрытно" };
const deg = (v) => (v === null || v === undefined ? "—" : Math.round(((v % 360) + 360) % 360) + "°");
const km = (cells) => (cells === null || cells === undefined ? "—" : num(cells * 100 / 1000, 1) + " км");

/** Разбор обнаружения из explainDetection. */
export function detectionHtml(obs, tgt, d) {
  const sec = d.sector || {};
  const ob = d.obstacles || {};
  const cs = d.conspicuity || {};
  const cells = ob.cells || [];
  const sum = (k) => cells.reduce((a, c) => a + (c[k] || 0), 0);
  const obst = ob.blocked ? "линия перекрыта" : "перекрытие " + num(ob.opacity || 0, 2) + (ob.threshold !== undefined ? " из " + num(ob.threshold, 1) : "");
  const row = (k, v, wide) => "<span" + (wide ? " class='wide'" : "") + ">" + k + " <b>" + v + "</b></span>";
  return "<div class='exTitle'><b>" + esc(obs.name) + "</b> → <b>" + esc(tgt.name) + "</b>: " +
    (d.detected ? "обнаружен" : "не обнаружен") + "</div><div class='exGrid'>" +
    row("Расстояние", num(d.distance, 1) + " кл. (" + km(d.distance) + ")") +
    row("Обзор", num(d.sight, 1) + " кл.") +
    row("Свет", (LIGHT_RU_P[d.light] || d.light || "—") + " ×" + num(d.lightK, 2)) +
    row("Предел погоды", num(d.weatherLimit, 1) + " кл.") +
    row("R (свет/погода)", num(d.R, 1) + " кл.") +
    row("Дальность с сектором", num(d.effectiveRange, 1) + " кл.") +
    row("Сектор", deg(sec.azimuth) + ", ширина " + deg(sec.width) + " · " + (SECTOR_MODE_RU_P[sec.mode] || sec.mode || "—"), true) +
    row("Цель в секторе", (sec.inside ? "да" : "нет") + " (азимут " + deg(sec.targetAzimuth) + ", ×" + num(d.sectorFactor ?? sec.factor, 2) + ")", true) +
    row("Преграды", obst + (!ob.blocked && ob.threshold !== undefined ? "" : (ob.threshold !== undefined ? ", порог " + num(ob.threshold, 1) : "")) +
      (cells.length ? "; лес " + num(sum("forest"), 2) + ", здания " + num(sum("buildings"), 2) + ", насыпь " + num(sum("embankment"), 2) : ""), true) +
    row("Заметность S", num(cs.S, 2) + " (местность ×" + num(cs.terrainK, 2) + ", движение ×" + num(cs.movementK, 2) +
      (cs.movement ? ", " + (MOVE_RU_P[cs.movement] || cs.movement) : "") + ")", true) +
    row("Итог P", num(d.P, 2)) +
    row("Порог", num(d.threshold, 2)) +
    (d.closeRangeRule ? row("Ближнее правило", "d ≤ 2 в секторе", true) : "") +
    "</div>";
}
