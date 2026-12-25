// Состояние бойцов (5 шкал 0–100) и перенос между боями carryOver (formats.md 12.B).
// Чистые функции без DOM.

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function r2(v) { return Math.round(v * 100) / 100; }
function r3(v) { return Math.round(v * 1000) / 1000; }

export const CONDITION_SCALES = ["fatigue", "sleepDeprivation", "cold", "dehydration", "hunger"];

export const DEFAULT_CONDITION_RULES = {
  scales: CONDITION_SCALES,
  fatigue: { march: 2, combat: 3, covert: 3, fire: 1, hold: 1, observe: 1, breakContact: 3, rest: -3, sleep: -6, extremeTempMult: 1.25, extremeColdC: -15, extremeHotC: 30 },
  sleepDeprivation: { perAwakeTurn: 0.1, perSleepHour: -10 },
  cold: { thresholdC: 5, windTempBelowC: 10, windFactor: 2, ratePerDeg: 0.1, coverK: { shelter: 0.7, open: 1.0 }, moveK: { moving: 0.6, stationary: 1.0 }, recoveryPerTurn: -1 },
  dehydration: { noWaterBase: 1.0, noWaterHeavy: 1.5 },
  hunger: { noFoodPerTurn: 0.25 },
  penalties: { warnAt: 50, warnSpeedMult: 0.9, warnHitMult: 0.95, warnMoralePerTurn: -1, severeAt: 80, severeSpeedMult: 0.75, severeHitMult: 0.85, severeMoralePerTurn: -3, minTotalMult: 0.4 },
  xp: { underFireNotWithdrawing: 1, enemyVehicleDestroyed: 5, max: 100 },
};

export function conditionRulesOf(rules) {
  const src = (rules && rules.condition) || {};
  return {
    scales: src.scales || CONDITION_SCALES,
    fatigue: Object.assign({}, DEFAULT_CONDITION_RULES.fatigue, src.fatigue || {}),
    sleepDeprivation: Object.assign({}, DEFAULT_CONDITION_RULES.sleepDeprivation, src.sleepDeprivation || {}),
    cold: Object.assign({}, DEFAULT_CONDITION_RULES.cold, src.cold || {}),
    dehydration: Object.assign({}, DEFAULT_CONDITION_RULES.dehydration, src.dehydration || {}),
    hunger: Object.assign({}, DEFAULT_CONDITION_RULES.hunger, src.hunger || {}),
    penalties: Object.assign({}, DEFAULT_CONDITION_RULES.penalties, src.penalties || {}),
    xp: Object.assign({}, DEFAULT_CONDITION_RULES.xp, src.xp || {}),
  };
}

export function initUnitCondition() {
  return { fatigue: 0, sleepDeprivation: 0, cold: 0, dehydration: 0, hunger: 0 };
}

export function initCarryOver(unit) {
  const sup = unit && unit.supply;
  return {
    personnelLosses: 0,
    equipmentLost: {},
    fatigue: 0,
    sleepDeprivation: 0,
    cold: 0,
    dehydration: 0,
    hunger: 0,
    ammo: sup && sup.ammo ? Object.assign({}, sup.ammo) : {},
    fuelL: sup && sup.fuelL ? Object.assign({}, sup.fuelL) : {},
    waterL: sup ? (sup.waterL || 0) : 0,
    foodKg: sup ? (sup.foodKg || 0) : 0,
    xp: 0,
  };
}

/** Ощущаемая температура T_ощ = T − 2 × v_ветра при T < 10 °C (formats.md 12.B). */
export function calcFeelsLikeC(tempC, windMps, rules) {
  if (typeof tempC !== "number") return 15;
  const cr = conditionRulesOf(rules);
  const w = typeof windMps === "number" ? Math.max(0, windMps) : 0;
  if (tempC < cr.cold.windTempBelowC) return r2(tempC - cr.cold.windFactor * w);
  return r2(tempC);
}

/** Есть ли укрытие от ветра/холода в клетке (застройка или лес). */
export function isShelterCell(cell) {
  if (!cell) return false;
  if (cell.legacy === "B" || cell.legacy === "F") return true;
  if ((cell.buildingDensity || 0) >= 20 || (cell.treeCover || 0) >= 35) return true;
  return false;
}

/** Штрафы от 5 шкал состояния (formats.md 12.B). */
export function conditionPenalties(cond, rules) {
  const c = cond || initUnitCondition();
  const cr = conditionRulesOf(rules);
  const p = cr.penalties;
  let speedMult = 1;
  let hitMult = 1;
  let moraleDelta = 0;
  const warnings = [];

  for (const scale of CONDITION_SCALES) {
    const val = typeof c[scale] === "number" ? c[scale] : 0;
    if (val >= p.severeAt) {
      speedMult = Math.min(speedMult, p.severeSpeedMult);
      hitMult = Math.min(hitMult, p.severeHitMult);
      moraleDelta += p.severeMoralePerTurn;
      warnings.push({ scale, level: "severe", value: val });
    } else if (val >= p.warnAt) {
      speedMult = Math.min(speedMult, p.warnSpeedMult);
      hitMult = Math.min(hitMult, p.warnHitMult);
      moraleDelta += p.warnMoralePerTurn;
      warnings.push({ scale, level: "warn", value: val });
    }
  }

  return {
    speedMult: r3(Math.max(p.minTotalMult, speedMult)),
    hitMult: r3(Math.max(p.minTotalMult, hitMult)),
    moraleDelta,
    warnings,
  };
}

/** Обновление 5 шкал состояния за один ход (formats.md 12.B). */
export function updateUnitCondition(unit, ctx, rules) {
  if (!unit.condition) unit.condition = initUnitCondition();
  const cr = conditionRulesOf(rules);
  const before = Object.assign({}, unit.condition);
  const activity = (ctx && ctx.activity) || "hold";
  const moved = !!(ctx && ctx.moved);
  const moveRegime = (ctx && ctx.moveRegime) || "combat";
  const weightFatigueMult = (ctx && typeof ctx.weightFatigueMult === "number") ? ctx.weightFatigueMult : 1;
  const turnMinutes = (ctx && ctx.turnMinutes) || 12;
  const weather = ctx && ctx.weather;
  const tempC = weather && typeof weather.temperatureC === "number" ? weather.temperatureC : 4;
  const windMps = weather && weather.wind && typeof weather.wind.speedMps === "number" ? weather.wind.speedMps : 2;
  const sleepActive = activity === "sleep" && !(ctx && ctx.sleepInterrupted);

  // 1. Усталость
  let dFatigue = 0;
  if (sleepActive) {
    dFatigue = cr.fatigue.sleep;
  } else if (activity === "rest") {
    dFatigue = cr.fatigue.rest;
  } else {
    if (activity === "breakContact") dFatigue = cr.fatigue.breakContact;
    else if (moved) {
      if (moveRegime === "march") dFatigue = cr.fatigue.march;
      else if (moveRegime === "covert") dFatigue = cr.fatigue.covert;
      else dFatigue = cr.fatigue.combat;
    } else if (activity === "fire") {
      dFatigue = cr.fatigue.fire;
    } else {
      dFatigue = cr.fatigue.hold;
    }
    if (dFatigue > 0) {
      dFatigue *= weightFatigueMult;
      if (tempC < cr.fatigue.extremeColdC || tempC > cr.fatigue.extremeHotC) {
        dFatigue *= cr.fatigue.extremeTempMult;
      }
    }
  }
  unit.condition.fatigue = clamp(r2(unit.condition.fatigue + dFatigue), 0, 100);

  // 2. Нехватка сна
  let dSleep = 0;
  if (sleepActive) {
    dSleep = cr.sleepDeprivation.perSleepHour * (turnMinutes / 60);
  } else {
    dSleep = cr.sleepDeprivation.perAwakeTurn;
  }
  unit.condition.sleepDeprivation = clamp(r2(unit.condition.sleepDeprivation + dSleep), 0, 100);

  // 3. Замерзание
  const feelsLike = calcFeelsLikeC(tempC, windMps, rules);
  let dCold = 0;
  if (feelsLike < cr.cold.thresholdC) {
    const kCover = isShelterCell(ctx && ctx.cell) ? cr.cold.coverK.shelter : cr.cold.coverK.open;
    const kMove = moved ? cr.cold.moveK.moving : cr.cold.moveK.stationary;
    dCold = (cr.cold.thresholdC - feelsLike) * cr.cold.ratePerDeg * kCover * kMove;
  } else {
    dCold = cr.cold.recoveryPerTurn;
  }
  unit.condition.cold = clamp(r2(unit.condition.cold + dCold), 0, 100);

  // 4. Обезвоживание
  let dDehydr = 0;
  if (ctx && ctx.outOfWater) {
    const heavy = moved || tempC > 30;
    dDehydr = heavy ? cr.dehydration.noWaterHeavy : cr.dehydration.noWaterBase;
    unit.condition.dehydration = clamp(r2(unit.condition.dehydration + dDehydr), 0, 100);
  } else {
    unit.condition.dehydration = 0;
  }

  // 5. Голод
  let dHunger = 0;
  if (ctx && ctx.outOfFood) {
    dHunger = cr.hunger.noFoodPerTurn;
    unit.condition.hunger = clamp(r2(unit.condition.hunger + dHunger), 0, 100);
  } else {
    unit.condition.hunger = 0;
  }

  const penalties = conditionPenalties(unit.condition, rules);
  return {
    before,
    after: Object.assign({}, unit.condition),
    feelsLikeC: feelsLike,
    penalties,
  };
}

/** Собрать итоговый блок carryOver для исходного отряда (с объединением подгрупп). */
export function buildCarryOver(units, rootUnitId, initialUnit) {
  const group = units.filter((u) => (u.rootUnitId || u.id) === rootUnitId);
  if (!group.length) return null;

  let curPers = 0;
  let totalWeight = 0;
  const scales = { fatigue: 0, sleepDeprivation: 0, cold: 0, dehydration: 0, hunger: 0 };
  const ammo = {};
  const fuelL = {};
  let waterL = 0;
  let foodKg = 0;
  let xp = 0;

  for (const u of group) {
    const p = u.composition && u.composition.personnel;
    const n = u.alive ? (p && typeof p.current === "number" ? p.current : (p && p.authorized) || 0) : 0;
    curPers += n;
    const w = Math.max(1, n);
    totalWeight += w;
    const c = u.condition || initUnitCondition();
    for (const k of CONDITION_SCALES) scales[k] += (c[k] || 0) * w;
    if (u.supply) {
      for (const [wid, cnt] of Object.entries(u.supply.ammo || {})) ammo[wid] = (ammo[wid] || 0) + cnt;
      for (const [vid, l] of Object.entries(u.supply.fuelL || {})) fuelL[vid] = r2((fuelL[vid] || 0) + l);
      waterL += u.supply.waterL || 0;
      foodKg += u.supply.foodKg || 0;
    }
    xp = Math.max(xp, (u.carryOver && u.carryOver.xp) || u.xp || 0);
  }

  for (const k of CONDITION_SCALES) scales[k] = totalWeight > 0 ? r2(scales[k] / totalWeight) : 0;

  const initPers = initialUnit && initialUnit.composition && initialUnit.composition.personnel && typeof initialUnit.composition.personnel.authorized === "number"
    ? initialUnit.composition.personnel.authorized
    : curPers;
  const personnelLosses = Math.max(0, initPers - curPers);

  const equipmentLost = {};
  if (initialUnit && initialUnit.composition && Array.isArray(initialUnit.composition.equipment)) {
    const curEq = {};
    for (const u of group) {
      if (!u.alive) continue;
      for (const e of (u.composition && u.composition.equipment) || []) {
        curEq[e.id] = (curEq[e.id] || 0) + (typeof e.present === "number" ? e.present : 0);
      }
    }
    for (const e of initialUnit.composition.equipment) {
      const initCnt = typeof e.present === "number" ? e.present : (typeof e.count === "number" ? e.count : 0);
      const lost = Math.max(0, initCnt - (curEq[e.id] || 0));
      if (lost > 0) equipmentLost[e.id] = lost;
    }
  }

  return {
    unitId: rootUnitId,
    personnelLosses,
    equipmentLost,
    fatigue: scales.fatigue,
    sleepDeprivation: scales.sleepDeprivation,
    cold: scales.cold,
    dehydration: scales.dehydration,
    hunger: scales.hunger,
    ammo,
    fuelL,
    waterL: r2(waterL),
    foodKg: r2(foodKg),
    xp,
  };
}

/** Применить перенесённое состояние carryOver к отряду при старте нового боя. */
export function applyCarryOver(unit, co) {
  if (!unit || !co) return unit;
  if (unit.composition && unit.composition.personnel && typeof unit.composition.personnel.authorized === "number") {
    const lost = Math.max(0, co.personnelLosses || 0);
    unit.composition.personnel.current = Math.max(0, unit.composition.personnel.authorized - lost);
  }
  if (!unit.condition) unit.condition = initUnitCondition();
  for (const k of CONDITION_SCALES) {
    if (typeof co[k] === "number") unit.condition[k] = clamp(r2(co[k]), 0, 100);
  }
  if (unit.supply) {
    if (co.ammo) unit.supply.ammo = Object.assign({}, unit.supply.ammo, co.ammo);
    if (co.fuelL) unit.supply.fuelL = Object.assign({}, unit.supply.fuelL, co.fuelL);
    if (typeof co.waterL === "number") unit.supply.waterL = Math.max(0, co.waterL);
    if (typeof co.foodKg === "number") unit.supply.foodKg = Math.max(0, co.foodKg);
  }
  unit.xp = clamp(co.xp || 0, 0, 100);
  unit.carryOver = Object.assign(initCarryOver(unit), co);
  return unit;
}
