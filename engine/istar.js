// engine/istar.js — Этап 1 ISTAR: контакты, уровни, очередь донесений, устаревание,
// ложные контакты и конфликт донесений. Чистый ES-модуль без DOM.
// Случайность адресуемая (FNV-1a32 + mulberry32 от seed + turn + средство + гекс), поэтому
// результат не зависит от порядка вызовов и одинаков для зеркальных сторон.
// Параметры берутся из data/istar.json (передаётся в initIstarState), иначе — встроенная копия
// тех же чисел (все числа — допущение). Правила одинаковы для rf и zsu.

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

const LEVELS = ["detected", "identified", "confirmed"];
const RANK = { detected: 0, identified: 1, confirmed: 2 };

// Встроенная копия чисел data/istar.json (допущение).
export const DEFAULT_ISTAR_CONFIG = {
  schema: "frago-istar-v1",
  contactLevels: {
    detected: { initialErrorRadiusHex: 2 },
    identified: { initialErrorRadiusHex: 1 },
    confirmed: { initialErrorRadiusHex: 0 },
    last_known: { initialErrorRadiusHex: 1 },
  },
  promotion: {
    observationsToIdentified: 2,
    observationsToConfirmed: 3,
    observationWindowTurns: 3,
    secondSourceUpgradeSteps: 1,
    secondSourceWindowTurns: 2,
    distinctSourcesForConfirmed: 2,
    maxLevelPerTurn: 1,
  },
  staleness: {
    freshTurns: 1,
    errorGrowthStartsAfterTurns: 2,
    errorGrowthPerTurnHex: 1,
    maxErrorRadiusHex: 5,
    toLastKnownAfterTurns: 4,
    lastKnownDowngradeLevel: 1,
    dropAfterTurns: 8,
    resetOnObservation: true,
  },
  observationAssets: {
    op: { baseReportDelayTurns: 0, baseAccuracyHex: 1, maxDetectionLevel: "confirmed", baseQuality: 0.8,
      modifiers: { night: { qualityMultiplier: 0.6 }, twilight: { qualityMultiplier: 0.8 }, ew: { light: { delayAddTurns: 0 }, strong: { delayAddTurns: 1 } } } },
    recon_patrol: { baseReportDelayTurns: 1, baseAccuracyHex: 1, maxDetectionLevel: "confirmed", baseQuality: 0.85,
      modifiers: { night: { qualityMultiplier: 0.7, delayAddTurns: 1 }, twilight: { qualityMultiplier: 0.85 }, ew: { light: { delayAddTurns: 0 }, strong: { delayAddTurns: 1 } } } },
    uav: { baseReportDelayTurns: 0, baseAccuracyHex: 0, maxDetectionLevel: "confirmed", baseQuality: 0.9,
      modifiers: { night: { qualityMultiplier: 0.6 }, twilight: { qualityMultiplier: 0.8 }, ew: { light: { delayAddTurns: 1, qualityMultiplier: 0.7 }, strong: { delayAddTurns: 2, qualityMultiplier: 0.3, accuracyAddHex: 2 } } } },
    combat_unit: { baseReportDelayTurns: 0, baseAccuracyHex: 1, maxDetectionLevel: "identified", baseQuality: 0.6,
      modifiers: { night: { qualityMultiplier: 0.6 }, twilight: { qualityMultiplier: 0.8 }, ew: { light: { delayAddTurns: 0 }, strong: { delayAddTurns: 1 } } } },
    higher_hq: { baseReportDelayTurns: 2, baseAccuracyHex: 2, maxDetectionLevel: "identified", baseQuality: 0.55,
      modifiers: { night: { qualityMultiplier: 0.85, delayAddTurns: 1 }, twilight: { qualityMultiplier: 0.95 }, ew: { light: { delayAddTurns: 1 }, strong: { delayAddTurns: 2, accuracyAddHex: 1 } } } },
  },
  falseContacts: {
    baseFalsePositiveProbability: { op: 0.04, recon_patrol: 0.05, uav: 0.03, combat_unit: 0.08, higher_hq: 0.06 },
    conditionMultipliers: { night: 2, twilight: 1.4, fog: { haze: 1.2, mist: 1.4, fog: 2 }, wind: { moderate: 1.1, strong: 1.3 },
      ew: { light: { op: 1, recon_patrol: 1.1, uav: 1.5, combat_unit: 1, higher_hq: 1.2 }, strong: { op: 1.1, recon_patrol: 1.3, uav: 2.5, combat_unit: 1.1, higher_hq: 1.6 } } },
    maxFalsePositiveProbability: 0.35,
    misidentificationProbability: { op: 0.15, recon_patrol: 0.1, uav: 0.08, combat_unit: 0.25, higher_hq: 0.2 },
    misidentificationGroups: [
      { id: "armor_family", types: ["armour", "armor", "mech", "apc", "tank"] },
      { id: "fire_support_family", types: ["truck", "mlrs", "artillery", "mortar"] },
      { id: "infantry_family", types: ["infantry", "recon", "airassault"] },
    ],
    ghostContact: { lifetimeTurns: 3, maxLevel: "identified" },
  },
  // Допущения этапа 1, которых нет в data/istar.json (см. docs/istar_spec.md):
  reportRules: {
    minCommanderDelayTurns: 1,   // командир получает донесение не раньше следующего хода
    c2ExtraDelayTurns: { degraded: 1, jammed: 2 },
    ewExtraDelayTurns: { light: 1, strong: 2 },
    mergeRadiusHex: 2,           // донесения в пределах 2 гексов считаются одним контактом
  },
};

const KIND_ALIASES = {
  op: "op", optics: "op", visual: "op", observation_post: "op", sound: "op",
  recon: "recon_patrol", recon_patrol: "recon_patrol", patrol: "recon_patrol",
  uav: "uav", drone: "uav",
  combat_unit: "combat_unit", combat: "combat_unit", unit: "combat_unit",
  higher_hq: "higher_hq", hq: "higher_hq",
};

function val(x, d) {
  if (x === undefined || x === null) return d;
  if (typeof x === "object" && "value" in x) return x.value;
  return x;
}

function fnv1a32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function mulberry32Once(seed) {
  let s = (seed + 0x6d2b79f5) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function hexOf(h) {
  if (Array.isArray(h) && h.length >= 2) return [Number(h[0]), Number(h[1])];
  if (h && typeof h === "object") {
    if (Number.isFinite(h.col) && Number.isFinite(h.row)) return [h.col, h.row];
    if (Number.isFinite(h.q) && Number.isFinite(h.r)) return [h.q, h.r];
    if (Number.isFinite(h.x) && Number.isFinite(h.y)) return [h.x, h.y];
  }
  return [0, 0];
}

// Расстояние на гексовой сетке offset (odd-q, как в engine/hex.js).
function hexDist(a, b) {
  const ax = a[0], az = a[1] - (a[0] - (a[0] & 1)) / 2, ay = -ax - az;
  const bx = b[0], bz = b[1] - (b[0] - (b[0] & 1)) / 2, by = -bx - bz;
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by), Math.abs(az - bz));
}

function cfgOf(st) { return st.cfg; }
function section(cfg, key) {
  const d = DEFAULT_ISTAR_CONFIG[key] || {};
  const c = cfg && cfg[key] && typeof cfg[key] === "object" ? cfg[key] : {};
  return Object.assign({}, d, c);
}

function assetOf(st, kind) {
  const assets = section(st.cfg, "observationAssets");
  return assets[kind] || DEFAULT_ISTAR_CONFIG.observationAssets[kind] || DEFAULT_ISTAR_CONFIG.observationAssets.op;
}

function normalizeKind(k) {
  const s = String(k || "combat_unit").toLowerCase();
  return KIND_ALIASES[s] || "combat_unit";
}

function weatherParts(w) {
  const out = { light: "day", fog: "none", wind: "calm" };
  if (!w) return out;
  if (typeof w === "string") {
    const s = w.toLowerCase();
    if (s === "night" || s === "twilight" || s === "day") out.light = s;
    else if (s === "fog" || s === "mist" || s === "haze") out.fog = s;
    else if (s === "rain" || s === "snow") out.fog = "haze";
    return out;
  }
  if (typeof w === "object") {
    const l = String(w.light || "").toLowerCase();
    if (l === "night" || l === "twilight") out.light = l;
    const f = String(w.fog || w.visibility || "").toLowerCase();
    if (f === "fog" || f === "mist" || f === "haze") out.fog = f;
    const wd = String(w.wind || "").toLowerCase();
    if (wd === "moderate" || wd === "strong") out.wind = wd;
  }
  return out;
}

function ewLevel(o, st, side) {
  if (o && typeof o.ew === "string") return o.ew;
  if (o && o.ewActive === true) return "strong";
  const e = st.ewBySide ? st.ewBySide[side] : undefined;
  if (e === true) return "strong";
  if (typeof e === "string" && (e === "light" || e === "strong")) return e;
  return "none";
}

function c2Level(s) {
  const v = String(s || "good").toLowerCase();
  if (v === "jammed" || v === "none" || v === "lost") return "jammed";
  if (v === "degraded" || v === "poor") return "degraded";
  return "good";
}

function rand(st, turn, kind, hex, channel) {
  return mulberry32Once(fnv1a32(st.seedKey + "|" + turn + "|" + kind + "|" + hex[0] + "," + hex[1] + "|" + channel));
}

function modOf(asset, group, key) {
  const m = asset && asset.modifiers && asset.modifiers[group];
  if (!m) return {};
  if (group === "night" || group === "twilight") return key === group ? m : {};
  return m[key] || {};
}

function qualityOf(st, kind, wp, ew) {
  const a = assetOf(st, kind);
  let q = Number(val(a.baseQuality, 0.6));
  const mul = (m) => { if (m && m.qualityMultiplier !== undefined) q *= Number(val(m.qualityMultiplier, 1)); };
  if (wp.light !== "day") mul(modOf(a, wp.light, wp.light));
  if (wp.fog !== "none") mul(modOf(a, "fog", wp.fog));
  if (wp.wind !== "calm") mul(modOf(a, "wind", wp.wind));
  if (ew !== "none") mul(modOf(a, "ew", ew));
  return q;
}

function accuracyOf(st, kind, wp, ew) {
  const a = assetOf(st, kind);
  let e = Number(val(a.baseAccuracyHex, 1));
  const add = (m) => { if (m && m.accuracyAddHex !== undefined) e += Number(val(m.accuracyAddHex, 0)); };
  if (wp.light !== "day") add(modOf(a, wp.light, wp.light));
  if (ew !== "none") add(modOf(a, "ew", ew));
  return e;
}

function delayOf(st, kind, wp, ew, c2) {
  const a = assetOf(st, kind);
  const rr = section(st.cfg, "reportRules");
  let d = Number(val(a.baseReportDelayTurns, 0));
  const add = (m) => { if (m && m.delayAddTurns !== undefined) d += Number(val(m.delayAddTurns, 0)); };
  if (wp.light !== "day") add(modOf(a, wp.light, wp.light));
  if (ew !== "none") add(modOf(a, "ew", ew));
  if (ew !== "none") d += Number((rr.ewExtraDelayTurns || {})[ew] ?? (ew === "strong" ? 2 : 1));
  const c2x = rr.c2ExtraDelayTurns || {};
  if (c2 === "degraded") d += Number(c2x.degraded ?? 1);
  if (c2 === "jammed") d += Number(c2x.jammed ?? 2);
  d = Math.max(d, Number(rr.minCommanderDelayTurns ?? 1));
  return d;
}

function falseProb(st, kind, wp, ew) {
  const fc = section(st.cfg, "falseContacts");
  let p = Number(val((fc.baseFalsePositiveProbability || {})[kind], 0.05));
  const cm = fc.conditionMultipliers || {};
  if (wp.light === "night") p *= Number(val(cm.night, 2));
  if (wp.light === "twilight") p *= Number(val(cm.twilight, 1.4));
  if (wp.fog !== "none" && cm.fog) p *= Number(val(cm.fog[wp.fog], 1));
  if (wp.wind !== "calm" && cm.wind) p *= Number(val(cm.wind[wp.wind], 1));
  if (ew !== "none" && cm.ew && cm.ew[ew]) p *= Number(val(cm.ew[ew][kind], 1));
  return Math.min(p, Number(val(fc.maxFalsePositiveProbability, 0.35)));
}

function misidType(st, kind, trueType, turn, hex) {
  if (!trueType) return trueType;
  const fc = section(st.cfg, "falseContacts");
  const p = Number(val((fc.misidentificationProbability || {})[kind], 0));
  if (rand(st, turn, kind, hex, "misid") >= p) return trueType;
  const groups = fc.misidentificationGroups || [];
  const g = groups.find((gr) => (gr.types || []).includes(trueType));
  if (!g) return trueType;
  const others = g.types.filter((t) => t !== trueType);
  if (!others.length) return trueType;
  return others[Math.floor(rand(st, turn, kind, hex, "misidPick") * others.length)];
}

function levelError(st, level, sensorAcc) {
  const lv = section(st.cfg, "contactLevels")[level] || {};
  const base = Number(val(lv.initialErrorRadiusHex, level === "confirmed" ? 0 : level === "identified" ? 1 : 2));
  return Math.max(base, level === "confirmed" ? 0 : Math.min(sensorAcc, base + sensorAcc > 0 ? sensorAcc : 0));
}

function tracksOf(st, side) { return st.tracks.filter((t) => t.side === side && !t.dropped); }

function findByTarget(st, side, targetId) {
  if (targetId === undefined || targetId === null) return null;
  return st.tracks.find((t) => t.side === side && !t.dropped && !t.ghost && t.targetId === targetId) || null;
}

function findNear(st, side, hex, radius, ghost) {
  let best = null, bd = Infinity;
  for (const t of tracksOf(st, side)) {
    if (!!t.ghost !== !!ghost) continue;
    const d = hexDist(t.trueHex || t.hex, hex);
    if (d <= radius && d < bd) { best = t; bd = d; }
  }
  return best;
}

function newTrack(st, side, o) {
  const t = Object.assign({
    id: "istar-" + side + "-" + st.nextId++,
    side,
    targetId: null,
    trueType: null,
    ghost: false,
    level: "detected",
    observations: [],
    observers: [],
    kinds: [],
    reports: [],
    delivered: null,
    deliveredTurn: null,
    conflict: false,
    conflictFields: [],
    lastObservedTurn: 0,
    createdTurn: 0,
  }, o);
  st.tracks.push(t);
  return t;
}

function distinctRecent(list, turn, window) {
  return list.filter((x) => turn - x.turn <= window);
}

// Пересчёт уровня по всем наблюдениям трека (детерминированно, без учёта порядка сторон).
function recomputeLevel(st, t, turn) {
  const pr = section(st.cfg, "promotion");
  const win = Number(val(pr.observationWindowTurns, 3));
  const obs = distinctRecent(t.observations, turn, win);
  const count = obs.length;
  let lvl = 0;
  if (count >= Number(val(pr.observationsToIdentified, 2))) lvl = 1;
  if (count >= Number(val(pr.observationsToConfirmed, 3))) lvl = 2;
  const observers = new Set(obs.map((x) => x.observerId));
  const kinds = new Set(obs.map((x) => x.kind));
  const independent = observers.size >= 2 || kinds.size >= 2;
  if (independent && lvl < 2) lvl = Math.min(2, lvl + Number(val(pr.secondSourceUpgradeSteps, 1)));
  if (independent && observers.size >= Number(val(pr.distinctSourcesForConfirmed, 2)) && count >= 2) lvl = Math.max(lvl, 1);
  // Ограничение по возможностям средств.
  let cap = 0;
  for (const x of obs) cap = Math.max(cap, RANK[String(val(assetOf(st, x.kind).maxDetectionLevel, "confirmed"))] ?? 2);
  if (independent && kinds.size >= 2) cap = 2;
  lvl = Math.min(lvl, cap);
  if (t.ghost) lvl = Math.min(lvl, RANK[String(val((section(st.cfg, "falseContacts").ghostContact || {}).maxLevel, "identified"))] ?? 1);
  // Конфликт типов не даёт подтвердить контакт.
  // Конфликт: донесения окна расходятся по типу, и нет строгого большинства за один тип.
  const typeCounts = new Map();
  for (const x of obs) if (x.reportedType) typeCounts.set(x.reportedType, (typeCounts.get(x.reportedType) || 0) + 1);
  const counts = [...typeCounts.values()].sort((a, b) => b - a);
  const types = { size: typeCounts.size > 1 && !(counts[0] > counts[1]) ? typeCounts.size : 1 };
  t.conflict = types.size > 1;
  t.conflictFields = t.conflict ? ["type"] : [];
  if (t.conflict && lvl > 1) lvl = 1;
  // Не более одной ступени за ход.
  const maxStep = Number(val(pr.maxLevelPerTurn, 1));
  const prev = RANK[t.level] ?? 0;
  if (t.lastLevelTurn === turn) lvl = Math.min(lvl, (t.levelAtTurnStart ?? prev) + maxStep);
  else { t.levelAtTurnStart = prev; t.lastLevelTurn = turn; }
  // Уровень не падает от новых наблюдений.
  lvl = Math.max(lvl, Math.min(prev, t.conflict ? 1 : 2));
  if (t.conflict && prev >= 1) lvl = Math.max(1, Math.min(lvl, 1));
  t.level = LEVELS[lvl];
}

function reportedTypeFor(t) {
  // Тип по большинству донесений; при равенстве — самое надёжное и свежее.
  const votes = new Map();
  for (const x of t.observations) {
    if (!x.reportedType) continue;
    const v = votes.get(x.reportedType) || { n: 0, q: 0, turn: -1 };
    v.n++; v.q = Math.max(v.q, x.quality); v.turn = Math.max(v.turn, x.turn);
    votes.set(x.reportedType, v);
  }
  let best = null, bv = null;
  for (const [type, v] of [...votes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (!bv || v.n > bv.n || (v.n === bv.n && (v.q > bv.q || (v.q === bv.q && v.turn > bv.turn)))) { best = type; bv = v; }
  }
  return best;
}

function bestObservation(t) {
  let best = null;
  for (const x of t.observations) {
    if (!best || x.turn > best.turn || (x.turn === best.turn && x.quality > best.quality)) best = x;
  }
  return best;
}

function snapshot(st, t, turn) {
  const b = bestObservation(t);
  const kinds = [...new Set(t.observations.map((x) => x.kind))];
  const observers = [...new Set(t.observations.map((x) => x.observerId))];
  const lvl = t.level;
  const type = lvl === "detected" ? null : reportedTypeFor(t);
  return {
    id: t.id,
    contactId: t.id,
    side: t.side,
    targetId: t.ghost ? null : t.targetId,
    type,
    targetType: type,
    unitType: type,
    level: lvl,
    source: b ? b.kind : kinds[0] || null,
    sources: kinds,
    observers,
    observedTurn: t.lastObservedTurn,
    deliveryTurn: turn,
    hex: (t.hex || [0, 0]).slice(),
    errorHexes: t.errorHexes,
    ageTurns: Math.max(0, turn - t.lastObservedTurn),
    stale: false,
    lastKnown: false,
    conflict: !!t.conflict,
    conflictFields: (t.conflictFields || []).slice(),
    falseContact: !!t.ghost,
    reliability: b ? Math.round(b.quality * 100) / 100 : null,
  };
}

function enqueue(st, t, side, observerId, kind, turn, dueTurn, c2) {
  st.queue.push({ contactId: t.id, side, observerId, kind, observedTurn: turn, dueTurn, c2 });
}

/** Создать состояние ISTAR. cfg — объект data/istar.json (или null), seed — число или строка. */
export function initIstarState(cfg, seed) {
  const s = seed === undefined || seed === null ? 1 : seed;
  return {
    schema: "frago-istar-state-v1",
    cfg: cfg && typeof cfg === "object" ? cfg : {},
    seed: s,
    seedKey: String(s),
    turn: 0,
    nextId: 1,
    tracks: [],
    queue: [],
    local: {},
    c2ByUnit: {},
    ewBySide: {},
  };
}

/**
 * Записать наблюдение. Наблюдатель узнаёт о цели сразу (локально), командир — после задержки.
 */
export function recordObservation(st, obs) {
  const o = obs || {};
  const side = o.side === "zsu" ? "zsu" : "rf";
  const turn = Number.isFinite(o.turn) ? o.turn : st.turn;
  st.turn = Math.max(st.turn, turn);
  const hex = hexOf(o.hex);
  const kind = normalizeKind(o.observerKind);
  const observerId = o.observerId ?? (side + "-" + kind);
  const wp = weatherParts(o.weather);
  const ew = ewLevel(o, st, side);
  const c2 = c2Level(o.c2Status ?? st.c2ByUnit[observerId]);
  const rr = section(st.cfg, "reportRules");
  const mergeR = Number(rr.mergeRadiusHex ?? 2);
  const quality = qualityOf(st, kind, wp, ew);
  const sensorAcc = accuracyOf(st, kind, wp, ew);

  // Наблюдение того же гекса другим средством опровергает ложный контакт.
  for (const g of tracksOf(st, side)) {
    if (g.ghost && !g.observers.includes(observerId) && hexDist(g.hex, hex) <= 1 && g.lastObservedTurn < turn) {
      g.dropped = true;
      g.refuted = true;
    }
  }

  let t = findByTarget(st, side, o.targetId);
  if (!t) t = findNear(st, side, hex, mergeR, false);
  if (!t) {
    t = newTrack(st, side, { targetId: o.targetId ?? null, trueType: o.targetType ?? null, hex: hex.slice(), trueHex: hex.slice(), createdTurn: turn });
  }
  if (t.targetId === null && o.targetId !== undefined) t.targetId = o.targetId;
  if (o.targetType) t.trueType = o.targetType;
  const reportedType = misidType(st, kind, o.targetType ?? t.trueType, turn, hex);
  t.observations.push({ turn, observerId, kind, quality, reportedType: reportedType ?? null, hex: hex.slice(), sensorAcc });
  if (!t.observers.includes(observerId)) t.observers.push(observerId);
  if (!t.kinds.includes(kind)) t.kinds.push(kind);
  t.lastObservedTurn = Math.max(t.lastObservedTurn, turn);
  // Положение: самое свежее и надёжное наблюдение.
  const b = bestObservation(t);
  t.hex = (b.hex || hex).slice();
  t.trueHex = t.hex.slice();
  recomputeLevel(st, t, turn);
  const baseErr = levelError(st, t.level, sensorAcc);
  const jitter = rand(st, turn, kind, hex, "err") < 0.3 ? 1 : 0;
  t.baseError = Math.max(0, baseErr + (t.level === "confirmed" ? 0 : jitter));
  t.errorHexes = t.baseError;

  const delay = delayOf(st, kind, wp, ew, c2);
  enqueue(st, t, side, observerId, kind, turn, turn + delay, c2);

  const local = {
    contactId: t.id, targetId: o.targetId ?? null, targetType: o.targetType ?? null, type: o.targetType ?? null,
    hex: hex.slice(), errorHexes: 0, observedTurn: turn, observerId, side, level: t.level, local: true,
  };
  const lk = side + "|" + observerId;
  (st.local[lk] ||= []).push(local);
  st.local[observerId] = st.local[lk];

  // Ложный контакт (по seed).
  let ghost = null;
  if (rand(st, turn, kind, hex, "ghost") < falseProb(st, kind, wp, ew)) {
    const dirs = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
    const d = dirs[Math.floor(rand(st, turn, kind, hex, "ghostDir") * 6)];
    const k = 2 + Math.floor(rand(st, turn, kind, hex, "ghostK") * 2);
    const gh = [hex[0] + d[0] * k, hex[1] + d[1] * k];
    ghost = findNear(st, side, gh, 1, true);
    if (!ghost) {
      ghost = newTrack(st, side, { ghost: true, targetId: null, hex: gh, trueHex: gh, createdTurn: turn, level: "detected" });
    }
    ghost.observations.push({ turn, observerId, kind, quality: quality * 0.5, reportedType: null, hex: gh.slice(), sensorAcc: 2 });
    if (!ghost.observers.includes(observerId)) ghost.observers.push(observerId);
    if (!ghost.kinds.includes(kind)) ghost.kinds.push(kind);
    ghost.lastObservedTurn = turn;
    ghost.baseError = 2;
    ghost.errorHexes = 2;
    enqueue(st, ghost, side, observerId, kind, turn, turn + delay, c2);
  }

  return { contactId: t.id, localObservation: clone(local), falseContactId: ghost ? ghost.id : null, dueTurn: turn + delay };
}

function ageTrack(st, t, turn) {
  const s = section(st.cfg, "staleness");
  const age = Math.max(0, turn - t.lastObservedTurn);
  const start = Number(val(s.errorGrowthStartsAfterTurns, 2));
  const per = Number(val(s.errorGrowthPerTurnHex, 1));
  const maxE = Number(val(s.maxErrorRadiusHex, 5));
  const base = Number.isFinite(t.baseError) ? t.baseError : t.errorHexes || 0;
  const grown = age >= start ? (age - start + 1) * per : 0;
  const err = Math.min(maxE, base + grown);
  const lastKnownAfter = Number(val(s.toLastKnownAfterTurns, 4));
  const dropAfter = Number(val(s.dropAfterTurns, 8));
  const ghostLife = Number(val((section(st.cfg, "falseContacts").ghostContact || {}).lifetimeTurns, 3));
  const stale = age >= lastKnownAfter;
  if (t.delivered) {
    t.delivered.ageTurns = age;
    t.delivered.errorHexes = Math.max(t.delivered.errorHexes || 0, err);
    t.delivered.stale = stale;
    t.delivered.lastKnown = stale;
    t.delivered.status = stale ? "last_known" : "active";
  }
  t.errorHexes = Math.max(t.errorHexes || 0, err);
  if (age >= dropAfter || (t.ghost && age >= ghostLife)) {
    t.dropped = true;
  }
}

/** Продвинуть ISTAR к ходу turn: доставить донесения, состарить контакты. */
export function advanceIstarTurn(st, opts = {}) {
  const turn = Number.isFinite(opts.turn) ? opts.turn : st.turn + 1;
  st.turn = Math.max(st.turn, turn);
  if (opts.c2ByUnit && typeof opts.c2ByUnit === "object") st.c2ByUnit = Object.assign({}, opts.c2ByUnit);
  if (opts.ewBySide && typeof opts.ewBySide === "object") st.ewBySide = Object.assign({}, opts.ewBySide);

  for (const t of st.tracks) if (!t.dropped) ageTrack(st, t, turn);

  const remaining = [];
  const deliver = new Map();
  for (const q of st.queue) {
    const t = st.tracks.find((x) => x.id === q.contactId);
    if (!t || t.dropped) continue;
    const cur = st.c2ByUnit[q.observerId] !== undefined ? c2Level(st.c2ByUnit[q.observerId]) : q.c2;
    const ewNow = ewLevel(null, st, q.side);
    const held = cur === "jammed" || ewNow === "strong";
    if (turn >= q.dueTurn && !held) {
      const prev = deliver.get(t.id);
      if (!prev || q.observedTurn > prev.observedTurn) deliver.set(t.id, q);
    } else {
      if (turn >= q.dueTurn) q.held = true;
      remaining.push(q);
    }
  }
  // Более ранние донесения того же контакта, доставленные вместе, тоже снимаются.
  st.queue = remaining.filter((q) => !(deliver.has(q.contactId) && turn >= q.dueTurn && !(q.held && false) && false));
  for (const [id, q] of deliver) {
    const t = st.tracks.find((x) => x.id === id);
    if (!t) continue;
    const snap = snapshot(st, t, turn);
    snap.observedTurn = Math.max(t.lastObservedTurn, q.observedTurn);
    t.delivered = snap;
    t.deliveredTurn = turn;
    ageTrack(st, t, turn);
  }
  // Убрать из очереди всё, что уже покрыто доставкой этого хода.
  st.queue = st.queue.filter((q) => {
    const t = st.tracks.find((x) => x.id === q.contactId);
    return !(t && deliver.has(q.contactId) && q.dueTurn <= turn && !q.held);
  });
  st.tracks = st.tracks.filter((t) => !t.dropped || (t.delivered && false));
  return st;
}

/** Контакты, доставленные командиру стороны side. */
export function getDeliveredContacts(st, side) {
  if (!st || !Array.isArray(st.tracks)) return [];
  return st.tracks
    .filter((t) => t.side === side && t.delivered && !t.dropped)
    .map((t) => clone(t.delivered));
}

/** Заявка на огневую поддержку разрешена только по доставленному контакту своей стороны. */
export function canRequestFireSupportOnContact(st, side, contactId) {
  if (!st || !Array.isArray(st.tracks)) return false;
  const t = st.tracks.find((x) => x.id === contactId || (x.delivered && x.delivered.contactId === contactId));
  if (!t || t.side !== side || !t.delivered || t.dropped) return false;
  return true;
}

/**
 * Мгновенная осведомлённость наблюдателя (для самообороны).
 * Поддерживает (st, side, observerId) и (st, observerId).
 */
export function getObserverLocalContacts(st, sideOrObserver, maybeObserver) {
  if (!st || !st.local) return [];
  if (maybeObserver !== undefined) return clone(st.local[sideOrObserver + "|" + maybeObserver] || []);
  const obs = sideOrObserver;
  if (st.local[obs]) return clone(st.local[obs]);
  const out = [];
  for (const k of Object.keys(st.local)) if (k.endsWith("|" + obs)) out.push(...st.local[k]);
  return clone(out);
}

/** Донесения стороны, ещё стоящие в очереди (для отладки/разбора). */
export function getQueuedReportCount(st, side) {
  return st && Array.isArray(st.queue) ? st.queue.filter((q) => q.side === side).length : 0;
}

export default {
  initIstarState, recordObservation, advanceIstarTurn, getDeliveredContacts,
  canRequestFireSupportOnContact, getObserverLocalContacts, getQueuedReportCount,
};
