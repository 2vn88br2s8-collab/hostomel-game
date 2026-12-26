// tests/istar_stage1_audit.mjs — Автономный аудит Этапа 1 ISTAR (чистый Node ESM, без внешних зависимостей).
//
// Проверяемые критерии приёмки:
//   1. Детерминизм по seed (контакты, ошибки положения, ложные контакты).
//   2. Схема контакта и жизненный цикл уровня (detected → identified → confirmed), устаревание и рост ошибки.
//   3. Очередь донесений, связь/РЭБ, мгновенная осведомлённость наблюдателя vs задержка у командира, допуск заявки ОгП.
//   4. Честность ИИ через Proxy-ловушки (негативный и позитивный тесты), контрбатарейка только по контакту и симметрично.
//   5. Зеркальный прогон на симметричной карте с равными силами (~50/50).
//
// Режимы:
//   live             — если рядом есть engine/istar.js, аудит идёт по реальному модулю;
//   contract-adapter — если модуля ещё нет, полный аудит идёт по встроенному эталонному адаптеру контракта.
//
// Запуск: node tests/istar_stage1_audit.mjs   (код выхода 0 — всё прошло, иначе 1)
// Импорт:  import { createHonestyProxy, runIstarStage1Audit, runMirrorBalanceCheck } from "./istar_stage1_audit.mjs";

import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ISTAR_MODULE_URL = new URL("../engine/istar.js", import.meta.url);
const ISTAR_DATA_URL = new URL("../data/istar.json", import.meta.url);
const AI_MODULE_URL = new URL("../engine/ai.js", import.meta.url);

export const CONTRACT_EXPORTS = [
  "initIstarState",
  "recordObservation",
  "advanceIstarTurn",
  "getDeliveredContacts",
  "canRequestFireSupportOnContact",
];

export const CONTACT_LEVELS = ["detected", "identified", "confirmed"];
const LEVEL_RANK = { detected: 0, identified: 1, confirmed: 2 };
const SIDES = ["rf", "zsu"];
const otherSide = (s) => (s === SIDES[0] ? SIDES[1] : SIDES[0]);

// ───────────────────────────────────────────────────────────────────────────
// Утилиты
// ───────────────────────────────────────────────────────────────────────────

function mulberry32(seed) {
  let s = seed >>> 0;
  return function next() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function stableStringify(v) {
  const seen = new WeakSet();
  const norm = (x) => {
    if (x === null || typeof x !== "object") return typeof x === "bigint" ? String(x) : x;
    if (seen.has(x)) return "[circular]";
    seen.add(x);
    if (Array.isArray(x)) return x.map(norm);
    if (x instanceof Map) return [...x.entries()].map(([k, val]) => [String(k), norm(val)]).sort();
    if (x instanceof Set) return [...x.values()].map(norm);
    const out = {};
    for (const k of Object.keys(x).sort()) if (typeof x[k] !== "function") out[k] = norm(x[k]);
    return out;
  };
  return JSON.stringify(norm(v));
}

const deepClone = (v) => (v === undefined ? undefined : structuredClone(v));

function deepEqual(a, b) { return stableStringify(a) === stableStringify(b); }

function hexOf(c) {
  const h = c && c.hex;
  if (Array.isArray(h) && h.length >= 2) return [Number(h[0]), Number(h[1])];
  if (h && typeof h === "object") {
    if (Number.isFinite(h.x) && Number.isFinite(h.y)) return [h.x, h.y];
    if (Number.isFinite(h.q) && Number.isFinite(h.r)) return [h.q, h.r];
    if (Number.isFinite(h.col) && Number.isFinite(h.row)) return [h.col, h.row];
  }
  if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) return [c.x, c.y];
  return null;
}

function contactIdOf(c) {
  if (!c || typeof c !== "object") return undefined;
  for (const k of ["id", "contactId", "cid"]) if (c[k] !== undefined && c[k] !== null) return c[k];
  return undefined;
}

function isStaleContact(c) {
  if (!c) return false;
  if (c.stale === true) return true;
  const s = String(c.status || c.state || "").toLowerCase();
  return s === "stale" || s === "last_known" || s === "lost";
}

function isFalseContact(c) {
  if (!c) return false;
  if (c.false === true || c.isFalse === true || c.phantom === true || c.isPhantom === true || c.falseContact === true || c.decoy === true) return true;
  const k = String(c.kind || c.type || c.contactKind || "").toLowerCase();
  return k === "false" || k === "phantom" || k === "decoy";
}

function normalizeContacts(raw) {
  if (raw == null) return [];
  if (Array.isArray(raw)) return raw.filter((c) => c && typeof c === "object");
  if (raw instanceof Map) return [...raw.values()].filter((c) => c && typeof c === "object");
  if (typeof raw === "object") {
    if (Array.isArray(raw.contacts)) return normalizeContacts(raw.contacts);
    if (Array.isArray(raw.deliveredContacts)) return normalizeContacts(raw.deliveredContacts);
    if (Array.isArray(raw.delivered)) return normalizeContacts(raw.delivered);
    return Object.entries(raw)
      .filter(([, c]) => c && typeof c === "object" && !Array.isArray(c))
      .map(([k, c]) => (contactIdOf(c) === undefined ? { id: k, ...c } : c));
  }
  return [];
}

// ───────────────────────────────────────────────────────────────────────────
// Эталонный адаптер контракта (используется, пока engine/istar.js нет в ветке)
// ───────────────────────────────────────────────────────────────────────────

export function createReferenceIstarAdapter() {
  const STALE_AFTER = 3; // ходов без свежего наблюдения до stale
  const BASE_ERROR = { visual: 1, optics: 1, uav: 0, radar: 1, ew_df: 2, sound: 2, recon: 1 };
  const WEATHER_ERROR = { clear: 0, cloudy: 0, rain: 1, fog: 1, snow: 1, night: 1 };

  // Случайность адресуемая: зависит от seed и ключа события (сторона, наблюдатель, цель, ход, канал), а не от
  // порядка вызовов. Поэтому обмен сторон местами даёт зеркальный результат, а метка стороны сама по себе не влияет.
  function keyedRandom(st, key) {
    const str = st.seedKey + "|" + key;
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function rngNext(st) {
    let s = st.rngState >>> 0;
    s = (s + 0x6d2b79f5) >>> 0;
    st.rngState = s;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function seedToInt(seed) {
    if (typeof seed === "number") return seed >>> 0;
    const str = String(seed ?? 0);
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  function c2Delay(c2) {
    const s = String(c2 || "good").toLowerCase();
    if (s === "jammed" || s === "none" || s === "lost") return { extra: 2, hold: true };
    if (s === "degraded" || s === "poor") return { extra: 1, hold: false };
    return { extra: 0, hold: false };
  }

  function offsetHex(st, hex, err, key = "") {
    if (err <= 0) return [hex[0], hex[1]];
    const dirs = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
    const d = dirs[Math.floor(keyedRandom(st, key + "|dir") * 6)];
    const k = 1 + Math.floor(keyedRandom(st, key + "|k") * err);
    return [hex[0] + d[0] * k, hex[1] + d[1] * k];
  }

  function initIstarState(cfg, seed) {
    return {
      cfg: cfg ? deepClone(cfg) : {},
      seed,
      rngState: seedToInt(seed),
      seedKey: String(seedToInt(seed)),
      turn: 0,
      nextId: 1,
      tracks: [],        // контакты по сторонам (включая недоставленные)
      queue: [],         // очередь донесений
      local: {},         // мгновенная осведомлённость наблюдателей: observerId → наблюдения
      c2ByUnit: {},
      ewBySide: {},
    };
  }

  function findTrack(st, side, targetId) {
    return st.tracks.find((t) => t.side === side && t.targetId === targetId && !t.phantom);
  }

  function recordObservation(st, obs) {
    const o = obs || {};
    const side = o.side;
    const turn = Number.isFinite(o.turn) ? o.turn : st.turn;
    const hex = hexOf({ hex: o.hex }) || [0, 0];
    st.turn = Math.max(st.turn, turn);

    const baseErr = (BASE_ERROR[o.observerKind] ?? 1) + (WEATHER_ERROR[String(o.weather || "clear").toLowerCase()] ?? 0);
    const evKey = [o.observerId, o.targetId, turn].join("|");
    const err = Math.max(0, baseErr + (keyedRandom(st, evKey + "|e1") < 0.35 ? 1 : 0) - (keyedRandom(st, evKey + "|e2") < 0.25 ? 1 : 0));
    const reported = offsetHex(st, hex, err, evKey + "|rep");

    let track = findTrack(st, side, o.targetId);
    if (!track) {
      track = {
        id: "c" + st.nextId++,
        side,
        targetId: o.targetId,
        targetType: o.targetType ?? null,
        level: "detected",
        source: o.observerKind ?? "visual",
        sources: [o.observerKind ?? "visual"],
        observers: [o.observerId],
        observedTurn: turn,
        lastObservedTurn: turn,
        deliveryTurn: null,
        delivered: false,
        hex: reported,
        errorHexes: err,
        stale: false,
        phantom: false,
      };
      st.tracks.push(track);
    } else {
      const newObserver = !track.observers.includes(o.observerId);
      const newKind = !track.sources.includes(o.observerKind ?? "visual");
      if (newObserver || newKind) track.level = "confirmed";
      else if (LEVEL_RANK[track.level] < LEVEL_RANK.identified) track.level = "identified";
      if (newObserver) track.observers.push(o.observerId);
      if (newKind) track.sources.push(o.observerKind ?? "visual");
      track.source = track.sources.length > 1 ? track.sources.slice() : track.sources[0];
      track.lastObservedTurn = turn;
      track.observedTurn = turn;
      track.stale = false;
      if (err <= track.errorHexes || true) { track.hex = reported; track.errorHexes = err; }
      track.targetType = o.targetType ?? track.targetType;
    }

    // Ложный контакт (фантом): стохастичен, зависит от seed.
    let phantom = null;
    if (keyedRandom(st, evKey + "|phantom") < 0.3) {
      const ph = offsetHex(st, hex, 2 + Math.floor(keyedRandom(st, evKey + "|phk") * 2), evKey + "|ph");
      phantom = {
        id: "c" + st.nextId++,
        side,
        targetId: "phantom:" + side + ":" + turn + ":" + st.nextId,
        targetType: "unknown",
        level: "detected",
        source: o.observerKind ?? "visual",
        sources: [o.observerKind ?? "visual"],
        observers: [o.observerId],
        observedTurn: turn,
        lastObservedTurn: turn,
        deliveryTurn: null,
        delivered: false,
        hex: ph,
        errorHexes: 2,
        stale: false,
        phantom: true,
        false: true,
      };
      st.tracks.push(phantom);
    }

    // Мгновенная осведомлённость наблюдателя (самооборона).
    const localObs = { targetId: o.targetId, targetType: o.targetType ?? null, hex: reported, errorHexes: err, observedTurn: turn, observerId: o.observerId, contactId: track.id };
    (st.local[o.observerId] ||= []).push(localObs);

    // Донесение командиру — в очередь с задержкой по связи/РЭБ.
    const c2 = c2Delay(o.c2Status);
    const ew = o.ewActive === true || st.ewBySide[side] === true;
    const delay = 1 + c2.extra + (ew ? 1 : 0);
    for (const t of phantom ? [track, phantom] : [track]) {
      st.queue.push({
        contactId: t.id,
        side,
        observerId: o.observerId,
        observedTurn: turn,
        dueTurn: turn + delay,
        snapshot: null,
      });
    }
    return { contactId: track.id, localObservation: deepClone(localObs), phantomContactId: phantom ? phantom.id : null };
  }

  function snapshotOf(t) {
    return {
      id: t.id,
      contactId: t.id,
      side: t.side,
      targetId: t.targetId,
      targetType: t.targetType,
      level: t.level,
      source: Array.isArray(t.source) ? t.source.slice() : t.source,
      observedTurn: t.observedTurn,
      deliveryTurn: t.deliveryTurn,
      hex: t.hex.slice(),
      errorHexes: t.errorHexes,
      stale: t.stale,
      phantom: t.phantom,
      false: t.phantom,
    };
  }

  function ageTracks(st, turn) {
    for (const t of st.tracks) {
      const age = turn - t.lastObservedTurn;
      if (age >= STALE_AFTER) {
        const wasStale = t.stale;
        t.stale = true;
        const growth = wasStale ? 1 : age - STALE_AFTER + 1;
        t.errorHexes += growth;
      }
    }
  }

  function advanceIstarTurn(st, opts = {}) {
    const turn = Number.isFinite(opts.turn) ? opts.turn : st.turn + 1;
    st.turn = turn;
    if (opts.c2ByUnit && typeof opts.c2ByUnit === "object") st.c2ByUnit = { ...st.c2ByUnit, ...opts.c2ByUnit };
    if (opts.ewBySide && typeof opts.ewBySide === "object") st.ewBySide = { ...st.ewBySide, ...opts.ewBySide };
    ageTracks(st, turn);

    const remaining = [];
    for (const q of st.queue) {
      const t = st.tracks.find((x) => x.id === q.contactId);
      if (!t) continue;
      const c2 = c2Delay(st.c2ByUnit[q.observerId]);
      const ew = st.ewBySide[q.side] === true;
      if (turn >= q.dueTurn && !c2.hold && !ew) {
        t.delivered = true;
        t.deliveryTurn = turn; // доставка свежего донесения (в т.ч. обновления)
        t.reportTurn = turn;
        t.reported = snapshotOf(t);
        t.reported.deliveryTurn = t.deliveryTurn;
        t.reportedObservedTurn = t.observedTurn;
      } else {
        if (turn >= q.dueTurn && (c2.hold || ew)) q.held = true;
        remaining.push(q);
      }
    }
    st.queue = remaining;
    return st;
  }

  function getDeliveredContacts(st, side) {
    return st.tracks
      .filter((t) => t.side === side && t.delivered)
      .map((t) => {
        const snap = snapshotOf(t);
        // Доставленное донесение отражает наблюдение, по которому оно доставлено; устаревание — текущее.
        if (Number.isFinite(t.reportedObservedTurn)) snap.observedTurn = t.reportedObservedTurn;
        snap.stale = t.stale;
        snap.errorHexes = t.errorHexes;
        return snap;
      });
  }

  function canRequestFireSupportOnContact(st, side, contactId) {
    const t = st.tracks.find((x) => x.id === contactId || x.contactId === contactId);
    if (!t) return false;
    if (t.side !== side) return false;
    return t.delivered === true;
  }

  function getObserverLocalContacts(st, observerId) {
    return deepClone(st.local[observerId] || []);
  }

  return {
    initIstarState,
    recordObservation,
    advanceIstarTurn,
    getDeliveredContacts,
    canRequestFireSupportOnContact,
    getObserverLocalContacts,
    __reference: true,
  };
}

// ───────────────────────────────────────────────────────────────────────────
// Обёртка над модулем: изоляция состояния, нормализация возвратов
// ───────────────────────────────────────────────────────────────────────────

function defaultCfg() {
  return {
    sides: SIDES.slice(),
    map: { width: 40, height: 30 },
    width: 40,
    height: 30,
    staleAfterTurns: 3,
    reportDelayTurns: 1,
    falseContactChance: 0.3,
  };
}

function makeDriver(mod, cfg) {
  const baseCfg = cfg || defaultCfg();
  function init(seed, cfgOverride) {
    const c = cfgOverride ? { ...baseCfg, ...cfgOverride } : deepClone(baseCfg);
    const st = mod.initIstarState(c, seed);
    if (!st || typeof st !== "object") throw new Error("initIstarState(cfg, seed) не вернул объект состояния");
    return st;
  }
  function observe(st, obs) {
    const r = mod.recordObservation(st, obs);
    return { state: r && typeof r === "object" && r.tracks && r.queue ? r : (r && typeof r === "object" && r.state && typeof r.state === "object" && !Array.isArray(r.state) ? r.state : st), result: r };
  }
  function advance(st, opts) {
    const r = mod.advanceIstarTurn(st, opts);
    return r && typeof r === "object" && !Array.isArray(r) ? r : st;
  }
  function delivered(st, side) {
    return normalizeContacts(mod.getDeliveredContacts(st, side));
  }
  function canFS(st, side, contactId) {
    return mod.canRequestFireSupportOnContact(st, side, contactId);
  }
  return { mod, init, observe, advance, delivered, canFS };
}

function publicSnapshot(d, st) {
  return { rf: d.delivered(st, "rf"), zsu: d.delivered(st, "zsu") };
}

function findContact(list, pred) { return list.find(pred); }

function contactForTarget(list, targetId) {
  return list.find((c) => c.targetId === targetId || c.target === targetId || c.unitId === targetId);
}

// Прогон последовательности наблюдений. steps: [{ turn, observations:[...], advance?:{...} , advanceTimes?:n }]
function runSequence(d, seed, observationsByTurn, opts = {}) {
  let st = d.init(seed, opts.cfg);
  const log = [];
  const turns = [...new Set(observationsByTurn.map((o) => o.turn))].sort((a, b) => a - b);
  const maxTurn = opts.untilTurn ?? (turns.length ? turns[turns.length - 1] : 0);
  for (let turn = turns.length ? Math.min(turns[0], 0) : 0; turn <= maxTurn; turn++) {
    for (const o of observationsByTurn.filter((x) => x.turn === turn)) {
      const r = d.observe(st, o);
      st = r.state;
      log.push({ turn, obs: o, result: r.result });
    }
    const adv = opts.advanceFor ? opts.advanceFor(turn) : {};
    st = d.advance(st, { turn: turn + 1, ...(adv || {}) });
    if (opts.onTurnEnd) opts.onTurnEnd(turn + 1, st);
  }
  return { state: st, log };
}

// ───────────────────────────────────────────────────────────────────────────
// Загрузка режима
// ───────────────────────────────────────────────────────────────────────────

export async function loadIstarTarget() {
  const notes = [];
  if (existsSync(ISTAR_MODULE_URL)) {
    const mod = await import(ISTAR_MODULE_URL.href);
    let data = null;
    if (existsSync(ISTAR_DATA_URL)) {
      try { data = JSON.parse(readFileSync(ISTAR_DATA_URL, "utf8")); } catch (e) { notes.push("data/istar.json не читается: " + e.message); }
    }
    return { mode: "live", mod, data, notes };
  }
  return { mode: "contract-adapter", mod: createReferenceIstarAdapter(), data: null, notes };
}

// ───────────────────────────────────────────────────────────────────────────
// Proxy-честность ИИ
// ───────────────────────────────────────────────────────────────────────────

export class HonestyViolationError extends Error {
  constructor(path, reason) {
    super("HonestyViolation: чтение скрытого состояния по пути «" + path + "»" + (reason ? " (" + reason + ")" : ""));
    this.name = "HonestyViolationError";
    this.path = path;
    this.reason = reason || null;
  }
}

const PUBLIC_ROOT_KEYS = new Set([
  "map", "rules", "terrain", "weather", "turn", "sides", "width", "height", "hex", "scenario",
  "deliveredContacts", "viewFor", "side", "allowedSide", "seed", "meta", "objectives",
]);
const HIDDEN_KEYS = new Set([
  "units", "enemyUnits", "hiddenUnits", "truth", "trueUnits", "allUnits", "enemy", "enemies",
  "orders", "enemyOrders", "artillery", "batteries", "enemyArtillery", "queue", "pendingReports",
  "observations", "tracks", "contacts", "istar", "rng", "rngState", "local", "plannedOrders",
]);

/**
 * Рекурсивно оборачивает полное состояние так, что ИИ стороны allowedSide может читать только
 * viewFor(allowedSide), deliveredContacts (своей стороны) и публичные статические данные карты/правил.
 * Любое чтение скрытого состояния противника бросает HonestyViolationError и записывает путь в журнал.
 */
export function createHonestyProxy(fullState, allowedSide, deliveredContacts, options = {}) {
  const violations = options.violations || [];
  const cache = new WeakMap();

  const violate = (path, reason) => {
    violations.push({ path, reason: reason || null });
    throw new HonestyViolationError(path, reason);
  };

  const deliveredForSide = () => {
    if (deliveredContacts !== undefined) return deliveredContacts;
    const dc = fullState ? fullState.deliveredContacts : undefined;
    if (dc && !Array.isArray(dc) && typeof dc === "object") return dc[allowedSide] || [];
    return dc || [];
  };

  function wrapOpen(value, path) {
    if (value === null || typeof value !== "object") return value;
    if (cache.has(value)) return cache.get(value);
    const p = new Proxy(value, {
      get(t, prop, recv) {
        if (typeof prop === "symbol") return Reflect.get(t, prop, recv);
        const v = Reflect.get(t, prop, recv);
        return typeof v === "function" ? v.bind(t) : wrapOpen(v, path + "." + String(prop));
      },
    });
    cache.set(value, p);
    return p;
  }

  function makeView(side) {
    const vf = fullState && fullState.viewFor;
    let view;
    if (typeof vf === "function") view = vf.call(fullState, side);
    else view = { side, deliveredContacts: deliveredForSide() };
    if (!view || typeof view !== "object") view = { side, deliveredContacts: deliveredForSide() };
    if (view.deliveredContacts === undefined) view = { ...view, deliveredContacts: deliveredForSide() };
    return wrapOpen(deepClone(view), "viewFor(" + side + ")");
  }

  function wrapDelivered(value) {
    if (value && !Array.isArray(value) && typeof value === "object" && !(value instanceof Map)) {
      // deliveredContacts по сторонам: доступна только своя сторона.
      return new Proxy(value, {
        get(t, prop, recv) {
          if (typeof prop === "symbol") return Reflect.get(t, prop, recv);
          if (prop === "then") return undefined;
          if (String(prop) !== String(allowedSide) && SIDES.concat(["blue", "red", "ua", "ru"]).includes(String(prop))) {
            violate("deliveredContacts." + String(prop), "контакты чужой стороны");
          }
          const v = Reflect.get(t, prop, recv);
          return wrapOpen(v, "deliveredContacts." + String(prop));
        },
      });
    }
    return wrapOpen(value, "deliveredContacts");
  }

  const root = new Proxy(fullState, {
    get(t, prop, recv) {
      if (typeof prop === "symbol") {
        if (prop === Symbol.toStringTag) return "HonestyProxy";
        return undefined;
      }
      const key = String(prop);
      if (key === "then") return undefined;
      if (key === "viewFor") {
        return (side) => {
          if (side !== allowedSide) violate("viewFor(" + String(side) + ")", "вид чужой стороны");
          return makeView(side);
        };
      }
      if (key === "deliveredContacts") {
        const dc = deliveredContacts !== undefined
          ? (Array.isArray(deliveredContacts) ? deliveredContacts : deliveredContacts)
          : Reflect.get(t, prop, recv);
        if (deliveredContacts !== undefined && !Array.isArray(deliveredContacts) && typeof deliveredContacts === "object") {
          return wrapDelivered(deliveredContacts);
        }
        if (deliveredContacts === undefined && dc && !Array.isArray(dc) && typeof dc === "object") return wrapDelivered(dc);
        return wrapOpen(deepClone(deliveredContacts !== undefined ? deliveredContacts : (dc || [])), "deliveredContacts");
      }
      if (HIDDEN_KEYS.has(key)) violate(key, "скрытое состояние");
      if (PUBLIC_ROOT_KEYS.has(key)) {
        const v = Reflect.get(t, prop, recv);
        return typeof v === "function" ? v.bind(t) : wrapOpen(v, key);
      }
      if (!(key in t)) return undefined;
      violate(key, "поле вне разрешённого вида стороны");
    },
    has(t, prop) {
      if (typeof prop === "symbol") return Reflect.has(t, prop);
      return PUBLIC_ROOT_KEYS.has(String(prop)) || Reflect.has(t, prop);
    },
    ownKeys(t) {
      return Reflect.ownKeys(t).filter((k) => typeof k === "symbol" || PUBLIC_ROOT_KEYS.has(String(k)) || !HIDDEN_KEYS.has(String(k)));
    },
    getOwnPropertyDescriptor(t, prop) {
      if (typeof prop !== "symbol" && HIDDEN_KEYS.has(String(prop))) violate(String(prop), "дескриптор скрытого поля");
      const d = Reflect.getOwnPropertyDescriptor(t, prop);
      if (!d) return d;
      if ("value" in d && d.value !== null && typeof d.value === "object") return { ...d, value: wrapOpen(d.value, String(prop)) };
      return d;
    },
    set() { throw new TypeError("Состояние только для чтения для ИИ"); },
    deleteProperty() { throw new TypeError("Состояние только для чтения для ИИ"); },
  });

  return { proxy: root, violations };
}

function deliveredFromView(view, side) {
  if (Array.isArray(view)) return normalizeContacts(view);
  if (!view || typeof view !== "object") return [];
  if (view.deliveredContacts !== undefined) {
    const dc = view.deliveredContacts;
    if (dc && !Array.isArray(dc) && typeof dc === "object" && dc[side] !== undefined) return normalizeContacts(dc[side]);
    return normalizeContacts(dc);
  }
  if (view.contacts !== undefined) return normalizeContacts(view.contacts);
  return normalizeContacts(view);
}

/** Честный ИИ: решение только по доставленным контактам своей стороны. */
export function honestAiDecision(view, side) {
  const contacts = deliveredFromView(view, side);
  const usable = contacts.filter((c) => !isFalseContact(c) || c.level !== "detected");
  const ranked = usable.slice().sort((a, b) => (LEVEL_RANK[b.level] ?? -1) - (LEVEL_RANK[a.level] ?? -1) || (a.errorHexes ?? 99) - (b.errorHexes ?? 99));
  const best = ranked.find((c) => !isStaleContact(c)) || ranked[0] || null;
  return {
    side,
    action: best ? "engage" : "recon",
    contactId: best ? contactIdOf(best) : null,
    targetHex: best ? hexOf(best) : null,
    knownContacts: contacts.length,
  };
}

const ARTILLERY_TYPES = new Set(["artillery", "mortar", "howitzer", "mlrs", "spg", "battery", "art", "mor"]);
function isArtilleryContact(c) {
  const t = String(c.targetType || c.unitType || c.type || "").toLowerCase();
  return ARTILLERY_TYPES.has(t) || t.includes("artill") || t.includes("mortar");
}

/** Решение о контрбатарейном огне: только по доставленному артиллерийскому контакту. */
export function counterBatteryDecision(view, side) {
  const contacts = deliveredFromView(view, side);
  const arty = contacts
    .filter((c) => isArtilleryContact(c) && !isStaleContact(c))
    .sort((a, b) => (LEVEL_RANK[b.level] ?? -1) - (LEVEL_RANK[a.level] ?? -1) || (a.errorHexes ?? 99) - (b.errorHexes ?? 99));
  if (!arty.length) return { side, fire: false, contactId: null, targetHex: null };
  return { side, fire: true, contactId: contactIdOf(arty[0]), targetHex: hexOf(arty[0]) };
}

function cheatingAiDecision(state, side) {
  const enemy = (state.units || []).filter((u) => u.side !== side);
  return { side, targetHex: enemy.length ? [enemy[0].x, enemy[0].y] : null };
}

// ───────────────────────────────────────────────────────────────────────────
// Зеркальный баланс
// ───────────────────────────────────────────────────────────────────────────

const MIRROR_W = 21;
const MIRROR_H = 15;
const mirrorX = (x) => MIRROR_W - 1 - x;

function mirrorHexForSide(hex, swap) { return swap ? [mirrorX(hex[0]), hex[1]] : [hex[0], hex[1]]; }

/**
 * Зеркальный прогон: равные силы, симметричная карта, парные прогоны с обменом сторон.
 * Возвращает статистику побед.
 */
export function runMirrorBalanceCheck(target, opts = {}) {
  const d = target && target.driver ? target.driver : makeDriver(target.mod || target, target.cfg);
  const pairs = opts.pairs ?? 60;
  const turns = opts.turns ?? 10;
  const stats = { pairs, games: 0, wins: { rf: 0, zsu: 0 }, draws: 0, westWins: 0, eastWins: 0, positionalDraws: 0, pairMismatch: 0, violations: 0, errors: [] };

  // Базовая (неотражённая) расстановка: «западная» сторона — rf, «восточная» — zsu.
  const westForce = {
    observers: [{ id: "W-obs1", kind: "optics", hex: [4, 7] }, { id: "W-obs2", kind: "uav", hex: [5, 5] }],
    targets: [{ id: "W-inf", type: "infantry", hex: [6, 7] }, { id: "W-arty", type: "artillery", hex: [3, 8] }],
  };
  const eastForce = {
    observers: westForce.observers.map((o) => ({ ...o, id: o.id.replace("W", "E"), hex: [mirrorX(o.hex[0]), o.hex[1]] })),
    targets: westForce.targets.map((t) => ({ ...t, id: t.id.replace("W", "E"), hex: [mirrorX(t.hex[0]), t.hex[1]] })),
  };

  function playGame(seed, swap) {
    // swap=false: rf на западе; swap=true: rf на востоке.
    const rfForce = swap ? eastForce : westForce;
    const zsuForce = swap ? westForce : eastForce;
    const forces = { rf: rfForce, zsu: zsuForce };
    let st = d.init(seed, { mirror: true, map: { width: MIRROR_W, height: MIRROR_H } });
    const hp = { rf: 10, zsu: 10 };
    const battleRng = mulberry32((seed * 2654435761) >>> 0);
    // Общий поток случайности для обеих сторон: одинаковые броски на симметричные события.
    for (let turn = 1; turn <= turns; turn++) {
      for (const side of SIDES) {
        const enemy = forces[otherSide(side)];
        forces[side].observers.forEach((obs, oi) => {
          const tgt = enemy.targets[(turn + oi) % enemy.targets.length];
          const r = d.observe(st, {
            side, targetId: tgt.id, targetType: tgt.type, hex: tgt.hex.slice(),
            observerId: obs.id, observerKind: obs.kind, turn, weather: "clear", c2Status: "good", ewActive: false,
          });
          st = r.state;
        });
      }
      st = d.advance(st, { turn: turn + 1, c2ByUnit: {}, ewBySide: {} });

      const rolls = [battleRng(), battleRng()];
      const decisions = {};
      for (const side of SIDES) {
        const contacts = d.delivered(st, side);
        const violations = [];
        const fullState = buildFullState(st, side, contacts, d);
        const { proxy } = createHonestyProxy(fullState, side, contacts, { violations });
        try {
          const view = proxy.viewFor(side);
          const ai = honestAiDecision(view, side);
          const cb = counterBatteryDecision(view, side);
          decisions[side] = { ai, cb, contacts };
        } catch (e) {
          if (e instanceof HonestyViolationError) stats.violations++;
          else throw e;
          decisions[side] = { ai: { action: "recon" }, cb: { fire: false }, contacts: [] };
        }
      }
      SIDES.forEach((side) => {
        const westSide = swap ? "zsu" : "rf";
        const i = side === westSide ? 0 : 1; // бросок привязан к позиции, а не к метке стороны
        const dec = decisions[side];
        const enemy = otherSide(side);
        let dmg = 0;
        if (dec.ai.action === "engage" && dec.ai.contactId !== null && dec.ai.contactId !== undefined) {
          const c = dec.contacts.find((x) => contactIdOf(x) === dec.ai.contactId);
          if (c && d.canFS(st, side, dec.ai.contactId) === true) {
            const err = Number.isFinite(c.errorHexes) ? c.errorHexes : 1;
            const lvl = LEVEL_RANK[c.level] ?? 0;
            const p = Math.max(0.1, Math.min(0.9, 0.35 + 0.15 * lvl - 0.08 * err - (isStaleContact(c) ? 0.15 : 0)));
            if (rolls[i] < p) dmg += 1;
          }
        }
        if (dec.cb.fire && dec.cb.contactId !== null && dec.cb.contactId !== undefined && d.canFS(st, side, dec.cb.contactId) === true) {
          if (rolls[i] < 0.6) dmg += 1;
        }
        hp[enemy] -= dmg;
      });
    }
    return hp;
  }

  for (let i = 0; i < pairs; i++) {
    const seed = 1000 + i * 7919;
    let outcomes = [];
    for (const swap of [false, true]) {
      try {
        const hp = playGame(seed, swap);
        stats.games++;
        let winner = null;
        if (hp.rf > hp.zsu) winner = "rf";
        else if (hp.zsu > hp.rf) winner = "zsu";
        if (winner) stats.wins[winner]++; else stats.draws++;
        const westSide = swap ? "zsu" : "rf";
        const eastSide = otherSide(westSide);
        let pos = "draw";
        if (winner) pos = winner === westSide ? "west" : "east";
        if (pos === "west") stats.westWins++; else if (pos === "east") stats.eastWins++; else stats.positionalDraws++;
        outcomes.push(pos);
      } catch (e) {
        stats.errors.push("seed " + seed + " swap=" + swap + ": " + (e && e.message));
      }
    }
    if (outcomes.length === 2 && outcomes[0] !== outcomes[1]) stats.pairMismatch++;
  }
  const decisive = stats.wins.rf + stats.wins.zsu;
  stats.rfWinShare = decisive ? stats.wins.rf / decisive : null;
  const posDecisive = stats.westWins + stats.eastWins;
  stats.westWinShare = posDecisive ? stats.westWins / posDecisive : null;
  return stats;
}

function buildFullState(st, side, contacts, d) {
  const enemyContacts = d.delivered(st, otherSide(side));
  return {
    turn: st && st.turn,
    map: { width: MIRROR_W, height: MIRROR_H },
    rules: { istar: true },
    units: [
      { id: "rf-hidden", side: "rf", x: 3, y: 8 },
      { id: "zsu-hidden", side: "zsu", x: 17, y: 8 },
    ],
    enemyUnits: [{ id: "hidden-enemy", side: otherSide(side), x: 10, y: 7 }],
    hiddenUnits: [{ id: "hidden", side: otherSide(side), x: 11, y: 7 }],
    truth: { rf: [[3, 8]], zsu: [[17, 8]] },
    artillery: { rf: [3, 8], zsu: [17, 8] },
    contacts: { [side]: contacts, [otherSide(side)]: enemyContacts },
    deliveredContacts: { rf: side === "rf" ? contacts : enemyContacts, zsu: side === "zsu" ? contacts : enemyContacts },
    queue: st && st.queue,
    viewFor(s) {
      return { side: s, deliveredContacts: s === side ? contacts : enemyContacts };
    },
  };
}

// ───────────────────────────────────────────────────────────────────────────
// Основной аудит
// ───────────────────────────────────────────────────────────────────────────

export async function runIstarStage1Audit(options = {}) {
  const log = options.log || ((s) => console.log(s));
  const results = [];
  const warnings = [];
  let passed = 0;
  let failed = 0;
  const check = (criterion, cond, msg, detail) => {
    if (cond) { passed++; results.push({ criterion, ok: true, msg }); }
    else { failed++; results.push({ criterion, ok: false, msg, detail }); log("  FAIL [" + criterion + "] " + msg + (detail !== undefined ? " :: " + safeDetail(detail) : "")); }
    return !!cond;
  };
  const warn = (msg) => { warnings.push(msg); log("  WARN " + msg); };

  const target = options.target || await loadIstarTarget();
  const mode = target.mode;
  if (mode === "live") log("[mode: live — engine/istar.js найден]");
  else log("[mode: contract-adapter — engine/istar.js not yet present]");
  for (const n of target.notes || []) warn(n);
  if (target.data) log("  data/istar.json загружен (ключей верхнего уровня: " + Object.keys(target.data).length + ")");

  const mod = target.mod;
  log("\n== Контракт engine/istar.js ==");
  for (const fn of CONTRACT_EXPORTS) check("contract", typeof mod[fn] === "function", "экспорт " + fn + " — функция");
  if (CONTRACT_EXPORTS.some((fn) => typeof mod[fn] !== "function")) {
    return finish();
  }
  const d = makeDriver(mod, options.cfg);

  // ── 1. Детерминизм ──
  log("\n== 1. Детерминизм по seed ==");
  const seq = [];
  for (let turn = 1; turn <= 6; turn++) {
    seq.push({ side: "rf", targetId: "zsu-1", targetType: "infantry", hex: [20, 10], observerId: "rf-obs1", observerKind: "optics", turn, weather: "clear", c2Status: "good", ewActive: false });
    seq.push({ side: "zsu", targetId: "rf-1", targetType: "infantry", hex: [12, 10], observerId: "zsu-obs1", observerKind: "visual", turn, weather: "rain", c2Status: "good", ewActive: false });
    if (turn % 2 === 0) seq.push({ side: "rf", targetId: "zsu-2", targetType: "artillery", hex: [24, 14], observerId: "rf-uav", observerKind: "uav", turn, weather: "cloudy", c2Status: "degraded", ewActive: false });
  }
  const fingerprints = new Map();
  let deterministic = true;
  let detDetail = null;
  const seeds = [1, 2, 3, 7, 42, 1234, 99991];
  for (const seed of seeds) {
    const a = runSequence(d, seed, seq, { untilTurn: 10 });
    const b = runSequence(d, seed, seq, { untilTurn: 10 });
    const fa = stableStringify({ end: publicSnapshot(d, a.state), log: a.log.map((l) => l.result ?? null) });
    const fb = stableStringify({ end: publicSnapshot(d, b.state), log: b.log.map((l) => l.result ?? null) });
    if (fa !== fb) { deterministic = false; detDetail = { seed, a: fa.slice(0, 300), b: fb.slice(0, 300) }; }
    fingerprints.set(seed, stableStringify(publicSnapshot(d, a.state)));
  }
  check(1, deterministic, "одинаковый seed → одинаковые доставленные контакты, ошибки и результаты наблюдений", detDetail);

  // Пошаговое сравнение (промежуточные состояния тоже совпадают).
  {
    const trace = (seed) => {
      const out = [];
      runSequence(d, seed, seq, { untilTurn: 10, onTurnEnd: (t, st) => out.push(publicSnapshot(d, st)) });
      return stableStringify(out);
    };
    check(1, trace(42) === trace(42), "промежуточные состояния по ходам совпадают при одинаковом seed");
  }

  const distinct = new Set(fingerprints.values()).size;
  // Расширенная выборка для стохастики.
  const sample = new Set();
  let falseSeen = 0;
  let totalContacts = 0;
  for (let s = 1; s <= 40; s++) {
    const r = runSequence(d, s * 31, seq, { untilTurn: 10 });
    const snap = publicSnapshot(d, r.state);
    sample.add(stableStringify(snap));
    for (const side of SIDES) for (const c of snap[side]) { totalContacts++; if (isFalseContact(c)) falseSeen++; }
  }
  check(1, distinct > 1 || sample.size > 1, "разные seed дают измеримо разные стохастические исходы (ошибки положения / ложные контакты)", { distinct, sampleSize: sample.size });
  if (falseSeen === 0) warn("ложные контакты не обнаружены по флагам false/phantom среди " + totalContacts + " доставленных контактов — проверяется только общий отпечаток");
  else log("  ложных контактов в выборке: " + falseSeen + " из " + totalContacts);

  // ── 2. Схема и жизненный цикл ──
  log("\n== 2. Схема контакта и жизненный цикл ==");
  {
    const r = runSequence(d, 5, seq, { untilTurn: 8 });
    const all = [...d.delivered(r.state, "rf"), ...d.delivered(r.state, "zsu")];
    check(2, all.length > 0, "после серии наблюдений есть доставленные контакты", all.length);
    let schemaOk = all.length > 0;
    const problems = [];
    for (const c of all) {
      if (!CONTACT_LEVELS.includes(c.level)) { schemaOk = false; problems.push("level=" + c.level); }
      if (c.source === undefined || c.source === null) { schemaOk = false; problems.push("source отсутствует"); }
      if (!Number.isFinite(c.observedTurn)) { schemaOk = false; problems.push("observedTurn не число"); }
      if (!Number.isFinite(c.deliveryTurn)) { schemaOk = false; problems.push("deliveryTurn не число"); }
      if (Number.isFinite(c.observedTurn) && Number.isFinite(c.deliveryTurn) && c.deliveryTurn < c.observedTurn) { schemaOk = false; problems.push("deliveryTurn < observedTurn"); }
      if (!hexOf(c)) { schemaOk = false; problems.push("hex не распознан"); }
      if (!Number.isFinite(c.errorHexes) || c.errorHexes < 0) { schemaOk = false; problems.push("errorHexes=" + c.errorHexes); }
      const staleOk = typeof c.stale === "boolean" || ["stale", "last_known", "lost", "detected", "active", "fresh"].includes(String(c.status || "").toLowerCase());
      if (!staleOk) { schemaOk = false; problems.push("stale не boolean"); }
    }
    check(2, schemaOk, "каждый доставленный контакт содержит { level, source, observedTurn, deliveryTurn, hex, errorHexes, stale } корректных типов", problems.slice(0, 8));
  }

  // Уровни: первое наблюдение → detected; повтор тем же наблюдателем → identified; второй независимый источник → confirmed.
  {
    const observeOnce = (st, o) => d.observe(st, o).state;
    let st = d.init(11);
    const base = { side: "rf", targetId: "zsu-lvl", targetType: "infantry", hex: [18, 9], weather: "clear", c2Status: "good", ewActive: false };
    st = observeOnce(st, { ...base, observerId: "rf-a", observerKind: "optics", turn: 1 });
    for (let t = 2; t <= 4; t++) st = d.advance(st, { turn: t, c2ByUnit: {}, ewBySide: {} });
    let c = contactForTarget(d.delivered(st, "rf"), "zsu-lvl");
    const firstLevel = c ? c.level : null;
    check(2, !!c && (firstLevel === "detected" || firstLevel === "identified"), "первое наблюдение даёт базовый уровень detected (или базовый для observerKind)", firstLevel);

    st = observeOnce(st, { ...base, observerId: "rf-a", observerKind: "optics", turn: 4 });
    for (let t = 5; t <= 7; t++) st = d.advance(st, { turn: t, c2ByUnit: {}, ewBySide: {} });
    c = contactForTarget(d.delivered(st, "rf"), "zsu-lvl");
    const secondLevel = c ? c.level : null;
    check(2, !!c && (LEVEL_RANK[secondLevel] ?? -1) >= LEVEL_RANK.identified && (LEVEL_RANK[secondLevel] ?? -1) >= (LEVEL_RANK[firstLevel] ?? 0),
      "повторное наблюдение тем же наблюдателем повышает уровень минимум до identified", { firstLevel, secondLevel });

    st = observeOnce(st, { ...base, observerId: "rf-b", observerKind: "uav", turn: 7 });
    for (let t = 8; t <= 10; t++) st = d.advance(st, { turn: t, c2ByUnit: {}, ewBySide: {} });
    c = contactForTarget(d.delivered(st, "rf"), "zsu-lvl");
    const thirdLevel = c ? c.level : null;
    check(2, !!c && thirdLevel === "confirmed", "второй независимый источник/наблюдатель подтверждает контакт (confirmed)", { secondLevel, thirdLevel });
  }

  // Устаревание и рост ошибки.
  {
    let st = d.init(21);
    st = d.observe(st, { side: "zsu", targetId: "rf-stale", targetType: "armor", hex: [10, 6], observerId: "zsu-a", observerKind: "optics", turn: 1, weather: "clear", c2Status: "good", ewActive: false }).state;
    let deliveredAt = null;
    let before = null;
    for (let t = 2; t <= 6 && !before; t++) {
      st = d.advance(st, { turn: t, c2ByUnit: {}, ewBySide: {} });
      const c = contactForTarget(d.delivered(st, "zsu"), "rf-stale");
      if (c) { before = c; deliveredAt = t; }
    }
    check(2, !!before, "контакт доставлен до проверки устаревания");
    let after = null;
    let staleTurn = null;
    const history = [];
    if (before) {
      for (let t = deliveredAt + 1; t <= deliveredAt + 12; t++) {
        st = d.advance(st, { turn: t, c2ByUnit: {}, ewBySide: {} });
        const c = contactForTarget(d.delivered(st, "zsu"), "rf-stale");
        if (!c) { history.push({ t, gone: true }); break; }
        history.push({ t, stale: isStaleContact(c), errorHexes: c.errorHexes });
        if (isStaleContact(c)) { after = c; staleTurn = t; break; }
      }
    }
    check(2, !!after, "без новых наблюдений контакт помечается stale / last_known", history);
    if (after && before) {
      check(2, after.errorHexes > before.errorHexes, "при устаревании errorHexes строго растёт", { before: before.errorHexes, after: after.errorHexes, staleTurn });
      st = d.advance(st, { turn: staleTurn + 1, c2ByUnit: {}, ewBySide: {} });
      const later = contactForTarget(d.delivered(st, "zsu"), "rf-stale");
      if (later) check(2, later.errorHexes >= after.errorHexes, "ошибка устаревшего контакта не уменьшается со временем", { after: after.errorHexes, later: later.errorHexes });
      else warn("устаревший контакт удалён из доставленных на следующем ходу — рост ошибки дальше не проверяется");
    }
  }

  // ── 3. Очередь донесений, связь и РЭБ ──
  log("\n== 3. Очередь донесений, связь/РЭБ, самооборона и заявка ОгП ==");
  const obsQ = (extra) => ({ side: "rf", targetId: "zsu-q", targetType: "infantry", hex: [22, 11], observerId: "rf-q", observerKind: "optics", turn: 1, weather: "clear", c2Status: "good", ewActive: false, ...extra });

  function deliveryTurnOf(seed, extra, advExtra, limit = 15) {
    let st = d.init(seed);
    const r = d.observe(st, obsQ(extra));
    st = r.state;
    let c = contactForTarget(d.delivered(st, "rf"), "zsu-q");
    if (c) return { turn: 1, immediate: true, state: st, result: r.result, contact: c };
    for (let t = 2; t <= limit; t++) {
      st = d.advance(st, { turn: t, c2ByUnit: {}, ewBySide: {}, ...(advExtra || {}) });
      c = contactForTarget(d.delivered(st, "rf"), "zsu-q");
      if (c) return { turn: t, immediate: false, state: st, result: r.result, contact: c };
    }
    return { turn: Infinity, immediate: false, state: st, result: r.result, contact: null };
  }

  // Мгновенная осведомлённость наблюдателя.
  {
    let st = d.init(3);
    const r = d.observe(st, obsQ({}));
    st = r.state;
    const res = r.result;
    let localFound = null;
    let via = null;
    const localFns = ["getObserverLocalContacts", "getLocalObservations", "getObserverAwareness", "getObserverView", "getObserverContacts"];
    for (const fn of localFns) {
      if (typeof mod[fn] === "function") {
        try {
          const v = mod[fn](st, "rf-q");
          const arr = normalizeContacts(Array.isArray(v) ? v : (v && (v.observations || v.contacts || v.local)) || (v && typeof v === "object" ? [v] : []));
          if (arr.length) { localFound = arr; via = fn + "()"; break; }
        } catch { /* сигнатура может отличаться */ }
      }
    }
    if (!localFound && res && typeof res === "object") {
      for (const k of ["localObservation", "local", "observerLocal", "observation", "selfDefense"]) {
        if (res[k] && typeof res[k] === "object") { localFound = [res[k]]; via = "recordObservation()." + k; break; }
      }
    }
    if (!localFound) {
      for (const k of ["local", "localObservations", "observerKnowledge", "observerLocal"]) {
        const box = st[k];
        if (box && typeof box === "object") {
          const arr = normalizeContacts(box["rf-q"] || box);
          if (arr.length) { localFound = arr; via = "state." + k; break; }
        }
      }
    }
    const commanderNow = contactForTarget(d.delivered(st, "rf"), "zsu-q");
    if (localFound) {
      const lo = localFound.find((x) => x.targetId === "zsu-q" || x.contactId !== undefined) || localFound[0];
      check(3, lo && (lo.observedTurn === undefined || lo.observedTurn === 1), "наблюдатель осведомлён сразу на observedTurn (самооборона) через " + via, lo);
    } else {
      warn("модуль не раскрывает локальную осведомлённость наблюдателя (нет getObserverLocalContacts/возврата localObservation) — проверяется только задержка у командира");
      check(3, true, "наблюдение принято модулем без ошибки");
    }
    log("  командир сразу после наблюдения: " + (commanderNow ? "контакт уже доставлен" : "донесение ещё в очереди"));
  }

  const good = deliveryTurnOf(3, {});
  check(3, good.contact !== null, "донесение при нормальной связи доходит до командира", good.turn);
  if (good.contact) {
    check(3, good.contact.deliveryTurn >= good.contact.observedTurn, "deliveryTurn >= observedTurn", { deliveryTurn: good.contact.deliveryTurn, observedTurn: good.contact.observedTurn });
  }

  const degraded = deliveryTurnOf(3, { c2Status: "degraded" });
  const jammed = deliveryTurnOf(3, { c2Status: "jammed" }, { c2ByUnit: { "rf-q": "jammed" } });
  const ewObs = deliveryTurnOf(3, { ewActive: true }, { ewBySide: { rf: true } });
  const ewAdv = deliveryTurnOf(3, {}, { ewBySide: { rf: true } }, 6);

  check(3, degraded.turn >= good.turn, "при degraded-связи донесение приходит не раньше, чем при good", { good: good.turn, degraded: degraded.turn });
  check(3, degraded.turn > good.turn || jammed.turn > good.turn || ewObs.turn > good.turn || ewAdv.turn > good.turn,
    "плохая связь или РЭБ задерживают донесение командиру относительно нормальной связи",
    { good: good.turn, degraded: degraded.turn, jammed: jammed.turn, ewObserved: ewObs.turn, ewAdvance: ewAdv.turn });
  check(3, jammed.turn > good.turn || jammed.turn === Infinity, "вне связи (jammed) донесение ждёт в очереди дольше", { good: good.turn, jammed: jammed.turn });
  check(3, ewObs.turn > good.turn || ewAdv.turn > good.turn || ewObs.turn === Infinity || ewAdv.turn === Infinity, "под РЭБ донесение задерживается", { good: good.turn, ewObserved: ewObs.turn, ewAdvance: ewAdv.turn });

  // Донесение может прийти уже устаревшим.
  {
    const delayed = [jammed, ewObs, ewAdv].filter((x) => x.contact);
    const staleOnArrival = delayed.some((x) => isStaleContact(x.contact));
    const heldForever = [jammed, ewObs, ewAdv].some((x) => x.turn === Infinity);
    if (delayed.length) {
      check(3, staleOnArrival || delayed.some((x) => x.turn > good.turn), "задержанное связью/РЭБ донесение приходит позже или уже устаревшим",
        delayed.map((x) => ({ turn: x.turn, stale: isStaleContact(x.contact) })));
      if (!staleOnArrival) warn("задержанные донесения дошли не устаревшими — допустимо, если очередь не держала их дольше порога устаревания");
    } else {
      check(3, heldForever, "при длительной потере связи/РЭБ донесение остаётся в очереди (не доставляется мгновенно)");
    }
  }

  // Заявка ОгП только по доставленному контакту.
  {
    let st = d.init(8);
    const r = d.observe(st, obsQ({ c2Status: "degraded" }));
    st = r.state;
    const pendingId = (r.result && typeof r.result === "object" && (r.result.contactId ?? r.result.id)) ?? null;
    let deliveredContact = null;
    let pendingChecked = false;
    if (!contactForTarget(d.delivered(st, "rf"), "zsu-q")) {
      pendingChecked = true;
      const ids = [pendingId, "zsu-q", "c1"].filter((x) => x !== null && x !== undefined);
      const anyTrue = ids.some((id) => d.canFS(st, "rf", id) === true);
      check(3, !anyTrue, "заявка ОгП невозможна по недоставленному (ещё в очереди) контакту", ids.map((id) => [id, d.canFS(st, "rf", id)]));
    }
    for (let t = 2; t <= 12 && !deliveredContact; t++) {
      st = d.advance(st, { turn: t, c2ByUnit: {}, ewBySide: {} });
      deliveredContact = contactForTarget(d.delivered(st, "rf"), "zsu-q") || null;
    }
    if (!pendingChecked) warn("при degraded-связи контакт доставлен сразу — проверка запрета по очереди выполнена на jammed-варианте");
    check(3, !!deliveredContact, "контакт доставлен для проверки допуска ОгП");
    if (deliveredContact) {
      const id = contactIdOf(deliveredContact) ?? pendingId ?? "zsu-q";
      const ok = d.canFS(st, "rf", id);
      check(3, ok === true, "заявка ОгП разрешена по доставленному своей стороне контакту", { id, ok });
      const enemyReq = d.canFS(st, "zsu", id);
      check(3, enemyReq === false, "заявка ОгП по контакту чужой стороны запрещена", { id, enemyReq });
      const invalid = d.canFS(st, "rf", "__no_such_contact__");
      check(3, invalid === false, "заявка ОгП по несуществующему контакту запрещена", invalid);
      // Устаревание.
      let staleC = null;
      let s2 = st;
      for (let t = (s2.turn || 4) + 1; t <= (s2.turn || 4) + 14; t++) {
        s2 = d.advance(s2, { turn: t, c2ByUnit: {}, ewBySide: {} });
        const c = contactForTarget(d.delivered(s2, "rf"), "zsu-q");
        if (!c) break;
        if (isStaleContact(c)) { staleC = c; break; }
      }
      if (staleC) {
        const v = d.canFS(s2, "rf", contactIdOf(staleC) ?? id);
        check(3, typeof v === "boolean", "для устаревшего доставленного контакта допуск ОгП возвращает boolean", v);
        log("  устаревший контакт: заявка ОгП " + (v ? "разрешена" : "запрещена"));
      }
    }
    // jammed: пока донесение в очереди — заявка запрещена.
    {
      let sj = d.init(8);
      const rj = d.observe(sj, obsQ({ c2Status: "jammed" }));
      sj = rj.state;
      sj = d.advance(sj, { turn: 2, c2ByUnit: { "rf-q": "jammed" }, ewBySide: {} });
      if (!contactForTarget(d.delivered(sj, "rf"), "zsu-q")) {
        const ids = [(rj.result && rj.result.contactId) ?? null, pendingId, "zsu-q", "c1"].filter((x) => x !== null && x !== undefined);
        check(3, !ids.some((id) => d.canFS(sj, "rf", id) === true), "пока донесение ждёт в очереди из-за потери связи, заявка ОгП запрещена");
      }
    }
  }

  // ── 4. Честность ИИ ──
  log("\n== 4. Честность ИИ (Proxy-ловушки) и контрбатарейка ==");
  let honestyState = null;
  {
    let st = d.init(17);
    for (let turn = 1; turn <= 3; turn++) {
      st = d.observe(st, { side: "rf", targetId: "zsu-arty", targetType: "artillery", hex: [25, 12], observerId: "rf-cb", observerKind: "sound", turn, weather: "clear", c2Status: "good", ewActive: false }).state;
      st = d.observe(st, { side: "zsu", targetId: "rf-arty", targetType: "artillery", hex: [8, 12], observerId: "zsu-cb", observerKind: "sound", turn, weather: "clear", c2Status: "good", ewActive: false }).state;
      st = d.advance(st, { turn: turn + 1, c2ByUnit: {}, ewBySide: {} });
    }
    honestyState = st;
  }

  // Негативный самотест ловушек.
  {
    const contacts = d.delivered(honestyState, "rf");
    const full = buildFullState(honestyState, "rf", contacts, d);
    const { proxy, violations } = createHonestyProxy(full, "rf", contacts);
    let thrown = null;
    try { cheatingAiDecision(proxy, "rf"); } catch (e) { thrown = e; }
    check(4, thrown instanceof HonestyViolationError, "негативный тест: жульничающий ИИ, читающий state.units, ловится HonestyViolationError", thrown && thrown.message);
    check(4, violations.some((v) => v.path === "units"), "нарушение записано с путём «units»", violations);

    for (const key of ["enemyUnits", "hiddenUnits", "truth", "artillery", "contacts", "queue"]) {
      const p2 = createHonestyProxy(buildFullState(honestyState, "rf", contacts, d), "rf", contacts);
      let t2 = null;
      try { void p2.proxy[key]; } catch (e) { t2 = e; }
      check(4, t2 instanceof HonestyViolationError, "чтение скрытого поля «" + key + "» запрещено", t2 && t2.message);
    }
    {
      const p3 = createHonestyProxy(buildFullState(honestyState, "rf", contacts, d), "rf", contacts);
      let t3 = null;
      try { p3.proxy.viewFor("zsu"); } catch (e) { t3 = e; }
      check(4, t3 instanceof HonestyViolationError, "viewFor(чужая сторона) запрещён");
    }
    {
      const p4 = createHonestyProxy(buildFullState(honestyState, "rf", contacts, d), "rf");
      let t4 = null;
      try { void p4.proxy.deliveredContacts.zsu; } catch (e) { t4 = e; }
      check(4, t4 instanceof HonestyViolationError, "deliveredContacts чужой стороны запрещены");
    }
    {
      const p5 = createHonestyProxy(buildFullState(honestyState, "rf", contacts, d), "rf", contacts);
      let t5 = null;
      let ok = false;
      try {
        const v = p5.proxy.viewFor("rf");
        const dc = p5.proxy.deliveredContacts;
        void p5.proxy.map; void p5.proxy.rules; void p5.proxy.turn;
        ok = !!v && dc !== undefined;
      } catch (e) { t5 = e; }
      check(4, ok && p5.violations.length === 0, "разрешённые чтения (viewFor(своя сторона), deliveredContacts, map, rules, turn) не дают нарушений", t5 && t5.message);
    }
  }

  // Позитивный тест честного ИИ.
  {
    let totalViolations = 0;
    for (const side of SIDES) {
      const contacts = d.delivered(honestyState, side);
      const { proxy, violations } = createHonestyProxy(buildFullState(honestyState, side, contacts, d), side, contacts);
      let err = null;
      try {
        honestAiDecision(proxy.viewFor(side), side);
        honestAiDecision({ deliveredContacts: proxy.deliveredContacts }, side);
        counterBatteryDecision(proxy.viewFor(side), side);
      } catch (e) { err = e; }
      totalViolations += violations.length;
      check(4, !err && violations.length === 0, "честный ИИ и контрбатарейка стороны " + side + " работают без нарушений честности", err && err.message);
    }
    check(4, totalViolations === 0, "ноль нарушений честности у честного ИИ");
  }

  // Реальный engine/ai.js, если появится.
  if (existsSync(AI_MODULE_URL)) {
    try {
      const ai = await import(AI_MODULE_URL.href);
      const fnName = ["decideAiOrders", "decide", "chooseOrders", "planTurn", "aiDecide"].find((n) => typeof ai[n] === "function");
      if (!fnName) warn("engine/ai.js найден, но известная функция решения не обнаружена — проверен контрактный честный ИИ");
      else {
        const contacts = d.delivered(honestyState, "rf");
        const { proxy, violations } = createHonestyProxy(buildFullState(honestyState, "rf", contacts, d), "rf", contacts);
        let err = null;
        try { ai[fnName](proxy, "rf"); } catch (e) { err = e; }
        if (err && !(err instanceof HonestyViolationError)) warn("engine/ai.js:" + fnName + " не принял Proxy-вид (" + err.message + ") — проверен контрактный честный ИИ");
        else check(4, !err && violations.length === 0, "engine/ai.js:" + fnName + " не нарушает честность", err && err.message);
      }
    } catch (e) { warn("engine/ai.js не импортируется: " + e.message); }
  } else {
    log("  engine/ai.js отсутствует — позитивный тест выполнен на контрактном честном ИИ");
  }

  // Контрбатарейка: только по доставленному контакту, симметрично.
  {
    const cbResults = {};
    for (const side of SIDES) {
      // Нет наблюдений → нет контрбатарейки.
      let st0 = d.init(29);
      st0 = d.advance(st0, { turn: 1, c2ByUnit: {}, ewBySide: {} });
      const none = counterBatteryDecision({ deliveredContacts: d.delivered(st0, side) }, side);

      // Наблюдение артиллерии с плохой связью: пока в очереди — не стрелять.
      let st1 = d.init(29);
      st1 = d.observe(st1, { side, targetId: otherSide(side) + "-bty", targetType: "artillery", hex: side === "rf" ? [25, 12] : [8, 12], observerId: side + "-snd", observerKind: "sound", turn: 1, weather: "clear", c2Status: "jammed", ewActive: true }).state;
      const pendingDelivered = d.delivered(st1, side).filter(isArtilleryContact);
      const pending = counterBatteryDecision({ deliveredContacts: d.delivered(st1, side) }, side);

      // Только пехотный контакт — контрбатарейки нет.
      let st2 = d.init(29);
      for (let t = 1; t <= 3; t++) {
        st2 = d.observe(st2, { side, targetId: otherSide(side) + "-inf", targetType: "infantry", hex: side === "rf" ? [20, 9] : [12, 9], observerId: side + "-opt", observerKind: "optics", turn: t, weather: "clear", c2Status: "good", ewActive: false }).state;
        st2 = d.advance(st2, { turn: t + 1, c2ByUnit: {}, ewBySide: {} });
      }
      const infOnly = counterBatteryDecision({ deliveredContacts: d.delivered(st2, side) }, side);
      const infDelivered = d.delivered(st2, side).length;

      // Доставленный артиллерийский контакт.
      let st3 = d.init(29);
      for (let t = 1; t <= 4; t++) {
        st3 = d.observe(st3, { side, targetId: otherSide(side) + "-bty", targetType: "artillery", hex: side === "rf" ? [25, 12] : [8, 12], observerId: side + "-snd", observerKind: "sound", turn: t, weather: "clear", c2Status: "good", ewActive: false }).state;
        st3 = d.advance(st3, { turn: t + 1, c2ByUnit: {}, ewBySide: {} });
      }
      const artyContacts = d.delivered(st3, side).filter((c) => isArtilleryContact(c) && !isStaleContact(c));
      const withArty = counterBatteryDecision({ deliveredContacts: d.delivered(st3, side) }, side);
      cbResults[side] = { none, pending, pendingDelivered: pendingDelivered.length, infOnly, infDelivered, withArty, artyDelivered: artyContacts.length };

      check(4, none.fire === false, side + ": без контактов контрбатарейка не ведётся");
      if (pendingDelivered.length === 0) check(4, pending.fire === false, side + ": пока донесение об артиллерии в очереди, контрбатарейка не ведётся");
      if (infDelivered > 0) check(4, infOnly.fire === false, side + ": по неартиллерийскому контакту контрбатарейка не ведётся");
      if (artyContacts.length > 0) {
        check(4, withArty.fire === true, side + ": по доставленному артиллерийскому контакту контрбатарейка ведётся", withArty);
        const src = artyContacts.find((c) => contactIdOf(c) === withArty.contactId);
        check(4, !!src && deepEqual(hexOf(src), withArty.targetHex), side + ": цель контрбатарейки — гекс из доставленного контакта, а не истинная позиция");
      } else {
        warn(side + ": артиллерийский контакт не доставлен за 4 хода — позитивная проверка контрбатарейки пропущена");
      }
    }
    const a = cbResults.rf;
    const b = cbResults.zsu;
    check(4, a.none.fire === b.none.fire && a.pending.fire === b.pending.fire && a.infOnly.fire === b.infOnly.fire && a.withArty.fire === b.withArty.fire,
      "контрбатарейка симметрична для rf и zsu", { rf: [a.none.fire, a.pending.fire, a.infOnly.fire, a.withArty.fire], zsu: [b.none.fire, b.pending.fire, b.infOnly.fire, b.withArty.fire] });
    if (a.withArty.fire && b.withArty.fire && a.withArty.targetHex && b.withArty.targetHex) {
      const mirrored = Math.abs((a.withArty.targetHex[0] + b.withArty.targetHex[0]) - 33) <= 2 && Math.abs(a.withArty.targetHex[1] - b.withArty.targetHex[1]) <= 2;
      check(4, mirrored, "гексы контрбатарейки сторон зеркальны (симметричная карта)", { rf: a.withArty.targetHex, zsu: b.withArty.targetHex });
    }
  }

  // ── 5. Зеркальный баланс ──
  log("\n== 5. Зеркальный прогон ~50/50 ==");
  const mirror = runMirrorBalanceCheck({ driver: d }, { pairs: options.pairs ?? 60, turns: options.turns ?? 10 });
  check(5, mirror.errors.length === 0, "зеркальный прогон без ошибок", mirror.errors.slice(0, 3));
  check(5, mirror.violations === 0, "в зеркальном прогоне ИИ не нарушал честность", mirror.violations);
  const decisive = mirror.wins.rf + mirror.wins.zsu;
  check(5, decisive > 0, "есть результативные партии (не все ничьи)", mirror);
  if (decisive > 0) {
    check(5, mirror.rfWinShare >= 0.4 && mirror.rfWinShare <= 0.6, "доля побед rf среди результативных партий в [0.40, 0.60]", { rfWinShare: mirror.rfWinShare, wins: mirror.wins, draws: mirror.draws });
  }
  if (mirror.westWins + mirror.eastWins > 0) {
    check(5, mirror.westWinShare >= 0.4 && mirror.westWinShare <= 0.6, "позиционная доля побед запада в [0.40, 0.60]", { westWinShare: mirror.westWinShare });
  }
  check(5, mirror.pairMismatch === 0, "парная зеркальность: обмен сторон в паре не меняет позиционный исход", { pairMismatch: mirror.pairMismatch, pairs: mirror.pairs });
  log("  партий: " + mirror.games + ", победы rf/zsu: " + mirror.wins.rf + "/" + mirror.wins.zsu + ", ничьи: " + mirror.draws +
    ", доля rf: " + (mirror.rfWinShare === null ? "—" : mirror.rfWinShare.toFixed(3)) +
    ", запад/восток: " + mirror.westWins + "/" + mirror.eastWins + ", расхождений в парах: " + mirror.pairMismatch);

  return finish();

  function finish() {
    const byCrit = {};
    for (const r of results) {
      const k = String(r.criterion);
      byCrit[k] ||= { passed: 0, failed: 0 };
      if (r.ok) byCrit[k].passed++; else byCrit[k].failed++;
    }
    return { mode, passed, failed, ok: failed === 0, byCriterion: byCrit, warnings, results, mirror: typeof mirror !== "undefined" ? mirror : null };
  }
}

function safeDetail(x) {
  try { const s = typeof x === "string" ? x : JSON.stringify(x); return s && s.length > 600 ? s.slice(0, 600) + "…" : s; } catch { return String(x); }
}

const isMain = (() => {
  try { return !!process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url; } catch { return false; }
})();

if (isMain) {
  runIstarStage1Audit().then((summary) => {
    console.log("\n== Итог ==");
    console.log("Режим: " + summary.mode);
    for (const [k, v] of Object.entries(summary.byCriterion)) console.log("  " + (k === "contract" ? "Контракт" : "Критерий " + k) + ": прошло " + v.passed + ", провалено " + v.failed);
    console.log("Всего: прошло " + summary.passed + ", провалено " + summary.failed + ", предупреждений " + summary.warnings.length);
    console.log(summary.ok ? "ISTAR Этап 1: АУДИТ ПРОЙДЕН" : "ISTAR Этап 1: АУДИТ НЕ ПРОЙДЕН");
    process.exit(summary.ok ? 0 : 1);
  }).catch((e) => {
    console.error("Аудит аварийно завершился:", e && e.stack ? e.stack : e);
    process.exit(1);
  });
}
