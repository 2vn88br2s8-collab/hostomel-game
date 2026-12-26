// engine/engineering.js — Инженерная подготовка, минные поля, разграждение и разрушение укрытий.
// Чистый headless ES-модуль без зависимости от DOM, детерминированный при передаче rng.

import { hexGridDist, hexNeighbors } from "./hex.js";
import { rollVehicleKillCasualties, vehicleKillOccupants, getTargetComponents } from "./combat.js";

function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

export const FORTIFICATION_ORDER = ["unprepared", "hasty", "prepared", "fortified"];

export const FORTIFICATION_LEVELS = {
  unprepared: {
    id: "unprepared",
    nameRu: "Неподготовленная",
    shortRu: "",
    coverMult: 1.0,
    defenseMult: 1.0,
    order: 0,
  },
  hasty: {
    id: "hasty",
    nameRu: "Поспешная",
    shortRu: "ОК1",
    coverMult: 1.3,
    defenseMult: 1.3,
    order: 1,
  },
  prepared: {
    id: "prepared",
    nameRu: "Подготовленная",
    shortRu: "ОК2",
    coverMult: 1.7,
    defenseMult: 1.7,
    order: 2,
  },
  fortified: {
    id: "fortified",
    nameRu: "Развитая инженерно",
    shortRu: "ОК3",
    coverMult: 2.5,
    defenseMult: 2.5,
    order: 3,
  },
};

export const MINEFIELD_TYPES = {
  at: { id: "at", nameRu: "Противотанковое (ПТ)", shortRu: "ПТМ", affectsVehicles: true, affectsInfantry: false },
  ap: { id: "ap", nameRu: "Противопехотное (ПП)", shortRu: "ППМ", affectsVehicles: false, affectsInfantry: true },
  mixed: { id: "mixed", nameRu: "Смешанное (ПТ+ПП)", shortRu: "СМ", affectsVehicles: true, affectsInfantry: true },
  controllable: { id: "controllable", nameRu: "Управляемое (УМП)", shortRu: "УМП", affectsVehicles: true, affectsInfantry: true, controllable: true },
};

export const DEFAULT_ENGINEERING_RULES = {
  digTurnsInfantry: 3,
  digTurnsEngineerVehicle: 1,
  manualLayTurns: 4,
  minelayerLayTurns: 1,
  manualBreachTurns: 3,
  rollerBreachTurns: 1,
  lineChargePrepTurns: 3,
  lineChargeBreachTurns: 1,
  commandDetonateMaxRangeHexes: 15,
  atMineVehicleHitChance: 0.7,
  atMineDestroyChance: 0.55,
  apMineCasualtyRate: 0.22,
  apMineSuppression: 45,
  apMineMoraleDrop: 18,
  atMineSuppression: 35,
  atMineMoraleDrop: 15,
  buildingDegradeMinCaliberMm: 122,
  basementDegradeMinCaliberMm: 152,
  stoneDamagePenaltyPerHit: 0.18,
  stoneDamageMaxPenalty: 0.60,
  basementDamagePenaltyPerHit: 0.25,
  basementDamageMaxPenalty: 0.85,
  tag: "допущение",
};

const ENGINEER_VEHICLE_IDS = new Set([
  "imr", "pzm", "bat", "gmz", "ur77", "mine_roller", "btr_trencher", "mtu", "tmm",
]);

const MINELAYER_VEHICLE_IDS = new Set(["gmz", "minelayer", "umz"]);

export function hexKey(q, r) {
  return `${q},${r}`;
}

export function initEngineering(state) {
  if (!state) return null;
  state.fortifications = state.fortifications && typeof state.fortifications === "object" ? state.fortifications : {};
  state.minefields = state.minefields && typeof state.minefields === "object" ? state.minefields : {};
  state.buildingDamage = state.buildingDamage && typeof state.buildingDamage === "object" ? state.buildingDamage : {};
  return {
    fortifications: state.fortifications,
    minefields: state.minefields,
    buildingDamage: state.buildingDamage,
  };
}

export function isEngineeringVehicle(unit) {
  if (!unit) return false;
  if (unit.role === "engineer_vehicle" || unit.isEngineerVehicle === true) return true;
  const eq = unit.composition && Array.isArray(unit.composition.equipment) ? unit.composition.equipment : [];
  for (const e of eq) {
    if (e && (e.present || 0) > 0 && ENGINEER_VEHICLE_IDS.has(e.id)) return true;
  }
  return false;
}

export function isMinelayerUnit(unit) {
  if (!unit) return false;
  if (unit.role === "minelayer" || unit.isMinelayer === true) return true;
  const eq = unit.composition && Array.isArray(unit.composition.equipment) ? unit.composition.equipment : [];
  for (const e of eq) {
    if (e && (e.present || 0) > 0 && MINELAYER_VEHICLE_IDS.has(e.id)) return true;
  }
  return false;
}

export function getFortification(state, q, r) {
  const k = hexKey(q, r);
  const rec = state && state.fortifications ? state.fortifications[k] : null;
  const levelId = rec && FORTIFICATION_LEVELS[rec.level] ? rec.level : "unprepared";
  const def = FORTIFICATION_LEVELS[levelId];
  return {
    q, r,
    level: levelId,
    nameRu: def.nameRu,
    shortRu: def.shortRu,
    coverMult: def.coverMult,
    defenseMult: def.defenseMult,
    order: def.order,
    progress: rec ? (rec.progress || 0) : 0,
    side: rec ? (rec.side || null) : null,
  };
}

export function setFortification(state, q, r, level, side = null) {
  if (!state) return null;
  if (!state.fortifications) state.fortifications = {};
  const levelId = FORTIFICATION_LEVELS[level] ? level : "unprepared";
  const k = hexKey(q, r);
  if (levelId === "unprepared") {
    delete state.fortifications[k];
    return getFortification(state, q, r);
  }
  state.fortifications[k] = {
    q, r,
    level: levelId,
    progress: 0,
    lastWorkedTurn: state.turn || 1,
    side: side || null,
  };
  return getFortification(state, q, r);
}

/**
 * Итоговый множитель защиты гекса с учётом инженерного оборудования и разрушения зданий.
 * Возвращает { fortMult, coverPenalty, effectiveHitMult }.
 * effectiveHitMult < 1 снижает вероятность попадания противника; > 1 повышает при разрушении укрытий.
 */
export function getHexDefenseMultiplier(state, q, r) {
  const fort = getFortification(state, q, r);
  const k = hexKey(q, r);
  const dmg = state && state.buildingDamage ? state.buildingDamage[k] : null;
  const coverPenalty = dmg && typeof dmg.coverPenalty === "number" ? clamp(dmg.coverPenalty, 0, 0.85) : 0;
  const fortMult = fort.defenseMult || 1.0;
  const effectiveHitMult = clamp((1 / fortMult) * (1 + coverPenalty), 0.25, 1.85);
  return {
    level: fort.level,
    fortMult,
    coverPenalty,
    effectiveHitMult: Math.round(effectiveHitMult * 1000) / 1000,
    stoneDamage: dmg ? (dmg.stoneDamage || 0) : 0,
    basementDamage: dmg ? (dmg.basementDamage || 0) : 0,
  };
}

/**
 * Продвинуть окапывание / инженерное оборудование гекса на 1 ход.
 * Пехота: 1 уровень за 3 хода; инженерная техника (ИМР/ПЗМ): 1 уровень за 1 ход (~100 м/ход).
 */
export function advanceDigging(state, unit, turn, rules = DEFAULT_ENGINEERING_RULES) {
  if (!state || !unit || !unit.alive) return { ok: false, reason: "некорректный отряд" };
  if (!state.fortifications) state.fortifications = {};
  const cfg = Object.assign({}, DEFAULT_ENGINEERING_RULES, rules || {});
  const q = unit.x;
  const r = unit.y;
  const k = hexKey(q, r);
  const cur = state.fortifications[k] || { q, r, level: "unprepared", progress: 0, lastWorkedTurn: null, side: unit.side };
  const idx = FORTIFICATION_ORDER.indexOf(cur.level);
  if (idx >= FORTIFICATION_ORDER.length - 1) {
    unit.dugIn = true;
    return {
      ok: true,
      advanced: false,
      promoted: false,
      fromLevel: cur.level,
      toLevel: cur.level,
      progress: 0,
      required: 0,
      reason: "максимальный уровень инженерной подготовки",
    };
  }

  const engVeh = isEngineeringVehicle(unit);
  const required = engVeh ? Math.max(1, cfg.digTurnsEngineerVehicle) : Math.max(1, cfg.digTurnsInfantry);
  const fromLevel = cur.level;
  cur.progress = (cur.progress || 0) + 1;
  cur.lastWorkedTurn = turn;
  cur.side = unit.side;

  let promoted = false;
  if (cur.progress >= required) {
    cur.level = FORTIFICATION_ORDER[idx + 1];
    cur.progress = 0;
    promoted = true;
    unit.dugIn = true;
  }
  state.fortifications[k] = cur;

  return {
    ok: true,
    advanced: true,
    promoted,
    fromLevel,
    toLevel: cur.level,
    progress: cur.progress,
    required,
    byEngineerVehicle: engVeh,
    defenseMult: FORTIFICATION_LEVELS[cur.level].defenseMult,
  };
}

/**
 * Разрушение укрытий в застройке и подвалах при попаданиях крупного калибра:
 * - калибр >= 122 мм разрушает каменные здания (повышает уязвимость укрытия);
 * - калибр >= 152 мм разрушает подвалы и может снизить уровень фортификации.
 */
export function degradeHexCover(state, q, r, caliberMm, hits = 1, rules = DEFAULT_ENGINEERING_RULES) {
  if (!state) return { degraded: false, reason: "нет состояния" };
  const cfg = Object.assign({}, DEFAULT_ENGINEERING_RULES, rules || {});
  const cal = Number(caliberMm) || 0;
  const n = Math.max(1, Math.round(Number(hits) || 1));

  if (cal < cfg.buildingDegradeMinCaliberMm) {
    return { degraded: false, caliberMm: cal, stoneDamage: 0, basementDamage: 0, coverPenalty: 0, fortDemoted: false };
  }

  if (!state.buildingDamage) state.buildingDamage = {};
  const k = hexKey(q, r);
  const rec = state.buildingDamage[k] || { q, r, stoneDamage: 0, basementDamage: 0, coverPenalty: 0 };

  rec.stoneDamage += n;
  const affectsBasement = cal >= cfg.basementDegradeMinCaliberMm;
  if (affectsBasement) {
    rec.basementDamage += n;
    rec.coverPenalty = clamp(
      rec.coverPenalty + n * cfg.basementDamagePenaltyPerHit,
      0,
      cfg.basementDamageMaxPenalty
    );
  } else {
    rec.coverPenalty = clamp(
      rec.coverPenalty + n * cfg.stoneDamagePenaltyPerHit,
      0,
      cfg.stoneDamageMaxPenalty
    );
  }
  rec.coverPenalty = Math.round(rec.coverPenalty * 1000) / 1000;
  state.buildingDamage[k] = rec;

  let fortDemoted = false;
  let newFortLevel = null;
  if (affectsBasement && state.fortifications && state.fortifications[k] && rec.basementDamage >= 2) {
    const f = state.fortifications[k];
    const idx = FORTIFICATION_ORDER.indexOf(f.level);
    if (idx > 0) {
      f.level = FORTIFICATION_ORDER[idx - 1];
      f.progress = 0;
      fortDemoted = true;
      newFortLevel = f.level;
      if (f.level === "unprepared") delete state.fortifications[k];
    }
  }

  return {
    degraded: true,
    caliberMm: cal,
    affectsStone: true,
    affectsBasement,
    stoneDamage: rec.stoneDamage,
    basementDamage: rec.basementDamage,
    coverPenalty: rec.coverPenalty,
    fortDemoted,
    newFortLevel,
  };
}

/**
 * Немедленная постановка минного поля на гекс (для сценария, тестов или завершённой укладки).
 */
export function placeMinefield(state, spec) {
  if (!state || !spec) return null;
  if (!state.minefields) state.minefields = {};
  const q = Math.round(Number(spec.q));
  const r = Math.round(Number(spec.r));
  const side = spec.side || "zsu";
  const type = MINEFIELD_TYPES[spec.type] ? spec.type : "mixed";
  const k = hexKey(q, r);
  const detectedBy = {
    rf: side === "rf" || !!(spec.detectedBy && spec.detectedBy.rf),
    zsu: side === "zsu" || !!(spec.detectedBy && spec.detectedBy.zsu),
  };
  const mf = {
    q, r,
    side,
    type,
    armed: spec.armed !== undefined ? !!spec.armed : true,
    detectedBy,
    breached: !!spec.breached,
    depthHexes: spec.depthHexes === 3 ? 3 : 1,
    selfDestructTurn: typeof spec.selfDestructTurn === "number" ? spec.selfDestructTurn : null,
    layingProgress: typeof spec.layingProgress === "number" ? spec.layingProgress : 0,
    layingRequired: typeof spec.layingRequired === "number" ? spec.layingRequired : 0,
    breachProgress: 0,
    breachMethod: null,
    breachRequired: 0,
  };
  state.minefields[k] = mf;
  return clone(mf);
}

/**
 * Установка минного поля отрядом (вручную: 3–5 ходов, взвод заградителей: 1 ход).
 */
export function advanceMineLaying(state, unit, spec = {}, turn = 1, rules = DEFAULT_ENGINEERING_RULES) {
  if (!state || !unit || !unit.alive) return { ok: false, reason: "некорректный отряд" };
  if (!state.minefields) state.minefields = {};
  const cfg = Object.assign({}, DEFAULT_ENGINEERING_RULES, rules || {});
  const q = typeof spec.q === "number" ? spec.q : unit.x;
  const r = typeof spec.r === "number" ? spec.r : unit.y;
  const k = hexKey(q, r);
  const type = MINEFIELD_TYPES[spec.type] ? spec.type : "mixed";
  const depthHexes = spec.depthHexes === 3 ? 3 : 1;
  const fast = isMinelayerUnit(unit) || spec.byMinelayer === true;
  const required = fast ? Math.max(1, cfg.minelayerLayTurns) : Math.max(3, Math.min(5, cfg.manualLayTurns));

  let mf = state.minefields[k];
  if (!mf || mf.layingRequired === 0) {
    mf = {
      q, r,
      side: unit.side,
      type,
      armed: false,
      detectedBy: { rf: unit.side === "rf", zsu: unit.side === "zsu" },
      breached: false,
      depthHexes,
      selfDestructTurn: typeof spec.selfDestructTurn === "number" ? spec.selfDestructTurn : null,
      layingProgress: 0,
      layingRequired: required,
      breachProgress: 0,
      breachMethod: null,
      breachRequired: 0,
    };
    state.minefields[k] = mf;
  }

  mf.layingProgress = (mf.layingProgress || 0) + 1;
  const completed = mf.layingProgress >= mf.layingRequired;
  if (completed) {
    mf.layingRequired = 0;
    mf.layingProgress = 0;
    mf.armed = spec.armed !== undefined ? !!spec.armed : true;
  }

  return {
    ok: true,
    q, r,
    type: mf.type,
    completed,
    progress: completed ? required : mf.layingProgress,
    required,
    byMinelayer: fast,
    minefield: clone(mf),
  };
}

/**
 * Переключение управляемого минного поля (боевой / безопасный режим в пределах 1 хода).
 */
export function toggleControllableMinefield(state, q, r, side, armed) {
  if (!state || !state.minefields) return { ok: false, reason: "нет минных полей" };
  const k = hexKey(q, r);
  const mf = state.minefields[k];
  if (!mf) return { ok: false, reason: "в указанном гексе нет минного поля" };
  if (mf.side !== side) return { ok: false, reason: "управлять можно только своим минным полем" };
  if (mf.type !== "controllable") return { ok: false, reason: "минное поле не является управляемым" };
  if (mf.breached) return { ok: false, reason: "минное поле уже разминировано" };
  mf.armed = armed === undefined ? !mf.armed : !!armed;
  return { ok: true, q, r, armed: mf.armed, minefield: clone(mf) };
}

/**
 * Обнаружение минного поля разведкой / сапёрами.
 */
export function detectMinefield(state, q, r, side) {
  if (!state || !state.minefields) return { detected: false, minefield: null };
  const k = hexKey(q, r);
  const mf = state.minefields[k];
  if (!mf) return { detected: false, minefield: null };
  if (!mf.detectedBy) mf.detectedBy = { rf: false, zsu: false };
  const wasDetected = !!mf.detectedBy[side];
  mf.detectedBy[side] = true;
  return { detected: true, newlyDetected: !wasDetected, minefield: clone(mf) };
}

/**
 * Проделывание прохода в минном поле:
 * - manual: вручную (3–4 хода, низкий риск вне огня)
 * - roller: трал (1–2 хода)
 * - line_charge: реактивная установка разминирования (подготовка 3 хода + пробитие 1 ход; при prepped=true — 1 ход)
 */
export function advanceBreaching(state, unit, q, r, method = "manual", turn = 1, rules = DEFAULT_ENGINEERING_RULES, opts = {}) {
  if (!state || !state.minefields || !unit || !unit.alive) return { ok: false, reason: "нет цели для разминирования" };
  const cfg = Object.assign({}, DEFAULT_ENGINEERING_RULES, rules || {});
  const k = hexKey(q, r);
  const mf = state.minefields[k];
  if (!mf) return { ok: false, reason: "в указанном гексе нет минного поля" };
  if (mf.breached) return { ok: true, completed: true, method, q, r, alreadyBreached: true };

  const m = (method === "roller" || method === "line_charge") ? method : "manual";
  let required = cfg.manualBreachTurns;
  if (m === "roller") required = cfg.rollerBreachTurns;
  else if (m === "line_charge") {
    required = opts.prepped ? cfg.lineChargeBreachTurns : (cfg.lineChargePrepTurns + cfg.lineChargeBreachTurns);
  }

  if (mf.breachMethod !== m) {
    mf.breachMethod = m;
    mf.breachProgress = 0;
    mf.breachRequired = required;
  }
  mf.breachProgress = (mf.breachProgress || 0) + 1;
  mf.detectedBy = mf.detectedBy || { rf: false, zsu: false };
  mf.detectedBy[unit.side] = true;

  const completed = mf.breachProgress >= required;
  if (completed) {
    mf.breached = true;
    mf.armed = false;
    mf.detectedBy.rf = true;
    mf.detectedBy.zsu = true;
  }

  return {
    ok: true,
    q, r,
    method: m,
    completed,
    progress: mf.breachProgress,
    required,
    minefield: clone(mf),
  };
}

function applyPersonnelMineCasualties(unit, rate, rng) {
  const rand = rng ? () => rng.next() : () => Math.random();
  let lost = 0;
  if (unit.composition && unit.composition.personnel && typeof unit.composition.personnel.current === "number") {
    const cur = unit.composition.personnel.current;
    if (cur > 0 && rate > 0) {
      const expected = cur * rate;
      const base = Math.floor(expected);
      const frac = expected - base;
      lost = Math.min(cur, Math.max(1, base + (rand() < frac ? 1 : 0)));
      unit.composition.personnel.current = Math.max(0, cur - lost);
    }
  } else if (typeof unit.health === "number" && unit.health > 0 && rate > 0) {
    lost = Math.min(unit.health, Math.max(1, Math.round(unit.health * rate)));
    unit.health = Math.max(0, unit.health - lost);
  }
  return lost;
}

/**
 * Подрыв управляемого / ПП минного поля по команде наблюдателя в пределах 15 гексов (1500 м) и прямой видимости.
 */
export function commandDetonateMinefield(state, q, r, side, observerUnit, rng, ctx = {}) {
  if (!state || !state.minefields) return { ok: false, reason: "нет минных полей" };
  const cfg = Object.assign({}, DEFAULT_ENGINEERING_RULES, (ctx && ctx.rules) || {});
  const k = hexKey(q, r);
  const mf = state.minefields[k];
  if (!mf) return { ok: false, reason: "в указанном гексе нет минного поля" };
  if (mf.side !== side) return { ok: false, reason: "подрыв по команде возможен только для своего поля" };
  if (mf.breached) return { ok: false, reason: "минное поле уже разминировано" };
  if (mf.type !== "controllable" && mf.type !== "ap" && mf.type !== "mixed") {
    return { ok: false, reason: "тип минного поля не поддерживает подрыв по команде" };
  }
  if (!observerUnit || !observerUnit.alive || observerUnit.side !== side) {
    return { ok: false, reason: "требуется живой наблюдатель своей стороны" };
  }
  const dist = hexGridDist(observerUnit.x, observerUnit.y, q, r);
  if (dist > cfg.commandDetonateMaxRangeHexes) {
    return { ok: false, reason: `цель за пределами дальности управления (${dist} > ${cfg.commandDetonateMaxRangeHexes} гексов)`, dist };
  }
  if (typeof ctx.hasLos === "function" && !ctx.hasLos(observerUnit, q, r)) {
    return { ok: false, reason: "нет прямой видимости на минное поле" };
  }

  const targets = (state.units || []).filter((u) => u.alive && u.side !== side && u.x === q && u.y === r);
  const affected = [];
  let totalCasualties = 0;
  for (const u of targets) {
    const lost = applyPersonnelMineCasualties(u, cfg.apMineCasualtyRate, rng);
    const prevSup = u.suppression || 0;
    u.suppression = clamp(prevSup + cfg.apMineSuppression, 0, 100);
    u.morale = clamp((u.morale !== undefined ? u.morale : 100) - cfg.apMineMoraleDrop, 0, 100);
    u.underFireThisTurn = true;
    if (u.suppression >= 60 && u.moraleState === "steady") u.moraleState = "suppressed";
    totalCasualties += lost;
    affected.push({ id: u.id, side: u.side, lostPersonnel: lost, suppressionAdded: Math.round(u.suppression - prevSup) });
  }

  mf.detectedBy = { rf: true, zsu: true };
  return {
    ok: true,
    q, r,
    dist,
    observerId: observerUnit.id,
    affectedUnits: affected,
    totalCasualties,
  };
}

/**
 * Проверка срабатывания минного поля при входе отряда в гекс (q, r).
 * - Если поле управляемое и в безопасном режиме (armed === false) или проделан проход (breached) — проход свободен.
 * - ПТ/смешанные/управляемые поражают технику (обездвиживание или подбитие с броском потерь экипажа/десанта из шага 4).
 * - ПП/смешанные/управляемые поражают спешенную пехоту (потери + тяжёлое подавление + остановка движения).
 * - При срабатывании поле автоматически отмечается обнаруженным для вошедшей стороны.
 */
export function triggerMinefieldOnEntry(state, unit, q, r, rng, gameRules = null, opts = {}) {
  if (!state || !state.minefields || !unit || !unit.alive) return { triggered: false };
  const k = hexKey(q, r);
  const mf = state.minefields[k];
  if (!mf) return { triggered: false };
  if (mf.breached) return { triggered: false, reason: "breached" };
  if (mf.layingRequired && mf.layingRequired > 0) return { triggered: false, reason: "laying" };
  if (!mf.armed) return { triggered: false, reason: "safe_mode" };

  const cfg = Object.assign({}, DEFAULT_ENGINEERING_RULES, (opts && opts.engineeringRules) || {});
  const typeDef = MINEFIELD_TYPES[mf.type] || MINEFIELD_TYPES.mixed;
  const rand = rng ? () => rng.next() : () => Math.random();
  const onMarch = opts.onMarch === true || unit.marchingThisTurn === true;

  const comp = getTargetComponents(unit, gameRules, { onMarch });
  const hasVehicles = comp.vehiclesAlive > 0;
  const hasDismounted = comp.dismountedPersonnel > 0 || (!hasVehicles && comp.personnel > 0);

  let vehicleHit = false;
  let vehicleDestroyed = false;
  let vehicleImmobilized = false;
  let vehicleCasualties = null;
  let infantryCasualties = 0;
  let suppressionAdded = 0;
  let moraleDropped = 0;
  let haltMovement = false;

  // 1. Противотанковый эффект
  if (typeDef.affectsVehicles && hasVehicles) {
    if (rand() < cfg.atMineVehicleHitChance) {
      vehicleHit = true;
      haltMovement = true;
      const eqList = (unit.composition && Array.isArray(unit.composition.equipment))
        ? unit.composition.equipment.filter((e) => e && (e.present || 0) > 0)
        : [];
      const targetEq = eqList[0] || null;
      if (targetEq && rand() < cfg.atMineDestroyChance) {
        vehicleDestroyed = true;
        const occ = vehicleKillOccupants(unit, targetEq.id, gameRules, {
          onMarch,
          aliveVehiclesBeforeHit: comp.vehiclesAlive,
        });
        targetEq.present = Math.max(0, targetEq.present - 1);
        const roll = rollVehicleKillCasualties(occ.crewInside, occ.passengersInside, rng, gameRules);
        vehicleCasualties = Object.assign({}, roll, { eqId: targetEq.id, posture: occ.posture });
        if (unit.composition && unit.composition.personnel && typeof unit.composition.personnel.current === "number") {
          unit.composition.personnel.current = Math.max(0, unit.composition.personnel.current - roll.outOfAction);
        }
        unit.lightWounded = (unit.lightWounded || 0) + roll.woundedLight;
        suppressionAdded += (cfg.atMineSuppression || 0) + (roll.extraSuppression || 0);
        moraleDropped += (cfg.atMineMoraleDrop || 0) + (roll.extraMoraleDrop || 0);
      } else {
        vehicleImmobilized = true;
        suppressionAdded += cfg.atMineSuppression;
        moraleDropped += cfg.atMineMoraleDrop;
      }
    }
  }

  // 2. Противопехотный эффект
  if (typeDef.affectsInfantry && hasDismounted) {
    const lost = applyPersonnelMineCasualties(unit, cfg.apMineCasualtyRate, rng);
    infantryCasualties += lost;
    suppressionAdded += cfg.apMineSuppression;
    moraleDropped += cfg.apMineMoraleDrop;
    haltMovement = true;
  }

  const triggered = vehicleHit || infantryCasualties > 0 || (typeDef.affectsInfantry && hasDismounted);
  if (!triggered) return { triggered: false, reason: "no_matching_target" };

  mf.detectedBy = mf.detectedBy || { rf: false, zsu: false };
  mf.detectedBy[unit.side] = true;

  const prevSup = unit.suppression || 0;
  unit.suppression = clamp(prevSup + suppressionAdded, 0, 100);
  unit.morale = clamp((unit.morale !== undefined ? unit.morale : 100) - moraleDropped, 0, 100);
  unit.underFireThisTurn = true;
  if (unit.suppression >= 60 && unit.moraleState === "steady") unit.moraleState = "suppressed";

  return {
    triggered: true,
    q, r,
    mineType: mf.type,
    mineSide: mf.side,
    vehicleHit,
    vehicleDestroyed,
    vehicleImmobilized,
    vehicleCasualties,
    infantryCasualties,
    suppressionAdded: Math.round(unit.suppression - prevSup),
    moraleDropped: Math.round(moraleDropped),
    haltMovement,
  };
}

/**
 * Завершение хода для инженерного слоя: самоликвидация мин с истёкшим selfDestructTurn.
 */
export function processEngineeringTurnEnd(state, turn) {
  if (!state || !state.minefields) return [];
  const expired = [];
  for (const [k, mf] of Object.entries(state.minefields)) {
    if (typeof mf.selfDestructTurn === "number" && mf.selfDestructTurn <= turn) {
      expired.push({ q: mf.q, r: mf.r, side: mf.side, type: mf.type });
      delete state.minefields[k];
    }
  }
  return expired;
}

/**
 * Автоматическая инженерная разведка смежных гексов для разведотрядов и сапёров.
 */
export function autoReconAdjacentMinefields(state, unit) {
  if (!state || !state.minefields || !unit || !unit.alive) return [];
  const isReconOrEng = unit.type === "recon" || unit.type === "engineer" || isEngineeringVehicle(unit);
  if (!isReconOrEng) return [];
  const found = [];
  for (const [nx, ny] of hexNeighbors(unit.x, unit.y)) {
    const res = detectMinefield(state, nx, ny, unit.side);
    if (res.detected && res.newlyDetected) {
      found.push({ q: nx, r: ny, type: res.minefield.type, side: res.minefield.side });
    }
  }
  return found;
}

/**
 * Срез инженерного слоя для отображения конкретной стороне (с соблюдением тумана войны).
 */
export function getEngineeringView(state, side, fogEnabled = true) {
  if (!state) return { fortifications: [], minefields: [], buildingDamage: [] };
  const fortifications = Object.values(state.fortifications || {}).map((f) => {
    const def = FORTIFICATION_LEVELS[f.level] || FORTIFICATION_LEVELS.unprepared;
    return {
      q: f.q, r: f.r,
      level: f.level,
      nameRu: def.nameRu,
      shortRu: def.shortRu,
      defenseMult: def.defenseMult,
      progress: f.progress || 0,
      side: f.side || null,
    };
  });
  const minefields = Object.values(state.minefields || {})
    .filter((mf) => !fogEnabled || mf.side === side || (mf.detectedBy && mf.detectedBy[side]))
    .map((mf) => clone(mf));
  const buildingDamage = Object.values(state.buildingDamage || {}).map((d) => clone(d));
  return { fortifications, minefields, buildingDamage };
}
