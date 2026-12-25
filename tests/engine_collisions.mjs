// Столкновения на гексовой сетке 100 м: обмен местами, следование, следование за остановленным.
import fs from "node:fs";
import { createGame } from "../engine/index.js";
import { hexNeighbors, isHexAdjacent, hexGridDist } from "../engine/hex.js";
const D = "/workspace/hostomel-game/data/";
const J = (f) => JSON.parse(fs.readFileSync(D + f, "utf8"));
const data = { map: J("map_hex.json"), terrain: J("terrain.json"), rules: J("rules.json"), cells: J("cells_hex.json"), unitTypes: J("unit_types.json"), scenario: J("scenario_hex.json"), weather: J("weather.json") };
const res = [];
const check = (name, ok, detail) => { res.push({ name, ok: !!ok, detail }); console.log((ok ? "OK   " : "FAIL ") + name + " — " + JSON.stringify(detail)); };
const G = () => { const g = createGame(data, { seed: 1 }); g.startMatch("hotseat"); return g; };
const pos = (g) => Object.fromEntries(g.getState().units.map((u) => [u.id, [u.x, u.y]]));
const halted = (ev) => ev.filter((e) => e.type === "moveHalted").map((e) => [e.unitId, e.data.reason]);
const unitOf = (g, id) => g.getState().units.find((u) => u.id === id);
const occKeys = (g) => new Set(g.getState().units.filter((u) => u.alive).map((u) => u.x + "," + u.y));
function nextTurn(g) { // hotseat: после хода передача -> план первой стороны -> передача -> план второй
  if (g.getState().phase === "end") return;
  if (g.getState().phase === "handover") g.continueHandover();
  if (g.getState().phase === "plan") g.endPlanning();
  if (g.getState().phase === "handover") g.continueHandover();
}
const eq = (a, b) => a[0] === b[0] && a[1] === b[1];
const adj = (a, b) => isHexAdjacent(a[0], a[1], b[0], b[1]);

// Подвести mover к anchor, пока их гексы не станут соседними. Пути строятся от текущих позиций через previewPath.
function bringAdjacent(g, moverId, anchorId, maxTurns = 12) {
  for (let t = 0; t < maxTurns; t++) {
    const m = unitOf(g, moverId), a = unitOf(g, anchorId);
    if (isHexAdjacent(m.x, m.y, a.x, a.y)) return true;
    const occ = occKeys(g);
    const spots = hexNeighbors(a.x, a.y).filter(([x, y]) => !occ.has(x + "," + y));
    if (!spots.length) return false;
    let path = null;
    for (const [x, y] of spots) {
      const pv = g.previewPath(moverId, x, y, "move");
      if (pv && pv.path.length) { path = pv.path; break; }
    }
    if (!path) {
      const cur = Math.min(...spots.map(([x, y]) => hexGridDist(m.x, m.y, x, y)));
      let best = null;
      for (const c of g.reachable(moverId, "move").cells) {
        if (occ.has(c.x + "," + c.y)) continue;
        const d = Math.min(...spots.map(([x, y]) => hexGridDist(c.x, c.y, x, y)));
        if (!best || d < best.d) best = { c, d };
      }
      if (!best || best.d >= cur) return false;
      const pv = g.previewPath(moverId, best.c.x, best.c.y, "move");
      if (!pv || !pv.path.length) return false;
      path = pv.path;
    }
    g.planOrder({ unitId: moverId, type: "move", path });
    g.resolveTurn(); nextTurn(g);
  }
  const m = unitOf(g, moverId), a = unitOf(g, anchorId);
  return isHexAdjacent(m.x, m.y, a.x, a.y);
}

// Подготовка: rf_bmd встаёт на гекс, соседний с rf_dsh2
function setup(g) {
  return bringAdjacent(g, "rf_bmd", "rf_dsh2");
}
{
  const g = G(); const ready = setup(g);
  let p = pos(g);
  const a = p.rf_bmd, b = p.rf_dsh2;
  if (!ready || !adj(a, b)) check("подготовка swap", false, p);
  else {
    g.issueOrders("rf", [{ unitId: "rf_bmd", type: "move", path: [b] }, { unitId: "rf_dsh2", type: "move", path: [a] }]);
    const ev = g.resolveTurn(); p = pos(g);
    check("обмен местами: оба остаются (swap)", eq(p.rf_bmd, a) && eq(p.rf_dsh2, b) && halted(ev).filter((h) => h[1] === "swap").length === 2, { before: { rf_bmd: a, rf_dsh2: b }, after: { rf_bmd: p.rf_bmd, rf_dsh2: p.rf_dsh2 }, halted: halted(ev) });
  }
}
{
  // следование: rf_dsh2 уходит из своего гекса, rf_bmd входит в освободившийся гекс
  const g = G(); const ready = setup(g);
  let p = pos(g);
  const a = p.rf_bmd, b = p.rf_dsh2;
  const occ = occKeys(g);
  const leave = hexNeighbors(b[0], b[1]).find(([x, y]) => !occ.has(x + "," + y) && !(x === a[0] && y === a[1]) && (() => { const pv = g.previewPath("rf_dsh2", x, y, "move"); return pv && pv.path.length; })());
  if (!ready || !adj(a, b) || !leave) check("подготовка следования", false, { p, ready });
  else {
    const L = [leave[0], leave[1]];
    g.issueOrders("rf", [{ unitId: "rf_dsh2", type: "move", path: [L] }, { unitId: "rf_bmd", type: "move", path: [b] }]);
    const ev = g.resolveTurn(); p = pos(g);
    check("следование: вход в гекс уходящего отряда разрешён", eq(p.rf_dsh2, L) && eq(p.rf_bmd, b), { before: { rf_bmd: a, rf_dsh2: b }, leave: L, after: { rf_bmd: p.rf_bmd, rf_dsh2: p.rf_dsh2 }, halted: halted(ev) });
  }
}
// следование за остановленным: rf_ptrk подходит к rf_dsh2 с другой стороны; rf_dsh2 пытается войти в гекс стоящего rf_ptrk и остаётся; rf_bmd не должен войти в гекс rf_dsh2
{
  const g = G(); const ready = setup(g);
  const ready2 = ready && bringAdjacent(g, "rf_ptrk", "rf_dsh2");
  let p = pos(g);
  const a = p.rf_bmd, b = p.rf_dsh2, c = p.rf_ptrk;
  console.log("setup2", JSON.stringify({ a, b, c, ready, ready2 }));
  if (!ready2 || !adj(a, b) || !adj(b, c) || eq(a, c)) check("следование за остановленным: подготовка", false, { a, b, c, ready, ready2 });
  else {
    g.issueOrders("rf", [{ unitId: "rf_dsh2", type: "move", path: [c] }, { unitId: "rf_bmd", type: "move", path: [b] }]);
    const ev = g.resolveTurn(); p = pos(g);
    const h = halted(ev);
    check("следование за остановленным: уходящий остановлен (occupied стоящим), следующий за ним не входит в его гекс", eq(p.rf_dsh2, b) && eq(p.rf_bmd, a) && h.some((x) => x[0] === "rf_bmd"), { before: { rf_bmd: a, rf_dsh2: b, rf_ptrk: c }, after: { rf_bmd: p.rf_bmd, rf_dsh2: p.rf_dsh2, rf_ptrk: p.rf_ptrk }, halted: h });
  }
}

fs.writeFileSync("/workspace/hostomel-game/tests/reports/engine_collisions.json", JSON.stringify(res, null, 1));
const failed = res.filter((x) => !x.ok).length;
console.log("engine_collisions: " + (res.length - failed) + "/" + res.length);
if (failed) process.exit(1);
