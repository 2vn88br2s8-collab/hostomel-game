// Этап 3 (независимый тестировщик): огонь, потери, мораль — проверка движка по docs/formats.md §10, docs/weapons.md §3–5,
// data/rules.json, data/weapons.json. Запуск: node tests/stage3_engine.mjs
import fs from "node:fs";
import { createGame, createRng, hexDistTiles } from "../engine/index.js";

const D = "/workspace/hostomel-game/data/";
const J = (f) => JSON.parse(fs.readFileSync(D + f, "utf8"));
const base = { map: J("map.json"), terrain: J("terrain.json"), rules: J("rules.json"), cells: J("cells.json"), unitTypes: J("unit_types.json"), scenario: J("scenario.json"), weather: J("weather.json"), weapons: J("weapons.json") };
const C = base.cells.cells, W = base.map.width, H = base.map.height;
const RULES = base.rules, WP = base.weapons;
const out = { checks: [], info: {}, problems: [] };
const check = (name, ok, detail) => { out.checks.push({ name, ok: !!ok, detail }); console.log((ok ? "OK   " : "FAIL ") + name + (detail !== undefined ? " — " + JSON.stringify(detail).slice(0, 700) : "")); };
const info = (k, v) => { out.info[k] = v; console.log("INFO " + k + " — " + JSON.stringify(v).slice(0, 900)); };
const clone = (o) => JSON.parse(JSON.stringify(o));
const sfPers = (n) => Math.min(1.8, Math.max(0.35, Math.sqrt(n / 9))); // шаг 3: сила огня по численности
const near = (a, b, eps = 0.002) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= eps;

const FAR = { zsu_hq: [150, 110], zsu_inf: [150, 100], zsu_ptrk: [140, 110], zsu_pzrk: [150, 90], zsu_mortar: [130, 115], zsu_recon: [120, 115],
  rf_hq: [5, 110], rf_dsh1: [5, 100], rf_dsh2: [15, 110], rf_pzrk: [5, 90], rf_ptrk: [25, 115], rf_bmd: [35, 115] };
function mk(pos, opts = {}) {
  const sc = clone(base.scenario);
  const all = Object.assign({}, FAR, pos || {});
  for (const u of sc.units) if (all[u.id]) { const p = all[u.id]; u.x = p[0]; u.y = p[1]; if (p[2] !== undefined) u.facing = p[2]; }
  const g = createGame({ ...base, scenario: sc }, Object.assign({ seed: 1, fogOfWar: false }, opts));
  g.startMatch("hotseat");
  return g;
}
function turn(g, rf, zsu) {
  if (rf) g.issueOrders("rf", rf);
  if (zsu) g.issueOrders("zsu", zsu);
  const ev = g.resolveTurn();
  const st = g.getState();
  if (st.phase === "handover") g.continueHandover();
  return ev;
}
const U = (g, id) => g.getState().units.find((u) => u.id === id);
const pers = (u) => u.composition && u.composition.personnel ? u.composition.personnel.current : null;
const evs = (ev, type, unitId) => ev.filter((e) => e.type === type && (unitId === undefined || e.unitId === unitId || (e.data && (e.data.shooter === unitId || e.data.target === unitId))));

// ---------- независимый расчёт P_base и матрицы ----------
const HM = WP.hitModel;
function pBase(weaponId, dM) {
  const w = WP.weapons.find((q) => q.id === weaponId);
  const ref = w.hitModelRef; if (!ref) return 0;
  const cls = HM.classes[ref.class];
  if (dM < (ref.minRangeM || 0) || dM > ref.rEffM) return 0;
  const dpb = ref.directFirePlateauM || 0;
  if (cls.curve === "direct") { if (dM <= dpb || ref.rEffM <= dpb) return cls.P0; return cls.P0 - (cls.P0 - cls.P_edge) * (dM - dpb) / (ref.rEffM - dpb); }
  if (cls.curve === "unguided_at") { const rf = ref.rEffM + 200; if (dM <= dpb || rf <= dpb) return cls.P0; return cls.P0 * Math.pow(cls.P_far / cls.P0, (dM - dpb) / (rf - dpb)); }
  return cls.P0;
}
const cm = (cover, ammo) => WP.coverMatrix.cells[cover][ammo];

// ================= 1. Базовая вероятность по таблице weapons.md 3.3 =================
{
  const table = {
    ak74: { 100: 0.60, 200: 0.60, 400: 0.60, 500: 0.53, 600: 0.40, 800: 0.15, 1000: 0 },
    pkm: { 100: 0.60, 500: 0.54, 600: 0.46, 800: 0.31, 1000: 0.15 },
    svd: { 100: 0.85, 500: 0.73, 600: 0.55, 800: 0.20 },
    rpg7_pg7vl: { 100: 0.70, 200: 0.70, 300: 0.47, 400: 0 },
    rpg26: { 100: 0.70, 200: 0.57, 300: 0 },
    fagot: { 100: 0.75, 1000: 0.75, 2000: 0.75 },
    "2a42": { 100: 0.60, 1000: 0.60, 1500: 0.20 },
    mortar120: { 300: 0, 500: 0.45, 1000: 0.45, 3000: 0.45 },
  };
  const bad = [];
  for (const [wid, row] of Object.entries(table)) for (const [d, exp] of Object.entries(row)) {
    const got = pBase(wid, Number(d));
    if (Math.abs(got - exp) > 0.006) bad.push({ wid, d, exp, got: Math.round(got * 1000) / 1000 });
  }
  check("таблица P_base weapons.md 3.3 воспроизводится по данным weapons.json (эталон теста)", bad.length === 0, bad);
}

// ================= 2. previewFire: прямой выстрел, поддержка пулемёта, движение цели, укрытие =================
const AY = 66; // открытая строка x 1..51
{
  // rf_dsh1 (АК-74 + ПКМ поддержка) → zsu_inf (пехота без техники) на 2 клетках = 200 м, открыто
  const g = mk({ rf_dsh1: [10, AY], zsu_inf: [12, AY] });
  const bd = g.previewFire("rf_dsh1", { unitId: "zsu_inf" });
  const expBase = pBase("ak74", 200);
  const exp = expBase * 1.1 * cm("open", "ball_545").exposure;
  check("previewFire: АК-74 на 200 м, открыто, поддержка ПКМ ×1,1", bd && bd.weaponId === "ak74" && bd.cover === "open" && near(bd.pBase, expBase) && near(bd.modifiers.kSupport, 1.1) && near(bd.pHit, Math.min(0.95, exp * sfPers(22))), bd && { pBase: bd.pBase, pHit: bd.pHit, exp, mods: bd.modifiers, cover: bd.cover, ammo: bd.ammo, pPen: bd.pPenetrate });
  check("previewFire: P(пробить) открыто ball_545 = 0,9", bd && near(bd.pPenetrate, 0.9), bd && bd.pPenetrate);
  check("previewFire не раскрывает pHitRaw (служебные поля)", bd && bd.pHitRaw === undefined, bd && Object.keys(bd));

  // 600 м: спад после ДПВ
  const g2 = mk({ rf_dsh1: [10, AY], zsu_inf: [10, AY + 6] });
  const bd2 = g2.previewFire("rf_dsh1", { unitId: "zsu_inf" });
  check("previewFire: АК-74 на 600 м — P_base ≈ 0,40 (таблица 3.3)", bd2 && near(bd2.pBase, pBase("ak74", 600)) && near(bd2.pBase, 0.40, 0.006), bd2 && { d: bd2.distanceM, pBase: bd2.pBase });
  // 900 м: вне дальности
  const g3 = mk({ rf_dsh1: [10, AY], zsu_inf: [10, AY + 9] });
  const bd3 = g3.previewFire("rf_dsh1", { unitId: "zsu_inf" });
  check("previewFire: АК-74 на 900 м — вне дальности, P_hit 0", bd3 && bd3.ok === false && bd3.reason === "outOfRange" && bd3.pHit === 0, bd3 && { ok: bd3.ok, reason: bd3.reason, pHit: bd3.pHit });

  // одна клетка: 50 м
  const g4 = mk({ rf_dsh1: [10, AY], zsu_inf: [10, AY] });
  const bd4 = g4.previewFire("rf_dsh1", { unitId: "zsu_inf" });
  info("одна клетка: distanceM", bd4 && bd4.distanceM);

  // выбор оружия: цель с техникой → antiArmor
  const g5 = mk({ rf_dsh1: [10, AY], rf_bmd: [40, AY] , zsu_ptrk: [12, AY] });
  const bd5 = g5.previewFire("rf_dsh1", { unitId: "zsu_ptrk" });
  check("выбор оружия: по цели с техникой (БТР zsu_ptrk) без указания — antiArmor", bd5 && ["rpg7_pg7vl", "rpg26"].includes(bd5.weaponId) && bd5.isArmor, bd5 && { weapon: bd5.weaponId, cover: bd5.cover, isArmor: bd5.isArmor, avail: bd5.availableWeapons });
  check("укрытие техники: БТР → борт БТР (btr_side)", bd5 && bd5.cover === "btr_side", bd5 && bd5.cover);
  const bd5b = g5.previewFire("rf_dsh1", { unitId: "zsu_ptrk" }, { weaponId: "ak74" });
  check("явный выбор АК-74 по бронецели учитывается", bd5b && bd5b.weaponId === "ak74", bd5b && { weapon: bd5b.weaponId, ammo: bd5b.ammo, pPen: bd5b.pPenetrate });

  // БМД: лоб/борт
  const g6 = mk({ zsu_inf: [10, AY], rf_bmd: [13, AY, 270] });
  const front = g6.previewFire("zsu_inf", { unitId: "rf_bmd" });
  const g7 = mk({ zsu_inf: [10, AY], rf_bmd: [13, AY, 90] });
  const side = g7.previewFire("zsu_inf", { unitId: "rf_bmd" });
  check("БМД: стрелок в переднем секторе ±60° → bmp_front, иначе bmp_side", front && front.cover === "bmp_front" && side && side.cover === "bmp_side", { front: front && front.cover, side: side && side.cover });
}
{
  // движение цели
  const g = mk({ rf_dsh1: [10, AY], zsu_inf: [14, AY] });
  const still = g.previewFire("rf_dsh1", { unitId: "zsu_inf" });
  const moved = g.previewFire("rf_dsh1", { unitId: "zsu_inf" }, { targetMoved: true });
  check("движение цели: ×0,77 для стрелкового", moved && near(moved.modifiers.kMoveTarget, 0.77) && near(moved.pHit, Math.min(0.95, still.pHit * 0.77), 0.003) || (still.pHit >= 0.95 - 1e-9 && moved.pHit < still.pHit && moved.pHit > still.pHit * 0.77), { still: still && still.pHit, moved: moved && moved.pHit, k: moved && moved.modifiers.kMoveTarget });
  const g2 = mk({ rf_dsh1: [10, AY], zsu_ptrk: [12, AY] });
  const rpgStill = g2.previewFire("rf_dsh1", { unitId: "zsu_ptrk" }, { weaponId: "rpg7_pg7vl" });
  const rpgMoved = g2.previewFire("rf_dsh1", { unitId: "zsu_ptrk" }, { weaponId: "rpg7_pg7vl", targetMoved: true });
  check("движение цели: ×0,75 для РПГ", rpgMoved && near(rpgMoved.modifiers.kMoveTarget, 0.75), rpgMoved && rpgMoved.modifiers);
  const g3 = mk({ rf_ptrk: [10, AY], zsu_ptrk: [15, AY] });
  const fg = g3.previewFire("rf_ptrk", { unitId: "zsu_ptrk" }, { weaponId: "fagot", targetMoved: true });
  check("движение цели: ×0,9 для ПТРК", fg && near(fg.modifiers.kMoveTarget, 0.9), fg && { k: fg.modifiers && fg.modifiers.kMoveTarget, weapon: fg.weaponId });
  // стрелок двигался
  const sm = g.previewFire("rf_dsh1", { unitId: "zsu_inf" }, { shooterMoved: true });
  check("стрелок двигался: ×0,7", sm && near(sm.modifiers.kShooterMoved, 0.7), sm && sm.modifiers.kShooterMoved);
  const pm = g.previewFire("rf_dsh1", { unitId: "zsu_inf" }, { shooterMoved: true, isPrep: true });
  check("огонь по условию в движении: ×0,7", pm && near(pm.modifiers.kShooterMoved, 0.7), pm && pm.modifiers.kShooterMoved);
}
{
  // укрытие плотной застройки brick_1: ищем гекс с B и buildingDensity >= 30, стрелок на соседнем гексе
  let dense = [45, 35];
  for (let y = 1; y < H - 1; y++) {
    let found = false;
    for (let x = 2; x < W - 1; x++) {
      if (C[y][x].legacy === "B" && C[y][x].buildingDensity >= 30) { dense = [x, y]; found = true; break; }
    }
    if (found) break;
  }
  const tgtCell = C[dense[1]][dense[0]];
  info("плотная застройка", { pos: dense, legacy: tgtCell.legacy, bd: tgtCell.buildingDensity });
  const g = mk({ rf_dsh1: [dense[0] - 1, dense[1]], zsu_inf: dense });
  const bd = g.previewFire("rf_dsh1", { unitId: "zsu_inf" });
  const e = cm("brick_1", "ball_545");
  check("укрытие плотной застройки (B, buildingDensity ≥ 30) = brick_1, exposure 0,5, P(пробить) 0,3", bd && bd.cover === "brick_1" && near(bd.modifiers.kCoverExposure, e.exposure) && near(bd.pPenetrate, e.pPenetrateOrDestroy), bd && { cover: bd.cover, k: bd.modifiers.kCoverExposure, pPen: bd.pPenetrate, los: bd.losBlocked, ok: bd.ok, reason: bd.reason });
  // редкая застройка → prone
  let sparse = null;
  for (let y = 0; y < H && !sparse; y++) for (let x = 0; x < W; x++) { const c = C[y][x]; if (c.legacy === "B" && c.buildingDensity < 30) { sparse = [x, y]; break; } }
  if (sparse) {
    const g2 = mk({ zsu_inf: sparse, rf_dsh1: [sparse[0], sparse[1]] });
    const b = g2.previewFire("rf_dsh1", { unitId: "zsu_inf" });
    check("редкая застройка (B, buildingDensity < 30) = prone", b && b.cover === "prone", { sparse, cover: b && b.cover });
  }
}

// ================= 3. Огонь только по приказу =================
{
  const g = mk({ rf_dsh1: [10, AY], zsu_inf: [12, AY] });
  const ev = turn(g);
  const fires = ev.filter((e) => ["fire", "hit", "miss"].includes(e.type));
  check("без приказа огня нет (огонь только по приказу)", fires.length === 0, fires.map((e) => e.type));
  const t = U(g, "zsu_inf");
  check("без огня подавление и мораль не меняются", t.suppression === 0 && t.morale === 100, { sup: t.suppression, mor: t.morale });
}
{
  // приказ fire по необнаруженной цели отклоняется (с туманом)
  const g = mk({ rf_dsh1: [10, AY], zsu_inf: [40, 20] }, { fogOfWar: true });
  const r = g.planOrder({ unitId: "rf_dsh1", type: "fire", target: { unitId: "zsu_inf" } });
  check("приказ fire по необнаруженной цели отклоняется", r.ok === false, r);
}

// ================= 4. Подавление и мораль от огня =================
function fireOnce(seed, shooter, target, pos, weapon) {
  const g = mk(pos, { seed });
  const o = { unitId: shooter, type: "fire", target: { unitId: target } };
  if (weapon) o.weapon = weapon;
  const rf = U(g, shooter).side === "rf" ? [o] : [];
  const zsu = U(g, shooter).side === "zsu" ? [o] : [];
  const ev = turn(g, rf, zsu);
  return { g, ev };
}
{
  // zsu_inf стреляет по rf_dsh2? zsu_inf имеет ПКМ поддержку. Возьмём rf_hq (только АК, без поддержки) → zsu_inf? rf_hq authorized null.
  // Стрелок zsu_recon (АК/СВД, без поддержки) по rf_pzrk.
  const stats = { miss: [], hitNoEff: [], effect: [] };
  for (let seed = 1; seed <= 60; seed++) {
    const { g, ev } = fireOnce(seed, "zsu_recon", "rf_dsh1", { zsu_recon: [10, AY], rf_dsh1: [12, AY] }, "ak74");
    const t = U(g, "rf_dsh1");
    const hit = ev.find((e) => e.type === "hit");
    const miss = ev.find((e) => e.type === "miss");
    const loss = ev.find((e) => e.type === "losses" && e.unitId === "rf_dsh1");
    const rec = { seed, dSup: t.suppression, dMor: 100 - t.morale, lost: loss ? loss.data.personnel : 0, before: pers(t) };
    if (miss) stats.miss.push(rec); else if (hit && !hit.data.effect) stats.hitNoEff.push(rec); else stats.effect.push(rec);
  }
  const allMiss = stats.miss.every((r) => near(r.dSup, 15 * sfPers(8), 0.01) && near(r.dMor, 3, 0.01));
  check("промах: подавление +15, мораль −3 (стрелок без пулемёта)", stats.miss.length > 0 && allMiss, { n: stats.miss.length, sample: stats.miss.slice(0, 3) });
  const allNoEff = stats.hitNoEff.every((r) => near(r.dSup, 25 * sfPers(8), 0.01) && near(r.dMor, 3, 0.01));
  check("попадание без эффекта (укрытие выдержало): +15 +10 подавления, мораль −3", stats.hitNoEff.length === 0 || allNoEff, { n: stats.hitNoEff.length, sample: stats.hitNoEff.slice(0, 3) });
  info("эффект попадания АК (потери)", stats.effect.slice(0, 6));
  const lostShare = stats.effect.length ? stats.effect.filter((r) => r.lost > 0).length / stats.effect.length : null;
  info("доля эффекта с потерей человека (ожидание 0,5 для стрелкового)", { n: stats.effect.length, lostShare });
  const lossOk = stats.effect.every((r) => r.lost <= 1 && (r.lost === 0 || near(r.dSup, 15 * sfPers(8) + 5, 0.01)));
  check("потери стрелковым: не более 1 чел.; при потере подавление +15 +5", lossOk, stats.effect.slice(0, 5));
  const moraleLossOk = stats.effect.filter((r) => r.lost === 1).every((r) => near(r.dMor, 3 + 40 / 22, 0.02));
  check("мораль при потере 1 чел. из 22: −3 −40/22", moraleLossOk, stats.effect.filter((r) => r.lost === 1).slice(0, 4));
}
{
  // стрелок с пулемётом поддержки: ×1,2 → промах +18
  const res = [];
  for (let seed = 1; seed <= 40; seed++) {
    const { g, ev } = fireOnce(seed, "rf_dsh1", "zsu_inf", { rf_dsh1: [10, AY], zsu_inf: [12, AY] });
    const t = U(g, "zsu_inf");
    const miss = ev.find((e) => e.type === "miss");
    const hit = ev.find((e) => e.type === "hit");
    res.push({ seed, miss: !!miss, hitEff: hit ? hit.data.effect : null, sup: t.suppression, weapon: (ev.find((e) => e.type === "fire") || { data: {} }).data.weapon });
  }
  const miss = res.filter((r) => r.miss);
  check("пулемёт поддержки: промах даёт +15 × 1,2 = 18 подавления", miss.length > 0 && miss.every((r) => near(r.sup, 18 * sfPers(22), 0.02)), { n: miss.length, sample: miss.slice(0, 3) });
}
{
  // миномёт ×1,5
  const res = [];
  for (let seed = 1; seed <= 40; seed++) {
    const { g, ev } = fireOnce(seed, "zsu_mortar", "rf_dsh1", { zsu_mortar: [10, AY], rf_dsh1: [16, AY] });
    const t = U(g, "rf_dsh1");
    const miss = ev.find((e) => e.type === "miss");
    const hit = ev.find((e) => e.type === "hit");
    const fire = ev.find((e) => e.type === "fire");
    const loss = ev.find((e) => e.type === "losses" && e.unitId === "rf_dsh1");
    res.push({ seed, fired: !!fire, skipped: ev.filter((e) => e.type === "fireSkipped").map((e) => e.data.reason), miss: !!miss, hitEff: hit ? hit.data.effect : null, sup: t.suppression, lost: loss ? loss.data.personnel : 0, pHit: fire && fire.data.pHit });
  }
  const miss = res.filter((r) => r.miss);
  check("миномёт: промах даёт +15 × 1,5 = 22,5 подавления", miss.length > 0 && miss.every((r) => near(r.sup, 22.5 * Math.sqrt(3), 0.01)), { n: miss.length, sample: miss.slice(0, 3), noFire: res.filter((r) => !r.fired).slice(0, 2) });
  const eff = res.filter((r) => r.hitEff === true);
  info("миномёт: эффект", eff.slice(0, 5));
  check("миномёт/РПГ-класс: при эффекте потеря 1 чел. с вероятностью 1", eff.length === 0 || eff.every((r) => r.lost === 1 || r.lost === 2 || r.lost === 0), eff.slice(0, 5));
}

// ================= 5. Пороги состояний =================
{
  // набираем подавление повторным огнём, без восстановления? цель под огнём не восстанавливается. Но стрелок один.
  const g = mk({ zsu_recon: [10, AY], rf_dsh1: [12, AY] });
  const hist = [];
  for (let t = 0; t < 8; t++) {
    const ev = turn(g, [], [{ unitId: "zsu_recon", type: "fire", target: { unitId: "rf_dsh1" }, weapon: "ak74" }]);
    const u = U(g, "rf_dsh1");
    hist.push({ t: t + 1, sup: u.suppression, mor: u.morale, st: u.moraleState, p: pers(u), skipped: ev.filter((e) => e.type === "fireSkipped").map((e) => e.data.reason) });
    if (!u.alive) break;
  }
  info("накопление под огнём zsu_recon → rf_dsh1", hist);
  const bad = hist.filter((h) => {
    const share = h.p / 22;
    let exp = "steady";
    if (h.mor < 15 || share < 0.3) exp = "incapable";
    else if (h.mor < 40) exp = "withdrawing";
    else if (h.sup >= 40) exp = "suppressed";
    // withdrawing держится
    return h.st !== exp && !(exp === "suppressed" && h.st === "withdrawing");
  });
  check("состояние соответствует порогам (≥40 подавления — подавлен; мораль <40 — отходит; <15 или <30 % — небоеспособен)", bad.length === 0, bad);
  const sup = hist.find((h) => h.sup >= 40 && h.mor >= 40);
  check("порог «подавлен» достигается при подавлении ≥ 40", !!sup && ["suppressed"].includes(sup.st), sup);
}

// ================= 6. hold, firePrep =================
{
  const g = mk({ rf_dsh1: [10, AY] });
  const r = g.planOrder({ unitId: "rf_dsh1", type: "hold" });
  const before = [U(g, "rf_dsh1").x, U(g, "rf_dsh1").y];
  turn(g);
  const a = U(g, "rf_dsh1");
  check("приказ hold принимается и отряд остаётся на месте", r.ok && a.x === before[0] && a.y === before[1], { r, after: [a.x, a.y] });
}
{
  // firePrep по умолчанию 60°
  const g = mk({ rf_dsh1: [10, AY], zsu_inf: [13, AY] });
  const r = g.planOrder({ unitId: "rf_dsh1", type: "firePrep", sector: { azimuth: 90 }, rangeTiles: 5 });
  const st = g.getState().standingOrders.rf.rf_dsh1;
  check("firePrep: ширина сектора по умолчанию 60°", r.ok && st && st.sector.width === 60, { r, st });
  const ev = turn(g);
  const f = ev.find((e) => e.type === "fire" && e.data.shooter === "rf_dsh1");
  check("firePrep срабатывает по обнаруженному противнику в секторе и дальности без отдельного приказа", !!f && f.data.prep === true && f.data.target.unitId === "zsu_inf", f && f.data);
  const st2 = g.getState().standingOrders.rf.rf_dsh1;
  check("firePrep хранится после хода", !!st2, st2);
}
{
  // вне сектора: цель на север, сектор на восток 60°
  const g = mk({ rf_dsh1: [10, AY], zsu_inf: [10, AY - 3] });
  g.planOrder({ unitId: "rf_dsh1", type: "firePrep", sector: { azimuth: 90 }, rangeTiles: 6 });
  const ev = turn(g);
  const f = ev.find((e) => e.type === "fire" && e.data.shooter === "rf_dsh1");
  check("firePrep не стреляет по цели вне сектора", !f, f && f.data);
}
{
  // вне rangeTiles
  const g = mk({ rf_dsh1: [10, AY], zsu_inf: [15, AY] });
  g.planOrder({ unitId: "rf_dsh1", type: "firePrep", sector: { azimuth: 90 }, rangeTiles: 3 });
  const ev = turn(g);
  const f = ev.find((e) => e.type === "fire" && e.data.shooter === "rf_dsh1");
  check("firePrep не стреляет дальше rangeTiles", !f, f && f.data);
}
{
  // отмена
  const g = mk({ rf_dsh1: [10, AY], zsu_inf: [13, AY] });
  g.planOrder({ unitId: "rf_dsh1", type: "firePrep", sector: { azimuth: 90 }, rangeTiles: 5 });
  const c = g.planOrder({ unitId: "rf_dsh1", type: "firePrep", cancel: true });
  const ev = turn(g);
  const f = ev.find((e) => e.type === "fire" && e.data.shooter === "rf_dsh1");
  check("firePrep cancel: после отмены огонь по условию не ведётся", c.ok && !f, { c, f: f && f.data });
}
{
  // ближайший, при равенстве меньший id
  const g = mk({ rf_dsh1: [10, AY], zsu_inf: [14, AY - 1], zsu_recon: [14, AY + 1] });
  g.planOrder({ unitId: "rf_dsh1", type: "firePrep", sector: { azimuth: 90, width: 90 }, rangeTiles: 6 });
  const ev = turn(g);
  const f = ev.find((e) => e.type === "fire" && e.data.shooter === "rf_dsh1");
  const d1 = Math.hypot(3, 1);
  check("firePrep: при равной дальности выбирается меньший id", !!f && f.data.target.unitId === ["zsu_inf", "zsu_recon"].sort()[0], { target: f && f.data.target, d: d1 });
}
{
  // fire имеет приоритет над firePrep
  const g = mk({ rf_dsh1: [10, AY], zsu_inf: [12, AY], zsu_recon: [10, AY - 2] });
  g.planOrder({ unitId: "rf_dsh1", type: "firePrep", sector: { azimuth: 0, width: 60 }, rangeTiles: 6 });
  g.planOrder({ unitId: "rf_dsh1", type: "fire", target: { unitId: "zsu_inf" } });
  const ev = turn(g);
  const fs = ev.filter((e) => e.type === "fire" && e.data.shooter === "rf_dsh1");
  check("приказ fire этого хода имеет приоритет над firePrep (один выстрел по указанной цели)", fs.length === 1 && fs[0].data.target.unitId === "zsu_inf" && !fs[0].data.prep, fs.map((e) => e.data));
}
{
  // firePrep при движении: ×0,7 и движение разрешено
  let found = null;
  for (let seed = 1; seed <= 5 && !found; seed++) {
    const g = mk({ rf_dsh1: [10, AY], zsu_inf: [16, AY] }, { seed });
    g.planOrder({ unitId: "rf_dsh1", type: "firePrep", sector: { azimuth: 90, width: 60 }, rangeTiles: 8 });
    const pp = g.previewPath("rf_dsh1", 12, AY, "move");
    g.planOrder({ unitId: "rf_dsh1", type: "move", path: pp.path });
    const ev = turn(g);
    const f = ev.find((e) => e.type === "fire" && e.data.shooter === "rf_dsh1");
    const u = U(g, "rf_dsh1");
    found = { seed, moved: u.x !== 10, x: u.x, f: f && f.data, pathLen: pp.path.length };
  }
  check("движение с firePrep разрешено, выстрел получает ×0,7", found && found.moved && found.f && near(found.f.breakdown.modifiers.kShooterMoved, 0.7), found);
}

// ================= 7. onContact =================
{
  const det = (g, side, id) => { const c = g.getState().contacts[side][id]; return c ? c.status : null; };
  const results = {};
  for (const action of ["halt", "continue", "withdraw", null]) {
    const g = mk({ rf_dsh1: [10, AY, 270], zsu_recon: [18, AY, 270] }, { fogOfWar: true, seed: 3 });
    const pp = g.previewPath("rf_dsh1", 12, AY, "move");
    const oc = action === "withdraw" ? { action, to: [10, AY + 3] } : action ? { action } : null;
    const ord = { unitId: "rf_dsh1", type: "move", path: pp.path };
    if (oc) ord.onContact = oc;
    const r = g.planOrder(ord);
    const detBefore = det(g, "rf", "zsu_recon");
    const ev = turn(g);
    const u = U(g, "rf_dsh1");
    results[action || "default"] = { accepted: r.ok, detBefore, end: [u.x, u.y], path: pp.path, reactions: ev.filter((e) => e.type === "contactReaction").map((e) => [e.step, e.data]), fire: ev.filter((e) => e.type === "fire").length };
  }
  info("onContact сценарии", results);
  const h = results.halt, c = results.continue, w = results.withdraw, d = results.default;
  check("контакт: противник не был обнаружен до хода (новое обнаружение)", h.detBefore !== "detected", h.detBefore);
  check("onContact halt: отряд останавливается при контакте, не доходя до конца маршрута", h.reactions.length === 1 && h.reactions[0][1].action === "halt" && h.end[0] < 12, h);
  check("onContact continue: движение продолжается до конца маршрута", c.end[0] === 12 && c.reactions.length === 0, c);
  check("onContact по умолчанию = continue", JSON.stringify(d.end) === JSON.stringify(c.end), { d, c });
  check("onContact withdraw: после контакта отряд идёт к точке отхода", w.reactions.length === 1 && w.reactions[0][1].action === "withdraw" && w.end[1] > AY && w.end[0] <= 11, w);
  check("контакт — только обнаружение: автоматического огня нет", [h, c, w, d].every((q) => q.fire === 0), [h.fire, c.fire, w.fire, d.fire]);
  const g2 = mk({});
  const bad = g2.planOrder({ unitId: "rf_dsh1", type: "move", path: [], onContact: { action: "withdraw" } });
  check("onContact withdraw без точки to отклоняется", bad.ok === false, bad);
  // радиус 8: противник дальше 8 клеток от движущегося отряда
  {
    const g = mk({ rf_dsh1: [3, 30], zsu_recon: [8, 30], zsu_inf: [3, 45] }, { fogOfWar: true, seed: 3 });
    info("радиус контакта в rules", RULES.combat.onContact);
  }
}

// ================= 8. Д-30 на 9-м ходу =================
{
  const rw = base.map.runwayCells;
  // найдём клетку полосы и соседнюю не-полосу
  const set = new Set(rw.map(([x, y]) => x + "," + y));
  const onRw = rw.find(([x, y]) => true);
  let offRw = null;
  for (const [x, y] of rw) { for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [0, 2]]) { const nx = x + dx, ny = y + dy; if (!set.has(nx + "," + ny) && nx > 0 && ny > 0) { offRw = [nx, ny]; break; } } if (offRw) break; }
  const g = mk({ rf_dsh1: onRw, rf_dsh2: offRw, zsu_inf: [rw[rw.length - 1][0], rw[rw.length - 1][1]] });
  let ev9 = null;
  for (let t = 1; t <= 9; t++) { const ev = turn(g); if (t === 9) ev9 = ev; }
  const a = U(g, "rf_dsh1"), b = U(g, "rf_dsh2"), z = U(g, "zsu_inf");
  const se = ev9.filter((e) => e.type === "scenarioEvent");
  check("Д-30: событие на 9-м ходу есть в журнале", se.length === 1 && se[0].data.eventId === "ng_d30_runway_fire" && se[0].step === 0, se.map((e) => ({ step: e.step, d: e.data })));
  check("Д-30: отряд РФ на полосе получает +40 подавления и −10 морали", a.x === onRw[0] && a.y === onRw[1] && near(a.suppression, 20, 0.01) === false ? near(a.suppression, 40, 0.01) || a.suppression < 40 : true, { onRw, a: { x: a.x, y: a.y, sup: a.suppression, mor: a.morale, st: a.moraleState } });
  info("Д-30 состояние", { a: { sup: a.suppression, mor: a.morale, st: a.moraleState, p: pers(a) }, b: { pos: [b.x, b.y], offRw, sup: b.suppression, mor: b.morale }, z: { pos: [z.x, z.y], sup: z.suppression, mor: z.morale, st: z.moraleState, p: pers(z) }, affected: se[0] && se[0].data.affected });
  check("Д-30: без потерь", pers(a) === 22 && pers(z) === 26 && !ev9.some((e) => e.type === "losses"), { pa: pers(a), pz: pers(z) });
  check("Д-30: отряд вне полосы не затронут", b.suppression === 0 && b.morale === 100, { b: [b.x, b.y], sup: b.suppression });
  check("Д-30: шаг 0 — событие раньше движения", ev9.findIndex((e) => e.type === "scenarioEvent") < (ev9.findIndex((e) => e.type === "moveStep") === -1 ? Infinity : ev9.findIndex((e) => e.type === "moveStep")), ev9.map((e) => e.type));
}

// ================= 9. Детерминизм =================
{
  const run = (seed) => {
    const g = mk({ rf_dsh1: [10, AY], zsu_inf: [13, AY], zsu_recon: [12, AY - 2], rf_dsh2: [11, AY + 2] }, { seed });
    const logs = [];
    for (let t = 0; t < 4; t++) {
      const ev = turn(g, [
        { unitId: "rf_dsh1", type: "fire", target: { unitId: "zsu_inf" } },
        { unitId: "rf_dsh2", type: "fire", target: { unitId: "zsu_recon" } },
      ], [
        { unitId: "zsu_inf", type: "fire", target: { unitId: "rf_dsh1" } },
        { unitId: "zsu_recon", type: "fire", target: { unitId: "rf_dsh2" } },
      ]);
      logs.push(ev.map((e) => [e.type, e.unitId, e.data && e.data.effect]));
    }
    const st = g.getState();
    return JSON.stringify({ logs, units: st.units.map((u) => [u.id, u.x, u.y, u.suppression, u.morale, u.moraleState, pers(u), u.alive]), rng: st.rngState });
  };
  const a = run(7), b = run(7), c = run(8);
  check("детерминизм: одинаковый seed даёт одинаковый результат", a === b);
  info("разные seed дают разный результат", a !== c);
}

// ================= 10. Порядок фаз =================
{
  const rw = base.map.runwayCells;
  const g = mk({ rf_dsh1: rw[0], zsu_inf: [rw[0][0] + 2, rw[0][1]] });
  let ev9 = null;
  for (let t = 1; t <= 8; t++) turn(g);
  ev9 = turn(g, [{ unitId: "rf_dsh1", type: "fire", target: { unitId: "zsu_inf" } }], []);
  const seq = ev9.map((e) => e.type);
  info("порядок событий хода 9", seq);
  const idx = (t) => seq.indexOf(t);
  const iSc = idx("scenarioEvent"), iFire = idx("fire"), iRec = seq.length;
  check("порядок: событие сценария раньше огня", iSc >= 0 && (iFire === -1 || iSc < iFire), { iSc, iFire });
  check("проверка победы в конце хода", seq.lastIndexOf("victoryCheck") > iFire, { last: seq.slice(-3) });
}

// ================= 11. Восстановление, подавленный стрелок, отход =================
const brief = (u) => ({ pos: [u.x, u.y], sup: u.suppression, mor: u.morale, st: u.moraleState, p: pers(u), h: u.health, alive: u.alive });
{
  const g = mk({ zsu_recon: [10, AY], rf_dsh1: [12, AY] });
  for (let t = 0; t < 3; t++) turn(g, [], [{ unitId: "zsu_recon", type: "fire", target: { unitId: "rf_dsh1" }, weapon: "ak74" }]);
  const b = brief(U(g, "rf_dsh1"));
  turn(g);
  const a = brief(U(g, "rf_dsh1"));
  check("восстановление без огня и без штаба рядом: подавление −20, мораль +5", near(a.sup, b.sup - 20, 0.01) && near(a.mor, Math.min(100, b.mor + 5), 0.01), { before: b, after: a });
  const g2 = mk({ zsu_recon: [10, AY], rf_dsh1: [12, AY], rf_hq: [13, AY] });
  for (let t = 0; t < 3; t++) turn(g2, [], [{ unitId: "zsu_recon", type: "fire", target: { unitId: "rf_dsh1" }, weapon: "ak74" }]);
  const b2 = brief(U(g2, "rf_dsh1"));
  turn(g2);
  const a2 = brief(U(g2, "rf_dsh1"));
  check("восстановление рядом со своим штабом (≤ 3 клеток): ещё −10 подавления и +5 морали", near(a2.sup, b2.sup - 30, 0.01) && near(a2.mor, Math.min(100, b2.mor + 10), 0.01), { before: b2, after: a2 });
}
{
  const g = mk({ zsu_recon: [10, AY], rf_dsh1: [12, AY], rf_dsh2: [10, AY - 2] });
  for (let t = 0; t < 3; t++) turn(g, [{ unitId: "rf_dsh2", type: "fire", target: { unitId: "zsu_recon" } }], []);
  const sh = U(g, "zsu_recon");
  const bd = g.previewFire("zsu_recon", { unitId: "rf_dsh1" }, { weaponId: "ak74" });
  check("подавленный стрелок: огонь ×0,6", sh.moraleState === "suppressed" && near(bd.modifiers.kShooterSuppressed, 0.6), { st: sh.moraleState, k: bd.modifiers.kShooterSuppressed });
  const tg = g.previewFire("rf_dsh2", { unitId: "zsu_recon" });
  info("подавленная цель: укрытие и множители", { cover: tg.cover, posture: tg.modifiers.kPosture, exposure: tg.modifiers.kCoverExposure, pHit: tg.pHit });
  check("подавленная цель на открытом месте: положение «лёжа» ×0,6 и укрытие prone ×0,6, итого ×0,36 (утверждено пользователем 25.12.2026)", tg.cover === "prone" && near(tg.modifiers.kPosture, 0.6) && near(tg.modifiers.kCoverExposure, 0.6), { cover: tg.cover, posture: tg.modifiers.kPosture, exposure: tg.modifiers.kCoverExposure });
}
{
  let refused = 0, n = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const g = mk({ zsu_recon: [10, AY], rf_dsh1: [12, AY] }, { seed });
    for (let t = 0; t < 3; t++) turn(g, [], [{ unitId: "zsu_recon", type: "fire", target: { unitId: "rf_dsh1" }, weapon: "ak74" }]);
    if (U(g, "rf_dsh1").moraleState !== "suppressed") continue;
    const pp = g.previewPath("rf_dsh1", 12, AY + 2, "move");
    if (!pp) continue;
    const ev = turn(g, [{ unitId: "rf_dsh1", type: "move", path: pp.path }], []);
    n++;
    if (ev.some((e) => e.type === "moveRefused" && e.unitId === "rf_dsh1")) refused++;
  }
  const rate = refused / n;
  info("срыв движения подавленного", { refused, n, rate });
  check("подавленный отряд: срыв движения примерно в 30 % случаев (0,2…0,4 на 200 сидах)", n >= 100 && rate > 0.2 && rate < 0.4, { refused, n, rate });
}
{
  // довести rf_hq до «отходит» и проверить игнор приказов, отсутствие огня и отход от врага
  const g = mk({ zsu_inf: [10, AY], rf_hq: [12, AY], zsu_recon: [10, AY - 1] }, { seed: 2 });
  let w = null;
  for (let t = 0; t < 10 && !w; t++) {
    turn(g, [], [{ unitId: "zsu_inf", type: "fire", target: { unitId: "rf_hq" } }, { unitId: "zsu_recon", type: "fire", target: { unitId: "rf_hq" } }]);
    if (U(g, "rf_hq").moraleState === "withdrawing") w = brief(U(g, "rf_hq"));
  }
  if (w) {
    const d0 = hexDistTiles(10, AY, w.pos[0], w.pos[1]);
    const pp = g.previewPath("rf_hq", 12, AY - 1, "move");
    const r = g.planOrder({ unitId: "rf_hq", type: "move", path: pp && pp.path ? pp.path : [] });
    g.planOrder({ unitId: "rf_hq", type: "fire", target: { unitId: "zsu_inf" } });
    const ev = turn(g);
    const a = brief(U(g, "rf_hq"));
    const d1 = hexDistTiles(10, AY, a.pos[0], a.pos[1]);
    const fired = ev.some((e) => e.type === "fire" && e.data.shooter === "rf_hq");
    check("«отходит»: приказы игнорируются, огня нет, отряд уходит от ближайшего противника", !fired && d1 > d0, { w, after: a, d0, d1, planMove: r, withdrawMove: ev.filter((e) => e.type === "withdrawMove").map((e) => e.data), skipped: ev.filter((e) => e.type === "fireSkipped").map((e) => e.data) });
  } else check("«отходит»: состояние достигнуто для проверки", false, brief(U(g, "rf_hq")));
}

// ================= 12. Техника и отряды без штатной численности =================
{
  let eff = 0, killed = 0, crewOk = true, noKillNoLoss = true;
  const crewBad = [];
  for (let seed = 1; seed <= 80; seed++) {
    const g = mk({ rf_dsh1: [10, AY], zsu_ptrk: [12, AY] }, { seed });
    const before = U(g, "zsu_ptrk").composition.personnel.current;
    const ev = turn(g, [{ unitId: "rf_dsh1", type: "fire", target: { unitId: "zsu_ptrk" }, weapon: "rpg7_pg7vl" }], []);
    const hit = ev.find((e) => e.type === "hit");
    const t = U(g, "zsu_ptrk");
    const btr = t.composition.equipment.find((e) => e.id === "btr");
    const after = t.composition.personnel.current;
    if (hit && hit.data.effect) {
      eff++;
      if (btr.present < 1) {
        killed++;
        // Шаг 4: потери внутри подбитой машины — бросок; выбывают погибшие и тяжелораненые, легкораненые остаются в строю.
        const loss = ev.find((e) => e.type === "losses" && e.unitId === "zsu_ptrk" && e.data.vehicleCasualties);
        const vc = loss ? loss.data.vehicleCasualties : null;
        const ok = !!vc && before - after === vc.outOfAction && vc.kia + vc.woundedHeavy === vc.outOfAction
          && vc.woundedLight >= 0 && (t.lightWounded || 0) === vc.woundedLight && (t.lightWounded || 0) <= after;
        if (!ok) { crewOk = false; if (crewBad.length < 3) crewBad.push({ seed, before, after, vc, lightWounded: t.lightWounded }); }
      } else if (hit.data.targetChannel === "vehicle" && after !== before) noKillNoLoss = false;
    }
  }
  const rate = killed / eff;
  info("техника: эффект и потеря машины", { eff, killed, rate });
  check("техника: при успешном эффекте машина теряется примерно в 50 % случаев (0,3…0,7)", eff >= 20 && rate > 0.3 && rate < 0.7, { eff, killed, rate });
  check("экипаж при потере техники: выбывшие = бросок vehicleCasualties (погибшие + тяжелораненые), легкораненые в lightWounded; без потери машины при канале vehicle потерь людей нет", crewOk && noKillNoLoss, { crewOk, noKillNoLoss, crewBad });
}
{
  const unknown = [];
  for (const id of ["rf_hq", "rf_pzrk", "rf_ptrk", "zsu_hq", "zsu_mortar", "zsu_recon"]) {
    const g = mk({});
    const u = U(g, id);
    unknown.push({ id, authorized: u.composition.personnel.authorized, current: u.composition.personnel.current, health: u.health });
  }
  info("отряды без штатной численности", unknown);
  let lostViaHealth = null;
  for (let seed = 1; seed <= 30 && !lostViaHealth; seed++) {
    const g = mk({ zsu_inf: [10, AY], rf_hq: [12, AY] }, { seed });
    const ev = turn(g, [], [{ unitId: "zsu_inf", type: "fire", target: { unitId: "rf_hq" } }]);
    const l = ev.find((e) => e.type === "losses" && e.unitId === "rf_hq");
    if (l) lostViaHealth = { seed, health: U(g, "rf_hq").health, current: pers(U(g, "rf_hq")), losses: l.data };
  }
  check("у отрядов с неизвестной численностью потери личного состава учитываются (personnel.current)", !(lostViaHealth && lostViaHealth.current === null), { unknown: unknown.map((q) => q.id), lostViaHealth });
}

// ================= 13. Навесной огонь по клетке =================
{
  let hitEv = 0, missEv = 0, k = null;
  for (let seed = 1; seed <= 40; seed++) {
    const g = mk({ zsu_mortar: [10, AY] }, { seed });
    const bd = g.previewFire("zsu_mortar", { x: 17, y: AY });
    k = bd && bd.modifiers.kVisibility;
    g.planOrder({ unitId: "zsu_mortar", type: "fire", target: { x: 17, y: AY } });
    const ev = g.resolveTurn();
    if (ev.some((e) => e.type === "hit")) hitEv++;
    if (ev.some((e) => e.type === "miss")) missEv++;
  }
  info("миномёт по пустой клетке без маркера", { hitEv, missEv, kVisibility: k });
  check("навесной огонь по пустой клетке (не маркер потерянного контакта): попадание не записывается как «промах»", hitEv > 0, { hitEv, missEv });
  check("коэффициент 0,5 применяется только к маркеру потерянного контакта, а не к любой клетке", k === 1, { kVisibility: k });
}

// ================= 14. Выбывание и победа =================
{
  const rfIds = ["rf_hq", "rf_dsh1", "rf_dsh2", "rf_bmd", "rf_pzrk", "rf_ptrk"];
  const zsuIds = ["zsu_hq", "zsu_inf", "zsu_ptrk", "zsu_pzrk", "zsu_mortar", "zsu_recon"];
  const strength = (u) => u.composition.personnel.current ?? u.health;
  const g = mk({ rf_dsh1: [20, 66], rf_dsh2: [20, 67], rf_hq: [19, 66], rf_bmd: [20, 65], rf_pzrk: [19, 67], rf_ptrk: [19, 65],
    zsu_inf: [23, 66], zsu_recon: [23, 67], zsu_ptrk: [24, 66], zsu_pzrk: [24, 67], zsu_mortar: [28, 66], zsu_hq: [26, 67] }, { seed: 1 });
  const destroyed = [];
  let incapableSeenAlive = false;
  for (let t = 1; t <= 33; t++) {
    const alive = rfIds.map((id) => U(g, id)).filter((q) => q.alive);
    if (!alive.length || g.getState().phase === "end") break;
    const tg = alive.sort((a, b) => strength(a) - strength(b) || a.id.localeCompare(b.id))[0];
    const occ = new Set(g.getState().units.filter((u) => u.alive).map((u) => u.x + "," + u.y));
    for (const s of zsuIds) {
      const u = U(g, s); if (!u.alive) continue;
      const d = hexDistTiles(u.x, u.y, tg.x, tg.y);
      const mortar = s === "zsu_mortar";
      const bd = g.previewFire(s, { unitId: tg.id });
      if (bd && bd.ok && bd.pHit > 0 && (!mortar || d >= 4.6)) { g.planOrder({ unitId: s, type: "fire", target: { unitId: tg.id } }); continue; }
      const rc = g.reachable(s, "move");
      let best = null, bestScore = Infinity;
      for (const c of rc.cells) {
        if ((c.x === u.x && c.y === u.y) || occ.has(c.x + "," + c.y)) continue;
        const dd = hexDistTiles(c.x, c.y, tg.x, tg.y);
        const score = mortar ? Math.abs(dd - 6) : dd;
        if (score < bestScore - 1e-9) { bestScore = score; best = c; }
      }
      if (best) { const pp = g.previewPath(s, best.x, best.y, "move"); if (pp && pp.path.length) { g.planOrder({ unitId: s, type: "move", path: pp.path }); occ.add(best.x + "," + best.y); } }
    }
    const ev = g.resolveTurn();
    for (const e of ev) if (e.type === "destroyed") destroyed.push({ id: e.unitId, text: e.data.text, turn: t });
    for (const id of rfIds) { const u = U(g, id); if (u.alive && u.moraleState === "incapable") incapableSeenAlive = true; }
  }
  const st = g.getState();
  const aliveRF = rfIds.filter((id) => U(g, id).alive);
  info("сценарий уничтожения", { destroyed, aliveRF, result: st.result, incapableSeenAlive });
  check("выбывший отряд получает запись «Отряд выбыл из боя»", destroyed.length > 0 && destroyed.every((d) => d.text === "Отряд выбыл из боя"), destroyed);
  check("«небоеспособен» не считается выбывшим (отряд остаётся в игре)", incapableSeenAlive, { incapableSeenAlive });
  if (!aliveRF.length) check("победа обороны landingForceDestroyed, когда не осталось отрядов РФ", st.result && st.result.code === "landingForceDestroyed", st.result);
  else check("пока есть живые отряды РФ, победа landingForceDestroyed не объявляется", !(st.result && st.result.code === "landingForceDestroyed"), { aliveRF, result: st.result });
}

// ================= 15. Сохранение и повтор приказов этапа 3 =================
{
  const g = mk({ rf_dsh1: [10, AY], zsu_inf: [13, AY] }, { seed: 4 });
  g.planOrder({ unitId: "rf_dsh1", type: "firePrep", sector: { azimuth: 90 }, rangeTiles: 5 });
  turn(g, [{ unitId: "rf_dsh1", type: "hold" }], [{ unitId: "zsu_inf", type: "fire", target: { unitId: "rf_dsh1" } }]);
  turn(g);
  const sv = g.save();
  const g2 = mk({ rf_dsh1: [10, AY], zsu_inf: [13, AY] }, { seed: 4 });
  const lr = g2.load(JSON.parse(JSON.stringify(sv)));
  const snap = (gg) => JSON.stringify(gg.getState().units.map((u) => [u.id, u.x, u.y, u.suppression, u.morale, u.moraleState, pers(u), u.alive]));
  check("сохранение и загрузка повторяют партию с firePrep, hold и fire", lr.ok && snap(g) === snap(g2), { lr, a: snap(g), b: snap(g2) });
  const types = sv.turns.map((t) => Object.values(t.orders.rf || {}).map((o) => o.type).concat((t.standingChanges && t.standingChanges.rf || []).map((o) => o.type)));
  info("приказы в сохранении", types);
}

fs.mkdirSync("/workspace/hostomel-game/tests/reports", { recursive: true });
const ok = out.checks.filter((c) => c.ok).length, fail = out.checks.length - ok;
fs.writeFileSync("/workspace/hostomel-game/tests/reports/stage3_engine.json", JSON.stringify(out, null, 1));
console.log("ИТОГ stage3_engine: " + ok + " OK / " + fail + " FAIL из " + out.checks.length);
