// Боевой расчёт (этап 3): P_hit по модели weapons.json, укрытия, пробитие, выбор оружия, предпросмотр огня.
// Чистые функции без DOM.

import { azimuth, angleDiff } from "./visibility.js";
import { hexDistM } from "./hex.js";

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function r3(v) { return Math.round(v * 1000) / 1000; }

/** Индекс оружия из data/weapons.json по id. */
export function buildWeaponsIndex(weaponsData) {
  const byId = {};
  if (weaponsData && Array.isArray(weaponsData.weapons)) {
    for (const w of weaponsData.weapons) byId[w.id] = w;
  }
  return {
    byId,
    hitModel: (weaponsData && weaponsData.hitModel) || null,
    coverMatrix: (weaponsData && weaponsData.coverMatrix) || null,
  };
}

/**
 * Базовая вероятность попадания P_base(d) без модификаторов (docs/weapons.md, раздел 3).
 * distanceM — расстояние в метрах.
 */
export function calcBasePHit(weaponDef, distanceM, hitModel) {
  if (!weaponDef || !weaponDef.hitModelRef || !hitModel || !hitModel.classes) return 0;
  const ref = weaponDef.hitModelRef;
  const cls = hitModel.classes[ref.class];
  if (!cls) return 0;
  const d = distanceM;
  const rEff = ref.rEffM;
  const rMin = ref.minRangeM || 0;
  const dPb = ref.directFirePlateauM || 0;
  if (d < rMin - 1e-9 || d > rEff + 1e-9) return 0;
  const curve = cls.curve;
  if (curve === "direct") {
    if (d <= dPb + 1e-9 || rEff <= dPb) return cls.P0;
    return clamp(cls.P0 - (cls.P0 - cls.P_edge) * (d - dPb) / (rEff - dPb), 0, 1);
  }
  if (curve === "unguided_at") {
    const rFar = rEff + 200;
    if (d <= dPb + 1e-9 || rFar <= dPb) return cls.P0;
    return clamp(cls.P0 * Math.pow(cls.P_far / cls.P0, Math.max(0, d - dPb) / (rFar - dPb)), 0, 1);
  }
  if (curve === "guided" || curve === "indirect") {
    return cls.P0;
  }
  return 0;
}

/** Проверка наличия единицы техники с present > 0. */
export function equipmentPresent(unit, eqId) {
  const eq = unit && unit.composition && Array.isArray(unit.composition.equipment) ? unit.composition.equipment : [];
  const item = eq.find((e) => e.id === eqId);
  return item && typeof item.present === "number" ? item.present : 0;
}

/** Первая имеющаяся бронетехника цели (present > 0) из combat.vehicleCover, или null. */
export function targetArmor(unit, combatRules) {
  const vc = combatRules && combatRules.vehicleCover;
  if (!vc || !unit || !unit.composition || !Array.isArray(unit.composition.equipment)) return null;
  for (const e of unit.composition.equipment) {
    if (typeof e.present === "number" && e.present > 0 && vc[e.id] && typeof vc[e.id] === "object") {
      return { equipmentId: e.id, present: e.present, rule: vc[e.id] };
    }
  }
  return null;
}

/** Укрытие пешей цели по клетке (rules.combat.coverByCell). */
export function coverByCell(cell, combatRules) {
  const cbc = combatRules && combatRules.coverByCell;
  if (!cbc || !Array.isArray(cbc.rules) || !cell) return (cbc && cbc.default) || "open";
  for (const r of cbc.rules) {
    const w = r.when || {};
    if (w.legacy !== undefined) {
      if (Array.isArray(w.legacy)) { if (!w.legacy.includes(cell.legacy)) continue; }
      else if (cell.legacy !== w.legacy) continue;
    }
    if (w.buildingDensityMin !== undefined && (cell.buildingDensity || 0) < w.buildingDensityMin) continue;
    if (w.treeCoverMin !== undefined && (cell.treeCover || 0) < w.treeCoverMin) continue;
    return r.cover;
  }
  return cbc.default || "open";
}


// ---------- шаг 2: раздельные каналы цели «пехота» / «техника» ----------
/** Боевая бронетехника, дающая цели укрытие брони (ключи combat.vehicleCover). */
const ARMORED_VEHICLE_FALLBACK_CREW = { bmd: 2, bmp: 3, btr: 3, brm: 3 };

/**
 * Бронепробитие оружия (условный pen): > 0 — оружие может поражать бронетехнику.
 * Признак: роль antiArmor, отдельный боеприпас против брони (ammoVsArmor, например 2А42 → ac_30_ap)
 * или бронебойный/кумулятивный боеприпас. Стрелковое оружие (АК-74, ПКМ, СВД: ball_545) — pen = 0.
 */
const ARMOR_PIERCING_AMMO = new Set([
  "heat_pg7vl", "heat_tandem", "atgm", "ac_30_ap", "tank_125_ap", "hmg_127",
]);
export function weaponArmorPen(unitWeapon) {
  if (!unitWeapon) return 0;
  if (unitWeapon.role === "antiArmor") return 1;
  if (unitWeapon.ammoVsArmor) return 1;
  if (unitWeapon.ammo && ARMOR_PIERCING_AMMO.has(unitWeapon.ammo)) return 1;
  return 0;
}

function livePersonnelOfTarget(target) {
  if (!target) return 0;
  if (typeof target.personnel === "number") return target.personnel;
  if (typeof target.men === "number") return target.men;
  const p = target.composition && target.composition.personnel;
  if (p && typeof p.current === "number") return p.current;
  if (p && typeof p.authorized === "number") return p.authorized;
  if (typeof target.health === "number") return target.health;
  return 0;
}

function vehicleCrewSize(eqId, rules, combatRules) {
  const cat = (rules && rules.logistics && rules.logistics.vehicles)
    || (rules && rules.vehicles)
    || null;
  if (cat && cat[eqId] && typeof cat[eqId].crew === "number") return cat[eqId].crew;
  if (ARMORED_VEHICLE_FALLBACK_CREW[eqId] !== undefined) return ARMORED_VEHICLE_FALLBACK_CREW[eqId];
  const losses = combatRules && combatRules.losses;
  if (losses && typeof losses.crewLossOnVehicleKill === "number") return losses.crewLossOnVehicleKill;
  return 2;
}

function vehiclePassengerSeats(eqId, rules) {
  const cat = (rules && rules.logistics && rules.logistics.vehicles)
    || (rules && rules.vehicles)
    || null;
  if (cat && cat[eqId] && typeof cat[eqId].maxPassengers === "number") return cat[eqId].maxPassengers;
  return 0;
}

/**
 * На марше ли цель: движение в режиме march (по дороге, вне контакта) в этом ходу.
 * ctx.onMarch, если задан, имеет приоритет; иначе target.marchingThisTurn / target.onMarch.
 */
export function isTargetOnMarch(target, ctx) {
  if (ctx && typeof ctx.onMarch === "boolean") return ctx.onMarch;
  if (ctx && typeof ctx.marching === "boolean") return ctx.marching;
  return !!(target && (target.marchingThisTurn === true || target.onMarch === true));
}

/**
 * Состав цели: живая бронетехника, места внутри неё и пехота вне брони.
 * rules — полные rules (logistics.vehicles.<id>.crew / maxPassengers) или rules.combat.
 * ctx — { onMarch } (см. isTargetOnMarch).
 *
 * - На марше (march, вне боя): внутри брони все, кто помещается: vehicleSeats = Σ present × (crew + maxPassengers).
 *   dismountedPersonnel = max(0, personnel − vehicleSeats) — только пехота сверх мест.
 * - В бою или на стоянке: пехота спешена, внутри брони только экипаж: crewInVehicles = Σ present × crew.
 *   dismountedPersonnel = max(0, personnel − crewInVehicles).
 * Экипаж: из каталога техники, иначе bmd 2 / bmp,btr,brm 3, иначе crewLossOnVehicleKill ?? 2 на машину.
 */
export function getTargetComponents(target, rules, ctx) {
  const combatRules = rules && rules.combat ? rules.combat : rules;
  const vc = combatRules && combatRules.vehicleCover;
  const eq = target && target.composition && Array.isArray(target.composition.equipment) ? target.composition.equipment : [];
  let vehiclesAlive = 0;
  let crewInVehicles = 0;
  let vehicleSeats = 0;
  const vehicles = [];
  for (const e of eq) {
    if (!e || typeof e.present !== "number" || e.present <= 0) continue;
    if (!vc || !vc[e.id] || typeof vc[e.id] !== "object") continue;
    const crewEach = vehicleCrewSize(e.id, rules, combatRules);
    const paxEach = vehiclePassengerSeats(e.id, rules);
    vehiclesAlive += e.present;
    crewInVehicles += e.present * crewEach;
    vehicleSeats += e.present * (crewEach + paxEach);
    vehicles.push({ id: e.id, present: e.present, crewEach, passengerEach: paxEach });
  }
  const personnel = livePersonnelOfTarget(target);
  const onMarch = isTargetOnMarch(target, ctx);
  const insideArmor = onMarch ? vehicleSeats : crewInVehicles;
  const dismountedPersonnel = vehiclesAlive > 0
    ? Math.max(0, personnel - insideArmor)
    : personnel;
  return {
    vehiclesAlive, crewInVehicles, vehicleSeats, personnel, dismountedPersonnel,
    onMarch, posture: onMarch ? "march" : "combat",
    protectedInside: Math.min(personnel, insideArmor), vehicles,
  };
}

/**
 * Канал цели для оружия:
 * - нет живой бронетехники → 'infantry';
 * - есть бронетехника и оружие бронебойное (pen > 0) → 'vehicle';
 * - есть бронетехника, оружие без бронепробития, но есть пехота вне брони → 'infantry' (укрытие местности);
 * - есть бронетехника, оружие без бронепробития, вся пехота внутри брони → 'vehicle'.
 */
export function resolveTargetChannel(weapon, target, rules, ctx) {
  const comp = getTargetComponents(target, rules, ctx);
  if (!target || comp.vehiclesAlive <= 0) return "infantry";
  if (weaponArmorPen(weapon) > 0) return "vehicle";
  if (comp.dismountedPersonnel > 0) return "infantry";
  return "vehicle";
}

/**
 * Определить укрытие цели (броня или местность + поправка на положение).
 * Возвращает { cover, isArmor, equipmentId, armorArc, prone }.
 */
export function resolveTargetCover(shooter, target, cell, combatRules, targetState, channelOpts) {
  const armor = targetArmor(target, combatRules);
  // Канал «пехота»: стрелковое оружие по спешенной пехоте смешанного отряда — укрытие местности, не брони.
  const forceInfantry = !!(channelOpts && channelOpts.targetChannel === "infantry");
  if (armor && !forceInfantry) {
    const vc = combatRules.vehicleCover;
    if (armor.rule.any) {
      return { cover: armor.rule.any, isArmor: true, equipmentId: armor.equipmentId, armorArc: "any", prone: false };
    }
    const frontArc = vc.frontArcDeg || 60;
    const sameCell = shooter.x === target.x && shooter.y === target.y;
    const az = sameCell ? (target.facing || 0) : azimuth(target.x, target.y, shooter.x, shooter.y);
    const isFront = sameCell || angleDiff(az, target.facing || 0) <= frontArc + 1e-9;
    return {
      cover: isFront ? armor.rule.front : armor.rule.side,
      isArmor: true,
      equipmentId: armor.equipmentId,
      armorArc: isFront ? "front" : "side",
      prone: false,
    };
  }
  const proneStates = (combatRules && combatRules.proneWhenState) || ["suppressed", "withdrawing", "incapable"];
  const prone = proneStates.includes(targetState);
  let cov = coverByCell(cell, combatRules);
  if (prone && cov === "open") cov = "prone";
  return { cover: cov, isArmor: false, equipmentId: null, armorArc: null, prone };
}

/** Доступно ли оружие отряда для стрельбы. */
export function isWeaponAvailable(unit, uw) {
  if (!uw || uw.role === "none" || !uw.ammo) return false;
  if (uw.requiresEquipment) return equipmentPresent(unit, uw.requiresEquipment) > 0;
  return true;
}

/** Есть ли у отряда доступное оружие поддержки (pkm). */
export function hasSupportWeapon(unit) {
  return Array.isArray(unit && unit.weapons) && unit.weapons.some((uw) => uw.role === "support" && isWeaponAvailable(unit, uw));
}

/** Боеприпас для данного оружия по цели (с учётом ammoVsArmor). */
export function ammoForTarget(uw, isArmor) {
  if (!uw) return null;
  return (isArmor && uw.ammoVsArmor) ? uw.ammoVsArmor : uw.ammo;
}

/** Строка матрицы укрытий { exposure, pPenetrateOrDestroy }. */
export function coverMatrixEntry(coverMatrix, cover, ammo) {
  const cells = coverMatrix && coverMatrix.cells;
  const row = cells && cells[cover];
  const entry = row && row[ammo];
  if (!entry) return { exposure: 1, pPenetrateOrDestroy: 0 };
  return {
    exposure: typeof entry.exposure === "number" ? entry.exposure : 1,
    pPenetrateOrDestroy: typeof entry.pPenetrateOrDestroy === "number" ? entry.pPenetrateOrDestroy : 0,
  };
}

// ---------- шаг 3: сила огня по численности стрелка ----------
const VEHICLE_WEAPON_CATEGORIES = new Set(["autocannon", "tank_gun"]);
const CREW_SERVED_CATEGORIES = new Set(["mortar", "artillery"]);
const CREW_SERVED_IDS = new Set(["mortar82", "mortar120", "d30"]);
const ARMORED_PLATFORM_IDS = ["bmd", "bmp", "btr", "brm"];

function equipmentListOf(unit) {
  return unit && unit.composition && Array.isArray(unit.composition.equipment) ? unit.composition.equipment : [];
}

/** Живые платформы (present > 0; если present не число — count) по фильтру id. */
function alivePlatforms(unit, pred) {
  let n = 0;
  let found = false;
  for (const e of equipmentListOf(unit)) {
    if (!e || !pred(e.id)) continue;
    found = true;
    const v = typeof e.present === "number" ? e.present : (typeof e.count === "number" ? e.count : 0);
    if (v > 0) n += v;
  }
  return { n, found };
}

/**
 * Основа коэффициента численности стрелка:
 * - 'platform' — бортовое оружие техники (requiresEquipment, например 2А42 на БМД; категории autocannon/tank_gun)
 *   и расчёты миномётов/артиллерии (роль indirect, категории mortar/artillery, mortar82/mortar120/d30);
 * - 'personnel' — пехотное/переносное оружие (АК, ПКМ, СВД, РПГ, ПТРК, АГС и т. п.).
 */
export function shooterStrengthBasis(shooter, weapon, weaponsIdx) {
  if (!weapon) return "personnel";
  if (typeof weapon === "string") weapon = { id: weapon };
  const wDef = weaponsIdx && weaponsIdx.byId ? weaponsIdx.byId[weapon.id] : null;
  const cat = (wDef && wDef.category) || weapon.category || null;
  if (weapon.requiresEquipment) return "platform";
  if (cat && VEHICLE_WEAPON_CATEGORIES.has(cat)) return "platform";
  if (weapon.role === "indirect" || (cat && CREW_SERVED_CATEGORIES.has(cat)) || CREW_SERVED_IDS.has(weapon.id)) return "platform";
  return "personnel";
}

/** Число живых платформ для бортового/расчётного оружия. */
export function shooterAlivePlatforms(shooter, weapon, weaponsIdx) {
  if (typeof weapon === "string") weapon = { id: weapon };
  const wDef = weaponsIdx && weaponsIdx.byId && weapon ? weaponsIdx.byId[weapon.id] : null;
  const cat = (wDef && wDef.category) || (weapon && weapon.category) || null;
  if (weapon && weapon.requiresEquipment) return alivePlatforms(shooter, (id) => id === weapon.requiresEquipment).n;
  const crewServed = weapon && (weapon.role === "indirect" || (cat && CREW_SERVED_CATEGORIES.has(cat)) || CREW_SERVED_IDS.has(weapon.id));
  if (crewServed) {
    const own = alivePlatforms(shooter, (id) => id === weapon.id);
    if (own.found) return own.n;
    const any = alivePlatforms(shooter, (id) => typeof id === "string" && (id.startsWith("mortar") || id === "d30" || id.startsWith("arty")));
    return any.found ? any.n : 1;
  }
  const veh = alivePlatforms(shooter, (id) => ARMORED_PLATFORM_IDS.includes(id));
  return veh.found ? veh.n : 1;
}

/**
 * Коэффициент силы огня стрелка (шаг 3).
 * Пехотное оружие: personnel <= 0 → 0, иначе clamp(sqrt(personnel / refPersonnel), 0.35, 1.8), refPersonnel = rules.combat.strengthRefPersonnel ?? 9.
 * Бортовое оружие техники и расчёты миномётов/артиллерии: alivePlatforms <= 0 → 0, иначе clamp(sqrt(alivePlatforms), 0.5, 1.8).
 */
export function calcShooterStrengthFactor(shooter, weapon, rules, weaponsIdx) {
  const combat = rules && rules.combat ? rules.combat : rules;
  const basis = shooterStrengthBasis(shooter, weapon, weaponsIdx);
  if (basis === "platform") {
    const n = shooterAlivePlatforms(shooter, weapon, weaponsIdx);
    if (!(n > 0)) return 0;
    return clamp(Math.sqrt(n), 0.5, 1.8);
  }
  const ref = combat && typeof combat.strengthRefPersonnel === "number" && combat.strengthRefPersonnel > 0 ? combat.strengthRefPersonnel : 9;
  const personnel = Math.max(0, livePersonnelOfTarget(shooter));
  if (personnel <= 0) return 0;
  // Шаг 4: легкораненые остаются в строю, но учитываются как 0,5 боеспособного бойца.
  const effective = effectiveCombatPersonnel(shooter, personnel);
  if (effective <= 0) return 0;
  return clamp(Math.sqrt(effective / ref), 0.35, 1.8);
}

/**
 * Эффективная численность для силы огня пехотного оружия (шаг 4):
 * effectivePersonnel = max(0, personnel − 0.5 × min(personnel, lightWounded)).
 */
export function effectiveCombatPersonnel(unit, personnel) {
  const n = typeof personnel === "number" ? personnel : Math.max(0, livePersonnelOfTarget(unit));
  const lw = unit && typeof unit.lightWounded === "number" && unit.lightWounded > 0 ? unit.lightWounded : 0;
  return Math.max(0, n - 0.5 * Math.min(n, lw));
}

// ---------- шаг 4: потери внутри подбитой машины ----------
export const DEFAULT_VEHICLE_KILL_CASUALTIES = Object.freeze({
  crewHitChance: 0.65,
  passengerHitChance: 0.55,
  kiaShare: 0.30,
  heavyWoundedShare: 0.35,
  moraleWeights: Object.freeze({ kia: 1.0, woundedHeavy: 0.7, woundedLight: 0.25 }),
  vehicleKillSuppressionBonus: 12,
  suppressionPerWeightedLoss: 6,
});

/** Параметры броска потерь при подбитии машины: rules.combat.vehicleKillCasualties поверх значений по умолчанию. */
export function vehicleKillCasualtyRules(rules) {
  const combat = rules && rules.combat ? rules.combat : rules;
  const c = (combat && combat.vehicleKillCasualties) || {};
  const d = DEFAULT_VEHICLE_KILL_CASUALTIES;
  const num = (v, def) => (typeof v === "number" && Number.isFinite(v) ? v : def);
  const mw = c.moraleWeights || {};
  return {
    crewHitChance: num(c.crewHitChance, d.crewHitChance),
    passengerHitChance: num(c.passengerHitChance, d.passengerHitChance),
    kiaShare: num(c.kiaShare, d.kiaShare),
    heavyWoundedShare: num(c.heavyWoundedShare, d.heavyWoundedShare),
    moraleWeights: {
      kia: num(mw.kia, d.moraleWeights.kia),
      woundedHeavy: num(mw.woundedHeavy, d.moraleWeights.woundedHeavy),
      woundedLight: num(mw.woundedLight, d.moraleWeights.woundedLight),
    },
    vehicleKillSuppressionBonus: num(c.vehicleKillSuppressionBonus, d.vehicleKillSuppressionBonus),
    suppressionPerWeightedLoss: num(c.suppressionPerWeightedLoss, d.suppressionPerWeightedLoss),
  };
}

function rngFn(rng) {
  if (typeof rng === "function") return rng;
  if (rng && typeof rng.next === "function") return () => rng.next();
  return Math.random;
}

/**
 * Бросок потерь среди людей внутри подбитой машины (шаг 4).
 * params: { crewInside, passengersInside, cfg } — cfg = rules.combat.vehicleKillCasualties (или rules целиком).
 * Для каждого человека внутри: rng() < hitChance (экипаж — crewHitChance, десант — passengerHitChance);
 * если пострадал, r = rng(): r < kiaShare → погибший; r < kiaShare + heavyWoundedShare → тяжелораненый; иначе легкораненый.
 * rng — функция () → [0,1) или генератор с next().
 */
export function rollVehicleKillCasualties(params, rng) {
  const p = params || {};
  const rawCfg = p.cfg && p.cfg.combat ? p.cfg.combat.vehicleKillCasualties : p.cfg;
  const cfg = vehicleKillCasualtyRules({ combat: { vehicleKillCasualties: rawCfg || {} } });
  const w = cfg.moraleWeights;
  const next = rngFn(rng);
  const crewInside = Math.max(0, Math.floor(Number(p.crewInside) || 0));
  const passengersInside = Math.max(0, Math.floor(Number(p.passengersInside) || 0));
  let kia = 0, woundedHeavy = 0, woundedLight = 0;
  const rollOne = (chance) => {
    if (!(next() < chance)) return;
    const r = next();
    if (r < cfg.kiaShare) kia++;
    else if (r < cfg.kiaShare + cfg.heavyWoundedShare) woundedHeavy++;
    else woundedLight++;
  };
  for (let i = 0; i < crewInside; i++) rollOne(cfg.crewHitChance);
  for (let i = 0; i < passengersInside; i++) rollOne(cfg.passengerHitChance);
  return {
    crewInside, passengersInside, totalInside: crewInside + passengersInside,
    kia, woundedHeavy, woundedLight,
    outOfAction: kia + woundedHeavy,
    moraleWeight: +(kia * w.kia + woundedHeavy * w.woundedHeavy + woundedLight * w.woundedLight).toFixed(3),
  };
}

/**
 * Кто находится внутри подбитой машины (шаг 4). Вызывать до уменьшения present у подбитой машины.
 * - crewInside — экипаж машины (rules.logistics.vehicles[eqId].crew), не больше доступных людей;
 * - passengersInside — 0 в бою/на стоянке (пехота спешена); на марше
 *   min(maxPassengers, ceil(mountedTotal / aliveVehiclesBeforeHit)),
 *   где mountedTotal = max(0, min(totalPassengerSeats, personnel − totalCrew)).
 * opts: { onMarch, personnel, aliveVehiclesBeforeHit }.
 */
export function vehicleKillOccupants(unit, eqId, rules, opts = {}) {
  const combatRules = rules && rules.combat ? rules.combat : rules;
  const onMarch = opts.onMarch === true;
  const personnel = Math.max(0, Math.floor(typeof opts.personnel === "number" ? opts.personnel : livePersonnelOfTarget(unit)));
  const comp = getTargetComponents(unit, rules, { onMarch });
  const crewEach = vehicleCrewSize(eqId, rules, combatRules);
  const paxEach = vehiclePassengerSeats(eqId, rules);
  const crewInside = Math.max(0, Math.min(crewEach, personnel));
  let passengersInside = 0;
  if (onMarch) {
    const totalCrew = comp.crewInVehicles;
    const totalPassengerSeats = Math.max(0, comp.vehicleSeats - comp.crewInVehicles);
    const mountedTotal = Math.max(0, Math.min(totalPassengerSeats, personnel - totalCrew));
    const alive = typeof opts.aliveVehiclesBeforeHit === "number" ? opts.aliveVehiclesBeforeHit : comp.vehiclesAlive;
    if (alive > 0 && mountedTotal > 0) passengersInside = Math.min(paxEach, Math.ceil(mountedTotal / alive));
    passengersInside = Math.max(0, Math.min(passengersInside, personnel - crewInside));
  }
  return { crewInside, passengersInside, posture: onMarch ? "march" : "combat" };
}

/**
 * Расчёт P_hit и разбора множителей для пары «стрелок — цель — конкретное оружие».
 * opts: {
 *   shooter, target (или null при навесном огне по клетке), targetPos: [x, y], targetCell,
 *   unitWeapon, weaponsIdx, combatRules, moraleRules, metersPerTile,
 *   losBlocked, detectionP, isLostMarker, isPrep, shooterMoved, targetMoved,
 *   shooterState, targetState
 * }
 */
export function computeFireBreakdown(opts) {
  const {
    shooter, target, targetPos, targetCell, unitWeapon, weaponsIdx, combatRules, moraleRules,
    metersPerTile, losBlocked, detectionP, isLostMarker, isPrep,
    shooterMoved, targetMoved, shooterState, targetState,
    kCondition = 1, targetBreakingContact = false, breakContactRules = null,
  } = opts;
  const wDef = weaponsIdx && weaponsIdx.byId && unitWeapon ? weaponsIdx.byId[unitWeapon.id] : null;
  const hitModel = weaponsIdx && weaponsIdx.hitModel;
  const coverMatrix = weaponsIdx && weaponsIdx.coverMatrix;
  const [tx, ty] = targetPos;
  const sameCell = tx === shooter.x && ty === shooter.y;
  const sameCellM = (combatRules && combatRules.sameCellDistanceM) || 50;
  const distanceM = sameCell ? sameCellM : hexDistM(shooter.x, shooter.y, tx, ty);
  const distTiles = sameCell ? 0 : distanceM / (metersPerTile || 100);
  const ref = wDef && wDef.hitModelRef;
  const cls = ref && hitModel && hitModel.classes ? hitModel.classes[ref.class] : null;
  const curve = cls ? cls.curve : null;
  const isIndirect = unitWeapon && (unitWeapon.role === "indirect" || curve === "indirect");

  const rulesForCrew = opts.rules || combatRules;
  const targetCtx = opts.targetContext || (typeof opts.targetOnMarch === "boolean" ? { onMarch: opts.targetOnMarch } : null);
  const targetComp = target ? getTargetComponents(target, rulesForCrew, targetCtx) : null;
  const targetChannel = target ? resolveTargetChannel(unitWeapon, target, rulesForCrew, targetCtx) : "infantry";
  const targetHasArmor = !!(targetComp && targetComp.vehiclesAlive > 0);
  const covInfo = target
    ? resolveTargetCover(shooter, target, targetCell, combatRules, targetState || "steady", { targetChannel })
    : { cover: coverByCell(targetCell, combatRules), isArmor: false, equipmentId: null, armorArc: null, prone: false };
  const ammo = ammoForTarget(unitWeapon, covInfo.isArmor);
  const cm = coverMatrixEntry(coverMatrix, covInfo.cover, ammo);

  let reason = null;
  if (!wDef || !ref || !cls) reason = "noWeapon";
  else if (!isIndirect && losBlocked) reason = "losBlocked";
  else if (distanceM < (ref.minRangeM || 0) - 1e-9 || distanceM > ref.rEffM + 1e-9) reason = "outOfRange";

  const pBase = reason ? 0 : calcBasePHit(wDef, distanceM, hitModel);

  const mods = (hitModel && hitModel.modifiers) || {};
  let kMoveTarget = 1;
  if (targetMoved) {
    if (mods.k_move_target_by_class && curve && mods.k_move_target_by_class[curve] !== undefined) {
      kMoveTarget = mods.k_move_target_by_class[curve];
    } else {
      kMoveTarget = (mods.k_move_target && mods.k_move_target.moving) || 0.77;
    }
  }
  const kPosture = covInfo.isArmor
    ? ((mods.k_posture && mods.k_posture.vehicle) || 1)
    : (covInfo.prone ? ((mods.k_posture && mods.k_posture.prone) || 0.6) : ((mods.k_posture && mods.k_posture.standing_running) || 1));

  const suppMult = (moraleRules && moraleRules.suppressedFireMultiplier !== undefined) ? moraleRules.suppressedFireMultiplier : 0.6;
  const kShooterSuppressed = shooterState === "suppressed" ? suppMult : 1;

  const movedPen = isPrep
    ? ((combatRules && combatRules.prepFire && combatRules.prepFire.movingPenalty) || 0.7)
    : ((combatRules && combatRules.shooterMoved && combatRules.shooterMoved.moved) || 0.7);
  const kShooterMoved = shooterMoved ? movedPen : 1;

  let kVisibility = 1;
  if (isLostMarker) {
    kVisibility = (combatRules && combatRules.lostMarkerFire && combatRules.lostMarkerFire.k) || 0.5;
  } else if (typeof detectionP === "number" && detectionP < ((combatRules && combatRules.nearThresholdDetectionP) || 0.6) - 1e-9) {
    kVisibility = (mods.k_visibility && mods.k_visibility.detected_near_threshold) || 0.85;
  }

  const kCoverExposure = cm.exposure;
  const kSupport = (unitWeapon && unitWeapon.role === "primary" && hasSupportWeapon(shooter))
    ? ((combatRules && combatRules.supportMultiplier) || 1.1)
    : 1;

  const kCond = typeof kCondition === "number" ? kCondition : 1;
  const kBreakContact = targetBreakingContact ? ((breakContactRules && breakContactRules.incomingHitMult) || 0.7) : 1;
  const kEngineering = typeof opts.kEngineering === "number" && Number.isFinite(opts.kEngineering) ? opts.kEngineering : 1;
  const pHitUnscaled = reason ? 0 : clamp(pBase * kMoveTarget * kPosture * kShooterSuppressed * kShooterMoved * kVisibility * kCoverExposure * kSupport * kCond * kBreakContact * kEngineering, 0, 1);
  // Шаг 3: сила огня зависит от численности стрелка (пехота) или числа живых машин/стволов (бортовое/расчётное оружие).
  const strengthBasis = shooterStrengthBasis(shooter, unitWeapon, weaponsIdx);
  const strengthFactor = calcShooterStrengthFactor(shooter, unitWeapon, rulesForCrew, weaponsIdx);
  const strengthPlatforms = strengthBasis === "platform" ? shooterAlivePlatforms(shooter, unitWeapon, weaponsIdx) : null;
  const pHit = reason ? 0 : clamp(pHitUnscaled * strengthFactor, 0, 0.95);
  // Шаг 2 (следствие): стрелковое оружие без бронепробития (pen = 0) по каналу «техника»
  // (все внутри брони: марш или остался только экипаж) броню не пробивает — эффект 0.
  const smallArmsVsArmor = targetChannel === "vehicle" && targetHasArmor && weaponArmorPen(unitWeapon) === 0;
  const pPenetrate = smallArmsVsArmor ? 0 : cm.pPenetrateOrDestroy;

  return {
    ok: !reason,
    reason,
    shooterId: shooter.id,
    targetId: target ? target.id : null,
    targetPos: [tx, ty],
    weaponId: unitWeapon ? unitWeapon.id : null,
    weaponName: wDef ? wDef.name : null,
    weaponRole: unitWeapon ? unitWeapon.role : null,
    weaponCategory: wDef ? wDef.category : null,
    curve,
    isIndirect: !!isIndirect,
    ammo,
    distanceTiles: r3(distTiles),
    distanceM: Math.round(distanceM),
    rEffM: ref ? ref.rEffM : 0,
    minRangeM: ref ? (ref.minRangeM || 0) : 0,
    cover: covInfo.cover,
    isArmor: covInfo.isArmor,
    targetChannel,
    targetHasArmor,
    targetPosture: targetComp ? targetComp.posture : null,
    dismountedPersonnel: targetComp ? targetComp.dismountedPersonnel : null,
    equipmentId: covInfo.equipmentId,
    armorArc: covInfo.armorArc,
    losBlocked: !!losBlocked,
    pBase: r3(pBase),
    modifiers: {
      kMoveTarget: r3(kMoveTarget),
      kPosture: r3(kPosture),
      kShooterSuppressed: r3(kShooterSuppressed),
      kShooterMoved: r3(kShooterMoved),
      kVisibility: r3(kVisibility),
      kCoverExposure: r3(kCoverExposure),
      kSupport: r3(kSupport),
      kCondition: r3(kCond),
      kBreakContact: r3(kBreakContact),
      kEngineering: r3(kEngineering),
    },
    strengthFactor: r3(strengthFactor),
    strengthBasis,
    strengthPlatforms,
    pHit: r3(pHit),
    pHitRaw: pHit,
    pPenetrate: r3(pPenetrate),
    pPenetrateRaw: pPenetrate,
  };
}

/**
 * Выбор оружия отряда (formats.md 10.2):
 * если weaponId указан — ищется среди доступных;
 * иначе по цели с техникой present > 0 берётся доступное antiArmor с наибольшей P_hit, иначе primary (или indirect).
 */
export function selectWeaponForFire(opts) {
  const { shooter, target, weaponId, evaluate } = opts;
  const list = Array.isArray(shooter && shooter.weapons)
    ? shooter.weapons.filter((uw) => uw.role !== "support" && isWeaponAvailable(shooter, uw))
    : [];
  if (!list.length) return { chosen: null, breakdown: null, availableWeapons: [] };

  const evals = list.map((uw) => ({ uw, bd: evaluate(uw) }));
  const availableWeapons = evals.map(({ uw, bd }) => ({
    id: uw.id,
    name: bd.weaponName,
    role: uw.role,
    ammo: bd.ammo,
    pHit: bd.pHit,
    pPenetrate: bd.pPenetrate,
    ok: bd.ok,
    reason: bd.reason,
  }));

  if (weaponId) {
    const found = evals.find((e) => e.uw.id === weaponId);
    if (!found) return { chosen: null, breakdown: null, availableWeapons };
    return { chosen: found.uw, breakdown: found.bd, availableWeapons };
  }
  const res = chooseDefaultWeapon(evals);
  // М-2: если оружие по правилу не достаёт до цели, а другое доступное достаёт — берём достающее с наибольшей P_hit
  if (res.chosen && !(res.breakdown && res.breakdown.pHitRaw > 0)) {
    const reaching = evals.filter((e) => e.bd.pHitRaw > 0);
    if (reaching.length) {
      const best = reaching.slice().sort((a, b) => (b.bd.pHitRaw - a.bd.pHitRaw) || a.uw.id.localeCompare(b.uw.id))[0];
      return { chosen: best.uw, breakdown: best.bd, availableWeapons };
    }
  }
  return res;
}

function chooseDefaultWeapon(evals) {
  const availableWeapons = evals.map(({ uw, bd }) => ({
    id: uw.id, name: bd.weaponName, role: uw.role, ammo: bd.ammo, pHit: bd.pHit, pPenetrate: bd.pPenetrate, ok: bd.ok, reason: bd.reason,
  }));

  // Цель с бронетехникой: предпочесть ПТ-средство (канал «техника»), даже если первое оружие списка
  // (стрелковое) по смешанному отряду бьёт по спешенной пехоте и потому имеет isArmor = false.
  const isArmor = evals.some((e) => e.bd && (e.bd.targetHasArmor || e.bd.isArmor));
  const pickBest = (arr) => arr.slice().sort((a, b) => (b.bd.pHitRaw - a.bd.pHitRaw) || a.uw.id.localeCompare(b.uw.id))[0];

  if (isArmor) {
    const aa = evals.filter((e) => e.uw.role === "antiArmor");
    const aaHit = aa.filter((e) => e.bd.pHitRaw > 0);
    if (aaHit.length) {
      const best = pickBest(aaHit);
      return { chosen: best.uw, breakdown: best.bd, availableWeapons };
    }
    const pri = evals.filter((e) => e.uw.role === "primary" && e.bd.pHitRaw > 0);
    if (pri.length) {
      const best = pickBest(pri);
      return { chosen: best.uw, breakdown: best.bd, availableWeapons };
    }
    if (aa.length) {
      const best = pickBest(aa);
      return { chosen: best.uw, breakdown: best.bd, availableWeapons };
    }
  }

  const pri = evals.filter((e) => e.uw.role === "primary");
  if (pri.length) {
    const best = pickBest(pri);
    return { chosen: best.uw, breakdown: best.bd, availableWeapons };
  }
  const ind = evals.filter((e) => e.uw.role === "indirect");
  if (ind.length) {
    const best = pickBest(ind);
    return { chosen: best.uw, breakdown: best.bd, availableWeapons };
  }
  const best = pickBest(evals);
  return { chosen: best.uw, breakdown: best.bd, availableWeapons };
}
