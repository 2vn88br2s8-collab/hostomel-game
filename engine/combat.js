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

/**
 * Определить укрытие цели (броня или местность + поправка на положение).
 * Возвращает { cover, isArmor, equipmentId, armorArc, prone }.
 */
export function resolveTargetCover(shooter, target, cell, combatRules, targetState) {
  const armor = targetArmor(target, combatRules);
  if (armor) {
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

  const covInfo = target
    ? resolveTargetCover(shooter, target, targetCell, combatRules, targetState || "steady")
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
  const pHit = reason ? 0 : clamp(pBase * kMoveTarget * kPosture * kShooterSuppressed * kShooterMoved * kVisibility * kCoverExposure * kSupport * kCond * kBreakContact, 0, 1);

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
    },
    pHit: r3(pHit),
    pHitRaw: pHit,
    pPenetrate: r3(cm.pPenetrateOrDestroy),
    pPenetrateRaw: cm.pPenetrateOrDestroy,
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

  const isArmor = evals[0].bd.isArmor;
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
