// tests/playability_fixes.mjs — Автотесты 4 критических фиксов играбельности + проходимость обучения.
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, planAiTurn, hexGridDist } from "../engine/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const readJson = (p) => JSON.parse(readFileSync(resolve(root, p), "utf8"));

let passed = 0;
let failed = 0;
function assert(cond, msg, detail = "") {
  if (cond) {
    passed++;
    console.log("  ✓ " + msg);
  } else {
    failed++;
    console.error("  ✗ FAIL: " + msg + (detail ? " — " + detail : ""));
  }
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
  istar: readJson("data/istar.json"),
};

function makeGame(scenarioFile, opts = {}) {
  return createGame({ ...commonData, scenario: readJson(scenarioFile) }, opts);
}

function stepHotseatNoOrders(g, turns) {
  for (let t = 0; t < turns; t++) {
    let guard = 0;
    const startTurn = g.getState().turn;
    while (guard++ < 10) {
      const st = g.getState();
      if (st.phase === "end" || st.turn > startTurn) break;
      if (st.phase === "handover") { g.continueHandover(); continue; }
      g.endPlanning();
    }
    if (g.getState().phase === "end") break;
  }
}

function runPassivePlayerVsAi(scenarioFile, playerSide, seed = 42) {
  const g = makeGame(scenarioFile, { seed });
  g.startMatch(playerSide);
  let guard = 0;
  while (guard++ < 60) {
    const st = g.getState();
    if (st.phase === "end") break;
    g.endPlanning();
  }
  const st = g.getState();
  const aiSide = playerSide === "rf" ? "zsu" : "rf";
  const aiShots = st.log.filter((e) => e.type === "fire" && e.side === aiSide).length;
  const aiMoves = st.log.filter((e) => e.type === "moveStep" && e.side === aiSide).length;
  return { state: st, result: st.result, aiShots, aiMoves };
}

// =========================================================================
// 1. Счётчик удержания стартует только после первого контакта или захода атакующего
// =========================================================================
console.log("1. Счётчик удержания (holdTurns)");
{
  // Мощун: без приказов обеих сторон оборона НЕ побеждает на 3-м ходу
  const g = makeGame("data/scenarios/moshchun_2022.json", { seed: 11 });
  g.startMatch("hotseat");
  stepHotseatNoOrders(g, 5);
  const st = g.getState();
  assert(st.phase !== "end", "Мощун: бой НЕ заканчивается на 3-м ходу при отсутствии контакта и захода атакующего", `phase=${st.phase}, turn=${st.turn}, res=${JSON.stringify(st.result)}`);
  assert(st.runwayControl.holdActivated === false, "Мощун: holdActivated === false до первого контакта/захода");
  assert(st.runwayControl.streak === 0, "Мощун: streak === 0 до активации удержания");
}

{
  // Мост М-07: ЗСУ выдвигается на мост, РФ бездействует и не стреляет — бой НЕ заканчивается на 3-м ходу
  const g = makeGame("data/scenarios/irpin_m07_bridge_2022.json", { seed: 12 });
  g.startMatch("hotseat");
  const obj = g.getDataInfo().objectiveCells;
  // Ход 1: РФ ничего не делает, ЗСУ заводит 2 отряда на гексы моста
  g.endPlanning(); // RF done -> handover
  g.continueHandover();
  const zsuUnits = g.viewFor("zsu").units.filter((u) => u.side === "zsu" && (u.type === "infantry" || u.type === "recon"));
  let movedCount = 0;
  for (let i = 0; i < Math.min(3, zsuUnits.length); i++) {
    const u = zsuUnits[i];
    const target = obj[i % obj.length];
    const reach = g.reachable(u.id, "move").cells;
    let best = null, bd = Infinity;
    for (const c of reach) {
      const d = hexGridDist(c.x, c.y, target[0], target[1]);
      if (d < bd) { bd = d; best = c; }
    }
    if (best) {
      const pr = g.previewPath(u.id, best.x, best.y, "move");
      if (pr && pr.path.length) {
        const r = g.planOrder({ unitId: u.id, side: "zsu", type: "move", path: pr.path });
        if (r.ok) movedCount++;
      }
    }
  }
  g.endPlanning(); // resolve turn 1
  stepHotseatNoOrders(g, 4); // turns 2..5
  const st = g.getState();
  assert(movedCount >= 2, "Мост М-07: удалось завести отряды ЗСУ к мосту", `movedCount=${movedCount}`);
  assert(st.phase !== "end", "Мост М-07: бой НЕ заканчивается на 3-м ходу без контакта и без захода РФ", `phase=${st.phase}, turn=${st.turn}, res=${JSON.stringify(st.result)}`);
  assert(st.runwayControl.holdActivated === false, "Мост М-07: holdActivated === false без контакта/захода атакующего");
}

// =========================================================================
// 2. ИИ без донесений ведёт разведку и идёт к цели; пассивный игрок НЕ побеждает
// =========================================================================
console.log("2. ИИ и тест «пассивный игрок не побеждает»");
{
  const r = runPassivePlayerVsAi("data/scenario_hex.json", "rf", 101);
  assert(r.aiMoves > 0, "Гостомель (пассивный РФ): ИИ ЗСУ выдвигается к цели", `aiMoves=${r.aiMoves}`);
  assert(r.aiShots > 0, "Гостомель (пассивный РФ): ИИ ЗСУ обнаруживает противника и ведёт огонь", `aiShots=${r.aiShots}`);
  assert(r.result && r.result.winner !== "rf", "Гостомель: пассивный игрок РФ НЕ побеждает", `winner=${r.result && r.result.winner}, turn=${r.state.turn}, code=${r.result && r.result.code}`);
}

{
  const rRf = runPassivePlayerVsAi("data/scenarios/moshchun_2022.json", "rf", 201);
  assert(rRf.aiMoves > 0 && rRf.aiShots > 0, "Мощун (пассивный РФ): ИИ ЗСУ ведёт разведку и огонь", `moves=${rRf.aiMoves}, shots=${rRf.aiShots}`);
  assert(rRf.result && rRf.result.winner !== "rf", "Мощун: пассивный игрок РФ НЕ побеждает", `winner=${rRf.result && rRf.result.winner}, turn=${rRf.state.turn}, code=${rRf.result && rRf.result.code}`);

  const rZsu = runPassivePlayerVsAi("data/scenarios/moshchun_2022.json", "zsu", 202);
  assert(rZsu.aiMoves > 0 && rZsu.aiShots > 0, "Мощун (пассивный ЗСУ): ИИ РФ идёт на штурм и ведёт огонь", `moves=${rZsu.aiMoves}, shots=${rZsu.aiShots}`);
  assert(rZsu.result && rZsu.result.winner !== "zsu", "Мощун: пассивный игрок ЗСУ НЕ побеждает", `winner=${rZsu.result && rZsu.result.winner}, turn=${rZsu.state.turn}, code=${rZsu.result && rZsu.result.code}`);
}

{
  const rRf = runPassivePlayerVsAi("data/scenarios/irpin_m07_bridge_2022.json", "rf", 301);
  assert(rRf.aiMoves > 0 && rRf.aiShots > 0, "Мост М-07 (пассивный РФ): ИИ ЗСУ идёт к мосту и ведёт огонь", `moves=${rRf.aiMoves}, shots=${rRf.aiShots}`);
  assert(rRf.result && rRf.result.winner !== "rf", "Мост М-07: пассивный игрок РФ НЕ побеждает", `winner=${rRf.result && rRf.result.winner}, turn=${rRf.state.turn}, code=${rRf.result && rRf.result.code}`);

  const rZsu = runPassivePlayerVsAi("data/scenarios/irpin_m07_bridge_2022.json", "zsu", 302);
  assert(rZsu.aiMoves > 0 && rZsu.aiShots > 0, "Мост М-07 (пассивный ЗСУ): ИИ РФ идёт к мосту и ведёт огонь", `moves=${rZsu.aiMoves}, shots=${rZsu.aiShots}`);
  assert(rZsu.result && rZsu.result.winner !== "zsu", "Мост М-07: пассивный игрок ЗСУ НЕ побеждает", `winner=${rZsu.result && rZsu.result.winner}, turn=${rZsu.state.turn}, code=${rZsu.result && rZsu.result.code}`);
}

// =========================================================================
// 3. Обучающий полигон проходим и выигрываем
// =========================================================================
console.log("3. Обучающий полигон (tutorial_full_mechanics)");
{
  const g = makeGame("data/scenarios/tutorial_full_mechanics.json", { seed: 404 });
  g.startMatch("zsu"); // игрок — курсант ЗСУ, противник — ИИ РФ
  let guard = 0;
  while (guard++ < 30) {
    const st = g.getState();
    if (st.phase === "end") break;
    // Курсант отдаёт обычные тактические приказы через честный viewFor("zsu")
    planAiTurn(g, "zsu");
    g.endPlanning();
  }
  const st = g.getState();
  assert(st.phase === "end" && st.result && st.result.winner === "zsu", "Обучающий полигон: курсант ЗСУ может выиграть (не принудительная ничья)", `phase=${st.phase}, turn=${st.turn}, res=${JSON.stringify(st.result)}`);
}

// =========================================================================
// 4. Новый случайный seed на каждый бой + детерминизм при явном seed + показ в разборе
// =========================================================================
console.log("4. Seed боя и разбор");
{
  const appText = readFileSync(resolve(root, "ui/app.js"), "utf8");
  const aarText = readFileSync(resolve(root, "ui/jfs_aar_ui.js"), "utf8");
  assert(!appText.includes("{ seed: 1,"), "ui/app.js больше не зашивает { seed: 1 } при старте боя");
  assert(appText.includes("generateBattleSeed"), "ui/app.js использует generateBattleSeed()");
  assert(appText.includes("Seed боя"), "ui/app.js показывает Seed боя в разборе результата");
  assert(aarText.includes("Seed:"), "ui/jfs_aar_ui.js показывает Seed в модалке AAR");

  // Два боя с одинаковым явным seed дают одинаковый результат и хранят seed в view/result
  const g1 = makeGame("data/scenario_hex.json", { seed: 777123 });
  g1.startMatch("rf");
  const v1 = g1.viewFor("rf");
  assert(v1.seed === 777123, "viewFor(side) содержит активный seed");
  const rA = runPassivePlayerVsAi("data/scenarios/tutorial_full_mechanics.json", "rf", 55555);
  const rB = runPassivePlayerVsAi("data/scenarios/tutorial_full_mechanics.json", "rf", 55555);
  assert(rA.result && rA.result.seed === 55555, "result.seed равен seed боя");
  assert(rA.result.winner === rB.result.winner && rA.state.turn === rB.state.turn, "Одинаковый явный seed остаётся детерминированным");
}

// =========================================================================
// 5. Названия боя и цели берутся из файла сценария (без утечек «ВПП» / «Гостомель»)
// =========================================================================
console.log("5. Названия боя и цели из файла сценария");
{
  const nonHostomel = [
    { file: "data/scenarios/irpin_m07_bridge_2022.json", expectTitle: "Мост М-07", expectObj: "моста М-07" },
    { file: "data/scenarios/moshchun_2022.json", expectTitle: "Мощун", expectObj: "Мощун" },
    { file: "data/scenarios/tutorial_full_mechanics.json", expectTitle: "Полигон", expectObj: "опорного пункта" },
  ];
  for (const spec of nonHostomel) {
    const g = makeGame(spec.file, { seed: 77 });
    g.startMatch("zsu");
    const v = g.viewFor("zsu");
    const vs = v.victoryScore;
    assert(v.scenarioShortTitle.includes(spec.expectTitle), `${spec.file}: scenarioShortTitle содержит «${spec.expectTitle}»`, v.scenarioShortTitle);
    assert(vs.objectiveLabel.includes(spec.expectObj), `${spec.file}: objectiveLabel содержит «${spec.expectObj}»`, vs.objectiveLabel);
    const combined = [v.scenarioTitle, v.scenarioShortTitle, v.objectiveLabel, v.objectiveZoneName, vs.objectiveLabel].join(" | ");
    assert(!/ВПП|Гостомел/i.test(combined), `${spec.file}: нет утечки «ВПП» или «Гостомель» в метаданных`, combined);
  }
  const appText = readFileSync(resolve(root, "ui/app.js"), "utf8");
  assert(!appText.includes("контроль ВПП"), "ui/app.js не содержит зашитой строки «контроль ВПП»");
  assert(!appText.includes("FragO — Гостомель"), "ui/app.js не содержит зашитой строки «FragO — Гостомель»");
}

console.log(`
Итог playability_fixes: ${passed} пройдено, ${failed} провалено`);
process.exit(failed ? 1 : 0);
