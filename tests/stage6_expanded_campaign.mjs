// tests/stage6_expanded_campaign.mjs — Детерминированные тесты расширенной кампании ТВД, обучающей и исторических миссий.
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  getFortification,
} from "../engine/index.js";
import { createCampaignState } from "../engine/campaign.js";
import { createMdmpSession, runWargame, finalizeOrder } from "../engine/mdmp.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const readJson = (p) => JSON.parse(readFileSync(resolve(root, p), "utf8"));

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.error("FAIL:", msg); }
}

const commonData = {
  map: readJson("data/map_hex.json"),
  terrain: readJson("data/terrain.json"),
  rules: readJson("data/rules.json"),
  cells: readJson("data/cells_hex.json"),
  unitTypes: readJson("data/unit_types.json"),
  weather: readJson("data/weather.json"),
  weapons: readJson("data/weapons.json"),
  jfsRules: readJson("data/fire_support/jfs_rules.json"),
};

// =========================================================================
// 1. Расширенная кампания на весь Северный ТВД
// =========================================================================
const campData = readJson("data/campaign/kyiv_2022_expanded.json");
const scenIndex = readJson("data/scenarios/index.json");

assert(campData.schema === "frago-campaign-v2", "expanded campaign schema is frago-campaign-v2");
assert(Array.isArray(campData.sectors) && campData.sectors.length === 9, "expanded campaign covers all 9 theater sectors");
assert(Array.isArray(campData.phases) && campData.phases.length === 3, "expanded campaign has 3 historical phases");
assert(campData.tutorialScenarioId === "tutorial_full_mechanics", "expanded campaign links tutorial scenario");

const lanes = new Set(campData.sectors.map((s) => s.lane));
assert(lanes.has("left") && lanes.has("center") && lanes.has("right"), "all 3 operational lanes covered");

const missionIds = new Set(scenIndex.missions.map((m) => m.id));
assert(scenIndex.missions.length >= 4, "scenarios index has at least 4 missions (tutorial + 3 historical)");
assert(missionIds.has("tutorial_full_mechanics"), "index includes tutorial_full_mechanics");
assert(missionIds.has("irpin_m07_bridge_2022"), "index includes irpin_m07_bridge_2022");
assert(missionIds.has("moshchun_2022"), "index includes moshchun_2022");

const campState = createCampaignState(campData, "zsu");
assert(campState.sectors.length === 9, "campaign state initializes all 9 sectors");

for (const sec of campData.sectors) {
  assert(missionIds.has(sec.scenarioId), `sector ${sec.id} binds to valid scenarioId (${sec.scenarioId})`);
  assert(typeof sec.historicalNote === "string" && sec.historicalNote.length > 20, `sector ${sec.id} has historicalNote`);
  const mdmp = createMdmpSession(campState, sec.id, "attack");
  assert(mdmp && mdmp.coas && mdmp.coas.length >= 2, `MDMP session works for sector ${sec.id}`);
  runWargame(mdmp, mdmp.coas[0].id, "defense_in_depth");
  const ord = finalizeOrder(mdmp, { approvedCoaId: mdmp.coas[0].id });
  assert(ord && ord.opord && ord.mdmpContext && ord.mdmpContext.coaCode, `MDMP finalizeOrder works for sector ${sec.id}`);
}

// =========================================================================
// 2. Проверка каждой новой тактической миссии в реальном движке
// =========================================================================
const newScenarios = [
  { id: "tutorial_full_mechanics", file: "data/scenarios/tutorial_full_mechanics.json", minUnits: 8, simTurns: 6 },
  { id: "irpin_m07_bridge_2022", file: "data/scenarios/irpin_m07_bridge_2022.json", minUnits: 19, simTurns: 8 },
  { id: "moshchun_2022", file: "data/scenarios/moshchun_2022.json", minUnits: 30, simTurns: 8 },
];

for (const spec of newScenarios) {
  const scenario = readJson(spec.file);
  assert(scenario.id === spec.id, `${spec.id}: id matches`);
  assert(scenario.units.length >= spec.minUnits, `${spec.id}: unit count >= ${spec.minUnits}`);
  assert(Array.isArray(scenario.objectiveCells) && scenario.objectiveCells.length >= 4, `${spec.id}: has objectiveCells`);
  assert(scenario.defaultCamera && typeof scenario.defaultCamera.x === "number", `${spec.id}: has defaultCamera`);

  // Verify unique passable unit coords
  const seenPos = new Set();
  for (const u of scenario.units) {
    const cell = commonData.cells.cells[u.y]?.[u.x];
    assert(!!cell && cell.infantry?.passable, `${spec.id}: ${u.id} on passable hex (${u.x},${u.y})`);
    const k = u.x + "," + u.y;
    assert(!seenPos.has(k), `${spec.id}: unique pos ${k}`);
    seenPos.add(k);
  }

  // Boot real engine
  const game = createGame({ ...commonData, scenario }, { seed: 42 });
  const st0 = game.startMatch("zsu");
  assert(st0.turn === 1 && st0.phase === "plan", `${spec.id}: starts at turn 1 plan`);
  assert(st0.units.length === scenario.units.length, `${spec.id}: all units spawned`);

  // Verify fortifications & minefields seeded
  const rawState = game.getState();
  for (const f of scenario.fortifications || []) {
    const fort = getFortification(rawState, f.x, f.y);
    assert(fort && fort.level === f.level, `${spec.id}: fort (${f.x},${f.y}) seeded as ${f.level}`);
  }
  const mfCount = Object.keys(rawState.minefields || {}).length;
  assert(mfCount === (scenario.minefields || []).length, `${spec.id}: minefields seeded (${mfCount})`);

  // Verify JFS quota seeded
  const zsuView0 = game.viewFor("zsu");
  const zsuQuota = zsuView0.fireSupport?.quota ?? zsuView0.fireSupport?.remaining;
  assert(zsuQuota >= 1, `${spec.id}: ZSU JFS quota seeded (${zsuQuota})`);

  // Verify objectiveCells exposed via getDataInfo
  const info = game.getDataInfo();
  assert(info.scenarioId === spec.id, `${spec.id}: getDataInfo exposes scenarioId`);
  assert(Array.isArray(info.objectiveCells) && info.objectiveCells.length === scenario.objectiveCells.length, `${spec.id}: objectiveCells match`);

  // Tutorial-specific checks: all 10 steps + exercise real JFS smoke & dig order
  if (spec.id === "tutorial_full_mechanics") {
    assert(Array.isArray(scenario.tutorialSteps) && scenario.tutorialSteps.length === 10, "tutorial has all 10 mechanic steps");
    for (const step of scenario.tutorialSteps) {
      assert(step.id && step.title && step.hint && step.checkKind, `tutorial step ${step.id} complete`);
      assert(Array.isArray(step.focusHex) && step.focusHex.length === 2, `tutorial step ${step.id} has focusHex`);
    }
    const jfsRes = game.requestFireSupport("zsu", { effectId: "smoke", x: 58, y: 86, fireMode: "planned" });
    assert(jfsRes && jfsRes.ok, "tutorial JFS smoke request succeeds");
  }

  // Run multi-turn headless simulation with real moves + turn resolution
  for (let t = 0; t < spec.simTurns; t++) {
    const vz = game.viewFor("zsu");
    const vr = game.viewFor("rf");
    assert(vz && Array.isArray(vz.units), `${spec.id} turn ${t + 1}: viewFor(zsu) valid`);
    assert(vr && Array.isArray(vr.units), `${spec.id} turn ${t + 1}: viewFor(rf) valid`);
    if (vz.phase === "end") break;

    // Issue at least one valid move order toward objective for a ZSU unit
    const obj = scenario.objectiveCells[0];
    const zsuMover = vz.units.find((u) => u.side === "zsu" && u.alive !== false && u.type !== "hq" && u.type !== "mortar");
    if (zsuMover) {
      const reach = game.reachable(zsuMover.id, "move");
      if (reach && Array.isArray(reach.cells) && reach.cells.length > 1) {
        const best = reach.cells.reduce((a, b) =>
          (Math.hypot(b.x - obj[0], b.y - obj[1]) < Math.hypot(a.x - obj[0], a.y - obj[1]) ? b : a)
        );
        if (best.x !== zsuMover.x || best.y !== zsuMover.y) {
          game.planOrder({ unitId: zsuMover.id, side: "zsu", type: "move", to: [best.x, best.y] });
        }
      }
    }
    const endRes = game.endPlanning();
    assert(endRes && endRes.ok, `${spec.id} turn ${t + 1}: endPlanning ok`);
  }
  const finalView = game.viewFor("zsu");
  assert(finalView.turn >= 2, `${spec.id}: simulation advanced turns (turn=${finalView.turn})`);
}


// =========================================================================
// 3. Упрощённое стартовое меню, ТВД и встроенное планирование (MDMP)
// =========================================================================
{
  const readText = (p) => readFileSync(resolve(root, p), "utf8");
  const html = readText("index.html");
  const menuJs = readText("ui/main_menu.js");
  const campJs = readText("ui/campaign_screen.js");
  const mdmpJs = readText("ui/mdmp_screen.js");
  const appJs = readText("ui/app.js");
  const menuStart = html.indexOf('id="menu"');
  const menuEnd = html.indexOf('id="toolModal"');
  const menuHtml = html.slice(menuStart, menuEnd > menuStart ? menuEnd : undefined);

  const tvdIdx = menuHtml.indexOf('id="tvdSection"');
  const colsIdx = menuHtml.indexOf('class="menu-secondary"');
  assert(tvdIdx >= 0, "main menu has TVD section");
  assert(tvdIdx < colsIdx, "TVD section is at the top of the main menu");
  assert(menuHtml.includes("Кампания «Битва за Киев»") && menuHtml.includes('id="openCampaignBtn"'), "TVD section has campaign button");
  assert(menuHtml.includes('id="openLbsBtn"'), "TVD section has LBS button");
  assert(!menuHtml.includes('id="missionSelector"') && !menuHtml.includes("data-scen="), "ready missions removed from main menu");
  assert(!menuHtml.includes("menuQuickStart") && !menuHtml.includes("data-mode="), "direct battle start removed from main menu");
  assert(!menuHtml.includes("openSymbolBuilder") && !menuJs.includes("openSymbolBuilder"), "symbol builder hidden from main menu");
  assert(menuHtml.includes('id="openUnitEditor"'), "battalion editor stays in main menu");
  assert(!menuHtml.includes("openMdmpBtn") && !menuHtml.includes("openPlanningRefBtn"), "MDMP and planning reference removed from main menu");
  assert(html.includes('id="lbsScreen"') && html.includes("ЛБС — Линия боевого соприкосновения"), "LBS placeholder screen exists");
  assert(html.includes("В разработке") && html.includes("Полная карта фронта, которую игроки смогут двигать, сражаясь с ботами или другими игроками. Режим находится в разработке."), "LBS placeholder has badge and description");
  assert(html.includes('id="lbsBackMenu"'), "LBS placeholder has back button");

  assert(campJs.includes('id="campMissionList"') && campJs.includes("data-plan-mission"), "TVD screen lists ready missions");
  assert(campJs.includes("onPlanMission") && campJs.includes("planSector("), "TVD missions and sectors route into planning");
  assert(appJs.includes("missions: (scenariosIndex && scenariosIndex.missions)") && appJs.includes("openTvdPlanning"), "app passes scenarios index missions into TVD and opens embedded planning");

  for (const label of ["Главный удар / Штурм", "Оборона рубежа", "Разведка", "Огневая поддержка", "Прикрытие фланга", "Резерв"]) {
    assert(mdmpJs.includes(label), "unit task option present: " + label);
  }
  assert(mdmpJs.includes("Распределение задач подразделениям батальона"), "planning shows unit task assignment");
  assert(mdmpJs.includes("Боеприпасы") && mdmpJs.includes("ОВгП (огневая поддержка)") && mdmpJs.includes("Приданные силы"), "planning shows resource allocation");
  assert(mdmpJs.includes("unitTasks") && mdmpJs.includes("resourceAllocation"), "planning passes unitTasks and resourceAllocation");
  assert(mdmpJs.includes("Перейти к бою") && mdmpJs.includes("← Вернуться на ТВД"), "planning has battle and back-to-TVD buttons");
  assert(mdmpJs.includes('id="mdmpOpenRef"') && mdmpJs.includes("📘 Справочник"), "planning reference opens from inside planning module");

  const mdmpUi = await import("../ui/mdmp_screen.js");
  assert(mdmpUi.UNIT_TASK_OPTIONS.length === 6, "six unit task options exported");
  assert(mdmpUi.defaultTaskForUnit({ type: "recon" }, "attack") === "recon", "recon defaults to reconnaissance");
  assert(mdmpUi.defaultTaskForUnit({ type: "mortar" }, "attack") === "fire_support", "mortar defaults to fire support");
  assert(mdmpUi.defaultTaskForUnit({ type: "infantry" }, "defend") === "defend", "infantry defaults to defence in defend mission");
  const tut = readJson("data/scenarios/tutorial_full_mechanics.json");
  const units = mdmpUi.playerUnitsFromScenario(tut, "zsu");
  assert(units.length === tut.units.filter((u) => u.side === "zsu").length && units.length > 0, "player units taken from mission scenario");
  const ammo = mdmpUi.ammoSplitFromCoa({ frontAmmoPct: 70, reserveAmmoPct: 30, fuelReservePct: 35 });
  assert(ammo.frontAmmoPct + ammo.reserveAmmoPct + ammo.fireSupportAmmoPct === 100, "ammo split sums to 100%");
  const q = mdmpUi.distributeQuota(4, { suppress: 2, barrage: 3, smoke: 1 });
  assert(q.suppress + q.barrage + q.smoke === 4, "JFS distribution respects quota");
  assert(mdmpUi.missionFireQuota(readJson("data/scenarios/moshchun_2022.json"), { fireSupportRequests: 1 }) === 4, "mission JFS quota used when available");
}

console.log(`stage6_expanded_campaign: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
