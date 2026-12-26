// Фазовые приказы батальона (OPORD в модуле планирования) и очередь приказов отряда наперёд (FRAGO в бою).
// Чистый ES-модуль без DOM. Все функции чистые: входные объекты не изменяются, возвращаются новые копии.
// Правила одинаковы для обеих сторон (zsu / rf). Тактический уровень батальон — рота — взвод.
//
// Координаты — как во всём движке: смещённые координаты гексов odd-q { x: col, y: row }
// (см. engine/hex.js). Расстояния (радиус прибытия, радиус контакта, рубеж фазы) считаются
// в шагах гекс-сетки (hexGridDist).
//
// Выдаваемые приказы совместимы с движком (engine/game.js, planOrder):
//   move    -> { type: "move", to: [x, y], path: [], mode?, onContact? }
//   defend  -> { type: "dig" } (если step.dig === true) или { type: "hold", path: [] }
//   observe -> { type: "observe", azimuth, width } (если задан азимут/цель) или { type: "hold", path: [], observe: true }
//   fire_support_wait -> { type: "hold", path: [], waitJfs: true } (движок не знает "wait_jfs", поэтому ожидание = удержание)
//   shuttle -> { type: "move", to: [x, y], path: [], shuttleLeg, shuttleRole }

import { hexGridDist } from "./hex.js";

export const ORDER_QUEUE_SCHEMA = "frago-order-queue-v1";
export const MAX_PHASES = 3;

export const PHASE_TRIGGERS = Object.freeze({
  TURN: "turn",
  REACH_HEX: "reach_hex",
  CONTACT: "contact",
  MANUAL: "manual",
});

export const QUEUE_STEP_TYPES = Object.freeze({
  MOVE: "move",
  DEFEND: "defend",
  OBSERVE: "observe",
  FIRE_SUPPORT_WAIT: "fire_support_wait",
  SHUTTLE: "shuttle",
});

export const QUEUE_STATUSES = Object.freeze({
  IDLE: "idle",
  ACTIVE: "active",
  PAUSED: "paused",
  COMPLETED: "completed",
});

export const INTERRUPT_REASONS = Object.freeze({
  UNEXPECTED_CONTACT: "unexpected_contact",
  HEAVY_CASUALTIES: "heavy_casualties",
  COMMS_LOSS: "comms_loss",
  MANUAL: "manual",
});

export const PHASE_STATUSES = Object.freeze({
  PENDING: "pending",
  ACTIVE: "active",
  COMPLETED: "completed",
});

export const SHUTTLE_ROLES = Object.freeze({ SUPPLY: "supply", CASEVAC: "casevac", BOTH: "both" });
export const SHUTTLE_LEGS = Object.freeze({ TO_B: "to_b", TO_A: "to_a" });

/** Допущения первой версии по прерыванию очереди (одинаковы для обеих сторон). */
export const DEFAULT_INTERRUPT_POLICY = Object.freeze({
  unexpectedContact: true,
  contactRadiusHex: 2,
  heavyCasualties: true,
  turnLossShare: 0.25,
  remainingShare: 0.5,
  commsLoss: true,
});

const SIDES = Object.freeze(["zsu", "rf"]);
const STEP_TYPES = Object.freeze(Object.values(QUEUE_STEP_TYPES));
const TRIGGER_TYPES = Object.freeze(Object.values(PHASE_TRIGGERS));
const MAX_CHAIN_STEPS = 32; // защита от бесконечного цикла при мгновенном завершении шагов

const CONTACT_EVENT_TYPES = Object.freeze([
  "contact", "enemycontact", "enemy_contact", "contactreaction", "contact_reaction",
  "spotted", "underfire", "under_fire", "ambush", "engaged",
]);
const COMMS_EVENT_TYPES = Object.freeze([
  "commsloss", "comms_loss", "commslost", "comms_lost", "lossofcomms", "loss_of_comms",
  "commsjammed", "comms_jammed", "jammed", "linklost", "link_lost",
]);
const FIRE_SUPPORT_DONE_TYPES = Object.freeze([
  "jfs_completed", "jfscompleted", "fire_support_resolved", "firesupportresolved",
  "jfs_resolved", "jfsresolved", "fire_support_completed", "firesupportcompleted",
  "jfs_mission_completed", "jfsmissioncompleted",
]);
const LOSS_EVENT_TYPES = Object.freeze(["losses", "casualties", "loss"]);

const REASON_RU = Object.freeze({
  unexpected_contact: "неожиданный контакт с противником",
  heavy_casualties: "тяжёлые потери",
  comms_loss: "обрыв связи",
  manual: "решение командира",
});

const STEP_RU = Object.freeze({
  move: "движение",
  defend: "оборона / закрепление",
  observe: "наблюдение",
  fire_support_wait: "ожидание огневой поддержки",
  shuttle: "челночный маршрут",
});

// ---------------------------------------------------------------------------
// Вспомогательные функции
// ---------------------------------------------------------------------------

function clone(v) {
  return v == null ? v : JSON.parse(JSON.stringify(v));
}

function isInt(n) {
  return typeof n === "number" && Number.isInteger(n);
}

function isFiniteNum(n) {
  return typeof n === "number" && Number.isFinite(n);
}

function toNum(v) {
  if (typeof v === "string" && v.trim() !== "") return Number(v);
  return v;
}

function isPlainObject(v) {
  return v != null && typeof v === "object" && !Array.isArray(v);
}

/**
 * Приводит точку к { x, y }. Принимает { x, y }, { q, r } (псевдонимы col/row), { col, row }, [x, y].
 * @returns {{x:number,y:number}|null}
 */
export function normalizePoint(p) {
  if (p == null) return null;
  let x, y;
  if (Array.isArray(p)) {
    [x, y] = p;
  } else if (typeof p === "object") {
    x = p.x ?? p.col ?? p.q;
    y = p.y ?? p.row ?? p.r;
  } else {
    return null;
  }
  x = toNum(x);
  y = toNum(y);
  if (!isInt(x) || !isInt(y)) return null;
  return { x, y };
}

function dist(a, b) {
  return hexGridDist(a.x, a.y, b.x, b.y);
}

function normSide(s) {
  if (s == null) return null;
  const v = String(s).toLowerCase();
  return SIDES.includes(v) ? v : null;
}

function otherSide(side) {
  if (side === "zsu") return "rf";
  if (side === "rf") return "zsu";
  return null;
}

function normTurn(t, fallback = null) {
  const n = toNum(t);
  return isFiniteNum(n) ? n : fallback;
}

function unitIdOf(view) {
  if (!view || typeof view !== "object") return null;
  const id = view.id ?? view.unitId;
  return id != null ? String(id) : null;
}

function unitPos(view) {
  if (!view || typeof view !== "object") return null;
  return normalizePoint(view) || normalizePoint(view.position) || normalizePoint(view.pos) || normalizePoint(view.at);
}

function evType(ev) {
  return String((ev && (ev.type ?? ev.kind ?? ev.event)) ?? "").toLowerCase();
}

function evData(ev) {
  return ev && isPlainObject(ev.data) ? ev.data : {};
}

function eventList(events) {
  if (!events) return [];
  if (Array.isArray(events)) return events.filter((e) => e && typeof e === "object");
  if (Array.isArray(events.events)) return events.events.filter((e) => e && typeof e === "object");
  return [];
}

function policyOf(src) {
  const p = (src && isPlainObject(src.interruptPolicy) ? src.interruptPolicy : null) || {};
  const out = Object.assign({}, DEFAULT_INTERRUPT_POLICY);
  for (const k of Object.keys(DEFAULT_INTERRUPT_POLICY)) {
    if (p[k] === undefined) continue;
    if (typeof DEFAULT_INTERRUPT_POLICY[k] === "boolean") out[k] = p[k] !== false;
    else {
      const n = toNum(p[k]);
      if (isFiniteNum(n) && n >= 0) out[k] = n;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Нормализация шагов очереди
// ---------------------------------------------------------------------------

function normalizeStepType(t) {
  if (t == null) return null;
  const v = String(t).trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (STEP_TYPES.includes(v)) return v;
  if (v === "hold" || v === "dig") return "defend";
  if (v === "recon" || v === "watch") return "observe";
  if (v === "wait_jfs" || v === "jfs_wait" || v === "firesupportwait") return "fire_support_wait";
  if (v === "shuttle_route" || v === "shuttlerun") return "shuttle";
  return null;
}

function normalizeRole(r) {
  if (r == null) return "supply";
  const v = String(r).trim().toLowerCase();
  if (["supply", "vmto", "вмто", "logistics", "resupply"].includes(v)) return "supply";
  if (["casevac", "evac", "medevac", "эвакуация"].includes(v)) return "casevac";
  if (["both", "supply_casevac", "all"].includes(v)) return "both";
  return null;
}

function normalizeLeg(l) {
  if (l == null) return "to_b";
  const v = String(l).trim().toLowerCase();
  if (["to_b", "tob", "b", "a_to_b", "outbound"].includes(v)) return "to_b";
  if (["to_a", "toa", "a", "b_to_a", "return"].includes(v)) return "to_a";
  return null;
}

function nonNegIntOrNull(v) {
  if (v == null) return { ok: true, value: null };
  const n = toNum(v);
  if (!isInt(n) || n < 0) return { ok: false, value: null };
  return { ok: true, value: n };
}

/**
 * Проверяет и нормализует один шаг очереди.
 * @returns {{ok:boolean, step:object|null, error:string|null}}
 */
export function normalizeStep(raw, index = 0) {
  if (!isPlainObject(raw)) return { ok: false, step: null, error: "step_not_object:" + index };
  const type = normalizeStepType(raw.type);
  if (!type) return { ok: false, step: null, error: "invalid_step_type:" + (raw.type ?? "?") + "@" + index };
  const step = clone(raw);
  step.type = type;
  step.id = raw.id != null ? String(raw.id) : "step_" + (index + 1);
  if (raw.note != null) step.note = String(raw.note);

  if (type === "move") {
    const to = normalizePoint(raw.to ?? raw.target ?? raw.destination);
    if (!to) return { ok: false, step: null, error: "move_destination_invalid:" + step.id };
    step.to = to;
    const r = nonNegIntOrNull(raw.radius);
    if (!r.ok) return { ok: false, step: null, error: "invalid_radius:" + step.id };
    step.radius = r.value ?? 0;
    if (raw.mode != null && !["march", "combat"].includes(raw.mode)) return { ok: false, step: null, error: "invalid_move_mode:" + step.id };
  }

  if (type === "defend" || type === "observe") {
    const d = nonNegIntOrNull(raw.durationTurns ?? raw.duration);
    if (!d.ok) return { ok: false, step: null, error: "invalid_duration:" + step.id };
    step.durationTurns = d.value;
    if (type === "defend") step.dig = raw.dig === true;
    if (type === "observe") {
      if (raw.target != null) {
        const t = normalizePoint(raw.target);
        if (!t) return { ok: false, step: null, error: "observe_target_invalid:" + step.id };
        step.target = t;
      }
      if (raw.azimuth != null && !isFiniteNum(toNum(raw.azimuth))) return { ok: false, step: null, error: "invalid_azimuth:" + step.id };
      if (raw.width != null) {
        const w = toNum(raw.width);
        if (!isFiniteNum(w) || w < 1 || w > 360) return { ok: false, step: null, error: "invalid_width:" + step.id };
      }
      step.stopOnContact = raw.stopOnContact === true;
    }
  }

  if (type === "fire_support_wait") {
    if (raw.untilTurn != null) {
      const u = toNum(raw.untilTurn);
      if (!isInt(u) || u < 0) return { ok: false, step: null, error: "invalid_until_turn:" + step.id };
      step.untilTurn = u;
    } else {
      step.untilTurn = null;
    }
    if (raw.missionId != null) step.missionId = String(raw.missionId);
    const mt = nonNegIntOrNull(raw.maxWaitTurns);
    if (!mt.ok) return { ok: false, step: null, error: "invalid_max_wait:" + step.id };
    if (mt.value != null) step.maxWaitTurns = mt.value;
  }

  if (type === "shuttle") {
    const a = normalizePoint(raw.pointA ?? raw.a);
    const b = normalizePoint(raw.pointB ?? raw.b);
    if (!a) return { ok: false, step: null, error: "shuttle_point_a_invalid:" + step.id };
    if (!b) return { ok: false, step: null, error: "shuttle_point_b_invalid:" + step.id };
    if (a.x === b.x && a.y === b.y) return { ok: false, step: null, error: "shuttle_points_equal:" + step.id };
    step.pointA = a;
    step.pointB = b;
    const role = normalizeRole(raw.role);
    if (!role) return { ok: false, step: null, error: "invalid_shuttle_role:" + step.id };
    step.role = role;
    const leg = normalizeLeg(raw.leg);
    if (!leg) return { ok: false, step: null, error: "invalid_shuttle_leg:" + step.id };
    step.leg = leg;
    const infinite = raw.infinite === true || raw.cycles === "infinite" || raw.maxCycles === "infinite";
    step.infinite = infinite;
    if (infinite) {
      step.maxCycles = null;
    } else {
      const c = nonNegIntOrNull(raw.maxCycles ?? raw.cycles);
      if (!c.ok || c.value === 0) return { ok: false, step: null, error: "invalid_shuttle_cycles:" + step.id };
      step.maxCycles = c.value; // null = бесконечно
      if (c.value == null) step.infinite = true;
    }
    const r = nonNegIntOrNull(raw.radius);
    if (!r.ok) return { ok: false, step: null, error: "invalid_radius:" + step.id };
    step.radius = r.value ?? 0;
    step.completedCycles = isInt(raw.completedCycles) && raw.completedCycles >= 0 ? raw.completedCycles : 0;
  }

  step.continueOnContact = raw.continueOnContact === true || raw.allowContact === true;
  step.allowContact = step.continueOnContact;
  step.turnsExecuted = isInt(raw.turnsExecuted) && raw.turnsExecuted >= 0 ? raw.turnsExecuted : 0;
  step.startedTurn = raw.startedTurn ?? null;
  step.completedTurn = raw.completedTurn ?? null;
  step.status = ["pending", "active", "completed"].includes(raw.status) ? raw.status : "pending";
  return { ok: true, step, error: null };
}

function normalizeSteps(steps) {
  if (!Array.isArray(steps)) return { ok: false, steps: [], error: "steps_not_array" };
  const out = [];
  const ids = new Set();
  for (let i = 0; i < steps.length; i++) {
    const r = normalizeStep(steps[i], i);
    if (!r.ok) return { ok: false, steps: [], error: r.error };
    let id = r.step.id;
    if (ids.has(id)) {
      let n = 2;
      while (ids.has(id + "_" + n)) n++;
      id = id + "_" + n;
      r.step.id = id;
    }
    ids.add(id);
    out.push(r.step);
  }
  return { ok: true, steps: out, error: null };
}

// ---------------------------------------------------------------------------
// Очередь одного отряда
// ---------------------------------------------------------------------------

function emptyQueue(unitId, side = null) {
  return {
    unitId: unitId != null ? String(unitId) : null,
    side: normSide(side),
    status: QUEUE_STATUSES.IDLE,
    steps: [],
    currentIndex: 0,
    source: null,          // "phase" | "frago"
    phaseId: null,
    override: false,       // активное уточнение FRAGO в бою
    locked: false,         // не заменять приказами следующей фазы
    pauseReason: null,
    pausedTurn: null,
    startedTurn: null,
    completedTurn: null,
    lastStepTurn: null,
    history: [],
  };
}

function ensureQueueShape(q, unitId, side) {
  const out = Object.assign(emptyQueue(unitId, side), clone(q) || {});
  if (out.unitId == null && unitId != null) out.unitId = String(unitId);
  out.steps = Array.isArray(out.steps) ? out.steps : [];
  if (!isInt(out.currentIndex) || out.currentIndex < 0) out.currentIndex = 0;
  out.history = Array.isArray(out.history) ? out.history : [];
  if (!Object.values(QUEUE_STATUSES).includes(out.status)) out.status = out.steps.length ? QUEUE_STATUSES.ACTIVE : QUEUE_STATUSES.IDLE;
  return out;
}

function isPlanLike(s) {
  return isPlainObject(s) && (Array.isArray(s.phases) || (isPlainObject(s.queues) && !Array.isArray(s.steps)));
}

function isContainer(s) {
  return isPlanLike(s);
}

/**
 * Создаёт контейнер очередей приказов (без фазового плана) — удобно для FRAGO в бою.
 * @param {{side?: "zsu"|"rf", queues?: object, interruptPolicy?: object}} [opts]
 */
export function createOrderQueueState(opts = {}) {
  const o = opts || {};
  const st = {
    schema: ORDER_QUEUE_SCHEMA,
    kind: "order_queue_state",
    side: normSide(o.side),
    queues: {},
    notifications: [],
    interruptPolicy: policyOf(o),
  };
  if (isPlainObject(o.queues)) {
    for (const [uid, q] of Object.entries(o.queues)) st.queues[uid] = ensureQueueShape(q, uid, st.side);
  }
  return st;
}

// ---------------------------------------------------------------------------
// Фазовый план
// ---------------------------------------------------------------------------

function normalizeTrigger(raw, index) {
  const warnings = [];
  let t = raw;
  if (typeof raw === "string") t = { type: raw };
  if (!isPlainObject(t)) t = index === 0 ? { type: "turn", turn: 1 } : { type: "manual" };
  const type = t.type != null ? String(t.type).trim().toLowerCase() : (index === 0 ? "turn" : "manual");
  const out = {
    type,
    turn: null,
    unitId: t.unitId != null ? String(t.unitId) : null,
    target: null,
    radius: 0,
  };
  if (t.turn != null) out.turn = toNum(t.turn);
  if (type === "turn" && out.turn == null && index === 0) out.turn = 1;
  const tgt = normalizePoint(t.target ?? t.hex ?? t.to);
  if (tgt) out.target = tgt;
  if (t.radius != null) {
    const r = toNum(t.radius);
    out.radius = isInt(r) && r >= 0 ? r : t.radius;
  }
  if (t.labelRu != null) out.labelRu = String(t.labelRu);
  return { trigger: out, warnings };
}

function normalizePhase(raw, index) {
  const p = isPlainObject(raw) ? raw : {};
  const { trigger } = normalizeTrigger(p.trigger, index);
  const phase = {
    id: p.id != null ? String(p.id) : "phase_" + (index + 1),
    index,
    nameRu: p.nameRu != null ? String(p.nameRu) : (p.titleRu != null ? String(p.titleRu) : "Фаза " + (index + 1)),
    intentRu: p.intentRu != null ? String(p.intentRu) : "",
    trigger,
    unitOrders: {},
    status: index === 0 ? PHASE_STATUSES.ACTIVE : PHASE_STATUSES.PENDING,
    startedTurn: index === 0 ? (p.startedTurn ?? null) : null,
    completedTurn: null,
  };
  if (p.noteRu != null) phase.noteRu = String(p.noteRu);
  return { phase, rawOrders: isPlainObject(p.unitOrders) ? p.unitOrders : {} };
}

function loadQueueFromPhase(plan, phase, unitId, turn) {
  const steps = phase.unitOrders[unitId];
  const q = emptyQueue(unitId, plan.side);
  if (Array.isArray(steps) && steps.length) {
    q.steps = clone(steps).map((s) => Object.assign(s, { turnsExecuted: 0, startedTurn: null, completedTurn: null, status: "pending" }));
    for (const s of q.steps) if (s.type === "shuttle") { s.completedCycles = 0; }
    q.status = QUEUE_STATUSES.ACTIVE;
  }
  q.source = "phase";
  q.phaseId = phase.id;
  q.override = false;
  q.startedTurn = turn ?? null;
  return q;
}

/**
 * Создаёт фазовый план батальона (1–3 фазы).
 * Принимает либо параметры { side, phases, ... }, либо целиком шаблон/план с полем phases
 * (или вложенным plan.phases, как в data/planning/phased_orders_template.json).
 * Первая фаза сразу активна, её приказы загружаются в очереди отрядов.
 * Лишние фазы (сверх 3) не отбрасываются молча: они сохраняются и помечаются в warnings,
 * а validatePhasedPlan вернёт ошибку phase_limit_exceeded.
 * @returns {object} план
 */
export function createPhasedPlan(opts = {}) {
  let o = opts || {};
  if (isPlainObject(o.plan) && Array.isArray(o.plan.phases)) {
    o = Object.assign({}, o.plan, { side: o.side ?? o.plan.side, startTurn: o.startTurn ?? o.plan.startTurn });
  }
  const warnings = [];
  const rawPhases = Array.isArray(o.phases) && o.phases.length ? o.phases : [{}];
  const startTurn = normTurn(o.startTurn, 1);
  const plan = {
    schema: ORDER_QUEUE_SCHEMA,
    kind: "phased_plan",
    id: o.id != null ? String(o.id) : null,
    side: normSide(o.side),
    nameRu: o.nameRu != null ? String(o.nameRu) : (o.titleRu != null ? String(o.titleRu) : "Фазовый план батальона"),
    maxPhases: MAX_PHASES,
    phases: [],
    activePhaseIndex: 0,
    queues: {},
    notifications: [],
    interruptPolicy: policyOf(o),
    warnings: [],
  };
  rawPhases.forEach((rp, i) => {
    const { phase, rawOrders } = normalizePhase(rp, i);
    if (i === 0) phase.startedTurn = phase.startedTurn ?? startTurn;
    for (const [uid, steps] of Object.entries(rawOrders)) {
      const n = normalizeSteps(Array.isArray(steps) ? steps : (steps && steps.steps));
      if (n.ok) phase.unitOrders[uid] = n.steps;
      else warnings.push("phase " + phase.id + " unit " + uid + ": " + n.error);
    }
    plan.phases.push(phase);
  });
  if (plan.phases.length > MAX_PHASES) warnings.push("phase_limit_exceeded:" + plan.phases.length);
  const first = plan.phases[0];
  for (const uid of Object.keys(first.unitOrders)) plan.queues[uid] = loadQueueFromPhase(plan, first, uid, startTurn);
  plan.warnings = warnings;
  return plan;
}

function ensurePlanShape(plan) {
  const p = clone(plan) || {};
  p.schema = p.schema || ORDER_QUEUE_SCHEMA;
  p.phases = Array.isArray(p.phases) ? p.phases : [];
  p.queues = isPlainObject(p.queues) ? p.queues : {};
  p.notifications = Array.isArray(p.notifications) ? p.notifications : [];
  if (!isInt(p.activePhaseIndex) || p.activePhaseIndex < 0) p.activePhaseIndex = 0;
  for (const ph of p.phases) if (ph && !isPlainObject(ph.unitOrders)) ph.unitOrders = {};
  return p;
}

function findPhaseIndex(plan, phaseIdOrIndex) {
  if (isInt(phaseIdOrIndex)) return phaseIdOrIndex >= 0 && phaseIdOrIndex < plan.phases.length ? phaseIdOrIndex : -1;
  if (typeof phaseIdOrIndex === "string") {
    const byId = plan.phases.findIndex((ph) => ph && ph.id === phaseIdOrIndex);
    if (byId >= 0) return byId;
    if (/^\d+$/.test(phaseIdOrIndex)) {
      const i = Number(phaseIdOrIndex);
      if (i >= 0 && i < plan.phases.length) return i;
    }
  }
  return -1;
}

/**
 * Задаёт цепочку шагов отряда в указанной фазе.
 * Если фаза сейчас активна и у отряда нет активного уточнения FRAGO (override) и очередь не заблокирована,
 * очередь отряда синхронизируется с новыми приказами фазы.
 * @returns {{ok:boolean, plan:object, phase:object|null, synced:boolean, error:string|null}}
 */
export function setUnitPhaseOrders(plan, phaseIdOrIndex, unitId, steps, opts = {}) {
  const p = ensurePlanShape(plan);
  if (unitId == null || String(unitId) === "") return { ok: false, plan: p, phase: null, synced: false, error: "unit_id_required" };
  const uid = String(unitId);
  const pi = findPhaseIndex(p, phaseIdOrIndex);
  if (pi < 0) return { ok: false, plan: p, phase: null, synced: false, error: "phase_not_found:" + phaseIdOrIndex };
  const n = normalizeSteps(steps);
  if (!n.ok) return { ok: false, plan: p, phase: clone(p.phases[pi]), synced: false, error: n.error };
  const phase = p.phases[pi];
  phase.unitOrders[uid] = n.steps;
  let synced = false;
  const isActive = pi === p.activePhaseIndex && phase.status === PHASE_STATUSES.ACTIVE;
  if (isActive && opts.sync !== false) {
    const q = p.queues[uid];
    const fragoActive = q && q.override && (q.status === QUEUE_STATUSES.ACTIVE || q.status === QUEUE_STATUSES.PAUSED);
    if (!(q && q.locked) && !fragoActive) {
      p.queues[uid] = loadQueueFromPhase(p, phase, uid, opts.turn ?? phase.startedTurn ?? null);
      synced = true;
    }
  }
  return { ok: true, plan: p, phase: clone(phase), synced, error: null };
}

// ---------------------------------------------------------------------------
// FRAGO: очередь приказов наперёд
// ---------------------------------------------------------------------------

function applyEnqueue(q, unitId, steps, opts, side) {
  const queue = ensureQueueShape(q, unitId, side);
  const mode = opts.mode === "append" ? "append" : "replace";
  const n = normalizeSteps(steps);
  if (!n.ok) return { ok: false, queue, error: n.error };
  if (!n.steps.length && mode === "replace") return { ok: false, queue, error: "steps_empty" };
  if (mode === "append" && queue.steps.length && queue.status !== QUEUE_STATUSES.COMPLETED) {
    queue.steps = queue.steps.concat(n.steps);
    if (queue.status === QUEUE_STATUSES.IDLE) queue.status = QUEUE_STATUSES.ACTIVE;
    if (queue.currentIndex >= queue.steps.length - n.steps.length && queue.status === QUEUE_STATUSES.COMPLETED) {
      queue.status = QUEUE_STATUSES.ACTIVE;
    }
  } else {
    queue.steps = n.steps;
    queue.currentIndex = 0;
    queue.status = n.steps.length ? QUEUE_STATUSES.ACTIVE : QUEUE_STATUSES.IDLE;
    queue.history = [];
  }
  if (queue.status === QUEUE_STATUSES.PAUSED && (mode === "replace" || opts.resume === true)) {
    queue.status = QUEUE_STATUSES.ACTIVE;
  }
  if (queue.status !== QUEUE_STATUSES.PAUSED) {
    queue.pauseReason = null;
    queue.pausedTurn = null;
  }
  if (mode === "replace") queue.completedTurn = null;
  queue.source = "frago";
  queue.override = true;
  if (opts.locked != null) queue.locked = opts.locked === true;
  if (opts.phaseId != null) queue.phaseId = String(opts.phaseId);
  if (opts.turn != null && queue.startedTurn == null) queue.startedTurn = normTurn(opts.turn);
  if (opts.side != null && normSide(opts.side)) queue.side = normSide(opts.side);
  return { ok: true, queue, error: null };
}

/**
 * Ставит отряду цепочку приказов наперёд (FRAGO в бою).
 * queueState — фазовый план / контейнер с queues, либо очередь одного отряда.
 * opts.mode: "replace" (по умолчанию; снимает паузу) | "append".
 * @returns {{ok:boolean, queueState:object, queue:object|null, error:string|null}}
 */
export function enqueueUnitOrders(queueState, unitId, steps, opts = {}) {
  const o = opts || {};
  if (unitId == null || String(unitId) === "") {
    return { ok: false, queueState: clone(queueState), queue: null, error: "unit_id_required" };
  }
  const uid = String(unitId);
  if (o.mode != null && !["replace", "append"].includes(o.mode)) {
    return { ok: false, queueState: clone(queueState), queue: null, error: "invalid_mode:" + o.mode };
  }
  if (isContainer(queueState) || queueState == null) {
    const st = queueState == null ? createOrderQueueState({ side: o.side }) : clone(queueState);
    if (!isPlainObject(st.queues)) st.queues = {};
    const res = applyEnqueue(st.queues[uid], uid, steps, o, st.side);
    if (!res.ok) return { ok: false, queueState: st, queue: st.queues[uid] ? clone(st.queues[uid]) : null, error: res.error };
    st.queues[uid] = res.queue;
    return { ok: true, queueState: st, queue: clone(res.queue), error: null };
  }
  const res = applyEnqueue(queueState, unitId, steps, o, queueState.side);
  if (!res.ok) return { ok: false, queueState: res.queue, queue: clone(res.queue), error: res.error };
  return { ok: true, queueState: res.queue, queue: clone(res.queue), error: null };
}

function makeInterruptNotification(queue, unitId, reason, turn, side, extra = {}) {
  const step = queue.steps[queue.currentIndex] || null;
  const r = REASON_RU[reason] || reason;
  return {
    id: "order_queue_interrupted_" + unitId + "_" + (turn ?? "x") + "_" + reason,
    type: "order_queue_interrupted",
    severity: "high",
    reason,
    turn: turn ?? null,
    side: side ?? queue.side ?? null,
    unitId,
    stepId: step ? step.id : null,
    stepType: step ? step.type : null,
    phaseId: queue.phaseId ?? null,
    titleRu: "Очередь приказов остановлена: " + (extra.unitNameRu || unitId),
    messageRu: "Отряд " + (extra.unitNameRu || unitId) + ": очередь приказов на паузе — " + r +
      (step ? " (шаг «" + (STEP_RU[step.type] || step.type) + "»)" : "") +
      (turn != null ? ", ход " + turn : "") + ". Требуется решение командира." +
      (extra.detailRu ? " " + extra.detailRu : ""),
  };
}

function pauseQueue(queue, reason, turn) {
  queue.status = QUEUE_STATUSES.PAUSED;
  queue.pauseReason = reason;
  queue.pausedTurn = turn ?? null;
}

function normalizeReason(reason) {
  if (reason == null) return INTERRUPT_REASONS.MANUAL;
  const v = String(reason).trim().toLowerCase();
  return Object.values(INTERRUPT_REASONS).includes(v) ? v : v || INTERRUPT_REASONS.MANUAL;
}

function getQueueRef(state, unitId) {
  if (isContainer(state)) return state.queues && state.queues[unitId] ? state.queues[unitId] : null;
  if (isPlainObject(state)) return state;
  return null;
}

/**
 * Ставит очередь отряда на паузу (по умолчанию — решение командира) с уведомлением.
 * @returns {{ok:boolean, queueState:object, queue:object|null, notifications:object[], error:string|null}}
 */
export function interruptUnitQueue(queueState, unitId, reason = "manual", opts = {}) {
  const st = clone(queueState);
  const uid = unitId != null ? String(unitId) : (isPlainObject(st) && !isContainer(st) ? st.unitId : null);
  if (uid == null) return { ok: false, queueState: st, queue: null, notifications: [], error: "unit_id_required" };
  const q = getQueueRef(st, uid);
  if (!q) return { ok: false, queueState: st, queue: null, notifications: [], error: "queue_not_found:" + uid };
  const queue = ensureQueueShape(q, uid, isContainer(st) ? st.side : q.side);
  if (isContainer(st)) st.queues[uid] = queue; else Object.assign(st, queue);
  const target = isContainer(st) ? st.queues[uid] : st;
  const r = normalizeReason(reason);
  const turn = normTurn(opts.turn);
  pauseQueue(target, r, turn);
  const note = makeInterruptNotification(target, uid, r, turn, opts.side ?? (isContainer(st) ? st.side : target.side), { unitNameRu: opts.unitNameRu });
  const notifications = opts.notify === false ? [] : [note];
  if (isContainer(st) && notifications.length) {
    st.notifications = Array.isArray(st.notifications) ? st.notifications : [];
    st.notifications.push(clone(note));
  }
  return { ok: true, queueState: st, queue: clone(target), notifications, error: null };
}

/**
 * Снимает паузу с очереди отряда (продолжить выполнение с текущего шага).
 * @returns {{ok:boolean, queueState:object, queue:object|null, error:string|null}}
 */
export function resumeUnitQueue(queueState, unitId, turn = null) {
  const st = clone(queueState);
  const uid = unitId != null ? String(unitId) : (isPlainObject(st) && !isContainer(st) ? st.unitId : null);
  if (uid == null) return { ok: false, queueState: st, queue: null, error: "unit_id_required" };
  const q = getQueueRef(st, uid);
  if (!q) return { ok: false, queueState: st, queue: null, error: "queue_not_found:" + uid };
  const queue = ensureQueueShape(q, uid, null);
  if (queue.status === QUEUE_STATUSES.COMPLETED) return { ok: false, queueState: st, queue: clone(queue), error: "queue_completed" };
  queue.status = queue.steps.length && queue.currentIndex < queue.steps.length ? QUEUE_STATUSES.ACTIVE : QUEUE_STATUSES.IDLE;
  queue.resumedTurn = normTurn(turn);
  queue.pauseReason = null;
  queue.pausedTurn = null;
  // После возобновления контакт, уже известный на момент паузы, не считается новым:
  queue.ignoreContactUntilTurn = normTurn(turn);
  if (isContainer(st)) st.queues[uid] = queue;
  else return { ok: true, queueState: queue, queue: clone(queue), error: null };
  return { ok: true, queueState: st, queue: clone(queue), error: null };
}

/**
 * Очищает очередь отряда (статус idle). Снимает уточнение FRAGO.
 * @returns {{ok:boolean, queueState:object, queue:object|null, error:string|null}}
 */
export function clearUnitQueue(queueState, unitId) {
  const st = clone(queueState);
  const uid = unitId != null ? String(unitId) : (isPlainObject(st) && !isContainer(st) ? st.unitId : null);
  if (uid == null) return { ok: false, queueState: st, queue: null, error: "unit_id_required" };
  const prev = getQueueRef(st, uid);
  const queue = emptyQueue(uid, prev ? prev.side : (isContainer(st) ? st.side : null));
  if (prev && prev.phaseId) queue.phaseId = prev.phaseId;
  if (isContainer(st)) {
    if (!isPlainObject(st.queues)) st.queues = {};
    st.queues[uid] = queue;
    return { ok: true, queueState: st, queue: clone(queue), error: null };
  }
  return { ok: true, queueState: queue, queue: clone(queue), error: null };
}

// ---------------------------------------------------------------------------
// Переход между фазами
// ---------------------------------------------------------------------------

function listUnits(context, side) {
  const src = context.units ?? context.unitPositions ?? context.friendlyUnits ?? [];
  let arr = [];
  if (Array.isArray(src)) arr = src;
  else if (isPlainObject(src)) arr = Object.entries(src).map(([id, v]) => (isPlainObject(v) ? Object.assign({ id }, v) : { id }));
  return arr
    .filter((u) => u && typeof u === "object")
    .map((u) => ({ id: unitIdOf(u), side: normSide(u.side), pos: unitPos(u), alive: u.alive !== false }))
    .filter((u) => u.pos && u.alive && (side == null || u.side == null || u.side === side));
}

function contactSideOf(c) {
  return normSide(c && (c.observerSide ?? c.side ?? c.ownerSide));
}

function hasContactSignal(plan, context, phase) {
  const side = plan.side;
  const evs = eventList(context.events);
  for (const ev of evs) {
    const t = evType(ev);
    if (CONTACT_EVENT_TYPES.includes(t) || t === "detected") {
      const es = normSide(ev.side);
      // detected: side — сторона наблюдателя; contactReaction — сторона двигавшегося отряда.
      if (side == null || es == null || es === side || t === "detected") {
        if (t === "detected" && side != null && es != null && es !== side && !(Array.isArray(ev.visibleTo) && ev.visibleTo.includes(side))) continue;
        return true;
      }
    }
  }
  const pools = [context.contacts, context.deliveredContacts, context.enemyContacts];
  for (const pool of pools) {
    if (!pool) continue;
    let arr = [];
    if (Array.isArray(pool)) arr = pool;
    else if (isPlainObject(pool)) {
      if (side && Array.isArray(pool[side])) arr = pool[side];
      else arr = Object.values(pool).flatMap((v) => (Array.isArray(v) ? v : [v]));
    }
    for (const c of arr) {
      if (!c || typeof c !== "object") continue;
      const cs = contactSideOf(c);
      if (side && cs && cs !== side && c.observerSide != null) continue;
      const status = String(c.status ?? c.contact ?? "detected").toLowerCase();
      if (status === "lost" && c.delivered !== true) {
        // потерянный контакт всё равно означает, что контакт был
      }
      return true;
    }
  }
  if (context.contact === true || context.enemyContact === true) return true;
  return false;
}

function triggerMet(plan, phase, context) {
  const tr = phase.trigger || { type: "manual" };
  const turn = normTurn(context.turn);
  if (context.forcePhaseId != null && String(context.forcePhaseId) === phase.id) return { met: true, by: "forced" };
  switch (tr.type) {
    case "turn":
      return { met: turn != null && isFiniteNum(toNum(tr.turn)) && turn >= Number(tr.turn), by: "turn" };
    case "reach_hex": {
      const target = normalizePoint(tr.target);
      if (!target) return { met: false, by: "reach_hex" };
      const radius = isInt(tr.radius) ? tr.radius : 0;
      const units = listUnits(context, plan.side);
      const hit = units.some((u) => (tr.unitId == null || u.id === tr.unitId) && dist(u.pos, target) <= radius);
      return { met: hit, by: "reach_hex" };
    }
    case "contact":
      return { met: hasContactSignal(plan, context, phase), by: "contact" };
    case "manual":
    default:
      return { met: context.manualAdvance === true, by: "manual" };
  }
}

/**
 * Проверяет, выполнен ли триггер СЛЕДУЮЩЕЙ фазы, и при выполнении переключает фазу.
 * context: { turn, units | unitPositions, events, contacts | deliveredContacts, manualAdvance, forcePhaseId,
 *            preserveUnitIds, preserveQueues, replaceOverrides }
 * Очередь отряда сохраняется (не заменяется приказами новой фазы), если она locked,
 * входит в preserveUnitIds, context.preserveQueues === true, либо это активное/приостановленное
 * уточнение FRAGO (override) и не задано replaceOverrides === true.
 * За один вызов переключается не более одной фазы.
 * @returns {{advanced:boolean, plan:object, previousPhaseId:string|null, currentPhaseId:string|null, notifications:object[], trigger:string|null, preservedUnitIds:string[]}}
 */
export function advancePhaseIfTriggered(plan, context = {}) {
  const p = ensurePlanShape(plan);
  const ctx = context || {};
  const cur = p.phases[p.activePhaseIndex] || null;
  const nextIdx = p.activePhaseIndex + 1;
  const next = p.phases[nextIdx] || null;
  const base = {
    advanced: false,
    plan: p,
    previousPhaseId: cur ? cur.id : null,
    currentPhaseId: cur ? cur.id : null,
    notifications: [],
    trigger: null,
    preservedUnitIds: [],
  };
  if (!next) return base;
  const tm = triggerMet(p, next, ctx);
  if (!tm.met) return base;

  const turn = normTurn(ctx.turn);
  if (cur) {
    cur.status = PHASE_STATUSES.COMPLETED;
    cur.completedTurn = turn;
  }
  next.status = PHASE_STATUSES.ACTIVE;
  next.startedTurn = turn;
  p.activePhaseIndex = nextIdx;

  const preserveIds = new Set((Array.isArray(ctx.preserveUnitIds) ? ctx.preserveUnitIds : []).map(String));
  const unitIds = new Set([...Object.keys(next.unitOrders || {}), ...Object.keys(p.queues)]);
  const preserved = [];
  for (const uid of unitIds) {
    const q = p.queues[uid];
    const fragoLive = q && q.override && (q.status === QUEUE_STATUSES.ACTIVE || q.status === QUEUE_STATUSES.PAUSED) && ctx.replaceOverrides !== true;
    const keep = q && (q.locked || preserveIds.has(uid) || ctx.preserveQueues === true || fragoLive);
    if (keep) {
      preserved.push(uid);
      continue;
    }
    if (next.unitOrders && Array.isArray(next.unitOrders[uid])) {
      p.queues[uid] = loadQueueFromPhase(p, next, uid, turn);
    } else if (q) {
      // Для отряда нет приказов в новой фазе: очередь предыдущей фазы завершается, FRAGO не трогаем.
      const nq = emptyQueue(uid, p.side);
      nq.source = "phase";
      nq.phaseId = next.id;
      p.queues[uid] = nq;
    }
  }

  const note = {
    id: "phase_advanced_" + next.id + "_" + (turn ?? "x"),
    type: "phase_advanced",
    severity: "info",
    turn,
    side: p.side,
    previousPhaseId: cur ? cur.id : null,
    phaseId: next.id,
    phaseIndex: nextIdx,
    trigger: tm.by,
    preservedUnitIds: preserved.slice(),
    titleRu: "Начата " + (next.nameRu || next.id),
    messageRu: (cur ? "Фаза «" + cur.nameRu + "» завершена. " : "") + "Начата фаза «" + next.nameRu + "»" +
      (turn != null ? " (ход " + turn + ")" : "") + ". Приказы фазы загружены в очереди отрядов" +
      (preserved.length ? "; сохранены очереди: " + preserved.join(", ") : "") + ".",
  };
  p.notifications.push(clone(note));
  return {
    advanced: true,
    plan: p,
    previousPhaseId: cur ? cur.id : null,
    currentPhaseId: next.id,
    notifications: [note],
    trigger: tm.by,
    preservedUnitIds: preserved,
  };
}

// ---------------------------------------------------------------------------
// Исполнение очереди отряда на ход
// ---------------------------------------------------------------------------

function contactPointsFromView(view) {
  const out = [];
  const pools = [view && view.contacts, view && view.enemyContacts, view && view.visibleEnemies];
  for (const pool of pools) {
    if (!pool) continue;
    const arr = Array.isArray(pool) ? pool : isPlainObject(pool) ? Object.values(pool) : [];
    for (const c of arr) {
      if (!c || typeof c !== "object") continue;
      const pt = normalizePoint(c) || normalizePoint(c.position) || normalizePoint(c.at) || normalizePoint(c.lastKnown);
      out.push({ point: pt, side: normSide(c.side ?? c.targetSide) });
    }
  }
  return out;
}

function detectContact(view, events, unitId, side, policy, queue, turn) {
  if (view && (view.inContact === true || view.enemyContact === true || view.underFire === true)) return { found: true, detail: "view" };
  const pos = unitPos(view);
  for (const c of contactPointsFromView(view)) {
    if (side && c.side && c.side === side) continue;
    if (!c.point || !pos) return { found: true, detail: "contact" };
    if (dist(c.point, pos) <= policy.contactRadiusHex) return { found: true, detail: "nearby" };
  }
  for (const ev of events) {
    const t = evType(ev);
    const d = evData(ev);
    if (CONTACT_EVENT_TYPES.includes(t)) {
      const ids = [ev.unitId, d.unitId, ev.observerId].filter((x) => x != null).map(String);
      if (!ids.length || ids.includes(unitId)) return { found: true, detail: t };
    }
    if (t === "detected") {
      const by = Array.isArray(d.by) ? d.by.map(String) : [];
      if (by.includes(unitId)) return { found: true, detail: t };
      const at = normalizePoint(d.at);
      const es = normSide(ev.side);
      if (at && pos && side && es && es !== side && dist(at, pos) <= policy.contactRadiusHex) return { found: true, detail: t };
    }
    if ((t === "fire" || t === "hit") && d.target && String(d.target.unitId ?? d.targetUnitId ?? "") === unitId) {
      return { found: true, detail: t };
    }
  }
  return { found: false };
}

function personnelOf(view) {
  if (!view) return null;
  for (const k of ["personnel", "men", "strength"]) {
    const n = toNum(view[k]);
    if (isFiniteNum(n)) return n;
  }
  return null;
}

function personnelStartOf(view) {
  if (!view) return null;
  for (const k of ["personnelStart", "initialPersonnel", "startPersonnel", "maxPersonnel", "personnelInitial"]) {
    const n = toNum(view[k]);
    if (isFiniteNum(n) && n > 0) return n;
  }
  const comp = view.composition && toNum(view.composition.personnel);
  if (isFiniteNum(comp) && comp > 0) return comp;
  return null;
}

function detectHeavyCasualties(view, events, unitId, policy, queue) {
  if (view && (view.alive === false || view.destroyed === true)) return { found: true, detail: "отряд выбыл из боя" };
  if (view && ["withdrawing", "incapable"].includes(view.moraleState) && view.heavyCasualties === true) return { found: true, detail: "мораль" };
  let lost = 0;
  for (const ev of events) {
    const t = evType(ev);
    const d = evData(ev);
    const id = ev.unitId ?? d.unitId;
    if (id != null && String(id) !== unitId) continue;
    if (t === "destroyed" && id != null) return { found: true, detail: "отряд выбыл из боя" };
    if (LOSS_EVENT_TYPES.includes(t) && id != null) {
      const n = toNum(d.personnel ?? d.casualties ?? d.lost ?? ev.personnel);
      if (isFiniteNum(n) && n > 0) lost += n;
    }
  }
  const now = personnelOf(view);
  const start = personnelStartOf(view) ?? (queue && isFiniteNum(queue.personnelBaseline) ? queue.personnelBaseline : null);
  if (lost > 0) {
    const base = start ?? (now != null ? now + lost : null);
    if (base && lost / base >= policy.turnLossShare - 1e-9) {
      return { found: true, detail: "потери за ход: " + lost + " из " + base };
    }
  }
  if (now != null && start && now / start <= policy.remainingShare + 1e-9) {
    return { found: true, detail: "в строю " + now + " из " + start };
  }
  for (const [k, ks] of [["hp", "hpStart"], ["health", "healthStart"]]) {
    const h = toNum(view && view[k]);
    const hs = toNum(view && view[ks]);
    if (isFiniteNum(h) && isFiniteNum(hs) && hs > 0 && h / hs <= policy.remainingShare + 1e-9) {
      return { found: true, detail: "боеспособность " + h + " из " + hs };
    }
  }
  if (view && view.heavyCasualties === true) return { found: true, detail: "тяжёлые потери" };
  return { found: false };
}

function detectCommsLoss(view, events, unitId, side) {
  if (view) {
    if (view.commsLost === true) return { found: true };
    const cs = String(view.commsStatus ?? view.comms ?? "").toLowerCase();
    if (["lost", "jammed", "none", "down"].includes(cs)) return { found: true };
  }
  for (const ev of events) {
    const t = evType(ev);
    if (!COMMS_EVENT_TYPES.includes(t)) continue;
    const d = evData(ev);
    const id = ev.unitId ?? d.unitId;
    if (id != null && String(id) !== unitId) continue;
    if (id == null && side && normSide(ev.side) && normSide(ev.side) !== side) continue;
    return { found: true };
  }
  return { found: false };
}

function fireSupportDone(events, step, unitId) {
  for (const ev of events) {
    const t = evType(ev);
    if (!FIRE_SUPPORT_DONE_TYPES.includes(t)) continue;
    const d = evData(ev);
    if (step.missionId != null) {
      const mid = d.missionId ?? d.id ?? ev.missionId;
      if (mid != null && String(mid) !== step.missionId) continue;
    }
    const supported = d.supportedUnitId ?? d.unitId ?? ev.unitId;
    if (step.missionId == null && supported != null && String(supported) !== unitId && d.forUnitId != null && String(d.forUnitId) !== unitId) continue;
    return true;
  }
  return false;
}

function baseOrder(unitId, side, turn) {
  const o = { unitId, side: side ?? null, issuedTurn: turn ?? null, source: "order_queue" };
  return o;
}

function moveOrder(unitId, side, turn, to, step, extra = {}) {
  const o = Object.assign(baseOrder(unitId, side, turn), { type: "move", to: [to.x, to.y], path: [] }, extra);
  if (step && step.mode) o.mode = step.mode;
  if (step && step.onContact) o.onContact = clone(step.onContact);
  return o;
}

function holdOrder(unitId, side, turn, extra = {}) {
  return Object.assign(baseOrder(unitId, side, turn), { type: "hold", path: [] }, extra);
}

function azimuthBetween(a, b) {
  // Азимут по центрам гексов odd-q (0 — север, 90 — восток), без импорта геометрии: достаточно приближения сетки.
  const S = 1 / Math.sqrt(3);
  const ax = a.x * 1.5 * S, ay = a.y + ((a.x & 1) ? 0.5 : 0);
  const bx = b.x * 1.5 * S, by = b.y + ((b.x & 1) ? 0.5 : 0);
  const ang = Math.atan2(bx - ax, -(by - ay)) * 180 / Math.PI;
  return Math.round(((ang + 360) % 360) * 10) / 10;
}

function observeOrder(unitId, side, turn, step, pos) {
  let az = step.azimuth != null ? toNum(step.azimuth) : null;
  if (az == null && step.target && pos) az = azimuthBetween(pos, step.target);
  if (az == null) return holdOrder(unitId, side, turn, { observe: true, stepId: step.id });
  const o = Object.assign(baseOrder(unitId, side, turn), {
    type: "observe",
    azimuth: ((az % 360) + 360) % 360,
    width: step.width != null ? toNum(step.width) : 360,
    stepId: step.id,
  });
  return o;
}

function completeStep(queue, step, turn, completed) {
  step.status = "completed";
  step.completedTurn = turn ?? null;
  completed.push(step.id);
  queue.history.push({ stepId: step.id, type: step.type, completedTurn: turn ?? null });
  queue.currentIndex += 1;
}

/**
 * Выдаёт очередной приказ отряда на текущий ход и продвигает очередь.
 * queueState — фазовый план / контейнер с queues[unitId], либо очередь одного отряда.
 * unitView — представление отряда { id, side, x, y, personnel, personnelStart, commsLost, commsStatus, contacts, ... }.
 * events — события прошедшего хода / текущего состояния (журнал движка: losses, destroyed, contactReaction, detected, ...).
 */
export function stepOrderQueue(queueState, unitView, turn, events = []) {
  const t = normTurn(turn);
  const view = unitView || {};
  const uid = unitIdOf(view) || (isPlainObject(queueState) && !isContainer(queueState) ? queueState.unitId : null);
  const container = isContainer(queueState);
  const st = clone(queueState) || (container ? createOrderQueueState() : emptyQueue(uid));
  const evs = eventList(events);

  const result = (queue, extra) => Object.assign({
    queueState: st,
    queue: queue ? clone(queue) : null,
    order: null,
    interrupted: false,
    interruptReason: null,
    stepCompleted: false,
    completedStepIds: [],
    queueCompleted: queue ? queue.status === QUEUE_STATUSES.COMPLETED : false,
    notifications: [],
    deliveries: [],
  }, extra || {});

  if (uid == null) return result(null, { error: "unit_id_required" });
  let queue;
  if (container) {
    if (!isPlainObject(st.queues)) st.queues = {};
    if (!st.queues[uid]) return result(null, { error: "queue_not_found:" + uid });
    st.queues[uid] = ensureQueueShape(st.queues[uid], uid, st.side);
    queue = st.queues[uid];
  } else {
    const q = ensureQueueShape(st, uid, view.side);
    Object.keys(st).forEach((k) => delete st[k]);
    Object.assign(st, q);
    queue = st;
  }
  const side = normSide(view.side) || queue.side || (container ? st.side : null) || null;
  if (!queue.side && side) queue.side = side;
  const policy = policyOf(container ? st : (queue.interruptPolicy ? queue : null));
  const pushNotes = (notes) => {
    if (container && notes.length) {
      st.notifications = Array.isArray(st.notifications) ? st.notifications : [];
      st.notifications.push(...notes.map(clone));
    }
  };

  if (queue.status === QUEUE_STATUSES.PAUSED) {
    return result(queue, { interrupted: true, interruptReason: queue.pauseReason || INTERRUPT_REASONS.MANUAL, alreadyPaused: true });
  }
  if (queue.status === QUEUE_STATUSES.COMPLETED || queue.status === QUEUE_STATUSES.IDLE || queue.currentIndex >= queue.steps.length) {
    if (queue.status === QUEUE_STATUSES.ACTIVE && queue.currentIndex >= queue.steps.length) queue.status = QUEUE_STATUSES.COMPLETED;
    return result(queue);
  }

  const pos = unitPos(view);
  const contact = detectContact(view, evs, uid, side, policy, queue, t);

  // --- прерывания ---
  let interrupt = null;
  let detailRu = "";
  const comms = detectCommsLoss(view, evs, uid, side);
  const heavy = detectHeavyCasualties(view, evs, uid, policy, queue);
  if (heavy.found && policy.heavyCasualties) {
    interrupt = INTERRUPT_REASONS.HEAVY_CASUALTIES;
    detailRu = heavy.detail ? "(" + heavy.detail + ")" : "";
  } else if (comms.found && policy.commsLoss) {
    interrupt = INTERRUPT_REASONS.COMMS_LOSS;
  } else if (contact.found && policy.unexpectedContact) {
    const step = queue.steps[queue.currentIndex];
    const resumedNow = queue.ignoreContactUntilTurn != null && t != null && t <= queue.ignoreContactUntilTurn + 1 && queue.resumedTurn != null;
    const expected = step && (step.continueOnContact || step.allowContact || step.type === "defend" || (step.type === "observe" && step.stopOnContact));
    if (!expected && !resumedNow) interrupt = INTERRUPT_REASONS.UNEXPECTED_CONTACT;
  }
  if (queue.ignoreContactUntilTurn != null && t != null && t > queue.ignoreContactUntilTurn + 1) {
    queue.ignoreContactUntilTurn = null;
  }
  if (interrupt) {
    pauseQueue(queue, interrupt, t);
    const note = makeInterruptNotification(queue, uid, interrupt, t, side, { unitNameRu: view.nameRu || view.name, detailRu });
    pushNotes([note]);
    return result(queue, { interrupted: true, interruptReason: interrupt, notifications: [note] });
  }

  // --- исполнение ---
  const completed = [];
  const deliveries = [];
  const notifications = [];
  let order = null;
  let guard = 0;

  while (guard++ < MAX_CHAIN_STEPS) {
    if (queue.currentIndex >= queue.steps.length) {
      queue.status = QUEUE_STATUSES.COMPLETED;
      queue.completedTurn = t;
      break;
    }
    const step = queue.steps[queue.currentIndex];
    if (step.startedTurn == null) step.startedTurn = t;
    step.status = "active";

    if (step.type === "move") {
      const dest = normalizePoint(step.to);
      if (pos && dest && dist(pos, dest) <= (step.radius ?? 0)) {
        completeStep(queue, step, t, completed);
        continue;
      }
      order = moveOrder(uid, side, t, dest, step, { stepId: step.id });
      break;
    }

    if (step.type === "defend" || step.type === "observe") {
      if (step.type === "observe" && step.stopOnContact && contact.found && step.turnsExecuted > 0) {
        completeStep(queue, step, t, completed);
        continue;
      }
      if (step.durationTurns != null && step.turnsExecuted >= step.durationTurns) {
        completeStep(queue, step, t, completed);
        continue;
      }
      if (step.durationTurns === 0) {
        completeStep(queue, step, t, completed);
        continue;
      }
      step.turnsExecuted += 1;
      step.lastTurn = t;
      if (step.type === "defend") {
        order = step.dig
          ? Object.assign(baseOrder(uid, side, t), { type: "dig", path: [], stepId: step.id })
          : holdOrder(uid, side, t, { defend: true, stepId: step.id });
      } else {
        order = observeOrder(uid, side, t, step, pos);
      }
      break;
    }

    if (step.type === "fire_support_wait") {
      const byTurn = step.untilTurn != null && t != null && t >= step.untilTurn;
      const byEvent = fireSupportDone(evs, step, uid);
      const byMax = step.maxWaitTurns != null && step.turnsExecuted >= step.maxWaitTurns;
      if (byTurn || byEvent || byMax) {
        step.releasedBy = byEvent ? "fire_support_event" : byTurn ? "until_turn" : "max_wait";
        completeStep(queue, step, t, completed);
        continue;
      }
      step.turnsExecuted += 1;
      order = holdOrder(uid, side, t, { waitJfs: true, missionId: step.missionId ?? null, untilTurn: step.untilTurn ?? null, stepId: step.id });
      break;
    }

    if (step.type === "shuttle") {
      const a = normalizePoint(step.pointA);
      const b = normalizePoint(step.pointB);
      const r = step.radius ?? 0;
      let flipped = false;
      if (pos) {
        if (step.leg === "to_b" && dist(pos, b) <= r) {
          const delivery = {
            type: "shuttle_delivery",
            unitId: uid,
            side,
            turn: t,
            stepId: step.id,
            role: step.role,
            at: [b.x, b.y],
            noteRu: (step.role === "casevac" ? "CASEVAC" : step.role === "both" ? "ВМТО / CASEVAC" : "ВМТО") +
              ": отряд " + uid + " прибыл в точку B, доставка выполнена, возврат в точку A.",
          };
          deliveries.push(delivery);
          step.leg = "to_a";
          flipped = true;
        } else if (step.leg === "to_a" && dist(pos, a) <= r) {
          step.completedCycles = (step.completedCycles || 0) + 1;
          if (!step.infinite && step.maxCycles != null && step.completedCycles >= step.maxCycles) {
            completeStep(queue, step, t, completed);
            continue;
          }
          step.leg = "to_b";
          flipped = true;
        }
      }
      const dest = step.leg === "to_b" ? b : a;
      order = moveOrder(uid, side, t, dest, step, { stepId: step.id, shuttleLeg: step.leg, shuttleRole: step.role });
      if (flipped) order.shuttleTurnaround = true;
      break;
    }

    // неизвестный тип шага — пропускаем
    completeStep(queue, step, t, completed);
  }

  if (queue.currentIndex >= queue.steps.length && order == null) {
    queue.status = QUEUE_STATUSES.COMPLETED;
    queue.completedTurn = t;
    if (completed.length) {
      const note = {
        id: "order_queue_completed_" + uid + "_" + (t ?? "x"),
        type: "order_queue_completed",
        severity: "info",
        turn: t,
        side,
        unitId: uid,
        phaseId: queue.phaseId ?? null,
        titleRu: "Очередь приказов выполнена: " + uid,
        messageRu: "Отряд " + uid + " выполнил все шаги очереди приказов" + (t != null ? " (ход " + t + ")" : "") + ".",
      };
      notifications.push(note);
    }
  }
  for (const d of deliveries) {
    notifications.push({
      id: "shuttle_delivery_" + uid + "_" + d.stepId + "_" + (t ?? "x"),
      type: "shuttle_delivery",
      severity: "info",
      turn: t,
      side,
      unitId: uid,
      stepId: d.stepId,
      role: d.role,
      titleRu: "Челнок: доставка в точке B — " + uid,
      messageRu: d.noteRu,
    });
  }
  if (order) {
    order.queueStepId = order.stepId ?? null;
    order.phaseId = queue.phaseId ?? null;
  }
  queue.lastStepTurn = t;
  pushNotes(notifications);
  return result(queue, {
    order,
    stepCompleted: completed.length > 0,
    completedStepIds: completed,
    queueCompleted: queue.status === QUEUE_STATUSES.COMPLETED,
    notifications,
    deliveries,
  });
}

// ---------------------------------------------------------------------------
// Проверка плана
// ---------------------------------------------------------------------------

/**
 * Проверяет фазовый план: схема, 1–3 фазы, триггеры, типы шагов, координаты, концы челнока.
 * @returns {{valid:boolean, errors:string[], warnings:string[]}}
 */
export function validatePhasedPlan(plan) {
  const errors = [];
  const warnings = [];
  if (!isPlainObject(plan)) return { valid: false, errors: ["plan_not_object"], warnings };
  if (plan.schema !== ORDER_QUEUE_SCHEMA) errors.push("invalid_schema:" + plan.schema);
  if (plan.side != null && !normSide(plan.side)) errors.push("invalid_side:" + plan.side);
  if (plan.side == null) warnings.push("side_not_set");
  const phases = Array.isArray(plan.phases) ? plan.phases : null;
  if (!phases) {
    errors.push("phases_not_array");
    return { valid: false, errors, warnings };
  }
  if (phases.length < 1) errors.push("no_phases");
  if (phases.length > MAX_PHASES) errors.push("phase_limit_exceeded:" + phases.length);
  const ids = new Set();
  phases.forEach((ph, i) => {
    if (!isPlainObject(ph)) { errors.push("phase_not_object:" + i); return; }
    if (!ph.id) errors.push("phase_id_missing:" + i);
    else if (ids.has(ph.id)) errors.push("duplicate_phase_id:" + ph.id);
    ids.add(ph.id);
    const tr = ph.trigger;
    if (!isPlainObject(tr)) errors.push("trigger_missing:" + ph.id);
    else {
      if (!TRIGGER_TYPES.includes(tr.type)) errors.push("invalid_trigger_type:" + ph.id + ":" + tr.type);
      if (tr.type === "turn" && (!isInt(toNum(tr.turn)) || toNum(tr.turn) < 0)) errors.push("invalid_trigger_turn:" + ph.id);
      if (tr.type === "reach_hex") {
        if (!normalizePoint(tr.target)) errors.push("trigger_target_invalid:" + ph.id);
        if (tr.radius != null && (!isInt(toNum(tr.radius)) || toNum(tr.radius) < 0)) errors.push("invalid_trigger_radius:" + ph.id);
      }
      if (i === 0 && tr.type !== "turn" && tr.type !== "manual") warnings.push("first_phase_trigger_ignored:" + ph.id);
    }
    if (ph.status != null && !Object.values(PHASE_STATUSES).includes(ph.status)) errors.push("invalid_phase_status:" + ph.id);
    const uo = isPlainObject(ph.unitOrders) ? ph.unitOrders : {};
    if (!isPlainObject(ph.unitOrders)) errors.push("unit_orders_not_object:" + ph.id);
    for (const [uid, steps] of Object.entries(uo)) {
      if (!Array.isArray(steps)) { errors.push("steps_not_array:" + ph.id + ":" + uid); continue; }
      if (!steps.length) warnings.push("empty_steps:" + ph.id + ":" + uid);
      steps.forEach((s, si) => {
        if (!isPlainObject(s)) { errors.push("step_not_object:" + ph.id + ":" + uid + ":" + si); return; }
        if (!STEP_TYPES.includes(s.type)) { errors.push("invalid_step_type:" + ph.id + ":" + uid + ":" + s.type); return; }
        const n = normalizeStep(s, si);
        if (!n.ok) errors.push(n.error + ":" + ph.id + ":" + uid);
      });
    }
  });
  if (plan.activePhaseIndex != null && (!isInt(plan.activePhaseIndex) || plan.activePhaseIndex < 0 || plan.activePhaseIndex >= Math.max(1, phases.length))) {
    errors.push("invalid_active_phase_index");
  }
  if (plan.queues != null && !isPlainObject(plan.queues)) errors.push("queues_not_object");
  else if (isPlainObject(plan.queues)) {
    for (const [uid, q] of Object.entries(plan.queues)) {
      if (!isPlainObject(q)) { errors.push("queue_not_object:" + uid); continue; }
      if (!Object.values(QUEUE_STATUSES).includes(q.status)) errors.push("invalid_queue_status:" + uid);
      for (const s of Array.isArray(q.steps) ? q.steps : []) {
        if (!isPlainObject(s) || !STEP_TYPES.includes(s.type)) { errors.push("invalid_queue_step:" + uid); continue; }
        const n = normalizeStep(s, 0);
        if (!n.ok) errors.push(n.error + ":queue:" + uid);
      }
    }
  }
  return { valid: errors.length === 0, errors, warnings };
}

export { otherSide as opposingSide };
