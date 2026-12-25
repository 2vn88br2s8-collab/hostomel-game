// Тест движка этапа 2.0: столкновения, победа, сохранение, детерминизм, нормативы движения, баланс.
// Переведён на гексовую сетку 100 м (data/scenario_hex.json, engine/hex.js) и правило победы по контролю зоны ВПП.
import fs from "node:fs";
import { createGame } from "../engine/index.js";
import { hexNeighbors, isHexAdjacent, hexGridDist } from "../engine/hex.js";
const D = "/workspace/hostomel-game/data/";
const J = (f) => JSON.parse(fs.readFileSync(D + f, "utf8"));
const data = { map: J("map_hex.json"), terrain: J("terrain.json"), rules: J("rules.json"), cells: J("cells_hex.json"), unitTypes: J("unit_types.json"), scenario: J("scenario_hex.json"), weather: J("weather.json") };
const out = { checks: [], samples: [], balance: {} };
const N = data.scenario.turns; // число ходов сценария
const check = (name, ok, detail) => { out.checks.push({ name, ok: !!ok, detail }); console.log((ok ? "OK   " : "FAIL ") + name + (detail !== undefined ? " — " + JSON.stringify(detail) : "")); };
const G = (opts = {}) => { const g = createGame(data, Object.assign({ seed: 1 }, opts)); g.startMatch("hotseat"); return g; };
const pos = (g) => Object.fromEntries(g.getState().units.map((u) => [u.id, [u.x, u.y]]));
const W = data.map.width;
const cells = data.cells.cells;
const key = (x, y) => y * W + x;

function turn(g, rf, zsu) { g.issueOrders("rf", rf || []); g.issueOrders("zsu", zsu || []); return g.resolveTurn(); }
const halted = (ev) => ev.filter((e) => e.type === "moveHalted").map((e) => [e.unitId, e.data.reason]);

// ---------- столкновения (гексы 100 м) ----------
const unitOf = (g, id) => g.getState().units.find((u) => u.id === id);
const occKeys = (g) => new Set(g.getState().units.filter((u) => u.alive).map((u) => u.x + "," + u.y));
const eqp = (a, b) => a[0] === b[0] && a[1] === b[1];
function nextPlan(g) {
  if (g.getState().phase === "end") return;
  if (g.getState().phase === "handover") g.continueHandover();
  if (g.getState().phase === "plan") g.endPlanning();
  if (g.getState().phase === "handover") g.continueHandover();
}
// Два своих отряда идут в один свободный гекс и приходят туда на одном шаге.
function findSameTile(g, side) {
  const us = g.getState().units.filter((u) => u.alive && u.side === side);
  const occ = occKeys(g);
  for (let i = 0; i < us.length; i++) for (let j = i + 1; j < us.length; j++) {
    const rb = new Set(g.reachable(us[j].id, "move").cells.map((c) => c.x + "," + c.y));
    for (const c of g.reachable(us[i].id, "move").cells) {
      const k = c.x + "," + c.y;
      if (occ.has(k) || !rb.has(k)) continue;
      const pa = g.previewPath(us[i].id, c.x, c.y, "move");
      const pb = g.previewPath(us[j].id, c.x, c.y, "move");
      if (pa && pb && pa.path.length && pa.path.length === pb.path.length) return { a: us[i], b: us[j], pa: pa.path, pb: pb.path, target: [c.x, c.y] };
    }
  }
  return null;
}
// Подвести mover к anchor так, чтобы они стали соседними гексами.
function bringAdjacent(g, moverId, anchorId, maxTurns = 10) {
  for (let t = 0; t < maxTurns; t++) {
    const m = unitOf(g, moverId), a = unitOf(g, anchorId);
    if (isHexAdjacent(m.x, m.y, a.x, a.y)) return true;
    const occ = occKeys(g);
    const spots = hexNeighbors(a.x, a.y).filter(([x, y]) => !occ.has(x + "," + y));
    let path = null;
    for (const [x, y] of spots) {
      const pv = g.previewPath(moverId, x, y, "move");
      if (pv && pv.path.length) { path = pv.path; break; }
    }
    if (!path) {
      let best = null;
      for (const c of g.reachable(moverId, "move").cells) {
        if (occ.has(c.x + "," + c.y)) continue;
        const d = Math.min(...spots.map(([x, y]) => hexGridDist(c.x, c.y, x, y)));
        if (!best || d < best.d) best = { c, d };
      }
      if (!best || best.d >= Math.min(...spots.map(([x, y]) => hexGridDist(m.x, m.y, x, y)))) return false;
      const pv = g.previewPath(moverId, best.c.x, best.c.y, "move");
      if (!pv || !pv.path.length) return false;
      path = pv.path;
    }
    const order = [{ unitId: moverId, type: "move", path }];
    turn(g, m.side === "rf" ? order : [], m.side === "zsu" ? order : []);
    nextPlan(g);
  }
  const m = unitOf(g, moverId), a = unitOf(g, anchorId);
  return isHexAdjacent(m.x, m.y, a.x, a.y);
}
{
  const g = G();
  const f = findSameTile(g, "rf");
  if (!f) check("столкновение sameTile: найдена общая цель", false, pos(g));
  else {
    const ev = turn(g, [{ unitId: f.a.id, type: "move", path: f.pa }, { unitId: f.b.id, type: "move", path: f.pb }]);
    const p = pos(g);
    const h = halted(ev);
    check("столкновение sameTile: оба остаются в предыдущем гексе", !eqp(p[f.a.id], f.target) && !eqp(p[f.b.id], f.target) && h.filter((x) => x[1] === "sameTile").length === 2, { units: [f.a.id, f.b.id], target: f.target, pos: [p[f.a.id], p[f.b.id]], halted: h });
  }
}
{
  // occupied: свой отряд идёт в гекс стоящего своего отряда
  const g = G();
  const us = g.getState().units.filter((u) => u.alive && u.side === "rf");
  let found = null;
  for (const mover of us) for (const stand of us) {
    if (mover.id === stand.id || found) continue;
    const pv = g.previewPath(mover.id, stand.x, stand.y, "move");
    if (pv && pv.path.length) found = { mover, stand, path: pv.path };
  }
  if (!found) check("вход в гекс неподвижного отряда: найден путь", false, pos(g));
  else {
    const ev = turn(g, [{ unitId: found.mover.id, type: "move", path: found.path }]);
    const p = pos(g);
    const h = halted(ev);
    check("вход в гекс неподвижного отряда: остановка (occupied)", !eqp(p[found.mover.id], [found.stand.x, found.stand.y]) && h.some((x) => x[0] === found.mover.id && x[1] === "occupied"), { mover: found.mover.id, stand: found.stand.id, pos: p[found.mover.id], halted: h, path: found.path });
  }
}
{
  const g = G();
  const us = g.getState().units;
  const pair = us.find((a) => us.some((b) => a.id < b.id && a.side === b.side && isHexAdjacent(a.x, a.y, b.x, b.y)));
  console.log("adjacent pair", pair ? pair.id : null);
}
{
  // swap: rf_pzrk подходит к rf_hq, затем оба меняются местами
  const g = G({ contactRadiusCells: 0 });
  const ready = bringAdjacent(g, "rf_pzrk", "rf_hq");
  let p = pos(g);
  const a = p.rf_pzrk, b = p.rf_hq;
  if (ready && isHexAdjacent(a[0], a[1], b[0], b[1])) {
    const ev = turn(g, [{ unitId: "rf_pzrk", type: "move", path: [b] }, { unitId: "rf_hq", type: "move", path: [a] }]);
    p = pos(g);
    const h = halted(ev);
    check("обмен местами: оба остаются (swap)", eqp(p.rf_pzrk, a) && eqp(p.rf_hq, b) && h.filter((x) => x[1] === "swap").length === 2, { before: [a, b], after: [p.rf_pzrk, p.rf_hq], halted: h });
  } else check("обмен местами: подготовка", false, { a, b });
}
{
  // following: rf_hq уходит из своего гекса, rf_pzrk входит в освободившийся гекс
  const g = G({ contactRadiusCells: 0 });
  const ready = bringAdjacent(g, "rf_pzrk", "rf_hq");
  let p = pos(g);
  const a = p.rf_pzrk, b = p.rf_hq;
  const occ = occKeys(g);
  const leave = hexNeighbors(b[0], b[1]).find(([x, y]) => !occ.has(x + "," + y) && !(x === a[0] && y === a[1]) && g.previewPath("rf_hq", x, y, "move"));
  if (!ready || !leave) check("следование: подготовка", false, { a, b, leave });
  else {
    const L = [leave[0], leave[1]];
    const ev = turn(g, [{ unitId: "rf_hq", type: "move", path: [L] }, { unitId: "rf_pzrk", type: "move", path: [b] }]);
    p = pos(g);
    check("следование: вход в гекс уходящего отряда разрешён", eqp(p.rf_hq, L) && eqp(p.rf_pzrk, b), { before: [a, b], leave: L, after: [p.rf_pzrk, p.rf_hq], halted: halted(ev) });
    out.following = { before: [a, b], after: [p.rf_pzrk, p.rf_hq], halted: halted(ev) };
  }
}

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
  const rc = g2.reachable("rf_bmd", "move").cells;
  const pv = rc.length ? g2.previewPath("rf_bmd", rc[0].x, rc[0].y, "move") : null;
  if (pv && pv.path.length) g2.planOrder({ unitId: "rf_bmd", type: "move", path: pv.path });
  const sv2 = g2.save();
  const g3 = G();
  const lr = g3.load(JSON.parse(JSON.stringify(sv2)));
  check("сохранение с невыполненным приказом: pendingOrders восстановлены", lr.ok && JSON.stringify(g3.getState().orders) === JSON.stringify(g2.getState().orders), { lr, orders: g3.getState().orders });
  const g4 = G();
  const lr4 = g4.load(JSON.parse(JSON.stringify(sv)));
  check("загрузка после 4 ходов: позиции совпадают", lr4.ok && JSON.stringify(pos(g4)) === JSON.stringify(pos(a.g)) && g4.getState().turn === a.g.getState().turn && g4.getState().phase === a.g.getState().phase, { lr4, turn: [g4.getState().turn, a.g.getState().turn], phase: [g4.getState().phase, a.g.getState().phase] });
  check("формат сохранения hostomel-save-v2 (гексы)", sv.schema === "hostomel-save-v2" && sv.seed === 1 && Array.isArray(sv.turns), Object.keys(sv));
  const cont1 = a.g.resolveTurn && null;
}

// ---------- победа: контроль зоны ВПП боеспособными отрядами (шаг 1) ----------
{
  const g = G();
  for (let t = 1; t <= N && g.getState().phase !== "end"; t++) { turn(g); nextPlan(g); }
  const s = g.getState();
  check(N + " ходов без приказов: победа РФ", s.phase === "end" && s.result && s.result.winner === "rf", s.result);
  out.passive = s.result;
}
{
  const g = G();
  turn(g);
  check("победа не объявляется до конца последнего хода", g.getState().result === null && g.getState().turn === 2, { turn: g.getState().turn });
}
const FAR = { rf_hq: [5, 110], rf_bmd: [35, 115], rf_pzrk: [5, 90], rf_ptrk: [25, 115],
  zsu_hq: [150, 110], zsu_ptrk: [140, 110], zsu_pzrk: [150, 90], zsu_mortar: [130, 115], zsu_recon: [120, 115] };
function Gpos(patch, opts = {}) {
  const sc = JSON.parse(JSON.stringify(data.scenario));
  const all = Object.assign({}, FAR, patch);
  for (const u of sc.units) if (all[u.id]) { u.x = all[u.id][0]; u.y = all[u.id][1]; }
  const g = createGame(Object.assign({}, data, { scenario: sc }), Object.assign({ seed: 1 }, opts));
  g.startMatch("hotseat");
  return g;
}
function playOut(g) {
  for (let t = 1; t <= N && g.getState().phase !== "end"; t++) { turn(g); nextPlan(g); }
  return g.getState();
}
const RW = [63, 8], RW2 = [64, 9];
const ADJ1 = [64, 8], ADJ2 = [63, 7];
{
  // один боеспособный отряд ЗСУ на гексе, соседнем с ВПП
  const g = Gpos({ rf_dsh1: RW, rf_dsh2: RW2, zsu_inf: ADJ1, zsu_hq: [150, 110] });
  const z = unitOf(g, "zsu_inf");
  const adj = hexNeighbors(z.x, z.y).some(([x, y]) => data.map.runwayCells.some(([rx, ry]) => rx === x && ry === y));
  const s = playOut(g);
  check("один отряд ЗСУ рядом с ВПП не ломает победу РФ к " + N + "-му ходу", adj && s.phase === "end" && s.result && s.result.winner === "rf", { adj, result: s.result, rc: s.runwayControl });
}
{
  // два боеспособных отряда ЗСУ удерживают зону ВПП 3 хода подряд
  const g = Gpos({ rf_dsh1: [5, 100], rf_dsh2: [15, 110], zsu_inf: ADJ1, zsu_hq: ADJ2 });
  const s = playOut(g);
  check("2+ боеспособных отряда ЗСУ удерживают зону ВПП 3 хода подряд: досрочная победа ЗСУ", s.phase === "end" && s.result && s.result.winner === "zsu" && s.result.code === "runwayHeldByDefense" && s.turn === 3, { turn: s.turn, result: s.result, rc: s.runwayControl });
}
{
  // весь десант РФ выбыл
  const sc = JSON.parse(JSON.stringify(data.scenario));
  sc.units = sc.units.filter((u) => u.side !== "rf");
  const g = createGame(Object.assign({}, data, { scenario: sc }), { seed: 1 });
  g.startMatch("hotseat");
  turn(g);
  const s = g.getState();
  check("весь десант РФ выбыл: досрочная победа ЗСУ", s.phase === "end" && s.result && s.result.winner === "zsu" && s.result.code === "landingForceDestroyed", { turn: s.turn, result: s.result });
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
  for (const [x, y] of hexNeighbors(u.x, u.y)) { const c = cells[y] && cells[y][x]; if (c && !c.vehicle.passableByGround.wet) { imp = [x, y]; break; } }
  console.log("adjacent impassable", imp);
}

fs.writeFileSync("/workspace/hostomel-game/tests/reports/engine_rules.json", JSON.stringify(out, null, 1));
