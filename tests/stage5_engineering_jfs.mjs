// tests/stage5_engineering_jfs.mjs — Детерминированные тесты инженерного слоя, обновлённого ОВгП и боевых потенциалов MDMP/кампании.
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame, createRng,
  FORTIFICATION_LEVELS, initEngineering, getFortification, setFortification,
  getHexDefenseMultiplier, advanceDigging, degradeHexCover,
  placeMinefield, advanceMineLaying, toggleControllableMinefield,
  detectMinefield, advanceBreaching, commandDetonateMinefield,
  triggerMinefieldOnEntry, processEngineeringTurnEnd,
  initFireSupport, setSideFireSupportQuota, requestFireSupport, resolveFireSupportTurn,
  checkFriendlySafety, buildSmokeScreenHexes, displaceArtillery,
  COMBAT_POTENTIALS, SECTOR_ENGINEERING_MULT, CRITICAL_LOSS_THRESHOLDS,
  calcForceCombatPotential, evaluateForceRatio, evaluateCriticalLossStatus,
  getSectorReadinessSummary,
} from "../engine/index.js";
import { createCampaignState } from "../engine/campaign.js";
import { createMdmpSession, runWargame } from "../engine/mdmp.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const readJson = (p) => JSON.parse(readFileSync(resolve(root, p), "utf8"));

const data = {
  scenario: readJson("data/scenario_hex.json"),
  map: readJson("data/map_hex.json"),
  terrain: readJson("data/terrain.json"),
  rules: readJson("data/rules.json"),
  cells: readJson("data/cells_hex.json"),
  unitTypes: readJson("data/unit_types.json"),
  weather: readJson("data/weather.json"),
  weapons: readJson("data/weapons.json"),
  jfsRules: readJson("data/fire_support/jfs_rules.json"),
};

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.error("FAIL:", msg); }
}

// =========================================================================
// 1. Фортификация, окапывание, множитель защиты и разрушение укрытий 122/152 мм
// =========================================================================
{
  const state = { turn: 1, units: [] };
  initEngineering(state);

  assert(FORTIFICATION_LEVELS.unprepared.defenseMult === 1.0, "unprepared defenseMult = 1.0");
  assert(FORTIFICATION_LEVELS.hasty.defenseMult === 1.3, "hasty defenseMult = 1.3");
  assert(FORTIFICATION_LEVELS.prepared.defenseMult === 1.7, "prepared defenseMult = 1.7");
  assert(FORTIFICATION_LEVELS.fortified.defenseMult === 2.5, "fortified defenseMult = 2.5");

  const inf = { id: "inf1", side: "zsu", type: "infantry", x: 10, y: 10, alive: true, dugIn: false };
  // Пехота повышает уровень за 3 хода
  let r1 = advanceDigging(state, inf, 1);
  let r2 = advanceDigging(state, inf, 2);
  let r3 = advanceDigging(state, inf, 3);
  assert(!r1.promoted && !r2.promoted && r3.promoted && r3.toLevel === "hasty", "infantry reaches hasty in 3 turns");
  assert(inf.dugIn === true, "infantry marked dugIn after promotion");
  assert(getHexDefenseMultiplier(state, 10, 10).fortMult === 1.3, "hasty hex defense mult is 1.3");
  assert(getHexDefenseMultiplier(state, 10, 10).effectiveHitMult < 1.0, "hasty hex reduces incoming hit mult");

  // Инженерная техника повышает уровень за 1 ход
  const engVeh = { id: "imr1", side: "zsu", type: "engineer", role: "engineer_vehicle", x: 10, y: 10, alive: true, dugIn: false };
  const r4 = advanceDigging(state, engVeh, 4);
  const r5 = advanceDigging(state, engVeh, 5);
  assert(r4.promoted && r4.toLevel === "prepared", "engineer vehicle promotes hasty -> prepared in 1 turn");
  assert(r5.promoted && r5.toLevel === "fortified", "engineer vehicle promotes prepared -> fortified in 1 turn");
  assert(getHexDefenseMultiplier(state, 10, 10).fortMult === 2.5, "fortified hex defense mult is 2.5");

  // Разрушение укрытий: < 122 мм не разрушает каменные здания; >= 122 мм разрушает каменные; >= 152 мм разрушает подвалы и снижает фортификацию
  const d82 = degradeHexCover(state, 10, 10, 82, 1);
  assert(!d82.degraded, "82 mm mortar does not degrade stone building cover");
  const d122 = degradeHexCover(state, 10, 10, 122, 1);
  assert(d122.degraded && d122.affectsStone && !d122.affectsBasement && d122.coverPenalty > 0, "122 mm degrades stone buildings but not basements");
  const hitMultAfter122 = getHexDefenseMultiplier(state, 10, 10).effectiveHitMult;
  const d152a = degradeHexCover(state, 10, 10, 152, 1);
  const d152b = degradeHexCover(state, 10, 10, 152, 1);
  assert(d152a.affectsBasement && d152b.fortDemoted && d152b.newFortLevel === "prepared", "152 mm degrades basements and demotes fortified -> prepared after 2 hits");
  assert(getHexDefenseMultiplier(state, 10, 10).effectiveHitMult > hitMultAfter122, "degraded basement increases incoming hit mult");
}

// =========================================================================
// 2. Минные поля: ПТ/ПП/смешанные, управляемые, подрыв по команде <=15 гексов, разведка и разминирование
// =========================================================================
{
  const state = { turn: 1, units: [] };
  initEngineering(state);
  const rng = createRng(42);

  // 2a. ПТ мина против техники (на марше с десантом -> бросок потерь из шага 4)
  placeMinefield(state, { q: 20, r: 20, side: "zsu", type: "at", armed: true });
  const mech = {
    id: "rf_bmd", side: "rf", type: "vdv", x: 20, y: 20, alive: true,
    morale: 100, suppression: 0, moraleState: "steady", lightWounded: 0,
    composition: {
      personnel: { authorized: 14, current: 14 },
      equipment: [{ id: "bmd", present: 2 }],
    },
  };
  let atTriggered = false;
  for (let i = 0; i < 6 && !atTriggered; i++) {
    const res = triggerMinefieldOnEntry(state, mech, 20, 20, rng, data.rules, { onMarch: true });
    if (res.triggered && res.vehicleHit) atTriggered = true;
  }
  assert(atTriggered, "AT minefield triggers against armored vehicle");
  assert(state.minefields["20,20"].detectedBy.rf === true, "AT minefield auto-detected by entering side");

  // 2b. ПП мина против спешенной пехоты
  placeMinefield(state, { q: 21, r: 20, side: "zsu", type: "ap", armed: true });
  const foot = {
    id: "rf_inf", side: "rf", type: "infantry", x: 21, y: 20, alive: true,
    morale: 100, suppression: 0, moraleState: "steady",
    composition: { personnel: { authorized: 10, current: 10 }, equipment: [] },
  };
  const apRes = triggerMinefieldOnEntry(state, foot, 21, 20, rng, data.rules);
  assert(apRes.triggered && apRes.infantryCasualties > 0 && apRes.haltMovement, "AP minefield causes infantry casualties and halts movement");
  assert(foot.suppression >= 40, "AP minefield inflicts heavy suppression");

  // 2c. Управляемое минное поле: в безопасном режиме свои проходят свободно, в боевом — срабатывает
  placeMinefield(state, { q: 22, r: 20, side: "zsu", type: "controllable", armed: true });
  const togOff = toggleControllableMinefield(state, 22, 20, "zsu", false);
  assert(togOff.ok && togOff.armed === false, "owner toggles controllable minefield to safe mode");
  const zsuOwn = {
    id: "zsu_inf", side: "zsu", type: "infantry", x: 22, y: 20, alive: true,
    morale: 100, suppression: 0, moraleState: "steady",
    composition: { personnel: { authorized: 9, current: 9 }, equipment: [] },
  };
  const safePass = triggerMinefieldOnEntry(state, zsuOwn, 22, 20, rng, data.rules);
  assert(!safePass.triggered && safePass.reason === "safe_mode", "friendly unit passes freely through unarmed controllable minefield");
  const togOn = toggleControllableMinefield(state, 22, 20, "zsu", true);
  assert(togOn.ok && togOn.armed === true, "owner re-arms controllable minefield");
  const enemyOnCtrl = {
    id: "rf_inf2", side: "rf", type: "infantry", x: 22, y: 20, alive: true,
    morale: 100, suppression: 0, moraleState: "steady",
    composition: { personnel: { authorized: 9, current: 9 }, equipment: [] },
  };
  const armedHit = triggerMinefieldOnEntry(state, enemyOnCtrl, 22, 20, rng, data.rules);
  assert(armedHit.triggered && armedHit.infantryCasualties > 0, "re-armed controllable minefield triggers on entry");

  // 2d. Подрыв по команде в прямой видимости до 15 гексов (и отказ > 15 гексов)
  state.units.push(enemyOnCtrl);
  const obsNear = { id: "zsu_obs_near", side: "zsu", x: 30, y: 20, alive: true };
  const obsFar = { id: "zsu_obs_far", side: "zsu", x: 45, y: 20, alive: true };
  const detFar = commandDetonateMinefield(state, 22, 20, "zsu", obsFar, rng, { hasLos: () => true });
  assert(!detFar.ok, "command detonation rejected beyond 15 hexes");
  const detNoLos = commandDetonateMinefield(state, 22, 20, "zsu", obsNear, rng, { hasLos: () => false });
  assert(!detNoLos.ok, "command detonation rejected without LOS");
  const detOk = commandDetonateMinefield(state, 22, 20, "zsu", obsNear, rng, { hasLos: () => true });
  assert(detOk.ok && detOk.totalCasualties > 0, "command detonation succeeds within 15 hexes with LOS");

  // 2e. Разведка и проходы (manual: 3 хода, roller: 1 ход, line_charge: 3+1 или 1 при prepped)
  placeMinefield(state, { q: 25, r: 20, side: "rf", type: "mixed", armed: true });
  const det = detectMinefield(state, 25, 20, "zsu");
  assert(det.detected && det.newlyDetected, "recon detects enemy minefield");

  const sapper = { id: "sap1", side: "zsu", type: "engineer", x: 25, y: 20, alive: true };
  const bm1 = advanceBreaching(state, sapper, 25, 20, "manual", 1);
  const bm2 = advanceBreaching(state, sapper, 25, 20, "manual", 2);
  const bm3 = advanceBreaching(state, sapper, 25, 20, "manual", 3);
  assert(!bm1.completed && !bm2.completed && bm3.completed, "manual breaching takes 3 turns");
  const passBreached = triggerMinefieldOnEntry(state, zsuOwn, 25, 20, rng, data.rules);
  assert(!passBreached.triggered && passBreached.reason === "breached", "breached minefield is safe to pass");

  placeMinefield(state, { q: 26, r: 20, side: "rf", type: "at", armed: true });
  const brRoller = advanceBreaching(state, sapper, 26, 20, "roller", 1);
  assert(brRoller.completed, "mine roller breaches in 1 turn");

  placeMinefield(state, { q: 27, r: 20, side: "rf", type: "mixed", armed: true });
  const brLcPrepped = advanceBreaching(state, sapper, 27, 20, "line_charge", 1, undefined, { prepped: true });
  assert(brLcPrepped.completed, "prepped line_charge breaches 1 hex in 1 turn");

  // 2f. Установка мин: вручную (4 хода) vs заградитель (1 ход) + самоликвидация
  const layInf = { id: "inf_lay", side: "zsu", type: "infantry", x: 30, y: 30, alive: true };
  const ml1 = advanceMineLaying(state, layInf, { q: 30, r: 30, type: "at" }, 1);
  const ml2 = advanceMineLaying(state, layInf, { q: 30, r: 30, type: "at" }, 2);
  const ml3 = advanceMineLaying(state, layInf, { q: 30, r: 30, type: "at" }, 3);
  const ml4 = advanceMineLaying(state, layInf, { q: 30, r: 30, type: "at" }, 4);
  assert(!ml1.completed && !ml3.completed && ml4.completed, "manual mine laying completes in 4 turns");

  const minelayer = { id: "gmz1", side: "zsu", role: "minelayer", x: 31, y: 30, alive: true };
  const mlFast = advanceMineLaying(state, minelayer, { q: 31, r: 30, type: "mixed", selfDestructTurn: 5 }, 1);
  assert(mlFast.completed, "minelayer platoon lays minefield in 1 turn");
  const expired = processEngineeringTurnEnd(state, 5);
  assert(expired.length === 1 && !state.minefields["31,30"], "selfDestructTurn removes expired minefield");
}

// =========================================================================
// 3. Обновлённый ОВгП: плановый vs пристрелка, безопасные удаления, дымы по ветру, контрбатарейка
// =========================================================================
{
  const state = {
    turn: 1,
    units: [
      { id: "zsu_open", side: "zsu", x: 50, y: 50, alive: true, dugIn: false, composition: { personnel: { current: 9 }, equipment: [] } },
      { id: "zsu_dugin", side: "zsu", x: 54, y: 50, alive: true, dugIn: true, composition: { personnel: { current: 9 }, equipment: [] } },
      { id: "rf_tgt1", side: "rf", x: 80, y: 50, alive: true, morale: 100, suppression: 0, moraleState: "steady", composition: { personnel: { current: 20 }, equipment: [] } },
      { id: "rf_tgt2", side: "rf", x: 90, y: 50, alive: true, morale: 100, suppression: 0, moraleState: "steady", composition: { personnel: { current: 20 }, equipment: [] } },
    ],
  };
  initEngineering(state);
  initFireSupport(state, { rules: data.jfsRules, quota: 10, fscmZones: [] });
  const rng = createRng(77);

  // 3a. Плановый огонь (0 ходов задержки) vs Пристрелка (+1 ход, ×1.35)
  const reqPlanned = requestFireSupport(state, "zsu", { effectId: "suppress", fireMode: "planned", x: 80, y: 50 }, { rules: data.jfsRules, W: 160, H: 100, gameRules: data.rules });
  const reqAdjusted = requestFireSupport(state, "zsu", { effectId: "suppress", fireMode: "adjusted", x: 90, y: 50 }, { rules: data.jfsRules, W: 160, H: 100, gameRules: data.rules });
  assert(reqPlanned.ok && reqPlanned.request.delayTurns === 0 && reqPlanned.request.executeTurn === 1, "planned fire resolves in same turn (delay 0)");
  assert(reqAdjusted.ok && reqAdjusted.request.delayTurns === 1 && reqAdjusted.request.executeTurn === 2, "adjusted fire has +1 turn delay");

  const execT1 = resolveFireSupportTurn(state, 1, null, rng, { rules: data.jfsRules, W: 160, H: 100 });
  assert(execT1.length === 1 && execT1[0].fireMode === "planned", "only planned fire executes on turn 1");
  const supAfterPlanned = state.units.find((u) => u.id === "rf_tgt1").suppression;

  const execT2 = resolveFireSupportTurn(state, 2, null, rng, { rules: data.jfsRules, W: 160, H: 100 });
  assert(execT2.length === 1 && execT2[0].fireMode === "adjusted" && execT2[0].suppressionMult === 1.35, "adjusted fire executes on turn 2 with ×1.35 multiplier");
  const supAfterAdjusted = state.units.find((u) => u.id === "rf_tgt2").suppression;
  assert(supAfterAdjusted > supAfterPlanned, "adjusted fire inflicts higher suppression than planned fire");
  assert(execT1[0].coverDegradation && execT1[0].coverDegradation.degraded, "122 mm artillery strike degrades building cover");

  // 3b. Реальные безопасные удаления: арт <=10 км (3/5), >10 км (5/7), авиация (бомбы 15–20, НАР 5–6, пушка 3–5)
  const effSup = data.jfsRules.effects.find((e) => e.id === "suppress");
  // zsu_open at (50,50), target at (54,50) -> dist 4: dangerClose for open (<5), safe for dugIn at (54,50)? Wait: check (46,50) dist 4 from zsu_open, dist 8 from zsu_dugin
  const safOpen4 = checkFriendlySafety(state, "zsu", 46, 50, effSup, { platform: "artillery", rangeKm: 8, rules: data.jfsRules, gameRules: data.rules });
  assert(safOpen4.dangerClose && safOpen4.safeDistOpen === 5 && safOpen4.safeDistDugIn === 3, "artillery <=10 km flags open friendlies at dist 4 (<5)");
  const safOpen5 = checkFriendlySafety(state, "zsu", 45, 50, effSup, { platform: "artillery", rangeKm: 8, rules: data.jfsRules, gameRules: data.rules });
  assert(!safOpen5.dangerClose, "artillery <=10 km safe at dist 5 from open friendlies");
  const safLong6 = checkFriendlySafety(state, "zsu", 44, 50, effSup, { platform: "artillery", rangeKm: 14, rules: data.jfsRules, gameRules: data.rules });
  assert(safLong6.dangerClose && safLong6.safeDistOpen === 7 && safLong6.safeDistDugIn === 5, "artillery >10 km uses 5/7 hex safety distances");
  const safDugIn3 = checkFriendlySafety(state, "zsu", 57, 50, effSup, { platform: "artillery", rangeKm: 8, rules: data.jfsRules, gameRules: data.rules });
  assert(!safDugIn3.dangerClose, "dug-in friendly at dist 3 is safe for <=10 km artillery");

  const safBomb16 = checkFriendlySafety(state, "zsu", 34, 50, effSup, { platform: "air_bomb", aircraftType: "plane", rules: data.jfsRules, gameRules: data.rules });
  assert(safBomb16.dangerClose && safBomb16.safeDistOpen === 20, "air_bomb plane flags friendlies at dist 16 (<20)");
  const safRocket5 = checkFriendlySafety(state, "zsu", 45, 50, effSup, { platform: "air_rocket", rules: data.jfsRules, gameRules: data.rules });
  assert(safRocket5.dangerClose && safRocket5.safeDistOpen === 6 && safRocket5.safeDistDugIn === 5, "air_rocket uses 5–6 hex safety distance");
  const safCannon4 = checkFriendlySafety(state, "zsu", 46, 50, effSup, { platform: "air_cannon", rules: data.jfsRules, gameRules: data.rules });
  assert(safCannon4.dangerClose && safCannon4.safeDistOpen === 5 && safCannon4.safeDistDugIn === 3, "air_cannon uses 3–5 hex safety distance");

  // 3c. Дымовая завеса по ветру: 2 гекса вдоль линии огня, 5 гексов при боковом ветре
  const smokeAlong = buildSmokeScreenHexes(60, 50, 160, 100, { windRelation: "along", rules: data.jfsRules });
  const smokeCross = buildSmokeScreenHexes(60, 50, 160, 100, { windRelation: "cross", windSpeedMs: 3, rules: data.jfsRules });
  const smokeStrong = buildSmokeScreenHexes(60, 50, 160, 100, { windRelation: "cross", windSpeedMs: 6, rules: data.jfsRules });
  assert(smokeAlong.smokeWidthHexes === 2, "along-wind smoke screen is 2 hexes");
  assert(smokeCross.smokeWidthHexes === 5, "crosswind smoke screen is 5 hexes");
  assert(smokeStrong.smokeWidthHexes === 7, "strong crosswind smoke screen is 7 hexes");

  // 3d. Контрбатарейный риск при стрельбе > 2 ходов с одной позиции
  const cbEvents = [];
  const logCb = (t, st, type, u, d) => { if (type === "jfsCounterBatteryWarning") cbEvents.push(d); };
  state.turn = 3;
  requestFireSupport(state, "zsu", { effectId: "suppress", fireMode: "planned", x: 80, y: 50 }, { rules: data.jfsRules, W: 160, H: 100 });
  const execT3 = resolveFireSupportTurn(state, 3, logCb, rng, { rules: data.jfsRules, W: 160, H: 100 });
  assert(execT3[0].batteryConsecutiveTurns === 3 && execT3[0].counterBatteryRisk === "elevated" && cbEvents.length === 1, "counter-battery warning triggers on 3rd consecutive turn from same position");

  displaceArtillery(state, "zsu", "default_zsu", "new_pos_2");
  state.turn = 4;
  requestFireSupport(state, "zsu", { effectId: "suppress", fireMode: "planned", x: 80, y: 50, batteryPos: "new_pos_2" }, { rules: data.jfsRules, W: 160, H: 100 });
  const execT4 = resolveFireSupportTurn(state, 4, logCb, rng, { rules: data.jfsRules, W: 160, H: 100 });
  assert(execT4[0].batteryConsecutiveTurns === 1 && execT4[0].counterBatteryRisk === "low", "displacing artillery resets counter-battery risk");
}

// =========================================================================
// 4. MDMP и кампания: боевые потенциалы, инженерная готовность, критические пороги потерь
// =========================================================================
{
  assert(COMBAT_POTENTIALS.tank === 3.1 && COMBAT_POTENTIALS.ifv === 0.92 && COMBAT_POTENTIALS.rpg === 0.06, "doctrinal combat potentials exported");
  const pot = calcForceCombatPotential({ tank: 2, ifv: 3, rpg: 5 });
  assert(Math.abs(pot - (2 * 3.1 + 3 * 0.92 + 5 * 0.06)) < 1e-6, "calcForceCombatPotential sums weighted force values");

  const ratioUnprep = evaluateForceRatio({ tank: 6 }, { tank: 2 }, { defenderFortification: "unprepared", missionType: "attack" });
  const ratioFort = evaluateForceRatio({ tank: 6 }, { tank: 2 }, { defenderFortification: "fortified", missionType: "attack" });
  assert(ratioUnprep.ratio === 3.0 && ratioUnprep.meetsBreakthroughRatio, "3:1 attacker ratio meets breakthrough threshold on unprepared defense");
  assert(ratioFort.ratio === 1.2 && !ratioFort.meetsBreakthroughRatio, "fortified ×2.5 reduces 3:1 attacker ratio to 1.2:1");

  const atkWarn = evaluateCriticalLossStatus(35, "attack");
  const atkCrit = evaluateCriticalLossStatus(42, "attack");
  const defOk = evaluateCriticalLossStatus(42, "defend");
  const defWarn = evaluateCriticalLossStatus(55, "defend");
  const defCrit = evaluateCriticalLossStatus(62, "defend");
  assert(atkWarn.status === "critical_warning" && atkCrit.status === "combat_ineffective", "attacker critical loss threshold 30–40%");
  assert(defOk.status === "operational" && defWarn.status === "critical_warning" && defCrit.status === "combat_ineffective", "defender critical loss threshold 50–60%");

  const campState = createCampaignState({
    id: "test_camp",
    sectors: [{ id: "sec1", name: "Сектор 1", owner: "rf", lane: "center", tier: 1, importance: 2, engineeringReadiness: "prepared" }],
  }, "zsu");
  assert(campState.sectors[0].engineeringReadiness === "prepared" && campState.sectors[0].engineeringMult === 1.7, "campaign sector stores engineeringReadiness and mult");
  const sum = getSectorReadinessSummary(campState.sectors[0], campState.carryOver);
  assert(sum.engineeringMult === 1.7 && sum.attackLossStatus.status === "operational", "sector readiness summary computes engineering & loss status");

  const mdmp = createMdmpSession(campState, "sec1", "attack");
  assert(mdmp.engineeringReadiness === "prepared" && mdmp.forceRatio && mdmp.currentLossStatus, "MDMP session includes forceRatio and lossStatus");
  const wg = runWargame(mdmp, "coa_1", "defense_in_depth");
  assert(wg.engineeringReadiness === "prepared" && wg.criticalLossStatus && typeof wg.winChancePct === "number", "MDMP wargame integrates engineeringReadiness & criticalLossStatus");
}

// =========================================================================
// 5. Интеграция в createGame: сохранение/загрузка инженерного слоя и приказы dig/toggleMines
// =========================================================================
{
  const g = createGame(data, { seed: 9, fogOfWar: true });
  g.startMatch("hotseat");
  const st0 = g.getState();
  const zsuU = st0.units.find((u) => u.side === "zsu" && u.alive);
  g.placeMinefield({ q: zsuU.x, r: zsuU.y, side: "zsu", type: "controllable", armed: true });
  g.planOrder({ unitId: zsuU.id, type: "toggleMines", target: [zsuU.x, zsuU.y], armed: false });
  g.resolveTurn();

  const st1 = g.getState();
  assert(st1.minefields[`${zsuU.x},${zsuU.y}`].armed === false, "game.resolveTurn processes toggleMines order");
  const saved = g.save();
  const g2 = createGame(data, { seed: 9, fogOfWar: true });
  const loaded = g2.load(saved);
  assert(loaded.ok, "game.load succeeds with engineering state");
  assert(g2.getState().minefields[`${zsuU.x},${zsuU.y}`].armed === false, "minefield state survives save/load");
}

console.log(`stage5_engineering_jfs: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
