// tools/aar/aar_stats.js — статистика после боя (AAR) для FragO.
// Чистый ES-модуль без DOM: работает в браузере и в Node.

import { buildCausalTimeline, buildUnitIndex, unitName, SIDE_RU } from "./causal_log.js";

export const CONDITION_SCALES = ["fatigue", "sleepDeprivation", "cold", "dehydration", "hunger"];
const SIDES = ["rf", "zsu"];

function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
function num(v) { return typeof v === "number" && isFinite(v); }
function r1(v) { return Math.round(v * 10) / 10; }
function r2(v) { return Math.round(v * 100) / 100; }
function r3(v) { return Math.round(v * 1000) / 1000; }
function other(s) { return s === "rf" ? "zsu" : "rf"; }

function unitsOf(state) {
  if (Array.isArray(state)) return state;
  if (isObj(state) && Array.isArray(state.units)) return state.units;
  return [];
}
function logOf(state) {
  if (isObj(state) && Array.isArray(state.log)) return state.log;
  return [];
}

function personnelOf(u) {
  if (!u) return 0;
  if (u.alive === false) return 0;
  const p = u.composition && u.composition.personnel;
  if (p && typeof p.current === "number") return Math.max(0, p.current);
  if (p && typeof p.authorized === "number") return Math.max(0, p.authorized);
  if (typeof u.health === "number") return Math.max(0, u.health);
  return 0;
}
function authorizedOf(u) {
  const p = u && u.composition && u.composition.personnel;
  if (p && typeof p.authorized === "number") return p.authorized;
  if (p && typeof p.current === "number") return p.current;
  if (u && typeof u.maxHealth === "number") return u.maxHealth;
  if (u && typeof u.health === "number") return u.health;
  return 0;
}
function vehiclesOf(u) {
  const out = {};
  if (!u || u.alive === false) return out;
  const eq = u.composition && Array.isArray(u.composition.equipment) ? u.composition.equipment : [];
  for (const e of eq) {
    const n = typeof e.present === "number" ? e.present : (typeof e.count === "number" ? e.count : 0);
    if (n > 0) out[e.id] = (out[e.id] || 0) + n;
  }
  return out;
}
function sumVals(o) { return Object.values(o || {}).reduce((s, v) => s + (num(v) ? v : 0), 0); }
function rootOf(u) { return (u && (u.rootUnitId || u.parentUnitId)) || (u && u.id); }

function addMap(dst, src, sign = 1) {
  for (const [k, v] of Object.entries(src || {})) if (num(v)) dst[k] = r2((dst[k] || 0) + sign * v);
  return dst;
}

function supplyOf(u) {
  const s = (u && u.supply) || {};
  return {
    ammo: Object.assign({}, s.ammo || {}),
    fuelL: Object.assign({}, s.fuelL || {}),
    waterL: num(s.waterL) ? s.waterL : 0,
    foodKg: num(s.foodKg) ? s.foodKg : 0,
  };
}

function emptySide() {
  return {
    personnelInitial: 0,
    personnelCurrent: 0,
    personnelLost: 0,
    casualtiesPct: 0,
    vehiclesInitial: 0,
    vehiclesCurrent: 0,
    vehiclesLost: 0,
    vehiclesLostById: {},
    unitsDestroyed: [],
    unitsWithdrawing: [],
    unitsIncapable: [],
  };
}

/**
 * Статистика после боя.
 * @param {object} state итоговое состояние getState() (или вид стороны)
 * @param {object} [initialState] состояние на начало боя (startMatch) — для дельт
 * @param {object} [mdmpContext] контекст MDMP (sectorId, missionType, carryOver, playerSide)
 */
export function computeAarStats(state, initialState, mdmpContext) {
  const S = isObj(state) ? state : {};
  const I = isObj(initialState) ? initialState : null;
  const mdmp = isObj(mdmpContext) ? mdmpContext : {};
  const finalUnits = unitsOf(S);
  const initUnits = I ? unitsOf(I) : [];
  const log = Array.isArray(mdmp.log) ? mdmp.log : logOf(S);
  const playerSide = mdmp.playerSide || (S.mode === "rf" || S.mode === "zsu" ? S.mode : "zsu");

  const nameIdx = buildUnitIndex(finalUnits);
  for (const [id, u] of buildUnitIndex(initUnits)) if (!nameIdx.has(id)) nameIdx.set(id, u);
  const ctx = { unitIndex: nameIdx };

  // ---------- корни отрядов (подгруппы объединяются с исходным отрядом) ----------
  const roots = new Map(); // rootId -> { id, side, name, ... }
  const ensureRoot = (id, side) => {
    if (!roots.has(id)) {
      roots.set(id, {
        unitId: id, side, name: unitName(ctx, id),
        personnelInitial: 0, personnelCurrent: 0, personnelLost: 0,
        vehiclesInitial: {}, vehiclesCurrent: {}, vehiclesLost: {},
        parts: [], alive: false,
        condWeight: 0, cond: { fatigue: 0, sleepDeprivation: 0, cold: 0, dehydration: 0, hunger: 0 },
        initCond: null,
        moraleWeighted: 0, moraleWeight: 0,
        supplyFinal: { ammo: {}, fuelL: {}, waterL: 0, foodKg: 0 },
        supplyInitial: { ammo: {}, fuelL: {}, waterL: 0, foodKg: 0 },
        xp: 0,
      });
    }
    return roots.get(id);
  };

  for (const u of initUnits) {
    const r = ensureRoot(u.id, u.side);
    r.side = u.side;
    r.name = u.name || r.name;
    r.personnelInitial += authorizedOf(u);
    addMap(r.vehiclesInitial, vehiclesOf(Object.assign({}, u, { alive: true })));
    const s = supplyOf(u);
    addMap(r.supplyInitial.ammo, s.ammo);
    addMap(r.supplyInitial.fuelL, s.fuelL);
    r.supplyInitial.waterL += s.waterL;
    r.supplyInitial.foodKg += s.foodKg;
    r.initCond = Object.assign({ fatigue: 0, sleepDeprivation: 0, cold: 0, dehydration: 0, hunger: 0 }, u.condition || {});
    r.initMorale = num(u.morale) ? u.morale : 100;
  }

  for (const u of finalUnits) {
    const rid = rootOf(u);
    const r = ensureRoot(rid, u.side);
    if (!r.side) r.side = u.side;
    if (u.id === rid && u.name) r.name = u.name;
    const n = personnelOf(u);
    r.personnelCurrent += n;
    addMap(r.vehiclesCurrent, vehiclesOf(u));
    if (u.alive !== false) r.alive = true;
    if (u.id !== rid) r.parts.push(u.id);
    const w = Math.max(1, n);
    r.condWeight += w;
    const c = u.condition || {};
    for (const k of CONDITION_SCALES) r.cond[k] += (num(c[k]) ? c[k] : 0) * w;
    if (num(u.morale)) { r.moraleWeighted += u.morale * w; r.moraleWeight += w; }
    const s = supplyOf(u);
    addMap(r.supplyFinal.ammo, s.ammo);
    addMap(r.supplyFinal.fuelL, s.fuelL);
    r.supplyFinal.waterL += s.waterL;
    r.supplyFinal.foodKg += s.foodKg;
    r.xp = Math.max(r.xp, (u.carryOver && num(u.carryOver.xp)) ? u.carryOver.xp : (num(u.xp) ? u.xp : 0));
    if (u.moraleState === "withdrawing" && u.alive !== false) r.withdrawing = true;
    if (u.moraleState === "incapable" && u.alive !== false) r.incapable = true;
  }

  // Если начального состояния нет — берём потери из carryOver итога боя.
  const resultCarry = (S.result && isObj(S.result.carryOver)) ? S.result.carryOver : null;

  const bySide = { rf: emptySide(), zsu: emptySide() };
  const byUnit = [];
  const unitCarryOver = {};

  for (const r of roots.values()) {
    if (!I) {
      const co = resultCarry && resultCarry[r.unitId];
      if (co && num(co.personnelLosses)) r.personnelInitial = r.personnelCurrent + co.personnelLosses;
      else r.personnelInitial = Math.max(r.personnelInitial, r.personnelCurrent);
    }
    r.personnelLost = Math.max(0, r.personnelInitial - r.personnelCurrent);
    for (const [eid, n0] of Object.entries(r.vehiclesInitial)) {
      const lost = Math.max(0, n0 - (r.vehiclesCurrent[eid] || 0));
      if (lost > 0) r.vehiclesLost[eid] = lost;
    }
    if (!I && resultCarry && resultCarry[r.unitId] && isObj(resultCarry[r.unitId].equipmentLost)) {
      r.vehiclesLost = Object.assign({}, resultCarry[r.unitId].equipmentLost);
    }
    const condFinal = {};
    for (const k of CONDITION_SCALES) condFinal[k] = r.condWeight > 0 ? r2(r.cond[k] / r.condWeight) : 0;
    const condInitial = {};
    for (const k of CONDITION_SCALES) condInitial[k] = r.initCond && num(r.initCond[k]) ? r.initCond[k] : 0;
    const condDelta = {};
    for (const k of CONDITION_SCALES) condDelta[k] = r2(condFinal[k] - condInitial[k]);
    const moraleFinal = r.moraleWeight > 0 ? r1(r.moraleWeighted / r.moraleWeight) : null;

    const ammoSpent = {};
    for (const wid of new Set([...Object.keys(r.supplyInitial.ammo), ...Object.keys(r.supplyFinal.ammo)])) {
      const sp = (r.supplyInitial.ammo[wid] || 0) - (r.supplyFinal.ammo[wid] || 0);
      if (sp > 0) ammoSpent[wid] = r2(sp);
    }
    const fuelSpent = {};
    for (const vid of new Set([...Object.keys(r.supplyInitial.fuelL), ...Object.keys(r.supplyFinal.fuelL)])) {
      const sp = (r.supplyInitial.fuelL[vid] || 0) - (r.supplyFinal.fuelL[vid] || 0);
      if (sp > 0) fuelSpent[vid] = r2(sp);
    }

    const row = {
      unitId: r.unitId,
      side: r.side,
      name: r.name,
      parts: r.parts,
      alive: r.alive,
      personnelInitial: r.personnelInitial,
      personnelCurrent: r.personnelCurrent,
      personnelLost: r.personnelLost,
      casualtiesPct: r.personnelInitial > 0 ? r1((100 * r.personnelLost) / r.personnelInitial) : 0,
      vehiclesInitial: sumVals(r.vehiclesInitial),
      vehiclesCurrent: sumVals(r.vehiclesCurrent),
      vehiclesLost: r.vehiclesLost,
      vehiclesLostTotal: sumVals(r.vehiclesLost),
      condition: { initial: condInitial, final: condFinal, delta: condDelta },
      morale: { initial: num(r.initMorale) ? r.initMorale : null, final: moraleFinal },
      supply: {
        ammoSpent,
        ammoSpentTotal: sumVals(ammoSpent),
        ammoRemaining: r2(sumVals(r.supplyFinal.ammo)),
        fuelSpentL: fuelSpent,
        fuelSpentTotalL: r2(sumVals(fuelSpent)),
        fuelRemainingL: r2(sumVals(r.supplyFinal.fuelL)),
        waterSpentL: r2(Math.max(0, r.supplyInitial.waterL - r.supplyFinal.waterL)),
        waterRemainingL: r2(r.supplyFinal.waterL),
        foodSpentKg: r2(Math.max(0, r.supplyInitial.foodKg - r.supplyFinal.foodKg)),
        foodRemainingKg: r2(r.supplyFinal.foodKg),
      },
      xp: r.xp,
    };
    byUnit.push(row);

    unitCarryOver[r.unitId] = {
      unitId: r.unitId,
      personnelLosses: r.personnelLost,
      equipmentLost: Object.assign({}, r.vehiclesLost),
      fatigue: condFinal.fatigue,
      sleepDeprivation: condFinal.sleepDeprivation,
      cold: condFinal.cold,
      dehydration: condFinal.dehydration,
      hunger: condFinal.hunger,
      ammo: Object.assign({}, r.supplyFinal.ammo),
      fuelL: Object.assign({}, r.supplyFinal.fuelL),
      waterL: r2(r.supplyFinal.waterL),
      foodKg: r2(r.supplyFinal.foodKg),
      xp: r.xp,
    };

    const bs = bySide[r.side] || (bySide[r.side] = emptySide());
    bs.personnelInitial += r.personnelInitial;
    bs.personnelCurrent += r.personnelCurrent;
    bs.personnelLost += r.personnelLost;
    bs.vehiclesInitial += sumVals(r.vehiclesInitial);
    bs.vehiclesCurrent += sumVals(r.vehiclesCurrent);
    bs.vehiclesLost += sumVals(r.vehiclesLost);
    addMap(bs.vehiclesLostById, r.vehiclesLost);
    if (!r.alive) bs.unitsDestroyed.push(r.unitId);
    if (r.withdrawing) bs.unitsWithdrawing.push(r.unitId);
    if (r.incapable) bs.unitsIncapable.push(r.unitId);
  }
  for (const s of Object.keys(bySide)) {
    const bs = bySide[s];
    bs.casualtiesPct = bs.personnelInitial > 0 ? r1((100 * bs.personnelLost) / bs.personnelInitial) : 0;
  }
  byUnit.sort((a, b) => (a.side === b.side ? a.unitId.localeCompare(b.unitId) : String(a.side).localeCompare(String(b.side))));

  // Если движок уже записал carryOver в итог — он эталонный (formats.md 12.B.1).
  const unitsCarryOverFinal = resultCarry ? JSON.parse(JSON.stringify(resultCarry)) : unitCarryOver;

  // ---------- эффективность огня по журналу ----------
  const fire = {};
  const fireUnit = {};
  const ef = (s) => fire[s] || (fire[s] = { shots: 0, prepShots: 0, hits: 0, effectiveHits: 0, hitsNoEffect: 0, misses: 0, hitRate: 0, effectiveHitRate: 0, avgPHit: 0, _pHitSum: 0, suppressionsInflicted: 0, personnelInflicted: 0, vehiclesInflicted: 0, fireSkipped: 0, fireSkippedByReason: {}, noAmmoEvents: 0 });
  const fu = (id, side) => fireUnit[id] || (fireUnit[id] = { unitId: id, side, name: unitName(ctx, id), shots: 0, hits: 0, effectiveHits: 0, misses: 0, hitRate: 0 });
  for (const s of SIDES) ef(s);

  const sideOfUnit = (id) => { const u = nameIdx.get(id); return u ? u.side : null; };
  // side события fire/hit/miss — сторона стрелка
  for (const e of log) {
    if (!e || !e.type) continue;
    const d = e.data || {};
    if (e.type === "fire") {
      const s = e.side || sideOfUnit(d.shooter || e.unitId);
      if (!s) continue;
      const f = ef(s);
      f.shots++;
      if (d.prep) f.prepShots++;
      if (num(d.pHit)) f._pHitSum += d.pHit;
      fu(d.shooter || e.unitId, s).shots++;
    } else if (e.type === "hit") {
      const s = e.side || sideOfUnit(d.shooter || e.unitId);
      if (!s) continue;
      const f = ef(s);
      f.hits++;
      const u = fu(d.shooter || e.unitId, s);
      u.hits++;
      if (d.effect === true) { f.effectiveHits++; u.effectiveHits++; }
      else if (d.effect === false) f.hitsNoEffect++;
    } else if (e.type === "miss") {
      const s = e.side || sideOfUnit(d.shooter || e.unitId);
      if (!s) continue;
      ef(s).misses++;
      fu(d.shooter || e.unitId, s).misses++;
    } else if (e.type === "fireSkipped") {
      const s = e.side;
      if (!s) continue;
      const f = ef(s);
      f.fireSkipped++;
      const k = d.reason || "unknown";
      f.fireSkippedByReason[k] = (f.fireSkippedByReason[k] || 0) + 1;
      if (k === "noAmmo") f.noAmmoEvents++;
    } else if (e.type === "breakContactNoAmmo") {
      if (e.side) ef(e.side).noAmmoEvents++;
    }
  }
  // Подавления и потери, нанесённые стороне: подавление/потери записаны на жертве.
  for (const e of log) {
    if (!e || !e.side) continue;
    if (e.type === "suppressed" && !(e.data && e.data.byEvent)) ef(other(e.side)).suppressionsInflicted++;
    if (e.type === "losses") {
      const f = ef(other(e.side));
      f.personnelInflicted += (e.data && e.data.personnel) || 0;
      const eq = (e.data && Array.isArray(e.data.equipment)) ? e.data.equipment : [];
      for (const x of eq) f.vehiclesInflicted += x.lost || 0;
    }
  }
  for (const s of Object.keys(fire)) {
    const f = fire[s];
    f.hitRate = f.shots > 0 ? r3(f.hits / f.shots) : 0;
    f.effectiveHitRate = f.shots > 0 ? r3(f.effectiveHits / f.shots) : 0;
    f.avgPHit = f.shots > 0 ? r3(f._pHitSum / f.shots) : 0;
    delete f._pHitSum;
  }
  const fireByUnit = Object.values(fireUnit).map((u) => { u.hitRate = u.shots > 0 ? r3(u.hits / u.shots) : 0; return u; })
    .sort((a, b) => b.shots - a.shots || a.unitId.localeCompare(b.unitId));

  // ---------- снабжение и состояние по сторонам ----------
  const supply = {};
  const condition = {};
  for (const s of SIDES) {
    supply[s] = { ammoSpentTotal: 0, ammoInitialTotal: 0, ammoSpentPct: 0, fuelSpentL: 0, fuelInitialL: 0, fuelSpentPct: 0, waterSpentL: 0, foodSpentKg: 0 };
    condition[s] = { initial: {}, final: {}, delta: {}, moraleInitial: null, moraleFinal: null, moraleDelta: null };
  }
  const condAcc = {};
  for (const s of SIDES) condAcc[s] = { w0: 0, w1: 0, i: {}, f: {}, m0: 0, mw0: 0, m1: 0, mw1: 0 };
  for (const r of roots.values()) {
    const s = r.side;
    if (!supply[s]) continue;
    const row = byUnit.find((x) => x.unitId === r.unitId);
    supply[s].ammoSpentTotal += row.supply.ammoSpentTotal;
    supply[s].ammoInitialTotal += sumVals(r.supplyInitial.ammo);
    supply[s].fuelSpentL += row.supply.fuelSpentTotalL;
    supply[s].fuelInitialL += sumVals(r.supplyInitial.fuelL);
    supply[s].waterSpentL += row.supply.waterSpentL;
    supply[s].foodSpentKg += row.supply.foodSpentKg;
    const a = condAcc[s];
    const w1 = Math.max(1, r.personnelCurrent);
    const w0 = Math.max(1, r.personnelInitial);
    a.w1 += w1; a.w0 += w0;
    for (const k of CONDITION_SCALES) {
      a.f[k] = (a.f[k] || 0) + row.condition.final[k] * w1;
      a.i[k] = (a.i[k] || 0) + row.condition.initial[k] * w0;
    }
    if (num(row.morale.final)) { a.m1 += row.morale.final * w1; a.mw1 += w1; }
    if (num(row.morale.initial)) { a.m0 += row.morale.initial * w0; a.mw0 += w0; }
  }
  for (const s of SIDES) {
    const sp = supply[s];
    sp.ammoSpentTotal = r2(sp.ammoSpentTotal);
    sp.fuelSpentL = r2(sp.fuelSpentL);
    sp.waterSpentL = r2(sp.waterSpentL);
    sp.foodSpentKg = r2(sp.foodSpentKg);
    sp.ammoSpentPct = sp.ammoInitialTotal > 0 ? r1((100 * sp.ammoSpentTotal) / sp.ammoInitialTotal) : 0;
    sp.fuelSpentPct = sp.fuelInitialL > 0 ? r1((100 * sp.fuelSpentL) / sp.fuelInitialL) : 0;
    const a = condAcc[s];
    for (const k of CONDITION_SCALES) {
      condition[s].initial[k] = a.w0 > 0 ? r1(a.i[k] / a.w0) : 0;
      condition[s].final[k] = a.w1 > 0 ? r1(a.f[k] / a.w1) : 0;
      condition[s].delta[k] = r1(condition[s].final[k] - condition[s].initial[k]);
    }
    condition[s].moraleInitial = a.mw0 > 0 ? r1(a.m0 / a.mw0) : null;
    condition[s].moraleFinal = a.mw1 > 0 ? r1(a.m1 / a.mw1) : null;
    condition[s].moraleDelta = (num(condition[s].moraleInitial) && num(condition[s].moraleFinal)) ? r1(condition[s].moraleFinal - condition[s].moraleInitial) : null;
  }

  // ---------- итог боя ----------
  const result = S.result || (log.filter((e) => e && e.type === "gameEnd").map((e) => e.data)[0]) || null;
  const winner = result ? result.winner : null;

  // ---------- переломные события ----------
  const timeline = buildCausalTimeline(log, S, mdmp.viewSide || null, { initialState: I, weapons: mdmp.weapons });
  const turningPoints = timeline.turningPoints.slice(0, mdmp.maxTurningPoints || 8).map((c) => ({
    seq: c.seq, turn: c.turn, type: c.type, unitId: c.unitId, side: c.side,
    title: c.title, summary: c.summary, why: c.why, score: c.turningScore, tags: c.tags,
  }));

  // ---------- carryOver для кампании (engine/campaign.js applyReportAndOutcome) ----------
  const ps = bySide[playerSide] || emptySide();
  let campaignResult;
  if (mdmp.result) campaignResult = mdmp.result;
  else if (!winner) campaignResult = "draw";
  else if (winner === playerSide) campaignResult = "victory";
  else campaignResult = "defeat";

  const carryOverDelta = {
    fatigue: Math.max(0, Math.round(condition[playerSide] ? condition[playerSide].delta.fatigue : 0)),
    ammoSpent: Math.round(supply[playerSide] ? supply[playerSide].ammoSpentPct : 0),
    fuelSpent: Math.round(supply[playerSide] ? supply[playerSide].fuelSpentPct : 0),
  };
  const outcome = {
    sectorId: mdmp.sectorId || null,
    missionType: mdmp.missionType || "attack",
    result: campaignResult,
    casualtiesPct: ps.casualtiesPct,
    reportHonesty: mdmp.reportHonesty || "honest",
    carryOverDelta,
  };

  // Прогноз состояния кампании после доклада (без изменения переданного состояния).
  let projectedCampaignCarryOver = null;
  const before = isObj(mdmp.carryOver) ? mdmp.carryOver : null;
  if (before) {
    const cl = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const loss = Math.max(0, Number(outcome.casualtiesPct) || 0);
    projectedCampaignCarryOver = {
      personnelPct: cl(Math.round((before.personnelPct ?? 100) - loss * 0.65 + (carryOverDelta.personnelPct || 0)), 15, 100),
      fatigue: cl(Math.round((before.fatigue ?? 0) + (carryOverDelta.fatigue ?? 16)), 0, 100),
      ammoPct: cl(Math.round((before.ammoPct ?? 100) - (carryOverDelta.ammoSpent ?? 22)), 5, 100),
      fuelPct: cl(Math.round((before.fuelPct ?? 100) - (carryOverDelta.fuelSpent ?? 14)), 5, 100),
      vehiclesPct: cl(Math.round((before.vehiclesPct ?? 100) - loss * 0.4 + (carryOverDelta.vehiclesPct || 0)), 15, 100),
      experience: cl(Math.round((before.experience ?? 0) + (campaignResult === "victory" ? 6 : 3)), 0, 100),
    };
  }

  return {
    schema: "frago-aar-v1",
    playerSide,
    turn: S.turn ?? null,
    finished: !!result,
    outcome: {
      winner,
      winnerRu: winner ? (SIDE_RU[winner] || winner) : null,
      reason: result ? result.reason : null,
      details: result ? result.details || null : null,
      campaignResult,
    },
    losses: { bySide, byUnit },
    fire: { bySide: fire, byUnit: fireByUnit },
    supply: { bySide: supply },
    condition: { scales: CONDITION_SCALES.slice(), bySide: condition },
    turningPoints,
    carryOver: {
      schema: "frago-aar-carryover-v1",
      units: unitsCarryOverFinal,
      outcome,
      campaignBefore: before ? Object.assign({}, before) : null,
      projectedCampaignCarryOver,
    },
    timelineSummary: { totalEvents: timeline.totalEvents, visibleEvents: timeline.visibleEvents, counts: timeline.counts, byType: timeline.byType },
  };
}

/** Готовый объект для applyReportAndOutcome(campaignState, outcome). */
export function toCampaignOutcome(aar, overrides = {}) {
  const o = aar && aar.carryOver && aar.carryOver.outcome ? aar.carryOver.outcome : {};
  return Object.assign({}, o, { carryOverDelta: Object.assign({}, o.carryOverDelta || {}) }, overrides || {});
}
