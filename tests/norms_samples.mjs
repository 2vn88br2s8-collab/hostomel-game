// N-T1: таблица «тип × режим × местность → тайлов за ход», зона контакта, баланс.
import fs from "node:fs";
import { createGame } from "../engine/index.js";
const D = "/workspace/hostomel-game/data/";
const J = (f) => JSON.parse(fs.readFileSync(D + f, "utf8"));
const data = { map: J("map.json"), terrain: J("terrain.json"), rules: J("rules.json"), cells: J("cells.json"), unitTypes: J("unit_types.json"), scenario: J("scenario.json"), weather: J("weather.json") };
const C = data.cells.cells, W = data.map.width, H = data.map.height;
const out = { samples: [], contact: [], balance: {}, misc: [] };

function findCell(pred) { for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (pred(C[y][x], x, y)) return [x, y]; return null; }
const open = (c) => c.buildingDensity < 10 && c.treeCover < 20 && c.water < 10 && c.marsh < 30 && c.legacy !== "M" && c.legacy !== "V";
const samples = {
  "мощёная дорога": findCell((c) => c.vehicle.mode === "road" && c.roadSurface === "paved" && !c.bridge && c.roadClass !== "runway"),
  "ВПП": findCell((c) => c.roadClass === "runway"),
  "мост": findCell((c) => c.bridge),
  "гравий": findCell((c) => c.vehicle.mode === "road" && c.roadSurface === "firm"),
  "грунтовка": findCell((c) => c.vehicle.mode === "road" && c.roadSurface === "dirt"),
  "поле (вне дорог, открыто)": findCell((c) => c.vehicle.mode === "offroad" && c.vehicle.passable && open(c)),
  "лес (посадки ≥40%)": findCell((c) => c.vehicle.mode === "offroad" && c.vehicle.passable && c.treeCover >= 40 && c.treeCover < 60 && c.buildingDensity < 10),
  "застройка (10–25%)": findCell((c) => c.vehicle.mode === "offroad" && c.vehicle.passable && c.buildingDensity >= 10 && c.buildingDensity < 25 && c.treeCover < 20),
  "болото/пойма (пехота)": findCell((c) => c.infantry.mode === "offroad" && (c.marsh >= 30 || c.legacy === "M") && c.water < 10),
  "вода (брод пехоты)": findCell((c) => c.infantry.mode === "offroad" && (c.water >= 10 || c.legacy === "V") && !c.bridge),
  "непроходимо для техники": findCell((c) => !c.vehicle.passableByGround.wet && c.vehicle.mode === "offroad"),
};
out.sampleCells = samples;
console.log(JSON.stringify(samples));

const types = Object.keys(data.unitTypes.types);
const unitOfType = {};
for (const u of data.scenario.units) if (!unitOfType[u.type]) unitOfType[u.type] = u;
for (const ground of ["dry", "wet", "mud"]) {
  const g = createGame(data, { seed: 1, ground, contactRadiusCells: 0 }); g.startMatch("rf");
  for (const t of types) {
    const u = unitOfType[t];
    for (const [name, xy] of Object.entries(samples)) {
      if (!xy) continue;
      for (const ot of ["move", "covertMove"]) {
        const e = g.explainMove(u.id, xy[0], xy[1], ot);
        const sp = data.unitTypes.types[t].speedKmh;
        out.samples.push({ ground, type: t, mobility: u.mobility, terrain: name, cell: xy, order: ot, regime: e.regime, road: e.road, passable: e.passable, base: e.baseSpeedKmh, mult: e.multiplier, speed: +e.speedKmh.toFixed(3), tiles: +e.tilesPerTurn.toFixed(3), expectTiles: e.passable ? +(e.baseSpeedKmh * e.multiplier * 2).toFixed(3) : 0 });
      }
    }
  }
}
// формула tiles = base*mult*2
const badFormula = out.samples.filter((s) => s.passable && Math.abs(s.tiles - s.base * s.mult * 2) > 0.002);
console.log("formula mismatches", badFormula.length);
out.badFormula = badFormula;

// печать таблицы для wet, move
for (const s of out.samples.filter((s) => s.ground === "wet")) console.log([s.type, s.terrain, s.order, s.regime, s.passable, s.base, s.mult, s.speed, s.tiles].join(" | "));

// Этап 2: зона контакта считается только от известных противников стороны (обнаруженных и маркеров
// потерянного контакта), чтобы предпросмотр движения не раскрывал скрытых противников. Это намеренное изменение.
function knownEnemies(g, side) {
  const v = g.viewFor(side);
  return [...v.units.filter((u) => u.side !== side && u.contact === "detected"), ...(v.contacts || [])].map((u) => ({ id: u.id, x: u.x, y: u.y, contact: u.contact }));
}

// ---- зона контакта ----
{
  const g = createGame(data, { seed: 1 }); g.startMatch("rf");
  const units = g.getState().units;
  out.contactKnown = { rf: knownEnemies(g, "rf"), zsu: knownEnemies(g, "zsu"), rule: "known enemies only (stage 2)" };
  console.log("known enemies", JSON.stringify(out.contactKnown));
  // для дорожных клеток рядом с известным противником
  let inC = 0, outC = 0, bad = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const e = g.explainMove("rf_bmd", x, y, "move");
    if (!e.road || !e.passable) continue;
    let dmin = Infinity;
    for (const u of knownEnemies(g, "rf")) dmin = Math.min(dmin, Math.hypot(u.x - x, u.y - y));
    const shouldCombat = dmin <= 5 + 1e-9;
    if (shouldCombat) inC++; else outC++;
    if ((e.regime === "combat") !== shouldCombat || e.inContact !== shouldCombat) bad.push({ x, y, dmin, regime: e.regime });
    // граница: ровно
  }
  out.contact.push({ unit: "rf_bmd", roadCellsInContact: inC, roadCellsOut: outC, mismatches: bad.length, examples: bad.slice(0, 5) });
  console.log("contact rf_bmd", inC, outC, "mismatch", bad.length, JSON.stringify(bad.slice(0, 5)));
  let bad2 = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const e = g.explainMove("zsu_inf", x, y, "move");
    if (!e.road || !e.passable) continue;
    let dmin = Infinity;
    for (const u of knownEnemies(g, "zsu")) dmin = Math.min(dmin, Math.hypot(u.x - x, u.y - y));
    if ((e.regime === "combat") !== (dmin <= 5 + 1e-9)) bad2.push({ x, y, dmin, regime: e.regime });
  }
  console.log("contact zsu_inf mismatch", bad2.length, JSON.stringify(bad2.slice(0, 5)));
  out.contact.push({ unit: "zsu_inf", mismatches: bad2.length, examples: bad2.slice(0, 5) });
  // covert в зоне контакта остаётся covert; вне дорог combat
  const rc = samples["мощёная дорога"];
}
fs.writeFileSync("/workspace/hostomel-game/tests/reports/norms_samples.json", JSON.stringify(out, null, 1));
