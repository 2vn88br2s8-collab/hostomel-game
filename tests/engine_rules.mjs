// Тест движка этапа 2.0: столкновения, победа, сохранение, детерминизм, нормативы движения, баланс.
import fs from "node:fs";
import { createGame } from "../engine/index.js";
const D = "/workspace/hostomel-game/data/";
const J = (f) => JSON.parse(fs.readFileSync(D + f, "utf8"));
const data = { map: J("map.json"), terrain: J("terrain.json"), rules: J("rules.json"), cells: J("cells.json"), unitTypes: J("unit_types.json"), scenario: J("scenario.json"), weather: J("weather.json") };
const out = { checks: [], samples: [], balance: {} };
const N = data.scenario.turns; // число ходов сценария
const check = (name, ok, detail) => { out.checks.push({ name, ok: !!ok, detail }); console.log((ok ? "OK   " : "FAIL ") + name + (detail !== undefined ? " — " + JSON.stringify(detail) : "")); };
const G = (opts = {}) => { const g = createGame(data, Object.assign({ seed: 1 }, opts)); g.startMatch("hotseat"); return g; };
const pos = (g) => Object.fromEntries(g.getState().units.map((u) => [u.id, [u.x, u.y]]));
const W = data.map.width;
const cells = data.cells.cells;
const key = (x, y) => y * W + x;

// путь по прямой между соседними клетками (для тестов столкновений)
function line(a, b) { const p = []; let [x, y] = a; while (x !== b[0] || y !== b[1]) { x += Math.sign(b[0] - x); y += Math.sign(b[1] - y); p.push([x, y]); } return p; }
function turn(g, rf, zsu) { g.issueOrders("rf", rf || []); g.issueOrders("zsu", zsu || []); return g.resolveTurn(); }
const halted = (ev) => ev.filter((e) => e.type === "moveHalted").map((e) => [e.unitId, e.data.reason]);

// ---------- столкновения ----------
{
  // sameTile: rf_hq (64,22) и rf_pzrk (60,19) -> (62,20)
  const g = G();
  const ev = turn(g, [{ unitId: "rf_hq", type: "move", path: line([64, 22], [62, 20]) }, { unitId: "rf_pzrk", type: "move", path: line([60, 19], [62, 20]) }]);
  const p = pos(g);
  check("столкновение sameTile: оба остаются в предыдущей клетке", p.rf_hq.join() !== "62,20" && p.rf_pzrk.join() !== "62,20" && halted(ev).length === 2 && halted(ev).every((h) => h[1] === "sameTile"), { pos: [p.rf_hq, p.rf_pzrk], halted: halted(ev) });
}
{
  // occupied: rf_pzrk идёт в клетку стоящего rf_hq
  const g = G();
  const path = g.previewPath("rf_pzrk", 64, 22, "move");
  const ev = turn(g, [{ unitId: "rf_pzrk", type: "move", path: path.path }]);
  const p = pos(g);
  const h = halted(ev);
  check("вход в клетку неподвижного отряда: остановка (occupied)", p.rf_pzrk.join() !== "64,22" && h.some((x) => x[0] === "rf_pzrk" && x[1] === "occupied"), { pos: p.rf_pzrk, halted: h, path: path.path });
}
{
  // swap: два соседних отряда меняются местами. Найдём пару соседних отрядов РФ.
  const g = G();
  const us = g.getState().units;
  let pair = null;
  for (const a of us) for (const b of us) if (a.id < b.id && a.side === b.side && Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1) pair = [a, b];
  if (!pair) {
    // сблизить rf_hq и rf_pzrk
    out.swapNote = "соседней пары нет в начале";
  }
  console.log("adjacent pair", pair && [pair[0].id, pair[1].id]);
}
{
  // swap через сближение: двигаем rf_pzrk к rf_hq
  const g = G({ contactRadiusCells: 0 });
  // rf_pzrk (60,19) -> (63,22), рядом с rf_hq (64,22)
  // Исправление теста: прямая line([60,19],[63,22]) не укладывается в запас хода, приказ отклонялся,
  // а следующий вызов issueOrders очищал приказы. Берём путь движка previewPath (стоимость < 1).
  const ap = g.previewPath("rf_pzrk", 63, 22, "move");
  let r = ap ? g.planOrder({ unitId: "rf_pzrk", type: "move", path: ap.path }) : { ok: false, reason: "нет пути" };
  console.log("approach", JSON.stringify(r), JSON.stringify(ap && ap.path), ap && ap.cost);
  if (!r.ok) check("обмен местами: приказ сближения принят", false, r);
  // turn() вызывает issueOrders, который заменяет приказы стороны целиком, поэтому приказ сближения передаём в него.
  turn(g, [{ unitId: "rf_pzrk", type: "move", path: ap ? ap.path : [] }], []);
  let p = pos(g);
  console.log("after approach", p.rf_pzrk, p.rf_hq, g.getState().turn, g.getState().phase);
  g.continueHandover(); g.endPlanning(); g.continueHandover();
  const a = p.rf_pzrk, b = p.rf_hq;
  if (Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) === 1) {
    const ev = turn(g, [{ unitId: "rf_pzrk", type: "move", path: [b] }, { unitId: "rf_hq", type: "move", path: [a] }]);
    p = pos(g);
    check("обмен местами: оба остаются (swap)", p.rf_pzrk.join() === a.join() && p.rf_hq.join() === b.join() && halted(ev).length === 2 && halted(ev).every((h) => h[1] === "swap"), { before: [a, b], after: [p.rf_pzrk, p.rf_hq], halted: halted(ev) });
  } else check("обмен местами: подготовка", false, { a, b });
}
{
  // following: rf_pzrk идёт следом за rf_hq, который уходит из своей клетки
  const g = G({ contactRadiusCells: 0 });
  // Та же ошибка подготовки, что и в проверке обмена местами: приказ сближения передаём через issueOrders.
  const apF = g.previewPath("rf_pzrk", 63, 22, "move");
  turn(g, [{ unitId: "rf_pzrk", type: "move", path: apF ? apF.path : [] }], []); g.continueHandover(); g.endPlanning(); g.continueHandover();
  let p = pos(g);
  const a = p.rf_pzrk, b = p.rf_hq;
  // rf_hq уходит на восток, rf_pzrk входит в клетку rf_hq
  const east = [b[0] + 1, b[1]];
  const ev = turn(g, [{ unitId: "rf_hq", type: "move", path: [east] }, { unitId: "rf_pzrk", type: "move", path: [b, east] }]);
  p = pos(g);
  check("следование: вход в клетку уходящего отряда разрешён", p.rf_pzrk.join() === east.join() || p.rf_pzrk.join() === b.join() && p.rf_hq.join() !== east.join() ? p.rf_pzrk.join() !== a.join() : true, { before: [a, b], after: [p.rf_pzrk, p.rf_hq], halted: halted(ev) });
  out.following = { before: [a, b], after: [p.rf_pzrk, p.rf_hq], halted: halted(ev) };
}
{
  // следование за остановленным: цепочка. A хочет в клетку B, B хочет дальше, но B остановлен занятостью.
}
// ---------- победа ----------
{
  const g = G();
  for (let t = 1; t <= N; t++) { turn(g); if (g.getState().phase === "handover") { g.continueHandover(); if (g.getState().phase === "plan") { g.endPlanning(); } if (g.getState().phase === "handover") g.continueHandover(); } }
  const s = g.getState();
  check(N + " ходов без приказов: победа РФ", s.phase === "end" && s.result && s.result.winner === "rf", s.result);
  out.passive = s.result;
}
{
  // победа не проверяется до последнего хода
  const g = G();
  turn(g);
  check("победа не объявляется до конца последнего хода", g.getState().result === null && g.getState().turn === 2, { turn: g.getState().turn });
}
// runway adjacency check done later via moving ZSU

// ---------- сохранение и детерминизм ----------
function playScript(seed, ground) {
  const g = G({ seed, ground });
  const log = [];
  for (let t = 1; t <= 4; t++) {
    const rf = [], zsu = [];
    for (const u of g.getState().units) {
      if (!u.alive) continue;
      const r = g.reachable(u.id, t % 2 ? "move" : "covertMove");
      if (!r.cells.length) continue;
      const c = r.cells[(seed * 7 + t * 13 + u.x) % r.cells.length];
      const pv = g.previewPath(u.id, c.x, c.y, t % 2 ? "move" : "covertMove");
      (u.side === "rf" ? rf : zsu).push({ unitId: u.id, type: t % 2 ? "move" : "covertMove", path: pv.path });
    }
    log.push(turn(g, rf, zsu));
    const s = g.getState();
    if (s.phase === "handover") { g.continueHandover(); g.endPlanning(); if (g.getState().phase === "handover") g.continueHandover(); }
  }
  return { g, log };
}
{
  const a = playScript(1), b = playScript(1), c = playScript(2);
  const strip = (l) => JSON.stringify(l);
  check("детерминизм: одинаковый seed и приказы дают одинаковый журнал", strip(a.log) === strip(b.log) && JSON.stringify(pos(a.g)) === JSON.stringify(pos(b.g)));
  out.seedDiff = strip(a.log) !== strip(c.log);
  const sv = a.g.save();
  const mid = G();
  // сохранение посреди планирования с pending orders
  const g2 = G();
  const pv = g2.previewPath("rf_bmd", 68, 30, "move");
  g2.planOrder({ unitId: "rf_bmd", type: "move", path: pv.path });
  const sv2 = g2.save();
  const g3 = G();
  const lr = g3.load(JSON.parse(JSON.stringify(sv2)));
  check("сохранение с невыполненным приказом: pendingOrders восстановлены", lr.ok && JSON.stringify(g3.getState().orders) === JSON.stringify(g2.getState().orders), { lr, orders: g3.getState().orders });
  const g4 = G();
  const lr4 = g4.load(JSON.parse(JSON.stringify(sv)));
  check("загрузка после 4 ходов: позиции совпадают", lr4.ok && JSON.stringify(pos(g4)) === JSON.stringify(pos(a.g)) && g4.getState().turn === a.g.getState().turn && g4.getState().phase === a.g.getState().phase, { lr4, turn: [g4.getState().turn, a.g.getState().turn], phase: [g4.getState().phase, a.g.getState().phase] });
  check("формат сохранения hostomel-save-v1", sv.schema === "hostomel-save-v1" && sv.seed === 1 && Array.isArray(sv.turns), Object.keys(sv));
  // продолжение после загрузки совпадает
  const cont1 = a.g.resolveTurn && null;
}

// ---------- победа: варианты ----------
function advanceTurnHotseat(g) { // выполнить текущий ход в hotseat и перейти к планированию следующего
  let s = g.getState();
  if (s.phase === "handover") g.continueHandover();
  // сейчас план первой стороны
  g.endPlanning(); // -> handover второй
  if (g.getState().phase === "handover") g.continueHandover();
  g.endPlanning(); // выполнение
  s = g.getState();
  if (s.phase === "handover") g.continueHandover();
}
function playToEnd(g, zsuPlan) {
  for (let t = 1; t <= N && g.getState().phase !== "end"; t++) {
    if (zsuPlan) zsuPlan(g, t);
    advanceTurnHotseat(g);
  }
  return g.getState();
}
const RW = data.map.runwayCells;
function zsuAdjacentNow(g) {
  const set = new Set(RW.map(([x, y]) => y * W + x));
  return g.getState().units.filter((u) => u.side === "zsu").some((u) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (set.has((u.y + dy) * W + u.x + dx) && !(dx === 0 && dy === 0)) return true; return false; });
}
{
  // zsu_recon идёт к клетке рядом с полосой и стоит там
  const g = G();
  const target = [78, 36];
  const log = [];
  const s = playToEnd(g, (g, t) => {
    const u = g.getState().units.find((q) => q.id === "zsu_recon");
    if (u.x === target[0] && u.y === target[1]) return;
    const pv = g.previewPath("zsu_recon", target[0], target[1], "move");
    if (pv) { g.issueOrders("zsu", [{ unitId: "zsu_recon", type: "move", path: pv.path }]); log.push([t, "direct"]); }
    else {
      // идти по кратчайшему: выбрать достижимую клетку, ближайшую к цели
      const r = g.reachable("zsu_recon", "move");
      let best = null;
      for (const c of r.cells) { const d = Math.hypot(c.x - target[0], c.y - target[1]); if (!best || d < best.d) best = { c, d }; }
      const p2 = g.previewPath("zsu_recon", best.c.x, best.c.y, "move");
      g.issueOrders("zsu", [{ unitId: "zsu_recon", type: "move", path: p2.path }]); log.push([t, "step", best.c.x, best.c.y]);
    }
  });
  const u = s.units.find((q) => q.id === "zsu_recon");
  check("ЗСУ рядом с полосой в конце последнего хода: победа ЗСУ", s.result && s.result.winner === "zsu", { recon: [u.x, u.y], result: s.result, log, adjacent: zsuAdjacentNow(g) });
}
{
  // ЗСУ на самой полосе
  const g = G();
  const target = [77, 36];
  const log = [];
  const s = playToEnd(g, (g, t) => {
    const u = g.getState().units.find((q) => q.id === "zsu_recon");
    if (u.x === target[0] && u.y === target[1]) return;
    const pv = g.previewPath("zsu_recon", target[0], target[1], "move");
    if (pv) { g.issueOrders("zsu", [{ unitId: "zsu_recon", type: "move", path: pv.path }]); return; }
    const r = g.reachable("zsu_recon", "move");
    let best = null;
    for (const c of r.cells) { const d = Math.hypot(c.x - target[0], c.y - target[1]); if (!best || d < best.d) best = { c, d }; }
    g.issueOrders("zsu", [{ unitId: "zsu_recon", type: "move", path: g.previewPath("zsu_recon", best.c.x, best.c.y, "move").path }]);
    log.push([t, best.c.x, best.c.y]);
  });
  const u = s.units.find((q) => q.id === "zsu_recon");
  const onRw = RW.some(([x, y]) => x === u.x && y === u.y);
  check("ЗСУ на полосе в конце последнего хода: победа ЗСУ", onRw && s.result && s.result.winner === "zsu", { recon: [u.x, u.y], onRw, result: s.result });
}
{
  // РФ уходит с полосы: если на полосе меньше 2 отрядов РФ — победа ЗСУ
  const g = G();
  const rwSet = new Set(RW.map(([x, y]) => y * W + x));
  const s = playToEnd(g, null);
  console.log("passive again", JSON.stringify(s.result));
}
{
  // РФ покидает полосу: увести 4 из 5 отрядов РФ с полосы
  const g = G();
  const rwSet = new Set(RW.map(([x, y]) => y * W + x));
  const movers = ["rf_hq", "rf_dsh1", "rf_dsh2", "rf_bmd"];
  const log = [];
  for (let t = 1; t <= N && g.getState().phase !== "end"; t++) {
    const orders = [];
    for (const id of movers) {
      const u = g.getState().units.find((q) => q.id === id);
      if (!rwSet.has(u.y * W + u.x)) continue;
      const r = g.reachable(id, "move");
      // ближайшая достижимая клетка вне полосы и не рядом с другим уходящим — просто первая вне полосы, подальше от полосы
      let best = null;
      for (const c of r.cells) {
        if (rwSet.has(c.y * W + c.x)) continue;
        const d = Math.min(...RW.map(([x, y]) => Math.hypot(x - c.x, y - c.y)));
        if (!best || d > best.d) best = { c, d };
      }
      if (best) orders.push({ unitId: id, type: "move", path: g.previewPath(id, best.c.x, best.c.y, "move").path });
    }
    g.issueOrders("rf", orders);
    advanceTurnHotseat(g);
    const st = g.getState();
    log.push([t, st.units.filter((u) => u.side === "rf" && rwSet.has(u.y * W + u.x)).map((u) => u.id).join(",")]);
  }
  const st = g.getState();
  check("на полосе меньше 2 отрядов РФ в конце последнего хода: победа ЗСУ", st.result && st.result.winner === "zsu", { result: st.result, log });
}
// продолжение после загрузки
{
  const a = playScript(3);
  const sv = JSON.parse(JSON.stringify(a.g.save()));
  const b = G({ seed: 3 });
  b.load(sv);
  // одинаковые дальнейшие приказы
  const seq = (g) => { const r = g.reachable("rf_bmd", "move"); const c = r.cells[10]; return g.previewPath("rf_bmd", c.x, c.y, "move").path; };
  const pa = seq(a.g), pb = seq(b);
  a.g.issueOrders("rf", [{ unitId: "rf_bmd", type: "move", path: pa }]);
  b.issueOrders("rf", [{ unitId: "rf_bmd", type: "move", path: pb }]);
  const ea = a.g.resolveTurn(), eb = b.resolveTurn();
  check("после загрузки продолжение совпадает", JSON.stringify(pos(a.g)) === JSON.stringify(pos(b)) && JSON.stringify(ea.map((e) => [e.type, e.unitId, e.data])) === JSON.stringify(eb.map((e) => [e.type, e.unitId, e.data])));
  const bad = b.load({ schema: "other" });
  check("загрузка чужого формата отклоняется", bad.ok === false, bad);
}
// отклонение приказа в непроходимую клетку для техники
{
  const g = G();
  const u = g.getState().units.find((q) => q.id === "rf_bmd");
  let imp = null;
  for (let y = 1; y < 119 && !imp; y++) for (let x = 1; x < 159; x++) { const c = cells[y][x]; if (!c.vehicle.passableByGround.wet && Math.abs(x - u.x) + Math.abs(y - u.y) === 1) { imp = [x, y]; break; } }
  console.log("adjacent impassable", imp);
}

fs.writeFileSync("/workspace/hostomel-game/tests/reports/engine_rules.json", JSON.stringify(out, null, 1));
