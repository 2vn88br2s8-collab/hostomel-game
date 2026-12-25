// Столкновения: обмен местами, следование, следование за остановленным.
import fs from "node:fs";
import { createGame } from "../engine/index.js";
const D = "/workspace/hostomel-game/data/";
const J = (f) => JSON.parse(fs.readFileSync(D + f, "utf8"));
const data = { map: J("map.json"), terrain: J("terrain.json"), rules: J("rules.json"), cells: J("cells.json"), unitTypes: J("unit_types.json"), scenario: J("scenario.json"), weather: J("weather.json") };
const res = [];
const check = (name, ok, detail) => { res.push({ name, ok: !!ok, detail }); console.log((ok ? "OK   " : "FAIL ") + name + " — " + JSON.stringify(detail)); };
const G = () => { const g = createGame(data, { seed: 1 }); g.startMatch("hotseat"); return g; };
const pos = (g) => Object.fromEntries(g.getState().units.map((u) => [u.id, [u.x, u.y]]));
const halted = (ev) => ev.filter((e) => e.type === "moveHalted").map((e) => [e.unitId, e.data.reason]);
function nextTurn(g) { // hotseat: после хода передача -> план первой стороны -> передача -> план второй
  let s = g.getState();
  if (s.phase === "handover") g.continueHandover();
  g.endPlanning();
  s = g.getState();
  if (s.phase === "handover") g.continueHandover();
}
const eq = (a, b) => a[0] === b[0] && a[1] === b[1];
const adj = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) === 1;

// Подготовка: rf_bmd встаёт на соседнюю с rf_dsh2 клетку [73,37]
function setup(g) {
  const pv = g.previewPath("rf_bmd", 73, 37, "move");
  const r = g.planOrder({ unitId: "rf_bmd", type: "move", path: pv.path });
  g.resolveTurn(); nextTurn(g);
  return r;
}
{
  const g = G(); setup(g);
  let p = pos(g);
  const a = p.rf_bmd, b = p.rf_dsh2;
  if (!adj(a, b)) check("подготовка swap", false, p);
  else {
    g.issueOrders("rf", [{ unitId: "rf_bmd", type: "move", path: [b] }, { unitId: "rf_dsh2", type: "move", path: [a] }]);
    const ev = g.resolveTurn(); p = pos(g);
    check("обмен местами: оба остаются (swap)", eq(p.rf_bmd, a) && eq(p.rf_dsh2, b) && halted(ev).filter((h) => h[1] === "swap").length === 2, { before: { rf_bmd: a, rf_dsh2: b }, after: { rf_bmd: p.rf_bmd, rf_dsh2: p.rf_dsh2 }, halted: halted(ev) });
  }
}
{
  // следование: rf_dsh2 уходит из [72,37], rf_bmd входит в [72,37] и дальше
  const g = G(); setup(g);
  let p = pos(g);
  const a = p.rf_bmd, b = p.rf_dsh2;
  const r = g.reachable("rf_dsh2", "move");
  // клетка, куда уходит dsh2: соседняя, не занятая, проходимая
  const occ = new Set(g.getState().units.map((u) => u.x + "," + u.y));
  const leave = r.cells.find((c) => adj([c.x, c.y], b) && !occ.has(c.x + "," + c.y) && !(c.x === a[0] && c.y === a[1]));
  const L = [leave.x, leave.y];
  g.issueOrders("rf", [{ unitId: "rf_dsh2", type: "move", path: [L] }, { unitId: "rf_bmd", type: "move", path: [b, L] }]);
  const ev = g.resolveTurn(); p = pos(g);
  check("следование: вход в клетку уходящего отряда разрешён", eq(p.rf_dsh2, L) && eq(p.rf_bmd, L) === false && eq(p.rf_bmd, b), { before: { rf_bmd: a, rf_dsh2: b }, leave: L, after: { rf_bmd: p.rf_bmd, rf_dsh2: p.rf_dsh2 }, halted: halted(ev) });
}
{
  // следование за остановленным: rf_dsh2 пытается войти в клетку стоящего отряда и остаётся; rf_bmd не должен войти в клетку dsh2
  const g = G(); setup(g);
  let p = pos(g);
  const a = p.rf_bmd, b = p.rf_dsh2;
  // найдём стоящий отряд рядом с dsh2? используем rf_ptrk, если он рядом; иначе: dsh2 идёт в клетку, куда одновременно идёт третий
  console.log("positions", JSON.stringify(p));
  // Вариант: rf_dsh2 и rf_ptrk входят в одну клетку -> оба стоят; rf_bmd идёт в клетку rf_dsh2
}

// следование за остановленным: rf_dsh2 и rf_ptrk входят в одну клетку [71,34] и остаются; rf_bmd идёт в клетку rf_dsh2
{
  const g = G(); setup(g);
  let p = pos(g);
  const a = p.rf_bmd, b = p.rf_dsh2;
  const p1 = g.previewPath("rf_dsh2", 71, 34, "move");
  const p2 = g.previewPath("rf_ptrk", 71, 34, "move");
  console.log("paths", JSON.stringify(p1 && p1.path), JSON.stringify(p2 && p2.path));
  // выровнять длины: если пути разной длины, столкновение на [71,34] произойдёт на разных шагах. Проверим.
  g.issueOrders("rf", [
    { unitId: "rf_dsh2", type: "move", path: p1.path },
    { unitId: "rf_ptrk", type: "move", path: p2.path },
    { unitId: "rf_bmd", type: "move", path: [b] },
  ]);
  const ev = g.resolveTurn(); p = pos(g);
  const steps = ev.filter((e) => e.type === "moveStep" || e.type === "moveHalted").map((e) => [e.step, e.type, e.unitId, e.data.to || e.data.reason, e.data.target]);
  console.log(JSON.stringify(steps));
  const h = halted(ev);
  const dshStayed = eq(p.rf_dsh2, b);
  check("следование за остановленным: если уходящий остановлен, вход в его клетку запрещён", !dshStayed || eq(p.rf_bmd, a), { before: { rf_bmd: a, rf_dsh2: b, rf_ptrk: [66, 29] }, after: { rf_bmd: p.rf_bmd, rf_dsh2: p.rf_dsh2, rf_ptrk: p.rf_ptrk }, halted: h, dshStayed });
}


// следование за остановленным
{
  const g = G(); setup(g);
  function go(id, x, y) { const pv = g.previewPath(id, x, y, "move"); return g.planOrder({ unitId: id, type: "move", path: pv.path }); }
  go("rf_ptrk", 71, 34); g.resolveTurn(); nextTurn(g);
  go("rf_ptrk", 71, 37); g.resolveTurn(); nextTurn(g);
  let p = pos(g);
  console.log("setup2", JSON.stringify(p));
  const a = p.rf_bmd, b = p.rf_dsh2, c = p.rf_ptrk;
  g.issueOrders("rf", [{ unitId: "rf_dsh2", type: "move", path: [c] }, { unitId: "rf_bmd", type: "move", path: [b] }]);
  const ev = g.resolveTurn(); p = pos(g);
  const h = halted(ev);
  check("следование за остановленным: уходящий остановлен (occupied стоящим), следующий за ним не входит в его клетку", eq(p.rf_dsh2, b) && eq(p.rf_bmd, a) && h.some((x) => x[0] === "rf_bmd"), { before: { rf_bmd: a, rf_dsh2: b, rf_ptrk: c }, after: { rf_bmd: p.rf_bmd, rf_dsh2: p.rf_dsh2, rf_ptrk: p.rf_ptrk }, halted: h });
}
// вражеское столкновение: правило одинаково для своих и чужих — проверим sameTile между сторонами, если достижимо

fs.writeFileSync("/workspace/hostomel-game/tests/reports/engine_collisions.json", JSON.stringify(res, null, 1));
