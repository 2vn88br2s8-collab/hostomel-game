// tools/aar/causal_log.js — объяснимый журнал причин боя FragO.
// Чистый ES-модуль без DOM: работает в браузере и в Node.
// Разбирает события state.log движка (seq, turn, step, type, unitId, side, data, visibleTo)
// и возвращает русские карточки: что произошло + почему движок так решил.

export const CAUSAL_TAGS = ["fire", "movement", "morale", "logistics", "command"];

export const TAG_RU = {
  fire: "огонь",
  movement: "движение",
  morale: "мораль",
  logistics: "снабжение",
  command: "управление",
};

export const SIDE_RU = { rf: "РФ", zsu: "ЗСУ" };

export const MORALE_STATE_RU = {
  steady: "устойчив",
  suppressed: "подавлен",
  withdrawing: "отходит",
  incapable: "небоеспособен",
};

export const CONDITION_SCALE_RU = {
  fatigue: "усталость",
  sleepDeprivation: "нехватка сна",
  cold: "замерзание",
  dehydration: "обезвоживание",
  hunger: "голод",
};

const WEAPON_RU = {
  ak74: "АК-74",
  pkm: "ПКМ",
  svd: "СВД",
  nsv: "НСВ-12,7",
  ags17: "АГС-17",
  rpg7_pg7vl: "РПГ-7 (ПГ-7ВЛ)",
  rpg7_pg7vr: "РПГ-7 (ПГ-7ВР)",
  rpg7_tbg7v: "РПГ-7 (ТБГ-7В)",
  rpg7_og7v: "РПГ-7 (ОГ-7В)",
  rpg26: "РПГ-26",
  rpo_a: "РПО-А «Шмель»",
  fagot: "ПТРК «Фагот»",
  konkurs: "ПТРК «Конкурс»",
  kornet: "ПТРК «Корнет»",
  stugna: "ПТРК «Стугна-П»",
  korsar: "ПТРК «Корсар»",
  nlaw: "NLAW",
  javelin: "Javelin",
  igla: "ПЗРК «Игла»",
  strela2m: "ПЗРК «Стрела-2М»",
  stinger: "Stinger",
  "2a42": "30-мм пушка 2А42",
  bmd4m: "БМД-4М (2А70/2А72)",
  "2a28": "73-мм орудие 2А28",
  mortar82: "82-мм миномёт",
  mortar120: "120-мм миномёт",
  tank125: "125-мм танковая пушка",
  d30: "122-мм гаубица Д-30",
};

const EQUIPMENT_RU = {
  bmd: "БМД",
  bmd1: "БМД-1",
  bmd2: "БМД-2",
  bmp: "БМП",
  bmp1: "БМП-1",
  bmp2: "БМП-2",
  btr: "БТР",
  btr80: "БТР-80",
  tank: "танк",
  truck: "грузовик",
};

const COVER_RU = {
  open: "открыто",
  prone: "лёжа на открытом месте",
  trench: "окоп / траншея",
  bunker: "блиндаж",
  brick_1: "кирпичная стена в 1 кирпич",
  brick_2: "кирпичная стена в 2 кирпича",
  brick_2_5: "кирпичная стена в 2,5 кирпича",
  concrete: "железобетон / панельный дом",
  btr_side: "борт лёгкой бронемашины",
  bmp_front: "лоб БМП/БМД",
  bmp_side: "борт БМП/БМД",
  tank_front: "лоб танка",
  tank_side: "борт танка",
  tank_rear: "корма танка",
  forest: "лес",
};

const ORDER_RU = {
  move: "движение",
  covertMove: "скрытное движение",
  hold: "удержание позиции",
  observe: "наблюдение",
  fire: "огонь",
  suppress: "огонь на подавление",
  firePrep: "подготовленный огонь по сектору",
  breakContact: "разрыв контакта с прикрытием",
  rest: "отдых",
  sleep: "сон",
  dropCargo: "оставить груз",
};

const SPLIT_ROLE_RU = {
  maneuver: "манёвренная",
  fire: "огневая",
  cover: "прикрытие",
  recon: "разведка",
  single: "отдельный боец",
};

const MODIFIER_RU = {
  kMoveTarget: "цель движется",
  kPosture: "положение цели (лёжа / техника)",
  kShooterSuppressed: "стрелок подавлен",
  kShooterMoved: "стрелок двигался в этот ход",
  kVisibility: "условия обнаружения / видимости",
  kCoverExposure: "укрытие цели",
  kSupport: "поддержка оружием поддержки",
  kCondition: "состояние бойцов стрелка (усталость, холод и т. п.)",
  kBreakContact: "цель разрывает контакт перекатами",
};

// ---------- утилиты ----------

function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
function num(v) { return typeof v === "number" && isFinite(v); }
function r1(v) { return Math.round(v * 10) / 10; }
function r2(v) { return Math.round(v * 100) / 100; }
function pct(v) { return num(v) ? Math.round(v * 1000) / 10 + "%" : "—"; }
function fmt(v) { return num(v) ? String(r2(v)) : (v === undefined || v === null ? "—" : String(v)); }

export function hexLabel(p) {
  if (Array.isArray(p) && p.length >= 2) return "(" + p[0] + ", " + p[1] + ")";
  if (isObj(p) && num(p.x) && num(p.y)) return "(" + p.x + ", " + p.y + ")";
  return "(?)";
}

function sideRu(s) { return SIDE_RU[s] || s || ""; }

/** Индекс отрядов из state / viewFor(side) / массива отрядов. */
export function buildUnitIndex(stateOrUnits) {
  const idx = new Map();
  let units = [];
  if (Array.isArray(stateOrUnits)) units = stateOrUnits;
  else if (isObj(stateOrUnits) && Array.isArray(stateOrUnits.units)) units = stateOrUnits.units;
  for (const u of units) {
    if (u && u.id) idx.set(u.id, u);
  }
  return idx;
}

function unitOf(ctx, id) {
  if (!id || !ctx) return null;
  if (ctx.unitIndex instanceof Map) return ctx.unitIndex.get(id) || null;
  const idx = buildUnitIndex(ctx.units || ctx.state);
  return idx.get(id) || null;
}

/** Человекочитаемое имя отряда: «Взвод на БМД» или id, если имени нет. */
export function unitName(ctx, id) {
  if (!id) return "—";
  if (ctx && isObj(ctx.unitNames) && ctx.unitNames[id]) return ctx.unitNames[id];
  const u = unitOf(ctx, id);
  if (u && u.name) return u.name;
  return String(id);
}

function unitSideOf(ctx, id, fallback) {
  const u = unitOf(ctx, id);
  return (u && u.side) || fallback || null;
}

export function weaponName(ctx, id) {
  if (!id) return "оружие не указано";
  if (ctx && ctx.weapons) {
    const list = Array.isArray(ctx.weapons) ? ctx.weapons : (Array.isArray(ctx.weapons.weapons) ? ctx.weapons.weapons : null);
    if (list) {
      const w = list.find((x) => x && x.id === id);
      if (w && w.name) return w.name;
    } else if (isObj(ctx.weapons) && ctx.weapons[id]) {
      const w = ctx.weapons[id];
      return typeof w === "string" ? w : (w.name || id);
    }
  }
  return WEAPON_RU[id] || String(id);
}

function equipmentName(id) { return EQUIPMENT_RU[id] || String(id); }
function coverName(id) { return COVER_RU[id] || (id ? String(id) : "не указано"); }
function moraleRu(code, ru) { return ru || MORALE_STATE_RU[code] || code || "—"; }

function targetIdOf(t) {
  if (!t) return null;
  if (typeof t === "string") return t;
  if (isObj(t) && t.unitId) return t.unitId;
  return null;
}

function targetLabel(ctx, t) {
  const id = targetIdOf(t);
  if (id) return unitName(ctx, id);
  if (Array.isArray(t)) return "гекс " + hexLabel(t);
  if (isObj(t) && num(t.x) && num(t.y)) return "гекс " + hexLabel(t);
  return "цель не указана";
}

/** Видно ли событие стороне. side = null | "all" — всё (режим наблюдателя). */
export function isVisibleTo(ev, side) {
  if (!side || side === "all" || side === "both") return true;
  if (!ev || !Array.isArray(ev.visibleTo)) return true;
  return ev.visibleTo.includes(side);
}

function reason(factor, text, value, effect) {
  const r = { factor, text };
  if (value !== undefined) r.value = value;
  if (effect !== undefined) r.effect = effect;
  return r;
}

// ---------- разбор множителей огня ----------

function fireModifierReasons(bd, pHit) {
  const out = [];
  if (!isObj(bd)) return out;
  if (num(bd.distanceM)) {
    out.push(reason("distance", "Дистанция до цели " + Math.round(bd.distanceM) + " м; базовая вероятность попадания " + pct(bd.pBase) + ".", bd.distanceM));
  }
  if (bd.cover) {
    const k = bd.modifiers && bd.modifiers.kCoverExposure;
    out.push(reason("cover", "Укрытие цели: " + coverName(bd.cover) + (num(k) && k !== 1 ? " (множитель " + fmt(k) + ")" : "") + ".", bd.cover));
  }
  const mods = isObj(bd.modifiers) ? bd.modifiers : {};
  for (const [k, v] of Object.entries(mods)) {
    if (!num(v) || k === "kCoverExposure") continue;
    if (Math.abs(v - 1) < 1e-9) continue;
    const dir = v < 1 ? "снижает" : "повышает";
    out.push(reason(k, "Множитель «" + (MODIFIER_RU[k] || k) + "» = " + fmt(v) + " — " + dir + " шанс попадания.", v, v < 1 ? "negative" : "positive"));
  }
  if (num(pHit)) out.push(reason("pHit", "Итоговая вероятность попадания " + pct(pHit) + ".", pHit));
  if (num(bd.pPenetrate)) out.push(reason("pPenetrate", "Вероятность поражающего эффекта при попадании " + pct(bd.pPenetrate) + ".", bd.pPenetrate));
  return out;
}

// ---------- обработчики типов ----------

const H = {};

H.orderAccepted = (ev, ctx, c) => {
  const o = (ev.data && ev.data.order) || {};
  const who = unitName(ctx, ev.unitId);
  const t = ORDER_RU[o.type] || o.type || "приказ";
  c.tags = ["command"];
  c.title = who + ": принят приказ — " + t;
  const bits = [];
  if (Array.isArray(o.path) && o.path.length) {
    bits.push("маршрут из " + o.path.length + " гекс. до " + hexLabel(o.path[o.path.length - 1]));
    c.tags.push("movement");
  }
  if (o.mode) bits.push("режим: " + (o.mode === "march" ? "марш" : o.mode === "combat" ? "боевой" : o.mode));
  if (o.target) { bits.push("цель: " + targetLabel(ctx, o.target)); c.tags.push("fire"); }
  if (o.type === "breakContact") {
    if (o.to) bits.push("отход к " + hexLabel(o.to));
    if (Array.isArray(o.coverBy) && o.coverBy.length) bits.push("прикрывают: " + o.coverBy.map((id) => unitName(ctx, id)).join(", "));
    c.tags.push("movement", "fire");
  }
  if (o.type === "firePrep" && o.sector) bits.push("сектор " + fmt(o.sector.azimuth) + "° шириной " + fmt(o.sector.width) + "°, дальность " + fmt(o.rangeTiles) + " гекс.");
  if (o.type === "observe" && num(o.azimuth)) bits.push("направление " + fmt(o.azimuth) + "°");
  if (o.onContact && o.onContact.action) {
    bits.push("при контакте: " + ({ halt: "остановиться", continue: "продолжать", withdraw: "отойти" }[o.onContact.action] || o.onContact.action));
  }
  c.summary = who + " получил приказ «" + t + "»" + (bits.length ? " (" + bits.join("; ") + ")" : "") + ".";
  c.routine = true;
  c.reasons.push(reason("order", "Приказ отдан командиром стороны " + sideRu(ev.side) + " на этапе планирования и принят движком к исполнению."));
  if (num(o.cost)) c.reasons.push(reason("cost", "Стоимость маршрута " + fmt(o.cost) + " от запаса хода (1,0 = весь ход).", o.cost));
};

H.moveStep = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  c.tags = ["movement"];
  c.title = who + ": шаг " + hexLabel(d.from) + " → " + hexLabel(d.to);
  c.summary = who + " переместился из гекса " + hexLabel(d.from) + " в гекс " + hexLabel(d.to) + (ev.step ? " (шаг движения № " + ev.step + ")" : "") + ".";
  c.reasons.push(reason("order", "Отряд выполнял приказ на движение; шаг сделан одновременно с другими отрядами."));
  c.routine = true;
};

H.moveHalted = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  const why = {
    occupied: "целевой гекс занят другим отрядом, который не уходит",
    sameTile: "в тот же гекс одновременно шли другие отряды",
    swap: "встречный отряд шёл навстречу через тот же переход (обмен местами запрещён)",
  }[d.reason] || ("причина: " + (d.reason || "не указана"));
  c.tags = ["movement"];
  c.title = who + ": движение остановлено в " + hexLabel(d.at);
  c.summary = who + " остановился в гексе " + hexLabel(d.at) + ", не дойдя до " + hexLabel(d.target) + ".";
  c.reasons.push(reason("blocking", "Правило занятости гексов: " + why + ".", d.reason, "negative"));
  c.severity = "notable";
};

H.moveRefused = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  c.tags = ["movement"];
  c.title = who + ": приказ на движение не выполнен";
  if (d.reason === "noFuel") {
    c.tags.push("logistics");
    c.summary = who + " не начал движение: у техники закончилось топливо.";
    c.reasons.push(reason("fuel", "Нет топлива ни в одной из имеющихся машин — скорость отряда 0.", d.reason, "negative"));
  } else if (d.reason === "suppressed") {
    c.tags.push("morale");
    c.summary = who + " не начал движение: отряд подавлен и не смог выполнить приказ.";
    c.reasons.push(reason("suppression", "Подавленный отряд с вероятностью 30% (допущение правил морали) не выполняет приказ на движение в этот ход.", d.reason, "negative"));
  } else {
    c.summary = who + " не начал движение (причина: " + (d.reason || "не указана") + ").";
    c.reasons.push(reason("unknown", "Причина отказа: " + (d.reason || "не указана") + ".", d.reason));
  }
  c.severity = "notable";
};

H.overloaded = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  c.tags = ["movement", "logistics"];
  c.title = who + ": движение невозможно — перегруз";
  c.summary = who + " не двинулся: нагрузка " + fmt(d.kgPerSoldier) + " кг на бойца превышает предел 50 кг.";
  c.reasons.push(reason("weight", "Носимый вес " + fmt(d.kgPerSoldier) + " кг/чел. > 50 кг: движение запрещено, пока лишний груз не оставлен (приказ «оставить груз»).", d.kgPerSoldier, "negative"));
  c.severity = "notable";
};

H.outOfFuel = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  c.tags = ["logistics", "movement"];
  const left = isObj(d.fuelL) ? Object.entries(d.fuelL).map(([k, v]) => equipmentName(k) + ": " + fmt(v) + " л").join(", ") : "";
  c.title = who + ": закончилось топливо";
  c.summary = who + " израсходовал топливо в этот ход" + (left ? " (остаток — " + left + ")" : "") + ".";
  c.reasons.push(reason("fuel", "Топливо списывается за пройденные шаги и работу на месте; остаток дошёл до нуля.", d.fuelL, "negative"));
  c.severity = "notable";
};

H.contactReaction = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  const enemy = unitName(ctx, d.enemy);
  const act = { halt: "остановиться", withdraw: "отойти", continue: "продолжать движение" }[d.action] || d.action;
  c.tags = ["movement", "command"];
  c.title = who + ": реакция на контакт — " + act;
  c.summary = who + " обнаружил противника («" + enemy + "») у гекса " + hexLabel(d.at) + " и выполнил заранее заданное действие при контакте: " + act + ".";
  c.reasons.push(reason("contact", "Новое обнаружение противника в радиусе контакта (8 гексов) во время движения.", d.enemy));
  c.reasons.push(reason("order", "В приказе на движение было указано действие при контакте: " + act + ".", d.action));
  c.severity = "notable";
};

H.withdrawMove = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  c.tags = ["movement", "morale"];
  c.title = who + ": неуправляемый отход " + hexLabel(d.from) + " → " + hexLabel(d.to);
  c.summary = who + " в состоянии «отходит» самовольно отошёл из " + hexLabel(d.from) + " в " + hexLabel(d.to) + ".";
  c.reasons.push(reason("morale", "Мораль отряда упала ниже 40 — состояние «отходит»: приказы игнорируются, отряд уходит от ближайшего известного противника (или к своему пункту управления).", undefined, "negative"));
  c.severity = "critical";
  c.turningPoint = true;
  c.turningScore = 6;
};

H.breakContact = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, d.unitId || ev.unitId);
  c.tags = ["movement", "fire", "command"];
  const cover = Array.isArray(d.coverBy) && d.coverBy.length ? d.coverBy.map((id) => unitName(ctx, id)).join(", ") : null;
  c.title = who + ": разрыв контакта с отходом к " + hexLabel(d.to);
  c.summary = who + " выполняет управляемый разрыв контакта к гексу " + hexLabel(d.to) + "; огонь прикрытия ведёт " + unitName(ctx, d.firerId || ev.unitId) + " из " + weaponName(ctx, d.weapon) + (num(d.ammoSpent) ? ", израсходовано БК: " + fmt(d.ammoSpent) : "") + ".";
  c.reasons.push(reason("order", "Приказ командира «разрыв контакта»: отход перекатами со скоростью 0,75 от боевой."));
  c.reasons.push(reason("cover", cover ? "Отход прикрывают огнём: " + cover + "." : "Отряд прикрывает свой отход собственным огнём."));
  c.reasons.push(reason("ammo", "Для огня прикрытия был боекомплект" + (num(d.ammoSpent) ? " (израсходовано " + fmt(d.ammoSpent) + ")" : "") + ".", d.ammoSpent));
  c.severity = "notable";
};

H.breakContactNoAmmo = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  c.tags = ["movement", "logistics", "fire"];
  c.title = who + ": разрыв контакта без огня прикрытия";
  c.summary = who + " отходит к " + hexLabel(d.to) + " без огня прикрытия — нет боекомплекта.";
  c.reasons.push(reason("ammo", "Ни у отходящего отряда, ни у назначенных прикрывающих не осталось БК для огня по обнаруженному противнику.", d.coverBy, "negative"));
  c.severity = "notable";
};

H.fire = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, d.shooter || ev.unitId);
  const tgt = targetLabel(ctx, d.target);
  c.tags = ["fire"];
  c.title = who + " → " + tgt + ": огонь из " + weaponName(ctx, d.weapon);
  c.summary = who + " ведёт " + (d.prep ? "подготовленный огонь по сектору" : "огонь") + " по «" + tgt + "» из " + weaponName(ctx, d.weapon) + "; вероятность попадания " + pct(d.pHit) + ".";
  c.reasons.push(reason("order", d.prep ? "Сработал подготовленный огонь: противник вошёл в заданный сектор и дальность." : "Отряд выполнял приказ на огонь (или огонь прикрытия при разрыве контакта)."));
  for (const r of fireModifierReasons(d.breakdown, d.pHit)) c.reasons.push(r);
  if (d.ammo) c.reasons.push(reason("ammo", "Тип боеприпаса: " + d.ammo + ".", d.ammo));
  c.routine = true;
};

H.hit = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, d.shooter || ev.unitId);
  const tgt = targetLabel(ctx, d.target);
  const hasTarget = !!targetIdOf(d.target);
  c.tags = ["fire"];
  if (!hasTarget) {
    c.title = who + ": попадание в " + tgt;
    c.summary = who + " навесным огнём из " + weaponName(ctx, d.weapon) + " попал в " + tgt + ", где отряда не оказалось.";
    c.reasons.push(reason("hit", "Бросок на попадание успешен; в гексе нет обнаруженной цели."));
  } else if (d.effect) {
    c.title = who + " → " + tgt + ": попадание с поражением";
    c.summary = who + " попал в «" + tgt + "» из " + weaponName(ctx, d.weapon) + ", и попадание дало поражающий эффект.";
    c.reasons.push(reason("hit", "Бросок на попадание успешен.", undefined, "positive"));
    c.reasons.push(reason("penetration", "Бросок на поражающий эффект успешен (вероятность " + pct(d.pPenetrate) + ").", d.pPenetrate, "positive"));
    c.severity = "notable";
  } else {
    c.title = who + " → " + tgt + ": попадание без поражения";
    c.summary = who + " попал в «" + tgt + "» из " + weaponName(ctx, d.weapon) + ", но укрытие/броня выдержали — потерь нет, только дополнительное подавление.";
    c.reasons.push(reason("hit", "Бросок на попадание успешен."));
    c.reasons.push(reason("penetration", "Бросок на поражающий эффект неудачен (вероятность " + pct(d.pPenetrate) + "): цель защищена укрытием или бронёй.", d.pPenetrate, "negative"));
  }
};

H.miss = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, d.shooter || ev.unitId);
  const tgt = targetLabel(ctx, d.target);
  c.tags = ["fire"];
  c.title = who + " → " + tgt + ": промах";
  c.summary = who + " открыл огонь по «" + tgt + "» из " + weaponName(ctx, d.weapon) + " и промахнулся.";
  c.reasons.push(reason("hit", "Бросок на попадание превысил вероятность попадания, рассчитанную по дистанции, укрытию и множителям (см. карточку выстрела).", undefined, "negative"));
  c.routine = true;
};

H.fireSkipped = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  const tgt = d.target ? " по «" + targetLabel(ctx, d.target) + "»" : "";
  c.tags = ["fire"];
  c.title = who + ": огонь не открыт";
  const map = {
    morale: () => {
      c.tags.push("morale");
      c.summary = who + " не открыл огонь: состояние «" + moraleRu(d.state) + "».";
      c.reasons.push(reason("morale", "Отряд в состоянии «" + moraleRu(d.state) + "» не ведёт огонь (отход или небоеспособность).", d.state, "negative"));
    },
    noAmmo: () => {
      c.tags.push("logistics");
      c.summary = who + " не открыл огонь" + tgt + ": закончился боекомплект" + (d.weapon ? " для " + weaponName(ctx, d.weapon) : "") + ".";
      c.reasons.push(reason("ammo", "Боекомплект для выбранного оружия исчерпан.", d.weapon, "negative"));
    },
    losBlocked: () => {
      c.summary = who + " не открыл огонь" + tgt + ": линия видимости перекрыта.";
      c.reasons.push(reason("los", "Между стрелком и целью есть препятствие, перекрывающее линию видимости; огонь прямой наводкой невозможен.", undefined, "negative"));
    },
    outOfRange: () => {
      c.summary = who + " не открыл огонь" + tgt + ": цель вне дальности оружия.";
      c.reasons.push(reason("distance", "Дистанция до цели больше эффективной дальности доступного оружия или меньше минимальной.", undefined, "negative"));
    },
    notDetected: () => {
      c.summary = who + " не открыл огонь" + tgt + ": цель не обнаружена или уже выбыла.";
      c.reasons.push(reason("visibility", "Цель не обнаружена стороной (туман войны) или выбыла из боя к моменту стрельбы.", undefined, "negative"));
    },
    noWeapon: () => {
      c.summary = who + " не открыл огонь" + tgt + ": нет подходящего оружия.";
      c.reasons.push(reason("weapon", "Нет доступного оружия, способного поразить эту цель (например, огонь по гексу возможен только навесным оружием).", undefined, "negative"));
    },
    noTarget: () => {
      c.summary = who + " не открыл огонь: цель не задана.";
      c.reasons.push(reason("order", "В приказе не указана цель."));
    },
  };
  (map[d.reason] || (() => {
    c.summary = who + " не открыл огонь" + tgt + " (причина: " + (d.reason || "не указана") + ").";
    c.reasons.push(reason("unknown", "Причина: " + (d.reason || "не указана") + ".", d.reason));
  }))();
};

H.losses = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  c.tags = ["fire"];
  const parts = [];
  if (d.personnel > 0) parts.push("личный состав −" + d.personnel);
  const eq = Array.isArray(d.equipment) ? d.equipment : [];
  for (const e of eq) parts.push(equipmentName(e.id) + " −" + e.lost);
  c.title = who + ": потери (" + (parts.join(", ") || "нет") + ")";
  c.summary = "«" + who + "» (" + sideRu(ev.side) + ") понёс потери: " + (parts.join(", ") || "без изменений") + ".";
  c.reasons.push(reason("hit", "Потери возникают, когда попадание дало поражающий эффект: для пехоты — по типу боеприпаса, для техники — с шансом уничтожения машины и потерей части экипажа."));
  if (d.personnel > 0) c.reasons.push(reason("morale", "Каждая потеря л/с добавляет подавление и снижает мораль пропорционально доле потерь.", d.personnel, "negative"));
  if (eq.length) c.reasons.push(reason("morale", "Потеря техники дополнительно снижает мораль.", eq, "negative"));
  c.severity = (d.personnel >= 3 || eq.length) ? "critical" : "notable";
  c.turningPoint = true;
  c.turningScore = 4 + (d.personnel || 0) + eq.length * 3;
};

H.suppressed = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  c.tags = ["morale", "fire"];
  c.title = who + ": подавлен (подавление " + fmt(d.suppression) + ")";
  if (d.byEvent) {
    c.tags.push("command");
    c.summary = "«" + who + "» подавлен событием сценария («" + d.byEvent + "»); подавление " + fmt(d.suppression) + ".";
    c.reasons.push(reason("scenario", "Сценарный обстрел: отряд находился на клетках полосы и получил подавление без потерь.", d.byEvent, "negative"));
  } else {
    c.summary = "«" + who + "» подавлен огнём противника; подавление " + fmt(d.suppression) + " (порог 40).";
    c.reasons.push(reason("suppression", "Подавление растёт за каждый обстрел (+15 × множитель оружия: пулемёты ×1,2, АГС/миномёты/артиллерия ×1,5), за попадание без поражения (+10) и за потери л/с (+5 за человека). Порог подавления — 40.", d.suppression, "negative"));
  }
  c.reasons.push(reason("effect", "Подавленный отряд стреляет с множителем 0,6 и с вероятностью 30% не выполняет приказ на движение."));
  c.severity = "notable";
  c.turningScore = 2;
};

H.moraleChanged = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  const before = moraleRu(d.stateBefore, d.stateBeforeRu);
  const after = moraleRu(d.stateAfter, d.stateAfterRu);
  c.tags = ["morale"];
  c.title = who + ": «" + before + "» → «" + after + "»";
  c.summary = "Моральное состояние «" + who + "» изменилось: «" + before + "» → «" + after + "» (мораль " + fmt(d.morale) + ", подавление " + fmt(d.suppression) + ").";
  if (d.recovered) {
    c.summary = "«" + who + "» восстановил боеспособность: «" + before + "» → «" + after + "» (мораль " + fmt(d.morale) + ", подавление " + fmt(d.suppression) + ").";
    c.reasons.push(reason("recovery", "За ход по отряду не было огня: подавление −20, мораль +5" + (d.nearHq ? "; рядом свой пункт управления (в пределах 3 гексов): ещё −10 подавления и +5 морали" : "") + ".", d.nearHq, "positive"));
  } else if (d.byCondition) {
    c.tags.push("logistics");
    c.reasons.push(reason("condition", "Мораль снижена из-за состояния бойцов: каждая шкала ≥ 50 даёт −1 за ход, ≥ 80 — −3 за ход.", undefined, "negative"));
  } else if (d.byEvent) {
    c.reasons.push(reason("scenario", "Изменение вызвано событием сценария.", d.byEvent));
  } else {
    c.reasons.push(reason("morale", "Мораль меняется под огнём (−3 за каждый обстрел), от потерь л/с (−40 × доля потерь) и потерь техники (−10 за машину).", d.morale));
  }
  const rules = [];
  if (num(d.morale)) rules.push("мораль " + fmt(d.morale));
  if (num(d.suppression)) rules.push("подавление " + fmt(d.suppression));
  c.reasons.push(reason("thresholds", "Пороги: «подавлен» при подавлении ≥ 40; «отходит» при морали < 40; «небоеспособен» при морали < 15 или если осталось < 30% л/с" + (rules.length ? " (сейчас " + rules.join(", ") + ")" : "") + "."));
  const bad = d.stateAfter === "withdrawing" || d.stateAfter === "incapable";
  c.severity = bad ? "critical" : "notable";
  if (bad) { c.turningPoint = true; c.turningScore = d.stateAfter === "incapable" ? 7 : 6; }
};

H.destroyed = (ev, ctx, c) => {
  const who = unitName(ctx, ev.unitId);
  c.tags = ["fire", "morale"];
  c.title = who + ": выбыл из боя";
  c.summary = "«" + who + "» (" + sideRu(ev.side) + ") выбыл из боя" + (ev.data && ev.data.text ? ": " + ev.data.text : "") + ".";
  c.reasons.push(reason("losses", "Личный состав отряда дошёл до нуля (или health = 0, если численность неизвестна).", undefined, "negative"));
  c.severity = "critical";
  c.turningPoint = true;
  c.turningScore = 9;
};

H.scenarioEvent = (ev, ctx, c) => {
  const d = ev.data || {};
  c.tags = ["command", "fire"];
  const aff = Array.isArray(d.affected) ? d.affected : [];
  c.title = "Событие сценария" + (d.localTime ? " (" + d.localTime + ")" : "");
  c.summary = (d.text || "Событие сценария") + (aff.length ? ". Затронуты: " + aff.map((id) => unitName(ctx, id)).join(", ") : ". Никто не затронут") + ".";
  c.reasons.push(reason("scenario", "Событие задано сценарием на этот ход (" + (d.eventId || "без id") + ") и разрешается в начале хода.", d.eventId));
  c.severity = "notable";
  c.turningPoint = aff.length > 0;
  c.turningScore = 3;
};

H.sleepInterrupted = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  c.tags = ["morale", "command"];
  const why = [];
  if (d.underFire) why.push("отряд попал под огонь");
  if (d.seesEnemy) why.push("отряд обнаружил противника");
  c.title = who + ": сон прерван";
  c.summary = who + " не смог поспать: " + (why.join(" и ") || "причина не указана") + ".";
  c.reasons.push(reason("sleep", "Сон прерывается, если отряд под огнём или видит противника; восстановление усталости и сна не засчитывается.", undefined, "negative"));
};

H.dropCargo = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  c.tags = ["logistics"];
  c.title = who + ": оставлен груз (" + fmt(d.droppedKg) + " кг)";
  c.summary = who + " оставил " + fmt(d.droppedKg) + " кг груза; нагрузка теперь " + fmt(d.kgPerSoldier) + " кг на бойца.";
  c.reasons.push(reason("weight", d.droppedKg > 0 ? "Груз оставлен по приказу, чтобы снизить нагрузку (перегруз > 50 кг блокирует движение)." : "Оставлять было нечего: дополнительного груза нет или нагрузка уже в норме.", d.droppedKg));
};

H.splitUnit = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, d.parentId || ev.unitId);
  c.tags = ["command"];
  const parts = Array.isArray(d.parts) ? d.parts : [];
  c.title = who + ": разделён на " + parts.length + " части";
  c.summary = "«" + who + "» разделён на: " + parts.map((p) => (p.name || p.id) + " (" + p.personnel + " чел., " + (SPLIT_ROLE_RU[p.splitRole] || p.splitRole || "без роли") + ")").join("; ") + ".";
  c.reasons.push(reason("order", "Команда командира splitUnit на этапе планирования (0 ходов): состав, оружие и запасы распределены между частями."));
};

H.mergeUnits = (ev, ctx, c) => {
  const d = ev.data || {};
  c.tags = ["command"];
  const ids = Array.isArray(d.mergedIds) ? d.mergedIds : [];
  c.title = "Объединение подгрупп в «" + unitName(ctx, d.resultId || ev.unitId) + "»";
  c.summary = "Подгруппы " + ids.join(", ") + " объединены в «" + unitName(ctx, d.resultId || ev.unitId) + "»" + (num(d.personnel) ? " (" + d.personnel + " чел.)" : "") + ".";
  c.reasons.push(reason("order", "Команда командира mergeUnits: части одного исходного отряда в одном гексе объединяются; л/с, оружие и запасы складываются."));
};

H.detected = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  c.tags = ["command"];
  const by = Array.isArray(d.by) ? d.by.map((id) => unitName(ctx, id)).join(", ") : "";
  c.title = "Обнаружен противник: " + who;
  c.summary = "Обнаружен «" + who + "» (" + sideRu(ev.side) + ") в гексе " + hexLabel(d.at) + (by ? "; обнаружили: " + by : "") + (d.duringMovement ? " — во время движения" : "") + (d.initial ? " — на начало боя" : "") + ".";
  c.reasons.push(reason("visibility", "Вероятность обнаружения зависит от дистанции, линии видимости, местности, погоды (VWTF), движения и наблюдения цели."));
  c.severity = "notable";
};

H.contactLost = (ev, ctx, c) => {
  const d = ev.data || {};
  const who = unitName(ctx, ev.unitId);
  c.tags = ["command"];
  c.title = "Контакт потерян: " + who;
  c.summary = "Контакт с «" + who + "» потерян; последняя известная позиция " + hexLabel(d.lastKnown) + ".";
  c.reasons.push(reason("visibility", "Ни один наблюдатель стороны больше не обнаруживает цель; остаётся маркер последней известной позиции."));
};

H.victoryCheck = (ev, ctx, c) => {
  const d = ev.data || {};
  c.tags = ["command"];
  if (d.result) {
    c.title = "Проверка победы: бой завершён";
    c.summary = "Итог: победа стороны " + sideRu(d.result.winner) + ". " + (d.result.reason || "");
    c.severity = "notable";
  } else {
    c.title = "Проверка победы: бой продолжается";
    c.summary = "Условия окончания боя на этом ходу не выполнены.";
    c.routine = true;
  }
  c.reasons.push(reason("victory", "Бой заканчивается, если у атакующих не осталось отрядов, либо после последнего хода — по контролю полосы."));
};

H.gameEnd = (ev, ctx, c) => {
  const d = ev.data || {};
  c.tags = ["command"];
  c.title = "Бой окончен: победа стороны " + sideRu(d.winner);
  c.summary = "Бой окончен. Победитель: " + sideRu(d.winner) + ". " + (d.reason || "");
  c.reasons.push(reason("victory", d.reason || "Выполнено условие окончания боя."));
  if (d.details) {
    const dt = d.details;
    c.reasons.push(reason("runway", "На полосе отрядов РФ: " + fmt(dt.attackersOnRunway) + "; оборона на полосе: " + (dt.defenderOnRunway ? "есть" : "нет") + "; оборона рядом с полосой: " + (dt.defenderAdjacent ? "есть" : "нет") + ".", dt));
  }
  c.severity = "critical";
  c.turningPoint = true;
  c.turningScore = 8;
};

H.weatherChanged = (ev, ctx, c) => {
  const d = ev.data || {};
  c.tags = ["command"];
  c.title = "Погода изменилась";
  c.summary = "Изменились погодные условия" + (d.text ? ": " + d.text : "") + ".";
  c.reasons.push(reason("weather", "Погода по протоколу VWTF влияет на видимость, обнаружение и состояние бойцов."));
};

H.jfsRequested = (ev, ctx, c) => {
  const d = ev.data || {};
  c.tags = ["command", "fire"];
  c.side = d.side || ev.side || null;
  const eff = d.effectName || d.effectId || "эффект ОВгП";
  c.title = "Запрос ОВгП: «" + eff + "» по " + hexLabel(d);
  c.summary = "Сторона " + sideRu(d.side) + " запросила эффект ОВгП «" + eff + "» по " + hexLabel(d)
    + " (стоимость " + fmt(d.cost || 1) + ", остаток " + fmt(d.remainingAfter) + "/" + fmt(d.quota) + ").";
  c.reasons.push(reason(
    "jfs_chain",
    "Запрос направлен по цепочке ОВгП в старший штаб (задержка " + fmt(d.delayTurns || 1) + " ход — удар запланирован на ход " + fmt(d.executeTurn) + ").",
    { executeTurn: d.executeTurn, delayTurns: d.delayTurns }
  ));
  if (d.friendlyFireWarning) {
    c.severity = "warn";
    c.reasons.push(reason(
      "friendly_fire",
      "Предупреждение безопасности: в радиусе 1 гекса от цели находятся свои отряды (" + (d.friendlyFireUnits || []).map((id) => unitName(ctx, id)).join(", ") + ").",
      { friendlyFireUnits: d.friendlyFireUnits }
    ));
  }
};

H.jfsBlocked = (ev, ctx, c) => {
  const d = ev.data || {};
  c.tags = ["command", "fire"];
  c.side = d.side || ev.side || null;
  const eff = d.effectName || d.effectId || "удар ОВгП";
  c.severity = "warn";
  c.title = "ОВгП отклонено FSCM (" + (d.zoneCode || d.zoneType || "зона") + "): «" + eff + "»";
  c.summary = "Запрос ОВгП «" + eff + "» по " + hexLabel(d) + " заблокирован мерой координации огня " + (d.zoneCode || d.zoneType || "") + ".";
  c.reasons.push(reason(
    "fscm",
    d.reason || ("Цель находится в зоне " + (d.zoneType === "NFA" ? "неведения огня (ЗНВ/NFA)" : "ограничения огня (ЗОВ/RFA)") + "."),
    { zoneId: d.zoneId, zoneType: d.zoneType }
  ));
};

H.jfsExecuted = (ev, ctx, c) => {
  const d = ev.data || {};
  c.tags = ["fire", "command"];
  c.side = d.side || ev.side || null;
  const eff = d.effectName || d.effectId || "удар ОВгП";
  const cas = num(d.totalCasualties) ? d.totalCasualties : 0;
  const veh = num(d.totalVehiclesLost) ? d.totalVehiclesLost : 0;
  const sup = num(d.totalSuppression) ? d.totalSuppression : 0;
  const affCount = Array.isArray(d.affectedUnits) ? d.affectedUnits.length : 0;
  c.title = "Удар ОВгП: «" + eff + "» по " + hexLabel(d);
  if (d.effectId === "smoke") {
    c.summary = "Поставлена дымовая завеса по " + hexLabel(d) + " (" + (d.affectedHexes ? d.affectedHexes.length : 1) + " гекс., на " + fmt(d.durationTurns || 2) + " хода).";
    c.reasons.push(reason("jfs_smoke", "Дымовая завеса перекрывает линию видимости (LOS) через задымлённые гексы."));
  } else if (d.effectId === "illuminate") {
    c.summary = "Освещён район " + hexLabel(d) + " на " + fmt(d.durationTurns || 2) + " хода.";
    c.reasons.push(reason("jfs_illum", "Освещение усиливает дальность и шанс обнаружения целей в районе (×1,25) и снижает штраф сумерек/ночи."));
  } else {
    c.summary = "Выполнен удар ОВгП «" + eff + "» по " + hexLabel(d)
      + ": задето отрядов — " + affCount
      + (cas > 0 ? ", потери л/с — " + cas : "")
      + (veh > 0 ? ", техника — " + veh : "")
      + (sup > 0 ? ", подавление +" + sup : "") + ".";
    c.reasons.push(reason(
      "jfs_effect",
      "Старший штаб выполнил запрошенный эффект «" + eff + "» по целевому району (" + (d.affectedHexes ? d.affectedHexes.length : 1) + " гекс.).",
      { effectId: d.effectId, totalCasualties: cas, totalSuppression: sup }
    ));
    if (d.effectId === "interdict") {
      c.reasons.push(reason("jfs_interdict", "Район находится под воспрещением на " + fmt(d.durationTurns || 2) + " хода (скорость движения через гексы ×0,55)."));
    }
    if (d.effectId === "neutralize") {
      c.reasons.push(reason("jfs_neutralize", "Укрытия и фортификации на целевом гексе повреждены (−50% защиты на " + fmt(d.durationTurns || 4) + " хода)."));
    }
  }
  if (d.friendlyFireHit) {
    c.severity = "critical";
    c.reasons.push(reason("friendly_fire_hit", "Внимание: под удар ОВгП попали собственные подразделения в зоне поражения!"));
  } else if (cas >= 3 || veh >= 1 || d.effectId === "destroy") {
    c.severity = "critical";
  } else if (affCount > 0) {
    c.severity = "warn";
  }
  if (cas >= 2 || veh >= 1 || d.friendlyFireHit) {
    c.turningPoint = true;
    c.turningScore = Math.min(10, 4 + cas + veh * 3 + (d.friendlyFireHit ? 3 : 0));
  }
};

/** Все типы событий, которые пишет engine/game.js (плюс weatherChanged из formats.md 5.4). */
export const KNOWN_EVENT_TYPES = Object.keys(H);

/**
 * Объяснить одно событие журнала.
 * @param {object} ev событие state.log
 * @param {object} [ctx] { state | units, unitNames, weapons, side }
 * @returns {object} карточка
 */
export function explainEvent(ev, ctx = {}) {
  const e = isObj(ev) ? ev : { type: String(ev) };
  const c = {
    seq: num(e.seq) ? e.seq : null,
    turn: num(e.turn) ? e.turn : null,
    step: num(e.step) ? e.step : 0,
    type: e.type || "unknown",
    unitId: e.unitId || null,
    side: e.side || null,
    unitName: e.unitId ? unitName(ctx, e.unitId) : null,
    title: "",
    summary: "",
    why: "",
    reasons: [],
    tags: [],
    severity: "info",
    turningPoint: false,
    turningScore: 0,
    routine: false,
    known: true,
    visibleTo: Array.isArray(e.visibleTo) ? e.visibleTo.slice() : null,
  };
  try {
    const fn = H[e.type];
    if (fn) {
      fn(e, ctx || {}, c);
    } else {
      c.known = false;
      const who = e.unitId ? unitName(ctx, e.unitId) + ": " : "";
      c.title = who + "событие «" + (e.type || "без типа") + "»";
      let dataTxt = "";
      try { dataTxt = e.data && Object.keys(e.data).length ? JSON.stringify(e.data) : ""; } catch (_) { dataTxt = ""; }
      c.summary = who + "событие типа «" + (e.type || "без типа") + "»" + (dataTxt ? " " + dataTxt : "") + ".";
      c.reasons.push(reason("unknown", "Тип события пока не описан в журнале причин — показаны исходные данные."));
      c.tags = ["command"];
    }
  } catch (err) {
    c.known = false;
    c.title = c.title || ("Событие «" + (e.type || "без типа") + "»");
    c.summary = c.summary || ("Событие «" + (e.type || "без типа") + "» (данные неполные).");
    c.reasons.push(reason("parse", "Не удалось полностью разобрать данные события."));
  }
  c.tags = Array.from(new Set(c.tags.filter((t) => CAUSAL_TAGS.includes(t))));
  if (!c.tags.length) c.tags = ["command"];
  c.why = c.reasons.map((r) => r.text).join(" ");
  c.relatedUnitIds = relatedUnits(e);
  return c;
}

function relatedUnits(e) {
  const ids = new Set();
  if (e.unitId) ids.add(e.unitId);
  const d = isObj(e.data) ? e.data : {};
  for (const k of ["shooter", "firerId", "enemy", "parentId", "resultId"]) if (typeof d[k] === "string") ids.add(d[k]);
  const t = targetIdOf(d.target);
  if (t) ids.add(t);
  for (const k of ["by", "coverBy", "affected", "mergedIds"]) if (Array.isArray(d[k])) for (const x of d[k]) if (typeof x === "string") ids.add(x);
  if (Array.isArray(d.parts)) for (const p of d.parts) if (p && p.id) ids.add(p.id);
  return Array.from(ids);
}

/**
 * Построить объяснимую ленту боя.
 * @param {object[]} log state.log (или getEventLog())
 * @param {object} [state] getState() / viewFor(side) — для имён отрядов
 * @param {string|null} [side] "rf" | "zsu" | null/"all" — фильтр по visibleTo
 * @param {object} [opts] { weapons, unitNames, includeRoutine = true }
 */
export function buildCausalTimeline(log, state, side, opts = {}) {
  const events = Array.isArray(log) ? log : (isObj(log) && Array.isArray(log.log) ? log.log : []);
  const ctx = {
    state,
    unitIndex: buildUnitIndex(opts.units || state),
    unitNames: opts.unitNames,
    weapons: opts.weapons,
    side,
  };
  // Имена отрядов, исчезнувших из состояния (выбыли/объединены), можно взять из initialState.
  if (opts.initialState) {
    for (const [id, u] of buildUnitIndex(opts.initialState)) if (!ctx.unitIndex.has(id)) ctx.unitIndex.set(id, u);
  }
  const visible = events.filter((e) => isVisibleTo(e, side));
  let cards = visible.map((e) => explainEvent(e, ctx));
  cards.sort((a, b) => ((a.turn || 0) - (b.turn || 0)) || ((a.seq || 0) - (b.seq || 0)));
  if (opts.includeRoutine === false) cards = cards.filter((c) => !c.routine);

  // Привязать к промаху/попаданию вероятность из предшествующего выстрела того же стрелка.
  const lastFire = new Map();
  for (const c of cards) {
    const src = visible.find((e) => e.seq === c.seq);
    const shooter = src && src.data ? (src.data.shooter || src.unitId) : c.unitId;
    if (c.type === "fire" && src) lastFire.set(shooter + "@" + c.turn, src.data);
    if ((c.type === "miss" || c.type === "hit") && src) {
      const f = lastFire.get(shooter + "@" + c.turn);
      if (f) {
        if (num(f.pHit)) {
          c.reasons.unshift(reason("pHit", "Вероятность попадания этого выстрела была " + pct(f.pHit) + ".", f.pHit));
        }
        if (c.type === "miss" && f.breakdown) {
          for (const r of fireModifierReasons(f.breakdown, null)) if (r.factor !== "pPenetrate") c.reasons.push(r);
        }
        c.why = c.reasons.map((r) => r.text).join(" ");
        c.pHit = f.pHit;
      }
    }
  }

  const counts = { fire: 0, movement: 0, morale: 0, logistics: 0, command: 0 };
  const byType = {};
  for (const c of cards) {
    for (const t of c.tags) counts[t] = (counts[t] || 0) + 1;
    byType[c.type] = (byType[c.type] || 0) + 1;
  }
  const seenTp = new Set();
  const turningPoints = cards.filter((c) => c.turningPoint).slice().sort((a, b) => b.turningScore - a.turningScore || (a.seq || 0) - (b.seq || 0))
    .filter((c) => {
      // повторяющийся неуправляемый отход одного отряда — одно переломное событие
      if (c.type !== "withdrawMove") return true;
      const k = "withdrawMove:" + c.unitId;
      if (seenTp.has(k)) return false;
      seenTp.add(k);
      return true;
    });
  return {
    schema: "frago-causal-timeline-v1",
    side: side || "all",
    totalEvents: events.length,
    visibleEvents: visible.length,
    hiddenEvents: events.length - visible.length,
    cards,
    counts,
    byType,
    turningPoints,
  };
}

/**
 * Отфильтровать карточки ленты.
 * filter: { tags?: string[], unitId?: string, turn?: number, turnFrom?, turnTo?, severity?, query?: string, hideRoutine?: bool, turningOnly?: bool }
 */
export function filterCausalCards(cards, filter = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const f = filter || {};
  const q = typeof f.query === "string" ? f.query.trim().toLowerCase() : "";
  return list.filter((c) => {
    if (Array.isArray(f.tags) && f.tags.length && !f.tags.some((t) => c.tags.includes(t))) return false;
    if (f.unitId && !(c.relatedUnitIds || []).includes(f.unitId) && c.unitId !== f.unitId) return false;
    if (num(f.turn) && c.turn !== f.turn) return false;
    if (num(f.turnFrom) && (c.turn || 0) < f.turnFrom) return false;
    if (num(f.turnTo) && (c.turn || 0) > f.turnTo) return false;
    if (f.severity && c.severity !== f.severity) return false;
    if (f.hideRoutine && c.routine) return false;
    if (f.turningOnly && !c.turningPoint) return false;
    if (q && !((c.title + " " + c.summary + " " + c.why + " " + (c.unitId || "")).toLowerCase().includes(q))) return false;
    return true;
  });
}

/** Сгруппировать карточки по ходам: [{ turn, cards }]. */
export function groupCardsByTurn(cards) {
  const m = new Map();
  for (const c of Array.isArray(cards) ? cards : []) {
    const t = c.turn || 0;
    if (!m.has(t)) m.set(t, []);
    m.get(t).push(c);
  }
  return Array.from(m.entries()).sort((a, b) => a[0] - b[0]).map(([turn, cs]) => ({ turn, cards: cs }));
}
