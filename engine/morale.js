import { hexDistTiles } from "./hex.js";
// Мораль, подавление, состояния и восстановление (этап 3, formats.md 10.5).
// Чистые функции без DOM.

export const MORALE_STATE_RU = {
  steady: "устойчив",
  suppressed: "подавлен",
  withdrawing: "отходит",
  incapable: "небоеспособен",
};

export const DEFAULT_MORALE_RULES = {
  start: { suppression: 0, morale: 100 },
  states: ["steady", "suppressed", "withdrawing", "incapable"],
  suppression: {
    perFire: 15,
    perFireMultiplierByWeapon: { support: 1.2, machinegun: 1.2, agl: 1.5, mortar: 1.5, artillery: 1.5, default: 1 },
    perHitNoEffect: 10,
    perPersonnelLost: 5,
    max: 100,
  },
  moraleChange: {
    perFire: -3,
    perPersonnelLostShare: -40,
    perVehicleLost: -10,
    min: 0,
    max: 100,
  },
  thresholds: { suppressedAt: 40, withdrawMoraleBelow: 40, incapableMoraleBelow: 15 },
  recovery: {
    suppression: -20,
    morale: 5,
    hqRadiusTiles: 3,
    nearHqSuppressionBonus: -10,
    nearHqMoraleBonus: 5,
    onlyIfNotUnderFire: true,
  },
  suppressedFireMultiplier: 0.6,
  suppressedMoveFailChance: 0.3,
  withdraw: { ignoresOrders: true, fires: false, direction: "awayFromNearestKnownEnemy", fallback: "ownHq", speed: "combat" },
  incapable: { fires: false, moves: false },
  withdrawingEndsWhen: { moraleAtLeast: 40, suppressionBelow: 40 },
  suppressedSightPenalty: false,
};

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

export function moraleRulesOf(rules) {
  return (rules && rules.morale) ? rules.morale : DEFAULT_MORALE_RULES;
}

/** Доля оставшегося личного состава (или health/maxHealth, если authorized === null). */
export function personnelShare(unit) {
  const p = unit && unit.composition && unit.composition.personnel;
  if (p && typeof p.authorized === "number" && p.authorized > 0) {
    const cur = typeof p.current === "number" ? p.current : p.authorized;
    return cur / p.authorized;
  }
  const maxH = unit && (unit.maxHealth || unit.health || 1);
  const curH = unit && typeof unit.health === "number" ? unit.health : maxH;
  return maxH > 0 ? curH / maxH : 1;
}

/** Знаменатель для доли потерь (authorized, иначе maxHealth). */
export function personnelDenominator(unit) {
  const p = unit && unit.composition && unit.composition.personnel;
  if (p && typeof p.authorized === "number" && p.authorized > 0) return p.authorized;
  return (unit && (unit.maxHealth || unit.health)) || 10;
}

/** Выбыл ли отряд из боя (personnel.current === 0, либо health === 0 при неизвестной численности). */
export function isUnitDestroyed(unit) {
  const p = unit && unit.composition && unit.composition.personnel;
  if (p && typeof p.authorized === "number") {
    return typeof p.current === "number" && p.current <= 0;
  }
  return typeof unit.health === "number" && unit.health <= 0;
}

/**
 * Вычисление морального состояния по худшему подходящему условию (formats.md 10.5):
 * incapable -> withdrawing -> suppressed -> steady.
 * Состояние withdrawing держится, пока мораль >= 40 и подавление < 40.
 */
export function evaluateMoraleState(unit, moraleRules, combatRules) {
  const mr = moraleRules || DEFAULT_MORALE_RULES;
  const th = mr.thresholds || DEFAULT_MORALE_RULES.thresholds;
  const incShare = (combatRules && combatRules.losses && combatRules.losses.incapablePersonnelShare !== undefined)
    ? combatRules.losses.incapablePersonnelShare : 0.3;

  const share = personnelShare(unit);
  if (unit.morale < th.incapableMoraleBelow || share < incShare - 1e-9) {
    return "incapable";
  }
  const endW = mr.withdrawingEndsWhen || DEFAULT_MORALE_RULES.withdrawingEndsWhen;
  if (unit.morale < th.withdrawMoraleBelow) {
    return "withdrawing";
  }
  if (unit.moraleState === "withdrawing") {
    const recovered = unit.morale >= endW.moraleAtLeast && unit.suppression < endW.suppressionBelow;
    if (!recovered) return "withdrawing";
  }
  if (unit.suppression >= th.suppressedAt) {
    return "suppressed";
  }
  return "steady";
}

/** Множитель подавления от оружия (rules.morale.suppression.perFireMultiplierByWeapon). */
export function suppressionWeaponMultiplier(weaponCategory, weaponRole, hasSupport, moraleRules) {
  const mr = moraleRules || DEFAULT_MORALE_RULES;
  const map = (mr.suppression && mr.suppression.perFireMultiplierByWeapon) || DEFAULT_MORALE_RULES.suppression.perFireMultiplierByWeapon;
  if (weaponCategory === "agl") return map.agl ?? 1.5;
  if (weaponCategory === "mortar") return map.mortar ?? 1.5;
  if (weaponCategory === "artillery") return map.artillery ?? 1.5;
  if (weaponCategory === "hmg" || weaponCategory === "machinegun") return map.machinegun ?? 1.2;
  if (weaponRole === "support" || (weaponRole === "primary" && hasSupport)) return map.support ?? 1.2;
  return map.default ?? 1;
}

/**
 * Восстановление за ход без огня по отряду.
 * Возвращает { recovered, nearHq, dSuppression, dMorale, stateBefore, stateAfter }.
 */
export function applyRecovery(unit, ownLivingHqs, moraleRules, combatRules) {
  const mr = moraleRules || DEFAULT_MORALE_RULES;
  const rec = mr.recovery || DEFAULT_MORALE_RULES.recovery;
  const stateBefore = unit.moraleState || "steady";
  if (rec.onlyIfNotUnderFire !== false && unit.underFireThisTurn) {
    return { recovered: false, nearHq: false, dSuppression: 0, dMorale: 0, stateBefore, stateAfter: stateBefore };
  }
  const nearHq = (ownLivingHqs || []).some((hq) => hq.id !== unit.id && hexDistTiles(hq.x, hq.y, unit.x, unit.y) <= (rec.hqRadiusTiles || 3) + 1e-9);
  const dSup = (rec.suppression || -20) + (nearHq ? (rec.nearHqSuppressionBonus || -10) : 0);
  const dMor = (rec.morale || 5) + (nearHq ? (rec.nearHqMoraleBonus || 5) : 0);
  const maxSup = (mr.suppression && mr.suppression.max) || 100;
  const minMor = (mr.moraleChange && mr.moraleChange.min) || 0;
  const maxMor = (mr.moraleChange && mr.moraleChange.max) || 100;
  const oldSup = unit.suppression;
  const oldMor = unit.morale;
  unit.suppression = clamp(Math.round((unit.suppression + dSup) * 100) / 100, 0, maxSup);
  unit.morale = clamp(Math.round((unit.morale + dMor) * 100) / 100, minMor, maxMor);
  unit.moraleState = evaluateMoraleState(unit, mr, combatRules);
  return {
    recovered: unit.suppression !== oldSup || unit.morale !== oldMor || unit.moraleState !== stateBefore,
    nearHq,
    dSuppression: unit.suppression - oldSup,
    dMorale: unit.morale - oldMor,
    stateBefore,
    stateAfter: unit.moraleState,
  };
}
