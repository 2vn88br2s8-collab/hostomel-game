// Баланс: кратчайшее время (в ходах) до полосы и до соседних с полосой клеток.
import fs from "node:fs";
import { createGame } from "../engine/index.js";
import { createMovement } from "../engine/movement.js";
import { normalizeData } from "../engine/data.js";
const D = "/workspace/hostomel-game/data/";
const J = (f) => JSON.parse(fs.readFileSync(D + f, "utf8"));
const data = { map: J("map.json"), terrain: J("terrain.json"), rules: J("rules.json"), cells: J("cells.json"), unitTypes: J("unit_types.json"), scenario: J("scenario.json"), weather: J("weather.json") };
const W = data.map.width, H = data.map.height;
const rw = data.map.runwayCells;
const rwSet = new Set(rw.map(([x, y]) => y * W + x));
const adj = new Set();
for (const [x, y] of rw) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < W && ny < H && !rwSet.has(ny * W + nx)) adj.add(ny * W + nx); }
// также клетки рядом с полосой, которые сами полоса? нет.
// Цель «рядом» для победы: ЗСУ на клетке, соседней с полосой. Клетка может быть дорогой.

function dijkstraAll(M, unit, sx, sy, contact, kind = "move") {
  const dist = new Map(); const key = (x, y) => y * W + x;
  dist.set(key(sx, sy), 0);
  const open = [[0, sx, sy]];
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  while (open.length) {
    let bi = 0; for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
    const [d, x, y] = open.splice(bi, 1)[0];
    if (d > dist.get(key(x, y)) + 1e-9) continue;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      if (dx && dy && !M.cellProps(unit.mobility, x + dx, y).passable && !M.cellProps(unit.mobility, x, y + dy).passable) continue;
      const sc = M.stepCost(unit, x, y, nx, ny, kind, undefined, contact);
      if (!sc) continue;
      const nd = d + sc.cost, k = key(nx, ny);
      if (!dist.has(k) || nd < dist.get(k) - 1e-9) { dist.set(k, nd); open.push([nd, nx, ny]); }
    }
  }
  return dist;
}
function best(dist, set) { let b = Infinity, at = null; for (const k of set) if (dist.has(k) && dist.get(k) < b) { b = dist.get(k); at = [k % W, Math.floor(k / W)]; } return { turns: b, at }; }
const turnsNeeded = (c) => (c === Infinity ? null : Math.max(1, Math.ceil(c - 1e-9)));

const results = [];
for (const ground of ["wet", "dry"]) {
  const nd = normalizeData(data); nd.ground = ground;
  const M = createMovement(nd);
  const g = createGame(data, { seed: 1, ground }); g.startMatch("hotseat");
  const units = g.getState().units;
  const rfPos = units.filter((u) => u.side === "rf").map((u) => [u.x, u.y]);
  for (const u of units.filter((u) => u.side === "zsu")) {
    const row = { ground, id: u.id, type: u.type, from: [u.x, u.y] };
    for (const [label, contact] of [["с зоной контакта (РФ на старте)", rfPos], ["без зоны контакта", null]]) {
      const dist = dijkstraAll(M, u, u.x, u.y, contact);
      const a = best(dist, rwSet), b = best(dist, adj);
      row[label] = { runwayTurns: +a.turns.toFixed(2), runwayBy: turnsNeeded(a.turns), runwayCell: a.at, adjTurns: +b.turns.toFixed(2), adjBy: turnsNeeded(b.turns), adjCell: b.at };
    }
    // скрытно
    const dc = dijkstraAll(M, u, u.x, u.y, rfPos, "covertMove");
    const bc = best(dc, adj);
    row.covertAdjTurns = +bc.turns.toFixed(2);
    results.push(row);
    console.log(ground, u.id, u.x + "," + u.y, JSON.stringify(row["с зоной контакта (РФ на старте)"]), "| без контакта", JSON.stringify(row["без зоны контакта"]), "| скрытно рядом", row.covertAdjTurns);
  }
  // подкрепление РФ: зона atk_reinforce [0,0,30,20]; считаем для БМД и пехоты от каждой проходимой клетки зоны минимум
  const zone = data.scenario.deploymentZones.find((z) => z.id === "atk_reinforce");
  const [x0, y0, x1, y1] = zone.rect;
  for (const tid of ["rf_bmd", "rf_dsh1"]) {
    const u = units.find((q) => q.id === tid);
    let bestR = Infinity, bestA = Infinity, from = null;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (!M.cellProps(u.mobility, x, y).passable) continue;
      const dist = dijkstraAll(M, u, x, y, null);
      const a = best(dist, rwSet);
      if (a.turns < bestR) { bestR = a.turns; from = [x, y]; }
    }
    results.push({ ground, reinforcement: tid, bestRunwayTurns: +bestR.toFixed(2), by: turnsNeeded(bestR), from });
    console.log(ground, "подкрепление", tid, "лучшее время до полосы", bestR.toFixed(2), "ходов, от", from);
  }
}
// стартовые позиции РФ на полосе
{
  const g = createGame(data, { seed: 1 }); g.startMatch("hotseat");
  const on = g.getState().units.filter((u) => u.side === "rf" && rwSet.has(u.y * W + u.x)).map((u) => u.id);
  console.log("РФ на полосе в начале:", on.length, on.join(","));
  results.push({ rfOnRunwayStart: on });
}
fs.writeFileSync("/workspace/hostomel-game/tests/reports/balance.json", JSON.stringify(results, null, 1));
