// Самопроверка движка без браузера: node engine/selftest.mjs
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createGame, previewFire, buildWeaponsIndex, calcBasePHit, MORALE_STATE_RU, hexCenterM, metersToHex, hexNeighbors, hexDistM, hexDistTiles, squareToHex } from "./index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const rd = (p) => (existsSync(join(root, p)) ? JSON.parse(readFileSync(join(root, p), "utf8")) : undefined);

const data = {
  map: rd("data/map.json"), terrain: rd("data/terrain.json"), rules: rd("data/rules.json"),
  cells: rd("data/cells.json"), units: rd("data/units.json"), weather: rd("data/weather.json"),
  unitTypes: rd("data/unit_types.json"), scenario: rd("data/scenario.json"), weapons: rd("data/weapons.json"),
};
if (data.unitTypes && data.scenario) console.log("Найдены unit_types.json и scenario.json — используются новые форматы.");
else console.log("Новых форматов нет — используется data/units.json.");

let fails = 0;
function check(name, cond, extra = "") {
  console.log((cond ? "OK   " : "FAIL ") + name + (extra ? " — " + extra : ""));
  if (!cond) fails++;
}

const g = createGame(data, { seed: 42 });
console.log("Данные:", JSON.stringify(g.getDataInfo()));
g.startMatch("hotseat");

const st = () => g.getState();

// --- запас хода ---
function summarize(id, orderType) {
  const r = g.reachable(id, orderType);
  let far = null;
  for (const c of r.cells) if (!far || c.distanceTiles > far.distanceTiles) far = c;
  return { count: r.cells.length, far };
}
for (const id of ["rf_dsh1", "rf_bmd", "zsu_recon"]) {
  for (const ot of ["move", "covertMove"]) {
    const s = summarize(id, ot);
    console.log("Достижимо " + id + " (" + ot + "): клеток " + s.count + ", самый дальний путь " + (s.far ? s.far.distanceTiles.toFixed(2) : 0) + " тайла");
  }
}

// --- примеры скоростей по клеткам ---
const cells = data.cells.cells;
function findCell(pred) {
  for (let y = 0; y < data.map.height; y++) for (let x = 0; x < data.map.width; x++) if (pred(cells[y][x], x, y)) return [x, y];
  return null;
}
const samples = {
  paved: findCell((c) => c.vehicle.mode === "road" && c.roadSurface === "paved"),
  dirt: findCell((c) => c.vehicle.mode === "road" && c.roadSurface === "dirt"),
  firm: findCell((c) => c.vehicle.mode === "road" && c.roadSurface === "firm"),
  openOff: findCell((c) => c.vehicle.mode === "offroad" && c.vehicle.passable && c.vehicle.multiplierByGround.dry === 1),
  forestOff: findCell((c) => c.infantry.mode === "offroad" && c.treeCover >= 40 && c.treeCover < 60 && c.buildingDensity < 10 && c.marsh < 30 && c.water < 10),
};
for (const ground of ["dry", "wet"]) {
  const gg = createGame(data, { seed: 1, ground });
  gg.startMatch("rf");
  console.log("--- грунт: " + ground + " ---");
  for (const [name, xy] of Object.entries(samples)) {
    if (!xy) continue;
    const b = gg.explainMove("rf_bmd", xy[0], xy[1], "move");
    const i = gg.explainMove("rf_dsh1", xy[0], xy[1], "move");
    const f = (e) => (e.passable ? "" : "непроходимо ") + (e.road ? "дорога" : "вне дорог") + " " + e.regime + " " + e.baseSpeedKmh + "x" + e.multiplier.toFixed(2) + " = " + e.speedKmh.toFixed(2) + " км/ч, " + e.tilesPerTurn.toFixed(2) + " тайла/ход";
    console.log(name + " [" + xy + "] контакт=" + b.inContact + ": БМД: " + f(b) + " | пехота: " + f(i));
  }
}

{
  const bmdPaved = g.explainMove("rf_bmd", samples.paved[0], samples.paved[1], "move");
  const bmdDirt = g.explainMove("rf_bmd", samples.dirt[0], samples.dirt[1], "move");
  check("БМД: множитель мощёной дороги 1", Math.abs(bmdPaved.multiplier - 1) < 1e-9, String(bmdPaved.multiplier));
  check("БМД: множитель грунтовки при влажном грунте 0,4", Math.abs(bmdDirt.multiplier - 0.4) < 1e-9, String(bmdDirt.multiplier));
}

// --- несколько ходов со сценарными приказами ---
function orderTo(id, tx, ty, type = "move") {
  const p = g.previewPath(id, tx, ty, type);
  return p ? { unitId: id, type, path: p.path } : null;
}
const script = [
  { rf: [["rf_dsh1", 60, 16], ["rf_bmd", 68, 30]], zsu: [["zsu_recon", 82, 30, "covertMove"]] },
  { rf: [["rf_dsh1", 62, 18]], zsu: [["zsu_inf", 94, 38]] },
];
for (const turnOrders of script) {
  for (const side of ["rf", "zsu"]) {
    const list = turnOrders[side].map(([id, x, y, t]) => orderTo(id, x, y, t)).filter(Boolean);
    const r = g.issueOrders(side, list);
    if (!r.ok) console.log("приказ отклонён", side, JSON.stringify(r.results));
  }
  const before = st().turn;
  const ev = g.resolveTurn();
  const pos = st().units.map((u) => u.id + ":" + u.x + "," + u.y).join(" ");
  console.log("Ход " + before + ": событий " + ev.length + ", фаза " + st().phase + "; " + pos);
}

// --- столкновения: два отряда в одну клетку ---
{
  const c = createGame(data, { seed: 7 });
  c.startMatch("hotseat");
  const units = c.getState().units;
  let done = false;
  outer: for (const a of units) for (const b of units) {
    if (a.id === b.id || a.side !== b.side) continue;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const tx = a.x + dx, ty = a.y + dy;
      if (tx === a.x && ty === a.y) continue;
      const pa = c.previewPath(a.id, tx, ty), pb = c.previewPath(b.id, tx, ty);
      if (!pa || !pb || pa.path.length !== pb.path.length) continue;
      let clash = false;
      for (let i = 0; i < pa.path.length - 1; i++) if (pa.path[i][0] === pb.path[i][0] && pa.path[i][1] === pb.path[i][1]) clash = true;
      if (clash) continue;
      const r = c.issueOrders(a.side, [{ unitId: a.id, type: "move", path: pa.path }, { unitId: b.id, type: "move", path: pb.path }]);
      if (!r.ok) continue;
      const ev = c.resolveTurn();
      const halted = ev.filter((e) => e.type === "moveHalted");
      const after = c.getState().units;
      const ua = after.find((u) => u.id === a.id), ub = after.find((u) => u.id === b.id);
      console.log("  " + a.id + " и " + b.id + " -> [" + tx + "," + ty + "], остановки: " + JSON.stringify(halted.map((h) => [h.unitId, h.data.reason])));
      check("нет наложения отрядов", !(ua.x === ub.x && ua.y === ub.y));
      check("оба остановлены перед общей клеткой", halted.length >= 2 && halted.every((h) => h.data.reason === "sameTile"));
      done = true;
      break outer;
    }
  }
  if (!done) console.log("  пара не найдена");
}

// --- победа в конце последнего хода (число ходов из сценария) ---
{
  const c = createGame(data, { seed: 3 });
  c.startMatch("rf");
  const N = data.scenario ? data.scenario.turns : data.rules.turns;
  for (let t = 1; t < N; t++) c.resolveTurn();
  check("победа не объявляется до конца последнего хода", c.getState().result === null && c.getState().turn === N, { turn: c.getState().turn, turns: N });
  c.resolveTurn();
  const s = c.getState();
  check("после " + N + " ходов без приказов: десант стоит на полосе, оборона далеко — победа РФ", s.phase === "end" && s.result && s.result.winner === "rf", s.result && s.result.reason);
}

// --- сохранение и загрузка ---
{
  const sv = g.save();
  const c = createGame(data, { seed: 42 });
  const r = c.load(JSON.parse(JSON.stringify(sv)));
  check("сохранение hostomel-save-v2 загружается повтором", r.ok && sv.schema === "hostomel-save-v2" && sv.grid && sv.grid.type === "hex", r.reason || "");
  const a = JSON.stringify(g.getState().units), b = JSON.stringify(c.getState().units);
  check("позиции после загрузки совпадают", a === b);
}

// --- детерминизм ---
{
  const run = () => {
    const c = createGame(data, { seed: 5 });
    c.startMatch("hotseat");
    const p = c.previewPath("rf_bmd", 70, 30);
    if (p) c.issueOrders("rf", [{ unitId: "rf_bmd", type: "move", path: p.path }]);
    c.resolveTurn();
    return JSON.stringify(c.getState().units);
  };
  check("детерминизм при одинаковом seed", run() === run());
}


// --- новые форматы unit_types.json + scenario.json (синтетически из units.json) ---
{
  const types = {};
  const inst = [];
  for (const u of data.units.units) {
    const tid = u.side + "_" + u.type + "_" + u.mobility;
    if (!types[tid]) {
      types[tid] = { name: u.name, symbol: u.symbol, echelon: u.echelon, mobility: u.mobility, health: u.health, morale: u.morale, ammo: u.ammo, sight: u.sight, range: u.range };
      if (u.mobility === "vehicle") types[tid].speedKmh = { march: 20, combat: 10, covert: 6 };
    }
    const [_hx, _hy] = squareToHex(u.x, u.y); inst.push({ id: u.id, side: u.side, type: tid, x: _hx, y: _hy, name: u.name });
  }
  const d2 = { map: data.map, terrain: data.terrain, rules: data.rules, cells: data.cells,
    unitTypes: { schema: "hostomel-unit-types-v1", types },
    scenario: { schema: "hostomel-scenario-v1", sides: data.units.sides, units: inst, weather: data.weather } };
  const a = createGame(data, { seed: 9 }); a.startMatch("hotseat");
  const b = createGame(d2, { seed: 9 }); b.startMatch("hotseat");
  const ra = a.reachable("rf_bmd", "move").cells.length, rb = b.reachable("rf_bmd", "move").cells.length;
  check("адаптер новых форматов даёт тот же запас хода БМД", ra === rb && b.getDataInfo().ground === "wet", ra + " / " + rb);
}


// ================= Этап 2: видимость и туман войны =================
console.log("--- Этап 2: видимость ---");
const cloneJ = (o) => JSON.parse(JSON.stringify(o));
// Стенд: наблюдатель РФ (rf_dsh1, пехота, обзор 18) и цель ЗСУ (zsu_recon, разведка).
// Остальные отряды убраны в дальний угол, чтобы не мешать.
function rig(oPos, tPos, oFace, extra = {}) {
  const d = { map: data.map, terrain: data.terrain, rules: cloneJ(data.rules), cells: data.cells, weather: cloneJ(data.weather), weapons: data.weapons,
    unitTypes: data.unitTypes, scenario: data.scenario ? cloneJ(data.scenario) : undefined, units: data.units ? cloneJ(data.units) : undefined };
  const sc = d.scenario;
  const keep = [];
  let corner = 0;
  for (const u of sc.units) {
    if (u.id === "rf_dsh1") keep.push(Object.assign({}, u, { x: oPos[0], y: oPos[1], facing: oFace }));
    else if (u.id === "zsu_recon") keep.push(Object.assign({}, u, { x: tPos[0], y: tPos[1], facing: extra.tFace }));
    else if (extra.keepOthers) keep.push(u);
  }
  sc.units = keep;
  if (extra.weather) extra.weather(d.weather);
  const g = createGame(d, Object.assign({ seed: 1 }, extra.opts || {}));
  g.startMatch("hotseat");
  return g;
}
const seen = (g, side, id) => g.viewFor(side).units.some((u) => u.id === id && !u.lastKnown);
const marker = (g, side, id) => g.viewFor(side).contacts.find((m) => m.id === id) || null;
function endTurn(g, rf, zsu) {
  g.issueOrders("rf", rf || []);
  g.issueOrders("zsu", zsu || []);
  return g.resolveTurn();
}

// 2-E1: предел погоды
{
  const g = rig([20, 65], [30, 65], 90);
  const e = g.explainDetection("rf_dsh1", "zsu_recon");
  check("2-E1: при видимости 10 000 м предел погоды 100 тайлов и не ограничивает обзор", e && e.weatherLimit === 100 && e.R === e.sight, e && ("W=" + e.weatherLimit + " R=" + e.R + " sight=" + e.sight));
  const g33 = rig([20, 65], [30, 65], 90);
  for (let t = 1; t < 33; t++) { endTurn(g33); if (g33.getState().phase === "handover") g33.continueHandover(); }
  const e33 = g33.explainDetection("rf_dsh1", "zsu_recon");
  check("2-E1: ход 33 — сумерки, свет 0,6", g33.getState().turn === 33 && e33 && e33.light === "twilight" && Math.abs(e33.lightK - 0.6) < 1e-9, e33 && (e33.light + " " + e33.lightK + " R=" + e33.R));
}
{
  // тестовый туман: видимость 300 м
  const fog = (w) => { for (const t of w.turns) { t.conditions.visibilityM = 300; t.conditions.fog = { kind: "fog", intensity: 1 }; } };
  const gNear = rig([20, 65], [22, 65], 90, { weather: fog });
  const gFar = rig([20, 65], [24, 65], 90, { weather: fog });
  const eN = gNear.explainDetection("rf_dsh1", "zsu_recon");
  const eF = gFar.explainDetection("rf_dsh1", "zsu_recon");
  // W = 300/100 × 0,3 = 0,9 тайла; ближнее правило (d ≤ 2) не может превысить предел погоды? Проверяем d=4.
  check("2-E1: туман 300 м — цель на 4 тайла не обнаружена", !seen(gFar, "rf", "zsu_recon"), eF ? JSON.stringify({ W: eF.weatherLimit, P: eF.P }) : "разбор скрыт (цель не обнаружена)");
  const gFar2 = rig([20, 65], [24, 65], 90);
  check("2-E1: та же цель при видимости 10 км обнаружена", seen(gFar2, "rf", "zsu_recon"));
}
{
  // преграды: лес и здания между наблюдателем и целью
  const gF = rig(squareToHex(93, 1), squareToHex(99, 1), 90);
  const gB = rig(squareToHex(98, 1), squareToHex(104, 1), 90);
  check("2-E1: цель за двумя клетками леса не обнаружена", !seen(gF, "rf", "zsu_recon"));
  check("2-E1: цель за зданиями не обнаружена", !seen(gB, "rf", "zsu_recon"));
  const gOpen = rig([20, 65], [26, 65], 90);
  check("2-E1: на открытом поле на той же дистанции цель обнаружена", seen(gOpen, "rf", "zsu_recon"));
  const a = JSON.stringify(gOpen.viewFor("rf")), b = JSON.stringify(gOpen.viewFor("rf"));
  const g2 = rig([20, 65], [26, 65], 90);
  check("2-E1: результат одинаков при повторном расчёте", a === b && a === JSON.stringify(g2.viewFor("rf")));
}

// 2-E2: вид стороны и контакты
{
  const g = rig([20, 65], [26, 65], 90);
  g.issueOrders("zsu", [{ unitId: "zsu_recon", type: "observe", azimuth: 270 }]);
  const v = g.viewFor("rf");
  const ids = v.units.map((u) => u.id);
  check("2-E2: вид РФ содержит свои отряды и обнаруженного противника", ids.includes("rf_dsh1") && ids.includes("zsu_recon"));
  check("2-E2: чужие приказы не передаются", !JSON.stringify(v.orders).includes("zsu_recon") && !("zsu" in v.orders));
  const gH = rig([20, 65], [45, 65], 90);
  const vh = gH.viewFor("rf");
  check("2-E2: необнаруженный противник не передаётся", !vh.units.some((u) => u.side === "zsu") && vh.contacts.length === 0, vh.units.map((u) => u.id).join(","));
  check("2-E2: разбор для необнаруженного противника не выдаётся", gH.explainDetection("rf_dsh1", "zsu_recon") === null);
  check("2-E2: visibleCells — список клеток", Array.isArray(v.visibleCells) && v.visibleCells.length > 0, v.visibleCells.length);
}
{
  // маркер: цель обнаружена, затем уходит из видимости
  const g = rig([20, 65], [34, 65], 90);
  check("маркер: в начале цель на дистанции 12 обнаружена", seen(g, "rf", "zsu_recon"));
  // цель уходит на восток
  const p = g.previewPath("zsu_recon", 36, 65, "covertMove");
  const ev1 = endTurn(g, [], p ? [{ unitId: "zsu_recon", type: "covertMove", path: p.path }] : []);
  const m1 = marker(g, "rf", "zsu_recon");
  const lostEv = g.getEventLog().filter((e) => e.type === "contactLost" && e.unitId === "zsu_recon");
  check("2-E2: после ухода цели появляется маркер с возрастом 1", !seen(g, "rf", "zsu_recon") && m1 && m1.contactAge === 1 && m1.lastKnown === true, JSON.stringify({ pos: g.getState().units.find((u) => u.id === "zsu_recon"), m1, lost: lostEv.length }));
  const ages = [m1 && m1.contactAge];
  for (let i = 0; i < 3; i++) {
    endTurn(g);
    const m = marker(g, "rf", "zsu_recon");
    ages.push(m ? m.contactAge : null);
  }
  check("2-E2: возраст маркера растёт на 1 за ход и маркер исчезает после 3 ходов", ages[0] === 1 && ages[1] === 2 && ages[2] === 3 && ages[3] === null, JSON.stringify(ages));
}

// 2-E3: заметность
{
  // максимальная дистанция обнаружения при заданном движении цели: цель двигается на восток, наблюдатель смотрит на восток
  function maxDetectDist(kind) {
    let best = 0;
    for (let d = 1; d <= 25; d++) {
      const g = rig([20, 65], [20 + d - 1, 65], 90);
      // цель делает шаг на восток в клетку 20+d (если может), итог — дистанция d
      const tx = 20 + d;
      endTurn(g, [], [{ unitId: "zsu_recon", type: kind, path: [[20 + d, 65]] }]);
      const t = g.getState().units.find((u) => u.id === "zsu_recon");
      if (t.x !== tx) continue;
      if (seen(g, "rf", "zsu_recon")) best = d;
    }
    return best;
  }
  const dOpen = maxDetectDist("move"), dCov = maxDetectDist("covertMove");
  check("2-E3: скрытно двигавшийся отряд обнаруживается не дальше открыто двигавшегося", dCov <= dOpen && dOpen > 0, "открыто " + dOpen + ", скрытно " + dCov);
}
{
  // цель в лесу: поставим цель на клетку леса рядом с полем — сравним explainDetection напрямую через обнаружение
  // лес [53,65] (W56) между? используем цель в лесу [53,65] и цель в поле [51,65] от наблюдателя [46,65]? проверим
  const gField = rig([45, 65], [51, 65], 90);
  const gForest = rig([47, 65], [53, 65], 90);
  const ef = gField.explainDetection("rf_dsh1", "zsu_recon");
  const ew = gForest.explainDetection("rf_dsh1", "zsu_recon");
  console.log("  поле:", ef ? ef.conspicuity.terrain + " S=" + ef.conspicuity.S + " P=" + ef.P : "не обнаружена", "| лес:", ew ? ew.conspicuity.terrain + " S=" + ew.conspicuity.S + " P=" + ew.P : "не обнаружена");
}
{
  // сравнение дальности: цель стоит в поле или в лесу; ищем максимальную дистанцию
  function maxDistTargetAt(tx, ty) {
    let best = 0;
    for (let d = 1; d <= 25; d++) {
      const g = rig([tx - d, ty], [tx, ty], 90);
      if (seen(g, "rf", "zsu_recon")) best = Math.max(best, d);
    }
    return best;
  }
  const dField = maxDistTargetAt(51, 65), dForest = maxDistTargetAt(53, 65);
  const gT = rig([45, 65], [51, 65], 90, { opts: { fogOfWar: false } });
  const eW = gT.explainDetection("rf_dsh1", "zsu_recon");
  check("2-E3: цель в лесу обнаруживается не дальше цели в поле", dForest <= dField && dField > 0, "поле " + dField + ", лес " + dForest + " (клетка леса " + data.cells.cells[65][53].legacy + ")");
  // заметность леса по разбору без тумана
  {
    const _wHex = findCell((c, x, y) => c.legacy === "W" && x > 10); const gW = rig([_wHex[0] - 4, _wHex[1]], _wHex, 90, { opts: { fogOfWar: false } });
    const ew = gW.explainDetection("rf_dsh1", "zsu_recon");
    check("2-E3: заметность цели в лесу ниже, чем в поле", ew && eW && ew.conspicuity.terrainK < eW.conspicuity.terrainK, ew && ("лес " + ew.conspicuity.terrain + " k=" + ew.conspicuity.terrainK + ", поле " + eW.conspicuity.terrain + " k=" + eW.conspicuity.terrainK));
  }
}

// 2-E4: секторы
{
  const inSec = rig([20, 65], [28, 65], 90);    // цель на востоке, наблюдатель смотрит на восток
  const outSec = rig([20, 65], [28, 65], 270);  // смотрит на запад
  const ei = inSec.explainDetection("rf_dsh1", "zsu_recon");
  check("2-E4: цель на дистанции 8 внутри сектора обнаружена", seen(inSec, "rf", "zsu_recon") && ei && ei.sector.inside, ei && ("P=" + ei.P));
  check("2-E4: та же цель вне сектора не обнаружена", !seen(outSec, "rf", "zsu_recon"));
}
{
  // observe: дистанция 14 — стоя без observe не обнаружена, с observe внутри сектора обнаружена
  const g0 = rig([20, 65], [36, 65], 90);
  const g1 = rig([20, 65], [36, 65], 0);
  const r = g1.planOrder({ unitId: "rf_dsh1", type: "observe", azimuth: 90 });
  const obsOrder = g1.viewFor("rf").orders.rf_dsh1;
  endTurn(g1, [obsOrder]);
  // после хода observe снимается; проверим состояние в момент выполнения через событие detected
  const det = g1.getEventLog().some((e) => e.type === "detected" && e.unitId === "zsu_recon" && e.visibleTo.includes("rf"));
  check("2-E4: без observe цель на дистанции 14 не обнаружена", !seen(g0, "rf", "zsu_recon"));
  check("2-E4: observe принят", r.ok, r.reason || "");
  check("2-E4: observe увеличивает дальность внутри сектора", det, "detected=" + det);
}
{
  // observe не выше предела погоды: видимость 300 м, туман
  const fog = (w) => { for (const t of w.turns) { t.conditions.visibilityM = 300; t.conditions.fog = { kind: "fog", intensity: 1 }; } };
  const g = rig([20, 65], [23, 65], 0, { weather: fog });
  endTurn(g, [{ unitId: "rf_dsh1", type: "observe", azimuth: 90 }]);
  const det = g.getEventLog().some((e) => e.type === "detected" && e.unitId === "zsu_recon" && e.visibleTo.includes("rf"));
  check("2-E4: observe не поднимает дальность выше предела погоды", !det);
}
{
  // направление по последнему движению
  const g = rig([20, 65], [45, 65], 90);
  endTurn(g, [{ unitId: "rf_dsh1", type: "move", path: [[20, 66], [20, 67]] }]);
  const u = g.getState().units.find((q) => q.id === "rf_dsh1");
  check("2-E4: направление после движения — на юг (180°)", u.y > 65 && u.x === 20 && Math.abs(u.facing - 180) < 1e-6, u.x + "," + u.y + " facing=" + u.facing);
}
{
  // детерминизм с туманом
  const run = () => { const g = rig([20, 65], [26, 65], 90); for (let i = 0; i < 3; i++) endTurn(g); return JSON.stringify(g.viewFor("rf")) + JSON.stringify(g.viewFor("zsu")) + JSON.stringify(g.getEventLog()); };
  check("этап 2: детерминизм вида стороны и журнала", run() === run());
}


// ================= FRA-9: явный приказ hold и видимые клетки =================
console.log("--- FRA-9: hold и visibleCells ---");
{
  const g = createGame(data, { seed: 7 });
  g.startMatch("hotseat");
  const ids = g.getState().units.filter((u) => u.side === "rf").map((u) => u.id);
  const r = g.planOrder({ unitId: ids[0], type: "hold" });
  const p = g.previewPath(ids[1], g.getState().units.find((u) => u.id === ids[1]).x, g.getState().units.find((u) => u.id === ids[1]).y + 1, "move");
  check("FRA-9: planOrder hold принят", r.ok, r.reason || "");
  const o = g.viewFor("rf").orders[ids[0]];
  check("FRA-9: hold виден в viewFor(side).orders как type hold", !!o && o.type === "hold", JSON.stringify(o));
  check("FRA-9: hold не виден другой стороне", g.viewFor("zsu").orders[ids[0]] === undefined);
  // hold через issueOrders
  const r2 = g.issueOrders("rf", [{ unitId: ids[0], type: "hold" }, { unitId: ids[2], type: "hold" }]);
  const orf = g.getState().orders.rf;
  check("FRA-9: issueOrders сохраняет hold", r2.ok && orf[ids[0]] && orf[ids[0]].type === "hold" && orf[ids[2]] && orf[ids[2]].type === "hold", JSON.stringify(Object.keys(orf)));
  // hold заменяет прежний приказ движения
  if (p) g.planOrder({ unitId: ids[1], type: "move", path: p.path });
  g.planOrder({ unitId: ids[1], type: "hold" });
  check("FRA-9: hold заменяет приказ движения того же отряда", g.getState().orders.rf[ids[1]] && g.getState().orders.rf[ids[1]].type === "hold");
  // сохранение и загрузка
  const sv = JSON.parse(JSON.stringify(g.save()));
  const c = createGame(data, { seed: 7 });
  const lr = c.load(sv);
  const co = c.viewFor("rf").orders;
  check("FRA-9: hold сохраняется в pendingOrders и восстанавливается после load",
    lr.ok && sv.pendingOrders.rf[ids[0]] && sv.pendingOrders.rf[ids[0]].type === "hold" &&
    [ids[0], ids[1], ids[2]].every((id) => co[id] && co[id].type === "hold"), lr.reason || JSON.stringify(co));
  // поведение hold = стоять: сравнить с партией без приказов
  const before = JSON.stringify(g.getState().units.map((u) => [u.id, u.x, u.y]));
  const g2 = createGame(data, { seed: 7 }); g2.startMatch("hotseat");
  g.resolveTurn(); g2.resolveTurn();
  check("FRA-9: hold не двигает отряд (позиции как без приказов)",
    before === JSON.stringify(g.getState().units.map((u) => [u.id, u.x, u.y])) &&
    JSON.stringify(g.getState().units.map((u) => [u.id, u.x, u.y])) === JSON.stringify(g2.getState().units.map((u) => [u.id, u.x, u.y])));
  check("FRA-9: hold снимается в конце хода, как остальные приказы", Object.keys(g.getState().orders.rf).length === 0 && Object.keys(g.viewFor("rf").orders).length === 0);
  // hold в истории хода сохраняется и повтор при загрузке проходит
  const sv2 = JSON.parse(JSON.stringify(g.save()));
  const c2 = createGame(data, { seed: 7 });
  const lr2 = c2.load(sv2);
  check("FRA-9: сохранение с hold в истории хода загружается повтором", lr2.ok && sv2.turns[0].orders.rf[ids[0]] && sv2.turns[0].orders.rf[ids[0]].type === "hold", lr2.reason || "");
  // старое сохранение без hold (hold раньше не записывался)
  const old = JSON.parse(JSON.stringify(g2.save()));
  const c3 = createGame(data, { seed: 7 });
  const lr3 = c3.load(old);
  check("FRA-9: старое сохранение без hold загружается", lr3.ok && Object.keys(c3.getState().orders.rf).length === 0, lr3.reason || "");
  // cancelOrder снимает hold
  g.planOrder({ unitId: ids[0], type: "hold" });
  g.cancelOrder(ids[0]);
  check("FRA-9: cancelOrder снимает hold", g.getState().orders.rf[ids[0]] === undefined);
}
{
  const W = data.map.width, H = data.map.height;
  const g = rig([20, 65], [26, 65], 90);
  const v = g.viewFor("rf");
  check("FRA-9: visibleMask — Uint8Array длиной W×H", v.visibleMask instanceof Uint8Array && v.visibleMask.length === W * H, v.visibleMask && v.visibleMask.length);
  const m = g.visibleCellsMaskFor("rf");
  const list = g.visibleCellsFor("rf");
  check("FRA-9: visibleCellsFor совпадает с viewFor().visibleCells", JSON.stringify(list) === JSON.stringify(v.visibleCells));
  check("FRA-9: список visibleCells совпадает с маской (индекс y×W+x)",
    list.length === m.reduce((a, b) => a + b, 0) && list.every(([x, y]) => m[y * W + x] === 1) && JSON.stringify(Array.from(v.visibleMask)) === JSON.stringify(Array.from(m)), list.length);
  const t = g.getState().units.find((u) => u.id === "zsu_recon");
  check("FRA-9: клетка обнаруженного противника видима", seen(g, "rf", "zsu_recon") && m[t.y * W + t.x] === 1);
  const o = g.getState().units.find((u) => u.id === "rf_dsh1");
  check("FRA-9: клетка своего отряда видима", m[o.y * W + o.x] === 1);
  // сектор: вперёд (восток) видно дальше, чем назад
  check("FRA-9: внутри сектора видно дальше, чем вне сектора", m[65 * W + 32] === 1 && m[65 * W + 8] === 0, "east32=" + m[65 * W + 32] + " west8=" + m[65 * W + 8]);
}
{
  // предел погоды: туман, видимость 300 м → W = 3 × k
  const fog = (w) => { for (const t of w.turns) { t.conditions.visibilityM = 300; t.conditions.fog = { kind: "fog", intensity: 1 }; } };
  const g = rig([20, 65], [22, 65], 90, { weather: fog });
  const W = data.map.width, H = data.map.height;
  const e = g.explainDetection("rf_dsh1", "rf_dsh1");
  const Wl = e.weatherLimit;
  let beyond = 0, beyondVisible = 0;
  for (const side of ["rf", "zsu"]) {
    const m = g.viewFor(side).visibleMask;
    const own = g.getState().units.filter((u) => u.alive && u.side === side);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (own.every((u) => hexDistTiles(u.x, u.y, x, y) > Wl + 1e-9)) { beyond++; if (m[y * W + x]) beyondVisible++; }
    }
  }
  check("FRA-9: при тумане ни одна клетка за пределом погоды не видима", Wl < 5 && beyondVisible === 0, "W=" + Wl + " beyond=" + beyond + " visibleBeyond=" + beyondVisible);
  const t = g.getState().units.find((u) => u.id === "zsu_recon");
  check("FRA-9: в тумане клетка обнаруженного противника видима", !seen(g, "rf", "zsu_recon") || g.visibleCellsMaskFor("rf")[t.y * W + t.x] === 1);
}
{
  // все ходы: клетка каждого обнаруженного противника видима, клетки за пределом погоды — нет
  const g = createGame(data, { seed: 11 });
  g.startMatch("rf");
  const W = data.map.width, H = data.map.height;
  let det = 0, detBad = 0, wBad = 0, maxMs = 0;
  for (let turn = 1; turn <= 33; turn++) {
    for (const side of ["rf", "zsu"]) {
      const t0 = performance.now();
      const v = g.viewFor(side);
      maxMs = Math.max(maxMs, performance.now() - t0);
      const m = v.visibleMask;
      for (const u of v.units) if (u.contact === "detected") { det++; if (!m[u.y * W + u.x]) detBad++; }
      const own = g.getState().units.filter((u) => u.alive && u.side === side);
      const Wl = g.explainDetection(own[0].id, own[0].id).weatherLimit;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (m[y * W + x] && own.every((u) => hexDistTiles(u.x, u.y, x, y) > Wl + 1e-9)) wBad++;
      }
    }
    if (g.getState().phase === "end") break;
    // ЗСУ идут к полосе, чтобы появились обнаружения
    const z = g.getState().units.filter((u) => u.side === "zsu" && u.alive);
    const orders = [];
    for (const u of z) {
      const pth = g.previewPath(u.id, Math.max(0, u.x - 3), u.y - 1 < 0 ? u.y : u.y - 1, "move");
      if (pth && pth.path.length) orders.push({ unitId: u.id, type: "move", path: pth.path });
    }
    g.issueOrders("zsu", orders);
    g.resolveTurn();
  }
  check("FRA-9: за 33 хода клетка каждого обнаруженного противника видима", detBad === 0, "обнаружений " + det + ", нарушений " + detBad);
  check("FRA-9: за 33 хода нет видимых клеток за пределом погоды", wBad === 0, "нарушений " + wBad);
  console.log("FRA-9: максимальное время viewFor (с visibleCells) " + maxMs.toFixed(1) + " мс");
}
{
  const g = createGame(data, { seed: 1 }); g.startMatch("hotseat");
  const times = [];
  for (let i = 0; i < 50; i++) for (const side of ["rf", "zsu"]) { const t0 = performance.now(); g.visibleCellsMaskFor(side); times.push(performance.now() - t0); }
  times.sort((a, b) => a - b);
  console.log("FRA-9: visibleCellsMaskFor, медиана " + times[25].toFixed(2) + " мс, максимум " + times[times.length - 1].toFixed(2) + " мс");
  const gf = createGame(data, { seed: 1, fogOfWar: false }); gf.startMatch("hotseat");
  const vf = gf.viewFor("rf");
  check("FRA-9: без тумана войны visibleCells и visibleMask = null", vf.visibleCells === null && vf.visibleMask === null);
}


// ================= S2-3: видимость событий движения =================
console.log("--- S2-3: visibleTo у moveStep ---");
{
  const mkRig = (tPos) => {
    const d = { map: data.map, terrain: data.terrain, rules: cloneJ(data.rules), cells: data.cells, weather: cloneJ(data.weather),
      unitTypes: data.unitTypes, scenario: cloneJ(data.scenario) };
    d.scenario.units = d.scenario.units.filter((u) => u.id === "rf_dsh1" || u.id === "zsu_recon")
      .map((u) => u.id === "rf_dsh1" ? Object.assign({}, u, { x: 20, y: 65, facing: 90 }) : Object.assign({}, u, { x: tPos[0], y: tPos[1] }));
    const g = createGame(d, { seed: 1 }); g.startMatch("hotseat"); return g;
  };
  const go = (g, x, y) => { const p = g.previewPath("zsu_recon", x, y, "move"); g.issueOrders("zsu", p ? [{ unitId: "zsu_recon", type: "move", path: p.path }] : []); g.resolveTurn(); return g.getEventLog(); };
  const steps = (log) => log.filter((e) => (e.type === "moveStep" || e.type === "moveHalted") && e.unitId === "zsu_recon");
  // 1. скрытый противник движется вдали: шаги видны только ЗСУ
  {
    const log = go(mkRig([45, 65]), 42, 65);
    const ms = steps(log);
    check("S2-3: шаги скрытого противника видны только его стороне", ms.length > 0 && ms.every((e) => JSON.stringify(e.visibleTo) === '["zsu"]'), ms.map((e) => e.visibleTo));
  }
  // 2. противник обнаружен в конце хода: все его шаги видны РФ
  {
    const g = mkRig([26, 65]);
    const rc = g.reachable("zsu_recon", "move").cells.filter((c) => c.y === 65).sort((a, b) => Math.abs(a.x - 30) - Math.abs(b.x - 30))[0];
    const log = go(g, rc.x, rc.y);
    const ms = steps(log);
    const endSeen = g.viewFor("rf").units.some((u) => u.id === "zsu_recon" && u.contact === "detected");
    check("S2-3: противник обнаружен в конце хода — все его шаги видны наблюдателю", ms.length > 0 && endSeen && ms.every((e) => e.visibleTo.includes("rf") && e.visibleTo.includes("zsu")), { endSeen, v: ms.map((e) => e.visibleTo) });
  }
  // 3. замечен по пути, к концу хода контакт потерян: видны только шаги, где он был обнаружен
  {
    const log = go(mkRig([36, 65]), 38, 65);
    const ms = steps(log);
    const vis = ms.filter((e) => e.visibleTo.includes("rf"));
    const lost = log.some((e) => e.type === "contactLost" && e.unitId === "zsu_recon");
    check("S2-3: замечен по пути и потерян к концу — РФ видит только шаги, где он обнаружен",
      lost && vis.length > 0 && vis.length < ms.length && ms.every((e) => e.visibleTo.includes("zsu")),
      ms.map((e) => [e.step, e.data.to, e.visibleTo]));
  }
  // 4. getEventLogFor
  {
    const g = mkRig([45, 65]);
    go(g, 42, 65);
    const all = g.getEventLog(), rf = g.getEventLogFor("rf"), zsu = g.getEventLogFor("zsu");
    check("S2-3: getEventLogFor(rf) не содержит шагов скрытого zsu_recon", !rf.some((e) => e.unitId === "zsu_recon") && zsu.some((e) => e.type === "moveStep" && e.unitId === "zsu_recon"));
    check("S2-3: getEventLogFor отдаёт только события с этой стороной в visibleTo",
      rf.every((e) => e.visibleTo.includes("rf")) && zsu.every((e) => e.visibleTo.includes("zsu")) &&
      rf.length === all.filter((e) => e.visibleTo.includes("rf")).length && zsu.length === all.filter((e) => e.visibleTo.includes("zsu")).length);
    check("S2-3: свои шаги видны своей стороне", g.getEventLogFor("rf").every((e) => e.side !== "rf" || e.visibleTo.includes("rf")));
    rf.length = 0;
    check("S2-3: getEventLogFor возвращает копию", g.getEventLogFor("rf").length > 0);
    check("S2-3: getEventLogFor неизвестной стороны — пустой список", g.getEventLogFor("xx").length === 0);
  }
  // 5. без тумана войны шаги видны обеим сторонам
  {
    const d = { map: data.map, terrain: data.terrain, rules: cloneJ(data.rules), cells: data.cells, weather: cloneJ(data.weather), unitTypes: data.unitTypes, scenario: cloneJ(data.scenario) };
    const g = createGame(d, { seed: 1, fogOfWar: false }); g.startMatch("hotseat");
    const _hq = g.getState().units.find((u) => u.id === "zsu_hq"); const r = g.reachable("zsu_hq", "move").cells.find((q) => q.x !== _hq.x || q.y !== _hq.y);
    const p = r && g.previewPath("zsu_hq", r.x, r.y, "move");
    g.issueOrders("zsu", p ? [{ unitId: "zsu_hq", type: "move", path: p.path }] : []);
    g.resolveTurn();
    const ms = g.getEventLog().filter((e) => e.type === "moveStep");
    check("S2-3: без тумана войны шаги видны обеим сторонам", ms.length > 0 && ms.every((e) => e.visibleTo.includes("rf") && e.visibleTo.includes("zsu")), ms.length);
  }
}


// ================= Этап 3: огонь, потери, мораль =================
console.log("--- Этап 3: огонь, потери, мораль ---");
{
  // 1. P_hit по таблицам weapons.md / weapons.json (все 235 контрольных точек)
  const wi = buildWeaponsIndex(data.weapons);
  let total = 0, bad = 0;
  for (const [wid, samples] of Object.entries(data.weapons.hitModelSamples)) {
    const w = wi.byId[wid];
    for (const sp of samples) {
      total++;
      const got = Math.round(calcBasePHit(w, sp.rangeM, wi.hitModel) * 100) / 100;
      if (Math.abs(got - sp.p) > 0.011) bad++;
    }
  }
  check("3-1: P_hit совпадает со всеми табличными точками weapons.md", total >= 200 && bad === 0, total + " точек, расхождений " + bad);
  // точечная проверка ключевых значений
  check("3-1: АК-74 400м=0.60, 600м=0.40, 800м=0.15, 1000м=0",
    Math.abs(calcBasePHit(wi.byId.ak74, 400, wi.hitModel) - 0.6) < 0.01 &&
    Math.abs(calcBasePHit(wi.byId.ak74, 600, wi.hitModel) - 0.4) < 0.01 &&
    Math.abs(calcBasePHit(wi.byId.ak74, 800, wi.hitModel) - 0.15) < 0.01 &&
    calcBasePHit(wi.byId.ak74, 1000, wi.hitModel) === 0);
}
{
  // 2. Слияние composition (zsu_pzrk 8 человек, rf_dsh1 22 человека и bmd present 0)
  const g3 = createGame(data, { seed: 10 });
  g3.startMatch("hotseat");
  const uPzrk = g3.getState().units.find((u) => u.id === "zsu_pzrk");
  const uDsh1 = g3.getState().units.find((u) => u.id === "rf_dsh1");
  check("3-2: слияние composition — zsu_pzrk 8 чел., БМП present=1",
    uPzrk.composition.personnel.authorized === 8 && uPzrk.composition.personnel.current === 8 &&
    uPzrk.composition.equipment.find((e) => e.id === "bmp")?.present === 1);
  check("3-2: слияние composition — rf_dsh1 22 чел., БМД present=0",
    uDsh1.composition.personnel.authorized === 22 && uDsh1.composition.personnel.current === 22 &&
    uDsh1.composition.equipment.find((e) => e.id === "bmd")?.present === 0);
}
{
  // 3. Огонь, выбор оружия (2a42 HE vs AP, поддержка pkm ×1.1), чистый previewFire и защита тумана
  const d = { map: data.map, terrain: data.terrain, rules: cloneJ(data.rules), cells: data.cells, weather: cloneJ(data.weather),
    weapons: data.weapons, unitTypes: data.unitTypes, scenario: cloneJ(data.scenario) };
  d.scenario.units = d.scenario.units.filter((u) => ["rf_bmd", "rf_dsh1", "zsu_recon", "zsu_pzrk"].includes(u.id)).map((u) => {
    if (u.id === "rf_bmd") return Object.assign({}, u, { x: 20, y: 65, facing: 90 });
    if (u.id === "rf_dsh1") return Object.assign({}, u, { x: 20, y: 66, facing: 90 });
    if (u.id === "zsu_recon") return Object.assign({}, u, { x: 24, y: 65, facing: 270 });
    if (u.id === "zsu_pzrk") return Object.assign({}, u, { x: 24, y: 66, facing: 270 });
    return u;
  });
  const g3 = createGame(d, { seed: 12 });
  g3.startMatch("hotseat");
  const pfInf = g3.previewFire("rf_bmd", { unitId: "zsu_recon" });
  const pfArm = g3.previewFire("rf_bmd", { unitId: "zsu_pzrk" });
  const pfPure = previewFire(g3.viewFor("rf"), d, "rf_bmd", { unitId: "zsu_recon" });
  check("3-3: 2a42 по пехоте берёт ac_30_he, по броне — ac_30_ap",
    pfInf && pfInf.weaponId === "2a42" && pfInf.ammo === "ac_30_he" && !pfInf.isArmor &&
    pfArm && pfArm.weaponId === "2a42" && pfArm.ammo === "ac_30_ap" && pfArm.isArmor && pfArm.cover === "bmp_front",
    { inf: pfInf && [pfInf.ammo, pfInf.cover], arm: pfArm && [pfArm.ammo, pfArm.cover] });
  check("3-3: чистый previewFire совпадает с методом игры и содержит разбор",
    pfPure && pfPure.pHit === pfInf.pHit && pfPure.pPenetrate === pfInf.pPenetrate && pfPure.modifiers.kSupport === 1.1);
  // Igla (role none) не предлагается для стрельбы
  const pfPzrk = g3.previewFire("zsu_pzrk", { unitId: "rf_dsh1" });
  check("3-3: ПЗРК Игла (role none) не применяется по наземным целям",
    pfPzrk && pfPzrk.weaponId === "ak74" && !pfPzrk.availableWeapons.some((w) => w.id === "igla"));
  // Защита тумана: спрятанный противник не раскрывается через previewFire
  const gFog = rig([20, 65], [60, 65], 90);
  check("3-3: previewFire возвращает null для необнаруженного противника",
    gFog.previewFire("rf_dsh1", { unitId: "zsu_recon" }) === null &&
    previewFire(gFog.getState(), { ...data, scenario: cloneJ(data.scenario) }, "rf_dsh1", { unitId: "zsu_recon" }) === null);
  // viewFor: свои имеют состав/подавление/слово состояния; обнаруженный противник — только слово состояния
  const vrf = g3.viewFor("rf");
  const ownU = vrf.units.find((u) => u.id === "rf_dsh1");
  const foeU = vrf.units.find((u) => u.id === "zsu_pzrk");
  check("3-3: viewFor — свой отряд имеет состав и подавление, чужой — только moraleState без численности",
    ownU.composition.personnel.current === 22 && ownU.moraleState === "устойчив" && ownU.suppression === 0 &&
    foeU && foeU.moraleState === "устойчив" && foeU.composition === undefined && foeU.suppression === undefined && foeU.morale === undefined);
}
{
  // 4. Детерминизм по seed, firePrep (постоянный, приоритет fire, движение ×0.7) и сохранение/повтор
  const runMatch = (seed) => {
    const g3 = rig([20, 65], [24, 65], 90);
    g3.planOrder({ unitId: "rf_dsh1", type: "firePrep", sector: { azimuth: 90, width: 60 }, rangeTiles: 8 });
    g3.resolveTurn();
    if (g3.getState().phase === "handover") g3.continueHandover();
    g3.resolveTurn(); // второй ход: firePrep сохраняется и снова срабатывает
    return g3;
  };
  const a = runMatch(77), b = runMatch(77);
  check("3-4: детерминизм боя и морали при одинаковом seed",
    JSON.stringify(a.getState().units) === JSON.stringify(b.getState().units) &&
    JSON.stringify(a.getEventLog()) === JSON.stringify(b.getEventLog()));
  const fires = a.getEventLog().filter((e) => e.type === "fire" && e.data.prep === true);
  check("3-4: firePrep сохраняется на следующие ходы и срабатывает", fires.length === 2 && !!a.viewFor("rf").standingOrders.rf_dsh1);
  // сохранение и загрузка с firePrep и потерями
  const sv = JSON.parse(JSON.stringify(a.save()));
  const c = rig([20, 65], [24, 65], 90);
  const gLoad = createGame({ map: data.map, terrain: data.terrain, rules: cloneJ(data.rules), cells: data.cells, weather: cloneJ(data.weather), weapons: data.weapons, unitTypes: data.unitTypes, scenario: Object.assign(cloneJ(data.scenario), { units: sv.initialUnits }) }, { seed: 77 });
  const lr = gLoad.load(sv);
  check("3-4: save/load воспроизводит состояние боя, потери, мораль и firePrep",
    lr.ok && JSON.stringify(gLoad.getState().units) === JSON.stringify(a.getState().units) &&
    !!gLoad.viewFor("rf").standingOrders.rf_dsh1, lr.reason || "");
  // движение с firePrep -> kShooterMoved = 0.7
  const gm = rig([20, 65], [25, 65], 90);
  gm.planOrder({ unitId: "rf_dsh1", type: "firePrep", sector: { azimuth: 90, width: 60 }, rangeTiles: 8 });
  const mp = gm.previewPath("rf_dsh1", 21, 65, "move");
  gm.planOrder({ unitId: "rf_dsh1", type: "move", path: mp.path });
  gm.resolveTurn();
  const fEv = gm.getEventLog().find((e) => e.type === "fire" && e.unitId === "rf_dsh1");
  check("3-4: движение с firePrep разрешено и даёт штраф ×0.7",
    !!fEv && fEv.data.prep === true && fEv.data.breakdown.modifiers.kShooterMoved === 0.7, fEv && fEv.data.breakdown.modifiers);
}
{
  // 5. Подавление, отход (withdrawing), небоеспособность (incapable) и восстановление
  const d = { map: data.map, terrain: data.terrain, rules: cloneJ(data.rules), cells: data.cells, weather: cloneJ(data.weather),
    weapons: data.weapons, unitTypes: data.unitTypes, scenario: cloneJ(data.scenario) };
  // Поставим rf_dsh1 и rf_dsh2 вплотную к zsu_ptrk (7 чел.) и zsu_inf
  d.scenario.units = d.scenario.units.filter((u) => ["rf_hq", "rf_dsh1", "rf_dsh2", "rf_bmd", "zsu_inf", "zsu_ptrk"].includes(u.id)).map((u) => {
    if (u.id === "rf_hq") return Object.assign({}, u, { x: 18, y: 65, facing: 90 });
    if (u.id === "rf_dsh1") return Object.assign({}, u, { x: 20, y: 65, facing: 90 });
    if (u.id === "rf_dsh2") return Object.assign({}, u, { x: 20, y: 66, facing: 90 });
    if (u.id === "rf_bmd") return Object.assign({}, u, { x: 20, y: 64, facing: 90 });
    if (u.id === "zsu_inf") return Object.assign({}, u, { x: 23, y: 65, facing: 270 });
    if (u.id === "zsu_ptrk") return Object.assign({}, u, { x: 23, y: 66, facing: 270 });
    return u;
  });
  const g3 = createGame(d, { seed: 3 });
  g3.startMatch("hotseat");
  // Залп трёх отрядов РФ по zsu_inf -> подавление >= 40
  endTurn(g3, [
    { unitId: "rf_dsh1", type: "fire", target: { unitId: "zsu_inf" } },
    { unitId: "rf_dsh2", type: "fire", target: { unitId: "zsu_inf" } },
    { unitId: "rf_bmd", type: "fire", target: { unitId: "zsu_inf" } },
  ], []);
  const z1 = g3.getState().units.find((u) => u.id === "zsu_inf");
  check("3-5: массированный огонь подавляет цель (suppression ≥ 40, состояние подавлен)",
    z1.suppression >= 40 && z1.moraleState === "suppressed", { sup: z1.suppression, mor: z1.morale, st: z1.moraleState });
  // Проверка штрафа ×0.6 для подавленного стрелка в previewFire
  const pfSup = g3.previewFire("zsu_inf", { unitId: "rf_dsh1" });
  check("3-5: подавленный стрелок получает kShooterSuppressed = 0.6", pfSup && pfSup.modifiers.kShooterSuppressed === 0.6);
  // Ход без огня: восстановление (-20 подавления, +5 морали)
  const supBefore = z1.suppression;
  endTurn(g3, [], []);
  const z2 = g3.getState().units.find((u) => u.id === "zsu_inf");
  check("3-5: ход без огня снижает подавление на 20", Math.abs((supBefore - z2.suppression) - 20) < 1e-6, { before: supBefore, after: z2.suppression });
}
{
  // 6. Состояние «отходит» (withdrawing) и «небоеспособен» (incapable)
  const d = { map: data.map, terrain: data.terrain, rules: cloneJ(data.rules), cells: data.cells, weather: cloneJ(data.weather),
    weapons: data.weapons, unitTypes: data.unitTypes, scenario: cloneJ(data.scenario) };
  d.scenario.units = d.scenario.units.filter((u) => ["rf_dsh1", "rf_dsh2", "rf_bmd", "zsu_pzrk"].includes(u.id)).map((u) => {
    if (u.id === "rf_dsh1") return Object.assign({}, u, { x: 20, y: 65, facing: 90 });
    if (u.id === "rf_dsh2") return Object.assign({}, u, { x: 20, y: 66, facing: 90 });
    if (u.id === "rf_bmd") return Object.assign({}, u, { x: 20, y: 64, facing: 90 });
    if (u.id === "zsu_pzrk") return Object.assign({}, u, { x: 22, y: 65, facing: 270 });
    return u;
  });
  const g3 = createGame(d, { seed: 5 });
  g3.startMatch("hotseat");
  let sawWithdrawing = false, sawWithdrawMove = false, sawIncapable = false;
  for (let t = 0; t < 20; t++) {
    const z = g3.getState().units.find((u) => u.id === "zsu_pzrk");
    if (!z || !z.alive) break;
    if (z.moraleState === "withdrawing") sawWithdrawing = true;
    if (z.moraleState === "incapable") { sawIncapable = true; break; }
    // Приказываем zsu_pzrk стрелять — если он withdrawing, огонь будет пропущен по morale
    const zOrd = [{ unitId: "zsu_pzrk", type: "fire", target: { unitId: "rf_dsh1" } }];
    const rfOrd = ["rf_dsh1", "rf_dsh2", "rf_bmd"].map((id) => ({ unitId: id, type: "fire", target: { unitId: "zsu_pzrk" } }));
    const evs = endTurn(g3, rfOrd, zOrd);
    if (evs.some((e) => e.type === "withdrawMove" && e.unitId === "zsu_pzrk")) sawWithdrawMove = true;
  }
  const zEnd = g3.getState().units.find((u) => u.id === "zsu_pzrk");
  check("3-6: под интенсивным огнём отряд переходит в withdrawing/incapable или выбывает",
    sawWithdrawing || sawIncapable || !zEnd.alive, { sawWithdrawing, sawWithdrawMove, sawIncapable, alive: zEnd.alive, st: zEnd.moraleState, cur: zEnd.composition.personnel.current });
  if (sawIncapable && zEnd.alive) {
    const posBefore = [zEnd.x, zEnd.y];
    const p = g3.previewPath("zsu_pzrk", zEnd.x + 1, zEnd.y, "move");
    endTurn(g3, [], p ? [{ unitId: "zsu_pzrk", type: "move", path: p.path }] : []);
    const zAfter = g3.getState().units.find((u) => u.id === "zsu_pzrk");
    check("3-6: небоеспособный отряд не двигается", zAfter.x === posBefore[0] && zAfter.y === posBefore[1]);
  }
}
{
  // 7. Событие Д-30 на 9-м ходу: подавление +40, мораль -10 на полосе, без потерь
  const g3 = createGame(data, { seed: 1 });
  g3.startMatch("rf");
  for (let t = 1; t < 9; t++) g3.resolveTurn();
  const rfOnRwBefore = g3.getState().units.filter((u) => u.side === "rf").map((u) => [u.id, u.composition?.personnel?.current, u.health]);
  const ev9 = g3.resolveTurn();
  const se = ev9.find((e) => e.type === "scenarioEvent" && e.data.eventId === "ng_d30_runway_fire");
  const rfAfter = g3.getState().units.filter((u) => u.side === "rf");
  const zsuAfter = g3.getState().units.filter((u) => u.side === "zsu");
  const noLosses = rfOnRwBefore.every(([id, cur, hp]) => {
    const u = rfAfter.find((q) => q.id === id);
    return u.alive && u.composition?.personnel?.current === cur && u.health === hp;
  });
  check("3-7: Д-30 на 9-м ходу подавляет отряды на полосе (+40, мораль -10) без потерь",
    !!se && se.data.affected.length >= 5 && noLosses &&
    se.data.affected.every((id) => { const u = rfAfter.find((q) => q.id === id); return u.suppression === 40 && u.morale === 90 && u.moraleState === "suppressed"; }) &&
    zsuAfter.every((u) => u.suppression === 0 && u.morale === 100),
    se && { affected: se.data.affected.length });
}
{
  // 8. Победа при выбывании всех отрядов РФ (landingForceDestroyed) до 33-го хода
  const d = { map: data.map, terrain: data.terrain, rules: cloneJ(data.rules), cells: data.cells, weather: cloneJ(data.weather),
    weapons: data.weapons, unitTypes: data.unitTypes, scenario: cloneJ(data.scenario) };
  // Оставим один отряд РФ с 1 человеком и сильную группу ЗСУ рядом
  d.scenario.units = d.scenario.units.filter((u) => ["rf_dsh1", "zsu_inf", "zsu_ptrk", "zsu_recon"].includes(u.id)).map((u) => {
    if (u.id === "rf_dsh1") return Object.assign({}, u, { x: 20, y: 65, facing: 90, composition: { personnel: { current: 1 }, equipment: [{ id: "bmd", present: 0 }] } });
    if (u.id === "zsu_inf") return Object.assign({}, u, { x: 22, y: 65, facing: 270 });
    if (u.id === "zsu_ptrk") return Object.assign({}, u, { x: 22, y: 66, facing: 270 });
    if (u.id === "zsu_recon") return Object.assign({}, u, { x: 22, y: 64, facing: 270 });
    return u;
  });
  const g3 = createGame(d, { seed: 2 });
  g3.startMatch("hotseat");
  let ended = false;
  for (let t = 0; t < 10 && g3.getState().phase !== "end"; t++) {
    endTurn(g3, [], [
      { unitId: "zsu_inf", type: "fire", target: { unitId: "rf_dsh1" } },
      { unitId: "zsu_ptrk", type: "fire", target: { unitId: "rf_dsh1" } },
      { unitId: "zsu_recon", type: "fire", target: { unitId: "rf_dsh1" } },
    ]);
    if (g3.getState().phase === "end") ended = true;
  }
  const stEnd = g3.getState();
  const hasDestroyedEv = g3.getEventLog().some((e) => e.type === "destroyed" && e.unitId === "rf_dsh1" && e.data.text === "Отряд выбыл из боя");
  check("3-8: при выбывании всех отрядов РФ оборона побеждает немедленно (landingForceDestroyed)",
    ended && stEnd.result && stEnd.result.winner === "zsu" && stEnd.result.code === "landingForceDestroyed" && stEnd.turn < 33 && hasDestroyedEv,
    stEnd.result);
}
{
  // 9. Реакция onContact: halt при новом обнаружении в пределах 8 клеток
  const d = { map: data.map, terrain: data.terrain, rules: cloneJ(data.rules), cells: data.cells, weather: cloneJ(data.weather),
    weapons: data.weapons, unitTypes: data.unitTypes, scenario: cloneJ(data.scenario) };
  // rf_bmd идёт на восток к zsu_recon (изначально rf_bmd отвёрнут на запад, zsu_recon в 10 клетках не обнаружен)
  d.scenario.units = d.scenario.units.filter((u) => ["rf_bmd", "zsu_recon"].includes(u.id)).map((u) => {
    if (u.id === "rf_bmd") return Object.assign({}, u, { x: 20, y: 65, facing: 270 });
    if (u.id === "zsu_recon") return Object.assign({}, u, { x: 30, y: 65, facing: 270 });
    return u;
  });
  const g3 = createGame(d, { seed: 1 });
  g3.startMatch("hotseat");
  const initSeen = g3.viewFor("rf").units.some((u) => u.id === "zsu_recon");
  const p = g3.previewPath("rf_bmd", 26, 65, "move");
  endTurn(g3, p ? [{ unitId: "rf_bmd", type: "move", path: p.path, onContact: { action: "halt" } }] : [], []);
  const cr = g3.getEventLog().find((e) => e.type === "contactReaction" && e.unitId === "rf_bmd");
  const uAfter = g3.getState().units.find((u) => u.id === "rf_bmd");
  check("3-9: onContact halt останавливает отряд при первом обнаружении противника ≤ 8 клеток",
    !initSeen && !!p && !!cr && cr.data.action === "halt" && uAfter.x < 26, JSON.stringify({ initSeen, pLen: p && p.path.length, cr: cr && cr.data, x: uAfter.x }));
}


// ================= Гексовая сетка (formats.md 11) и миграция сохранений (11.6) =================
console.log("--- Гексы: геометрия, 6 соседей, дистанция в метрах, миграция hostomel-save-v1 ---");
{
  // 1. Round-trip hexCenterM <-> metersToHex + 6 соседей ровно на 100 м
  let rtBad = 0, nbBad = 0;
  for (const [c, r] of [[0, 0], [1, 0], [73, 25], [91, 63], [184, 119]]) {
    const [mx, my] = hexCenterM(c, r);
    const [rc, rr] = metersToHex(mx, my);
    if (rc !== c || rr !== r) rtBad++;
    const nbs = hexNeighbors(c, r);
    if (nbs.length !== 6) nbBad++;
    for (const [nc, nr] of nbs) {
      if (Math.abs(hexDistM(c, r, nc, nr) - 100) > 1e-6) nbBad++;
    }
  }
  check("гексы: round-trip hexCenterM <-> metersToHex", rtBad === 0, "ошибок " + rtBad);
  check("гексы: ровно 6 соседей на расстоянии 100 м", nbBad === 0, "ошибок " + nbBad);

  // 2. Вариант А: расстояние по прямой в метрах между центрами
  // Из (10, 10) в (12, 10): 2 колонки = 3 * s = 173.205 м (а не 200 м)
  const d2col = hexDistM(10, 10, 12, 10);
  check("гексы: расстояние по прямой в метрах (вариант А)", Math.abs(d2col - 300 / Math.sqrt(3)) < 1e-4, "d=" + d2col.toFixed(3));

  // 3. Миграция старого квадратного сохранения hostomel-save-v1 (formats.md 11.6)
  const sqSave = {
    schema: "hostomel-save-v1",
    mode: "hotseat",
    seed: 7,
    turns: [{ turn: 1, orders: { rf: { rf_dsh1: { unitId: "rf_dsh1", type: "move", path: [[64, 25]] } }, zsu: {} }, events: [] }],
    pendingOrders: { rf: { rf_dsh1: { unitId: "rf_dsh1", type: "move", path: [[65, 25]] } }, zsu: {} },
    standingOrders: { rf: { rf_dsh1: { unitId: "rf_dsh1", type: "firePrep", sector: { azimuth: 90, width: 60 }, rangeTiles: 8 } }, zsu: {} },
    state: {
      turn: 4,
      phase: "plan",
      planningSide: "rf",
      handoverNext: null,
      units: [
        { id: "rf_dsh1", side: "rf", x: 63, y: 25, alive: true, morale: 72, suppression: 25, moraleState: "steady" },
        { id: "rf_dsh2", side: "rf", x: 63, y: 25, alive: true, morale: 80, suppression: 10, moraleState: "steady" }, // коллизия в одном гексе!
        { id: "zsu_recon", side: "zsu", x: 96, y: 40, alive: true, morale: 90, suppression: 0, moraleState: "steady" },
      ],
    },
  };
  const gm = createGame(data, { seed: 7 });
  const mr = gm.load(sqSave);
  const stAfter = gm.getState();
  const u1 = stAfter.units.find((u) => u.id === "rf_dsh1");
  const u2 = stAfter.units.find((u) => u.id === "rf_dsh2");
  const uz = stAfter.units.find((u) => u.id === "zsu_recon");
  const exp1 = squareToHex(63, 25);
  const expZ = squareToHex(96, 40);
  check("миграция v1->v2: успешна с флагом migrated и сообщением игроку",
    mr.ok && mr.migrated === true && typeof mr.message === "string" && mr.message.includes("квадратной сетке"), mr);
  check("миграция v1->v2: позиции перенесены по центру клетки, коллизия разведена",
    u1.x === exp1[0] && u1.y === exp1[1] && uz.x === expZ[0] && uz.y === expZ[1] && !(u2.x === u1.x && u2.y === u1.y),
    { u1: [u1.x, u1.y], u2: [u2.x, u2.y], uz: [uz.x, uz.y], exp1, expZ });
  check("миграция v1->v2: ход и мораль сохранены, приказы и firePrep сброшены",
    stAfter.turn === 4 && u1.morale === 72 && u1.suppression === 25 &&
    Object.keys(stAfter.orders.rf).length === 0 && Object.keys(stAfter.standingOrders.rf).length === 0,
    { turn: stAfter.turn, morale: u1.morale, orders: stAfter.orders.rf, standing: stAfter.standingOrders.rf });
  // Повторное сохранение и загрузка уже в формате v2
  const sv2 = gm.save();
  const gm2 = createGame(data, { seed: 7 });
  const mr2 = gm2.load(JSON.parse(JSON.stringify(sv2)));
  check("миграция v1->v2: перенесённая партия сохраняется в v2 и загружается повторно",
    sv2.schema === "hostomel-save-v2" && mr2.ok && !mr2.migrated && gm2.getState().turn === 4, mr2);
}

console.log(fails ? "Провалено проверок: " + fails : "Все проверки пройдены");
process.exit(fails ? 1 : 0);
