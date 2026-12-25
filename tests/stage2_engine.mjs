// Этап 2 (2-T1): проверки движка видимости. Запуск: node tests/stage2_engine.mjs
import fs from "node:fs";
import { createGame } from "../engine/index.js";
const D = "/workspace/hostomel-game/data/";
const J = (f) => JSON.parse(fs.readFileSync(D + f, "utf8"));
const base = { map: J("map.json"), terrain: J("terrain.json"), rules: J("rules.json"), cells: J("cells.json"), unitTypes: J("unit_types.json"), scenario: J("scenario.json"), weather: J("weather.json") };
const C = base.cells.cells, W = base.map.width, H = base.map.height;
const out = { checks: [], info: {} };
const check = (name, ok, detail) => { out.checks.push({ name, ok: !!ok, detail }); console.log((ok ? "OK   " : "FAIL ") + name + (detail !== undefined ? " — " + JSON.stringify(detail) : "")); };
const info = (k, v) => { out.info[k] = v; console.log("INFO " + k + " — " + JSON.stringify(v)); };
const clone = (o) => JSON.parse(JSON.stringify(o));
const r3 = (v) => Math.round(v * 1000) / 1000;

// данные с переставленными отрядами: pos = { id: [x, y, facing?] }
function mk(pos, opts = {}, weatherMod = null, mode = "hotseat") {
  opts = Object.assign({ fogOfWar: false }, opts); // разбор обнаружения доступен и для необнаруженной цели; на сам расчёт туман не влияет
  const sc = clone(base.scenario);
  for (const u of sc.units) if (pos && pos[u.id]) { const p = pos[u.id]; u.x = p[0]; u.y = p[1]; if (p[2] !== undefined) u.facing = p[2]; }
  const wx = clone(base.weather);
  if (weatherMod) weatherMod(wx);
  const g = createGame({ ...base, scenario: sc, weather: wx }, Object.assign({ seed: 1 }, opts));
  g.startMatch(mode);
  return g;
}
const FAR = { zsu_hq: [150, 110], zsu_inf: [150, 100], zsu_ptrk: [140, 110], zsu_pzrk: [150, 90], zsu_mortar: [130, 115], zsu_recon: [120, 115],
  rf_hq: [5, 110], rf_dsh1: [5, 100], rf_dsh2: [15, 110], rf_pzrk: [5, 90], rf_ptrk: [25, 115], rf_bmd: [35, 115] };
function scene(extra) { return Object.assign({}, FAR, extra); }
const detectedBy = (g, side, id) => { const e = g.explainDetection("" , ""); return sideDetected(g, side, id); };
function sideDetected(g, side, id) { const st = g.getState(); const c = st.contacts && st.contacts[side] && st.contacts[side][id]; return !!(c && c.status === "detected"); }
const contactOf = (g, side, id) => { const st = g.getState(); const c0 = st.contacts && st.contacts[side] && st.contacts[side][id]; if (!c0) return null; if (c0.status === "detected") return { status: "detected" }; return { status: "lost", age: c0.age, x: c0.x, y: c0.y }; const v = g.viewFor(side); const u = v.units.find((q) => q.id === id && q.side !== side); if (u) return { status: "detected" }; const c = (v.contacts || []).find((q) => q.id === id); return c ? { status: "lost", age: c.contactAge, x: c.x, y: c.y } : null; };
function turn(g, rf, zsu) { g.issueOrders("rf", rf || []); g.issueOrders("zsu", zsu || []); const ev = g.resolveTurn(); if (g.getState().phase === "handover") { g.continueHandover(); g.endPlanning(); if (g.getState().phase === "handover") g.continueHandover(); } return ev; }
function line(a, b) { const p = []; let [x, y] = a; while (x !== b[0] || y !== b[1]) { x += Math.sign(b[0] - x); y += Math.sign(b[1] - y); p.push([x, y]); } return p; }
const U = (g, id) => g.getState().units.find((u) => u.id === id);
// explainDetection с выключенным туманом, чтобы разбор был доступен и для необнаруженной цели
function ex(g, o, t) { return g.explainDetection(o, t); }

// ---------- местность ----------
const openCell = (x, y) => { const c = C[y][x]; return c.buildingDensity < 5 && c.treeCover < 5 && c.water < 5 && c.marsh < 5 && ["F", "R", "P", "D"].includes(c.legacy); };
function openPatch(w, h) { for (let y = 2; y < H - h - 2; y++) for (let x = 2; x < W - w - 2; x++) { let ok = true; for (let j = 0; j < h && ok; j++) for (let i = 0; i < w; i++) if (!openCell(x + i, y + j)) { ok = false; break; } if (ok) return [x, y]; } return null; }
const patch = openPatch(3, 26);
info("open patch 3x26 at", patch);

// ---------- 1. предел погоды ----------
{
  const g = mk(null);
  const e = ex(g, "rf_bmd", "zsu_recon");
  const limits = [];
  for (let t = 1; t <= 33; t++) { const w = base.weather.turns.find((q) => q.turn === t); limits.push([t, w.conditions.visibilityM, w.conditions.fog.kind, w.light]); }
  const allClear = limits.every((l) => l[1] >= 10000 && l[2] === "none");
  const maxSight = Math.max(...Object.values(base.rules.visibility.sightByType));
  check("погода сценария: видимость ≥ 10 000 м без тумана на всех 33 ходах", allClear && base.weather.turns.length === 33, limits.filter((l) => !(l[1] >= 10000 && l[2] === "none")));
  check("погода сценария: предел погоды 100 клеток, больше максимального обзора " + maxSight, e && e.weatherLimit === 100 && e.weatherLimit > maxSight, e && { weatherLimit: e.weatherLimit, visibilityM: e.visibilityM, R: e.R });
  const vc = g.visibleCellsFor("rf");
  const rfUnits = g.getState().units.filter((u) => u.side === "rf");
  const far = vc.filter(([x, y]) => Math.min(...rfUnits.map((u) => Math.hypot(u.x - x, u.y - y))) > maxSight + 0.01);
  check("погода сценария: видимые клетки не выходят за обзор отрядов (погода не ограничивает)", far.length === 0, { visible: vc.length, beyond: far.length });
  const t33 = base.weather.turns.find((q) => q.turn === 33);
  check("ход 33: свет сумерки, ходы 1–32 день", t33.light === "twilight" && base.weather.turns.filter((q) => q.turn < 33).every((q) => q.light === "day"), { t33: t33.light });
}
// туман 300 м через данные
{
  const fog = (wx) => { for (const t of wx.turns) { t.conditions.visibilityM = 300; t.conditions.fog = { kind: "fog", intensity: 1 }; } };
  const [px, py] = patch;
  const pos = scene({ rf_bmd: [px + 1, py + 24, 0], zsu_recon: [px + 1, py + 21] });
  const gClear = mk(pos);
  const gFog = mk(pos, {}, fog);
  const a = ex(gClear, "rf_bmd", "zsu_recon"), b = ex(gFog, "rf_bmd", "zsu_recon");
  info("fog 300m: clear", a && { d: a.distance, W: a.weatherLimit, R: a.R, P: a.P, detected: a.detected });
  check("туман 300 м (данные): предел погоды 0,9 клетки", b && Math.abs(b.weatherLimit - 0.9) < 1e-6, b && { weatherLimit: b.weatherLimit, visibilityM: b.visibilityM, phenomenaK: b.phenomenaK });
  check("туман 300 м: цель в 3 клетках обнаружена при ясной погоде и не обнаружена в тумане", a && a.detected && !(b && b.detected) && !detectedBy(gFog, "rf", "zsu_recon"), { clear: a && a.detected, fog: b && b.detected, fogDetectedBySide: detectedBy(gFog, "rf", "zsu_recon") });
  const rf = gFog.getState().units.filter((u) => u.side === "rf");
  const vc = gFog.visibleCellsFor("rf");
  const beyond = vc.filter(([x, y]) => Math.min(...rf.map((u) => Math.hypot(u.x - x, u.y - y))) > 0.9 + 1e-6);
  check("туман 300 м: ни одна видимая клетка не дальше предела погоды", beyond.length === 0, { visible: vc.length, beyond: beyond.length });
  // туман через opts.visibility невозможен напрямую для погоды; проверим opts.visibility для порога
}
// ночь через данные и сумерки хода 33
{
  const night = (wx) => { for (const t of wx.turns) t.light = "night"; };
  const [px, py] = patch;
  const res = {};
  for (const d of [4, 5, 6, 7, 8, 10, 12]) {
    const pos = scene({ rf_bmd: [px + 1, py + 24, 0], zsu_recon: [px + 1, py + 24 - d] });
    const gd = mk(pos), gn = mk(pos, {}, night);
    const a = ex(gd, "rf_bmd", "zsu_recon"), b = ex(gn, "rf_bmd", "zsu_recon");
    res[d] = { day: a && [a.detected, r3(a.P), a.effectiveRange], night: b && [b.detected, r3(b.P), b.effectiveRange, b.lightK] };
  }
  info("day vs night by distance (rf_bmd sight 20)", res);
  const dayFar = Object.entries(res).filter(([d, v]) => v.day[0]).map(([d]) => +d);
  const nightFar = Object.entries(res).filter(([d, v]) => v.night[0]).map(([d]) => +d);
  check("ночь: дальность обнаружения меньше, чем днём", Math.max(...nightFar, 0) < Math.max(...dayFar, 0) && Object.values(res).every((v) => v.night[3] === 0.3), { dayDetectedUpTo: Math.max(...dayFar, 0), nightDetectedUpTo: Math.max(...nightFar, 0) });
  check("ночь: R = обзор × 0,3", (() => { const pos = scene({ rf_bmd: [px + 1, py + 24, 0], zsu_recon: [px + 1, py + 20] }); const b = ex(mk(pos, {}, night), "rf_bmd", "zsu_recon"); return b && Math.abs(b.R - 6) < 1e-6; })());
}
{
  // сумерки хода 33 в сценарии
  const [px, py] = patch;
  const pos = scene({ rf_bmd: [px + 1, py + 24, 0], zsu_recon: [px + 1, py + 16] });
  const g = mk(pos);
  const e1 = ex(g, "rf_bmd", "zsu_recon");
  let guard = 0;
  while (g.getState().turn < 33 && g.getState().phase !== "end" && guard++ < 80) turn(g);
  const e33 = ex(g, "rf_bmd", "zsu_recon");
  const v = g.viewFor("rf");
  check("ход 33: свет сумерки, R = обзор × 0,6", g.getState().turn === 33 && e33 && e33.light === "twilight" && Math.abs(e33.R - e33.sight * 0.6) < 1e-6 && v.weather.light === "twilight", { turn: g.getState().turn, phase: g.getState().phase, light: e33 && e33.light, R: e33 && e33.R, sight: e33 && e33.sight, viewLight: v.weather.light, day: e1 && [e1.light, e1.R, e1.detected], tw: e33 && [e33.detected, e33.P] });
}

// ---------- 2. сектор ----------
{
  const [px, py] = patch;
  const ox = px + 1, oy = py + 24;
  const res = {};
  for (const d of [6, 8, 9, 10, 11, 12, 13, 14]) {
    const inS = ex(mk(scene({ rf_bmd: [ox, oy, 0], zsu_recon: [ox, oy - d] })), "rf_bmd", "zsu_recon");
    const outS = ex(mk(scene({ rf_bmd: [ox, oy, 0], zsu_recon: [ox, oy + d] })), "rf_bmd", "zsu_recon");
    res[d] = { inside: inS && [inS.sector.inside, inS.sectorFactor, r3(inS.effectiveRange), r3(inS.P), inS.detected, inS.obstacles.opacity], outside: outS && [outS.sector.inside, outS.sectorFactor, r3(outS.effectiveRange), r3(outS.P), outS.detected, outS.obstacles.opacity] };
  }
  info("sector inside/outside by distance", res);
  const anyDiff = Object.values(res).some((v) => v.inside[4] && !v.outside[4]);
  const factors = Object.values(res).every((v) => v.inside[0] === true && v.inside[1] === 1 && v.outside[0] === false && v.outside[1] === 0.5);
  check("сектор: внутри ×1, вне ×0,5 (стоящий отряд, сектор 120°)", factors, Object.values(res)[0]);
  check("сектор: есть расстояние, где цель внутри сектора обнаружена, а вне — нет", anyDiff, Object.entries(res).map(([d, v]) => [d, v.inside[4], v.outside[4]]));
}
// сужение сектора после открытого движения.
// Состояние «двигался» действует только до конца проверки обнаружения своего хода (engine/README.md), поэтому
// проверяем по итогу хода: обнаружена ли цель позади наблюдателя.
{
  const [px, py] = patch;
  const ox = px + 1, oy = py + 24;
  const res = {};
  for (const k of [3, 4, 5, 6, 7, 8]) {
    // наблюдатель смотрит на юг (180), цель на севере в k клетках — позади
    const pos = scene({ rf_bmd: [ox, oy, 180], zsu_recon: [ox, oy - k] });
    const run = (order) => { const g = mk(pos); turn(g, order ? [order] : []); const u = U(g, "rf_bmd"); return { detected: sideDetected(g, "rf", "zsu_recon"), obs: [u.x, u.y], d: Math.hypot(u.x - ox, u.y - (oy - k)) }; };
    res[k] = { stationary: run(null), movedOpen: run({ unitId: "rf_bmd", type: "move", path: [[ox, oy + 1]] }), movedCovert: run({ unitId: "rf_bmd", type: "covertMove", path: [[ox, oy + 1]] }) };
  }
  info("target behind observer: stationary vs moved", res);
  const st = Object.entries(res).filter(([k, v]) => v.stationary.detected).map(([k]) => +k);
  const mo = Object.entries(res).filter(([k, v]) => v.movedOpen.detected).map(([k]) => +k);
  check("сужение при открытом движении: цель позади обнаруживается на меньшем расстоянии, чем у стоящего", Math.max(...mo, 0) < Math.max(...st, 0), { stationaryUpTo: Math.max(...st, 0), movedOpenUpTo: Math.max(...mo, 0) });
  // цель сбоку под ~50° от направления: внутри 120°, вне 90°
  const side = {};
  for (const [dx, dy] of [[5, 4], [6, 5], [8, 6], [8, 7], [9, 8]]) {
    const pos = scene({ rf_bmd: [ox, oy, 180], zsu_recon: [ox + dx, oy + dy] });
    const run = (order) => { const g = mk(pos); turn(g, order ? [order] : []); return sideDetected(g, "rf", "zsu_recon"); };
    const e = ex(mk(pos), "rf_bmd", "zsu_recon");
    side[dx + "," + dy] = { angleFromFacing: e && r3(Math.abs(((e.sector.targetAzimuth - 180 + 540) % 360) - 180)), stationary: run(null), movedOpen: run({ unitId: "rf_bmd", type: "move", path: [[ox, oy + 1]] }), los: e && e.obstacles.opacity };
  }
  info("side target ~50deg", side);
}
// observe
{
  const [px, py] = patch;
  const ox = px + 1, oy = py + 24;
  const res = {};
  for (const d of [12, 13, 14, 15, 16, 17, 18, 19]) {
    const pos = scene({ rf_bmd: [ox, oy, 0], zsu_recon: [ox, oy - d] });
    const gs = mk(pos); turn(gs);
    const go = mk(pos); const po = { ok: true }; turn(go, [{ unitId: "rf_bmd", type: "observe", azimuth: 0 }]);
    // цель сбоку под 45°: внутри 120°, вне 60°
    const k = Math.round(d / Math.SQRT2);
    const posS = scene({ rf_bmd: [ox, oy, 0], zsu_recon: [ox + k, oy - k] });
    const gss = mk(posS); turn(gss);
    const gos = mk(posS); turn(gos, [{ unitId: "rf_bmd", type: "observe", azimuth: 0 }]);
    res[d] = { planOk: po.ok, front: { stationary: sideDetected(gs, "rf", "zsu_recon"), observe: sideDetected(go, "rf", "zsu_recon") }, side45: { k, stationary: sideDetected(gss, "rf", "zsu_recon"), observe: sideDetected(gos, "rf", "zsu_recon") } };
  }
  info("observe vs stationary by distance (detected at end of turn)", res);
  const gain = Object.values(res).some((v) => !v.front.stationary && v.front.observe);
  check("observe: цель впереди, не обнаруженная при обычном наблюдении, обнаруживается при observe", gain, Object.entries(res).map(([d, v]) => [d, v.front.stationary, v.front.observe]));
  const sideNarrow = Object.values(res).some((v) => v.side45.stationary && !v.side45.observe);
  check("observe: сектор сужается до 60°, цель сбоку под 45° при observe не обнаруживается", sideNarrow, Object.entries(res).map(([d, v]) => [d, v.side45.stationary, v.side45.observe]));
  // observe не выше предела погоды: туман, W = 3 (видимость 300 без тумана)
  const fog = (wx) => { for (const t of wx.turns) { t.conditions.visibilityM = 300; } };
  const go = mk(scene({ rf_bmd: [ox, oy, 0], zsu_recon: [ox, oy - 2] }), {}, fog);
  turn(go, [{ unitId: "rf_bmd", type: "observe", azimuth: 0 }]);
  const eo = ex(go, "rf_bmd", "zsu_recon");
  check("observe: дальность не выше предела погоды", eo && eo.effectiveRange <= eo.weatherLimit + 1e-9, eo && { W: eo.weatherLimit, Reff: eo.effectiveRange, k: eo.sectorFactor });
  // ширина из приказа
  const gw = mk(scene({ rf_bmd: [ox, oy, 0], zsu_recon: [ox, oy - 5] }));
  const pw = gw.planOrder({ unitId: "rf_bmd", type: "observe", azimuth: 90, width: 40 });
  const ow = gw.getState().orders.rf.rf_bmd;
  check("observe: ширина из приказа сохраняется", pw.ok && ow && ow.width === 40 && ow.azimuth === 90, ow);
}

// ---------- 3. линия видимости ----------
{
  // ищем пары клеток на одной линии (горизонталь/вертикаль) с преградой между ними
  const losOpacity = (x, y) => { const c = C[y][x]; let o = Math.min(1, c.treeCover / 60) * 1 + Math.min(1, c.buildingDensity / 40) * 1; if (c.legacy === "W" || c.legacy === "B") o = Math.max(o, 1); if (c.legacy === "L") o += 1; return o; };
  function findPairs(kind) {
    const pairs = [];
    const isK = (c) => kind === "forest" ? (c.legacy === "W" || c.treeCover >= 60) : kind === "buildings" ? (c.legacy === "B" || c.buildingDensity >= 40) : c.legacy === "L";
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      if (!openCell(x, y)) continue;
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        for (let d = 3; d <= 8; d++) {
          const tx = x + dx * d, ty = y + dy * d;
          if (tx >= W - 1 || ty >= H - 1 || !openCell(tx, ty)) continue;
          let op = 0, k = 0, emb = 0;
          for (let s = 1; s < d; s++) { const cx = x + dx * s, cy = y + dy * s; op += losOpacity(cx, cy); if (isK(C[cy][cx])) k++; if (C[cy][cx].legacy === "L") emb++; }
          if (op >= 2 && k >= 1 && (kind !== "embankment" || emb >= 1)) { pairs.push({ o: [x, y], t: [tx, ty], d, opacity: r3(op) }); break; }
        }
      }
      if (pairs.length > 400) return pairs;
    }
    return pairs;
  }
  for (const kind of ["forest", "buildings", "embankment"]) {
    const pairs = findPairs(kind);
    let tested = 0, blockedOk = 0, bad = [];
    for (const p of pairs.slice(0, 60)) {
      // наблюдатель rf_bmd смотрит на цель; направление на цель
      const az = (Math.atan2(p.t[0] - p.o[0], -(p.t[1] - p.o[1])) * 180 / Math.PI + 360) % 360;
      const g = mk(scene({ rf_bmd: [p.o[0], p.o[1], az], zsu_recon: p.t }));
      const e = ex(g, "rf_bmd", "zsu_recon");
      if (!e) continue;
      tested++;
      if (e.obstacles.blocked && !e.detected && e.P === 0 && !detectedBy(g, "rf", "zsu_recon")) blockedOk++; else bad.push({ p, blocked: e.obstacles.blocked, opacity: e.obstacles.opacity, P: e.P, detected: e.detected, bySide: detectedBy(g, "rf", "zsu_recon") });
    }
    check("линия видимости через " + kind + ": при перекрытии цель не обнаруживается", tested > 0 && bad.length === 0, { pairsFound: pairs.length, tested, blockedOk, bad: bad.slice(0, 4) });
  }
  // контроль: открытая линия на том же расстоянии
  const [px, py] = patch;
  const e = ex(mk(scene({ rf_bmd: [px + 1, py + 24, 0], zsu_recon: [px + 1, py + 19] })), "rf_bmd", "zsu_recon");
  check("контроль: открытая линия в 5 клетках — цель обнаружена", e && !e.obstacles.blocked && e.detected, e && { opacity: e.obstacles.opacity, P: e.P });
  // детерминизм
  const g1 = mk(null), g2 = mk(null);
  check("повторный расчёт даёт тот же результат", JSON.stringify(g1.viewFor("rf").visibleCells) === JSON.stringify(g2.viewFor("rf").visibleCells) && JSON.stringify(g1.viewFor("zsu")) === JSON.stringify(g2.viewFor("zsu")));
}

// ---------- 4. скрытное движение и местность цели ----------
{
  const [px, py] = patch;
  const ox = px + 1, oy = py + 24;
  const res = {};
  for (let d = 8; d <= 18; d++) {
    const mkT = (type) => { const g = mk(scene({ rf_bmd: [ox, oy, 0], zsu_recon: [ox, oy - d - 1] })); if (type !== "stay") turn(g, [], [{ unitId: "zsu_recon", type, path: [[ox, oy - d]] }]); return { detected: sideDetected(g, "rf", "zsu_recon"), y: U(g, "zsu_recon").y }; };
    res[d] = { stayNext: mkT("stay"), open: mkT("move"), covert: mkT("covertMove") };
  }
  info("target movement detection (target ends d cells from observer)", res);
  const mx = (key) => Math.max(...Object.entries(res).filter(([d, v]) => v[key].detected).map(([d]) => +d), 0);
  check("скрытно двигавшийся отряд обнаруживается не дальше открыто двигавшегося", mx("covert") < mx("open") || mx("covert") <= mx("open"), { openMax: mx("open"), covertMax: mx("covert"), stayMax: mx("stayNext") });
  check("скрытное движение снижает заметность: скрытно — ближе, чем открыто", mx("covert") < mx("open"), { openMax: mx("open"), covertMax: mx("covert") });
}
{
  // цель в лесу против цели в поле
  let forestCell = null;
  for (let y = 2; y < H - 2 && !forestCell; y++) for (let x = 2; x < W - 2; x++) { const c = C[y][x]; if ((c.legacy === "W") && y - 20 >= 0 && [1, 2, 3, 4, 5, 6].every((k) => openCell(x, y - k))) { forestCell = [x, y]; break; } }
  info("forest target cell with open approach from north", forestCell);
  if (forestCell) {
    const [fx, fy] = forestCell;
    const res = {};
    for (const d of [4, 6, 8, 10, 12]) {
      const gf = mk(scene({ rf_bmd: [fx, fy - d, 180], zsu_recon: [fx, fy] }));
      const ef = ex(gf, "rf_bmd", "zsu_recon");
      res[d] = ef && { terrain: ef.conspicuity.terrain, S: ef.conspicuity.S, P: r3(ef.P), detected: ef.detected, blocked: ef.obstacles.blocked, opacity: ef.obstacles.opacity };
    }
    info("forest target", res);
    const gp = mk(scene({ rf_bmd: [fx, fy - 6 - 8, 180], zsu_recon: [fx, fy - 6] }));
    info("open target at same spot area", (() => { const e = ex(gp, "rf_bmd", "zsu_recon"); return e && { terrain: e.conspicuity.terrain, S: e.conspicuity.S }; })());
  }
}

// ---------- 5. маркеры ----------
{
  // обнаружить, затем увести цель из видимости
  const [px, py] = patch;
  const ox = px + 1, oy = py + 24;
  const g = mk(scene({ rf_bmd: [ox, oy, 0], zsu_recon: [ox, oy - 6] }));
  const hist = [{ turn: g.getState().turn, c: contactOf(g, "rf", "zsu_recon") }];
  // цель уходит на север подальше скрытно? открыто, несколько ходов
  const tgt = () => U(g, "zsu_recon");
  for (let t = 0; t < 7; t++) {
    const z = tgt();
    const zr = g.reachable("zsu_recon", "move");
    const north = zr.cells.filter((c) => c.x === ox).sort((a, b) => a.y - b.y)[0];
    const orders = north && !contactOf(g, "rf", "zsu_recon")?.status ? [] : (north ? [{ unitId: "zsu_recon", type: "move", path: g.previewPath("zsu_recon", north.x, north.y, "move").path }] : []);
    // наблюдатель отворачивается на юг после первого хода
    const rf = [{ unitId: "rf_bmd", type: "observe", azimuth: 180 }];
    turn(g, rf, orders);
    hist.push({ turn: g.getState().turn, z: [tgt().x, tgt().y], c: contactOf(g, "rf", "zsu_recon") });
  }
  info("marker history", hist);
  const lost = hist.filter((h) => h.c && h.c.status === "lost");
  const ages = lost.map((h) => h.c.age);
  check("маркер: появляется с возрастом 1 и возраст растёт на 1 за ход", ages.length >= 2 && ages[0] === 1 && ages.every((a, i) => i === 0 || a === ages[i - 1] + 1), ages);
  const gone = hist.findIndex((h, i) => i > 0 && h.c === null && hist[i - 1].c && hist[i - 1].c.status === "lost");
  check("маркер: исчезает после 3 ходов (возраст не больше 3)", lost.length > 0 && lost.every((h) => h.c.age <= 3) && (gone > 0 || lost.length < 3), { ages, disappearedAtIndex: gone, lastAge: lost.length ? lost[lost.length - 1].c.age : null });
  const evs = g.getEventLog();
  const det = evs.filter((e) => e.type === "detected"), cl = evs.filter((e) => e.type === "contactLost");
  info("contact events", { detected: det.map((e) => [e.turn, e.unitId, e.side, e.visibleTo]), lost: cl.map((e) => [e.turn, e.unitId, e.side, e.visibleTo]) });
  check("события detected/contactLost видны только наблюдающей стороне", [...det, ...cl].every((e) => Array.isArray(e.visibleTo) && e.visibleTo.length === 1), [...det, ...cl].map((e) => [e.type, e.visibleTo]));
}

// ---------- 6. hold через сохранение ----------
{
  const g = mk(null);
  g.planOrder({ unitId: "rf_bmd", type: "hold" });
  g.planOrder({ unitId: "zsu_recon", type: "hold" });
  const sv = g.save();
  const g2 = mk(null);
  const lr = g2.load(sv);
  const o = g2.getState().orders;
  check("hold сохраняется и восстанавливается движком", lr.ok && o.rf.rf_bmd && o.rf.rf_bmd.type === "hold" && o.zsu.zsu_recon && o.zsu.zsu_recon.type === "hold" && g2.viewFor("rf").orders.rf_bmd?.type === "hold", { lr, rf: o.rf, zsu: o.zsu, view: g2.viewFor("rf").orders });
  check("hold не передаётся другой стороне", !("rf_bmd" in g2.viewFor("zsu").orders));
}

// ---------- 7. утечки в viewFor и журнале ----------
{
  const g = mk(null, { fogOfWar: true });
  for (const side of ["rf", "zsu"]) {
    const v = g.viewFor(side);
    const enemy = side === "rf" ? "zsu" : "rf";
    const hidden = g.getState().units.filter((u) => u.side === enemy && !v.units.some((q) => q.id === u.id) && !(v.contacts || []).some((q) => q.id === u.id));
    const s = JSON.stringify({ ...v, visibleMask: undefined });
    const leakIds = hidden.filter((u) => s.includes('"' + u.id + '"')).map((u) => u.id);
    const enemyOrders = Object.keys(v.orders || {}).filter((id) => id.startsWith(enemy));
    check("viewFor(" + side + "): нет необнаруженных противников и чужих приказов (начало)", leakIds.length === 0 && enemyOrders.length === 0 && hidden.length === 6, { hidden: hidden.map((u) => u.id), leakIds, enemyOrders });
  }
  // журнал: движение скрытого противника
  const ev = turn(g, [], [{ unitId: "zsu_hq", type: "move", path: (() => { const r = g.reachable("zsu_hq", "move"); const c = r.cells.find((q) => q.x !== 108 || q.y !== 42); return g.previewPath("zsu_hq", c.x, c.y, "move").path; })() }]);
  const log = g.getEventLog();
  const enemyMoves = log.filter((e) => e.type === "moveStep" && e.side === "zsu");
  const rfView = g.viewFor("rf");
  const known = new Set([...rfView.units, ...(rfView.contacts || [])].map((u) => u.id));
  const hiddenMoves = enemyMoves.filter((e) => !known.has(e.unitId));
  info("event log moveStep of hidden enemy", { count: hiddenMoves.length, sample: hiddenMoves.slice(0, 3), visibleToValues: [...new Set(enemyMoves.map((e) => JSON.stringify(e.visibleTo)))], types: [...new Set(log.map((e) => e.type))] });
  check("журнал getEventLog: moveStep скрытого противника не помечен как видимый только своей стороне", hiddenMoves.length === 0 || hiddenMoves.every((e) => e.visibleTo && e.visibleTo.length === 1 && e.visibleTo[0] === "zsu"), { hiddenMoves: hiddenMoves.length, visibleTo: [...new Set(hiddenMoves.map((e) => JSON.stringify(e.visibleTo)))] });
  // S2-3: журнал стороны через getEventLogFor
  const hasFor = typeof g.getEventLogFor === "function";
  const rfLog = hasFor ? g.getEventLogFor("rf") : [];
  const zsuLog = hasFor ? g.getEventLogFor("zsu") : [];
  const rfSeesHidden = rfLog.filter((e) => (e.type === "moveStep" || e.type === "moveHalted") && e.side === "zsu" && !known.has(e.unitId));
  const zsuOwn = zsuLog.filter((e) => e.type === "moveStep" && e.unitId === "zsu_hq");
  check("S2-3: getEventLogFor(rf) не содержит шагов скрытого противника, getEventLogFor(zsu) содержит свои шаги", hasFor && rfSeesHidden.length === 0 && zsuOwn.length > 0 && rfLog.every((e) => !e.visibleTo || e.visibleTo.includes("rf")), { hasFor, rfSeesHidden: rfSeesHidden.length, zsuOwn: zsuOwn.length, rfLog: rfLog.length, zsuLog: zsuLog.length, unknownSide: hasFor ? g.getEventLogFor("xx").length : null });
  // обнаруженный противник: его шаги должны быть видны наблюдателю
  {
    const [px, py] = patch;
    const ox = px + 1, oy = py + 24;
    const g2 = mk(scene({ rf_bmd: [ox, oy, 0], zsu_recon: [ox, oy - 6] }), { fogOfWar: true });
    const det0 = sideDetected(g2, "rf", "zsu_recon");
    turn(g2, [], [{ unitId: "zsu_recon", type: "move", path: [[ox, oy - 5]] }]);
    const det1 = sideDetected(g2, "rf", "zsu_recon");
    const mv = g2.getEventLog().filter((e) => e.type === "moveStep" && e.unitId === "zsu_recon");
    const rf2 = g2.getEventLogFor("rf").filter((e) => e.type === "moveStep" && e.unitId === "zsu_recon");
    check("S2-3: шаги обнаруженного противника видны наблюдающей стороне", det0 && det1 && mv.length > 0 && rf2.length === mv.length, { det0, det1, moves: mv.map((e) => e.visibleTo), rfSees: rf2.length });
  }
  const orderAcc = log.filter((e) => e.type === "orderAccepted");
  info("orderAccepted visibility", orderAcc.map((e) => [e.unitId, e.visibleTo]));
}

// ---------- 8. зона контакта только от известных ----------
{
  const g = mk(null, { fogOfWar: true });
  // дорожная клетка рядом со скрытым противником
  let found = null;
  const zsu = g.getState().units.filter((u) => u.side === "zsu");
  for (let y = 0; y < H && !found; y++) for (let x = 0; x < W; x++) { const e = g.explainMove("rf_bmd", x, y, "move"); if (e.road && e.passable && zsu.some((u) => Math.hypot(u.x - x, u.y - y) <= 3)) { found = [x, y, e.regime, e.inContact]; break; } }
  check("зона контакта: рядом со скрытым противником дорога остаётся маршевой", found && found[3] === false, found);
  // рядом с обнаруженным
  const [px, py] = patch;
  const g2 = mk(scene({ rf_bmd: [px + 1, py + 24, 0], zsu_recon: [px + 1, py + 20] }), { fogOfWar: true });
  let road = null;
  for (let y = 0; y < H && !road; y++) for (let x = 0; x < W; x++) { const c = C[y][x]; if (c.mode === "road" && Math.hypot(x - (px + 1), y - (py + 20)) <= 2) { road = [x, y]; break; } }
  info("road near detected enemy", { road, detected: detectedBy(g2, "rf", "zsu_recon") });
}

// ---------- 9. полная партия 33 хода ----------
{
  const g = mk(null);
  const turnsSeen = [];
  let guard = 0;
  while (g.getState().phase !== "end" && guard++ < 100) { turnsSeen.push(g.getState().turn); turn(g); }
  const s = g.getState();
  const vc = g.getEventLog().filter((e) => e.type === "victoryCheck").map((e) => e.turn);
  check("полная партия без приказов: конец на ходе 33, победа проверяется в конце 33-го хода", s.phase === "end" && s.result && Math.max(...turnsSeen) === 33 && vc.length > 0 && g.getEventLog().filter((e) => e.type === "victoryCheck" && e.data && e.data.result).every((e) => e.turn === 33), { phase: s.phase, result: s.result, lastPlannedTurn: Math.max(...turnsSeen), victoryChecks: vc, turns: turnsSeen.length });
  const early = [];
  { const g2 = mk(null); let gd = 0; while (g2.getState().phase !== "end" && gd++ < 100) { turn(g2); if (g2.getState().turn <= 33 && g2.getState().phase === "end" && g2.getState().turn < 33) early.push(g2.getState().turn); if (g2.getState().phase !== "end" && g2.getState().result) early.push("result at turn " + g2.getState().turn); } }
  check("победа не объявляется до конца 33-го хода", early.length === 0, early);
  const vce = g.getEventLog().filter((e) => e.type === "victoryCheck").map((e) => [e.turn, e.data]);
  info("victoryCheck events", vce.slice(0, 2).concat(vce.slice(-1)));
}

fs.writeFileSync("/workspace/hostomel-game/tests/reports/stage2_engine.json", JSON.stringify(out, null, 1));
const f = out.checks.filter((c) => !c.ok).length;
console.log("RESULT " + (out.checks.length - f) + "/" + out.checks.length + " passed");
