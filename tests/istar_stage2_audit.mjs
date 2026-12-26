// tests/istar_stage2_audit.mjs — Сквозной аудит Этапа 2 ISTAR: зоны NAI/TAI и матрица задач разведки.
// Чистый Node ESM, без внешних зависимостей. Проверяет связку engine/istar.js + engine/istar_tasks.js.
//
// Критерии приёмки:
//   1. Лимиты первой версии: не более 3 зон (NAI/TAI) и не более 3 задач в матрице; 4-я отклоняется.
//   2. Сквозной цикл recordObservation → advanceIstarTurn → getDeliveredContacts → evaluateIstarTasks:
//      недоставленный (в очереди / удержанный РЭБ или потерей связи) контакт не закрывает задачу;
//      после доставки все 3 задачи → found; уведомление istar_indicator_found ровно 1 раз на задачу
//      (severity "high" для TAI, "info" для NAI), без дублей на следующих ходах.
//   3. Просрочка: active при turn <= dueTurn, overdue при turn > dueTurn; found/completed не откатываются.
//   4. Строгая симметрия zsu / rf на зеркальных зонах, задачах и входных данных.
//
// Запуск: node tests/istar_stage2_audit.mjs   (код выхода 0 — всё прошло, иначе 1)
// Импорт:  import { runIstarStage2Audit } from "./istar_stage2_audit.mjs";  (при импорте не запускается)

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ISTAR_URL = new URL("../engine/istar.js", import.meta.url);
const TASKS_URL = new URL("../engine/istar_tasks.js", import.meta.url);
const ISTAR_DATA_URL = new URL("../data/istar.json", import.meta.url);
const TEMPLATE_URL = new URL("../data/planning/istar_tasks_template.json", import.meta.url);

const SIDES = ["zsu", "rf"];
const otherSide = (s) => (s === "zsu" ? "rf" : "zsu");
const SEED = 20260226;
const MAP_WIDTH = 160; // ширина гексовой карты для зеркалирования по горизонтали (odd-q: x' = W-1-x, y' = y)

// ───────────────────────────────────────────────────────────────────────────
// Утилиты
// ───────────────────────────────────────────────────────────────────────────

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function stableStringify(v) {
  const norm = (x) => {
    if (x === null || typeof x !== "object") return x;
    if (Array.isArray(x)) return x.map(norm);
    const out = {};
    for (const k of Object.keys(x).sort()) out[k] = norm(x[k]);
    return out;
  };
  return JSON.stringify(norm(v));
}
const deepEqual = (a, b) => stableStringify(a) === stableStringify(b);

function readJson(url) {
  try { return JSON.parse(readFileSync(url, "utf8")); } catch { return null; }
}

function hexOf(c) {
  const h = c && c.hex;
  if (Array.isArray(h) && h.length >= 2) return [Number(h[0]), Number(h[1])];
  if (h && typeof h === "object") return [Number(h.x ?? h.col ?? h.q), Number(h.y ?? h.row ?? h.r)];
  return null;
}

const mirrorX = (x) => MAP_WIDTH - 1 - x;
const mirrorHex = (h) => [mirrorX(h[0]), h[1]];

function statusOf(matrix, taskId) {
  const t = (matrix.tasks || []).find((x) => x.id === taskId);
  return t ? t.status : null;
}
function statuses(matrix) {
  const out = {};
  for (const t of matrix.tasks || []) out[t.id] = t.status;
  return out;
}
function foundNotes(list) {
  return (list || []).filter((n) => n && n.type === "istar_indicator_found");
}
function storedFoundNotes(matrix, taskId) {
  return foundNotes(matrix.notifications).filter((n) => taskId == null || n.taskId === taskId);
}

/**
 * Диагностика формата: контакты из getDeliveredContacts несут side = сторона-наблюдатель (получатель донесения).
 * Если evaluateIstarTasks отбрасывает их как «контакт о своём подразделении», адаптер переносит side → forSide.
 * Адаптер используется ТОЛЬКО в диагностических проверках; критерии приёмки проверяются на сыром выводе.
 */
function adaptForTasks(delivered) {
  return (delivered || []).map((c) => {
    if (!c || typeof c !== "object") return c;
    const out = Object.assign({}, c);
    if (out.forSide == null && out.side != null) out.forSide = out.side;
    delete out.side;
    return out;
  });
}

// ───────────────────────────────────────────────────────────────────────────
// Сценарии
// ───────────────────────────────────────────────────────────────────────────

// Базовые зоны/задачи для zsu (координаты шаблона data/planning/istar_tasks_template.json).
const BASE_ZONES = [
  { id: "NAI-1", type: "NAI", label: "Северная кромка ВПП", center: { x: 70, y: 16 }, radius: 2 },
  { id: "NAI-2", type: "NAI", label: "Восточный подступ", center: { x: 90, y: 30 }, radius: 2 },
  { id: "TAI-1", type: "TAI", label: "Переправа / подступ к рубежу", center: { x: 80, y: 34 }, radius: 1, cells: [{ x: 81, y: 35 }, { x: 79, y: 35 }] },
];
const BASE_TASKS = [
  { id: "IST-1", zoneId: "NAI-1", zoneType: "NAI", indicator: "техника противника", dueTurn: 12 },
  { id: "IST-2", zoneId: "NAI-2", zoneType: "NAI", indicator: "пехота противника", dueTurn: 12 },
  { id: "IST-3", zoneId: "TAI-1", zoneType: "TAI", indicator: "бронетехника противника", dueTurn: 12 },
];
// Цели: по одной в каждой зоне. Пехота наблюдается двумя средствами, чтобы контакт был опознан (тип известен).
const BASE_TARGETS = [
  { key: "veh", type: "mech", hex: [70, 16], observers: [["op-a", "op"]] },
  { key: "inf", type: "infantry", hex: [90, 30], observers: [["op-b", "op"], ["uav-b", "uav"]] },
  { key: "arm", type: "armor", hex: [80, 34], observers: [["uav-c", "uav"]] },
];

function scenarioFor(side, mirrored) {
  const enemy = otherSide(side);
  const zones = BASE_ZONES.map((z) => {
    const zz = clone(z);
    if (mirrored) {
      zz.center = { x: mirrorX(z.center.x), y: z.center.y };
      if (z.cells) zz.cells = z.cells.map((c) => ({ x: mirrorX(c.x), y: c.y }));
    }
    return zz;
  });
  const tasks = BASE_TASKS.map((t) => Object.assign(clone(t), { assigneeUnitId: side + "_recon" }));
  const targets = BASE_TARGETS.map((t) => ({
    targetId: enemy + "_" + t.type + "_" + t.key,
    type: t.type,
    hex: mirrored ? mirrorHex(t.hex) : t.hex.slice(),
    observers: t.observers.map(([oid, kind]) => [side + "-" + oid, kind]),
  }));
  return { side, zones, tasks, targets };
}

function buildMatrix(T, side, zones, tasks) {
  let m = T.createIstarMatrix({ side });
  const log = [];
  for (const z of zones) { const r = T.addZone(m, z); log.push(["zone", z.id, r.ok, r.error]); if (r.ok) m = r.matrix; }
  for (const t of tasks) { const r = T.addTask(m, t); log.push(["task", t.id, r.ok, r.error]); if (r.ok) m = r.matrix; }
  return { matrix: m, log };
}

/**
 * Полный прогон конвейера для одной стороны.
 * opts.ewHoldUntil — до какого хода (включительно) на стороне действует сильное РЭБ (удержание донесений).
 * opts.adapt — прогонять доставленные контакты через диагностический адаптер формата.
 */
function runPipeline(I, T, cfg, side, opts = {}) {
  const sc = scenarioFor(side, !!opts.mirrored);
  const st = I.initIstarState(cfg, opts.seed ?? SEED);
  const built = buildMatrix(T, side, sc.zones, sc.tasks);
  let m = built.matrix;
  const trace = [];
  const observe = (turn) => {
    for (const tg of sc.targets) {
      for (const [oid, kind] of tg.observers) {
        I.recordObservation(st, {
          side, targetId: tg.targetId, targetType: tg.type, hex: tg.hex.slice(),
          observerId: oid, observerKind: kind, turn, weather: "day", c2Status: "good", ewActive: false,
        });
      }
    }
  };
  const evaluate = (turn, label) => {
    const raw = I.getDeliveredContacts(st, side);
    const input = opts.adapt ? adaptForTasks(raw) : raw;
    const before = JSON.stringify(m);
    const res = T.evaluateIstarTasks(m, input, turn);
    const pure = JSON.stringify(m) === before;
    m = res.matrix;
    const step = {
      turn, label, pure,
      delivered: raw.length,
      deliveredIds: raw.map((c) => c.contactId ?? c.id),
      deliveredTurns: raw.map((c) => c.deliveryTurn),
      queued: typeof I.getQueuedReportCount === "function" ? I.getQueuedReportCount(st, side) : null,
      contactsConsidered: res.summary ? res.summary.contactsConsidered : null,
      statuses: statuses(m),
      newFound: foundNotes(res.newNotifications).map((n) => ({ taskId: n.taskId, severity: n.severity, zoneType: n.zoneType, side: n.side, turn: n.turn })),
      newOverdue: (res.newNotifications || []).filter((n) => n.type === "istar_task_overdue").map((n) => n.taskId),
      storedFound: storedFoundNotes(m).length,
    };
    trace.push(step);
    return step;
  };

  const holdUntil = opts.ewHoldUntil ?? 0;
  const ewFor = (turn) => (turn <= holdUntil ? { [side]: "strong" } : {});
  const lastTurn = opts.lastTurn ?? 8;

  observe(1);
  evaluate(1, "observed");
  for (let turn = 2; turn <= lastTurn; turn++) {
    I.advanceIstarTurn(st, { turn, c2ByUnit: {}, ewBySide: ewFor(turn) });
    evaluate(turn, turn <= holdUntil ? "held" : "advanced");
  }
  return { side, matrix: m, trace, buildLog: built.log, state: st };
}

// ───────────────────────────────────────────────────────────────────────────
// Аудит
// ───────────────────────────────────────────────────────────────────────────

export async function runIstarStage2Audit(options = {}) {
  const verbose = options.verbose !== false;
  const results = [];
  const findings = [];
  const log = (...a) => { if (verbose) console.log(...a); };
  const check = (criterion, name, ok, detail) => {
    results.push({ criterion, name, ok: !!ok, detail: ok ? undefined : safeDetail(detail) });
    log((ok ? "  [OK]   " : "  [FAIL] ") + "К" + criterion + " " + name + (ok || detail === undefined ? "" : " — " + safeDetail(detail)));
  };
  const finding = (text) => { if (!findings.includes(text)) findings.push(text); };

  log("=== ISTAR Этап 2: аудит NAI/TAI и матрицы задач ===");

  let I, T;
  try { I = await import(ISTAR_URL.href); } catch (e) { I = null; finding("engine/istar.js не загружается: " + e.message); }
  try { T = await import(TASKS_URL.href); } catch (e) { T = null; finding("engine/istar_tasks.js не загружается: " + e.message); }
  const cfg = readJson(ISTAR_DATA_URL);
  const template = readJson(TEMPLATE_URL);

  const needI = ["initIstarState", "recordObservation", "advanceIstarTurn", "getDeliveredContacts"];
  const needT = ["createIstarMatrix", "addZone", "addTask", "evaluateIstarTasks", "validateIstarMatrix"];
  for (const f of needI) check("contract", "engine/istar.js экспортирует " + f, I && typeof I[f] === "function");
  for (const f of needT) check("contract", "engine/istar_tasks.js экспортирует " + f, T && typeof T[f] === "function");
  check("contract", "data/istar.json читается", !!cfg);
  if (!I || !T || needI.some((f) => typeof I[f] !== "function") || needT.some((f) => typeof T[f] !== "function")) {
    return summarize(results, findings, verbose);
  }
  check("contract", "константы лимитов MAX_ISTAR_ZONES = 3, MAX_ISTAR_TASKS = 3",
    (T.MAX_ISTAR_ZONES ?? 3) === 3 && (T.MAX_ISTAR_TASKS ?? 3) === 3, { z: T.MAX_ISTAR_ZONES, t: T.MAX_ISTAR_TASKS });
  if (template && template.limits) {
    check("contract", "шаблон istar_tasks_template.json: limits 3/3", template.limits.maxZones === 3 && template.limits.maxTasks === 3, template.limits);
  }

  // ── Критерий 1: лимиты ──────────────────────────────────────────────────
  log("\n-- Критерий 1: лимиты первой версии (3 зоны, 3 задачи) --");
  for (const side of SIDES) {
    let m = T.createIstarMatrix({ side });
    const zonesToAdd = [
      { id: "NAI-1", type: "NAI", center: { x: 70, y: 16 }, radius: 2 },
      { id: "TAI-1", type: "TAI", center: { x: 80, y: 34 }, radius: 1 },
      { id: "NAI-2", type: "NAI", cells: [[90, 30], [91, 30]] },
    ];
    const zoneRes = [];
    for (const z of zonesToAdd) {
      let r;
      try { r = T.addZone(m, z); } catch (e) { r = { ok: false, error: "throw: " + e.message, matrix: m }; }
      zoneRes.push(r);
      if (r.ok) m = r.matrix;
    }
    check(1, side + ": добавление 3 зон (NAI/TAI/NAI) успешно", zoneRes.every((r) => r.ok) && m.zones.length === 3, zoneRes.map((r) => [r.ok, r.error]));
    const before4 = JSON.stringify(m);
    let z4;
    try { z4 = T.addZone(m, { id: "TAI-2", type: "TAI", center: { x: 50, y: 20 }, radius: 1 }); } catch (e) { z4 = { ok: false, error: "throw: " + e.message, threw: true }; }
    check(1, side + ": 4-я зона отклоняется (ok:false, zone_limit_reached)", z4 && z4.ok === false && /limit/.test(String(z4.error)), z4 && { ok: z4.ok, error: z4.error });
    check(1, side + ": после отказа в матрице по-прежнему 3 зоны, вход не изменён",
      (!z4.matrix || z4.matrix.zones.length === 3) && JSON.stringify(m) === before4, z4.matrix && z4.matrix.zones.length);
    if (z4.matrix) m = z4.ok ? z4.matrix : m;

    const tasksToAdd = [
      { id: "IST-1", zoneId: "NAI-1", zoneType: "NAI", indicator: "техника противника", dueTurn: 4 },
      { id: "IST-2", zoneId: "NAI-2", zoneType: "NAI", indicator: "пехота противника", dueTurn: 8 },
      { id: "IST-3", zoneId: "TAI-1", zoneType: "TAI", indicator: "бронетехника противника", dueTurn: 10 },
    ];
    const taskRes = [];
    for (const t of tasksToAdd) {
      let r;
      try { r = T.addTask(m, t); } catch (e) { r = { ok: false, error: "throw: " + e.message, matrix: m }; }
      taskRes.push(r);
      if (r.ok) m = r.matrix;
    }
    check(1, side + ": добавление 3 задач успешно, zoneType взят из зоны",
      taskRes.every((r) => r.ok) && m.tasks.length === 3 && m.tasks.every((t, i) => t.zoneType === tasksToAdd[i].zoneType && t.status === "active"),
      { res: taskRes.map((r) => [r.ok, r.error]), tasks: m.tasks });
    let t4;
    try { t4 = T.addTask(m, { id: "IST-4", zoneId: "NAI-1", indicator: "любой контакт" }); } catch (e) { t4 = { ok: false, error: "throw: " + e.message }; }
    check(1, side + ": 4-я задача отклоняется (ok:false, task_limit_reached)", t4 && t4.ok === false && /limit/.test(String(t4.error)), t4 && { ok: t4.ok, error: t4.error });
    check(1, side + ": после отказа в матрице по-прежнему 3 задачи", !t4.matrix || t4.matrix.tasks.length === 3, t4.matrix && t4.matrix.tasks.length);
    const v = T.validateIstarMatrix(m);
    check(1, side + ": validateIstarMatrix подтверждает корректность матрицы 3/3", v && v.ok === true, v);

    // Защитные проверки
    let m2 = T.createIstarMatrix({ side });
    m2 = T.addZone(m2, { id: "NAI-1", type: "NAI", center: { x: 10, y: 10 }, radius: 1 }).matrix;
    const miss = T.addTask(m2, { zoneId: "NO-SUCH", indicator: "любой контакт" });
    check(1, side + ": задача со ссылкой на несуществующую зону отклоняется (zone_not_found)", miss.ok === false && miss.error === "zone_not_found", miss.error);
    const mism = T.addTask(m2, { zoneId: "NAI-1", zoneType: "TAI", indicator: "любой контакт" });
    check(1, side + ": задача с zoneType, не совпадающим с зоной, отклоняется (zone_type_mismatch)", mism.ok === false && mism.error === "zone_type_mismatch", mism.error);
    const badZT = T.addTask(m2, { zoneId: "NAI-1", zoneType: "XXX", indicator: "любой контакт" });
    check(1, side + ": задача с недопустимым zoneType отклоняется", badZT.ok === false, badZT.error);
    const noInd = T.addTask(m2, { zoneId: "NAI-1" });
    check(1, side + ": задача без признака (indicator) отклоняется", noInd.ok === false && noInd.error === "indicator_required", noInd.error);
    const badZone = T.addZone(T.createIstarMatrix({ side }), { id: "Z", type: "XXX", center: { x: 1, y: 1 } });
    check(1, side + ": зона с недопустимым типом отклоняется (invalid_zone_type)", badZone.ok === false && badZone.error === "invalid_zone_type", badZone.error);
    const dupZone = T.addZone(m2, { id: "NAI-1", type: "TAI", center: { x: 3, y: 3 } });
    check(1, side + ": зона с дублирующимся id отклоняется", dupZone.ok === false && dupZone.error === "duplicate_zone_id", dupZone.error);
    const noGeom = T.addZone(T.createIstarMatrix({ side }), { id: "G", type: "NAI" });
    check(1, side + ": зона без геометрии отклоняется", noGeom.ok === false, noGeom.error);

    const cm = T.createIstarMatrix({
      side,
      zones: [...zonesToAdd, { id: "TAI-9", type: "TAI", center: { x: 5, y: 5 } }],
      tasks: [...tasksToAdd, { id: "IST-9", zoneId: "NAI-1", indicator: "любой контакт" }],
    });
    check(1, side + ": createIstarMatrix с 4 зонами и 4 задачами оставляет 3/3 и пишет предупреждения",
      cm.zones.length === 3 && cm.tasks.length === 3 && Array.isArray(cm.warnings) && cm.warnings.length >= 2,
      { zones: cm.zones.length, tasks: cm.tasks.length, warnings: cm.warnings });
    const over = clone(m);
    over.zones.push({ id: "X", type: "NAI", center: { x: 1, y: 1 }, radius: 0, cells: [] });
    const vo = T.validateIstarMatrix(over);
    check(1, side + ": validateIstarMatrix ловит превышение лимита зон", vo.ok === false && vo.errors.includes("zone_limit_exceeded"), vo);
  }

  // ── Критерий 2: сквозной цикл ───────────────────────────────────────────
  log("\n-- Критерий 2: сквозной цикл наблюдение → доставка → матрица задач --");
  const rawRuns = {};
  const adaptedRuns = {};
  for (const side of SIDES) {
    rawRuns[side] = runPipeline(I, T, cfg, side, { ewHoldUntil: 4, lastTurn: 8 });
    adaptedRuns[side] = runPipeline(I, T, cfg, side, { ewHoldUntil: 4, lastTurn: 8, adapt: true });
  }

  // Диагностика формата контакта на стыке модулей.
  {
    const side = "zsu";
    const run = rawRuns[side];
    const delivered = I.getDeliveredContacts(run.state, side);
    const last = run.trace[run.trace.length - 1];
    const lastA = adaptedRuns[side].trace[adaptedRuns[side].trace.length - 1];
    if (delivered.length > 0 && last.contactsConsidered === 0 && lastA.contactsConsidered > 0) {
      finding("СТЫК МОДУЛЕЙ: getDeliveredContacts() возвращает контакты с полем side = сторона-наблюдатель (" +
        JSON.stringify(delivered[0].side) + "), а evaluateIstarTasks трактует contact.side как сторону ЦЕЛИ и отбрасывает контакт, " +
        "если side совпадает со стороной матрицы (contactsConsidered = 0). Итог: при прямой передаче getDeliveredContacts(st, side) → " +
        "evaluateIstarTasks(matrix{side}, ...) ни одна задача не переходит в found. Обходной путь без правки логики: перенести side → forSide. " +
        "Дополнительно: engine/game.js вызывает evaluateIstarTasks(...) и не сохраняет возвращённую matrix (функция чистая), " +
        "поэтому даже после исправления формата статусы задач в состоянии игры не обновятся.");
    }
    const sample = delivered[0];
    check(2, "формат: доставленный контакт содержит hex, пригодный для проверки попадания в зону",
      !!sample && !!hexOf(sample), sample);
  }

  for (const side of SIDES) {
    const run = rawRuns[side];
    const tr = run.trace;
    const at = (turn) => tr.find((s) => s.turn === turn);
    check(2, side + ": матрица собрана из 3 зон и 3 задач", run.buildLog.every((x) => x[2]) && run.matrix.zones.length === 3 && run.matrix.tasks.length === 3, run.buildLog);
    check(2, side + ": evaluateIstarTasks не мутирует входную матрицу", tr.every((s) => s.pure));

    // Ход 1: наблюдение записано, командир ещё не получил донесение.
    check(2, side + ": ход 1 — наблюдение есть, доставленных контактов 0", at(1).delivered === 0, at(1));
    // Ходы 2–4: донесения удержаны РЭБ.
    for (const t of [1, 2, 3, 4]) {
      const s = at(t);
      check(2, side + ": ход " + t + " — контакт не доставлен (очередь/РЭБ), задачи остаются active",
        s.delivered === 0 && Object.values(s.statuses).every((x) => x === "active"), s);
      check(2, side + ": ход " + t + " — нет уведомлений istar_indicator_found до доставки", s.newFound.length === 0 && s.storedFound === 0, s);
    }
    check(2, side + ": под РЭБ донесения действительно стоят в очереди", [2, 3, 4].every((t) => at(t).queued === null || at(t).queued > 0), tr.map((s) => [s.turn, s.queued]));

    // После снятия РЭБ контакты доставляются.
    const deliveredStep = tr.find((s) => s.turn >= 5 && s.delivered >= 3);
    check(2, side + ": после снятия РЭБ все 3 контакта доставлены командиру", !!deliveredStep, tr.map((s) => [s.turn, s.delivered]));
    const final = tr[tr.length - 1];
    const allFound = ["IST-1", "IST-2", "IST-3"].every((id) => final.statuses[id] === "found");
    check(2, side + ": после доставки все 3 задачи переходят в found (сырой вывод getDeliveredContacts)", allFound,
      { statuses: final.statuses, delivered: final.delivered, contactsConsidered: final.contactsConsidered });

    // Уведомления: ровно одно на задачу, правильная важность.
    const expectSev = { "IST-1": "info", "IST-2": "info", "IST-3": "high" };
    for (const id of ["IST-1", "IST-2", "IST-3"]) {
      const notes = storedFoundNotes(run.matrix, id);
      check(2, side + ": уведомление istar_indicator_found по " + id + " ровно 1 раз", notes.length === 1, { count: notes.length });
      if (notes.length) {
        check(2, side + ": важность уведомления " + id + " = " + expectSev[id] + " (" + (expectSev[id] === "high" ? "TAI" : "NAI") + ")",
          notes[0].severity === expectSev[id], notes[0]);
      }
    }
    // Дубли на последующих ходах.
    const firstAllFound = tr.find((s) => ["IST-1", "IST-2", "IST-3"].every((id) => s.statuses[id] === "found"));
    if (firstAllFound) {
      const later = tr.filter((s) => s.turn > firstAllFound.turn);
      check(2, side + ": повторные оценки на следующих ходах не создают дублей уведомлений",
        later.every((s) => s.newFound.length === 0) && storedFoundNotes(run.matrix).length === 3,
        { later: later.map((s) => [s.turn, s.newFound.length]), stored: storedFoundNotes(run.matrix).length });
    } else {
      check(2, side + ": повторные оценки на следующих ходах не создают дублей уведомлений", false,
        "задачи не перешли в found, проверка дедупликации на сыром конвейере невозможна");
    }
  }

  // Диагностический прогон с адаптером формата: показывает, что остальная логика Этапа 2 работает,
  // если контакт доходит до матрицы. Не входит в критерии приёмки.
  log("\n-- Диагностика: тот же конвейер с адаптацией формата контакта (side → forSide) --");
  const diag = {};
  for (const side of SIDES) {
    const run = adaptedRuns[side];
    const tr = run.trace;
    const at = (turn) => tr.find((s) => s.turn === turn);
    const d = {};
    d.gatedBeforeDelivery = [1, 2, 3, 4].every((t) => Object.values(at(t).statuses).every((x) => x === "active") && at(t).newFound.length === 0);
    const fin = tr[tr.length - 1];
    d.allFound = ["IST-1", "IST-2", "IST-3"].every((id) => fin.statuses[id] === "found");
    d.foundTurn = (run.matrix.tasks.find((t) => t.id === "IST-1") || {}).foundTurn ?? null;
    d.notes = storedFoundNotes(run.matrix).map((n) => n.taskId + ":" + n.severity).sort();
    d.dedup = storedFoundNotes(run.matrix).length === 3 && tr.filter((s) => s.turn > 5).every((s) => s.newFound.length === 0 || s.turn === d.foundTurn);
    diag[side] = { d, run };
    log("  " + side + ": " + JSON.stringify(d) + " | по ходам: " + tr.map((s) => s.turn + ":" + Object.values(s.statuses).map((x) => x[0]).join("") + "/d" + s.delivered).join(" "));
  }
  check("diag", "адаптированный формат: недоставленный контакт не закрывает задачи (zsu, rf)", SIDES.every((s) => diag[s].d.gatedBeforeDelivery));
  check("diag", "адаптированный формат: после доставки все 3 задачи found (zsu, rf)", SIDES.every((s) => diag[s].d.allFound), SIDES.map((s) => statuses(diag[s].run.matrix)));
  check("diag", "адаптированный формат: уведомления info/info/high, по одному на задачу (zsu, rf)",
    SIDES.every((s) => deepEqual(diag[s].d.notes, ["IST-1:info", "IST-2:info", "IST-3:high"])), SIDES.map((s) => diag[s].d.notes));

  // Контакт вне зоны / несоответствующий признак не закрывает задачу (на адаптированном формате).
  {
    const side = "zsu";
    const st = I.initIstarState(cfg, SEED);
    I.recordObservation(st, { side, targetId: "rf_armor_far", targetType: "armor", hex: [40, 50], observerId: "zsu-op-x", observerKind: "uav", turn: 1, weather: "day" });
    I.recordObservation(st, { side, targetId: "rf_infantry_in", targetType: "infantry", hex: [80, 34], observerId: "zsu-op-y", observerKind: "op", turn: 1, weather: "day" });
    I.recordObservation(st, { side, targetId: "rf_infantry_in", targetType: "infantry", hex: [80, 34], observerId: "zsu-uav-y", observerKind: "uav", turn: 1, weather: "day" });
    I.advanceIstarTurn(st, { turn: 2 });
    const dl = I.getDeliveredContacts(st, side);
    let m = buildMatrix(T, side, [BASE_ZONES[2]], [BASE_TASKS[2]]).matrix;
    const r = T.evaluateIstarTasks(m, adaptForTasks(dl.filter((c) => !c.falseContact)), 2);
    check("diag", "контакт вне зоны и пехота в TAI (признак «бронетехника») не закрывают задачу TAI",
      dl.length >= 2 && statusOf(r.matrix, "IST-3") === "active", { delivered: dl.map((c) => [c.targetId, c.type, hexOf(c)]), status: statusOf(r.matrix, "IST-3") });
  }

  // ── Критерий 3: просрочка ───────────────────────────────────────────────
  log("\n-- Критерий 3: просрочка задач --");
  const overdueRuns = {};
  for (const side of SIDES) {
    const mk = (tasks) => buildMatrix(T, side, BASE_ZONES, tasks).matrix;
    let m = mk([
      { id: "IST-1", zoneId: "NAI-1", indicator: "техника противника", dueTurn: 3 },
      { id: "IST-2", zoneId: "NAI-2", indicator: "пехота противника", dueTurn: 5 },
      { id: "IST-3", zoneId: "TAI-1", indicator: "бронетехника противника", dueTurn: null },
    ]);
    const rec = [];
    for (let t = 1; t <= 7; t++) {
      const r = T.evaluateIstarTasks(m, [], t);
      m = r.matrix;
      rec.push({ t, st: statuses(m), notes: (r.newNotifications || []).map((n) => n.type + ":" + n.taskId) });
    }
    overdueRuns[side] = rec;
    const at = (t) => rec.find((x) => x.t === t);
    check(3, side + ": при turn <= dueTurn задача без совпадения остаётся active",
      [1, 2, 3].every((t) => at(t).st["IST-1"] === "active") && [1, 2, 3, 4, 5].every((t) => at(t).st["IST-2"] === "active"), rec);
    check(3, side + ": при turn > dueTurn задача без совпадения становится overdue",
      at(4).st["IST-1"] === "overdue" && at(6).st["IST-2"] === "overdue", rec);
    check(3, side + ": задача без dueTurn не просрочивается", rec.every((x) => x.st["IST-3"] === "active"), rec);
    check(3, side + ": просрочка не порождает istar_indicator_found", rec.every((x) => !x.notes.some((n) => n.startsWith("istar_indicator_found"))), rec);
    const od = rec.flatMap((x) => x.notes).filter((n) => n === "istar_task_overdue:IST-1").length;
    check(3, side + ": уведомление о просрочке IST-1 не дублируется", od <= 1, od);

    // found не откатывается после dueTurn
    const st = I.initIstarState(cfg, SEED);
    for (const [oid, kind] of [["a", "op"], ["b", "uav"]]) {
      I.recordObservation(st, { side, targetId: otherSide(side) + "_armor_1", targetType: "armor", hex: [80, 34], observerId: side + "-" + oid, observerKind: kind, turn: 1, weather: "day" });
    }
    I.advanceIstarTurn(st, { turn: 2 });
    const dl = adaptForTasks(I.getDeliveredContacts(st, side));
    let mf = mk([{ id: "IST-3", zoneId: "TAI-1", indicator: "бронетехника противника", dueTurn: 3 }]);
    let rf = T.evaluateIstarTasks(mf, dl, 2); mf = rf.matrix;
    const foundOk = statusOf(mf, "IST-3") === "found";
    for (let t = 3; t <= 6; t++) { rf = T.evaluateIstarTasks(mf, dl, t); mf = rf.matrix; }
    check(3, side + ": задача found не откатывается в overdue при turn > dueTurn", foundOk && statusOf(mf, "IST-3") === "found", { foundOk, status: statusOf(mf, "IST-3") });
    check(3, side + ": found-задача после dueTurn не даёт повторных уведомлений", storedFoundNotes(mf, "IST-3").length === 1, storedFoundNotes(mf, "IST-3").length);

    // completed не откатывается
    if (typeof T.completeTask === "function") {
      let mc = mk([{ id: "IST-1", zoneId: "NAI-1", indicator: "техника противника", dueTurn: 2 }]);
      mc = T.completeTask(mc, "IST-1", 1).matrix;
      for (let t = 2; t <= 5; t++) mc = T.evaluateIstarTasks(mc, [], t).matrix;
      check(3, side + ": задача completed не переходит в overdue при turn > dueTurn", statusOf(mc, "IST-1") === "completed", statusOf(mc, "IST-1"));
    }

    // Позднее обнаружение: overdue → found (по шаблону правил), уведомление один раз с late.
    let ml = mk([{ id: "IST-3", zoneId: "TAI-1", indicator: "бронетехника противника", dueTurn: 2 }]);
    for (let t = 1; t <= 3; t++) ml = T.evaluateIstarTasks(ml, [], t).matrix;
    const wasOverdue = statusOf(ml, "IST-3") === "overdue";
    let rl = T.evaluateIstarTasks(ml, dl, 4); ml = rl.matrix;
    const lateNotes = foundNotes(rl.newNotifications);
    rl = T.evaluateIstarTasks(ml, dl, 5); ml = rl.matrix;
    check(3, side + ": позднее обнаружение переводит overdue → found, уведомление один раз",
      wasOverdue && statusOf(ml, "IST-3") === "found" && lateNotes.length === 1 && lateNotes[0].severity === "high" && foundNotes(rl.newNotifications).length === 0,
      { wasOverdue, status: statusOf(ml, "IST-3"), lateNotes });

    // Недоставленный контакт не спасает задачу от просрочки и не закрывает её.
    const stq = I.initIstarState(cfg, SEED);
    I.recordObservation(stq, { side, targetId: otherSide(side) + "_mech_q", targetType: "mech", hex: [70, 16], observerId: side + "-q", observerKind: "op", turn: 1, weather: "day" });
    let mq = mk([{ id: "IST-1", zoneId: "NAI-1", indicator: "техника противника", dueTurn: 3 }]);
    const qrec = [];
    for (let t = 1; t <= 5; t++) {
      I.advanceIstarTurn(stq, { turn: t, ewBySide: { [side]: "strong" } });
      mq = T.evaluateIstarTasks(mq, I.getDeliveredContacts(stq, side), t).matrix;
      qrec.push([t, I.getDeliveredContacts(stq, side).length, statusOf(mq, "IST-1")]);
    }
    check(3, side + ": контакт, удерживаемый РЭБ в очереди, не закрывает задачу; после dueTurn она overdue",
      qrec.every((x) => x[1] === 0) && qrec.find((x) => x[0] === 3)[2] === "active" && qrec.find((x) => x[0] === 4)[2] === "overdue", qrec);
  }

  // ── Критерий 4: симметрия ───────────────────────────────────────────────
  log("\n-- Критерий 4: симметрия zsu / rf --");
  const stripSide = (v) => JSON.parse(JSON.stringify(v).replace(/"(zsu|rf)/g, '"SIDE'));
  for (const mirrored of [false, true]) {
    const runs = {};
    for (const side of SIDES) runs[side] = runPipeline(I, T, cfg, side, { ewHoldUntil: 4, lastTurn: 9, mirrored, adapt: true });
    const raws = {};
    for (const side of SIDES) raws[side] = runPipeline(I, T, cfg, side, { ewHoldUntil: 4, lastTurn: 9, mirrored });
    const tag = mirrored ? "зеркальные координаты" : "одинаковые координаты";
    const proj = (run) => run.trace.map((s) => ({ turn: s.turn, delivered: s.delivered, deliveredTurns: s.deliveredTurns, statuses: s.statuses, newFound: s.newFound.map((n) => n.taskId + ":" + n.severity), newOverdue: s.newOverdue }));
    check(4, tag + ": сырой конвейер — одинаковые статусы, доставки и уведомления у zsu и rf",
      deepEqual(stripSide(proj(raws.zsu)), stripSide(proj(raws.rf))), { zsu: proj(raws.zsu), rf: proj(raws.rf) });
    check(4, tag + ": адаптированный конвейер — одинаковые переходы статусов по ходам",
      deepEqual(stripSide(proj(runs.zsu)), stripSide(proj(runs.rf))), { zsu: proj(runs.zsu), rf: proj(runs.rf) });
    const noteSig = (run) => storedFoundNotes(run.matrix).map((n) => [n.taskId, n.severity, n.turn]).sort();
    check(4, tag + ": одинаковые уведомления (задача, важность, ход)", deepEqual(noteSig(runs.zsu), noteSig(runs.rf)), { zsu: noteSig(runs.zsu), rf: noteSig(runs.rf) });
    const zonesSig = (run) => run.matrix.zones.map((z) => [z.id, z.type, z.radius]).sort();
    check(4, tag + ": матрицы сторон содержат одинаковые зоны по id/типу", deepEqual(zonesSig(runs.zsu), zonesSig(runs.rf)));
  }
  check(4, "просрочка наступает на одном и том же ходу у zsu и rf", deepEqual(overdueRuns.zsu, overdueRuns.rf), overdueRuns);

  // Симметрия лимитов уже проверена в критерии 1 для обеих сторон.
  // Детерминизм: повторный прогон с тем же seed даёт тот же след.
  {
    const a = runPipeline(I, T, cfg, "rf", { ewHoldUntil: 4, lastTurn: 9, mirrored: true, adapt: true });
    const b = runPipeline(I, T, cfg, "rf", { ewHoldUntil: 4, lastTurn: 9, mirrored: true, adapt: true });
    check(4, "повторный прогон с тем же seed детерминирован", deepEqual(a.trace, b.trace));
  }

  return summarize(results, findings, verbose);
}

function summarize(results, findings, verbose) {
  const byCriterion = {};
  for (const r of results) {
    const k = String(r.criterion);
    byCriterion[k] ||= { passed: 0, failed: 0 };
    if (r.ok) byCriterion[k].passed++; else byCriterion[k].failed++;
  }
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const acceptanceFailed = results.filter((r) => !r.ok && r.criterion !== "diag").length;
  if (verbose) {
    console.log("\n== Итог ==");
    for (const [k, v] of Object.entries(byCriterion)) {
      const label = k === "contract" ? "Контракт" : k === "diag" ? "Диагностика" : "Критерий " + k;
      console.log("  " + label + ": прошло " + v.passed + ", провалено " + v.failed);
    }
    console.log("Всего: прошло " + passed + ", провалено " + failed);
    if (findings.length) {
      console.log("\n== Найденные проблемы интеграции ==");
      for (const f of findings) console.log("  * " + f);
    }
    console.log(acceptanceFailed === 0 ? "ISTAR Этап 2: АУДИТ ПРОЙДЕН" : "ISTAR Этап 2: АУДИТ НЕ ПРОЙДЕН");
  }
  return { passed, failed, acceptanceFailed, ok: acceptanceFailed === 0, byCriterion, findings, results };
}

function safeDetail(x) {
  try { const s = typeof x === "string" ? x : JSON.stringify(x); return s && s.length > 700 ? s.slice(0, 700) + "…" : s; } catch { return String(x); }
}

const isMain = (() => {
  try { return !!process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url; } catch { return false; }
})();

if (isMain) {
  runIstarStage2Audit().then((summary) => {
    process.exit(summary.ok ? 0 : 1);
  }).catch((e) => {
    console.error("Аудит аварийно завершился:", e && e.stack ? e.stack : e);
    process.exit(1);
  });
}
