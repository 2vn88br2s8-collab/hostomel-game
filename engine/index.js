// Точка входа движка.
export { createGame, normalizeOrder, previewFire, isUnitCombatCapable, evaluateRunwayControl, hasAliveCombatVehicle } from "./game.js";
export { normalizeData, mergeComposition, DEFAULT_SPEEDS, DEFAULT_MOVEMENT } from "./data.js";
export { createRng } from "./rng.js";
export {
  buildWeaponsIndex, calcBasePHit, resolveTargetCover, coverByCell, targetArmor,
  isWeaponAvailable, hasSupportWeapon, computeFireBreakdown, selectWeaponForFire,
  getTargetComponents, resolveTargetChannel, weaponArmorPen,
  calcShooterStrengthFactor, shooterStrengthBasis, shooterAlivePlatforms,
  effectiveCombatPersonnel, rollVehicleKillCasualties, vehicleKillOccupants, vehicleKillCasualtyRules,
  DEFAULT_VEHICLE_KILL_CASUALTIES,
} from "./combat.js";
export {
  MORALE_STATE_RU, DEFAULT_MORALE_RULES, moraleRulesOf,
  evaluateMoraleState, personnelShare, isUnitDestroyed,
} from "./morale.js";
export {
  DEFAULT_LOGISTICS_RULES, logisticsRulesOf, weaponAmmoDef,
  initUnitSupply, calcCarryLoad, hasAmmoForWeapon, spendAmmoForFire,
  hasFuelToMove, spendFuelForTurn, spendWaterAndFood, dropCargo,
} from "./logistics.js";
export {
  CONDITION_SCALES, DEFAULT_CONDITION_RULES, conditionRulesOf,
  initUnitCondition, initCarryOver, calcFeelsLikeC, isShelterCell,
  conditionPenalties, updateUnitCondition, buildCarryOver, applyCarryOver,
} from "./condition.js";
export {
  HEX_D, HEX_S, HEX_COLS, HEX_ROWS,
  GEO_NORTH, GEO_WEST, GEO_LAT0, GEO_KY, GEO_KX,
  offsetToAxial, axialToOffset, cubeRound,
  hexCenterM, hexVerticesM, metersToHex, hexCenterLatLng, latLngToHex,
  squareToHex, hexNeighbors, hexGridDist, isHexAdjacent,
  hexDistM, hexDistTiles, hexAzimuth, hexAzimuthToMeters, hexSupercover,
} from "./hex.js";

export {
  DEFAULT_JFS_RULES, getJfsEffects, initFireSupport, setSideFireSupportQuota,
  checkFscmAt, checkFriendlyFire, requestFireSupport, resolveFireSupportTurn,
  isHexSmoked, isHexIlluminated, isHexInterdicted, getFireSupportView,
} from "./fire_support.js";
