// engine/supply_casevac.js — Этап 2: подвоз запасов и эвакуация раненых (ВМТО / ротный бронерезерв / CASEVAC).
// Чистый ES-модуль без DOM и без внешних импортов.
// Параметры берутся из data/logistics_units.json (аргумент cfg), иначе — встроенная копия тех же чисел
// (все числа — допущение). Правила одинаковы для rf и zsu.
// Функции не изменяют переданные объекты: возвращают копии carrier / targetUnit / sourceUnit / evacPoint.
// Координаты гексов: offset odd-q [col, row]; принимаются также {col,row}, {q,r}, {x,y}.

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Развернуть значение вида { value } (формат данных с тегом) или обычное число. */
export function val(x, fallback) {
  if (x && typeof x === "object" && !Array.isArray(x) && "value" in x) x = x.value;
  if (typeof x === "number" && Number.isFinite(x)) return x;
  if (typeof x === "string" && x.trim() !== "" && Number.isFinite(Number(x))) return Number(x);
  return fallback;
}

export const LOGISTICS_ROLES = Object.freeze(["vmto_truck", "company_armored_reserve", "med_casevac"]);

export const SHUTTLE_STATES = Object.freeze([
  "idle",
  "loading_at_depot",
  "en_route_to_target",
  "unloading_at_target",
  "boarding_wounded",
  "returning_to_depot",
  "evacuating_at_depot",
]);

export const CARGO_KEYS = Object.freeze(["ammoKg", "fuelKg", "waterKg", "foodKg", "medKg"]);

const CARGO_ALIASES = {
  ammo: "ammoKg", ammoKg: "ammoKg",
  fuel: "fuelKg", fuelKg: "fuelKg", fuelL: "fuelKg",
  water: "waterKg", waterKg: "waterKg", waterL: "waterKg",
  food: "foodKg", foodKg: "foodKg", rations: "foodKg",
  med: "medKg", medKg: "medKg", medical: "medKg", medkits: "medKg",
};

// Встроенная копия чисел data/logistics_units.json (допущение).
export const DEFAULT_LOGISTICS_CONFIG = {
  schema: "frago-logistics-units-v1",
  roles: {
    vmto_truck: {
      name: "Машина ВМТО", crew: 2, armored: false, maxCargoKg: 3000,
      cargoDefaultsKg: { ammoKg: 1500, fuelKg: 800, waterKg: 400, foodKg: 300, medKg: 0 },
      cargoLimitsKg: { ammoKg: 3000, fuelKg: 2000, waterKg: 1500, foodKg: 1500, medKg: 200 },
      allowedCargo: ["ammoKg", "fuelKg", "waterKg", "foodKg", "medKg"],
      woundedCapacity: 0, emergencyWoundedCapacity: 2, heavySlots: 0, lightSlots: 0,
      canBoardHeavyWounded: false, stabilizesHeavyWounded: false, heavyToKiaRiskMultiplier: 1.0,
      hexesPerTurn: 10, evacSpeedMultiplier: 1.0, loadTurns: 1, unloadTurns: 1, boardTurns: 1,
      transferRateKgPerTurn: 1500, supplyRangeHex: 1, boardingRangeHex: 1, evacRangeHex: 0,
      fuel: { tankL: 200, consumptionLPerHex: 0.035, idleLPerTurn: 0.6 },
      moraleBonusPerEvacuated: 0, heavySavedMoraleBonus: 0,
    },
    company_armored_reserve: {
      name: "Бронемашина ротного резерва", crew: 3, armored: true, maxCargoKg: 600,
      cargoDefaultsKg: { ammoKg: 450, fuelKg: 0, waterKg: 100, foodKg: 50, medKg: 0 },
      cargoLimitsKg: { ammoKg: 600, fuelKg: 200, waterKg: 300, foodKg: 200, medKg: 100 },
      allowedCargo: ["ammoKg", "fuelKg", "waterKg", "foodKg", "medKg"],
      woundedCapacity: 6, emergencyWoundedCapacity: 6, heavySlots: 2, lightSlots: 6,
      canBoardHeavyWounded: true, stabilizesHeavyWounded: false, heavyToKiaRiskMultiplier: 1.0,
      hexesPerTurn: 8, evacSpeedMultiplier: 1.0, loadTurns: 1, unloadTurns: 1, boardTurns: 1,
      transferRateKgPerTurn: 600, supplyRangeHex: 1, boardingRangeHex: 1, evacRangeHex: 0,
      fuel: { tankL: 460, consumptionLPerHex: 0.13, idleLPerTurn: 1.2 },
      moraleBonusPerEvacuated: 0.5, heavySavedMoraleBonus: 0.5,
    },
    med_casevac: {
      name: "Машина CASEVAC медслужбы", crew: 3, armored: true, maxCargoKg: 250,
      cargoDefaultsKg: { ammoKg: 30, fuelKg: 0, waterKg: 60, foodKg: 0, medKg: 120 },
      cargoLimitsKg: { ammoKg: 60, fuelKg: 0, waterKg: 120, foodKg: 40, medKg: 250 },
      allowedCargo: ["ammoKg", "waterKg", "foodKg", "medKg"],
      woundedCapacity: 6, emergencyWoundedCapacity: 6, heavySlots: 3, lightSlots: 6, stretcherSeatEquivalent: 2,
      canBoardHeavyWounded: true, stabilizesHeavyWounded: true, heavyToKiaRiskMultiplier: 0.35,
      hexesPerTurn: 9, evacSpeedMultiplier: 1.25, loadTurns: 1, unloadTurns: 1, boardTurns: 1,
      transferRateKgPerTurn: 250, supplyRangeHex: 1, boardingRangeHex: 1, evacRangeHex: 0,
      fuel: { tankL: 150, consumptionLPerHex: 0.025, idleLPerTurn: 0.5 },
      moraleBonusPerEvacuated: 1.5, heavySavedMoraleBonus: 1.5,
    },
  },
  rules: {
    turnMinutes: 12,
    transfer: { defaultRangeHex: 1, defaultRateKgPerTurn: 500 },
    conversion: { fuelKgPerL: 0.84, waterKgPerL: 1.0 },
    boarding: { defaultRangeHex: 1, priority: "heavy_first", allowEmergencyLightBoarding: true },
    evacuation: {
      defaultRangeHex: 0,
      heavyDeteriorationRiskPerTurnUnstabilized: 0.08,
      heavyDeteriorationRiskPerTurnStabilized: 0.025,
      lightDeteriorationRiskPerTurn: 0.005,
      moraleBonusPerEvacuatedDefault: 0.5,
      moraleMax: 100,
      moraleMin: 0,
    },
    shuttle: { loopByDefault: true },
  },
};

// ---------- конфигурация ----------

function roleDef(role, cfg, side) {
  const base = (cfg && cfg.roles && cfg.roles[role]) || DEFAULT_LOGISTICS_CONFIG.roles[role] || null;
  if (!base) return null;
  let def = Object.assign({}, DEFAULT_LOGISTICS_CONFIG.roles[role] || {}, base);
  const ov = side && cfg && cfg.sides && cfg.sides[side] && cfg.sides[side].roleOverrides && cfg.sides[side].roleOverrides[role];
  if (ov && typeof ov === "object") def = Object.assign(def, ov);
  return def;
}

function rule(cfg, section, key, fallback) {
  const d = DEFAULT_LOGISTICS_CONFIG.rules[section] || {};
  const c = cfg && cfg.rules && cfg.rules[section];
  const fromCfg = c && typeof c === "object" ? val(c[key], undefined) : undefined;
  if (fromCfg !== undefined) return fromCfg;
  const direct = cfg && cfg[section] && typeof cfg[section] === "object" ? val(cfg[section][key], undefined) : undefined;
  if (direct !== undefined) return direct;
  return val(d[key], fallback);
}

function conv(cfg, key, fallback) { return rule(cfg, "conversion", key, fallback); }

// ---------- гексы ----------

/** Нормализовать гекс в [col, row] (offset odd-q) или null. */
export function normalizeHex(h) {
  if (h == null) return null;
  if (Array.isArray(h) && h.length >= 2 && Number.isFinite(Number(h[0])) && Number.isFinite(Number(h[1]))) return [Number(h[0]), Number(h[1])];
  if (typeof h === "object") {
    if (Number.isFinite(h.col) && Number.isFinite(h.row)) return [h.col, h.row];
    if (Number.isFinite(h.q) && Number.isFinite(h.r)) return [h.q, h.r];
    if (Number.isFinite(h.x) && Number.isFinite(h.y)) return [h.x, h.y];
    if (h.hex != null && h.hex !== h) return normalizeHex(h.hex);
    if (h.position != null) return normalizeHex(h.position);
  }
  return null;
}

function offsetToAxial(col, row) { return [col, row - ((col - (col & 1)) / 2)]; }
function axialToOffset(q, r) { return [q, r + ((q - (q & 1)) / 2)]; }

/** Расстояние в гексах (odd-q offset), как в engine/hex.js. */
export function hexDistance(a, b) {
  const A = normalizeHex(a), B = normalizeHex(b);
  if (!A || !B) return Infinity;
  const [aq, ar] = offsetToAxial(A[0], A[1]);
  const [bq, br] = offsetToAxial(B[0], B[1]);
  return (Math.abs(aq - bq) + Math.abs(ar - br) + Math.abs(aq + ar - bq - br)) / 2;
}

function cubeRound(x, z) {
  const y = -x - z;
  let rx = Math.round(x), ry = Math.round(y), rz = Math.round(z);
  const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dy > dz) ry = -rx - rz;
  else rz = -rx - ry;
  return [rx, rz];
}

/** Гекс на прямой линии от a к b на расстоянии steps шагов от a (не дальше b). */
export function hexStepToward(a, b, steps) {
  const A = normalizeHex(a), B = normalizeHex(b);
  if (!A) return B;
  if (!B) return A;
  const n = hexDistance(A, B);
  if (n === 0 || steps <= 0) return A.slice();
  const t = Math.min(1, steps / n);
  const [aq, ar] = offsetToAxial(A[0], A[1]);
  const [bq, br] = offsetToAxial(B[0], B[1]);
  const [rq, rr] = cubeRound(aq + (bq - aq) * t, ar + (br - ar) * t);
  return axialToOffset(rq, rr);
}

function sameHex(a, b) {
  const A = normalizeHex(a), B = normalizeHex(b);
  return !!A && !!B && A[0] === B[0] && A[1] === B[1];
}

// ---------- груз ----------

function emptyCargo() { return { ammoKg: 0, fuelKg: 0, waterKg: 0, foodKg: 0, medKg: 0 }; }

function normalizeCargo(c) {
  const out = emptyCargo();
  if (!c || typeof c !== "object") return out;
  for (const k of Object.keys(c)) {
    const key = CARGO_ALIASES[k];
    if (!key) continue;
    let v = Math.max(0, val(c[k], 0));
    // Литры во входном запросе переводим в кг только для явных ключей *L.
    out[key] = r3(out[key] + v);
  }
  return out;
}

function cargoMass(c) {
  let s = 0;
  for (const k of CARGO_KEYS) s += Math.max(0, val(c && c[k], 0));
  return r3(s);
}

/** Масса груза на борту, кг. */
export function getCargoMassKg(carrier) { return carrier ? cargoMass(carrier.cargo) : 0; }

/** Свободная грузоподъёмность, кг. */
export function getRemainingCargoKg(carrier) {
  if (!carrier) return 0;
  return r3(Math.max(0, val(carrier.maxCargoKg, 0) - cargoMass(carrier.cargo)));
}

function roleOf(carrier, cfg) {
  return roleDef(carrier && carrier.role, cfg, carrier && carrier.side) || {};
}

function woundedSlotsUsed(w, def) {
  const eq = Math.max(1, val(def.stretcherSeatEquivalent, 1));
  const heavy = (w.heavy || 0);
  const light = (w.light || 0);
  return heavy * eq + light;
}

function woundedCapacityOf(carrier, def) {
  const base = val(carrier && carrier.woundedCapacity, val(def.woundedCapacity, 0));
  return base;
}

// ---------- создание ----------

let autoId = 0;

/**
 * Создать машину подвоза/эвакуации.
 * createLogisticsUnit("vmto_truck", { id, side, hex, cfg }) или createLogisticsUnit({ role, side, hex, cargo, cfg }).
 */
export function createLogisticsUnit(roleOrOpts, opts) {
  let o = {};
  if (typeof roleOrOpts === "string") o = Object.assign({ role: roleOrOpts }, opts || {});
  else o = Object.assign({}, roleOrOpts || {}, (opts && typeof opts === "object" && !opts.roles) ? opts : {});
  const cfg = o.cfg || (opts && opts.roles ? opts : null) || (roleOrOpts && roleOrOpts.cfg) || null;
  const role = o.role || o.roleId || "vmto_truck";
  const side = o.side || "zsu";
  const def = roleDef(role, cfg, side);
  if (!def) throw new Error("Неизвестная роль логистики: " + role);
  const hex = normalizeHex(o.hex != null ? o.hex : o.position) || [0, 0];
  const cargo = o.cargo ? normalizeCargo(o.cargo) : emptyCargo();
  const fuelDef = def.fuel || {};
  const tankL = val(o.fuelTankL, val(fuelDef.tankL, 0));
  autoId += 1;
  const unit = {
    id: o.id || (side + "_" + role + "_" + autoId),
    kind: "logistics",
    role,
    name: o.name || def.name || role,
    side,
    hex,
    crew: val(o.crew, val(def.crew, 2)),
    armored: typeof o.armored === "boolean" ? o.armored : !!def.armored,
    maxCargoKg: val(o.maxCargoKg, val(def.maxCargoKg, 0)),
    cargo,
    woundedCapacity: val(o.woundedCapacity, val(def.woundedCapacity, 0)),
    heavySlots: val(def.heavySlots, 0),
    lightSlots: val(def.lightSlots, 0),
    stabilizesHeavyWounded: !!def.stabilizesHeavyWounded,
    woundedOnBoard: { heavy: 0, light: 0, stabilizedHeavy: 0, details: [] },
    fuelL: val(o.fuelL, tankL),
    fuelTankL: tankL,
    hexesPerTurn: val(def.hexesPerTurn, 1),
    status: "ready",
    shuttle: {
      state: "idle",
      depotHex: null,
      targetHex: null,
      moveProgress: 0,
      actionTurnsLeft: 0,
      tripsCompleted: 0,
      leg: null,
    },
    stats: { deliveredKg: 0, loadedKg: 0, evacuatedHeavy: 0, evacuatedLight: 0, distanceHex: 0 },
  };
  if (o.woundedOnBoard) {
    unit.woundedOnBoard.heavy = Math.max(0, val(o.woundedOnBoard.heavy, 0));
    unit.woundedOnBoard.light = Math.max(0, val(o.woundedOnBoard.light, 0));
    unit.woundedOnBoard.stabilizedHeavy = Math.max(0, val(o.woundedOnBoard.stabilizedHeavy, 0));
    unit.woundedOnBoard.details = Array.isArray(o.woundedOnBoard.details) ? clone(o.woundedOnBoard.details) : [];
  }
  return unit;
}

// ---------- погрузка ----------

/**
 * Погрузить запасы (кг) на складе/пункте снабжения с учётом грузоподъёмности и лимитов роли.
 * request: { ammoKg, fuelKg, waterKg, foodKg, medKg } (допускаются короткие ключи ammo, fuel, water, food, med).
 */
export function loadSupplies(carrier, request, cfg) {
  const log = [];
  if (!carrier) return { ok: false, reason: "no_carrier", loaded: emptyCargo(), rejected: emptyCargo(), remainingCapacityKg: 0, carrier, log };
  const c = clone(carrier);
  c.cargo = normalizeCargo(c.cargo);
  const def = roleOf(c, cfg);
  const req = normalizeCargo(request);
  const allowed = Array.isArray(def.allowedCargo) ? def.allowedCargo : CARGO_KEYS.slice();
  const limits = def.cargoLimitsKg || {};
  const loaded = emptyCargo();
  const rejected = emptyCargo();
  for (const k of CARGO_KEYS) {
    let want = req[k];
    if (want <= 0) continue;
    if (!allowed.includes(k)) {
      rejected[k] = r3(rejected[k] + want);
      log.push(k + ": роль " + c.role + " не перевозит этот вид запасов, отклонено " + want + " кг");
      continue;
    }
    const lim = val(limits[k], Infinity);
    const byType = Math.max(0, lim - c.cargo[k]);
    const byMass = getRemainingCargoKg(c);
    const take = r3(Math.max(0, Math.min(want, byType, byMass)));
    if (take > 0) {
      c.cargo[k] = r3(c.cargo[k] + take);
      loaded[k] = take;
    }
    if (want - take > 1e-9) {
      rejected[k] = r3(want - take);
      log.push(k + ": погружено " + take + " кг из " + want + " кг (нет места)");
    } else {
      log.push(k + ": погружено " + take + " кг");
    }
  }
  const loadedTotal = cargoMass(loaded);
  c.stats = Object.assign({ loadedKg: 0 }, c.stats || {});
  c.stats.loadedKg = r3((c.stats.loadedKg || 0) + loadedTotal);
  const rejectedTotal = cargoMass(rejected);
  return {
    ok: loadedTotal > 0 || rejectedTotal === 0,
    loaded,
    loadedKg: loadedTotal,
    rejected,
    rejectedKg: rejectedTotal,
    remainingCapacityKg: getRemainingCargoKg(c),
    cargoMassKg: cargoMass(c.cargo),
    carrier: c,
    log,
  };
}

// ---------- передача запасов ----------

function targetHexOf(u) { return normalizeHex(u); }

/** Сколько ещё может принять получатель по виду запасов (в кг груза). */
function targetRoomKg(target, key, cfg) {
  const s = target && target.supply;
  if (!s) return Infinity;
  if (key === "waterKg") {
    if (typeof s.waterMaxL === "number") return Math.max(0, s.waterMaxL - (s.waterL || 0)) * conv(cfg, "waterKgPerL", 1);
    return Infinity;
  }
  if (key === "foodKg") {
    if (typeof s.foodMaxKg === "number") return Math.max(0, s.foodMaxKg - (s.foodKg || 0));
    return Infinity;
  }
  if (key === "fuelKg") {
    if (s.fuelMaxL && typeof s.fuelMaxL === "object") {
      let roomL = 0;
      for (const id of Object.keys(s.fuelMaxL)) roomL += Math.max(0, (s.fuelMaxL[id] || 0) - ((s.fuelL && s.fuelL[id]) || 0));
      return roomL * conv(cfg, "fuelKgPerL", 0.84);
    }
    return Infinity;
  }
  const field = key; // ammoKg / medKg
  const maxField = key === "ammoKg" ? "ammoKgMax" : "medKgMax";
  if (typeof s[maxField] === "number") return Math.max(0, s[maxField] - (s[field] || 0));
  return Infinity;
}

function applyToTarget(target, key, kg, cfg) {
  if (!target.supply || typeof target.supply !== "object") target.supply = {};
  const s = target.supply;
  if (key === "waterKg") {
    s.waterL = r2((s.waterL || 0) + kg / conv(cfg, "waterKgPerL", 1));
  } else if (key === "foodKg") {
    s.foodKg = r2((s.foodKg || 0) + kg);
  } else if (key === "fuelKg") {
    const addL = kg / conv(cfg, "fuelKgPerL", 0.84);
    if (s.fuelL && typeof s.fuelL === "object") {
      const ids = Object.keys(s.fuelMaxL && typeof s.fuelMaxL === "object" ? s.fuelMaxL : s.fuelL);
      let left = addL;
      for (const id of ids) {
        if (left <= 1e-9) break;
        const max = s.fuelMaxL && typeof s.fuelMaxL[id] === "number" ? s.fuelMaxL[id] : Infinity;
        const room = Math.max(0, max - (s.fuelL[id] || 0));
        const put = Math.min(room, left);
        s.fuelL[id] = r2((s.fuelL[id] || 0) + put);
        left -= put;
      }
      if (left > 1e-9 && ids.length === 0) s.fuelL.reserve = r2(left);
    } else if (typeof s.fuelL === "number") {
      s.fuelL = r2(s.fuelL + addL);
    } else {
      s.fuelL = { reserve: r2(addL) };
    }
  } else {
    s[key] = r2((s[key] || 0) + kg);
  }
  target.supplyDeliveredKg = Object.assign(emptyCargo(), target.supplyDeliveredKg || {});
  target.supplyDeliveredKg[key] = r3((target.supplyDeliveredKg[key] || 0) + kg);
}

/**
 * Передать запасы с машины получателю (подразделению, миномёту, КНП, пункту).
 * Проверяет дальность, скорость передачи роли за ход, наличие груза и потребность/вместимость получателя.
 * request: { ammoKg, fuelKg, waterKg, foodKg, medKg, turnsAvailable }.
 */
export function transferSupplies(carrier, targetUnit, request, cfg) {
  const log = [];
  const zero = emptyCargo();
  if (!carrier || !targetUnit) {
    return { ok: false, reason: "missing_argument", transferred: zero, remainingOnCarrier: carrier ? normalizeCargo(carrier.cargo) : zero, targetUnit, turnsUsed: 0, log };
  }
  const c = clone(carrier);
  const t = clone(targetUnit);
  c.cargo = normalizeCargo(c.cargo);
  const def = roleOf(c, cfg);
  const req = request || {};
  const range = val(req.rangeHex, val(def.supplyRangeHex, rule(cfg, "transfer", "defaultRangeHex", 1)));
  const ch = normalizeHex(c), th = targetHexOf(t);
  let distanceHex = null;
  if (ch && th) {
    distanceHex = hexDistance(ch, th);
    if (distanceHex > range) {
      log.push("получатель в " + distanceHex + " гекс. — дальше допустимых " + range);
      return { ok: false, reason: "out_of_range", distanceHex, rangeHex: range, transferred: zero, transferredKg: 0, remainingOnCarrier: clone(c.cargo), targetUnit: t, carrier: c, turnsUsed: 0, log };
    }
  }
  if (c.side && t.side && c.side !== t.side && req.allowOtherSide !== true) {
    log.push("получатель другой стороны");
    return { ok: false, reason: "other_side", transferred: zero, transferredKg: 0, remainingOnCarrier: clone(c.cargo), targetUnit: t, carrier: c, turnsUsed: 0, log };
  }
  const want = normalizeCargo(req);
  const anyWant = cargoMass(want) > 0;
  if (!anyWant) {
    // Без запроса — отдать всё, что есть и что получатель примет.
    for (const k of CARGO_KEYS) want[k] = c.cargo[k];
  }
  const rate = Math.max(0, val(req.rateKgPerTurn, val(def.transferRateKgPerTurn, rule(cfg, "transfer", "defaultRateKgPerTurn", 500))));
  const turnsAvailable = Math.max(0, val(req.turnsAvailable, 1));
  let budget = rate * turnsAvailable;
  const transferred = emptyCargo();
  const unmet = emptyCargo();
  for (const k of CARGO_KEYS) {
    const w = want[k];
    if (w <= 0) continue;
    const room = targetRoomKg(t, k, cfg);
    const give = r3(Math.max(0, Math.min(w, c.cargo[k], room, budget)));
    if (give > 0) {
      c.cargo[k] = r3(c.cargo[k] - give);
      applyToTarget(t, k, give, cfg);
      transferred[k] = give;
      budget -= give;
    }
    if (w - give > 1e-9) {
      unmet[k] = r3(w - give);
      log.push(k + ": передано " + give + " кг из " + w + " кг");
    } else {
      log.push(k + ": передано " + give + " кг");
    }
  }
  const total = cargoMass(transferred);
  const turnsUsed = total > 0 && rate > 0 ? Math.max(1, Math.ceil(r3(total / rate))) : 0;
  c.stats = Object.assign({ deliveredKg: 0 }, c.stats || {});
  c.stats.deliveredKg = r3((c.stats.deliveredKg || 0) + total);
  return {
    ok: total > 0,
    reason: total > 0 ? undefined : "nothing_transferred",
    distanceHex,
    transferred,
    transferredKg: total,
    unmet,
    remainingOnCarrier: clone(c.cargo),
    remainingCargoKg: getRemainingCargoKg(c),
    targetUnit: t,
    carrier: c,
    turnsUsed,
    log,
  };
}

// ---------- раненые ----------

function readWounded(u) {
  const cb = u && u.casualtyBreakdown && typeof u.casualtyBreakdown === "object" ? u.casualtyBreakdown : null;
  let heavy = 0, light = 0;
  if (typeof u.woundedHeavy === "number") heavy = u.woundedHeavy;
  else if (cb && typeof cb.woundedHeavy === "number") heavy = cb.woundedHeavy;
  if (typeof u.woundedLight === "number") light = u.woundedLight;
  else if (typeof u.lightWounded === "number") light = u.lightWounded;
  else if (cb && typeof cb.woundedLight === "number") light = cb.woundedLight;
  return { heavy: Math.max(0, heavy), light: Math.max(0, light) };
}

function writeWounded(u, heavy, light) {
  heavy = Math.max(0, heavy);
  light = Math.max(0, light);
  if (typeof u.woundedHeavy === "number" || (!u.casualtyBreakdown && typeof u.woundedLight === "number")) u.woundedHeavy = heavy;
  if (typeof u.woundedLight === "number") u.woundedLight = light;
  if (typeof u.lightWounded === "number") u.lightWounded = light;
  if (u.casualtyBreakdown && typeof u.casualtyBreakdown === "object") {
    u.casualtyBreakdown.woundedHeavy = heavy;
    u.casualtyBreakdown.woundedLight = light;
  }
  if (typeof u.woundedHeavy !== "number" && typeof u.lightWounded !== "number" && typeof u.woundedLight !== "number" && !u.casualtyBreakdown) {
    u.casualtyBreakdown = { kia: 0, woundedHeavy: heavy, woundedLight: light };
  }
}

function addKia(u, n) {
  if (n <= 0) return;
  if (typeof u.kia === "number") u.kia += n;
  if (u.casualtyBreakdown && typeof u.casualtyBreakdown === "object") u.casualtyBreakdown.kia = (u.casualtyBreakdown.kia || 0) + n;
  else if (typeof u.kia !== "number") {
    u.casualtyBreakdown = Object.assign({ kia: 0, woundedHeavy: 0, woundedLight: 0 }, u.casualtyBreakdown || {});
    u.casualtyBreakdown.kia += n;
  }
}

function ensureBoard(c) {
  if (!c.woundedOnBoard || typeof c.woundedOnBoard !== "object") c.woundedOnBoard = { heavy: 0, light: 0, stabilizedHeavy: 0, details: [] };
  const w = c.woundedOnBoard;
  w.heavy = Math.max(0, val(w.heavy, 0));
  w.light = Math.max(0, val(w.light, 0));
  w.stabilizedHeavy = clamp(val(w.stabilizedHeavy, 0), 0, w.heavy);
  if (!Array.isArray(w.details)) w.details = [];
  return w;
}

function freeSlotsInfo(c, def) {
  const w = ensureBoard(c);
  const eq = Math.max(1, val(def.stretcherSeatEquivalent, 1));
  const cap = woundedCapacityOf(c, def);
  const emerg = Math.max(cap, val(def.emergencyWoundedCapacity, cap));
  const heavySlots = val(c.heavySlots, val(def.heavySlots, 0));
  const used = woundedSlotsUsed(w, def);
  return {
    capacity: cap,
    emergencyCapacity: emerg,
    used,
    free: Math.max(0, cap - used),
    heavySlotsFree: Math.max(0, heavySlots - w.heavy),
    stretcherSeatEquivalent: eq,
  };
}

/** Свободные места для раненых на борту. */
export function getFreeWoundedSlots(carrier, cfg) {
  if (!carrier) return 0;
  return freeSlotsInfo(carrier, roleOf(carrier, cfg)).free;
}

/**
 * Посадить раненых из подразделения на машину.
 * cfg/opts: { heavy, light, priority: "heavy_first" | "light_first", allowEmergency, turn, sourceUnitId }.
 * По умолчанию берутся все раненые подразделения, сначала тяжелораненые.
 */
export function boardWounded(carrier, sourceUnit, cfg) {
  const log = [];
  if (!carrier || !sourceUnit) {
    return { ok: false, reason: "missing_argument", boarded: { heavy: 0, light: 0 }, stabilizedHeavy: 0, remainingWoundedOnSource: null, freeSlots: 0, carrier, sourceUnit, log };
  }
  const c = clone(carrier);
  const s = clone(sourceUnit);
  const def = roleOf(c, cfg);
  const o = cfg || {};
  const w = ensureBoard(c);
  const src = readWounded(s);
  const range = val(o.boardingRangeHex, val(def.boardingRangeHex, rule(cfg, "boarding", "defaultRangeHex", 1)));
  const ch = normalizeHex(c), sh = normalizeHex(s);
  let distanceHex = null;
  if (ch && sh && (c.hex != null || c.x != null || c.col != null)) {
    distanceHex = hexDistance(ch, sh);
    if (distanceHex > range) {
      log.push("подразделение в " + distanceHex + " гекс. — дальше допустимых " + range);
      return { ok: false, reason: "out_of_range", distanceHex, boarded: { heavy: 0, light: 0 }, stabilizedHeavy: 0, remainingWoundedOnSource: src, freeSlots: freeSlotsInfo(c, def).free, carrier: c, sourceUnit: s, log };
    }
  }
  const wantHeavy = Math.min(src.heavy, Math.max(0, val(o.heavy, src.heavy)));
  const wantLight = Math.min(src.light, Math.max(0, val(o.light, src.light)));
  const priority = o.priority || rule(cfg, "boarding", "priority", "heavy_first") || "heavy_first";
  const canHeavy = def.canBoardHeavyWounded !== false && val(def.heavySlots, 0) > 0;
  const allowEmergency = o.allowEmergency === true && def.emergencyWoundedCapacity != null;
  const info0 = freeSlotsInfo(c, def);
  const eq = info0.stretcherSeatEquivalent;
  let free = info0.free;
  if (allowEmergency && c.role === "vmto_truck") free = Math.max(free, info0.emergencyCapacity - info0.used);
  let heavySlotsFree = canHeavy ? info0.heavySlotsFree : 0;
  let bh = 0, bl = 0;
  const takeHeavy = () => {
    const n = Math.min(wantHeavy - bh, heavySlotsFree, Math.floor((free + 1e-9) / eq));
    if (n > 0) { bh += n; heavySlotsFree -= n; free -= n * eq; }
  };
  const takeLight = () => {
    const n = Math.min(wantLight - bl, Math.floor(free + 1e-9));
    if (n > 0) { bl += n; free -= n; }
  };
  if (priority === "light_first") { takeLight(); takeHeavy(); }
  else { takeHeavy(); takeLight(); }
  if (wantHeavy > 0 && !canHeavy) log.push("роль " + c.role + " не берёт тяжелораненых (нет носилочных мест)");
  const stabilize = !!def.stabilizesHeavyWounded;
  const turn = val(o.turn, null);
  for (let i = 0; i < bh; i++) {
    w.details.push({ severity: "heavy", stabilized: stabilize, boardedTurn: turn, fromUnitId: s.id || o.sourceUnitId || null });
  }
  for (let i = 0; i < bl; i++) {
    w.details.push({ severity: "light", stabilized: false, boardedTurn: turn, fromUnitId: s.id || o.sourceUnitId || null });
  }
  w.heavy += bh;
  w.light += bl;
  if (stabilize) w.stabilizedHeavy += bh;
  writeWounded(s, src.heavy - bh, src.light - bl);
  if (bh + bl > 0) log.push("посажено: тяжелораненых " + bh + ", легкораненых " + bl + (stabilize && bh > 0 ? "; тяжелораненые стабилизированы медиком" : ""));
  else log.push("никто не посажен");
  const left = readWounded(s);
  if (left.heavy + left.light > 0 && bh + bl < wantHeavy + wantLight) log.push("остались на месте: тяжелораненых " + left.heavy + ", легкораненых " + left.light);
  const after = freeSlotsInfo(c, def);
  return {
    ok: bh + bl > 0,
    reason: bh + bl > 0 ? undefined : (wantHeavy + wantLight === 0 ? "no_wounded" : "no_capacity"),
    distanceHex,
    boarded: { heavy: bh, light: bl },
    stabilizedHeavy: stabilize ? bh : 0,
    remainingWoundedOnSource: left,
    freeSlots: after.free,
    carrier: c,
    sourceUnit: s,
    log,
  };
}

function rngFn(rng) {
  if (typeof rng === "function") return rng;
  if (rng && typeof rng.next === "function") return () => rng.next();
  return null;
}

/**
 * Риск ухудшения раненых на борту за один ход.
 * Без rng возвращает ожидаемые значения и риски, никого не переводя в погибшие.
 * С rng (функция или { next() }) разыгрывает исход детерминированно для данного генератора.
 */
export function stepOnboardWoundedRisk(carrier, cfg, rng) {
  if (!carrier) return { ok: false, carrier, died: 0, worsened: 0 };
  const c = clone(carrier);
  const w = ensureBoard(c);
  const def = roleOf(c, cfg);
  const pUnst = rule(cfg, "evacuation", "heavyDeteriorationRiskPerTurnUnstabilized", 0.08);
  const pStabBase = rule(cfg, "evacuation", "heavyDeteriorationRiskPerTurnStabilized", 0.025);
  const mult = val(def.heavyToKiaRiskMultiplier, 1);
  const pStab = def.stabilizesHeavyWounded ? Math.min(pStabBase, pUnst * mult) : pUnst * mult;
  const pLight = rule(cfg, "evacuation", "lightDeteriorationRiskPerTurn", 0.005);
  const unstab = Math.max(0, w.heavy - w.stabilizedHeavy);
  const perCasualty = [];
  for (const d of w.details) {
    if (d.severity === "heavy") perCasualty.push({ severity: "heavy", stabilized: !!d.stabilized, riskToKia: d.stabilized ? pStab : pUnst });
    else perCasualty.push({ severity: "light", stabilized: false, riskWorsen: pLight });
  }
  const expectedDeaths = r3(w.stabilizedHeavy * pStab + unstab * pUnst);
  const expectedWorsen = r3(w.light * pLight);
  const r = rngFn(rng);
  let died = 0, diedStabilized = 0, worsened = 0;
  if (r) {
    const keep = [];
    for (const d of w.details) {
      if (d.severity === "heavy") {
        const p = d.stabilized ? pStab : pUnst;
        if (r() < p) { died++; if (d.stabilized) diedStabilized++; continue; }
      } else if (r() < pLight) {
        worsened++;
        keep.push(Object.assign({}, d, { severity: "heavy", stabilized: false, worsenedOnBoard: true }));
        continue;
      }
      keep.push(d);
    }
    // Если details не заполнены (раненые добавлены напрямую), разыгрываем по счётчикам.
    if (w.details.length === 0) {
      for (let i = 0; i < w.stabilizedHeavy; i++) if (r() < pStab) { died++; diedStabilized++; }
      for (let i = 0; i < unstab; i++) if (r() < pUnst) died++;
      for (let i = 0; i < w.light; i++) if (r() < pLight) worsened++;
      w.heavy = Math.max(0, w.heavy - died + worsened);
      w.stabilizedHeavy = Math.max(0, w.stabilizedHeavy - diedStabilized);
      w.light = Math.max(0, w.light - worsened);
    } else {
      w.details = keep;
      w.heavy = keep.filter((d) => d.severity === "heavy").length;
      w.stabilizedHeavy = keep.filter((d) => d.severity === "heavy" && d.stabilized).length;
      w.light = keep.filter((d) => d.severity === "light").length;
    }
    c.stats = Object.assign({}, c.stats || {});
    c.stats.diedOnBoard = (c.stats.diedOnBoard || 0) + died;
  }
  return {
    ok: true,
    rolled: !!r,
    risks: { heavyUnstabilized: pUnst, heavyStabilized: r3(pStab), light: pLight },
    expectedDeaths,
    expectedWorsen,
    died,
    diedStabilized,
    worsened,
    perCasualty,
    onboard: { heavy: w.heavy, light: w.light, stabilizedHeavy: w.stabilizedHeavy },
    carrier: c,
  };
}

/**
 * Ухудшение раненых, ожидающих эвакуации в подразделении, за turns ходов.
 * Нестабилизированные тяжелораненые могут погибнуть; легкораненые — перейти в тяжелораненые.
 */
export function stepWoundedDeterioration(unit, cfg, rng, turns) {
  if (!unit) return { ok: false, unit, died: 0, worsened: 0 };
  const u = clone(unit);
  const n = Math.max(0, val(turns, 1));
  const src = readWounded(u);
  const pH = rule(cfg, "evacuation", "heavyDeteriorationRiskPerTurnUnstabilized", 0.08);
  const pL = rule(cfg, "evacuation", "lightDeteriorationRiskPerTurn", 0.005);
  const pHn = 1 - Math.pow(1 - pH, n);
  const pLn = 1 - Math.pow(1 - pL, n);
  const r = rngFn(rng);
  let died = 0, worsened = 0;
  if (r) {
    for (let i = 0; i < src.heavy; i++) if (r() < pHn) died++;
    for (let i = 0; i < src.light; i++) if (r() < pLn) worsened++;
    writeWounded(u, src.heavy - died + worsened, src.light - worsened);
    addKia(u, died);
  }
  return {
    ok: true,
    rolled: !!r,
    turns: n,
    riskHeavyToKia: r3(pHn),
    riskLightToHeavy: r3(pLn),
    expectedDeaths: r3(src.heavy * pHn),
    expectedWorsen: r3(src.light * pLn),
    died,
    worsened,
    unit: u,
  };
}

// ---------- эвакуация ----------

function applyMorale(u, delta, cfg) {
  if (!u || typeof u.morale !== "number" || !delta) return 0;
  const lo = rule(cfg, "evacuation", "moraleMin", 0);
  const hi = rule(cfg, "evacuation", "moraleMax", 100);
  const before = u.morale;
  u.morale = r2(clamp(before + delta, lo, hi));
  return r2(u.morale - before);
}

/**
 * Выгрузить раненых в точке эвакуации.
 * evacPoint: { hex | x,y | col,row, side, evacuatedHeavy, evacuatedLight, ... , sourceUnits: [...] }.
 * cfg: { sourceUnits: [подразделения, чья мораль восстанавливается], moraleTargets }.
 */
export function evacuateWoundedAtPoint(carrier, evacPoint, cfg) {
  const log = [];
  const none = { heavy: 0, light: 0, stabilizedHeavy: 0 };
  if (!carrier || !evacPoint) return { ok: false, reason: "missing_argument", evacuated: none, moraleDelta: 0, evacPoint, carrier, log };
  const c = clone(carrier);
  const p = clone(evacPoint);
  const def = roleOf(c, cfg);
  const w = ensureBoard(c);
  const o = cfg || {};
  const range = val(o.evacRangeHex, val(def.evacRangeHex, rule(cfg, "evacuation", "defaultRangeHex", 0)));
  const ch = normalizeHex(c), ph = normalizeHex(p);
  let distanceHex = null;
  if (ch && ph) {
    distanceHex = hexDistance(ch, ph);
    if (distanceHex > range) {
      log.push("точка эвакуации в " + distanceHex + " гекс. — дальше допустимых " + range);
      return { ok: false, reason: "out_of_range", distanceHex, evacuated: none, moraleDelta: 0, evacPoint: p, carrier: c, log };
    }
  }
  if (w.heavy + w.light === 0) {
    log.push("на борту нет раненых");
    return { ok: false, reason: "no_wounded_onboard", distanceHex, evacuated: none, moraleDelta: 0, evacPoint: p, carrier: c, log };
  }
  const evacuated = { heavy: w.heavy, light: w.light, stabilizedHeavy: w.stabilizedHeavy };
  const perEvac = val(def.moraleBonusPerEvacuated, rule(cfg, "evacuation", "moraleBonusPerEvacuatedDefault", 0.5));
  const heavyBonus = val(def.heavySavedMoraleBonus, 0);
  const moraleDelta = r2((evacuated.heavy + evacuated.light) * perEvac + evacuated.heavy * heavyBonus);
  p.evacuatedHeavy = (p.evacuatedHeavy || 0) + evacuated.heavy;
  p.evacuatedLight = (p.evacuatedLight || 0) + evacuated.light;
  p.evacuatedStabilizedHeavy = (p.evacuatedStabilizedHeavy || 0) + evacuated.stabilizedHeavy;
  p.evacuatedTotal = (p.evacuatedTotal || 0) + evacuated.heavy + evacuated.light;
  p.savedPersonnel = (p.savedPersonnel || 0) + evacuated.heavy + evacuated.light;
  const details = w.details.slice();
  c.woundedOnBoard = { heavy: 0, light: 0, stabilizedHeavy: 0, details: [] };
  c.stats = Object.assign({ evacuatedHeavy: 0, evacuatedLight: 0 }, c.stats || {});
  c.stats.evacuatedHeavy += evacuated.heavy;
  c.stats.evacuatedLight += evacuated.light;

  // Мораль: подразделения, из которых вывезены раненые (по details.fromUnitId), либо явно переданные.
  const moraleByUnit = {};
  let sourceUnits = null;
  if (Array.isArray(o.sourceUnits)) sourceUnits = o.sourceUnits.map(clone);
  else if (Array.isArray(o.moraleTargets)) sourceUnits = o.moraleTargets.map(clone);
  if (sourceUnits) {
    const fromIds = new Set(details.map((d) => d.fromUnitId).filter(Boolean));
    for (const u of sourceUnits) {
      const mine = details.filter((d) => d.fromUnitId && d.fromUnitId === u.id);
      let delta = moraleDelta;
      if (fromIds.size > 0 && mine.length > 0) {
        const h = mine.filter((d) => d.severity === "heavy").length;
        delta = r2(mine.length * perEvac + h * heavyBonus);
      } else if (fromIds.size > 0 && !fromIds.has(u.id)) {
        delta = 0;
      }
      const applied = applyMorale(u, delta, cfg);
      if (u.id) moraleByUnit[u.id] = applied;
    }
  }
  log.push("эвакуировано: тяжелораненых " + evacuated.heavy + " (стабилизированных " + evacuated.stabilizedHeavy + "), легкораненых " + evacuated.light + "; бонус морали " + moraleDelta);
  return {
    ok: true,
    distanceHex,
    evacuated,
    evacuatedDetails: details,
    moraleDelta,
    moraleByUnit,
    sourceUnits,
    evacPoint: p,
    carrier: c,
    log,
  };
}

// ---------- челнок ----------

function shuttleOf(c) {
  if (!c.shuttle || typeof c.shuttle !== "object") {
    c.shuttle = { state: "idle", depotHex: null, targetHex: null, moveProgress: 0, actionTurnsLeft: 0, tripsCompleted: 0, leg: null };
  }
  if (!SHUTTLE_STATES.includes(c.shuttle.state)) c.shuttle.state = "idle";
  c.shuttle.moveProgress = val(c.shuttle.moveProgress, 0);
  c.shuttle.actionTurnsLeft = val(c.shuttle.actionTurnsLeft, 0);
  c.shuttle.tripsCompleted = val(c.shuttle.tripsCompleted, 0);
  return c.shuttle;
}

function spendFuel(c, def, hexes) {
  const f = def.fuel || {};
  const perHex = val(f.consumptionLPerHex, 0);
  const idle = val(f.idleLPerTurn, 0);
  const use = hexes > 0 ? perHex * hexes : idle;
  if (typeof c.fuelL === "number") c.fuelL = r3(Math.max(0, c.fuelL - use));
  return r3(use);
}

function moveToward(c, dest, speed, events) {
  const sh = c.shuttle;
  const here = normalizeHex(c.hex) || [0, 0];
  const d = hexDistance(here, dest);
  if (d === 0) return { arrived: true, moved: 0 };
  sh.moveProgress += speed;
  const steps = Math.min(d, Math.floor(sh.moveProgress + 1e-9));
  if (steps <= 0) {
    events.push({ type: "progress", hex: here, progress: r3(sh.moveProgress) });
    return { arrived: false, moved: 0 };
  }
  sh.moveProgress = r3(Math.max(0, sh.moveProgress - steps));
  const next = hexStepToward(here, dest, steps);
  const moved = hexDistance(here, next);
  c.hex = next;
  c.stats = Object.assign({ distanceHex: 0 }, c.stats || {});
  c.stats.distanceHex = (c.stats.distanceHex || 0) + moved;
  const arrived = sameHex(next, dest);
  if (arrived) sh.moveProgress = 0;
  events.push({ type: "moved", from: here, to: next, movedHexes: moved, arrived });
  return { arrived, moved };
}

function defaultLoadFor(def) {
  const d = def.cargoDefaultsKg || {};
  const out = {};
  for (const k of CARGO_KEYS) out[k] = val(d[k], 0);
  return out;
}

/**
 * Продвинуть автоматический рейс челнока на один ход.
 * Состояния: idle → loading_at_depot → en_route_to_target → unloading_at_target → boarding_wounded
 *            → returning_to_depot → evacuating_at_depot → idle.
 * cfg: { loop, loadRequest, targetUnit, woundedSource, evacPoint, sourceUnits, speedMultiplier, stopWhenIdle }.
 */
export function stepShuttleTrip(carrier, depotHex, targetHex, cfg) {
  const events = [];
  if (!carrier) return { ok: false, reason: "no_carrier", carrier, events };
  let c = clone(carrier);
  const def = roleOf(c, cfg);
  const o = cfg || {};
  let sh = shuttleOf(c);
  const depot = normalizeHex(depotHex) || normalizeHex(sh.depotHex);
  const target = normalizeHex(targetHex) || normalizeHex(sh.targetHex);
  if (!depot || !target) return { ok: false, reason: "missing_hex", state: sh.state, carrier: c, events };
  sh.depotHex = depot;
  sh.targetHex = target;
  const prevState = sh.state;
  const baseSpeed = Math.max(0, val(o.hexesPerTurn, val(c.hexesPerTurn, val(def.hexesPerTurn, 1))));
  const canCarryWounded = val(def.woundedCapacity, 0) > 0 || (c.role === "vmto_truck" && o.allowEmergency === true);
  const loop = typeof o.loop === "boolean" ? o.loop : (typeof sh.loop === "boolean" ? sh.loop : !!rule(cfg, "shuttle", "loopByDefault", 1));
  let arrivedAt = null;
  let movedHexes = 0;
  let fuelUsedL = 0;
  const setState = (s, why) => {
    sh = shuttleOf(c);
    if (sh.state !== s) events.push({ type: "state", from: sh.state, to: s, reason: why });
    sh.state = s;
    c.status = s;
  };
  const boardHere = () => {
    if (!o.woundedSource) return;
    const src = o.woundedSource;
    const res = boardWounded(c, src, Object.assign({}, o, { allowEmergency: o.allowEmergency === true }));
    if (res.ok) {
      c = res.carrier;
      o.__woundedSourceAfter = res.sourceUnit;
      events.push({ type: "boarded", boarded: res.boarded, stabilizedHeavy: res.stabilizedHeavy });
    }
  };

  switch (sh.state) {
    case "idle": {
      if (sh.tripsCompleted > 0 && !loop) {
        events.push({ type: "stopped", reason: "loop_disabled" });
        break;
      }
      if (!sameHex(c.hex, depot)) {
        setState("returning_to_depot", "not_at_depot");
        break;
      }
      setState("loading_at_depot", "start_trip");
      sh.actionTurnsLeft = Math.max(0, val(def.loadTurns, 1));
      // переход к выполнению погрузки в этот же ход
      // falls through intentionally handled below by re-dispatch
      return continueAction(c, def, o, prevState, events);
    }
    case "loading_at_depot":
      return continueAction(c, def, o, prevState, events);
    case "en_route_to_target": {
      const m = moveToward(c, target, baseSpeed, events);
      movedHexes = m.moved;
      fuelUsedL = spendFuel(c, def, m.moved);
      if (m.arrived) {
        arrivedAt = "target";
        setState("unloading_at_target", "arrived_target");
        c.shuttle.actionTurnsLeft = Math.max(0, val(def.unloadTurns, 1));
      }
      break;
    }
    case "unloading_at_target": {
      fuelUsedL = spendFuel(c, def, 0);
      if (o.targetUnit && cargoMass(c.cargo) > 0) {
        const res = transferSupplies(c, o.targetUnit, Object.assign({}, o.transferRequest || {}, { rangeHex: Math.max(1, val(def.supplyRangeHex, 1)) }), o);
        if (res.ok) {
          c = res.carrier;
          o.__targetUnitAfter = res.targetUnit;
          events.push({ type: "unloaded", transferred: res.transferred, transferredKg: res.transferredKg });
        }
        sh = shuttleOf(c);
      } else if (!o.targetUnit && cargoMass(c.cargo) > 0 && o.dropCargoAtTarget !== false) {
        const dropped = normalizeCargo(c.cargo);
        c.cargo = emptyCargo();
        events.push({ type: "unloaded", transferred: dropped, transferredKg: cargoMass(dropped), abstract: true });
      }
      sh.actionTurnsLeft = Math.max(0, sh.actionTurnsLeft - 1);
      if (sh.actionTurnsLeft <= 0) {
        if (canCarryWounded && o.boardWoundedAtTarget !== false) {
          setState("boarding_wounded", "unloaded");
          sh.actionTurnsLeft = Math.max(0, val(def.boardTurns, 1));
        } else {
          setState("returning_to_depot", "unloaded");
          c.shuttle.moveProgress = 0;
        }
      }
      break;
    }
    case "boarding_wounded": {
      fuelUsedL = spendFuel(c, def, 0);
      boardHere();
      sh = shuttleOf(c);
      sh.actionTurnsLeft = Math.max(0, c.shuttle.actionTurnsLeft - 1);
      if (sh.actionTurnsLeft <= 0) {
        setState("returning_to_depot", "boarding_done");
        c.shuttle.moveProgress = 0;
      }
      break;
    }
    case "returning_to_depot": {
      const speed = baseSpeed * (ensureBoard(c).heavy + c.woundedOnBoard.light > 0 ? val(def.evacSpeedMultiplier, 1) : 1);
      const m = moveToward(c, depot, speed, events);
      movedHexes = m.moved;
      fuelUsedL = spendFuel(c, def, m.moved);
      if (m.arrived) {
        arrivedAt = "depot";
        const w = ensureBoard(c);
        if (w.heavy + w.light > 0) {
          setState("evacuating_at_depot", "arrived_depot_with_wounded");
          c.shuttle.actionTurnsLeft = 1;
        } else {
          c.shuttle.tripsCompleted += 1;
          setState("idle", "arrived_depot");
          events.push({ type: "trip_completed", tripsCompleted: c.shuttle.tripsCompleted });
        }
      }
      break;
    }
    case "evacuating_at_depot": {
      fuelUsedL = spendFuel(c, def, 0);
      const point = o.evacPoint ? clone(o.evacPoint) : { hex: depot.slice() };
      if (!normalizeHex(point)) point.hex = depot.slice();
      const res = evacuateWoundedAtPoint(c, point, Object.assign({}, o, { evacRangeHex: Math.max(hexDistance(c.hex, normalizeHex(point)), val(def.evacRangeHex, 0)) }));
      if (res.ok) {
        c = res.carrier;
        o.__evacPointAfter = res.evacPoint;
        o.__sourceUnitsAfter = res.sourceUnits;
        events.push({ type: "evacuated", evacuated: res.evacuated, moraleDelta: res.moraleDelta });
      }
      sh = shuttleOf(c);
      sh.actionTurnsLeft = Math.max(0, sh.actionTurnsLeft - 1);
      if (sh.actionTurnsLeft <= 0) {
        sh.tripsCompleted += 1;
        setState("idle", "evacuated");
        events.push({ type: "trip_completed", tripsCompleted: c.shuttle.tripsCompleted });
      }
      break;
    }
    default:
      setState("idle", "unknown_state");
  }
  return finish(c, prevState, arrivedAt, movedHexes, fuelUsedL, events, o);
}

function continueAction(c, def, o, prevState, events) {
  let sh = c.shuttle;
  let fuelUsedL = spendFuel(c, def, 0);
  if (cargoMass(c.cargo) === 0 && o.loadAtDepot !== false) {
    const req = o.loadRequest || defaultLoadFor(def);
    const res = loadSupplies(c, req, o);
    c = res.carrier;
    events.push({ type: "loaded", loaded: res.loaded, loadedKg: res.loadedKg, rejectedKg: res.rejectedKg });
    sh = shuttleOf(c);
  }
  sh.actionTurnsLeft = Math.max(0, sh.actionTurnsLeft - 1);
  if (sh.actionTurnsLeft <= 0) {
    events.push({ type: "state", from: sh.state, to: "en_route_to_target", reason: "loaded" });
    sh.state = "en_route_to_target";
    c.status = "en_route_to_target";
    sh.moveProgress = 0;
  }
  return finish(c, prevState, null, 0, fuelUsedL, events, o);
}

function finish(c, prevState, arrivedAt, movedHexes, fuelUsedL, events, o) {
  const sh = c.shuttle;
  const out = {
    ok: true,
    state: sh.state,
    prevState,
    hex: normalizeHex(c.hex),
    arrivedAt,
    movedHexes,
    progress: r3(sh.moveProgress),
    fuelUsedL,
    tripsCompleted: sh.tripsCompleted,
    carrier: c,
    events,
  };
  if (o && o.__targetUnitAfter) out.targetUnit = o.__targetUnitAfter;
  if (o && o.__woundedSourceAfter) out.woundedSource = o.__woundedSourceAfter;
  if (o && o.__evacPointAfter) out.evacPoint = o.__evacPointAfter;
  if (o && o.__sourceUnitsAfter) out.sourceUnits = o.__sourceUnitsAfter;
  return out;
}

export default {
  val,
  LOGISTICS_ROLES,
  SHUTTLE_STATES,
  CARGO_KEYS,
  DEFAULT_LOGISTICS_CONFIG,
  normalizeHex,
  hexDistance,
  hexStepToward,
  getCargoMassKg,
  getRemainingCargoKg,
  getFreeWoundedSlots,
  createLogisticsUnit,
  loadSupplies,
  transferSupplies,
  boardWounded,
  stepOnboardWoundedRisk,
  stepWoundedDeterioration,
  evacuateWoundedAtPoint,
  stepShuttleTrip,
};
