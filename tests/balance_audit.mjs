// tests/balance_audit.mjs — Детерминированный аудит баланса и ключевых механик (20 сидов на тактику).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  hexGridDist,
} from "../engine/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));

const DATA = {
  scenario: load("data/scenario_hex.json"),
  map: load("data/map_hex.json"),
  terrain: load("data/terrain.json"),
  rules: load("data/rules.json"),
  cells: load("data/cells_hex.json"),
  unitTypes: load("data/unit_types.json"),
  weather: load("data/weather.json"),
  weapons: load("data/weapons.json"),
  jfsRules: load("data/fire_support/jfs_rules.json"),
};

function findRunwayHexes() {
  if (Array.isArray(DATA.map.runwayCells) && DATA.map.runwayCells.length) {
    return DATA.map.runwayCells.map((c) => (Array.isArray(c) ? [c[0], c[1]] : [c.x, c.y]));
  }
  const out = [];
  const rows = DATA.cells.cells || [];
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y] || [];
    for (let x = 0; x < row.length; x++) {
      const c = row[x];
      if (c && (c.roadClass === "runway" || c.legacy === "P")) out.push([x, y]);
    }
  }
  return out;
}

const RUNWAY_HEXES = findRunwayHexes();
const RUNWAY_CENTER = RUNWAY_HEXES.length
  ? RUNWAY_HEXES[Math.floor(RUNWAY_HEXES.length / 2)]
  : [77, 31];

function unitPersonnel(u) {
  if (!u || u.alive === false) return 0;
  return u.composition?.personnel?.current ?? 0;
}

function unitVehicles(u) {
  if (!u || u.alive === false) return 0;
  return (u.composition?.equipment || []).reduce((acc, e) => acc + (e.present || 0), 0);
}

function totalPersonnel(st, side) {
  return st.units.filter((u) => u.side === side && u.alive !== false).reduce((a, u) => a + unitPersonnel(u), 0);
}

function totalVehicles(st, side) {
  return st.units.filter((u) => u.side === side && u.alive !== false).reduce((a, u) => a + unitVehicles(u), 0);
}

function bestFireTarget(g, u, st) {
  const enemies = st.units.filter((e) => e.side !== u.side && e.alive !== false);
  let best = null;
  for (const e of enemies) {
    const pv = g.previewFire(u.id, { kind: "unit", unitId: e.id });
    if (pv && pv.ok && pv.pHit > 0.01) {
      if (!best || pv.pHit > best.pHit) best = { unit: e, pHit: pv.pHit };
    }
  }
  return best;
}

function stepToward(g, u, targetHex, moveMode = "march", extra = {}) {
  if (u.x === targetHex[0] && u.y === targetHex[1]) return false;
  const reachType = moveMode === "covert" ? "covertMove" : (moveMode === "combat" ? "combat" : "move");
  const reach = g.reachable(u.id, reachType);
  const cells = reach && Array.isArray(reach.cells) ? reach.cells : [];
  if (!cells.length) return false;
  let bestCell = null;
  let bestDist = hexGridDist(u.x, u.y, targetHex[0], targetHex[1]);
  for (const c of cells) {
    if (c.x === u.x && c.y === u.y) continue;
    const d = hexGridDist(c.x, c.y, targetHex[0], targetHex[1]);
    if (d < bestDist) {
      bestDist = d;
      bestCell = c;
    }
  }
  if (!bestCell) return false;
  const pv = g.previewPath(u.id, bestCell.x, bestCell.y, reachType);
  if (!pv || !pv.path || !pv.path.length) return false;
  const ordType = moveMode === "covert" ? "covertMove" : "move";
  const ord = Object.assign({ unitId: u.id, type: ordType, path: pv.path }, extra);
  if (moveMode === "combat") ord.mode = "combat";
  const r = g.planOrder(ord);
  return !!(r && r.ok);
}

function planRfDefense(g, st) {
  for (const u of st.units) {
    if (u.side !== "rf" || u.alive === false) continue;
    if (u.moraleState === "broken" || u.moraleState === "routed") continue;
    const tgt = bestFireTarget(g, u, st);
    if (tgt && tgt.pHit >= 0.04) {
      g.planOrder({ unitId: u.id, type: "fire", target: { kind: "unit", unitId: tgt.unit.id } });
    } else if (st.turn <= 2 && u.mobility !== "vehicle") {
      g.planOrder({ unitId: u.id, type: "dig" });
    } else {
      g.planOrder({ unitId: u.id, type: "hold" });
    }
  }
}

function runTacticMatch(seed, tactic) {
  const g = createGame(DATA, { seed, fogOfWar: false });
  g.startMatch("hotseat");
  const st0 = g.getState();
  const initRfMen = totalPersonnel(st0, "rf");
  const initZsuMen = totalPersonnel(st0, "zsu");
  const initRfVeh = totalVehicles(st0, "rf");
  const initZsuVeh = totalVehicles(st0, "zsu");

  const maxT = st0.maxTurns || 33;
  const targets = {
    zsu_recon: RUNWAY_HEXES[Math.floor(RUNWAY_HEXES.length * 0.35)] || [74, 24],
    zsu_inf: RUNWAY_HEXES[Math.floor(RUNWAY_HEXES.length * 0.5)] || [77, 31],
    zsu_ptrk: RUNWAY_HEXES[Math.floor(RUNWAY_HEXES.length * 0.65)] || [79, 34],
    zsu_pzrk: RUNWAY_HEXES[Math.floor(RUNWAY_HEXES.length * 0.75)] || [80, 35],
    zsu_hq: RUNWAY_CENTER,
  };

  for (let t = 0; t < maxT; t++) {
    const st = g.getState();
    if (st.phase === "ended" || st.winner) break;

    for (let sIdx = 0; sIdx < 2; sIdx++) {
      const cur = g.getState();
      if (cur.phase === "ended" || cur.winner) break;
      const side = cur.planningSide;
      if (side === "rf") {
        planRfDefense(g, cur);
      } else {
        for (const u of cur.units) {
          if (u.side !== "zsu" || u.alive === false) continue;
          if (u.moraleState === "broken" || u.moraleState === "routed") continue;

          if (tactic === "stand_still") {
            g.planOrder({ unitId: u.id, type: "hold" });
          } else if (tactic === "walk_no_fire") {
            if (u.id === "zsu_mortar") {
              g.planOrder({ unitId: u.id, type: "hold" });
            } else {
              const goal = targets[u.id] || RUNWAY_CENTER;
              if (!stepToward(g, u, goal, "march")) {
                g.planOrder({ unitId: u.id, type: "hold" });
              }
            }
          } else if (tactic === "advance_with_fire") {
            const tgt = bestFireTarget(g, u, cur);
            if (u.id === "zsu_mortar") {
              if (tgt) g.planOrder({ unitId: u.id, type: "fire", target: { kind: "unit", unitId: tgt.unit.id } });
              else g.planOrder({ unitId: u.id, type: "hold" });
            } else if (u.id === "zsu_ptrk") {
              if (tgt && tgt.pHit >= 0.14) {
                g.planOrder({ unitId: u.id, type: "fire", target: { kind: "unit", unitId: tgt.unit.id } });
              } else {
                const goal = targets[u.id] || RUNWAY_CENTER;
                if (!stepToward(g, u, goal, "combat")) g.planOrder({ unitId: u.id, type: "hold" });
              }
            } else {
              const goal = targets[u.id] || RUNWAY_CENTER;
              const distGoal = hexGridDist(u.x, u.y, goal[0], goal[1]);
              if (tgt && (tgt.pHit >= 0.18 || distGoal <= 2)) {
                g.planOrder({ unitId: u.id, type: "fire", target: { kind: "unit", unitId: tgt.unit.id } });
              } else {
                const mMode = distGoal > 12 ? "march" : "combat";
                if (!stepToward(g, u, goal, mMode)) {
                  if (tgt) g.planOrder({ unitId: u.id, type: "fire", target: { kind: "unit", unitId: tgt.unit.id } });
                  else g.planOrder({ unitId: u.id, type: "hold" });
                }
              }
            }
          }
        }
      }
      g.endPlanning();
      if (g.getState().phase === "handover") g.continueHandover();
    }
    if (g.getState().phase === "resolve") g.resolveTurn();
  }

  const end = g.getState();
  const v = end.winner ? { winner: end.winner, reason: end.victoryReason } : g.checkVictory();
  return {
    winner: v?.winner || end.winner || "draw",
    turns: end.turn,
    rfMenLost: initRfMen - totalPersonnel(end, "rf"),
    zsuMenLost: initZsuMen - totalPersonnel(end, "zsu"),
    rfVehLost: initRfVeh - totalVehicles(end, "rf"),
    zsuVehLost: initZsuVeh - totalVehicles(end, "zsu"),
  };
}

function summarize(name, results) {
  const n = results.length;
  const rf = results.filter((r) => r.winner === "rf").length;
  const zsu = results.filter((r) => r.winner === "zsu").length;
  const draw = n - rf - zsu;
  const avg = (fn) => (results.reduce((a, r) => a + fn(r), 0) / n).toFixed(1);
  console.log(
    `[${name}] n=${n} | RF=${rf} ZSU=${zsu} Draw=${draw} | avgTurns=${avg((r) => r.turns)} | avgLoss RF=${avg((r) => r.rfMenLost)}m/${avg((r) => r.rfVehLost)}v | ZSU=${avg((r) => r.zsuMenLost)}m/${avg((r) => r.zsuVehLost)}v`
  );
  return { rf, zsu, draw, avgRfMen: +avg((r) => r.rfMenLost), avgZsuMen: +avg((r) => r.zsuMenLost) };
}

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log("  PASS:", name, detail); }
  else { fail++; console.error("  FAIL:", name, detail); }
}

console.log(`Runway hexes found: ${RUNWAY_HEXES.length}, center: [${RUNWAY_CENTER}]`);

const SEEDS = 20;
const s1 = summarize("1. ZSU stand_still vs RF", Array.from({ length: SEEDS }, (_, i) => runTacticMatch(100 + i, "stand_still")));
const s2 = summarize("2. ZSU walk_no_fire vs RF", Array.from({ length: SEEDS }, (_, i) => runTacticMatch(200 + i, "walk_no_fire")));
const s3 = summarize("3. ZSU advance_with_fire vs RF", Array.from({ length: SEEDS }, (_, i) => runTacticMatch(300 + i, "advance_with_fire")));

check("Tactic 1: RF wins >= 90% when ZSU stands still", s1.rf >= 18, `RF=${s1.rf}/20`);
check("Tactic 2: Old 20/20 walk-in exploit is GONE (RF wins >= 75%, ZSU <= 20%)", s2.rf >= 15 && s2.zsu <= 4, `RF=${s2.rf}/20 ZSU=${s2.zsu}/20`);
check("Tactic 3: Tactical advance has real casualties on both sides & is not trivial 20/20", s3.avgRfMen >= 3 && s3.avgZsuMen >= 5 && s3.zsu < 20, `RF=${s3.rf}/20 ZSU=${s3.zsu}/20 loss=${s3.avgRfMen}/${s3.avgZsuMen}`);

// 4. March vs Dismounted AT hit check (50 seeded trials, measuring casualties & morale per vehicle kill)
{
  let marchMenLoss = 0, dismountMenLoss = 0;
  let marchMoraleDrop = 0, dismountMoraleDrop = 0;
  let marchKills = 0, dismountKills = 0;
  const trials = 50;
  for (let i = 0; i < trials; i++) {
    for (const mode of ["march", "dismounted"]) {
      const sc = JSON.parse(JSON.stringify(DATA.scenario));
      const bmd = sc.units.find((u) => u.id === "rf_bmd");
      const ptrk = sc.units.find((u) => u.id === "zsu_ptrk");
      bmd.x = 71; bmd.y = 23;
      ptrk.x = 81; ptrk.y = 32;
      const g = createGame(Object.assign({}, DATA, { scenario: sc }), { seed: 500 + i, fogOfWar: false });
      g.startMatch("hotseat");
      const b0 = g.getState().units.find((u) => u.id === "rf_bmd");
      const men0 = unitPersonnel(b0);
      const veh0 = unitVehicles(b0);
      const mor0 = b0.morale;

      for (let sIdx = 0; sIdx < 2; sIdx++) {
        const cur = g.getState();
        if (cur.planningSide === "rf") {
          if (mode === "march") {
            const pv = g.previewPath("rf_bmd", 73, 24, "move");
            if (pv && pv.path && pv.path.length) g.planOrder({ unitId: "rf_bmd", type: "move", path: pv.path });
          } else {
            g.planOrder({ unitId: "rf_bmd", type: "hold" });
          }
        } else {
          g.planOrder({ unitId: "zsu_ptrk", type: "fire", target: { kind: "unit", unitId: "rf_bmd" } });
        }
        g.endPlanning();
        if (g.getState().phase === "handover") g.continueHandover();
      }
      if (g.getState().phase === "resolve") g.resolveTurn();
      const b1 = g.getState().units.find((u) => u.id === "rf_bmd");
      const dVeh = veh0 - unitVehicles(b1);
      if (dVeh > 0) {
        const dMen = men0 - unitPersonnel(b1);
        const dMor = mor0 - (b1.morale ?? 0);
        if (mode === "march") { marchKills++; marchMenLoss += dMen; marchMoraleDrop += dMor; }
        else { dismountKills++; dismountMenLoss += dMen; dismountMoraleDrop += dMor; }
      }
    }
  }
  const mPerKill = marchKills ? marchMenLoss / marchKills : 0;
  const dPerKill = dismountKills ? dismountMenLoss / dismountKills : 0;
  const mMorPerKill = marchKills ? marchMoraleDrop / marchKills : 0;
  const dMorPerKill = dismountKills ? dismountMoraleDrop / dismountKills : 0;
  console.log(`[4. March vs Dismounted] kills march=${marchKills} dism=${dismountKills} | loss/kill: march=${mPerKill.toFixed(2)}m mor=${mMorPerKill.toFixed(1)} | dism=${dPerKill.toFixed(2)}m mor=${dMorPerKill.toFixed(1)}`);
  check("4a. March inside armor suffers higher casualties per vehicle kill than dismounted", marchKills > 0 && dismountKills > 0 && mPerKill > dPerKill, `${mPerKill.toFixed(2)} > ${dPerKill.toFixed(2)}`);
  check("4b. March inside armor suffers higher morale shock per vehicle kill than dismounted", marchKills > 0 && dismountKills > 0 && mMorPerKill > dMorPerKill, `${mMorPerKill.toFixed(1)} > ${dMorPerKill.toFixed(1)}`);
}

// 5. Engineering + JFS checks
{
  // 5a. Digging in reduces incoming casualties
  let openLoss = 0, dugLoss = 0;
  for (let i = 0; i < 30; i++) {
    for (const dug of [false, true]) {
      const sc = JSON.parse(JSON.stringify(DATA.scenario));
      const rf = sc.units.find((u) => u.id === "rf_dsh1");
      const zsu = sc.units.find((u) => u.id === "zsu_inf");
      rf.x = 76; rf.y = 26;
      zsu.x = 79; zsu.y = 26;
      const g = createGame(Object.assign({}, DATA, { scenario: sc }), { seed: 700 + i, fogOfWar: false });
      g.startMatch("hotseat");
      if (dug) g.setFortification(76, 26, "prepared");
      const m0 = unitPersonnel(g.getState().units.find((u) => u.id === "rf_dsh1"));
      for (let sIdx = 0; sIdx < 2; sIdx++) {
        const cur = g.getState();
        if (cur.planningSide === "rf") g.planOrder({ unitId: "rf_dsh1", type: "hold" });
        else g.planOrder({ unitId: "zsu_inf", type: "fire", target: { kind: "unit", unitId: "rf_dsh1" } });
        g.endPlanning();
        if (g.getState().phase === "handover") g.continueHandover();
      }
      if (g.getState().phase === "resolve") g.resolveTurn();
      const m1 = unitPersonnel(g.getState().units.find((u) => u.id === "rf_dsh1"));
      if (dug) dugLoss += (m0 - m1); else openLoss += (m0 - m1);
    }
  }
  console.log(`[5a. Fortification] 30 trials | openLoss=${openLoss} | preparedLoss=${dugLoss}`);
  check("5a. Prepared fortification reduces casualties vs unprepared", dugLoss < openLoss, `${dugLoss} < ${openLoss}`);

  // 5b. Controllable minefield: armed halts/damages enemy, unarmed lets friendly pass
  {
    const sc = JSON.parse(JSON.stringify(DATA.scenario));
    const rf = sc.units.find((u) => u.id === "rf_dsh1");
    const zsu = sc.units.find((u) => u.id === "zsu_inf");
    rf.x = 76; rf.y = 26;
    zsu.x = 78; zsu.y = 26;
    const g = createGame(Object.assign({}, DATA, { scenario: sc }), { seed: 801, fogOfWar: false });
    g.startMatch("hotseat");
    g.placeMinefield({ q: 77, r: 26, type: "controllable", side: "rf", armed: true });
    const z0 = unitPersonnel(g.getState().units.find((u) => u.id === "zsu_inf"));
    for (let sIdx = 0; sIdx < 2; sIdx++) {
      const cur = g.getState();
      if (cur.planningSide === "rf") g.planOrder({ unitId: "rf_dsh1", type: "hold" });
      else {
        const pv = g.previewPath("zsu_inf", 77, 26, "move");
        if (pv && pv.path && pv.path.length) g.planOrder({ unitId: "zsu_inf", type: "move", path: pv.path });
      }
      g.endPlanning();
      if (g.getState().phase === "handover") g.continueHandover();
    }
    if (g.getState().phase === "resolve") g.resolveTurn();
    const z1 = g.getState().units.find((u) => u.id === "zsu_inf");
    const enemyHit = unitPersonnel(z1) < z0 || (z1.suppression || 0) > 10;

    const g2 = createGame(Object.assign({}, DATA, { scenario: sc }), { seed: 802, fogOfWar: false });
    g2.startMatch("hotseat");
    g2.placeMinefield({ q: 77, r: 26, type: "controllable", side: "rf", armed: false });
    const r0 = unitPersonnel(g2.getState().units.find((u) => u.id === "rf_dsh1"));
    for (let sIdx = 0; sIdx < 2; sIdx++) {
      const cur = g2.getState();
      if (cur.planningSide === "rf") {
        const pv = g2.previewPath("rf_dsh1", 77, 26, "move");
        if (pv && pv.path && pv.path.length) g2.planOrder({ unitId: "rf_dsh1", type: "move", path: pv.path });
      } else g2.planOrder({ unitId: "zsu_inf", type: "hold" });
      g2.endPlanning();
      if (g2.getState().phase === "handover") g2.continueHandover();
    }
    if (g2.getState().phase === "resolve") g2.resolveTurn();
    const r1 = g2.getState().units.find((u) => u.id === "rf_dsh1");
    const friendlySafe = r1.x === 77 && r1.y === 26 && unitPersonnel(r1) === r0;
    check("5b. Armed minefield damages/suppresses enemy & unarmed lets friendly pass", enemyHit && friendlySafe, `enemyHit=${enemyHit} (men ${z0}->${unitPersonnel(z1)} sup=${z1.suppression}) friendlySafe=${friendlySafe}`);
  }

  // 5c. JFS adjusted fire beats unplanned fire
  {
    let adjDmg = 0, unpDmg = 0;
    for (let i = 0; i < 20; i++) {
      for (const fm of ["unplanned", "adjusted"]) {
        const sc = JSON.parse(JSON.stringify(DATA.scenario));
        const rf = sc.units.find((u) => u.id === "rf_dsh1");
        rf.x = 76; rf.y = 26;
        const g = createGame(Object.assign({}, DATA, { scenario: sc }), { seed: 900 + i, fogOfWar: false });
        g.startMatch("hotseat");
        g.setFireSupportQuota("zsu", 10);
        const m0 = unitPersonnel(g.getState().units.find((u) => u.id === "rf_dsh1"));
        g.requestFireSupport("zsu", { effectId: "destroy", fireMode: fm, x: 76, y: 26, spotterUnitId: "zsu_recon" });
        for (let tt = 0; tt < 3; tt++) {
          for (let sIdx = 0; sIdx < 2; sIdx++) {
            g.endPlanning();
            if (g.getState().phase === "handover") g.continueHandover();
          }
          if (g.getState().phase === "resolve") g.resolveTurn();
        }
        const rf1 = g.getState().units.find((u) => u.id === "rf_dsh1");
        const m1 = unitPersonnel(rf1);
        const sup1 = rf1.suppression || 0;
        const score = (m0 - m1) * 10 + sup1 * 0.2;
        if (fm === "adjusted") adjDmg += score; else unpDmg += score;
      }
    }
    console.log(`[5c. JFS adjusted vs unplanned] 20 trials | adjustedScore=${adjDmg.toFixed(1)} | unplannedScore=${unpDmg.toFixed(1)}`);
    check("5c. JFS adjusted fire beats unplanned fire", adjDmg > unpDmg, `${adjDmg.toFixed(1)} > ${unpDmg.toFixed(1)}`);
  }
}

console.log(`=== BALANCE AUDIT SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
