// tests/symmetry_victory.mjs — режимы победы и симметрия на зеркальной карте.
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, validateSymmetricBudget, normalizeVictoryMode } from "../engine/index.js";
import { hexNeighbors, hexGridDist, offsetToAxial } from "../engine/hex.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const J = (p) => JSON.parse(readFileSync(resolve(root, p), "utf8"));
const base = {
  map: J("data/map_hex.json"), terrain: J("data/terrain.json"), rules: J("data/rules.json"),
  cells: J("data/cells_hex.json"), unitTypes: J("data/unit_types.json"), scenario: J("data/scenario_hex.json"),
  weather: J("data/weather.json"), weapons: J("data/weapons.json"), economy: J("data/economy.json"),
};

let passed = 0, failed = 0;
function check(name, cond, info = "") {
  if (cond) { passed++; console.log("  ✓ " + name); }
  else { failed++; console.log("  ✗ " + name + (info ? " — " + info : "")); }
}

// ---------- зеркальная карта ----------
const MW = 31, MH = 21; // нечётная ширина: отражение столбцов сохраняет чётность odd-q
const fieldCell = (() => { for (const row of base.cells.cells) for (const c of row) if (c.legacy === "F") return c; return null; })();

function mirrorData(mode, extraScenario = {}) {
  const cells = JSON.parse(JSON.stringify(base.cells));
  cells.width = MW; cells.height = MH;
  cells.cells = Array.from({ length: MH }, () => Array.from({ length: MW }, () => JSON.parse(JSON.stringify(fieldCell))));
  const map = JSON.parse(JSON.stringify(base.map));
  map.width = MW; map.height = MH;
  delete map.legacyRows; delete map.runwayCells;
  const scenario = JSON.parse(JSON.stringify(base.scenario));
  scenario.map = undefined;
  scenario.turns = 24;
  scenario.events = [{ id: "ng_d30_runway_fire", type: "artilleryFire", turn: 2, target: "runway" }];
  const mk = (id, side, type, x, y) => ({ id, side, type, x, y });
  const left = [["infantry", 4, 6], ["infantry", 4, 14], ["atgm", 3, 10], ["mortar", 2, 10]];
  scenario.units = [];
  left.forEach(([type, x, y], i) => scenario.units.push(mk("zsu_" + type + i, "zsu", type, x, y)));
  left.forEach(([type, x, y], i) => scenario.units.push(mk("rf_" + type + i, "rf", type, MW - 1 - x, y)));
  scenario.victoryMode = mode;
  const cx = Math.floor(MW / 2);
  const zone = (id, name, cy) => {
    const hexes = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) hexes.push([cx + dx, cy + dy]);
    return { id, name, hexes, pointsPerTurn: 5 };
  };
  // Три крупные одинаковые зоны (радиус 2) вдоль центральной линии — симметрично для запада и востока.
  scenario.captureZones = [zone("n", "Северная", 5), zone("c", "Центральная", 10), zone("s", "Южная", 15)];
  Object.assign(scenario, extraScenario);
  return { map, terrain: base.terrain, rules: base.rules, cells, unitTypes: base.unitTypes, scenario, weather: base.weather, weapons: base.weapons, economy: base.economy };
}

// ---------- симметричный бот: видит только viewFor(side) ----------
let viewCalls = 0;
function botDecide(view, side, mode) {
  viewCalls++;
  if (!view || view.schema !== "hostomel-view-v1" || view.side !== side) throw new Error("бот получил не viewFor своей стороны");
  const own = view.units.filter((u) => u.side === side && u.alive !== false);
  const enemies = view.units.filter((u) => u.side !== side && u.contact === "detected");
  const zones = (view.victoryScore && view.victoryScore.zones) || [];
  const orders = [];
  for (const u of own) {
    if (enemies.length) {
      let best = null, bd = Infinity;
      for (const e of enemies) { const d = hexGridDist(u.x, u.y, e.x, e.y); if (d < bd) { bd = d; best = e; } }
      const inZone = zones.some((z) => z.hexes.some((h) => h[0] === u.x && h[1] === u.y));
    if (best && bd <= 6 && (mode !== "capture" || inZone)) { orders.push({ unitId: u.id, type: "fire", target: { unitId: best.id } }); continue; }
    }
    let tx, ty;
    if (mode === "capture" && zones.length) {
      const idx = own.indexOf(u);
      const pref = zones.length >= 3 ? [zones[0], zones[2], zones[1], zones[1]][idx % 4] : zones[0];
      let bz = pref, bzd = Infinity;
      for (const z of zones) {
        const c = z.hexes[Math.floor(z.hexes.length / 2)];
        const d = hexGridDist(u.x, u.y, c[0], c[1]);
        if (d < bzd) { bzd = d; bz = z; }
      }
      const c = bz.hexes[Math.floor(bz.hexes.length / 2)];
      tx = c[0]; ty = c[1];
      if (u.x === tx && u.y === ty) { orders.push({ unitId: u.id, type: "hold" }); continue; }
    } else if (enemies.length) {
      let best = enemies[0], bd = Infinity;
      for (const e of enemies) { const d = hexGridDist(u.x, u.y, e.x, e.y); if (d < bd) { bd = d; best = e; } }
      tx = best.x; ty = best.y;
    } else {
      tx = Math.floor(MW / 2); ty = u.y;
    }
    // Шаг к цели: соседний гекс, уменьшающий дистанцию.
    // Выбор шага инвариантен к зеркальному отражению: при равной дистанции — гекс ближе
    // к прямой линии «старт → цель» (поперечное отклонение в осевых координатах).
    const [sq, sr] = offsetToAxial(u.x, u.y);
    const [tq, tr] = offsetToAxial(tx, ty);
    const cross = (q, r) => Math.abs((q - sq) * (tr - sr) - (r - sr) * (tq - sq));
    let bestN = null, bd = hexGridDist(u.x, u.y, tx, ty), bc = Infinity;
    for (const [nx, ny] of hexNeighbors(u.x, u.y)) {
      if (nx < 0 || ny < 0 || nx >= MW || ny >= MH) continue;
      const d = hexGridDist(nx, ny, tx, ty);
      const [nq, nr] = offsetToAxial(nx, ny);
      const c = cross(nq, nr);
      if (d < bd || (d === bd && bestN && c < bc)) { bd = d; bc = c; bestN = [nx, ny]; }
    }
    if (bestN) orders.push({ unitId: u.id, type: "move", path: [bestN] });
    else orders.push({ unitId: u.id, type: "hold" });
  }
  return orders;
}

function playMirror(mode, seed) {
  const data = mirrorData(mode);
  const game = createGame(data, { seed, victoryMode: mode });
  game.startMatch("hotseat");
  let guard = 0;
  while (guard++ < 100) {
    const st = game.getState();
    if (st.phase === "end") break;
    if (st.phase === "handover") { game.continueHandover(); continue; }
    const side = st.planningSide;
    // Бот получает ТОЛЬКО вид своей стороны.
    const view = game.viewFor(side);
    const orders = botDecide(view, side, mode);
    game.issueOrders(side, orders);
    game.endPlanning();
  }
  const st = game.getState();
  return { result: st.result, state: st, game };
}

console.log("Режимы победы");
check("normalizeVictoryMode по умолчанию historical", normalizeVictoryMode(undefined) === "historical");

// Исторический: сценарий Гостомеля, скриптовое событие есть
{
  const g = createGame(base, { seed: 1 });
  g.startMatch("hotseat");
  const v = g.viewFor("zsu").victoryScore;
  check("historical по умолчанию и помечен несимметричным", v.mode === "historical" && v.asymmetric === true && v.badge === "несимметричный");
}

for (const mode of ["annihilation", "capture"]) {
  const data = mirrorData(mode);
  const g = createGame(data, { seed: 3, victoryMode: mode });
  g.startMatch("hotseat");
  const v = g.viewFor("rf").victoryScore;
  check(mode + ": симметричный режим, без пометки", v.mode === mode && v.asymmetric === false);
  check(mode + ": контрбатарейный огонь отключён для обеих сторон", v.counterBatteryMode === "off");
  const gb = createGame(data, { seed: 3, victoryMode: mode, counterBatteryMode: "both" });
  check(mode + ": counterBatteryMode=both включает его обеим сторонам", gb.getVictoryScore().counterBatteryMode === "both");
  let ev = 0, guard = 0;
  while (guard++ < 60) {
    const st = g.getState();
    if (st.phase === "end") break;
    if (st.phase === "handover") { g.continueHandover(); continue; }
    g.endPlanning();
  }
  ev = g.getState().log.filter((e) => e.type === "scenarioEvent").length;
  check(mode + ": скриптовые события отключены", ev === 0 && v.scriptedEvents === false);
  const bud = validateSymmetricBudget(data.scenario.units.map((u) => Object.assign({}, base.unitTypes.types[u.type], u)), base.economy, base.weapons, 5);
  check(mode + ": равный бюджет зеркальных сил", bud.ok, JSON.stringify(bud));
}
{
  const hist = mirrorData("historical");
  const g = createGame(hist, { seed: 3 });
  g.startMatch("hotseat");
  let guard = 0;
  while (guard++ < 60) {
    const st = g.getState();
    if (st.phase === "end" || st.turn > 3) break;
    if (st.phase === "handover") { g.continueHandover(); continue; }
    g.endPlanning();
  }
  check("historical: скриптовое событие срабатывает", g.getState().log.some((e) => e.type === "scenarioEvent"));
  check("historical: контрбатарейный режим по умолчанию both", g.getVictoryScore().counterBatteryMode === "both");
}

console.log("Монте-Карло на зеркальной карте (бот видит только viewFor)");
const N = 48;
const summary = {};
for (const mode of ["annihilation", "capture"]) {
  const wins = { zsu: 0, rf: 0, draw: 0 };
  const codes = {};
  for (let i = 0; i < N; i++) {
    const { result } = playMirror(mode, 1000 + i * 31);
    const w = result ? result.winner : "draw";
    wins[w] = (wins[w] || 0) + 1;
    if (result) codes[result.code] = (codes[result.code] || 0) + 1;
  }
  summary[mode] = { wins, codes };
  const zr = wins.zsu / N, rr = wins.rf / N;
  console.log("  " + mode + ": ЗСУ " + wins.zsu + ", РФ " + wins.rf + ", ничьих " + wins.draw + " из " + N + " " + JSON.stringify(codes));
  check(mode + ": победы ЗСУ в пределах 35–65%", zr >= 0.35 && zr <= 0.65, (zr * 100).toFixed(1) + "%");
  check(mode + ": победы РФ в пределах 35–65%", rr >= 0.35 && rr <= 0.65, (rr * 100).toFixed(1) + "%");
  check(mode + ": нет систематического перекоса (|ЗСУ−РФ| ≤ 20% партий)", Math.abs(wins.zsu - wins.rf) / N <= 0.2);
}
check("бот вызывался только через viewFor", viewCalls > 0);

console.log("\nИтог: " + passed + " пройдено, " + failed + " провалено");
process.exit(failed ? 1 : 0);
