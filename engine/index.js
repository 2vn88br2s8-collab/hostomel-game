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
  DEFAULT_JFS_RULES, DEFAULT_FIRE_MODES, DEFAULT_SAFETY_DISTANCES, DEFAULT_SMOKE_WIND, DEFAULT_COUNTER_BATTERY,
  getJfsEffects, getFireModeDef, initFireSupport, setSideFireSupportQuota, displaceArtillery,
  checkFscmAt, checkFriendlyFire, checkFriendlySafety, buildSmokeScreenHexes,
  requestFireSupport, resolveFireSupportTurn,
  isHexSmoked, isHexIlluminated, isHexInterdicted, getFireSupportView,
} from "./fire_support.js";

export {
  FORTIFICATION_ORDER, FORTIFICATION_LEVELS, MINEFIELD_TYPES, DEFAULT_ENGINEERING_RULES,
  hexKey, initEngineering, isEngineeringVehicle, isMinelayerUnit,
  getFortification, setFortification, getHexDefenseMultiplier,
  advanceDigging, degradeHexCover, placeMinefield, advanceMineLaying,
  toggleControllableMinefield, detectMinefield, advanceBreaching,
  commandDetonateMinefield, triggerMinefieldOnEntry,
  processEngineeringTurnEnd, autoReconAdjacentMinefields, getEngineeringView,
} from "./engineering.js";

export {
  COMBAT_POTENTIALS, SECTOR_ENGINEERING_MULT, CRITICAL_LOSS_THRESHOLDS,
  calcForceCombatPotential, evaluateForceRatio, evaluateCriticalLossStatus, getSectorReadinessSummary,
} from "./campaign.js";

export {
  DEFAULT_ECONOMY, initEconomyState, describeForPricing, calculateUnitPrice, weaponCombatStats, calculateSoldierPrice, calculateVehiclePrice,
  isCatalogItemUnlocked, listAvailableCatalog, computeTurnIncome, applyCampaignTurnIncome,
  purchaseUnit, payAmmo, payFuel, evacuateAndRepairVehicle, replaceDestroyedVehicle,
  addVictoryPoints, getLedger, verifyLedger, simulateCampaign, simulateMirrorCampaigns,
} from "./economy.js";
export {
  CAMPAIGN_STORAGE_KEY, createCampaignState, ensureCampaignEconomy, applyCampaignEconomyIncome, countSupplyNodes,
} from "./campaign.js";
export {
  VICTORY_MODES, normalizeVictoryMode, isSymmetricVictoryMode, validateSymmetricBudget, computeForceValue,
} from "./victory.js";

export {
  initIstarState, recordObservation, advanceIstarTurn, getDeliveredContacts,
  canRequestFireSupportOnContact, getObserverLocalContacts, getQueuedReportCount, DEFAULT_ISTAR_CONFIG,
} from "./istar.js";
export {
  ISTAR_SCHEMA, MAX_ISTAR_ZONES, MAX_ISTAR_TASKS, ZONE_TYPES, TASK_STATUSES,
  createIstarMatrix, addZone, addTask, removeZone, removeTask, completeTask,
  evaluateIstarTasks, validateIstarMatrix, isPointInZone,
} from "./istar_tasks.js";

export * from "./order_queue.js";
export * from "./supply_casevac.js";

export { planAiTurn } from "./ai.js";
