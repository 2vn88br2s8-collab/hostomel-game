// N-T1: нормативы движения. Сверка explainMove с независимым расчётом по movement_norms.md раздел 7 и rules.json.
import fs from "node:fs";
import { createGame } from "../engine/index.js";
const D = "/workspace/hostomel-game/data/";
const J = (f) => JSON.parse(fs.readFileSync(D + f, "utf8"));
const data = { map: J("map.json"), terrain: J("terrain.json"), rules: J("rules.json"), cells: J("cells.json"), unitTypes: J("unit_types.json"), scenario: J("scenario.json"), weather: J("weather.json") };
const C = data.cells.cells, W = data.map.width, H = data.map.height;
const out = { table: [], mismatches: [], counts: {}, notes: [] };

// Независимая модель по movement_norms.md §7
const ROAD = {
  vehicle: { paved: { dry: 1, wet: 1, frozen: 1, mud: 1 }, firm: { dry: 0.9, wet: 0.6, frozen: 0.9, mud: 0.5 }, dirt: { dry: 0.8, wet: 0.4, frozen: 0.8, mud: 0.3 } },
  infantry: { paved: { dry: 1, wet: 1, frozen: 1, mud: 1 }, firm: { dry: 1, wet: 0.9, frozen: 1, mud: 0.8 }, dirt: { dry: 1, wet: 0.9, frozen: 1, mud: 0.8 } },
};
const OFFG = { vehicle: { dry: 1, wet: 0.6, frozen: 1, mud: 0.4 }, infantry: { dry: 1, wet: 0.9, frozen: 1, mud: 0.75 } };
function expect(c, who, ground) {
  const m = who === "vehicle" ? c.vehicle : c.infantry;
  if (m.mode === "road") {
    const s = c.roadSurface || "paved";
    return { passable: true, road: true, mult: ROAD[who][s][ground] };
  }
  const bd = c.buildingDensity, tc = c.treeCover;
  if (who === "vehicle") {
    let pass = true, mult = 1;
    if (bd >= 40 || tc >= 60) pass = false;
    if (bd >= 25) mult *= 0.35; else if (bd >= 10) mult *= 0.6;
    if (tc >= 40) mult *= 0.35; else if (tc >= 20) mult *= 0.6;
    const water = c.water >= 10 || c.legacy === "V";
    if (water && !c.bridge) pass = false;
    if (c.water >= 50 && !c.bridge) pass = false;
    const marsh = c.marsh >= 30 || c.legacy === "M";
    if (marsh) pass = false;
    if (ground === "mud" && (c.marsh >= 15 || c.legacy === "M")) pass = false;
    mult *= OFFG.vehicle[ground];
    return { passable: pass, road: false, mult: pass ? mult : 0 };
  }
  let mult = 1;
  if (bd >= 25) mult *= 0.7; else if (bd >= 10) mult *= 0.85;
  if (tc >= 40) mult *= 0.6; else if (tc >= 20) mult *= 0.8;
  if (c.marsh >= 30 || c.legacy === "M") mult *= 0.6;
  if (c.water >= 10 || c.legacy === "V") mult *= 0.2;
  mult *= OFFG.infantry[ground];
  return { passable: true, road: false, mult };
}

const types = data.unitTypes.types;
const unitOfType = {};
for (const u of data.scenario.units) if (!unitOfType[u.type]) unitOfType[u.type] = u.id;

// Проверка множителей всех клеток и всех состояний грунта через explainMove (контакт выключен)
for (const ground of ["dry", "wet", "frozen", "mud"]) {
  const g = createGame(data, { seed: 1, ground, contactRadiusCells: 0 }); g.startMatch("rf");
  for (const who of ["vehicle", "infantry"]) {
    const uid = who === "vehicle" ? "rf_bmd" : "zsu_inf";
    let bad = 0, badPass = 0, n = 0, ex = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const e = expect(C[y][x], who, ground);
      const r = g.explainMove(uid, x, y, "move");
      n++;
      if (r.passable !== e.passable) { badPass++; if (ex.length < 3) ex.push({ x, y, eng: r.passable, exp: e.passable, cell: C[y][x] }); }
      else if (e.passable && Math.abs(r.multiplier - e.mult) > 1e-6) { bad++; if (ex.length < 3) ex.push({ x, y, eng: r.multiplier, exp: e.mult, cell: C[y][x] }); }
      if (r.road !== e.road && e.passable) { bad++; }
    }
    out.counts[ground + "/" + who] = { n, badMultiplier: bad, badPassable: badPass, examples: ex };
    console.log(ground, who, "cells", n, "badMult", bad, "badPass", badPass, ex.length ? JSON.stringify(ex).slice(0, 600) : "");
  }
}

// Выбор режима
{
  const g = createGame(data, { seed: 1 }); g.startMatch("rf");
  const info = g.getDataInfo();
  out.dataInfo = info;
  console.log("dataInfo", JSON.stringify(info));
}
fs.writeFileSync("/workspace/hostomel-game/tests/reports/norms_cells.json", JSON.stringify(out, null, 1));
