// Чистый движок игры «Гостомель»: состояние, приказы, одновременное выполнение, столкновения,
// видимость (этап 2), огонь, потери, мораль (этап 3), победа, журнал событий, сохранение.
// Без DOM и canvas; работает в браузере и в Node.

import { normalizeData } from "./data.js";
import { planAiTurn } from "./ai.js";
import {
  initIstarState, recordObservation, advanceIstarTurn, getDeliveredContacts, canRequestFireSupportOnContact,
} from "./istar.js";
import { evaluateIstarTasks } from "./istar_tasks.js";
import { calculateUnitPrice, DEFAULT_ECONOMY } from "./economy.js";
import { VICTORY_MODES, normalizeVictoryMode, isSymmetricVictoryMode, unitPersonnel, unitVehicles, computeForceValue } from "./victory.js";
import { createMovement } from "./movement.js";
import { createRng } from "./rng.js";
import { buildVisibilityParams, createVisibility, fogFactor, azimuth, angleDiff } from "./visibility.js";
import { hexCenterM, hexDistTiles, hexDistM, hexAzimuthToMeters, hexNeighbors, hexGridDist, squareToHex, hexSupercover } from "./hex.js";
import {
  DEFAULT_JFS_RULES, getJfsEffects, initFireSupport, setSideFireSupportQuota,
  requestFireSupport as requestJfsInternal, resolveFireSupportTurn,
  isHexSmoked, isHexIlluminated, isHexInterdicted, getFireSupportView,
  checkFriendlySafety as checkJfsSafety, displaceArtillery as displaceJfsArtillery,
} from "./fire_support.js";
import {
  initEngineering, getFortification, setFortification as setHexFortification,
  getHexDefenseMultiplier, advanceDigging, degradeHexCover as degradeHexCoverInternal,
  placeMinefield as placeMinefieldInternal, advanceMineLaying, toggleControllableMinefield,
  detectMinefield, advanceBreaching, commandDetonateMinefield, triggerMinefieldOnEntry,
  processEngineeringTurnEnd, autoReconAdjacentMinefields, getEngineeringView,
} from "./engineering.js";
import {
  buildWeaponsIndex, isWeaponAvailable, hasSupportWeapon, coverByCell,
  computeFireBreakdown, selectWeaponForFire, getTargetComponents,
  rollVehicleKillCasualties, vehicleKillOccupants, vehicleKillCasualtyRules,
} from "./combat.js";
import {
  initUnitSupply, calcCarryLoad, hasAmmoForWeapon, spendAmmoForFire,
  hasFuelToMove, spendFuelForTurn, spendWaterAndFood, dropCargo, currentPersonnel,
} from "./logistics.js";
import {
  CONDITION_SCALES, conditionRulesOf, initUnitCondition, initCarryOver,
  conditionPenalties, updateUnitCondition, buildCarryOver, applyCarryOver,
} from "./condition.js";
import {
  MORALE_STATE_RU, moraleRulesOf, personnelDenominator, isUnitDestroyed,
  evaluateMoraleState, suppressionWeaponMultiplier, applyRecovery,
} from "./morale.js";

const SIDES = ["rf", "zsu"];
const EPS = 1e-9;

function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
function otherSide(s) { return s === "rf" ? "zsu" : "rf"; }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

/** Приведение приказа к новому виду. Старая форма этапа 1: type "move" + covert: true, type "covert". */
export function normalizeOrder(o) {
  const r = Object.assign({}, clone(o));
  if (r.type === "covert" || (r.type === "move" && r.covert)) r.type = "covertMove";
  if (r.type === "hold" || r.type === "move" || r.type === "covertMove") delete r.covert;
  if ((r.type === "move" || r.type === "covertMove" || r.type === "hold") && !r.path) r.path = [];
  return r;
}

/**
 * Создать партию.
 * data — объекты JSON: { map, terrain, rules, cells?, units? | (unitTypes + scenario), weather?, weapons? }
 * opts — { seed = 1, mode = "hotseat" | "rf" | "zsu", ground?, contactRadiusCells?, movement?, fogOfWar? }
 */

// ---------- победа: контроль зоны ВПП боеспособными отрядами (шаг 1) ----------
/** Техника, которая считается боевой машиной отряда (есть в строю, present > 0). */
export const COMBAT_VEHICLE_IDS = ["bmd", "bmp", "btr", "brm"];
/** Состояния морали, в которых отряд может удерживать полосу. В движке: steady / suppressed / withdrawing / incapable. */
const RUNWAY_CAPABLE_STATES = ["steady", "shaken"];

export const DEFAULT_RUNWAY_CONTROL_RULES = {
  minUnits: 2,
  holdTurnsRequired: 3,
  maxSuppression: 80,
  minPersonnel: 3,
};

function runwayRuleOf(victory) {
  const r = (victory && victory.runwayControl) || {};
  const num = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  return {
    minUnits: num(r.minUnits, num(r.minAttackerUnitsOnRunway, DEFAULT_RUNWAY_CONTROL_RULES.minUnits)),
    holdTurnsRequired: num(r.holdTurnsRequired, DEFAULT_RUNWAY_CONTROL_RULES.holdTurnsRequired),
    maxSuppression: num(r.maxSuppression, DEFAULT_RUNWAY_CONTROL_RULES.maxSuppression),
    minPersonnel: num(r.minPersonnel, DEFAULT_RUNWAY_CONTROL_RULES.minPersonnel),
  };
}

function livePersonnelOf(u) {
  if (typeof u.personnel === "number") return u.personnel;
  if (typeof u.men === "number") return u.men;
  const p = u.composition && u.composition.personnel;
  if (p && typeof p.current === "number") return p.current;
  if (p && typeof p.authorized === "number") return p.authorized;
  if (typeof u.health === "number") return u.health;
  return 0;
}

/** Есть ли у отряда хотя бы одна живая боевая машина (bmd/bmp/btr/brm, present > 0). */
export function hasAliveCombatVehicle(u) {
  const eq = u && u.composition && Array.isArray(u.composition.equipment) ? u.composition.equipment : [];
  return eq.some((e) => e && COMBAT_VEHICLE_IDS.includes(e.id) && typeof e.present === "number" && e.present > 0);
}

/**
 * Боеспособный отряд для контроля ВПП: жив, состояние steady (или shaken), подавление < maxSuppression (80),
 * не менее minPersonnel (3) живых бойцов или хотя бы одна живая боевая машина.
 */
export function isUnitCombatCapable(u, cfg = {}) {
  if (!u) return false;
  if (u.alive === false || u.status === "destroyed") return false;
  const state = u.moraleState || "steady";
  if (!RUNWAY_CAPABLE_STATES.includes(state)) return false;
  const maxSup = cfg && typeof cfg.maxSuppression === "number" ? cfg.maxSuppression : DEFAULT_RUNWAY_CONTROL_RULES.maxSuppression;
  const sup = (typeof u.suppression === "number" && Number.isFinite(u.suppression)) ? u.suppression : 0;
  if (!(sup < maxSup)) return false;
  const minP = cfg && typeof cfg.minPersonnel === "number" ? cfg.minPersonnel : DEFAULT_RUNWAY_CONTROL_RULES.minPersonnel;
  return livePersonnelOf(u) >= minP || hasAliveCombatVehicle(u);
}

/**
 * Владелец контроля зоны ВПП по числу боеспособных отрядов.
 * РФ: rf >= min и (zsu < min или rf >= 2*zsu). ЗСУ: zsu >= min и (rf < min или zsu > rf). Иначе contested.
 * Можно передать числа (rfCapable, zsuCapable, cfg) или объект { rfCapable, zsuCapable }.
 */
export function evaluateRunwayControl(rfCapable, zsuCapable, cfg = {}) {
  if (rfCapable && typeof rfCapable === "object") {
    cfg = zsuCapable || {};
    zsuCapable = rfCapable.zsuCapable || 0;
    rfCapable = rfCapable.rfCapable || 0;
  }
  rfCapable = rfCapable || 0;
  zsuCapable = zsuCapable || 0;
  const minUnits = cfg && typeof cfg.minUnits === "number" ? cfg.minUnits
    : (cfg && typeof cfg.minAttackerUnitsOnRunway === "number" ? cfg.minAttackerUnitsOnRunway : DEFAULT_RUNWAY_CONTROL_RULES.minUnits);
  if (rfCapable >= minUnits && (zsuCapable < minUnits || rfCapable >= zsuCapable * 2)) return "rf";
  if (zsuCapable >= minUnits && (rfCapable < minUnits || zsuCapable > rfCapable)) return "zsu";
  return "contested";
}

function freshRunwayControl(rule) {
  return {
    holder: "contested", streak: 0, rfHoldTurns: 0, zsuHoldTurns: 0,
    rfCapable: 0, zsuCapable: 0, holdTurnsRequired: rule.holdTurnsRequired, lastEvaluatedTurn: null,
    holdActivated: false, activatedTurn: null, activatedReason: null, defenderStartedOnObjective: false,
  };
}

export function createGame(data, opts = {}) {
  const nd = normalizeData(data);
  if (opts.ground) nd.ground = opts.ground;
  if (opts.movement) Object.assign(nd.movement, opts.movement);
  if (opts.contactRadiusCells !== undefined) nd.movement.contactRadiusCells = opts.contactRadiusCells;
  const breakContactRules = (nd.rules && nd.rules.breakContact) || { speedMultOfCombat: 0.75, incomingHitMult: 0.7, maxCoverByRangeM: 300, allowedStates: ["steady", "suppressed"] };
  const splittingRules = (nd.rules && nd.rules.splitting) || { minPersonnel: 1, roles: ["maneuver", "fire", "cover", "recon", "single"], weaponIcons: ["rifle", "mg", "rpg", "sniper", "atgm", "manpads", "gl", "medic", "cmd"], allowSameHexSameRoot: true };
  const unitTypesMap = (data && data.unitTypes && data.unitTypes.types) || {};
  function unitSpeedMult(u) {
    if (!u || typeof u !== "object") return 1;
    if (!hasFuelToMove(u, nd.rules)) return 0;
    const load = calcCarryLoad(u, WI, nd.rules);
    if (load.overloaded) return 0;
    const cPen = conditionPenalties(u.condition, nd.rules);
    const minM = (nd.rules && nd.rules.condition && nd.rules.condition.penalties && nd.rules.condition.penalties.minTotalMult) || 0.4;
    const interdictMult = (S && isHexInterdicted(S, u.x, u.y)) ? 0.55 : 1;
    return Math.max(minM, Math.round(load.speedMult * cPen.speedMult * interdictMult * 1000) / 1000);
  }
  const M = createMovement(nd, { speedMultiplierFor: unitSpeedMult });
  const VP = buildVisibilityParams(nd.rules, opts.visibility);
  const V = createVisibility(nd, VP);
  const WI = buildWeaponsIndex(nd.weapons);
  const combatRules = (nd.rules && nd.rules.combat) || null;
  const moraleRules = moraleRulesOf(nd.rules);
  const fogEnabled = opts.fogOfWar !== false;
  const W = nd.map.width, H = nd.map.height;

  const aiEnabled = opts.ai !== false;
  const seed = opts.seed === undefined ? 1 : opts.seed >>> 0;
  let rng = createRng(seed);

  const initialUnits = nd.units.map((u) => clone(u));

  const S = {
    mode: null,
    humanSides: [],
    units: [],
    turn: 1,
    phase: "menu",
    planningSide: null,
    handoverNext: null,
    orders: { rf: {}, zsu: {} },
    standingOrders: { rf: {}, zsu: {} },      // действующие firePrep по unitId
    turnStandingChanges: { rf: [], zsu: [] }, // изменения firePrep за текущий ход (для сохранения/повтора)
    result: null,
    log: [],
    turns: [],
    seq: 0,
    contacts: { rf: {}, zsu: {} },
    istar: null,                 // Этап 1 ISTAR: донесения, уровни контактов, очередь (см. engine/istar.js)
    istarMatrices: { rf: null, zsu: null },
    istarNotifications: { rf: [], zsu: [] },
    runwayControl: null,
    fortifications: {},
    minefields: {},
    buildingDamage: {},
  };

  const maxTurns = nd.turns || nd.rules.turns || 8;

  // ---------- режимы победы ----------
  const scen = (data && data.scenario) || {};
  const victoryMode = normalizeVictoryMode(opts.victoryMode || scen.victoryMode || (scen.victory && scen.victory.mode) || "historical");
  const symmetricMode = isSymmetricVictoryMode(victoryMode);
  const economyCfg = opts.economy || (data && data.economy) || DEFAULT_ECONOMY;
  const cbRequested = opts.counterBatteryMode || scen.counterBatteryMode || null;
  // Контрбатарейный огонь: в симметричных режимах по умолчанию выключен, иначе только для обеих сторон.
  const counterBatteryMode = cbRequested === "both" ? "both" : (cbRequested === "off" ? "off" : (symmetricMode ? "off" : "both"));
  const victoryCfg = Object.assign({}, (economyCfg && economyCfg.battle && economyCfg.battle[victoryMode]) || {}, opts.victoryRules || scen.victoryRules || {});
  const vehicleIdSet = new Set(((economyCfg.pricing || DEFAULT_ECONOMY.pricing).vehicleIds) || []);
  const priceCache = new Map();
  function priceOfUnit(u) {
    const key = u.rootUnitId || u.id;
    if (!priceCache.has(key)) {
      const base = initialUnits.find((x) => x.id === key) || u;
      priceCache.set(key, calculateUnitPrice(base, nd.weapons, economyCfg));
    }
    return priceCache.get(key);
  }
  let initialForce = null;
  function snapshotInitialForce() {
    initialForce = { zsu: { personnel: 0, vehicles: 0, value: 0 }, rf: { personnel: 0, vehicles: 0, value: 0 } };
    for (const u of initialUnits) {
      const f = initialForce[u.side];
      if (!f) continue;
      f.personnel += unitPersonnel(u);
      f.vehicles += unitVehicles(u, vehicleIdSet);
    }
    for (const side of SIDES) initialForce[side].value = computeForceValue(initialUnits, side, economyCfg, nd.weapons);
  }
  function currentForce(side) {
    const out = { personnel: 0, vehicles: 0 };
    for (const u of S.units) if (u.side === side) { out.personnel += unitPersonnel(u); out.vehicles += unitVehicles(u, vehicleIdSet); }
    return out;
  }
  function sideLosses(side) {
    const init = (initialForce && initialForce[side]) || { personnel: 0, vehicles: 0, value: 0 };
    const cur = currentForce(side);
    let soldiersLost = 0, vehiclesLost = 0, soldierPoints = 0, vehiclePoints = 0;
    // Потери считаем по отрядам, чтобы цена бойца/машины бралась из формулы для своего типа отряда.
    const byRoot = {};
    for (const u of S.units) {
      if (u.side !== side) continue;
      const key = u.rootUnitId || u.id;
      byRoot[key] = byRoot[key] || { personnel: 0, vehicles: 0 };
      byRoot[key].personnel += unitPersonnel(u);
      byRoot[key].vehicles += unitVehicles(u, vehicleIdSet);
    }
    for (const base of initialUnits) {
      if (base.side !== side) continue;
      const now = byRoot[base.id] || { personnel: 0, vehicles: 0 };
      const ps = Math.max(0, unitPersonnel(base) - now.personnel);
      const vs = Math.max(0, unitVehicles(base, vehicleIdSet) - now.vehicles);
      const pr = priceOfUnit(base);
      soldiersLost += ps; vehiclesLost += vs;
      soldierPoints += ps * pr.soldierPrice;
      vehiclePoints += vs * pr.vehiclePrice;
    }
    return {
      soldiersLost, vehiclesLost,
      soldierPoints: Math.round(soldierPoints * 10) / 10,
      vehiclePoints: Math.round(vehiclePoints * 10) / 10,
      points: Math.round((soldierPoints + vehiclePoints) * 10) / 10,
      personnelStart: init.personnel, vehiclesStart: init.vehicles,
      personnelNow: cur.personnel, vehiclesNow: cur.vehicles,
    };
  }

  function captureZonesDef() {
    const src = opts.captureZones || scen.captureZones || (scen.victory && scen.victory.captureZones) || null;
    if (Array.isArray(src) && src.length) return src.map((z, i) => ({ id: z.id || "zone" + (i + 1), name: z.name || ("Зона " + (i + 1)), hexes: (z.hexes || []).map((h) => [h[0], h[1]]), pointsPerTurn: typeof z.pointsPerTurn === "number" ? z.pointsPerTurn : 5 }));
    // Зоны по умолчанию: три одинаковые зоны вдоль центральной вертикали карты (симметрично для запада и востока).
    const cx = Math.floor(W / 2), cy = Math.floor(H / 2);
    const ppt = (economyCfg.battle && economyCfg.battle.capture && economyCfg.battle.capture.defaultPointsPerTurn) || 5;
    const mk = (id, name, ox, oy) => {
      const hexes = [];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const x = cx + ox + dx, y = cy + oy + dy;
        if (x >= 0 && y >= 0 && x < W && y < H) hexes.push([x, y]);
      }
      return { id, name, hexes, pointsPerTurn: ppt };
    };
    const off = Math.max(4, Math.floor(H / 6));
    return [mk("zone_north", "Северная зона", 0, -off), mk("zone_center", "Центральная зона", 0, 0), mk("zone_south", "Южная зона", 0, off)];
  }
  const captureZones = victoryMode === "capture" ? captureZonesDef() : [];
  S.victory = {
    mode: victoryMode,
    score: { zsu: 0, rf: 0 },
    zoneControl: {},
    zoneHoldTurns: { zsu: {}, rf: {} },
    lastScoredTurn: 0,
    history: [],
  };
  for (const z of captureZones) { S.victory.zoneControl[z.id] = null; S.victory.zoneHoldTurns.zsu[z.id] = 0; S.victory.zoneHoldTurns.rf[z.id] = 0; }

  function zonePresence(z) {
    const set = new Set(z.hexes.map(([x, y]) => M.key(x, y)));
    const present = { zsu: 0, rf: 0 };
    for (const u of S.units) {
      if (!u.alive || !set.has(M.key(u.x, u.y))) continue;
      if (!isUnitCombatCapable(u, {})) continue;
      if (present[u.side] !== undefined) present[u.side]++;
    }
    return present;
  }

  /** Обновить счёт симметричных режимов по итогам разрешённого хода (один раз за ход). */
  function updateSymmetricScore(turn) {
    if (!symmetricMode) return;
    const VS = S.victory;
    if (VS.lastScoredTurn === turn) return;
    if (!initialForce) snapshotInitialForce();
    if (victoryMode === "annihilation") {
      // Очки стороны = стоимость потерь противника (бойцы и техника по цене из data/economy.json).
      VS.score.zsu = sideLosses("rf").points;
      VS.score.rf = sideLosses("zsu").points;
    } else if (victoryMode === "capture") {
      for (const z of captureZones) {
        const pr = zonePresence(z);
        let ctrl = VS.zoneControl[z.id];
        if (pr.zsu > 0 && pr.rf === 0) ctrl = "zsu";
        else if (pr.rf > 0 && pr.zsu === 0) ctrl = "rf";
        else if (pr.zsu > 0 && pr.rf > 0) ctrl = "contested";
        // Пустая зона сохраняет прежнего владельца.
        VS.zoneControl[z.id] = ctrl;
        if (ctrl === "zsu" || ctrl === "rf") {
          VS.score[ctrl] = Math.round((VS.score[ctrl] + z.pointsPerTurn) * 10) / 10;
          VS.zoneHoldTurns[ctrl][z.id] = (VS.zoneHoldTurns[ctrl][z.id] || 0) + 1;
        }
      }
    }
    VS.lastScoredTurn = turn;
    VS.history.push({ turn, zsu: VS.score.zsu, rf: VS.score.rf });
  }

  function symmetricPointLimit() {
    if (typeof victoryCfg.pointLimit === "number") return victoryCfg.pointLimit;
    if (victoryMode === "annihilation") {
      const frac = typeof victoryCfg.pointLimitFraction === "number" ? victoryCfg.pointLimitFraction : 0.6;
      if (!initialForce) snapshotInitialForce();
      const enemyMin = Math.min(initialForce.zsu.value, initialForce.rf.value);
      return Math.round(enemyMin * frac);
    }
    return 30;
  }

  function buildBreakdown(winner, code) {
    if (!initialForce) snapshotInitialForce();
    const losses = { zsu: sideLosses("zsu"), rf: sideLosses("rf") };
    const zones = captureZones.map((z) => ({
      id: z.id, name: z.name, pointsPerTurn: z.pointsPerTurn, controller: S.victory.zoneControl[z.id] || null,
      heldTurns: { zsu: S.victory.zoneHoldTurns.zsu[z.id] || 0, rf: S.victory.zoneHoldTurns.rf[z.id] || 0 },
    }));
    return {
      mode: victoryMode,
      modeNameRu: VICTORY_MODES[victoryMode].nameRu,
      asymmetric: !symmetricMode,
      winner,
      code,
      score: { zsu: S.victory.score.zsu, rf: S.victory.score.rf },
      pointLimit: symmetricMode ? symmetricPointLimit() : null,
      losses,
      forceValue: { zsu: initialForce.zsu.value, rf: initialForce.rf.value },
      zones: victoryMode === "capture" ? zones : [],
      counterBatteryMode,
      scriptedEvents: !symmetricMode,
      history: S.victory.history.slice(),
    };
  }

  function checkSymmetricVictory() {
    const VS = S.victory;
    const limit = symmetricPointLimit();
    const z = VS.score.zsu, r = VS.score.rf;
    const sideName = (s) => (s === "zsu" ? "ЗСУ" : "РФ");
    const modeName = VICTORY_MODES[victoryMode].nameRu;
    const mk = (winner, code, reason) => ({ winner, code, reason, victoryMode, seed, details: Object.assign(buildBreakdown(winner, code), { seed }) });
    if (z >= limit || r >= limit) {
      if (z > r) return mk("zsu", victoryMode + "Limit", modeName + ": ЗСУ набрали " + z + " ОП (лимит " + limit + "), РФ — " + r + ".");
      if (r > z) return mk("rf", victoryMode + "Limit", modeName + ": РФ набрали " + r + " ОП (лимит " + limit + "), ЗСУ — " + z + ".");
      return mk("draw", victoryMode + "LimitDraw", modeName + ": обе стороны достигли лимита " + limit + " с равным счётом. Ничья.");
    }
    const zsuAlive = sideUnits("zsu").length, rfAlive = sideUnits("rf").length;
    const endByWipe = (zsuAlive === 0 || rfAlive === 0);
    if (!endByWipe && S.turn < maxTurns) return null;
    const tail = endByWipe ? "Одна из сторон полностью выбыла из боя. " : "Лимит ходов (" + maxTurns + "). ";
    if (z > r) return mk("zsu", victoryMode + "ByScore", modeName + ": " + tail + "По счёту побеждает ЗСУ (" + z + " : " + r + ").");
    if (r > z) return mk("rf", victoryMode + "ByScore", modeName + ": " + tail + "По счёту побеждает РФ (" + r + " : " + z + ").");
    return mk("draw", victoryMode + "Draw", modeName + ": " + tail + "Равный счёт " + z + " : " + r + ". Ничья.");
  }

  function scenarioTitle() {
    const sc = data && data.scenario;
    return (sc && (sc.title || sc.name || sc.shortTitle)) || "Сценарий";
  }
  function scenarioShortTitle() {
    const sc = data && data.scenario;
    return (sc && (sc.shortTitle || sc.title || sc.name)) || "Сценарий";
  }
  function objectiveLabel() {
    const sc = data && data.scenario;
    return (sc && (sc.objectiveLabel || (sc.victory && sc.victory.objectiveLabel))) || "контроль цели";
  }
  function objectiveZoneName() {
    const sc = data && data.scenario;
    return (sc && (sc.objectiveZoneName || (sc.victory && sc.victory.objectiveZoneName))) || "зона цели";
  }

  function getVictoryScore() {
    if (!initialForce) snapshotInitialForce();
    const zones = captureZones.map((z) => ({ id: z.id, name: z.name, pointsPerTurn: z.pointsPerTurn, hexes: z.hexes.map((h) => h.slice()), controller: S.victory.zoneControl[z.id] || null }));
    return {
      mode: victoryMode,
      modeNameRu: VICTORY_MODES[victoryMode].nameRu,
      asymmetric: !symmetricMode,
      badge: symmetricMode ? null : "несимметричный",
      scenarioTitle: scenarioTitle(),
      scenarioShortTitle: scenarioShortTitle(),
      objectiveLabel: objectiveLabel(),
      objectiveZoneName: objectiveZoneName(),
      seed,
      score: { zsu: S.victory.score.zsu, rf: S.victory.score.rf },
      pointLimit: symmetricMode ? symmetricPointLimit() : null,
      zones,
      counterBatteryMode,
      scriptedEvents: !symmetricMode,
      turn: S.turn,
      maxTurns,
    };
  }

  // ---------- вспомогательное ----------
  const unitById = (id) => S.units.find((u) => u.id === id) || null;
  const aliveUnits = () => S.units.filter((u) => u.alive);
  const aliveSorted = () => aliveUnits().sort((a, b) => a.id.localeCompare(b.id));
  const sideUnits = (side) => S.units.filter((u) => u.side === side && u.alive);

  function enemyPositions(side) {
    if (!fogEnabled) return aliveUnits().filter((u) => u.side !== side).map((u) => [u.x, u.y]);
    const out = [];
    for (const c of Object.values(S.contacts[side] || {})) {
      if (c.status === "detected") { const u = unitById(c.targetId); if (u && u.alive) out.push([u.x, u.y]); }
      else if (c.status === "lost") out.push([c.x, c.y]);
    }
    return out;
  }

  function logEvent(turn, step, type, unit, data, visibleTo) {
    const e = {
      seq: ++S.seq, turn, step, type,
      unitId: unit ? unit.id : null,
      side: unit ? unit.side : null,
      data: data || {},
      visibleTo: visibleTo || SIDES.slice(),
    };
    S.log.push(e);
    return e;
  }

  function runwayCells() {
    if (data && data.scenario && Array.isArray(data.scenario.objectiveCells) && data.scenario.objectiveCells.length) {
      return data.scenario.objectiveCells;
    }
    if (nd.map.runwayCells && nd.map.runwayCells.length) return nd.map.runwayCells;
    const out = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const code = nd.cells ? nd.cells.cells[y][x].legacy : (nd.map.legacyRows || nd.map.rows)[y][x];
      if (code === "P") out.push([x, y]);
    }
    return out;
  }

  // ---------- запуск ----------
  function startMatch(mode = "hotseat") {
    rng = createRng(seed);
    S.istar = initIstarState((data && data.istar) || null, seed);
    S.istarMatrices = { rf: null, zsu: null };
    S.istarNotifications = { rf: [], zsu: [] };
    S.victory = {
      mode: victoryMode, score: { zsu: 0, rf: 0 }, zoneControl: {}, zoneHoldTurns: { zsu: {}, rf: {} }, lastScoredTurn: 0, history: [],
    };
    for (const z of captureZones) { S.victory.zoneControl[z.id] = null; S.victory.zoneHoldTurns.zsu[z.id] = 0; S.victory.zoneHoldTurns.rf[z.id] = 0; }
    S.mode = mode;
    S.humanSides = mode === "hotseat" ? ["rf", "zsu"] : [mode];
    const startSup = (moraleRules.start && moraleRules.start.suppression) || 0;
    const startMor = (moraleRules.start && moraleRules.start.morale !== undefined) ? moraleRules.start.morale : 100;
    S.units = initialUnits.map((u) => {
      const cu = clone(u);
      cu.alive = true;
      cu.suppression = startSup;
      cu.morale = startMor;
      cu.moraleState = "steady";
      cu.underFireThisTurn = false;
      cu.firedThisTurn = false;
      cu.breakingContactThisTurn = false;
      cu.rootUnitId = cu.id;
      cu.parentUnitId = null;
      cu.splitRole = null;
      cu.lightWounded = 0;
      cu.casualtyBreakdown = { kia: 0, woundedHeavy: 0, woundedLight: 0 };
      const utDef = unitTypesMap[cu.type] || null;
      cu.weaponIcon = (utDef && utDef.logistics && utDef.logistics.defaultWeaponIcon) || inferWeaponIcon(cu);
      cu.supply = initUnitSupply(cu, utDef, WI, nd.rules);
      cu.condition = initUnitCondition();
      cu.xp = 0;
      cu.carryOver = initCarryOver(cu);
      if (opts.carryOver && opts.carryOver[cu.id]) applyCarryOver(cu, opts.carryOver[cu.id]);
      return cu;
    });
    S.turn = 1;
    S.orders = { rf: {}, zsu: {} };
    S.standingOrders = { rf: {}, zsu: {} };
    S.turnStandingChanges = { rf: [], zsu: [] };
    S.result = null;
    S.log = [];
    S.turns = [];
    S.seq = 0;
    migratedBase = null;
    S.phase = "plan";
    S.planningSide = S.humanSides[0];
    S.handoverNext = null;
    S.contacts = { rf: {}, zsu: {} };
    S.runwayControl = freshRunwayControl(runwayControlRule());
    {
      const rwSet0 = new Set(runwayCells().map(([x, y]) => M.key(x, y)));
      const rule0 = runwayControlRule();
      const zsu0 = S.units.filter((u) => u.side === "zsu" && u.alive && isOnOrAdjacentToRunway(u, rwSet0) && isUnitCombatCapable(u, rule0)).length;
      const rf0 = S.units.filter((u) => u.side === "rf" && u.alive && isOnRunway(u, rwSet0) && isUnitCombatCapable(u, rule0)).length;
      S.runwayControl.defenderStartedOnObjective = (zsu0 >= rule0.minUnits && rf0 === 0);
    }
    S.fortifications = {};
    S.minefields = {};
    S.buildingDamage = {};
    initEngineering(S);
    if (data && data.scenario && Array.isArray(data.scenario.fortifications)) {
      for (const f of data.scenario.fortifications) {
        if (!f || typeof f.x !== "number" || typeof f.y !== "number") continue;
        setHexFortification(S, f.x, f.y, f.level || "hasty", f.side || null);
      }
      for (const u of S.units) {
        const fort = getFortification(S, u.x, u.y);
        if (fort && fort.level && fort.level !== "unprepared" && (!fort.side || fort.side === u.side)) {
          u.dugIn = true;
        }
      }
    }
    if (data && data.scenario && Array.isArray(data.scenario.minefields)) {
      const mfTypeAlias = { anti_tank: "at", anti_personnel: "ap", mixed: "mixed", controllable: "controllable" };
      for (const m of data.scenario.minefields) {
        const q = typeof m?.q === "number" ? m.q : m?.x;
        const r = typeof m?.r === "number" ? m.r : m?.y;
        if (typeof q !== "number" || typeof r !== "number") continue;
        const mfType = m.controllable ? "controllable" : (mfTypeAlias[m.type] || m.type || "mixed");
        placeMinefieldInternal(S, { ...m, q, r, type: mfType });
        if (Array.isArray(m.detectedBy)) {
          for (const detSide of m.detectedBy) detectMinefield(S, q, r, detSide);
        }
      }
    }
    const scenQuota = data && data.scenario && data.scenario.jfsQuota !== undefined ? data.scenario.jfsQuota : undefined;
    initFireSupport(S, {
      rules: (data && data.jfsRules) || DEFAULT_JFS_RULES,
      quota: opts.jfsQuota !== undefined ? opts.jfsQuota : scenQuota,
      fscmZones: opts.fscmZones,
    });
    for (const u of S.units) {
      u.facing = initialFacing(u);
      u.movedThisTurn = null;
      u.observe = null;
    }
    updateContacts(1, [], { initial: true });
    feedIstar(1, { initial: true });
    return getState();
  }

  function runwayCenterM() {
    const rw = runwayCells();
    let sx = 0, sy = 0;
    for (const [x, y] of rw) {
      const [mx, my] = hexCenterM(x, y);
      sx += mx; sy += my;
    }
    return rw.length ? [sx / rw.length, sy / rw.length] : hexCenterM(Math.floor(W / 2), Math.floor(H / 2));
  }

  function initialFacing(u) {
    if (typeof u.facing === "number") return ((u.facing % 360) + 360) % 360;
    const [umx, umy] = hexCenterM(u.x, u.y);
    const [cx, cy] = runwayCenterM();
    if (Math.hypot(cx - umx, cy - umy) > 150) return hexAzimuthToMeters(u.x, u.y, cx, cy);
    const foes = initialUnits.filter((o) => o.side !== u.side);
    if (!foes.length) return 0;
    let fx = 0, fy = 0;
    for (const o of foes) { const [omx, omy] = hexCenterM(o.x, o.y); fx += omx; fy += omy; }
    fx /= foes.length; fy /= foes.length;
    if (Math.hypot(fx - umx, fy - umy) < 50) return 0;
    return hexAzimuthToMeters(u.x, u.y, fx, fy);
  }

  // ---------- приказы ----------
  function inferWeaponIcon(u) {
    if (u.type === "hq") return "cmd";
    if (u.type === "manpads") return "manpads";
    if (u.type === "atgm") return "atgm";
    const ws = (u.weapons || []).map((w) => w.id);
    if (ws.some((id) => id === "pkm" || id === "nsv")) return "mg";
    if (ws.some((id) => id.startsWith("rpg") || id === "rpo_a")) return "rpg";
    if (ws.some((id) => id === "svd")) return "sniper";
    if (ws.some((id) => id === "fagot" || id === "konkurs" || id === "kornet" || id === "stugna" || id === "korsar" || id === "nlaw" || id === "javelin")) return "atgm";
    if (ws.some((id) => id === "igla" || id === "strela2m" || id === "stinger")) return "manpads";
    if (ws.some((id) => id === "ags17")) return "gl";
    return "rifle";
  }
  function sameRoot(a, b) {
    return !!a && !!b && (a.rootUnitId || a.id) === (b.rootUnitId || b.id);
  }
  function orderKindOf(o) {
    if (o.type === "covertMove") return "covertMove";
    if (o.type === "breakContact") return "breakContact";
    return "move";
  }

  function validateOnContact(rawOc) {
    if (!rawOc) return { ok: true, onContact: null };
    const actions = (combatRules && combatRules.onContact && combatRules.onContact.actions) || ["continue", "halt", "withdraw"];
    if (!actions.includes(rawOc.action)) return { ok: false, reason: "неизвестное действие onContact: " + rawOc.action };
    if (rawOc.action === "withdraw") {
      const to = rawOc.to;
      const tx = Array.isArray(to) ? to[0] : (to && to.x);
      const ty = Array.isArray(to) ? to[1] : (to && to.y);
      if (typeof tx !== "number" || typeof ty !== "number" || !M.inBounds(tx, ty)) {
        return { ok: false, reason: "onContact withdraw требует допустимую точку to [x, y]" };
      }
      return { ok: true, onContact: { action: "withdraw", to: [tx, ty] } };
    }
    return { ok: true, onContact: { action: rawOc.action } };
  }

  function validateOrder(side, raw) {
    const o = normalizeOrder(raw);
    const u = unitById(o.unitId);
    if (!u || !u.alive) return { ok: false, reason: "нет такого отряда" };
    if (u.side !== side) return { ok: false, reason: "отряд другой стороны" };
    if (o.side && o.side !== side) return { ok: false, reason: "сторона приказа не совпадает" };

    if (o.type === "observe") {
      let az = o.azimuth;
      if (az === undefined && o.target && typeof o.target.x === "number") az = azimuth(u.x, u.y, o.target.x, o.target.y);
      if (typeof az !== "number" || !isFinite(az)) return { ok: false, reason: "observe: нужен azimuth или target" };
      const width = o.width === undefined ? VP.observeWidthDeg : o.width;
      if (typeof width !== "number" || !(width >= 1 && width <= 360)) return { ok: false, reason: "observe: width от 1 до 360" };
      az = ((az % 360) + 360) % 360;
      return { ok: true, order: { unitId: u.id, side, type: "observe", azimuth: az, width, issuedTurn: S.turn } };
    }

    if (o.type === "fire") {
      const tgt = o.target;
      if (!tgt || typeof tgt !== "object") return { ok: false, reason: "fire: требуется target" };
      if (o.weapon !== undefined && o.weapon !== null) {
        const uw = (u.weapons || []).find((w) => w.id === o.weapon && w.role !== "support" && isWeaponAvailable(u, w));
        if (!uw) return { ok: false, reason: "fire: оружие недоступно: " + o.weapon };
      }
      if (tgt.unitId) {
        const tu = unitById(tgt.unitId);
        if (!tu || !tu.alive || tu.side === side) return { ok: false, reason: "fire: недопустимая цель" };
        if (fogEnabled && !contactVisible(side, tu.id)) return { ok: false, reason: "fire: цель не обнаружена" };
        const ord = { unitId: u.id, side, type: "fire", target: { unitId: tu.id }, issuedTurn: S.turn };
        if (o.weapon) ord.weapon = o.weapon;
        return { ok: true, order: ord };
      }
      if (typeof tgt.x === "number" && typeof tgt.y === "number" && M.inBounds(tgt.x, tgt.y)) {
        const hasIndirect = (u.weapons || []).some((w) => w.role === "indirect" && isWeaponAvailable(u, w));
        if (!hasIndirect) return { ok: false, reason: "fire: огонь по клетке доступен только для навесного оружия" };
        const ord = { unitId: u.id, side, type: "fire", target: { x: tgt.x, y: tgt.y }, issuedTurn: S.turn };
        if (o.weapon) ord.weapon = o.weapon;
        return { ok: true, order: ord };
      }
      return { ok: false, reason: "fire: нужен target {unitId} или {x, y}" };
    }

    if (o.type === "firePrep") {
      if (o.cancel === true) {
        return { ok: true, order: { unitId: u.id, side, type: "firePrep", cancel: true, issuedTurn: S.turn } };
      }
      const sec = o.sector;
      if (!sec || typeof sec !== "object") return { ok: false, reason: "firePrep: требуется sector" };
      let az = sec.azimuth;
      if (az === undefined && sec.target && typeof sec.target.x === "number") az = azimuth(u.x, u.y, sec.target.x, sec.target.y);
      if (typeof az !== "number" || !isFinite(az)) return { ok: false, reason: "firePrep: нужен sector.azimuth или sector.target" };
      az = ((az % 360) + 360) % 360;
      const defW = (combatRules && combatRules.prepFire && combatRules.prepFire.defaultSectorWidth) || 60;
      const width = sec.width === undefined ? defW : sec.width;
      if (typeof width !== "number" || !(width >= 1 && width <= 360)) return { ok: false, reason: "firePrep: width от 1 до 360" };
      const rangeTiles = o.rangeTiles;
      if (typeof rangeTiles !== "number" || !isFinite(rangeTiles) || rangeTiles < 1) return { ok: false, reason: "firePrep: rangeTiles должен быть ≥ 1" };
      if (o.weapon !== undefined && o.weapon !== null) {
        const uw = (u.weapons || []).find((w) => w.id === o.weapon && w.role !== "support" && isWeaponAvailable(u, w));
        if (!uw) return { ok: false, reason: "firePrep: оружие недоступно: " + o.weapon };
      }
      const ord = {
        unitId: u.id, side, type: "firePrep",
        sector: { azimuth: az, width },
        rangeTiles: Math.floor(rangeTiles),
        issuedTurn: S.turn,
      };
      if (o.weapon) ord.weapon = o.weapon;
      return { ok: true, order: ord };
    }

    if (o.type === "rest" || o.type === "sleep") {
      return { ok: true, order: { unitId: u.id, side, type: o.type, path: [], issuedTurn: S.turn } };
    }
    if (o.type === "dropCargo") {
      return { ok: true, order: Object.assign({}, o, { unitId: u.id, side, type: "dropCargo", path: [], issuedTurn: S.turn }) };
    }
    if (o.type === "dig") {
      return { ok: true, order: { unitId: u.id, side, type: "dig", path: [], issuedTurn: S.turn } };
    }
    if (o.type === "layMines") {
      const tx = o.target && typeof o.target.x === "number" ? o.target.x : (Array.isArray(o.target) ? o.target[0] : u.x);
      const ty = o.target && typeof o.target.y === "number" ? o.target.y : (Array.isArray(o.target) ? o.target[1] : u.y);
      if (!M.inBounds(tx, ty)) return { ok: false, reason: "layMines: гекс вне карты" };
      if (hexGridDist(u.x, u.y, tx, ty) > 1) return { ok: false, reason: "layMines: установка возможна на текущем или смежном гексе" };
      return {
        ok: true,
        order: {
          unitId: u.id, side, type: "layMines",
          target: [tx, ty],
          mineType: o.mineType || "mixed",
          depthHexes: o.depthHexes === 3 ? 3 : 1,
          selfDestructTurn: typeof o.selfDestructTurn === "number" ? o.selfDestructTurn : null,
          path: [], issuedTurn: S.turn,
        },
      };
    }
    if (o.type === "toggleMines") {
      const tx = o.target && typeof o.target.x === "number" ? o.target.x : (Array.isArray(o.target) ? o.target[0] : u.x);
      const ty = o.target && typeof o.target.y === "number" ? o.target.y : (Array.isArray(o.target) ? o.target[1] : u.y);
      if (!M.inBounds(tx, ty)) return { ok: false, reason: "toggleMines: гекс вне карты" };
      return {
        ok: true,
        order: {
          unitId: u.id, side, type: "toggleMines",
          target: [tx, ty],
          armed: o.armed,
          path: [], issuedTurn: S.turn,
        },
      };
    }
    if (o.type === "breach") {
      const tx = o.target && typeof o.target.x === "number" ? o.target.x : (Array.isArray(o.target) ? o.target[0] : u.x);
      const ty = o.target && typeof o.target.y === "number" ? o.target.y : (Array.isArray(o.target) ? o.target[1] : u.y);
      if (!M.inBounds(tx, ty)) return { ok: false, reason: "breach: гекс вне карты" };
      if (hexGridDist(u.x, u.y, tx, ty) > 1) return { ok: false, reason: "breach: разминирование возможно на текущем или смежном гексе" };
      return {
        ok: true,
        order: {
          unitId: u.id, side, type: "breach",
          target: [tx, ty],
          method: o.method || "manual",
          prepped: !!o.prepped,
          path: [], issuedTurn: S.turn,
        },
      };
    }
    if (o.type === "detonateMines") {
      const tx = o.target && typeof o.target.x === "number" ? o.target.x : (Array.isArray(o.target) ? o.target[0] : null);
      const ty = o.target && typeof o.target.y === "number" ? o.target.y : (Array.isArray(o.target) ? o.target[1] : null);
      if (typeof tx !== "number" || typeof ty !== "number" || !M.inBounds(tx, ty)) return { ok: false, reason: "detonateMines: нужен target [q, r]" };
      return {
        ok: true,
        order: { unitId: u.id, side, type: "detonateMines", target: [tx, ty], path: [], issuedTurn: S.turn },
      };
    }
    if (o.type === "reconMines") {
      const tx = o.target && typeof o.target.x === "number" ? o.target.x : (Array.isArray(o.target) ? o.target[0] : u.x);
      const ty = o.target && typeof o.target.y === "number" ? o.target.y : (Array.isArray(o.target) ? o.target[1] : u.y);
      if (!M.inBounds(tx, ty)) return { ok: false, reason: "reconMines: гекс вне карты" };
      return {
        ok: true,
        order: { unitId: u.id, side, type: "reconMines", target: [tx, ty], path: [], issuedTurn: S.turn },
      };
    }
    if (o.type === "breakContact") {
      const allowed = breakContactRules.allowedStates || ["steady", "suppressed"];
      if (!allowed.includes(u.moraleState || "steady")) {
        return { ok: false, reason: "breakContact: недоступно в состоянии " + (u.moraleState || "steady") };
      }
      if (!hasFuelToMove(u, nd.rules)) return { ok: false, reason: "noFuel" };
      if (calcCarryLoad(u, WI, nd.rules).overloaded) return { ok: false, reason: "overloaded" };
      const to = o.to;
      const tx = Array.isArray(to) ? to[0] : (to && to.x);
      const ty = Array.isArray(to) ? to[1] : (to && to.y);
      if (typeof tx !== "number" || typeof ty !== "number" || !M.inBounds(tx, ty)) {
        return { ok: false, reason: "breakContact: требуется допустимый гекс to [x, y]" };
      }
      let bcPath = Array.isArray(o.path) && o.path.length ? o.path.map((p) => [p[0] !== undefined ? p[0] : p.x, p[1] !== undefined ? p[1] : p.y]) : null;
      if (!bcPath) {
        const pr = previewPath(u.id, tx, ty, "breakContact");
        if (!pr || !pr.path.length) return { ok: false, reason: "breakContact: гекс отхода недостижим" };
        bcPath = pr.path;
      }
      const pc = M.pathCost(u, u.x, u.y, bcPath, "breakContact", "combat", enemyPositions(side));
      if (!pc.ok) return { ok: false, reason: "breakContact: недопустимый путь: " + pc.reason };
      if (pc.cost > 1 + EPS) return { ok: false, reason: "breakContact: не хватает запаса хода" };
      const coverBy = [];
      if (Array.isArray(o.coverBy)) {
        const maxR = breakContactRules.maxCoverByRangeM || 300;
        for (const cid of o.coverBy) {
          const cu = unitById(cid);
          if (!cu || !cu.alive || cu.side !== side || cu.id === u.id) continue;
          if (cu.moraleState === "withdrawing" || cu.moraleState === "incapable") continue;
          if (hexDistM(u.x, u.y, cu.x, cu.y) <= maxR + EPS) coverBy.push(cid);
        }
      }
      const toCell = V.cellAt(tx, ty);
      const hasCover = coverByCell(toCell, combatRules) !== "open";
      const ord = { unitId: u.id, side, type: "breakContact", to: [tx, ty], path: bcPath, cost: pc.cost, coverBy, hasCover, issuedTurn: S.turn };
      if (o.weapon) ord.weapon = o.weapon;
      return { ok: true, cost: pc.cost, hasCover, order: ord };
    }
    if (!["move", "covertMove", "hold"].includes(o.type)) return { ok: false, reason: "тип приказа не поддерживается на этом этапе: " + o.type };
    if (o.type === "hold") return { ok: true, order: Object.assign(o, { side, path: [], issuedTurn: S.turn }) };
    if (!hasFuelToMove(u, nd.rules)) return { ok: false, reason: "noFuel" };
    if (calcCarryLoad(u, WI, nd.rules).overloaded) return { ok: false, reason: "overloaded" };
    if (o.mode && !["march", "combat"].includes(o.mode)) return { ok: false, reason: "неизвестный режим движения" };
    const ocCheck = validateOnContact(o.onContact);
    if (!ocCheck.ok) return { ok: false, reason: ocCheck.reason };
    const path = o.path.map((p) => [p[0] !== undefined ? p[0] : p.x, p[1] !== undefined ? p[1] : p.y]);
    const pc = M.pathCost(u, u.x, u.y, path, orderKindOf(o), o.mode, enemyPositions(side));
    if (!pc.ok) return { ok: false, reason: "недопустимый путь: " + pc.reason };
    if (pc.cost > 1 + EPS) return { ok: false, reason: "не хватает запаса хода" };
    const out = Object.assign(o, { side, path, cost: pc.cost, issuedTurn: S.turn });
    if (ocCheck.onContact) out.onContact = ocCheck.onContact;
    else delete out.onContact;
    return { ok: true, cost: pc.cost, order: out };
  }

  function applyStandingOrder(side, ord) {
    if (ord.cancel) delete S.standingOrders[side][ord.unitId];
    else S.standingOrders[side][ord.unitId] = ord;
    S.turnStandingChanges[side].push(clone(ord));
  }

  /** Задать приказы стороны. Приказы действия этой стороны заменяются целиком; firePrep обновляет постоянные приказы. */
  function issueOrders(side, orders) {
    if (!SIDES.includes(side)) return { ok: false, reason: "неизвестная сторона", results: [] };
    const list = Array.isArray(orders) ? orders : Object.values(orders || {});
    const results = [];
    const next = {};
    for (const raw of list) {
      const v = validateOrder(side, raw);
      results.push({ unitId: raw.unitId, ok: v.ok, reason: v.reason || null });
      if (!v.ok) continue;
      if (v.order.type === "firePrep") applyStandingOrder(side, v.order);
      else next[v.order.unitId] = v.order;
    }
    S.orders[side] = next;
    return { ok: results.every((r) => r.ok), results };
  }

  /** Один приказ (formats.md 5.2 planOrder). */
  function planOrder(raw) {
    const u = unitById(raw.unitId);
    const side = raw.side || (u && u.side);
    if (!side) return { ok: false, reason: "нет такого отряда" };
    const v = validateOrder(side, raw);
    if (!v.ok) return { ok: false, reason: v.reason };
    if (v.order.type === "firePrep") applyStandingOrder(side, v.order);
    else S.orders[side][u.id] = v.order;
    return { ok: true, reason: null, cost: v.cost };
  }

  function cancelOrder(unitId) {
    const u = unitById(unitId);
    if (!u) return { ok: false, reason: "нет такого отряда" };
    delete S.orders[u.side][unitId];
    return { ok: true };
  }

  function cancelFirePrep(unitId) {
    const u = unitById(unitId);
    if (!u) return { ok: false, reason: "нет такого отряда" };
    return planOrder({ unitId: u.id, side: u.side, type: "firePrep", cancel: true });
  }

  function kindFromOrderType(orderType) {
    if (orderType === "covertMove" || orderType === "covert") return "covertMove";
    if (orderType === "breakContact") return "breakContact";
    return "move";
  }
  function modeFromOrderType(orderType) {
    if (orderType === "combat" || orderType === "march") return orderType;
    return undefined;
  }

  function reachable(unitId, orderType = "move", from = null) {
    const u = unitById(unitId);
    if (!u || !u.alive) return { unitId, orderType, budget: 1, cells: [] };
    const sx = from ? from[0] : u.x, sy = from ? from[1] : u.y;
    const { dist, plen } = M.dijkstra(u, sx, sy, 1, kindFromOrderType(orderType), modeFromOrderType(orderType), enemyPositions(u.side));
    const cells = [];
    for (const [k, cost] of dist.entries()) {
      const x = k % W, y = (k - x) / W;
      const dt = plen.get(k);
      cells.push({ x, y, cost, distanceTiles: dt, distanceM: dt * nd.metersPerTile });
    }
    return { unitId, orderType, budget: 1, cells };
  }

  function previewPath(unitId, tx, ty, orderType = "move", from = null) {
    const u = unitById(unitId);
    if (!u || !u.alive || !M.inBounds(tx, ty)) return null;
    const sx = from ? from[0] : u.x, sy = from ? from[1] : u.y;
    if (sx === tx && sy === ty) return { path: [], cost: 0, distanceTiles: 0, distanceM: 0 };
    const { dist, prev, plen } = M.dijkstra(u, sx, sy, 1, kindFromOrderType(orderType), modeFromOrderType(orderType), enemyPositions(u.side));
    const k = M.key(tx, ty);
    if (!dist.has(k)) return null;
    const path = [];
    let cur = [tx, ty];
    while (cur[0] !== sx || cur[1] !== sy) {
      path.push(cur);
      cur = prev.get(M.key(cur[0], cur[1]));
      if (!cur) return null;
    }
    path.reverse();
    return { path, cost: dist.get(k), distanceTiles: plen.get(k), distanceM: plen.get(k) * nd.metersPerTile };
  }

  function pathVia(unitId, waypoints, orderType = "move") {
    const u = unitById(unitId);
    if (!u) return { ok: false, reason: "нет такого отряда" };
    let start = [u.x, u.y];
    let path = [];
    for (const wp of waypoints) {
      const r = previewPath(unitId, wp[0], wp[1], orderType, start);
      if (!r) return { ok: false, reason: "точка маршрута недостижима", path };
      path = path.concat(r.path);
      start = [wp[0], wp[1]];
    }
    const pc = M.pathCost(u, u.x, u.y, path, kindFromOrderType(orderType), modeFromOrderType(orderType), enemyPositions(u.side));
    if (!pc.ok || pc.cost > 1 + EPS) return { ok: false, reason: "не хватает запаса хода", path, cost: pc.cost };
    return { ok: true, path, cost: pc.cost, distanceTiles: pc.distanceTiles };
  }

  function explainMove(unitId, x, y, orderType = "move") {
    const u = unitById(unitId);
    if (!u || !M.inBounds(x, y)) return null;
    const contact = enemyPositions(u.side);
    const s = M.speedFor(u, x, y, kindFromOrderType(orderType), modeFromOrderType(orderType), contact);
    return {
      x, y, passable: s.passable, road: s.road, regime: s.regime,
      baseSpeedKmh: s.baseSpeedKmh, multiplier: s.multiplier, speedKmh: s.speedKmh,
      tilesPerTurn: s.speedKmh * M.tilesPerKmh, inContact: M.inContact(contact, x, y), ground: M.ground,
    };
  }

  // ---------- планирование ----------
  function endPlanning() {
    if (S.phase !== "plan") return { ok: false, reason: "не фаза планирования" };
    const idx = S.humanSides.indexOf(S.planningSide);
    if (S.mode === "hotseat" && idx === 0) {
      S.phase = "handover";
      S.handoverNext = S.humanSides[1];
      S.planningSide = null;
      return { ok: true, phase: S.phase };
    }
    if (aiEnabled && (S.mode === "rf" || S.mode === "zsu")) {
      const aiSide = otherSide(S.mode);
      planAiTurn(game, aiSide, { mapW: W, mapH: H });
    }
    const events = resolveTurn();
    return { ok: true, phase: S.phase, events };
  }

  function continueHandover() {
    if (S.phase !== "handover") return { ok: false, reason: "не фаза передачи" };
    S.planningSide = S.handoverNext;
    S.handoverNext = null;
    S.phase = "plan";
    return { ok: true, phase: S.phase };
  }

  // ---------- шаг 0: события сценария ----------
  function resolveScenarioEvents(turn, events) {
    if (symmetricMode) return; // режимы «Уничтожение» и «Захват» — без скриптовых событий
    if (!nd.events || !nd.events.length || !combatRules || !combatRules.events) return;
    const rwSet = new Set(runwayCells().map(([x, y]) => M.key(x, y)));
    for (const ev of nd.events) {
      if (ev.turn !== turn) continue;
      const cfg = combatRules.events[ev.id];
      if (!cfg || cfg.resolveAt !== "turnStart") continue;
      if (cfg.kind === "suppressionOnly") {
        const affected = [];
        const maxSup = (moraleRules.suppression && moraleRules.suppression.max) || 100;
        const minMor = (moraleRules.moraleChange && moraleRules.moraleChange.min) || 0;
        const maxMor = (moraleRules.moraleChange && moraleRules.moraleChange.max) || 100;
        const supAt = (moraleRules.thresholds && moraleRules.thresholds.suppressedAt) || 40;
        for (const u of aliveSorted()) {
          if (Array.isArray(cfg.sides) && !cfg.sides.includes(u.side)) continue;
          const inTarget = cfg.targetCells === "runway" ? rwSet.has(M.key(u.x, u.y)) : false;
          if (!inTarget) continue;
          affected.push(u.id);
          u.underFireThisTurn = true;
          const prevSup = u.suppression;
          const prevState = u.moraleState;
          u.suppression = clamp(u.suppression + (cfg.suppression || 0), 0, maxSup);
          u.morale = clamp(u.morale + (cfg.morale || 0), minMor, maxMor);
          u.moraleState = evaluateMoraleState(u, moraleRules, combatRules);
          if (u.suppression >= supAt && prevSup < supAt) {
            events.push(logEvent(turn, 0, "suppressed", u, { suppression: u.suppression, byEvent: ev.id }, [u.side]));
          }
          if (u.moraleState !== prevState) {
            events.push(logEvent(turn, 0, "moraleChanged", u, {
              stateBefore: prevState, stateAfter: u.moraleState,
              stateBeforeRu: MORALE_STATE_RU[prevState], stateAfterRu: MORALE_STATE_RU[u.moraleState],
              morale: u.morale, suppression: u.suppression,
            }, [u.side]));
          }
        }
        events.push(logEvent(turn, 0, "scenarioEvent", null, {
          eventId: ev.id, localTime: ev.localTime || null,
          affected, text: (ev.effect && ev.effect.text) || "Артиллерийский обстрел полосы",
        }, SIDES.slice()));
      }
    }
  }

  // ---------- шаг 0б: проверка морали на движение + путь отхода ----------
  function computeWithdrawPath(u) {
    const contact = enemyPositions(u.side);
    const { dist, prev } = M.dijkstra(u, u.x, u.y, 1, "move", "combat", contact);
    let targetPos = null;
    let maximize = false;
    if (contact.length > 0) {
      let bestD = Infinity;
      for (const ep of contact) {
        const d = hexDistTiles(u.x, u.y, ep[0], ep[1]);
        if (d < bestD) { bestD = d; targetPos = ep; }
      }
      maximize = true;
    } else {
      const hqs = sideUnits(u.side).filter((q) => q.type === "hq" && q.id !== u.id);
      if (hqs.length) targetPos = [hqs[0].x, hqs[0].y];
    }
    if (!targetPos) return [];
    let bestKey = M.key(u.x, u.y);
    let bestScore = hexDistTiles(u.x, u.y, targetPos[0], targetPos[1]);
    for (const k of dist.keys()) {
      const x = k % W, y = (k - x) / W;
      if (x === u.x && y === u.y) continue;
      const sc = hexDistTiles(x, y, targetPos[0], targetPos[1]);
      const better = maximize ? (sc > bestScore + 1e-9) : (sc < bestScore - 1e-9);
      if (better) { bestScore = sc; bestKey = k; }
    }
    if (bestKey === M.key(u.x, u.y)) return [];
    const bx = bestKey % W, by = (bestKey - bx) / W;
    const path = [];
    let cur = [bx, by];
    while (cur[0] !== u.x || cur[1] !== u.y) {
      path.push(cur);
      cur = prev.get(M.key(cur[0], cur[1]));
      if (!cur) return [];
    }
    path.reverse();
    return path;
  }

  function pathTowardBudget(u, sx, sy, goal, remainingBudget, kind, mode) {
    if (remainingBudget <= EPS) return [];
    const contact = enemyPositions(u.side);
    const { dist, prev } = M.dijkstra(u, sx, sy, remainingBudget, kind, mode, contact);
    let bestKey = M.key(sx, sy);
    let bestD = hexDistTiles(sx, sy, goal[0], goal[1]);
    for (const [k, cost] of dist.entries()) {
      if (cost > remainingBudget + EPS) continue;
      const x = k % W, y = (k - x) / W;
      const d = hexDistTiles(x, y, goal[0], goal[1]);
      if (d < bestD - 1e-9) { bestD = d; bestKey = k; }
    }
    if (bestKey === M.key(sx, sy)) return [];
    const bx = bestKey % W, by = (bestKey - bx) / W;
    const path = [];
    let cur = [bx, by];
    while (cur[0] !== sx || cur[1] !== sy) {
      path.push(cur);
      cur = prev.get(M.key(cur[0], cur[1]));
      if (!cur) return [];
    }
    path.reverse();
    return path;
  }

  // ---------- шаг 1: одновременное движение и реакция на контакт ----------
  function resolveMovement(turn, events) {
    const initiallyDetected = {
      rf: new Set(Object.values(S.contacts.rf || {}).filter((c) => c.status === "detected").map((c) => c.targetId)),
      zsu: new Set(Object.values(S.contacts.zsu || {}).filter((c) => c.status === "detected").map((c) => c.targetId)),
    };
    const contactRadius = (combatRules && combatRules.onContact && combatRules.onContact.contactRadiusTiles) || 8;
    const moveFailChance = moraleRules.suppressedMoveFailChance !== undefined ? moraleRules.suppressedMoveFailChance : 0.3;

    const movers = [];
    for (const u of aliveSorted()) {
      const o = S.orders[u.side][u.id];
      if (u.moraleState === "incapable") continue;
      if (u.moraleState === "withdrawing") {
        const wpath = computeWithdrawPath(u);
        if (wpath.length) {
          movers.push({
            u, path: wpath, halted: false, blocked: false, reason: null,
            kind: "open", orderKind: "move", mode: "combat", onContact: null,
            isWithdraw: true, startPos: [u.x, u.y], spentCost: 0, contactTriggered: false,
          });
        }
        continue;
      }
      if (o && o.path && o.path.length) {
        if (calcCarryLoad(u, WI, nd.rules).overloaded) {
          events.push(logEvent(turn, 0, "overloaded", u, { kgPerSoldier: calcCarryLoad(u, WI, nd.rules).kgPerSoldier }, [u.side]));
          continue;
        }
        if (!hasFuelToMove(u, nd.rules)) {
          events.push(logEvent(turn, 0, "moveRefused", u, { reason: "noFuel" }, [u.side]));
          continue;
        }
        if (o.type !== "breakContact" && u.moraleState === "suppressed" && rng.next() < moveFailChance) {
          events.push(logEvent(turn, 0, "moveRefused", u, { reason: "suppressed" }, [u.side]));
          continue;
        }
        if (o.type === "breakContact") u.breakingContactThisTurn = true;
        movers.push({
          u, path: o.path.map((p) => p.slice()), halted: false, blocked: false, reason: null,
          kind: o.type === "covertMove" ? "covert" : "open",
          orderKind: orderKindOf(o), mode: o.type === "breakContact" ? "combat" : o.mode,
          onContact: o.onContact || null, isWithdraw: false, isBreakContact: o.type === "breakContact",
          startPos: [u.x, u.y], spentCost: 0, contactTriggered: false, stepDetails: [],
        });
      }
    }

    const steps = [];
    const snapshots = [];
    const movedKind = {};
    let step = 0;
    let guard = 0;
    while (guard++ < 1000) {
      const intents = movers.filter((m) => !m.halted && m.path.length > 0);
      if (!intents.length) break;
      step++;
      const leaving = new Set(intents.map((m) => m.u.id));
      const targetGroups = new Map();
      for (const m of intents) {
        const k = M.key(m.path[0][0], m.path[0][1]);
        if (!targetGroups.has(k)) targetGroups.set(k, new Set());
        targetGroups.get(k).add(splittingRules.allowSameHexSameRoot ? (m.u.rootUnitId || m.u.id) : m.u.id);
      }
      const occupant = (m, tx, ty) => S.units.find((o) => o.alive && o.id !== m.u.id && o.x === tx && o.y === ty && !(splittingRules.allowSameHexSameRoot && sameRoot(o, m.u))) || null;
      const moved = [];
      for (const m of intents) {
        const [tx, ty] = m.path[0];
        const k = M.key(tx, ty);
        let reason = null;
        if (targetGroups.get(k).size > 1) reason = "sameTile";
        const occ = occupant(m, tx, ty);
        if (!reason && occ && !leaving.has(occ.id)) reason = "occupied";
        if (occ && leaving.has(occ.id)) {
          const om = intents.find((q) => q.u.id === occ.id);
          if (om && om.path[0][0] === m.u.x && om.path[0][1] === m.u.y) reason = reason || "swap";
        }
        if (reason) { m.halted = true; m.blocked = true; m.reason = reason; }
        else moved.push(m);
      }
      let changed = true;
      while (changed) {
        changed = false;
        for (let i = moved.length - 1; i >= 0; i--) {
          const m = moved[i];
          const [tx, ty] = m.path[0];
          const occ = occupant(m, tx, ty);
          if (occ) {
            const occMoves = moved.find((q) => q.u.id === occ.id);
            if (!occMoves) { m.halted = true; m.blocked = true; m.reason = "occupied"; moved.splice(i, 1); changed = true; }
          }
        }
      }
      const frame = [];
      for (const m of moved) {
        const from = [m.u.x, m.u.y];
        const [tx, ty] = m.path.shift();
        const sc = M.stepCost(m.u, from[0], from[1], tx, ty, m.orderKind, m.mode, enemyPositions(m.u.side));
        if (sc && isFinite(sc.cost)) {
          m.spentCost += sc.cost;
          if (m.stepDetails) m.stepDetails.push({ road: !!sc.info.road, regime: sc.info.regime });
        }
        m.u.x = tx; m.u.y = ty;
        frame.push({ id: m.u.id, from, to: [tx, ty] });
        movedKind[m.u.id] = m.kind;
        m.u.facing = azimuth(from[0], from[1], tx, ty);
        events.push(logEvent(turn, step, "moveStep", m.u, { from, to: [tx, ty] }));
        const mfHit = triggerMinefieldOnEntry(S, m.u, tx, ty, rng, nd.rules, { onMarch: m.mode === "march" });
        if (mfHit && mfHit.triggered) {
          events.push(logEvent(turn, step, "minefieldTriggered", m.u, mfHit, SIDES.slice()));
          if (mfHit.haltMovement) {
            m.path = [];
            m.halted = true;
          }
        }
        const reconFound = autoReconAdjacentMinefields(S, m.u);
        for (const f of reconFound) {
          events.push(logEvent(turn, step, "minefieldDetected", m.u, f, [m.u.side]));
        }
      }
      for (const m of intents) {
        if (m.blocked && !m.logged) {
          m.logged = true;
          events.push(logEvent(turn, step, "moveHalted", m.u, { reason: m.reason, at: [m.u.x, m.u.y], target: m.path[0].slice() }));
        }
      }
      if (frame.length) steps.push(frame);
      const snap = {
        step,
        pos: Object.fromEntries(S.units.map((u) => [u.id, [u.x, u.y]])),
        moved: Object.assign({}, movedKind),
      };
      snapshots.push(snap);

      // Проверка контакта (formats.md 10.6): новое обнаружение в пределах 8 клеток от движущегося отряда
      for (const m of moved) {
        if (!m.onContact || m.onContact.action === "continue" || m.contactTriggered) continue;
        const side = m.u.side;
        const observers = sideUnits(side);
        const enemies = sideUnits(otherSide(side)).sort((a, b) => a.id.localeCompare(b.id));
        let spotted = null;
        for (const e of enemies) {
          if (initiallyDetected[side].has(e.id)) continue;
          if (hexDistTiles(m.u.x, m.u.y, e.x, e.y) > contactRadius + 1e-9) continue;
          const ee = unitAtSnapshot(e, snap);
          if (observers.some((o) => detectionPair(unitAtSnapshot(o, snap), ee, turn).detected)) {
            spotted = e;
            break;
          }
        }
        if (spotted) {
          m.contactTriggered = true;
          events.push(logEvent(turn, step, "contactReaction", m.u, {
            action: m.onContact.action, enemy: spotted.id, at: [m.u.x, m.u.y],
          }, [side]));
          if (m.onContact.action === "halt") {
            m.path = [];
            m.halted = true;
          } else if (m.onContact.action === "withdraw" && m.onContact.to) {
            const rem = Math.max(0, 1 - m.spentCost);
            m.path = pathTowardBudget(m.u, m.u.x, m.u.y, m.onContact.to, rem, m.orderKind, m.mode);
            if (!m.path.length) m.halted = true;
          }
        }
      }

      if (!moved.length) break;
    }

    // Журнал отхода для отрядов в состоянии withdrawing
    for (const m of movers) {
      if (m.isWithdraw && (m.u.x !== m.startPos[0] || m.u.y !== m.startPos[1])) {
        events.push(logEvent(turn, 0, "withdrawMove", m.u, { from: m.startPos, to: [m.u.x, m.u.y] }, [m.u.side]));
      }
    }

    const moveStepsByUnit = {};
    for (const m of movers) moveStepsByUnit[m.u.id] = m.stepDetails || [];
    for (const u of aliveSorted()) {
      const st = moveStepsByUnit[u.id] || [];
      const fr = spendFuelForTurn(u, st, nd.metersPerTile, nd.turnMinutes, nd.rules);
      if (fr.spentL > 0 && fr.outOfFuel) {
        events.push(logEvent(turn, 0, "outOfFuel", u, { fuelL: clone(u.supply.fuelL) }, [u.side]));
      }
    }
    return { steps, snapshots, movedKind, moveStepsByUnit, halted: movers.filter((m) => m.blocked).map((m) => ({ unitId: m.u.id, name: m.u.name, reason: m.reason })) };
  }

  // ---------- шаг 3 и 4: одновременный огонь, потери, мораль ----------
  function bestDetectionP(side, targetUnit, turn) {
    let best = 0;
    for (const o of sideUnits(side)) {
      const r = detectionPair(o, targetUnit, turn);
      if (r.detected && r.P > best) best = r.P;
    }
    return best;
  }

  /**
   * Положение цели для каналов «пехота»/«техника».
   * В фазе выполнения — фактический марш этого хода (после движения).
   * В предпросмотре — план цели: приказ move без mode или с mode march,
   * если весь путь целиком идёт в режиме march (по дороге, вне контакта).
   */
  function targetPostureContext(targetUnit) {
    if (!targetUnit) return null;
    if (S.phase === "execute") return { onMarch: targetUnit.marchingThisTurn === true };
    const ord = S.orders[targetUnit.side] && S.orders[targetUnit.side][targetUnit.id];
    if (!ord || ord.type !== "move" || !Array.isArray(ord.path) || !ord.path.length) return { onMarch: false };
    if (ord.mode && ord.mode !== "march") return { onMarch: false };
    try {
      const contact = enemyPositions(targetUnit.side);
      let x = targetUnit.x, y = targetUnit.y;
      for (const pt of ord.path) {
        const tx = pt[0] !== undefined ? pt[0] : pt.x, ty = pt[1] !== undefined ? pt[1] : pt.y;
        const sc = M.stepCost(targetUnit, x, y, tx, ty, "move", ord.mode, contact);
        if (!sc || !sc.info || sc.info.regime !== "march") return { onMarch: false };
        x = tx; y = ty;
      }
      return { onMarch: true };
    } catch (e) {
      return { onMarch: false };
    }
  }

  function evaluateFire(shooter, targetSpec, weaponId, turn, opts = {}) {
    if (!WI.hitModel || !WI.coverMatrix || !combatRules) return null;
    const side = opts.side || shooter.side;
    const isPrep = !!opts.isPrep;
    const shooterMoved = opts.shooterMoved !== undefined ? opts.shooterMoved : !!shooter.movedThisTurn;
    const shooterState = shooter.moraleState || "steady";

    let targetUnit = null;
    let targetPos = null;
    let isLostMarker = false;
    let detectionP = 1;

    if (targetSpec && targetSpec.unitId) {
      targetUnit = unitById(targetSpec.unitId);
      if (!targetUnit || !targetUnit.alive) return { ok: false, reason: "notDetected" };
      const det = !fogEnabled || contactVisible(side, targetUnit.id);
      if (!det) return { ok: false, reason: "notDetected" };
      targetPos = [targetUnit.x, targetUnit.y];
      detectionP = fogEnabled ? bestDetectionP(side, targetUnit, turn) : 1;
    } else if (targetSpec && typeof targetSpec.x === "number" && typeof targetSpec.y === "number") {
      targetPos = [targetSpec.x, targetSpec.y];
      // проверка маркера потерянного контакта
      const marker = Object.values(S.contacts[side] || {}).find((c) => ((c.status || c.contact) === "lost") && c.x === targetPos[0] && c.y === targetPos[1]);
      if (marker) isLostMarker = true;
      // реальный противник на этой клетке (для расчёта попадания, не для предпросмотра при тумане)
      const actual = aliveUnits().find((u) => u.side !== side && u.x === targetPos[0] && u.y === targetPos[1]) || null;
      if (opts.forPreview && fogEnabled) {
        // в предпросмотре не раскрываем скрытый отряд в клетке
        targetUnit = (actual && contactVisible(side, actual.id)) ? actual : null;
        // коэффициент маркера потерянного контакта — только если в клетке есть маркер (иначе клетка без штрафа)
        if (targetUnit) detectionP = bestDetectionP(side, targetUnit, turn);
      } else {
        targetUnit = actual;
        if (targetUnit && contactVisible(side, targetUnit.id)) detectionP = bestDetectionP(side, targetUnit, turn);
      }
    } else {
      return { ok: false, reason: "noTarget" };
    }

    const targetCell = V.cellAt(targetPos[0], targetPos[1]);
    const losBlocked = V.losBlocked(shooter.x, shooter.y, targetPos[0], targetPos[1]);
    const targetMoved = opts.targetMoved !== undefined ? opts.targetMoved : !!(targetUnit && targetUnit.movedThisTurn);
    const targetState = targetUnit ? (targetUnit.moraleState || "steady") : "steady";

    const sel = selectWeaponForFire({
      shooter,
      target: targetUnit,
      weaponId: weaponId || null,
      evaluate: (uw) => computeFireBreakdown({
        shooter, target: targetUnit, targetPos, targetCell,
        unitWeapon: uw, weaponsIdx: WI, combatRules, moraleRules, rules: nd.rules,
        targetContext: targetPostureContext(targetUnit),
        metersPerTile: nd.metersPerTile, losBlocked, detectionP,
        isLostMarker, isPrep, shooterMoved, targetMoved,
        shooterState, targetState,
        kCondition: conditionPenalties(shooter.condition, nd.rules).hitMult,
        targetBreakingContact: !!(targetUnit && targetUnit.breakingContactThisTurn),
        breakContactRules,
        kEngineering: getHexDefenseMultiplier(S, targetPos[0], targetPos[1]).effectiveHitMult,
      }),
    });

    if (!sel.chosen || !sel.breakdown) {
      return { ok: false, reason: "noWeapon", availableWeapons: sel.availableWeapons };
    }
    const bd = Object.assign({}, sel.breakdown, { availableWeapons: sel.availableWeapons });
    if (bd.ok && !hasAmmoForWeapon(shooter, bd.weaponId, WI)) {
      bd.ok = false;
      bd.reason = "noAmmo";
      bd.pHit = 0;
      bd.pHitRaw = 0;
    }
    if (targetSpec && !targetSpec.unitId && !bd.isIndirect) {
      bd.ok = false;
      bd.reason = "noWeapon";
      bd.pHit = 0;
      bd.pHitRaw = 0;
    }
    return bd;
  }

  function resolveCombatAndMorale(turn, events) {
    if (!WI.hitModel || !WI.coverMatrix || !combatRules) return;

    const actions = [];
    for (const u of aliveSorted()) {
      const side = u.side;
      const ord = S.orders[side][u.id];
      const hasExplicitFire = ord && ord.type === "fire";
      const fp = S.standingOrders[side][u.id] || null;

      if (u.moraleState === "withdrawing" || u.moraleState === "incapable") {
        if (hasExplicitFire) {
          events.push(logEvent(turn, 0, "fireSkipped", u, { reason: "morale", state: u.moraleState }, [side]));
        }
        continue;
      }

      if (hasExplicitFire) {
        const bd = evaluateFire(u, ord.target, ord.weapon || null, turn, { isPrep: false });
        if (!bd || !bd.ok) {
          events.push(logEvent(turn, 0, "fireSkipped", u, { reason: (bd && bd.reason) || "noWeapon", target: clone(ord.target) }, [side]));
        } else {
          actions.push({ shooter: u, targetSpec: ord.target, isPrep: false, bd });
        }
        continue;
      }

      if (ord && ord.type === "breakContact") {
        const coverIds = Array.isArray(ord.coverBy) ? ord.coverBy : [];
        const validCover = coverIds.map((id) => unitById(id)).filter((cu) => cu && cu.alive && cu.side === side && cu.moraleState !== "withdrawing" && cu.moraleState !== "incapable");
        const firers = validCover.length ? validCover : [u];
        let firedAny = false;
        let noAmmoAny = false;
        for (const firer of firers) {
          const enemies = sideUnits(otherSide(side))
            .filter((e) => !fogEnabled || contactVisible(side, e.id))
            .map((e) => ({ e, d: hexDistTiles(firer.x, firer.y, e.x, e.y) }))
            .sort((a, b) => (a.d - b.d) || a.e.id.localeCompare(b.e.id));
          let picked = null;
          for (const cand of enemies) {
            const bd = evaluateFire(firer, { unitId: cand.e.id }, firer.id === u.id ? (ord.weapon || null) : null, turn, { isPrep: false });
            if (bd && bd.ok && bd.pHitRaw > 0) { picked = { e: cand.e, bd }; break; }
            if (bd && bd.reason === "noAmmo") noAmmoAny = true;
          }
          if (picked) {
            firedAny = true;
            actions.push({ shooter: firer, targetSpec: { unitId: picked.e.id }, isPrep: false, isBreakContact: true, breakContactUnit: u, breakContactOrder: ord, bd: picked.bd });
          }
        }
        if (!firedAny && noAmmoAny) {
          events.push(logEvent(turn, 0, "breakContactNoAmmo", u, { to: ord.to, coverBy: coverIds }, [side]));
        }
        continue;
      }

      if (fp) {
        // Выбор ближайшего обнаруженного противника в секторе и пределах rangeTiles
        const cands = [];
        for (const e of sideUnits(otherSide(side))) {
          if (fogEnabled && !contactVisible(side, e.id)) continue;
          const d = hexDistTiles(u.x, u.y, e.x, e.y);
          if (d > fp.rangeTiles + 1e-9) continue;
          const az = d === 0 ? fp.sector.azimuth : azimuth(u.x, u.y, e.x, e.y);
          if (angleDiff(az, fp.sector.azimuth) > fp.sector.width / 2 + 1e-9) continue;
          const bd = evaluateFire(u, { unitId: e.id }, fp.weapon || null, turn, { isPrep: true });
          if (bd && bd.ok && bd.pHitRaw > 0) cands.push({ e, d, bd });
        }
        if (cands.length) {
          cands.sort((a, b) => (a.d - b.d) || a.e.id.localeCompare(b.e.id));
          const best = cands[0];
          actions.push({ shooter: u, targetSpec: { unitId: best.e.id }, isPrep: true, bd: best.bd });
        }
      }
    }

    // Одновременное выполнение огня (порядок бросков — по id стрелка)
    const pending = new Map(); // targetId -> { shots: [], personnelLost, infantryLost, vehiclesLost: { eqId: count }, vehicleKills: [{ eqId, hitEvent }] }
    const ensurePending = (id) => {
      if (!pending.has(id)) pending.set(id, { shots: [], personnelLost: 0, infantryLost: 0, vehiclesLost: {}, vehicleKills: [] });
      return pending.get(id);
    };
    const lossesCfg = combatRules.losses || {};

    for (const act of actions) {
      const { shooter, targetSpec, isPrep, isBreakContact, breakContactUnit, breakContactOrder, bd } = act;
      const targetUnit = bd.targetId ? unitById(bd.targetId) : null;
      if (!hasAmmoForWeapon(shooter, bd.weaponId, WI)) {
        events.push(logEvent(turn, 0, isBreakContact ? "breakContactNoAmmo" : "fireSkipped", shooter, { reason: "noAmmo", weapon: bd.weaponId }, [shooter.side]));
        continue;
      }
      const ammoRes = spendAmmoForFire(shooter, bd.weaponId, WI, {
        isBreakContact: !!isBreakContact,
        spendSupport: bd.weaponRole === "primary" && hasSupportWeapon(shooter),
      });
      shooter.firedThisTurn = true;
      const fireVis = targetUnit ? [shooter.side, targetUnit.side] : [shooter.side];
      if (isBreakContact && breakContactUnit) {
        events.push(logEvent(turn, 0, "breakContact", breakContactUnit, {
          unitId: breakContactUnit.id, to: breakContactOrder ? breakContactOrder.to : [breakContactUnit.x, breakContactUnit.y],
          coverBy: breakContactOrder ? (breakContactOrder.coverBy || []) : [],
          firerId: shooter.id, weapon: bd.weaponId, ammoSpent: ammoRes.spent,
        }, [breakContactUnit.side]));
      }

      events.push(logEvent(turn, 0, "fire", shooter, {
        shooter: shooter.id,
        target: targetUnit ? { unitId: targetUnit.id } : { x: bd.targetPos[0], y: bd.targetPos[1] },
        weapon: bd.weaponId,
        ammo: bd.ammo,
        prep: isPrep,
        pHit: bd.pHit,
        breakdown: {
          distanceM: bd.distanceM, cover: bd.cover, pBase: bd.pBase,
          modifiers: bd.modifiers, pPenetrate: bd.pPenetrate,
          targetChannel: bd.targetChannel || (bd.isArmor ? "vehicle" : "infantry"),
          targetPosture: bd.targetPosture || null,
          strengthFactor: bd.strengthFactor !== undefined ? bd.strengthFactor : 1,
          strengthBasis: bd.strengthBasis || "personnel",
        },
      }, fireVis));

      const isHit = rng.next() < bd.pHitRaw;
      let penetrated = false;
      if (isHit && !targetUnit) {
        // навесной огонь по клетке без отряда: попадание в клетку записывается как попадание
        events.push(logEvent(turn, 0, "hit", shooter, {
          shooter: shooter.id, target: { x: bd.targetPos[0], y: bd.targetPos[1] }, weapon: bd.weaponId,
          effect: null, pPenetrate: bd.pPenetrate,
        }, fireVis));
      } else if (isHit && targetUnit) {
        penetrated = rng.next() < bd.pPenetrateRaw;
        const hitEvent = logEvent(turn, 0, "hit", shooter, {
          shooter: shooter.id, target: targetUnit.id, weapon: bd.weaponId,
          effect: penetrated, pPenetrate: bd.pPenetrate,
          targetChannel: bd.targetChannel || (bd.isArmor ? "vehicle" : "infantry"),
          targetPosture: bd.targetPosture || null,
        }, fireVis);
        events.push(hitEvent);

        if (penetrated) {
          const rec = ensurePending(targetUnit.id);
          const channel = bd.targetChannel || (bd.isArmor ? "vehicle" : "infantry");
          if (channel === "vehicle" && bd.equipmentId) {
            const vChance = lossesCfg.vehicleKillChance !== undefined ? lossesCfg.vehicleKillChance : 0.5;
            if (rng.next() < vChance) {
              rec.vehiclesLost[bd.equipmentId] = (rec.vehiclesLost[bd.equipmentId] || 0) + 1;
              const xpCfg = conditionRulesOf(nd.rules).xp;
              shooter.xp = clamp((shooter.xp || 0) + (xpCfg.enemyVehicleDestroyed || 5), 0, xpCfg.max || 100);
              // Шаг 4: потери людей внутри подбитой машины определяются броском при применении потерь.
              rec.vehicleKills.push({ eqId: bd.equipmentId, hitEvent });
            }
          } else {
            const pChance = (lossesCfg.personnelLossChanceByAmmo && lossesCfg.personnelLossChanceByAmmo[bd.ammo] !== undefined)
              ? lossesCfg.personnelLossChanceByAmmo[bd.ammo] : 1;
            const pCount = (lossesCfg.personnelByAmmo && lossesCfg.personnelByAmmo[bd.ammo] !== undefined)
              ? lossesCfg.personnelByAmmo[bd.ammo] : 1;
            // Шаг 3: потери пехоты масштабируются численностью стрелка (strengthFactor).
            // Первая потеря: бросок < clamp(chance × sf, 0, 1); при sf > 1 возможна вторая потеря
            // с шансом clamp((sf − 1) × chance, 0, 1). При sf = 1 (отделение 9 чел.) — как раньше.
            const sf = typeof bd.strengthFactor === "number" ? bd.strengthFactor : 1;
            const pFirst = clamp(pChance * sf, 0, 1);
            let lost = 0;
            if (pFirst > 0 && (pFirst >= 1 || rng.next() < pFirst)) {
              lost = pCount;
              if (sf > 1) {
                const pSecond = clamp((sf - 1) * pChance, 0, 1);
                if (pSecond > 0 && (pSecond >= 1 || rng.next() < pSecond)) lost += pCount;
              }
            }
            if (lost > 0) {
              rec.personnelLost += lost;
              // Канал «пехота»: потери только из спешенной пехоты, техника не уничтожается.
              if (channel === "infantry") rec.infantryLost += lost;
            }
          }
        }
      } else {
        events.push(logEvent(turn, 0, "miss", shooter, {
          shooter: shooter.id,
          target: targetUnit ? targetUnit.id : { x: bd.targetPos[0], y: bd.targetPos[1] },
          weapon: bd.weaponId,
        }, fireVis));
      }

      if (targetUnit) {
        const rec = ensurePending(targetUnit.id);
        const wMult = suppressionWeaponMultiplier(bd.weaponCategory, bd.weaponRole, hasSupportWeapon(shooter), moraleRules);
        rec.shots.push({
          shooterSide: shooter.side, wMult, hitNoEffect: isHit && !penetrated,
          strengthFactor: typeof bd.strengthFactor === "number" ? bd.strengthFactor : 1,
        });
      }
    }

    // Шаг 4: применение потерь, подавления, морали и состояний (по id цели)
    const supCfg = moraleRules.suppression || {};
    const morCfg = moraleRules.moraleChange || {};
    const supAt = (moraleRules.thresholds && moraleRules.thresholds.suppressedAt) || 40;
    const maxSup = supCfg.max || 100;
    const minMor = morCfg.min || 0;
    const maxMor = morCfg.max || 100;

    for (const u of aliveSorted()) {
      const rec = pending.get(u.id);
      if (!rec) continue;
      u.underFireThisTurn = true;
      const other = otherSide(u.side);
      const otherSees = !fogEnabled || contactVisible(other, u.id);
      const lossVis = otherSees ? SIDES.slice() : [u.side];

      // Потери техники
      let totalVehLost = 0;
      const eqLostList = [];
      const destroyedVehicles = []; // { eqId, hitEvent } — фактически уничтоженные машины
      const killQueue = (rec.vehicleKills || []).slice();
      for (const [eqId, cnt] of Object.entries(rec.vehiclesLost)) {
        const item = u.composition && Array.isArray(u.composition.equipment)
          ? u.composition.equipment.find((e) => e.id === eqId) : null;
        if (item && typeof item.present === "number" && item.present > 0) {
          const actual = Math.min(item.present, cnt);
          item.present -= actual;
          totalVehLost += actual;
          if (actual > 0) eqLostList.push({ id: eqId, lost: actual });
          for (let k = 0; k < actual; k++) {
            const qi = killQueue.findIndex((q) => q.eqId === eqId);
            destroyedVehicles.push({ eqId, hitEvent: qi >= 0 ? killQueue.splice(qi, 1)[0].hitEvent : null });
          }
        }
      }

      // Шаг 4: бросок потерь среди людей внутри каждой подбитой машины.
      const persOf = () => {
        if (p0 && typeof p0.authorized === "number" && typeof p0.current === "number") return p0.current;
        if (typeof u.health === "number") return u.health;
        return 0;
      };
      const p0 = u.composition && u.composition.personnel;
      const vkCfg = vehicleKillCasualtyRules(nd.rules);
      const onMarchNow = u.marchingThisTurn === true;
      const vkTotals = { kia: 0, woundedHeavy: 0, woundedLight: 0, outOfAction: 0, moraleWeight: 0, kills: [] };
      // Состав внутри машин считается до подбития: временно возвращаем подбитые машины в present.
      const eqItemOf = (eqId) => (u.composition && Array.isArray(u.composition.equipment)
        ? u.composition.equipment.find((e) => e.id === eqId) : null);
      for (const dv of destroyedVehicles) {
        const it = eqItemOf(dv.eqId);
        if (it && typeof it.present === "number") it.present += 1;
      }
      let vehiclesLeftForKills = getTargetComponents(u, nd.rules, { onMarch: onMarchNow }).vehiclesAlive;
      for (const dv of destroyedVehicles) {
        const occ = vehicleKillOccupants(u, dv.eqId, nd.rules, {
          onMarch: onMarchNow,
          personnel: Math.max(0, persOf() - vkTotals.outOfAction),
          aliveVehiclesBeforeHit: vehiclesLeftForKills,
        });
        vehiclesLeftForKills = Math.max(0, vehiclesLeftForKills - 1);
        const itDv = eqItemOf(dv.eqId);
        if (itDv && typeof itDv.present === "number") itDv.present = Math.max(0, itDv.present - 1);
        const roll = rollVehicleKillCasualties({ crewInside: occ.crewInside, passengersInside: occ.passengersInside, cfg: vkCfg }, rng);
        vkTotals.kia += roll.kia;
        vkTotals.woundedHeavy += roll.woundedHeavy;
        vkTotals.woundedLight += roll.woundedLight;
        vkTotals.outOfAction += roll.outOfAction;
        vkTotals.moraleWeight += roll.moraleWeight;
        const info = {
          equipmentId: dv.eqId, posture: occ.posture,
          crewInside: roll.crewInside, passengersInside: roll.passengersInside,
          kia: roll.kia, woundedHeavy: roll.woundedHeavy, woundedLight: roll.woundedLight,
          outOfAction: roll.outOfAction, moraleWeight: roll.moraleWeight,
        };
        vkTotals.kills.push(info);
        if (dv.hitEvent) {
          dv.hitEvent.data.vehicleDestroyed = dv.eqId;
          dv.hitEvent.data.vehicleCasualties = {
            kia: roll.kia, woundedHeavy: roll.woundedHeavy, woundedLight: roll.woundedLight,
            crewInside: roll.crewInside, passengersInside: roll.passengersInside, posture: occ.posture,
          };
        }
      }

      // Потери личного состава (или health, если authorized === null)
      let actualPersLost = 0;
      const p = u.composition && u.composition.personnel;
      let personnelLost = rec.personnelLost;
      // Стрелковый огонь по спешенной пехоте не достаёт экипаж внутри уцелевшей брони.
      if (rec.infantryLost > 0) {
        const comp = getTargetComponents(u, nd.rules, { onMarch: u.marchingThisTurn === true });
        if (comp.vehiclesAlive > 0) {
          const otherLost = Math.max(0, rec.personnelLost - rec.infantryLost);
          const cur = (p && typeof p.current === "number") ? p.current
            : (typeof u.health === "number" ? u.health : comp.personnel);
          const afterOther = Math.max(0, cur - otherLost);
          // На марше внутри брони все места (экипаж + десант), в бою/на стоянке — только экипаж.
          const insideArmor = comp.onMarch ? comp.vehicleSeats : comp.crewInVehicles;
          const dismountedLeft = Math.max(0, afterOther - insideArmor);
          const infantryApplied = Math.min(rec.infantryLost, dismountedLeft);
          personnelLost = otherLost + infantryApplied;
        }
      }
      if (personnelLost > 0) {
        if (p && typeof p.authorized === "number" && typeof p.current === "number") {
          actualPersLost = Math.min(p.current, personnelLost);
          p.current -= actualPersLost;
        } else if (typeof u.health === "number") {
          actualPersLost = Math.min(u.health, personnelLost);
          u.health -= actualPersLost;
        }
      }

      // Шаг 4: погибшие и тяжелораненые внутри подбитых машин выбывают из состава;
      // легкораненые остаются в строю и накапливаются в lightWounded.
      let vkOutApplied = 0;
      if (destroyedVehicles.length > 0) {
        if (vkTotals.outOfAction > 0) {
          if (p && typeof p.authorized === "number" && typeof p.current === "number") {
            vkOutApplied = Math.min(p.current, vkTotals.outOfAction);
            p.current -= vkOutApplied;
          } else if (typeof u.health === "number") {
            vkOutApplied = Math.min(u.health, vkTotals.outOfAction);
            u.health -= vkOutApplied;
          }
        }
        const persNow = Math.max(0, persOf());
        u.lightWounded = Math.min(persNow, Math.max(0, (u.lightWounded || 0) + vkTotals.woundedLight));
        if (!u.casualtyBreakdown || typeof u.casualtyBreakdown !== "object") u.casualtyBreakdown = { kia: 0, woundedHeavy: 0, woundedLight: 0 };
        u.casualtyBreakdown.kia = (u.casualtyBreakdown.kia || 0) + vkTotals.kia;
        u.casualtyBreakdown.woundedHeavy = (u.casualtyBreakdown.woundedHeavy || 0) + vkTotals.woundedHeavy;
        u.casualtyBreakdown.woundedLight = (u.casualtyBreakdown.woundedLight || 0) + vkTotals.woundedLight;
      } else if (typeof u.lightWounded === "number" && u.lightWounded > persOf()) {
        u.lightWounded = Math.max(0, persOf());
      }
      const totalPersLost = actualPersLost + vkOutApplied;

      if (totalPersLost > 0 || eqLostList.length > 0) {
        const lossData = {
          personnel: totalPersLost,
          equipment: eqLostList,
        };
        if (destroyedVehicles.length > 0) {
          lossData.vehicleCasualties = {
            kia: vkTotals.kia, woundedHeavy: vkTotals.woundedHeavy, woundedLight: vkTotals.woundedLight,
            outOfAction: vkOutApplied, lightWounded: u.lightWounded || 0,
            vehicles: vkTotals.kills,
          };
          lossData.text = "Подбита техника: погибшие — " + vkTotals.kia + ", тяжелораненые — " + vkTotals.woundedHeavy
            + ", легкораненые — " + vkTotals.woundedLight;
        }
        events.push(logEvent(turn, 0, "losses", u, lossData, lossVis));
      }

      // Подавление и мораль
      const prevSup = u.suppression;
      const prevState = u.moraleState;
      let dSup = 0;
      let dMor = 0;
      for (const sh of rec.shots) {
        // Шаг 3: подавление от выстрела масштабируется численностью стрелка.
        const sf = typeof sh.strengthFactor === "number" ? sh.strengthFactor : 1;
        dSup += (supCfg.perFire || 15) * sh.wMult * sf;
        if (sh.hitNoEffect) dSup += (supCfg.perHitNoEffect || 10) * sf;
        dMor += (morCfg.perFire !== undefined ? morCfg.perFire : -3);
      }
      if (actualPersLost > 0) {
        dSup += (supCfg.perPersonnelLost || 5) * actualPersLost;
        const denom = personnelDenominator(u);
        dMor += (morCfg.perPersonnelLostShare !== undefined ? morCfg.perPersonnelLostShare : -40) * (actualPersLost / denom);
      }
      if (destroyedVehicles.length > 0) {
        // Шаг 4: шок от подбития машины + взвешенные потери внутри (погибший 1,0; тяжелораненый 0,7; легкораненый 0,25).
        const mw = vkTotals.moraleWeight;
        dSup += vkCfg.vehicleKillSuppressionBonus * destroyedVehicles.length + vkCfg.suppressionPerWeightedLoss * mw;
        const denomVk = personnelDenominator(u);
        dMor += (morCfg.perPersonnelLostShare !== undefined ? morCfg.perPersonnelLostShare : -40) * (mw / denomVk);
      }
      if (totalVehLost > 0) {
        dMor += (morCfg.perVehicleLost !== undefined ? morCfg.perVehicleLost : -10) * totalVehLost;
      }

      u.suppression = clamp(Math.round((u.suppression + dSup) * 100) / 100, 0, maxSup);
      u.morale = clamp(Math.round((u.morale + dMor) * 100) / 100, minMor, maxMor);
      u.moraleState = evaluateMoraleState(u, moraleRules, combatRules);

      if (u.suppression >= supAt && prevSup < supAt) {
        events.push(logEvent(turn, 0, "suppressed", u, { suppression: u.suppression }, lossVis));
      }
      if (u.moraleState !== prevState) {
        events.push(logEvent(turn, 0, "moraleChanged", u, {
          stateBefore: prevState, stateAfter: u.moraleState,
          stateBeforeRu: MORALE_STATE_RU[prevState], stateAfterRu: MORALE_STATE_RU[u.moraleState],
          morale: u.morale, suppression: u.suppression,
        }, lossVis));
      }
    }
  }

  // ---------- шаг 5: восстановление ----------
  function resolveRecovery(turn, events) {
    for (const u of aliveSorted()) {
      const ownHqs = sideUnits(u.side).filter((q) => q.type === "hq" && q.alive);
      const r = applyRecovery(u, ownHqs, moraleRules, combatRules);
      if (r.stateAfter !== r.stateBefore) {
        const other = otherSide(u.side);
        const vis = (!fogEnabled || contactVisible(other, u.id)) ? SIDES.slice() : [u.side];
        events.push(logEvent(turn, 0, "moraleChanged", u, {
          stateBefore: r.stateBefore, stateAfter: r.stateAfter,
          stateBeforeRu: MORALE_STATE_RU[r.stateBefore], stateAfterRu: MORALE_STATE_RU[r.stateAfter],
          morale: u.morale, suppression: u.suppression, recovered: true, nearHq: r.nearHq,
        }, vis));
      }
    }
  }

  // ---------- шаг 6: выбывание и победа ----------
  function resolveCasualties(turn, events) {
    for (const u of aliveSorted()) {
      if (isUnitDestroyed(u)) {
        const other = otherSide(u.side);
        const vis = (!fogEnabled || contactVisible(other, u.id)) ? SIDES.slice() : [u.side];
        u.alive = false;
        delete S.standingOrders[u.side][u.id];
        delete S.contacts[other][u.id];
        events.push(logEvent(turn, 0, "destroyed", u, { text: "Отряд выбыл из боя" }, vis));
      }
    }
  }

  function runwayControlRule() {
    const scenV = data && data.scenario && data.scenario.victory;
    if (scenV && scenV.runwayControl) return runwayRuleOf(scenV);
    return runwayRuleOf((nd.rules && nd.rules.victory) || null);
  }

  function isOnRunway(u, rwSet) { return rwSet.has(M.key(u.x, u.y)); }
  function isOnOrAdjacentToRunway(u, rwSet) {
    if (rwSet.has(M.key(u.x, u.y))) return true;
    for (const [nx, ny] of hexNeighbors(u.x, u.y)) {
      if (M.inBounds(nx, ny) && rwSet.has(M.key(nx, ny))) return true;
    }
    return false;
  }

  function hasCombatOccurred() {
    for (let i = S.log.length - 1; i >= 0; i--) {
      const t = S.log[i] && S.log[i].type;
      if (t === "fire" || t === "hit" || t === "jfsImpact" || t === "mineTriggered" || t === "destroyed") return true;
    }
    return false;
  }

  /** Обновить S.runwayControl по итогам разрешённого хода (один раз за ход). */
  function updateRunwayControl(turn) {
    const rule = runwayControlRule();
    if (!S.runwayControl) S.runwayControl = freshRunwayControl(rule);
    const rc = S.runwayControl;
    rc.holdTurnsRequired = rule.holdTurnsRequired;
    if (rc.lastEvaluatedTurn === turn) return rc;
    const rwSet = new Set(runwayCells().map(([x, y]) => M.key(x, y)));
    const rfCapable = sideUnits("rf").filter((u) => isOnRunway(u, rwSet) && isUnitCombatCapable(u, rule)).length;
    const zsuCapable = sideUnits("zsu").filter((u) => isOnOrAdjacentToRunway(u, rwSet) && isUnitCombatCapable(u, rule)).length;
    const holder = evaluateRunwayControl(rfCapable, zsuCapable, rule);
    rc.rfCapable = rfCapable;
    rc.zsuCapable = zsuCapable;
    // Счётчик удержания стартует только после первого боевого контакта или захода атакующего в зону цели.
    if (!rc.holdActivated) {
      const attackerEntered = sideUnits("rf").some((u) => isOnRunway(u, rwSet));
      if (attackerEntered) {
        rc.holdActivated = true;
        rc.activatedTurn = turn;
        rc.activatedReason = "attackerEntry";
      } else if (!rc.defenderStartedOnObjective && hasCombatOccurred()) {
        rc.holdActivated = true;
        rc.activatedTurn = turn;
        rc.activatedReason = "combat";
      }
    }
    if (!rc.holdActivated) {
      rc.holder = holder;
      rc.streak = 0;
      rc.lastEvaluatedTurn = turn;
      return rc;
    }
    if (holder === "contested") {
      rc.holder = "contested";
      rc.streak = 0;
    } else {
      const blockedByAttackerInZone = (holder === "zsu" && rc.defenderStartedOnObjective && rfCapable > 0);
      rc.streak = blockedByAttackerInZone ? 0 : (rc.holder === holder ? rc.streak + 1 : 1);
      rc.holder = holder;
      if (holder === "rf") rc.rfHoldTurns++;
      else rc.zsuHoldTurns++;
    }
    rc.lastEvaluatedTurn = turn;
    return rc;
  }

  function runwayDetails(rc) {
    return {
      holder: rc.holder, streak: rc.streak, rfHoldTurns: rc.rfHoldTurns, zsuHoldTurns: rc.zsuHoldTurns,
      rfCapable: rc.rfCapable, zsuCapable: rc.zsuCapable, holdTurnsRequired: rc.holdTurnsRequired,
      holdActivated: !!rc.holdActivated, activatedTurn: rc.activatedTurn || null, activatedReason: rc.activatedReason || null,
      objectiveLabel: objectiveLabel(), objectiveZoneName: objectiveZoneName(), scenarioTitle: scenarioTitle(),
      seed,
      runwayControl: clone(rc),
    };
  }

  function checkVictory() {
    if (symmetricMode) {
      if (S.phase === "execute") updateSymmetricScore(S.turn);
      return checkSymmetricVictory();
    }
    const atk = sideUnits("rf");
    const zone = objectiveZoneName();
    // Счётчики контроля обновляются только по итогам разрешённого хода (resolveTurn ставит фазу execute).
    const rc = S.phase === "execute" ? updateRunwayControl(S.turn)
      : (S.runwayControl || freshRunwayControl(runwayControlRule()));
    if (atk.length === 0) {
      return { winner: "zsu", code: "landingForceDestroyed", seed, reason: "Атакующая группировка выбыла из боя.", details: runwayDetails(rc) };
    }
    if (sideUnits("zsu").length === 0 && initialUnits.some((u) => u.side === "zsu")) {
      return { winner: "rf", code: "defenseDestroyed", seed, reason: "Силы обороны выбыли из боя.", details: runwayDetails(rc) };
    }
    if (rc.holdActivated && rc.holder === "zsu" && rc.streak >= rc.holdTurnsRequired && (!rc.defenderStartedOnObjective || rc.rfCapable === 0)) {
      return {
        winner: "zsu", code: "runwayHeldByDefense", seed,
        reason: "Оборона удерживает цель (" + zone + ") " + rc.streak + " хода подряд (нужно " + rc.holdTurnsRequired + "): боеспособных отрядов ЗСУ в зоне — " + rc.zsuCapable + ", РФ в зоне — " + rc.rfCapable + ".",
        details: runwayDetails(rc),
      };
    }
    if (S.turn < maxTurns) return null;
    const n = S.turn;
    const counts = "боеспособных отрядов РФ в зоне («" + zone + "») — " + rc.rfCapable + ", ЗСУ — " + rc.zsuCapable;
    if (rc.holder === "rf") {
      return { winner: "rf", code: "runwayControlledByAttacker", seed, reason: "К концу " + n + "-го хода цель («" + zone + "») контролирует РФ (" + counts + ").", details: runwayDetails(rc) };
    }
    if (rc.holder === "zsu") {
      return { winner: "zsu", code: "runwayControlledByDefense", seed, reason: "К концу " + n + "-го хода цель («" + zone + "») контролирует оборона (" + counts + ").", details: runwayDetails(rc) };
    }
    const tie = "К концу " + n + "-го хода цель («" + zone + "») спорная (" + counts + "); ходов контроля: РФ — " + rc.rfHoldTurns + ", ЗСУ — " + rc.zsuHoldTurns;
    if (rc.rfHoldTurns > rc.zsuHoldTurns) {
      return { winner: "rf", code: "contestedRunwayByHoldTurns", seed, reason: tie + ". Побеждает РФ.", details: runwayDetails(rc) };
    }
    if (rc.zsuHoldTurns > rc.rfHoldTurns) {
      return { winner: "zsu", code: "contestedRunwayByHoldTurns", seed, reason: tie + ". Побеждает оборона.", details: runwayDetails(rc) };
    }
    return { winner: "draw", code: "contestedRunwayDraw", seed, reason: tie + ". Ничья.", details: runwayDetails(rc) };
  }

  function resolveLogisticsAndCondition(turn, events, mvres, ordersSnapshot) {
    const cond = conditionsForTurn(turn);
    const tempC = typeof cond.temperatureC === "number" ? cond.temperatureC : 4;
    const xpCfg = conditionRulesOf(nd.rules).xp;
    const minMor = (moraleRules.moraleChange && moraleRules.moraleChange.min) || 0;
    const maxMor = (moraleRules.moraleChange && moraleRules.moraleChange.max) || 100;

    for (const u of aliveSorted()) {
      const ord = (ordersSnapshot[u.side] && ordersSnapshot[u.side][u.id]) || null;
      const steps = (mvres && mvres.moveStepsByUnit && mvres.moveStepsByUnit[u.id]) || [];
      const moved = steps.length > 0 || !!u.movedThisTurn;
      let activity = "hold";
      if (ord && ord.type === "sleep") activity = "sleep";
      else if (ord && ord.type === "rest") activity = "rest";
      else if (ord && ord.type === "breakContact") activity = "breakContact";
      else if (moved) activity = u.movedThisTurn === "covert" ? "covertMove" : "move";
      else if (u.firedThisTurn) activity = "fire";
      else if (ord && ord.type === "observe") activity = "observe";

      let sleepInterrupted = false;
      if (activity === "sleep") {
        const seesEnemy = sideUnits(otherSide(u.side)).some((e) => fogEnabled ? contactVisible(u.side, e.id) : detectionPair(u, e, turn).detected);
        if (u.underFireThisTurn || seesEnemy) {
          sleepInterrupted = true;
          events.push(logEvent(turn, 0, "sleepInterrupted", u, { underFire: !!u.underFireThisTurn, seesEnemy }, [u.side]));
        }
      }

      const wf = spendWaterAndFood(u, activity, tempC, nd.turnMinutes, nd.rules);
      const load = calcCarryLoad(u, WI, nd.rules);
      const moveRegime = steps.length ? steps[steps.length - 1].regime : (u.movedThisTurn === "covert" ? "covert" : "combat");
      const cell = V.cellAt(u.x, u.y);
      const res = updateUnitCondition(u, {
        activity, moveRegime, moved, weather: cond, cell,
        weightFatigueMult: load.fatigueMult,
        outOfWater: wf.outOfWater, outOfFood: wf.outOfFood,
        turnMinutes: nd.turnMinutes, sleepInterrupted,
      }, nd.rules);

      if (res.penalties.moraleDelta < 0) {
        const prevState = u.moraleState;
        u.morale = clamp(Math.round((u.morale + res.penalties.moraleDelta) * 100) / 100, minMor, maxMor);
        u.moraleState = evaluateMoraleState(u, moraleRules, combatRules);
        if (u.moraleState !== prevState) {
          events.push(logEvent(turn, 0, "moraleChanged", u, {
            stateBefore: prevState, stateAfter: u.moraleState,
            stateBeforeRu: MORALE_STATE_RU[prevState], stateAfterRu: MORALE_STATE_RU[u.moraleState],
            morale: u.morale, suppression: u.suppression, byCondition: true,
          }, [u.side]));
        }
      }

      if (u.underFireThisTurn && u.moraleState !== "withdrawing" && u.moraleState !== "incapable") {
        u.xp = clamp((u.xp || 0) + (xpCfg.underFireNotWithdrawing || 1), 0, xpCfg.max || 100);
      }
      u.carryOver = buildCarryOver([u], u.rootUnitId || u.id, initialUnits.find((iu) => iu.id === (u.rootUnitId || u.id)) || u);
    }
  }

  function dropUnitCargo(unitId, spec) {
    const u = unitById(unitId);
    if (!u || !u.alive) return { ok: false, reason: "нет такого отряда" };
    const r = dropCargo(u, spec || { auto: true }, WI, nd.rules);
    logEvent(S.turn, 0, "dropCargo", u, { droppedKg: r.droppedKg, kgPerSoldier: r.load.kgPerSoldier }, [u.side]);
    return r;
  }

  /** Деление отряда на подгруппы / отдельных бойцов (formats.md 12.D, 0 ходов). */
  function splitUnit(spec) {
    const { unitId, parts } = spec || {};
    const u = unitById(unitId);
    if (!u || !u.alive) return { ok: false, reason: "нет такого отряда" };
    if (!Array.isArray(parts) || parts.length < 2) return { ok: false, reason: "нужно минимум 2 части" };
    const totalPers = currentPersonnel(u);
    const minP = splittingRules.minPersonnel || 1;
    let sumP = 0;
    for (const p of parts) {
      if (!p || typeof p.personnel !== "number" || p.personnel < minP || !Number.isInteger(p.personnel)) {
        return { ok: false, reason: "некорректная численность части (мин. " + minP + ")" };
      }
      sumP += p.personnel;
    }
    if (sumP !== totalPers) return { ok: false, reason: "сумма численности частей (" + sumP + ") != численности отряда (" + totalPers + ")" };

    const rootId = u.rootUnitId || u.id;
    const origAuth = (u.composition && u.composition.personnel && u.composition.personnel.authorized) || totalPers;
    const existingIds = new Set(S.units.map((x) => x.id));
    const newUnits = [];
    const vehOwnerIdx = Math.max(0, parts.findIndex((p) => p.keepVehicles));

    // Собираем распределение оружия по частям
    const parentCounts = (u.supply && u.supply.weaponCounts) ? Object.assign({}, u.supply.weaponCounts) : {};
    const totalAmmo = (u.supply && u.supply.ammo) ? Object.assign({}, u.supply.ammo) : {};
    const totalAmmoMax = (u.supply && u.supply.ammoMax) ? Object.assign({}, u.supply.ammoMax) : {};
    const ammoUsed = {};
    const ammoMaxUsed = {};

    let suffix = 1;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      let cid = u.id + "." + suffix++;
      while (existingIds.has(cid)) cid = u.id + "." + suffix++;
      existingIds.add(cid);

      const share = part.personnel / totalPers;
      const cu = clone(u);
      cu.id = cid;
      cu.parentUnitId = u.id;
      cu.rootUnitId = rootId;
      cu.splitRole = part.splitRole || (part.personnel === 1 ? "single" : "maneuver");
      cu.name = part.name || (u.name + " [" + (part.personnel === 1 ? "боец" : "подгр.") + " " + (i + 1) + "]");

      if (!cu.composition) cu.composition = {};
      if (!cu.composition.personnel) cu.composition.personnel = { authorized: part.personnel, current: part.personnel };
      else {
        cu.composition.personnel.current = part.personnel;
        cu.composition.personnel.authorized = Math.max(part.personnel, Math.round(origAuth * share));
      }

      // Техника остаётся у одной части
      if (i !== vehOwnerIdx && Array.isArray(cu.composition.equipment)) {
        cu.composition.equipment = cu.composition.equipment.map((e) => {
          const ne = Object.assign({}, e);
          if (typeof ne.present === "number") ne.present = 0;
          return ne;
        });
      }

      // Оружие части
      let partWeaponCounts = {};
      if (part.weapons && typeof part.weapons === "object" && !Array.isArray(part.weapons)) {
        partWeaponCounts = Object.assign({}, part.weapons);
        const allowedIds = new Set(Object.keys(partWeaponCounts).filter((k) => partWeaponCounts[k] > 0));
        cu.weapons = (u.weapons || []).filter((w) => allowedIds.has(w.id));
        if (!cu.weapons.length && u.weapons && u.weapons.length) cu.weapons = [clone(u.weapons[0])];
      } else {
        cu.weapons = clone(u.weapons || []);
        for (const w of cu.weapons) {
          const pc = parentCounts[w.id] || 1;
          partWeaponCounts[w.id] = Math.max(1, Math.round(pc * share));
        }
      }

      // Значок вооружения
      cu.weaponIcon = part.weaponIcon || inferWeaponIcon(cu);

      // Снабжение пропорционально
      const isLast = i === parts.length - 1;
      const pAmmo = {};
      const pAmmoMax = {};
      for (const w of cu.weapons) {
        const wid = w.id;
        const tot = totalAmmo[wid] || 0;
        const totM = totalAmmoMax[wid] || tot;
        const used = ammoUsed[wid] || 0;
        const usedM = ammoMaxUsed[wid] || 0;
        const val = isLast ? Math.max(0, tot - used) : Math.min(tot - used, Math.round(tot * share));
        const valM = isLast ? Math.max(0, totM - usedM) : Math.min(totM - usedM, Math.round(totM * share));
        pAmmo[wid] = val;
        pAmmoMax[wid] = valM;
        ammoUsed[wid] = used + val;
        ammoMaxUsed[wid] = usedM + valM;
      }

      const pFuel = (i === vehOwnerIdx && u.supply && u.supply.fuelL) ? clone(u.supply.fuelL) : {};
      const pFuelMax = (i === vehOwnerIdx && u.supply && u.supply.fuelMaxL) ? clone(u.supply.fuelMaxL) : {};
      cu.supply = {
        ammo: pAmmo,
        ammoMax: pAmmoMax,
        fuelL: pFuel,
        fuelMaxL: pFuelMax,
        waterL: Math.round(((u.supply && u.supply.waterL) || 0) * share * 100) / 100,
        waterMaxL: Math.round(((u.supply && u.supply.waterMaxL) || 0) * share * 100) / 100,
        foodKg: Math.round(((u.supply && u.supply.foodKg) || 0) * share * 100) / 100,
        foodMaxKg: Math.round(((u.supply && u.supply.foodMaxKg) || 0) * share * 100) / 100,
        extraCargoKg: Math.round(((u.supply && u.supply.extraCargoKg) || 0) * share * 100) / 100,
        baseKitKg: (u.supply && u.supply.baseKitKg) || 17,
        weaponCounts: partWeaponCounts,
      };
      cu.condition = clone(u.condition || initUnitCondition());
      newUnits.push(cu);
    }

    const idx = S.units.findIndex((x) => x.id === u.id);
    S.units.splice(idx, 1, ...newUnits);
    delete S.orders[u.side][u.id];
    delete S.standingOrders[u.side][u.id];
    logEvent(S.turn, 0, "splitUnit", u, { parentId: u.id, rootUnitId: rootId, parts: newUnits.map((x) => ({ id: x.id, personnel: currentPersonnel(x), splitRole: x.splitRole, weaponIcon: x.weaponIcon })) }, [u.side]);
    return { ok: true, units: clone(newUnits) };
  }

  /** Объединение подгрупп одного корня в одном гексе (formats.md 12.D, 0 ходов). */
  function mergeUnits(spec) {
    const unitIds = Array.isArray(spec) ? spec : (spec && spec.unitIds);
    if (!Array.isArray(unitIds) || unitIds.length < 2) return { ok: false, reason: "нужно минимум 2 части для объединения" };
    const uniq = Array.from(new Set(unitIds));
    const list = uniq.map((id) => unitById(id));
    if (list.some((u) => !u || !u.alive)) return { ok: false, reason: "одна из частей не найдена или выбыла" };
    const first = list[0];
    const rootId = first.rootUnitId || first.id;
    for (const u of list) {
      if (u.side !== first.side) return { ok: false, reason: "части разных сторон" };
      if ((u.rootUnitId || u.id) !== rootId) return { ok: false, reason: "части разных исходных отрядов" };
      if (u.x !== first.x || u.y !== first.y) return { ok: false, reason: "части должны находиться в одном гексе" };
    }

    const remainingSameRoot = S.units.filter((u) => u.alive && (u.rootUnitId || u.id) === rootId && !uniq.includes(u.id));
    const initRoot = initialUnits.find((iu) => iu.id === rootId) || first;

    const merged = clone(first);
    const fullRestore = remainingSameRoot.length === 0;
    merged.id = fullRestore ? rootId : (rootId + ".m" + (++S.seq));
    merged.parentUnitId = fullRestore ? null : first.parentUnitId;
    merged.rootUnitId = rootId;
    merged.splitRole = fullRestore ? null : "maneuver";
    merged.name = fullRestore ? initRoot.name : (initRoot.name + " [сводн.]");

    let sumCur = 0, sumAuth = 0, sumMor = 0, sumSup = 0, maxXp = 0;
    const condSum = { fatigue: 0, sleepDeprivation: 0, cold: 0, dehydration: 0, hunger: 0 };
    const weaponsMap = new Map();
    const ammo = {}, ammoMax = {}, fuelL = {}, fuelMaxL = {}, weaponCounts = {};
    let waterL = 0, waterMaxL = 0, foodKg = 0, foodMaxKg = 0, extraCargoKg = 0;
    const eqMap = new Map();

    for (const u of list) {
      const n = Math.max(1, currentPersonnel(u));
      sumCur += currentPersonnel(u);
      sumAuth += (u.composition && u.composition.personnel && u.composition.personnel.authorized) || n;
      sumMor += (u.morale ?? 100) * n;
      sumSup += (u.suppression ?? 0) * n;
      maxXp = Math.max(maxXp, u.xp || 0);
      const c = u.condition || initUnitCondition();
      for (const k of CONDITION_SCALES) condSum[k] += (c[k] || 0) * n;
      for (const w of (u.weapons || [])) if (!weaponsMap.has(w.id)) weaponsMap.set(w.id, clone(w));
      if (u.supply) {
        for (const [k, v] of Object.entries(u.supply.ammo || {})) ammo[k] = (ammo[k] || 0) + v;
        for (const [k, v] of Object.entries(u.supply.ammoMax || {})) ammoMax[k] = (ammoMax[k] || 0) + v;
        for (const [k, v] of Object.entries(u.supply.fuelL || {})) fuelL[k] = Math.round(((fuelL[k] || 0) + v) * 100) / 100;
        for (const [k, v] of Object.entries(u.supply.fuelMaxL || {})) fuelMaxL[k] = Math.round(((fuelMaxL[k] || 0) + v) * 100) / 100;
        for (const [k, v] of Object.entries(u.supply.weaponCounts || {})) weaponCounts[k] = (weaponCounts[k] || 0) + v;
        waterL += u.supply.waterL || 0;
        waterMaxL += u.supply.waterMaxL || 0;
        foodKg += u.supply.foodKg || 0;
        foodMaxKg += u.supply.foodMaxKg || 0;
        extraCargoKg += u.supply.extraCargoKg || 0;
      }
      for (const e of ((u.composition && u.composition.equipment) || [])) {
        if (!eqMap.has(e.id)) eqMap.set(e.id, Object.assign({}, e));
        else {
          const cur = eqMap.get(e.id);
          if (typeof e.present === "number") cur.present = (cur.present || 0) + e.present;
        }
      }
    }

    const denom = Math.max(1, sumCur);
    merged.composition.personnel.current = sumCur;
    merged.composition.personnel.authorized = fullRestore && initRoot.composition && initRoot.composition.personnel ? initRoot.composition.personnel.authorized : sumAuth;
    if (eqMap.size) merged.composition.equipment = Array.from(eqMap.values());
    merged.weapons = Array.from(weaponsMap.values());
    merged.weaponIcon = fullRestore ? ((unitTypesMap[merged.type] && unitTypesMap[merged.type].logistics && unitTypesMap[merged.type].logistics.defaultWeaponIcon) || inferWeaponIcon(merged)) : inferWeaponIcon(merged);
    merged.morale = Math.round((sumMor / denom) * 100) / 100;
    merged.suppression = Math.round((sumSup / denom) * 100) / 100;
    merged.moraleState = evaluateMoraleState(merged, moraleRules, combatRules);
    merged.xp = maxXp;
    merged.condition = {};
    for (const k of CONDITION_SCALES) merged.condition[k] = Math.round((condSum[k] / denom) * 100) / 100;
    merged.supply = {
      ammo, ammoMax, fuelL, fuelMaxL,
      waterL: Math.round(waterL * 100) / 100,
      waterMaxL: Math.round(waterMaxL * 100) / 100,
      foodKg: Math.round(foodKg * 100) / 100,
      foodMaxKg: Math.round(foodMaxKg * 100) / 100,
      extraCargoKg: Math.round(extraCargoKg * 100) / 100,
      baseKitKg: (first.supply && first.supply.baseKitKg) || 17,
      weaponCounts,
    };

    S.units = S.units.filter((u) => !uniq.includes(u.id));
    S.units.push(merged);
    for (const id of uniq) {
      delete S.orders[first.side][id];
      delete S.standingOrders[first.side][id];
    }
    logEvent(S.turn, 0, "mergeUnits", merged, { mergedIds: uniq, resultId: merged.id, rootUnitId: rootId, personnel: sumCur }, [first.side]);
    return { ok: true, unit: clone(merged) };
  }

  function exportCarryOver() {
    const out = {};
    for (const iu of initialUnits) {
      const co = buildCarryOver(S.units, iu.id, iu);
      if (co) out[iu.id] = co;
    }
    return out;
  }

  /** Выполнить ход по порядку combat.resolutionOrder (formats.md 10.1). */
  function resolveTurn() {
    if (S.phase === "end") return [];
    const turn = S.turn;
    const events = [];
    const ordersSnapshot = clone(S.orders);
    const standingChangesSnapshot = clone(S.turnStandingChanges);
    for (const side of SIDES) for (const id of Object.keys(S.orders[side])) {
      const o = S.orders[side][id];
      events.push(logEvent(turn, 0, "orderAccepted", unitById(id), { order: clone(o) }, [side]));
    }
    S.phase = "execute";
    for (const u of S.units) {
      u.movedThisTurn = null;
      u.observe = null;
      u.underFireThisTurn = false;
      u.firedThisTurn = false;
      u.breakingContactThisTurn = false;
    }
    for (const side of SIDES) for (const id of Object.keys(S.orders[side])) {
      const o = S.orders[side][id];
      const u = unitById(id);
      if (u && u.alive && o.type === "dropCargo") {
        const dr = dropCargo(u, o, WI, nd.rules);
        events.push(logEvent(turn, 0, "dropCargo", u, { droppedKg: dr.droppedKg, kgPerSoldier: dr.load.kgPerSoldier }, [side]));
      }
    }
    for (const side of SIDES) for (const id of Object.keys(S.orders[side])) {
      const o = S.orders[side][id];
      const u = unitById(id);
      if (u && u.alive && u.moraleState !== "withdrawing" && u.moraleState !== "incapable" && o.type === "observe") {
        u.observe = { azimuth: o.azimuth, width: o.width };
        u.facing = o.azimuth;
      }
    }

    // Шаг 0: события сценария (напр., обстрел полосы Д-30 на 9-м ходу) и удары ОВгП
    resolveScenarioEvents(turn, events);
    // Переключение управляемых минных полей (в пределах хода до движения, чтобы свои прошли свободно)
    for (const side of SIDES) for (const id of Object.keys(S.orders[side])) {
      const o = S.orders[side][id];
      const u = unitById(id);
      if (u && u.alive && o.type === "toggleMines" && Array.isArray(o.target)) {
        const tr = toggleControllableMinefield(S, o.target[0], o.target[1], side, o.armed);
        if (tr.ok) events.push(logEvent(turn, 0, "minefieldToggled", u, { q: tr.q, r: tr.r, armed: tr.armed }, [side]));
      }
    }
    resolveFireSupportTurn(S, turn, (t, st, type, u, d, vis) => {
      const ev = logEvent(t, st, type, u, d, vis);
      events.push(ev);
      return ev;
    }, rng, { rules: Object.assign({}, (data && data.jfsRules) || DEFAULT_JFS_RULES, { counterBatteryMode }), W, H, weather: weatherForTurn(turn), gameRules: nd.rules });
    // Шаг 0б и 1: проверка морали на движение + одновременное движение и onContact
    const mvres = resolveMovement(turn, events);
    for (const u of S.units) u.movedThisTurn = mvres.movedKind[u.id] || null;
    // Шаг 2 (каналы цели): «на марше» — отряд двигался, и все его шаги в этом ходу в режиме march.
    for (const u of S.units) {
      const st = (mvres.moveStepsByUnit && mvres.moveStepsByUnit[u.id]) || [];
      u.marchingThisTurn = st.length > 0 && st.every((d) => d && d.regime === "march");
    }
    // Шаг 2: обнаружение по позициям после движения
    updateContacts(turn, events, { snapshots: mvres.snapshots });
    feedIstar(turn);
    markMovementVisibility(turn, events, mvres.snapshots);
    // Шаг 3 и 4: одновременный огонь, потери, подавление, мораль
    resolveCombatAndMorale(turn, events);
    // Инженерные приказы (окапывание, постановка мин, разминирование, подрыв по команде, инженерная разведка)
    for (const side of SIDES) for (const id of Object.keys(ordersSnapshot[side] || {})) {
      const o = ordersSnapshot[side][id];
      const u = unitById(id);
      if (!u || !u.alive || u.moraleState === "withdrawing" || u.moraleState === "incapable") continue;
      if (o.type === "dig") {
        const dr = advanceDigging(S, u, turn);
        if (dr.ok) events.push(logEvent(turn, 0, "fortifyProgress", u, dr, [side]));
      } else if (o.type === "layMines" && Array.isArray(o.target)) {
        const lr = advanceMineLaying(S, u, { q: o.target[0], r: o.target[1], type: o.mineType, depthHexes: o.depthHexes, selfDestructTurn: o.selfDestructTurn }, turn);
        if (lr.ok) events.push(logEvent(turn, 0, "minefieldLaying", u, lr, [side]));
      } else if (o.type === "breach" && Array.isArray(o.target)) {
        const br = advanceBreaching(S, u, o.target[0], o.target[1], o.method, turn, undefined, { prepped: !!o.prepped });
        if (br.ok) events.push(logEvent(turn, 0, "minefieldBreaching", u, br, br.completed ? SIDES.slice() : [side]));
      } else if (o.type === "detonateMines" && Array.isArray(o.target)) {
        const det = commandDetonateMinefield(S, o.target[0], o.target[1], side, u, rng, {
          hasLos: (obs, q, r) => !V.losBlocked(obs.x, obs.y, q, r),
        });
        if (det.ok) events.push(logEvent(turn, 0, "minefieldCommandDetonated", u, det, SIDES.slice()));
      } else if (o.type === "reconMines" && Array.isArray(o.target)) {
        const rf = detectMinefield(S, o.target[0], o.target[1], side);
        if (rf.detected) events.push(logEvent(turn, 0, "minefieldDetected", u, { q: o.target[0], r: o.target[1], type: rf.minefield.type, side: rf.minefield.side }, [side]));
      }
    }
    const expiredMines = processEngineeringTurnEnd(S, turn);
    for (const ex of expiredMines) {
      events.push(logEvent(turn, 0, "minefieldSelfDestructed", null, ex, [ex.side]));
    }
    // Шаг 5: восстановление у отрядов, по которым не было огня
    resolveRecovery(turn, events);
    // Шаг 6: выбывание, логистика (вода/еда) и состояние бойцов (formats.md 12)
    resolveCasualties(turn, events);
    resolveLogisticsAndCondition(turn, events, mvres, ordersSnapshot);

    for (const u of S.units) { u.movedThisTurn = null; u.marchingThisTurn = false; u.observe = null; u.breakingContactThisTurn = false; }
    const res = checkVictory();
    events.push(logEvent(turn, 0, "victoryCheck", null, { result: res ? clone(res) : null }));
    S.orders = { rf: {}, zsu: {} };
    S.turnStandingChanges = { rf: [], zsu: [] };
    if (res) {
      S.phase = "end";
      res.carryOver = exportCarryOver();
      S.result = res;
      events.push(logEvent(turn, 0, "gameEnd", null, clone(res)));
    } else {
      S.turn++;
      if (S.mode === "hotseat") {
        S.phase = "handover";
        S.handoverNext = S.humanSides[0];
        S.planningSide = null;
      } else {
        S.phase = "plan";
        S.planningSide = S.humanSides[0];
      }
    }
    S.turns.push({
      turn, orders: ordersSnapshot, standingChanges: standingChangesSnapshot,
      events: clone(events), steps: mvres.steps, halted: mvres.halted,
    });
    S.lastSteps = mvres.steps;
    S.lastHalted = mvres.halted;
    return clone(events);
  }

  // ================= видимость и обнаружение =================

  function weatherRecord(turn) {
    const w = nd.weather;
    if (!w) return null;
    if (w.mode === "static") return w;
    let cur = null;
    for (const t of w.turns || []) if (t.turn <= turn) cur = t;
    return cur;
  }

  function conditionsForTurn(turn) {
    const w = nd.weather;
    const rec = weatherRecord(turn);
    if (!rec) return { visibilityM: 10000, fog: { kind: "none", intensity: 0 }, light: "day" };
    const c = w.mode === "static" ? (w.conditions || {}) : (rec.conditions || {});
    const light = rec.light || w.light || "day";
    return Object.assign(clone(c), { light, localTime: rec.localTime });
  }

  function weatherLimit(turn) {
    const c = conditionsForTurn(turn);
    const vis = c.visibilityM === undefined ? 10000 : c.visibilityM;
    const precipK = typeof c.precipitationK === "number" ? c.precipitationK : VP.precipitationK;
    const phenK = fogFactor(VP, c.fog);
    return { W: vis / nd.metersPerTile * precipK * phenK, visibilityM: vis, precipitationK: precipK, phenomenaK: phenK, light: c.light };
  }

  function sectorOf(u) {
    if (u.observe) return { azimuth: u.observe.azimuth, width: u.observe.width, insideK: VP.observeInsideK, outsideK: VP.outsideStationaryK, mode: "observe" };
    if (u.movedThisTurn === "open") return { azimuth: u.facing, width: u.sectorWidthDeg && u.sectorWidthDeg < VP.sectorMovedOpenDeg ? u.sectorWidthDeg : VP.sectorMovedOpenDeg, insideK: 1, outsideK: VP.outsideMovedOpenK, mode: "movedOpen" };
    return { azimuth: u.facing, width: u.sectorWidthDeg || VP.sectorStationaryDeg, insideK: 1, outsideK: VP.outsideStationaryK, mode: u.movedThisTurn === "covert" ? "movedCovert" : "stationary" };
  }

  function conspicuityOf(t) {
    const terr = V.terrainConspicuity(t.x, t.y);
    const moveK = t.movedThisTurn === "open" ? VP.moveOpenK : t.movedThisTurn === "covert" ? VP.moveCovertK : 1;
    const fireK = t.firedThisTurn ? VP.fireK : 1;
    const coverK = t.dugIn ? VP.dugInK : 1;
    const S_ = VP.conspBase * terr.k * moveK * fireK * coverK;
    return { S: S_, base: VP.conspBase, terrain: terr.code, terrainK: terr.k, movement: t.movedThisTurn || "stationary", movementK: moveK, fireK, coverK };
  }

  function detectionPair(o, t, turn) {
    const wl = weatherLimit(turn);
    const illuminated = isHexIlluminated(S, t.x, t.y);
    const baseLightK = VP.lightK[wl.light] !== undefined ? VP.lightK[wl.light] : 1;
    const lightK = illuminated ? Math.max(baseLightK, 0.95) : baseLightK;
    const suppSightPenalty = !(combatRules && combatRules.suppressedSightPenalty === false) && !(moraleRules && moraleRules.suppressedSightPenalty === false);
    const obsK = (suppSightPenalty && o.suppressed) ? VP.suppressedObserverK : 1;
    const sight = o.sight || 0;
    const illumMult = illuminated ? 1.25 : 1;
    const R = Math.min(sight * lightK * obsK * illumMult, wl.W * illumMult);
    const d = hexDistTiles(o.x, o.y, t.x, t.y);
    const sec = sectorOf(o);
    const az = azimuth(o.x, o.y, t.x, t.y);
    const inside = d === 0 ? true : angleDiff(az, sec.azimuth) <= sec.width / 2 + 1e-9;
    const sectorK = inside ? sec.insideK : sec.outsideK;
    const Reff = Math.min(R * sectorK, wl.W * illumMult);
    const los = V.lineOfSight(o.x, o.y, t.x, t.y);
    let smokeObscured = isHexSmoked(S, t.x, t.y);
    if (!smokeObscured && d > 1) {
      const line = hexSupercover(o.x, o.y, t.x, t.y);
      for (let i = 0; i < line.length; i++) {
        if (isHexSmoked(S, line[i][0], line[i][1])) { smokeObscured = true; break; }
      }
    }
    if (smokeObscured) { los.blocked = true; los.smokeObscured = true; }
    const consp = conspicuityOf(t);
    let P = 0;
    let reason = null;
    if (smokeObscured) reason = "дымовая завеса (ОВгП) перекрыла обзор";
    else if (los.blocked) reason = "линия перекрыта преградами";
    else if (d > Reff + 1e-9) reason = "цель дальше эффективной дальности";
    else if (Reff > 0) P = Math.max(0, Math.min(1, consp.S * (1 - VP.distanceFalloff * d / Reff)));
    const closeRule = !los.blocked && inside && d <= VP.closeRange && d <= wl.W + 1e-9 && consp.S >= VP.closeRangeMinS;
    if (closeRule && P < VP.threshold) { P = VP.threshold; reason = "ближняя дистанция в секторе"; }
    const detected = !los.blocked && P >= VP.threshold - 1e-12 && (d <= Reff + 1e-9 || closeRule);
    if (!detected && !reason) reason = "P ниже порога";
    const r3 = (v) => Math.round(v * 1000) / 1000;
    return {
      observerId: o.id, targetId: t.id, turn,
      distance: r3(d), sight, light: wl.light, lightK, observerK: obsK,
      weatherLimit: r3(wl.W), visibilityM: wl.visibilityM, precipitationK: wl.precipitationK, phenomenaK: wl.phenomenaK,
      R: r3(R),
      sector: { azimuth: r3(sec.azimuth), width: sec.width, mode: sec.mode, targetAzimuth: r3(az), inside, factor: sectorK },
      sectorFactor: sectorK,
      effectiveRange: r3(Reff),
      obstacles: los,
      conspicuity: Object.assign({}, consp, { S: r3(consp.S) }),
      P: r3(detected && closeRule ? Math.max(P, VP.threshold) : P), threshold: VP.threshold,
      closeRangeRule: closeRule,
      detected, reason: detected ? null : reason,
    };
  }

  function unitAtSnapshot(u, snap) {
    const c = Object.assign({}, u);
    if (snap && snap.pos[u.id]) {
      c.x = snap.pos[u.id][0]; c.y = snap.pos[u.id][1];
      c.movedThisTurn = snap.moved[u.id] || null;
    }
    return c;
  }

  // ---------- Этап 1 ISTAR ----------
  function istarObserverKind(u) {
    const t = String((u && (u.type || u.symbol)) || "").toLowerCase();
    if (t.includes("uav") || t.includes("drone") || t.includes("bpla")) return "uav";
    if (t.includes("recon")) return "recon_patrol";
    return "combat_unit";
  }

  // Передаёт реальные обнаружения хода в ISTAR и продвигает очередь донесений.
  function feedIstar(turn, opt = {}) {
    if (!S.istar) S.istar = initIstarState((data && data.istar) || null, seed);
    const weather = weatherForTurn(turn);
    for (const side of SIDES) {
      const contacts = S.contacts[side] || {};
      for (const c of Object.values(contacts)) {
        if (!c || c.lastSeenTurn !== turn) continue;
        const t = unitById(c.targetId);
        if (!t) continue;
        const by = (c.by && c.by.length) ? c.by : [side + "-observer"];
        for (const oid of by) {
          const o = unitById(oid);
          recordObservation(S.istar, {
            side, targetId: t.id, targetType: t.type || null, hex: [c.x, c.y],
            observerId: oid, observerKind: istarObserverKind(o), turn,
            weather, c2Status: "good", ewActive: false,
          });
        }
      }
    }
    S.istar = advanceIstarTurn(S.istar, { turn: opt.initial ? turn : turn + 1, c2ByUnit: {}, ewBySide: {} });
    for (const side of SIDES) {
      const m = S.istarMatrices && S.istarMatrices[side];
      if (m) {
        try {
          // evaluateIstarTasks — чистая функция: сохраняем возвращённую матрицу и новые уведомления.
          const res = evaluateIstarTasks(m, getDeliveredContacts(S.istar, side), S.istar.turn);
          if (res && res.matrix) S.istarMatrices[side] = res.matrix;
          if (!S.istarNotifications) S.istarNotifications = { rf: [], zsu: [] };
          if (res && Array.isArray(res.newNotifications) && res.newNotifications.length) {
            S.istarNotifications[side] = (S.istarNotifications[side] || []).concat(clone(res.newNotifications));
          }
        } catch (_) { /* матрица необязательна */ }
      }
    }
  }

  function updateContacts(turn, events, opt = {}) {
    const snaps = opt.snapshots || [];
    for (const side of SIDES) {
      const observers = sideUnits(side);
      const targets = aliveUnits().filter((u) => u.side !== side);
      const contacts = S.contacts[side];
      for (const t of targets) {
        let seen = null;
        let seenBy = [];
        const check = (snap) => {
          const tt = unitAtSnapshot(t, snap);
          const by = [];
          for (const o of observers) {
            const oo = unitAtSnapshot(o, snap);
            if (detectionPair(oo, tt, turn).detected) by.push(o.id);
          }
          if (by.length) { seen = [tt.x, tt.y]; seenBy = by; }
          return by.length > 0;
        };
        let seenAtEnd = false;
        for (const snap of snaps) check(snap);
        seenAtEnd = check(null);
        const prev = contacts[t.id];
        const wasDetected = prev && prev.status === "detected";
        if (seenAtEnd) {
          const isNew = !wasDetected;
          contacts[t.id] = {
            targetId: t.id, status: "detected", x: t.x, y: t.y,
            age: 0, lastSeenTurn: turn, seenAtEnd, by: seenBy,
          };
          if (isNew) events.push(logEvent(turn, 0, "detected", t, { by: seenBy, at: [t.x, t.y], initial: !!opt.initial }, [side]));
        } else if (seen) {
          if (!wasDetected) events.push(logEvent(turn, 0, "detected", t, { by: seenBy, at: seen.slice(), duringMovement: true }, [side]));
          contacts[t.id] = { targetId: t.id, status: "lost", x: seen[0], y: seen[1], age: 1, lastSeenTurn: turn, lostTurn: turn, seenAtEnd: false };
          events.push(logEvent(turn, 0, "contactLost", t, { lastKnown: seen.slice(), age: 1 }, [side]));
        } else if (prev && prev.status === "detected") {
          prev.status = "lost";
          prev.age = 1;
          prev.lostTurn = turn;
          if (!opt.initial) events.push(logEvent(turn, 0, "contactLost", t, { lastKnown: [prev.x, prev.y], age: prev.age }, [side]));
        } else if (prev && prev.status === "lost") {
          if (!opt.initial) prev.age += 1;
          if (prev.age > VP.markerTurns) delete contacts[t.id];
        }
      }
      for (const id of Object.keys(contacts)) { const u = unitById(id); if (!u || !u.alive) delete contacts[id]; }
    }
    if (opt.initial) for (const e of events) S.log.push(e);
  }

  function markMovementVisibility(turn, events, snapshots) {
    const byStep = new Map();
    for (const sn of snapshots || []) byStep.set(sn.step, sn);
    const cache = new Map();
    const detects = (side, t, snap, key) => {
      const ck = side + "|" + t.id + "|" + key;
      if (cache.has(ck)) return cache.get(ck);
      const tt = unitAtSnapshot(t, snap);
      let ok = false;
      for (const o of sideUnits(side)) {
        if (detectionPair(unitAtSnapshot(o, snap), tt, turn).detected) { ok = true; break; }
      }
      cache.set(ck, ok);
      return ok;
    };
    for (const e of events) {
      if (e.type !== "moveStep" && e.type !== "moveHalted") continue;
      const t = unitById(e.unitId);
      if (!t || !t.side) continue;
      const own = t.side, other = otherSide(own);
      let vis = [own];
      if (!fogEnabled) vis = SIDES.slice();
      else {
        const snap = byStep.get(e.step) || null;
        const atStep = snap ? detects(other, t, snap, "s" + e.step) : false;
        const atEnd = detects(other, t, null, "end");
        if (atStep || atEnd) vis = SIDES.slice();
      }
      e.visibleTo = vis;
    }
  }

  function contactVisible(side, targetId) {
    const c = S.contacts[side] && S.contacts[side][targetId];
    return !!(c && c.status === "detected");
  }

  function explainDetection(observerId, targetId) {
    const o = unitById(observerId), t = unitById(targetId);
    if (!o || !t || !o.alive || !t.alive) return null;
    if (fogEnabled && t.side !== o.side && !contactVisible(o.side, t.id)) return null;
    const res = detectionPair(o, t, S.turn);
    res.detectedBy = sideUnits(o.side).filter((q) => detectionPair(q, t, S.turn).detected).map((q) => q.id);
    res.detectedBySide = res.detectedBy.length > 0;
    return res;
  }

  /**
   * Предпросмотр огня для интерфейса (с учётом тумана войны стороны стрелка).
   * target: { unitId } или { x, y }. optsOrWeaponId: строка weaponId или { weaponId?, side?, shooterMoved?, targetMoved?, isPrep? }.
   * Возвращает null, если цель — необнаруженный противник (без утечки тумана).
   */
  function previewFireMethod(shooterId, target, optsOrWeaponId = null) {
    const shooter = unitById(shooterId);
    if (!shooter || !shooter.alive) return null;
    const o = typeof optsOrWeaponId === "string" ? { weaponId: optsOrWeaponId } : (optsOrWeaponId || {});
    const viewSide = o.side || shooter.side;
    if (fogEnabled && shooter.side !== viewSide) return null;
    if (target && target.unitId) {
      const tu = unitById(target.unitId);
      if (!tu || !tu.alive) return null;
      if (fogEnabled && tu.side !== viewSide && !contactVisible(viewSide, tu.id)) return null;
    }
    const bd = evaluateFire(shooter, target, o.weaponId || null, S.turn, {
      side: viewSide,
      isPrep: !!o.isPrep,
      shooterMoved: o.shooterMoved,
      targetMoved: o.targetMoved,
      forPreview: true,
    });
    if (!bd) return null;
    const out = clone(bd);
    delete out.pHitRaw;
    delete out.pPenetrateRaw;
    return out;
  }

  function visibleMaskFor(side) {
    const turn = S.turn;
    const mask = new Uint8Array(W * H);
    const wl = weatherLimit(turn);
    const lightK = VP.lightK[wl.light] !== undefined ? VP.lightK[wl.light] : 1;
    const suppSightPenalty = !(combatRules && combatRules.suppressedSightPenalty === false) && !(moraleRules && moraleRules.suppressedSightPenalty === false);
    for (const o of sideUnits(side)) {
      const obsK = (suppSightPenalty && o.suppressed) ? VP.suppressedObserverK : 1;
      const R = Math.min((o.sight || 0) * lightK * obsK, wl.W);
      const sec = sectorOf(o);
      const reach = Math.min(Math.max(R * sec.insideK, R * sec.outsideK, VP.closeRange), wl.W);
      const radY = Math.ceil(reach + 1e-9) + 1;
      const radX = Math.ceil(reach / 0.866 + 1e-9) + 1;
      const y0 = Math.max(0, o.y - radY), y1 = Math.min(H - 1, o.y + radY);
      const x0 = Math.max(0, o.x - radX), x1 = Math.min(W - 1, o.x + radX);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const k = y * W + x;
        if (mask[k]) continue;
        const d = hexDistTiles(o.x, o.y, x, y);
        if (d > wl.W + 1e-9) continue;
        if (d === 0) { mask[k] = 1; continue; }
        const az = azimuth(o.x, o.y, x, y);
        const inside = angleDiff(az, sec.azimuth) <= sec.width / 2 + 1e-9;
        const Reff = Math.min(R * (inside ? sec.insideK : sec.outsideK), wl.W);
        const inRange = d <= Reff + 1e-9 || (inside && d <= VP.closeRange + 1e-9);
        if (!inRange) continue;
        if (!V.losBlocked(o.x, o.y, x, y)) mask[k] = 1;
      }
    }
    return mask;
  }

  function maskToCells(mask) {
    const out = [];
    for (let k = 0; k < mask.length; k++) if (mask[k]) out.push([k % W, Math.floor(k / W)]);
    return out;
  }

  function visibleCellsFor(side) {
    if (!SIDES.includes(side)) return [];
    return maskToCells(visibleMaskFor(side));
  }

  function visibleCellsMaskFor(side) {
    if (!SIDES.includes(side)) return new Uint8Array(W * H);
    return visibleMaskFor(side);
  }

  // ---------- состояние и вид ----------
  function getState() {
    return clone({
      schema: "hostomel-state-v1",
      mode: S.mode, humanSides: S.humanSides, turn: S.turn, maxTurns, phase: S.phase,
      planningSide: S.planningSide, handoverNext: S.handoverNext,
      units: S.units, orders: S.orders, standingOrders: S.standingOrders, result: S.result,
      seed, rngState: rng.getState(), ground: nd.ground,
      lastSteps: S.lastSteps || [], lastHalted: S.lastHalted || [],
      contacts: S.contacts,
      istar: clone(S.istar),
      runwayControl: S.runwayControl || null,
      victory: clone(S.victory),
      victoryScore: getVictoryScore(),
      fortifications: S.fortifications || {},
      minefields: S.minefields || {},
      buildingDamage: S.buildingDamage || {},
      log: S.log,
    });
  }

  function viewFor(side) {
    const turn = S.turn;
    const units = [];
    for (const u of S.units) {
      if (!u.alive) continue;
      if (u.side === side || !fogEnabled) {
        const sec = sectorOf(u);
        const isOwn = u.side === side;
        units.push(Object.assign(clone(u), {
          facing: Math.round(u.facing * 10) / 10,
          sector: { azimuth: Math.round(sec.azimuth * 10) / 10, width: sec.width, mode: sec.mode },
          moraleState: MORALE_STATE_RU[u.moraleState] || MORALE_STATE_RU.steady,
          moraleStateCode: u.moraleState || "steady",
          suppression: u.suppression,
          supply: isOwn ? clone(u.supply) : null,
          condition: isOwn ? clone(u.condition) : null,
          carryLoad: isOwn ? calcCarryLoad(u, WI, nd.rules) : null,
          conditionPenalties: isOwn ? conditionPenalties(u.condition, nd.rules) : null,
          rootUnitId: u.rootUnitId || u.id,
          parentUnitId: u.parentUnitId || null,
          splitRole: u.splitRole || null,
          weaponIcon: u.weaponIcon || inferWeaponIcon(u),
          xp: isOwn ? (u.xp || 0) : null,
          firePrep: isOwn ? clone(S.standingOrders[side][u.id] || null) : null,
          lastKnown: false, contact: null,
        }));
      }
    }
    const markers = [];
    if (fogEnabled) {
      for (const c of Object.values(S.contacts[side] || {})) {
        const t = unitById(c.targetId);
        if (!t || !t.alive) continue;
        if (c.status === "detected") {
          units.push({
            id: t.id, side: t.side, type: t.type, name: t.name, symbol: t.symbol, echelon: t.echelon, mobility: t.mobility,
            x: t.x, y: t.y, alive: true,
            moraleState: MORALE_STATE_RU[t.moraleState] || MORALE_STATE_RU.steady,
            moraleStateCode: t.moraleState || "steady",
            rootUnitId: t.rootUnitId || t.id,
            splitRole: t.splitRole || null,
            weaponIcon: t.weaponIcon || inferWeaponIcon(t),
            lastKnown: false, contact: "detected", detectedBy: (c.by || []).slice(),
          });
        } else if (c.status === "lost") {
          markers.push({
            id: t.id, side: t.side, type: t.type, name: t.name, symbol: t.symbol, echelon: t.echelon, mobility: t.mobility,
            x: c.x, y: c.y, lastKnown: true, contact: "lost", contactAge: c.age, lostTurn: c.lostTurn,
          });
        }
      }
    } else {
      for (const u of S.units) if (u.alive && u.side !== side && !units.some((q) => q.id === u.id)) units.push(Object.assign(clone(u), { lastKnown: false }));
    }
    return {
      schema: "hostomel-view-v1",
      side, turn, maxTurns, phase: S.phase, mode: S.mode, seed,
      scenarioTitle: scenarioTitle(), scenarioShortTitle: scenarioShortTitle(),
      objectiveLabel: objectiveLabel(), objectiveZoneName: objectiveZoneName(),
      planningSide: S.planningSide, handoverNext: S.handoverNext,
      units, contacts: markers,
      visibleCells: fogEnabled ? visibleCellsFor(side) : null,
      visibleMask: fogEnabled ? visibleMaskFor(side) : null,
      orders: clone(S.orders[side] || {}),
      standingOrders: clone(S.standingOrders[side] || {}),
      result: clone(S.result),
      weather: weatherForTurn(turn),
      ground: nd.ground,
      fogOfWar: fogEnabled,
      fireSupport: getFireSupportView(S, side),
      engineering: getEngineeringView(S, side, fogEnabled),
      victoryScore: getVictoryScore(),
      // Этап 1 ISTAR: только доставленные контакты своей стороны.
      deliveredContacts: S.istar ? getDeliveredContacts(S.istar, side) : [],
      istarMatrix: S.istarMatrices && S.istarMatrices[side] ? clone(S.istarMatrices[side]) : null,
      // Этап 2 ISTAR: уведомления командиру (признак обнаружен / задача просрочена).
      istarNotifications: S.istarNotifications && Array.isArray(S.istarNotifications[side]) ? clone(S.istarNotifications[side]) : [],
    };
  }

  function weatherForTurn(turn) {
    const w = nd.weather;
    if (!w) return null;
    if (w.mode === "static") return clone(w.conditions || null);
    const turns = w.turns || [];
    let cur = null;
    for (const t of turns) if (t.turn <= turn) cur = t;
    if (!cur) return null;
    const c = w.mode === "static" ? (w.conditions || {}) : (cur.conditions || {});
    return Object.assign(clone(c), { localTime: cur.localTime, light: cur.light || w.light || "day" });
  }

  // ---------- сохранение и перенос квадратных сохранений (formats.md 11.6) ----------
  let currentSeed = seed;
  let migratedBase = null; // { startTurn, units } если партия перенесена с квадратной сетки

  function gridMeta() {
    return {
      type: "hex",
      orientation: "flat",
      offset: "odd-q",
      coords: "offset",
      metersBetweenCenters: nd.metersPerTile,
      columns: W,
      rows: H,
    };
  }

  function findNearestFreeHex(u, startX, startY, occupiedKeys, requirePassable) {
    const sk = M.key(startX, startY);
    if (!occupiedKeys.has(sk) && (!requirePassable || M.cellProps(u, startX, startY).passable)) {
      return [startX, startY];
    }
    const visited = new Set([sk]);
    const queue = [[startX, startY]];
    let qi = 0;
    while (qi < queue.length) {
      const [cx, cy] = queue[qi++];
      for (const [nx, ny] of hexNeighbors(cx, cy)) {
        if (!M.inBounds(nx, ny)) continue;
        const k = M.key(nx, ny);
        if (visited.has(k)) continue;
        visited.add(k);
        if (!occupiedKeys.has(k) && (!requirePassable || M.cellProps(u, nx, ny).passable)) {
          return [nx, ny];
        }
        queue.push([nx, ny]);
      }
    }
    return null;
  }

  function save() {
    const out = {
      schema: "hostomel-save-v2",
      grid: gridMeta(),
      createdAt: new Date().toISOString(),
      dataVersions: clone(nd.versions),
      mode: S.mode,
      seed: currentSeed,
      initialUnits: clone(initialUnits),
      turns: S.turns.map((t) => ({
        turn: t.turn,
        orders: clone(t.orders),
        standingChanges: clone(t.standingChanges || { rf: [], zsu: [] }),
        events: clone(t.events),
      })),
      state: getState(),
      pendingOrders: clone(S.orders),
      pendingStandingChanges: clone(S.turnStandingChanges),
      standingOrders: clone(S.standingOrders),
      ground: nd.ground,
    };
    if (migratedBase) {
      out.migratedBase = clone(migratedBase);
    }
    return out;
  }

  function migrateSquareSave(saveObj) {
    startMatch(saveObj.mode || "hotseat");
    if (typeof saveObj.seed === "number") {
      currentSeed = saveObj.seed >>> 0;
      rng = createRng(currentSeed);
    }
    const srcUnits = (saveObj.state && Array.isArray(saveObj.state.units))
      ? saveObj.state.units
      : (Array.isArray(saveObj.initialUnits) ? saveObj.initialUnits : []);
    const srcById = new Map(srcUnits.map((u) => [u.id, u]));

    const occBySide = { rf: new Set(), zsu: new Set() };
    for (const u of S.units) {
      const su = srcById.get(u.id);
      if (su) {
        const [hxRaw, hyRaw] = squareToHex(su.x, su.y);
        let hx = clamp(hxRaw, 0, W - 1);
        let hy = clamp(hyRaw, 0, H - 1);
        u.alive = su.alive !== false;
        if (typeof su.health === "number") u.health = su.health;
        if (typeof su.maxHealth === "number") u.maxHealth = su.maxHealth;
        if (typeof su.morale === "number") u.morale = su.morale;
        if (typeof su.suppression === "number") u.suppression = su.suppression;
        if (typeof su.moraleState === "string") u.moraleState = su.moraleState;
        if (typeof su.suppressed === "boolean") u.suppressed = su.suppressed;
        if (typeof su.dugIn === "boolean") u.dugIn = su.dugIn;
        if (typeof su.lightWounded === "number") u.lightWounded = Math.max(0, su.lightWounded);
        if (su.casualtyBreakdown && typeof su.casualtyBreakdown === "object") u.casualtyBreakdown = clone(su.casualtyBreakdown);
        if (typeof su.facing === "number") u.facing = ((su.facing % 360) + 360) % 360;
        if (su.composition) u.composition = clone(su.composition);
        if (u.alive) {
          const sideOcc = occBySide[u.side] || (occBySide[u.side] = new Set());
          if (sideOcc.has(M.key(hx, hy))) {
            const shifted = findNearestFreeHex(u, hx, hy, sideOcc, true)
              || findNearestFreeHex(u, hx, hy, sideOcc, false);
            if (shifted) { hx = shifted[0]; hy = shifted[1]; }
          }
          sideOcc.add(M.key(hx, hy));
        }
        u.x = hx;
        u.y = hy;
      }
      u.movedThisTurn = null;
      u.observe = null;
      u.firedThisTurn = false;
      u.underFireThisTurn = false;
    }

    S.turn = (saveObj.state && typeof saveObj.state.turn === "number")
      ? saveObj.state.turn
      : ((Array.isArray(saveObj.turns) ? saveObj.turns.length : 0) + 1);
    S.phase = (saveObj.state && saveObj.state.phase) || "plan";
    S.planningSide = (saveObj.state && saveObj.state.planningSide) || S.humanSides[0];
    S.handoverNext = (saveObj.state && saveObj.state.handoverNext) || null;
    S.result = (saveObj.state && saveObj.state.result) ? clone(saveObj.state.result) : null;
    S.orders = { rf: {}, zsu: {} };
    S.standingOrders = { rf: {}, zsu: {} };
    S.turnStandingChanges = { rf: [], zsu: [] };
    S.turns = [];
    S.log = [];
    S.seq = 0;
    S.contacts = { rf: {}, zsu: {} };
    updateContacts(S.turn, [], { initial: true });
    feedIstar(S.turn, { initial: true });

    migratedBase = {
      startTurn: S.turn,
      units: clone(S.units),
    };

    return {
      ok: true,
      migrated: true,
      message: "Сохранение сделано на квадратной сетке. Позиции отрядов перенесены на гексы, приказы сброшены. Отдайте приказы заново.",
    };
  }

  function load(saveObj) {
    if (!saveObj || (saveObj.schema !== "hostomel-save-v2" && saveObj.schema !== "hostomel-save-v1")) {
      return { ok: false, reason: "неверный формат сохранения" };
    }
    const isOldSquare = saveObj.schema === "hostomel-save-v1" || !saveObj.grid || saveObj.grid.type !== "hex";
    if (isOldSquare) {
      return migrateSquareSave(saveObj);
    }

    startMatch(saveObj.mode || "hotseat");
    if (typeof saveObj.seed === "number") {
      currentSeed = saveObj.seed >>> 0;
      rng = createRng(currentSeed);
    }
    migratedBase = saveObj.migratedBase ? clone(saveObj.migratedBase) : null;
    if (migratedBase) {
      S.units = clone(migratedBase.units);
      S.turn = migratedBase.startTurn;
      S.contacts = { rf: {}, zsu: {} };
      updateContacts(S.turn, [], { initial: true });
    feedIstar(S.turn, { initial: true });
    }

    for (const t of saveObj.turns || []) {
      for (const side of SIDES) {
        const sc = (t.standingChanges && t.standingChanges[side]) || [];
        for (const fp of sc) planOrder(fp);
        const os = (t.orders && t.orders[side]) || {};
        issueOrders(side, Object.values(os));
      }
      resolveTurn();
    }
    if (saveObj.pendingStandingChanges) {
      for (const side of SIDES) for (const fp of (saveObj.pendingStandingChanges[side] || [])) planOrder(fp);
    }
    if (saveObj.pendingOrders) {
      for (const side of SIDES) issueOrders(side, Object.values(saveObj.pendingOrders[side] || {}));
    }
    if (saveObj.state) {
      S.phase = saveObj.state.phase;
      S.planningSide = saveObj.state.planningSide;
      S.handoverNext = saveObj.state.handoverNext;
      if (saveObj.state.fortifications && typeof saveObj.state.fortifications === "object") S.fortifications = clone(saveObj.state.fortifications);
      if (saveObj.state.minefields && typeof saveObj.state.minefields === "object") S.minefields = clone(saveObj.state.minefields);
      if (saveObj.state.buildingDamage && typeof saveObj.state.buildingDamage === "object") S.buildingDamage = clone(saveObj.state.buildingDamage);
      const mismatch = saveObj.state.units.filter((su) => {
        const u = unitById(su.id);
        if (!u || u.x !== su.x || u.y !== su.y || u.alive !== su.alive) return true;
        if (typeof su.suppression === "number" && Math.abs(u.suppression - su.suppression) > 1e-6) return true;
        if (typeof su.morale === "number" && Math.abs(u.morale - su.morale) > 1e-6) return true;
        if (su.composition && su.composition.personnel && typeof su.composition.personnel.current === "number") {
          const uc = u.composition && u.composition.personnel && u.composition.personnel.current;
          if (uc !== su.composition.personnel.current) return true;
        }
        return false;
      });
      if (mismatch.length) return { ok: false, reason: "повтор не совпал с сохранённым состоянием", mismatch: mismatch.map((m) => m.id) };
    }
    return { ok: true, migrated: false };
  }

  function requestFireSupport(side, req) {
    if (S.phase === "end") return { ok: false, reason: "Бой уже завершён." };
    if (S.phase !== "plan") return { ok: false, reason: "Запрос ОВгП возможен только в фазе планирования." };
    if (!SIDES.includes(side)) return { ok: false, reason: "Неизвестная сторона." };
    return requestJfsInternal(S, side, req, {
      rules: (data && data.jfsRules) || DEFAULT_JFS_RULES,
      W, H,
      gameRules: nd.rules,
      weather: weatherForTurn(S.turn),
      logEvent,
    });
  }

  function setFireSupportQuota(side, quota) {
    if (!SIDES.includes(side)) return 0;
    return setSideFireSupportQuota(S, side, quota);
  }

  const game = {
    startMatch, issueOrders, planOrder, cancelOrder, cancelFirePrep,
    requestFireSupport, setFireSupportQuota,
    checkFriendlySafety: (side, x, y, effectId, o = {}) => {
      const effs = getJfsEffects((data && data.jfsRules) || DEFAULT_JFS_RULES);
      const eff = effs.find((e) => e.id === effectId);
      return checkJfsSafety(S, side, x, y, eff, Object.assign({ rules: (data && data.jfsRules) || DEFAULT_JFS_RULES, gameRules: nd.rules }, o));
    },
    displaceArtillery: (side, batteryId, posKey) => displaceJfsArtillery(S, side, batteryId, posKey),
    placeMinefield: (spec) => placeMinefieldInternal(S, spec),
    setFortification: (q, r, level, side) => setHexFortification(S, q, r, level, side),
    toggleMinefield: (q, r, side, armed) => toggleControllableMinefield(S, q, r, side, armed),
    degradeHexCover: (q, r, caliberMm, hits) => degradeHexCoverInternal(S, q, r, caliberMm, hits),
    getEngineeringView: (side) => getEngineeringView(S, side, fogEnabled),
    getJfsEffects: () => getJfsEffects((data && data.jfsRules) || DEFAULT_JFS_RULES),
    reachable, previewPath, pathVia, explainMove,
    endPlanning, continueHandover, resolveTurn, checkVictory, getState, viewFor, save, load,
    getVictoryScore,
    canRequestFireSupportOnContact: (side, contactId) => (S.istar ? canRequestFireSupportOnContact(S.istar, side, contactId) : false),
    setIstarMatrix: (side, matrix) => { if (SIDES.includes(side)) { S.istarMatrices[side] = matrix ? clone(matrix) : null; } return true; },
    explainDetection, previewFire: previewFireMethod,
    splitUnit, mergeUnits, dropUnitCargo, exportCarryOver,
    visibleCellsFor, visibleCellsMaskFor,
    getVisibilityParams() { return clone(VP); },
    getDataInfo() {
      return { turns: maxTurns, ground: nd.ground, turnMinutes: nd.turnMinutes, metersPerTile: nd.metersPerTile, movement: clone(nd.movement), warnings: nd.warnings.slice(), versions: clone(nd.versions), hasCells: !!nd.cells, hasWeapons: !!nd.weapons, scenarioId: (data && data.scenario && data.scenario.id) || null, scenarioTitle: scenarioTitle(), scenarioShortTitle: scenarioShortTitle(), objectiveLabel: objectiveLabel(), objectiveZoneName: objectiveZoneName(), objectiveCells: clone(runwayCells()) };
    },
    getEventLog() { return clone(S.log); },
    getEventLogFor(side) {
      if (!SIDES.includes(side)) return [];
      return clone(S.log.filter((e) => !Array.isArray(e.visibleTo) || e.visibleTo.includes(side)));
    },
  };
  return game;
}

/**
 * Чистая функция предпросмотра огня по снимку состояния (getState() или viewFor(side)) и данным игры.
 * Не изменяет состояние и соблюдает туман войны стороны стрелка (не раскрывает необнаруженные отряды).
 */
export function previewFire(state, data, shooterId, target, opts = {}) {
  if (!state || !data) return null;
  const nd = normalizeData(data);
  const VP = buildVisibilityParams(nd.rules, opts.visibility);
  const V = createVisibility(nd, VP);
  const WI = buildWeaponsIndex(nd.weapons);
  const combatRules = (nd.rules && nd.rules.combat) || null;
  const moraleRules = moraleRulesOf(nd.rules);
  if (!WI.hitModel || !WI.coverMatrix || !combatRules) return null;

  const fog = opts.fogOfWar !== undefined ? opts.fogOfWar : (state.fogOfWar !== false);
  const units = Array.isArray(state.units) ? state.units : [];
  const shooter = units.find((u) => u.id === shooterId && u.alive);
  if (!shooter) return null;
  const viewSide = opts.side || state.side || shooter.side;
  if (fog && shooter.side !== viewSide) return null;

  const isDetected = (tid) => {
    if (!fog) return true;
    if (state.contacts && !Array.isArray(state.contacts)) {
      const c = state.contacts[viewSide] && state.contacts[viewSide][tid];
      return !!(c && c.status === "detected");
    }
    return units.some((u) => u.id === tid && u.alive && u.contact === "detected");
  };

  let targetUnit = null;
  let targetPos = null;
  let isLostMarker = false;
  if (target && target.unitId) {
    targetUnit = units.find((u) => u.id === target.unitId && u.alive) || null;
    if (!targetUnit) return null;
    if (fog && targetUnit.side !== viewSide && !isDetected(targetUnit.id)) return null;
    targetPos = [targetUnit.x, targetUnit.y];
  } else if (target && typeof target.x === "number" && typeof target.y === "number") {
    targetPos = [target.x, target.y];
    const atCell = units.find((u) => u.alive && u.side !== viewSide && u.x === targetPos[0] && u.y === targetPos[1]) || null;
    if (atCell && (!fog || isDetected(atCell.id))) targetUnit = atCell;
    else {
      // маркер потерянного контакта в этой клетке (иначе — просто клетка, без штрафа ×0,5)
      const mk = state.contacts && !Array.isArray(state.contacts) ? Object.values(state.contacts[viewSide] || {}) : (state.contacts || []);
      isLostMarker = mk.some((c) => c && ((c.status || c.contact) === "lost") && c.x === targetPos[0] && c.y === targetPos[1]);
    }
  } else {
    return null;
  }

  const targetCell = V.cellAt(targetPos[0], targetPos[1]);
  const losBlocked = V.losBlocked(shooter.x, shooter.y, targetPos[0], targetPos[1]);
  const shooterState = shooter.moraleStateCode || shooter.moraleState || "steady";
  const targetState = targetUnit ? (targetUnit.moraleStateCode || targetUnit.moraleState || "steady") : "steady";

  const sel = selectWeaponForFire({
    shooter,
    target: targetUnit,
    weaponId: opts.weaponId || null,
    evaluate: (uw) => computeFireBreakdown({
      shooter, target: targetUnit, targetPos, targetCell,
      unitWeapon: uw, weaponsIdx: WI, combatRules, moraleRules, rules: nd.rules,
      targetContext: targetPostureContext(targetUnit),
      metersPerTile: nd.metersPerTile, losBlocked,
      detectionP: opts.detectionP !== undefined ? opts.detectionP : 1,
      isLostMarker, isPrep: !!opts.isPrep,
      shooterMoved: !!opts.shooterMoved, targetMoved: !!opts.targetMoved,
      shooterState, targetState,
    }),
  });
  if (!sel.chosen || !sel.breakdown) {
    return { ok: false, reason: "noWeapon", availableWeapons: sel.availableWeapons };
  }
  const out = clone(sel.breakdown);
  delete out.pHitRaw;
  delete out.pPenetrateRaw;
  out.availableWeapons = sel.availableWeapons;
  if (target && !target.unitId && !out.isIndirect) {
    out.ok = false;
    out.reason = "noWeapon";
    out.pHit = 0;
  }
  return out;
}
