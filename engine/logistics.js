// Снабжение, боекомплект, топливо, вода/еда и носимый вес (formats.md 12.A).
// Чистые функции без DOM.

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function r2(v) { return Math.round(v * 100) / 100; }
function r3(v) { return Math.round(v * 1000) / 1000; }

export const DEFAULT_LOGISTICS_RULES = {
  carryWeight: { freeKg: 20, maxKg: 50, speedMultAtMax: 0.6, fatigueMultAtMax: 2.0, baseKitKg: 17 },
  water: {
    lPerDay: 3.0, hotTempC: 30, hotMult: 1.5, initialLPerSoldier: 1.5,
    activityMult: { rest: 1.0, sleep: 1.0, hold: 1.2, observe: 1.2, fire: 1.2, firePrep: 1.2, move: 1.5, covertMove: 1.5, breakContact: 1.5 },
  },
  food: {
    kgPerDay: 2.0, initialKgPerSoldier: 2.0,
    activityMult: { rest: 1.0, sleep: 1.0, hold: 1.2, observe: 1.2, fire: 1.2, firePrep: 1.2, move: 1.5, covertMove: 1.5, breakContact: 1.5 },
  },
  vehicles: {
    bmd: { fuelTankL: 280, fuelLPerKmRoad: 0.8, fuelLPerKmOffroad: 1.04, fuelLPerHourIdle: 6, rangeRoadKm: 450, crew: 2, maxPassengers: 5, maxCargoKg: 0 },
    bmp: { fuelTankL: 460, fuelLPerKmRoad: 1.3, fuelLPerKmOffroad: 1.69, fuelLPerHourIdle: 6, rangeRoadKm: 550, crew: 3, maxPassengers: 7, maxCargoKg: 0 },
    btr: { fuelTankL: 300, fuelLPerKmRoad: 0.65, fuelLPerKmOffroad: 0.845, fuelLPerHourIdle: 5, rangeRoadKm: 600, crew: 3, maxPassengers: 7, maxCargoKg: 0 },
    brm: { fuelTankL: 460, fuelLPerKmRoad: 1.3, fuelLPerKmOffroad: 1.69, fuelLPerHourIdle: 6, rangeRoadKm: 550, crew: 3, maxPassengers: 3, maxCargoKg: 0 },
  },
};

// Буксируемое/возимое тяжёлое вооружение, БК которого не носится в рюкзаке пехотинца
const NON_BACKPACK_WEAPONS = new Set(["mortar120", "mortar82", "d30", "2a42", "2a28", "bmd4m", "tank125", "konkurs"]);

export function logisticsRulesOf(rules) {
  const src = (rules && rules.logistics) || {};
  return {
    carryWeight: Object.assign({}, DEFAULT_LOGISTICS_RULES.carryWeight, src.carryWeight || {}),
    water: Object.assign({}, DEFAULT_LOGISTICS_RULES.water, src.water || {}),
    food: Object.assign({}, DEFAULT_LOGISTICS_RULES.food, src.food || {}),
    vehicles: Object.assign({}, DEFAULT_LOGISTICS_RULES.vehicles, src.vehicles || {}),
  };
}

export function weaponAmmoDef(weaponId, weaponsIdx) {
  const w = weaponsIdx && weaponsIdx.byId && weaponsIdx.byId[weaponId];
  return (w && w.ammoLoad) || null;
}

export function currentPersonnel(unit) {
  const p = unit && unit.composition && unit.composition.personnel;
  if (p && typeof p.current === "number") return Math.max(0, p.current);
  if (p && typeof p.authorized === "number") return Math.max(0, p.authorized);
  return Math.max(1, unit && (unit.health || unit.maxHealth) || 1);
}

export function presentVehicles(unit, rules) {
  const lr = logisticsRulesOf(rules);
  const eq = (unit && unit.composition && Array.isArray(unit.composition.equipment)) ? unit.composition.equipment : [];
  const out = [];
  for (const e of eq) {
    const cnt = typeof e.present === "number" ? e.present : (typeof e.count === "number" ? e.count : 0);
    if (cnt > 0 && lr.vehicles[e.id]) {
      out.push({ id: e.id, present: cnt, def: lr.vehicles[e.id] });
    }
  }
  return out;
}

/** Оценить штатное число стволов по типам оружия в отряде. */
export function defaultWeaponCounts(unit) {
  const n = Math.max(1, currentPersonnel(unit));
  const eq = (unit && unit.composition && Array.isArray(unit.composition.equipment)) ? unit.composition.equipment : [];
  const counts = {};
  for (const uw of (unit.weapons || [])) {
    const id = uw.id;
    if (id === "ak74") counts[id] = n;
    else if (id === "pkm" || id === "svd" || id.startsWith("rpg7") || id === "rpg26" || id === "rpo_a") {
      counts[id] = Math.max(1, Math.round(n / 8));
    } else if (id === "fagot" || id === "konkurs" || id === "kornet" || id === "stugna" || id === "korsar") {
      const e = eq.find((x) => x.id === "atgm" || x.id === id);
      counts[id] = (e && (e.present || e.count)) || 1;
    } else if (id === "igla" || id === "strela2m" || id === "stinger") {
      const e = eq.find((x) => x.id === "igla" || x.id === id);
      counts[id] = (e && (e.present || e.count)) || 1;
    } else if (id === "mortar120" || id === "mortar82") {
      const e = eq.find((x) => x.id === id);
      counts[id] = (e && (e.present || e.count)) || 1;
    } else if (uw.requiresEquipment) {
      const e = eq.find((x) => x.id === uw.requiresEquipment);
      counts[id] = (e && typeof e.present === "number") ? e.present : ((e && e.count) || 0);
    } else {
      counts[id] = 1;
    }
  }
  return counts;
}

/** Инициализация снабжения отряда (formats.md 12.A). */
export function initUnitSupply(unit, unitTypeDef, weaponsIdx, rules) {
  const lr = logisticsRulesOf(rules);
  const tLog = (unitTypeDef && unitTypeDef.logistics) || {};
  const n = Math.max(1, currentPersonnel(unit));
  const vehs = presentVehicles(unit, rules);
  const weaponCounts = defaultWeaponCounts(unit);

  const ammo = {};
  for (const uw of (unit.weapons || [])) {
    const al = weaponAmmoDef(uw.id, weaponsIdx);
    if (!al) continue;
    const cnt = weaponCounts[uw.id] || 0;
    let rounds = 0;
    if (al.storedOn === "vehicle") {
      for (const v of vehs) {
        const vMap = tLog.vehicleAmmoPerVehicle && tLog.vehicleAmmoPerVehicle[v.id];
        if (vMap && vMap[uw.id] !== undefined) rounds += v.present * vMap[uw.id];
        else if (!uw.requiresEquipment || uw.requiresEquipment === v.id) rounds += v.present * al.bkRounds;
      }
    } else if (al.storedOn === "crew") {
      rounds = Math.max(1, Math.round(Math.max(1, cnt) * al.bkRounds * al.carriedBk));
    } else {
      // soldier: носимый БК на бойца/расчёт
      rounds = Math.max(1, Math.round(Math.max(1, cnt) * al.bkRounds * al.carriedBk));
      // Если есть техника и для неё задан возимый запас этого оружия (например, ПКТ/ПКМ на БМД)
      for (const v of vehs) {
        const vMap = tLog.vehicleAmmoPerVehicle && tLog.vehicleAmmoPerVehicle[v.id];
        if (vMap && vMap[uw.id] !== undefined) rounds += v.present * vMap[uw.id];
      }
    }
    ammo[uw.id] = rounds;
  }

  const fuelL = {};
  const fuelMaxL = {};
  for (const v of vehs) {
    const total = r2(v.present * v.def.fuelTankL);
    fuelL[v.id] = total;
    fuelMaxL[v.id] = total;
  }

  const wPer = tLog.initialWaterLPerSoldier ?? lr.water.initialLPerSoldier;
  const fPer = tLog.initialFoodKgPerSoldier ?? lr.food.initialKgPerSoldier;
  const waterL = r2(n * wPer);
  const foodKg = r2(n * fPer);

  return {
    ammo,
    ammoMax: Object.assign({}, ammo),
    fuelL,
    fuelMaxL,
    waterL,
    waterMaxL: waterL,
    foodKg,
    foodMaxKg: foodKg,
    extraCargoKg: 0,
    baseKitKg: tLog.baseKitKg ?? lr.carryWeight.baseKitKg,
    weaponCounts,
  };
}

/** Расчёт носимого веса на одного бойца и штрафов (formats.md 12.A.4). */
export function calcCarryLoad(unit, weaponsIdx, rules) {
  const lr = logisticsRulesOf(rules);
  const cw = lr.carryWeight;
  const n = Math.max(1, currentPersonnel(unit));
  const sup = unit && unit.supply;
  const baseKitKg = (sup && typeof sup.baseKitKg === "number") ? sup.baseKitKg : cw.baseKitKg;

  let totalAmmoKg = 0;
  if (sup && sup.ammo) {
    for (const [wid, rounds] of Object.entries(sup.ammo)) {
      if (!rounds || rounds <= 0) continue;
      if (NON_BACKPACK_WEAPONS.has(wid)) continue;
      const al = weaponAmmoDef(wid, weaponsIdx);
      if (!al || al.storedOn === "vehicle") continue;
      totalAmmoKg += rounds * (al.roundKg || 0);
    }
  }
  const vehs = presentVehicles(unit, rules);
  const hasVehicle = vehs.length > 0 || (unit && unit.mobility === "vehicle");
  // Если отряд на технике, возимые запасы не перегружают пехотинцев сверх носимого
  const waterKg = sup ? (sup.waterL || 0) / n : 0;
  const foodKg = sup ? (sup.foodKg || 0) / n : 0;
  const extraKg = sup ? (sup.extraCargoKg || 0) / n : 0;
  const ammoPerSoldier = hasVehicle ? Math.min(totalAmmoKg / n, 6) : (totalAmmoKg / n);
  const kgPerSoldier = r2(baseKitKg + ammoPerSoldier + waterKg + foodKg + extraKg);

  let zone = "normal";
  let speedMult = 1;
  let fatigueMult = 1;
  let overloaded = false;

  if (kgPerSoldier > cw.maxKg + 1e-9) {
    zone = "overloaded";
    overloaded = !hasVehicle;
    speedMult = hasVehicle ? 1 : 0;
    fatigueMult = cw.fatigueMultAtMax;
  } else if (kgPerSoldier > cw.freeKg + 1e-9) {
    zone = "heavy";
    const frac = clamp((kgPerSoldier - cw.freeKg) / (cw.maxKg - cw.freeKg), 0, 1);
    speedMult = hasVehicle ? 1 : r3(1 - (1 - cw.speedMultAtMax) * frac);
    fatigueMult = r3(1 + (cw.fatigueMultAtMax - 1) * frac);
  }

  let vehicleCapacity = null;
  if (hasVehicle) {
    let totalSeats = 0;
    let totalCargoKg = 0;
    for (const v of vehs) {
      totalSeats += v.present * (v.def.crew + v.def.maxPassengers);
      totalCargoKg += v.present * (v.def.maxCargoKg || 0);
    }
    vehicleCapacity = {
      totalSeats,
      totalCargoKg,
      personnelOverSeats: Math.max(0, n - totalSeats),
      cargoOverLimitKg: Math.max(0, r2((sup ? (sup.extraCargoKg || 0) : 0) - totalCargoKg)),
    };
  }

  return {
    kgPerSoldier,
    zone,
    overloaded,
    speedMult,
    fatigueMult,
    breakdown: {
      baseKitKg: r2(baseKitKg),
      ammoKg: r2(ammoPerSoldier),
      waterKg: r2(waterKg),
      foodKg: r2(foodKg),
      extraCargoKg: r2(extraKg),
    },
    vehicleCapacity,
  };
}

/** Достаточно ли БК для выстрела из weaponId (> 0 или расход 0). */
export function hasAmmoForWeapon(unit, weaponId, weaponsIdx) {
  if (!unit || !unit.supply || !unit.supply.ammo) return true;
  const al = weaponAmmoDef(weaponId, weaponsIdx);
  if (al && al.spendPerFireTurn === 0) return true;
  if (unit.supply.ammo[weaponId] === undefined) return true;
  return unit.supply.ammo[weaponId] > 0;
}

/** Списание БК при огне или прикрытии (formats.md 12.A.1). */
export function spendAmmoForFire(unit, weaponId, weaponsIdx, opts = {}) {
  if (!unit || !unit.supply || !unit.supply.ammo) {
    return { spent: 0, remaining: null, supportSpent: 0, supportRemaining: null };
  }
  const al = weaponAmmoDef(weaponId, weaponsIdx);
  const need = al ? (opts.isBreakContact ? (al.spendBreakContact ?? al.spendPerFireTurn) : al.spendPerFireTurn) : 0;
  let spent = 0;
  let remaining = unit.supply.ammo[weaponId];
  if (remaining !== undefined && need > 0) {
    spent = Math.min(remaining, need);
    unit.supply.ammo[weaponId] = Math.max(0, remaining - spent);
    remaining = unit.supply.ammo[weaponId];
  }

  let supportSpent = 0;
  let supportRemaining = null;
  if (opts.spendSupport) {
    const supW = (unit.weapons || []).find((w) => w.role === "support" && w.id !== weaponId);
    if (supW && unit.supply.ammo[supW.id] !== undefined && unit.supply.ammo[supW.id] > 0) {
      const sal = weaponAmmoDef(supW.id, weaponsIdx);
      const sNeed = sal ? (opts.isBreakContact ? (sal.spendBreakContact ?? sal.spendPerFireTurn) : sal.spendPerFireTurn) : 0;
      if (sNeed > 0) {
        supportSpent = Math.min(unit.supply.ammo[supW.id], sNeed);
        unit.supply.ammo[supW.id] = Math.max(0, unit.supply.ammo[supW.id] - supportSpent);
        supportRemaining = unit.supply.ammo[supW.id];
      }
    }
  }
  return { spent, remaining, supportSpent, supportRemaining };
}

/** Есть ли топливо для движения (для техники). */
export function hasFuelToMove(unit, rules) {
  if (!unit || unit.mobility !== "vehicle") return true;
  const vehs = presentVehicles(unit, rules);
  if (!vehs.length || !unit.supply || !unit.supply.fuelL) return true;
  for (const v of vehs) {
    const cur = unit.supply.fuelL[v.id];
    if (cur === undefined || cur > 1e-6) return true;
  }
  return false;
}

/** Списание топлива за ход (движение по шагам или стоянка). */
export function spendFuelForTurn(unit, steps, metersPerTile, turnMinutes, rules) {
  const vehs = presentVehicles(unit, rules);
  if (!vehs.length || !unit.supply || !unit.supply.fuelL) {
    return { spentL: 0, outOfFuel: false };
  }
  let totalSpent = 0;
  let anyFuelLeft = false;
  const distKmPerStep = (metersPerTile || 100) / 1000;
  const idleHours = (turnMinutes || 12) / 60;

  for (const v of vehs) {
    if (unit.supply.fuelL[v.id] === undefined) continue;
    let need = 0;
    if (steps && steps.length > 0) {
      for (const st of steps) {
        need += distKmPerStep * (st.road ? v.def.fuelLPerKmRoad : v.def.fuelLPerKmOffroad) * v.present;
      }
    } else {
      need = idleHours * v.def.fuelLPerHourIdle * v.present;
    }
    const cur = unit.supply.fuelL[v.id];
    const spent = Math.min(cur, need);
    unit.supply.fuelL[v.id] = r2(Math.max(0, cur - spent));
    totalSpent += spent;
    if (unit.supply.fuelL[v.id] > 1e-6) anyFuelLeft = true;
  }
  return { spentL: r2(totalSpent), outOfFuel: !anyFuelLeft };
}

/** Списание воды и еды за ход (formats.md 12.A.3). */
export function spendWaterAndFood(unit, activity, tempC, turnMinutes, rules) {
  if (!unit || !unit.supply) return { waterSpent: 0, foodSpent: 0, outOfWater: false, outOfFood: false };
  const lr = logisticsRulesOf(rules);
  const n = Math.max(1, currentPersonnel(unit));
  const dayFrac = (turnMinutes || 12) / 1440;
  const wMult = (lr.water.activityMult && lr.water.activityMult[activity]) ?? 1.2;
  const hotMult = (typeof tempC === "number" && tempC > lr.water.hotTempC) ? lr.water.hotMult : 1.0;
  const fMult = (lr.food.activityMult && lr.food.activityMult[activity]) ?? 1.2;

  const wNeed = n * lr.water.lPerDay * dayFrac * wMult * hotMult;
  const fNeed = n * lr.food.kgPerDay * dayFrac * fMult;

  const wSpent = Math.min(unit.supply.waterL || 0, wNeed);
  const fSpent = Math.min(unit.supply.foodKg || 0, fNeed);
  unit.supply.waterL = r3(Math.max(0, (unit.supply.waterL || 0) - wSpent));
  unit.supply.foodKg = r3(Math.max(0, (unit.supply.foodKg || 0) - fSpent));

  return {
    waterSpent: r3(wSpent),
    foodSpent: r3(fSpent),
    outOfWater: unit.supply.waterL <= 1e-6,
    outOfFood: unit.supply.foodKg <= 1e-6,
  };
}

/** Сброс лишнего груза/БК в гексе (formats.md 12.A.4). */
export function dropCargo(unit, spec, weaponsIdx, rules) {
  if (!unit || !unit.supply) return { ok: false, droppedKg: 0 };
  const s = spec || {};
  let droppedKg = 0;

  if (typeof s.extraCargoKg === "number" && s.extraCargoKg > 0) {
    const d = Math.min(unit.supply.extraCargoKg || 0, s.extraCargoKg);
    unit.supply.extraCargoKg = r2(Math.max(0, (unit.supply.extraCargoKg || 0) - d));
    droppedKg += d;
  }
  if (typeof s.foodKg === "number" && s.foodKg > 0) {
    const d = Math.min(unit.supply.foodKg || 0, s.foodKg);
    unit.supply.foodKg = r2(Math.max(0, (unit.supply.foodKg || 0) - d));
    droppedKg += d;
  }
  if (typeof s.waterL === "number" && s.waterL > 0) {
    const d = Math.min(unit.supply.waterL || 0, s.waterL);
    unit.supply.waterL = r2(Math.max(0, (unit.supply.waterL || 0) - d));
    droppedKg += d;
  }
  if (s.ammo && typeof s.ammo === "object") {
    for (const [wid, amt] of Object.entries(s.ammo)) {
      if (unit.supply.ammo[wid] === undefined || !(amt > 0)) continue;
      const d = Math.min(unit.supply.ammo[wid], Math.floor(amt));
      unit.supply.ammo[wid] -= d;
      const al = weaponAmmoDef(wid, weaponsIdx);
      droppedKg += d * ((al && al.roundKg) || 0);
    }
  }
  if (s.auto) {
    const lr = logisticsRulesOf(rules);
    const n = Math.max(1, currentPersonnel(unit));
    let load = calcCarryLoad(unit, weaponsIdx, rules);
    if (load.kgPerSoldier > lr.carryWeight.maxKg && (unit.supply.extraCargoKg || 0) > 0) {
      const excessTotal = (load.kgPerSoldier - lr.carryWeight.maxKg) * n;
      const d = Math.min(unit.supply.extraCargoKg, Math.ceil(excessTotal * 10) / 10);
      unit.supply.extraCargoKg = r2(Math.max(0, unit.supply.extraCargoKg - d));
      droppedKg += d;
      load = calcCarryLoad(unit, weaponsIdx, rules);
    }
    if (load.kgPerSoldier > lr.carryWeight.maxKg && (unit.supply.foodKg || 0) > 0) {
      const excessTotal = (load.kgPerSoldier - lr.carryWeight.maxKg) * n;
      const d = Math.min(unit.supply.foodKg, Math.ceil(excessTotal * 10) / 10);
      unit.supply.foodKg = r2(Math.max(0, unit.supply.foodKg - d));
      droppedKg += d;
    }
  }

  return { ok: true, droppedKg: r2(droppedKg), load: calcCarryLoad(unit, weaponsIdx, rules) };
}
