// ui/istar_editor.js — Этап 2 ISTAR: мобильный редактор зон NAI/TAI и матрицы задач разведки,
// уведомления командиру (признак обнаружен / задача просрочена).
// Чистый ES-модуль без сборщика. Работает поверх engine/istar_tasks.js (чистые функции,
// возвращают новую матрицу) и синхронизирует слой ui/istar_layer.js (setZones / setMatrix).
//
// Подключение (интеграция в ui/app.js):
//   import { createIstarEditor } from "./istar_editor.js";
//   import * as istarTasks from "../engine/istar_tasks.js";
//   const editor = createIstarEditor({
//     engine: istarTasks,                 // необязательно: модуль уже импортируется статически
//     matrix: istarMatrixForSide(side),   // матрица engine/istar_tasks.js
//     layer: ui.istarLayer,               // слой карты: зоны и матрица обновляются автоматически
//     map: ui.map,                        // ui/map.js: cellAtScreen / center
//     canvas,                             // для необязательной привязки указателя (bindPointer)
//     units: () => V().units.filter((u) => u.side === side && !u.contact),
//     turn: () => V().turn,
//     onChange: (matrix, info) => { /* сохранить матрицу стороны, refresh() */ },
//   });
//   // В обработчике тапа по карте, до обычной обработки:
//   //   const r = editor.handleMapTap(cell); if (r.handled) return;
// В разметку: <link rel="stylesheet" href="ui/istar_editor.css">

import * as istarTasksEngine from "../engine/istar_tasks.js";

export const MAX_ZONES = 3;
export const MAX_TASKS = 3;
export const MIN_ZONE_RADIUS = 1;
export const MAX_ZONE_RADIUS = 4;
export const DEFAULT_ZONE_RADIUS = 2;

/** Пресеты признаков, согласованные с data/planning/istar_tasks_template.json и группами engine/istar_tasks.js. */
export const DEFAULT_INDICATOR_PRESETS = Object.freeze([
  { id: "any_enemy", labelRu: "любой контакт противника" },
  { id: "column_move", labelRu: "Движение колонны" },
  { id: "armor_advance", labelRu: "Выдвижение бронетехники" },
  { id: "enemy_vehicles", labelRu: "техника противника" },
  { id: "enemy_armor", labelRu: "бронетехника противника" },
  { id: "artillery_position", labelRu: "Огневая позиция артиллерии" },
  { id: "enemy_fires", labelRu: "артиллерия / миномёты противника" },
  { id: "engineer_crossing", labelRu: "Инженерное оборудование / переправа" },
  { id: "troops_cp", labelRu: "Скопление живой силы / ПУ" },
  { id: "enemy_infantry", labelRu: "пехота противника" },
  { id: "uav_recon", labelRu: "Полёт БпЛА / разведка" },
  { id: "enemy_recon", labelRu: "разведка противника" },
  { id: "enemy_antitank", labelRu: "ПТРК / ПЗРК противника" },
  { id: "enemy_command", labelRu: "пункт управления противника" },
].map((p) => Object.freeze(p)));

export const TASK_STATUS_LABELS = Object.freeze({
  active: "активна",
  found: "признак найден",
  overdue: "просрочена",
  completed: "выполнена",
});

const ERROR_RU = Object.freeze({
  zone_limit_reached: "Достигнут лимит: не более 3 зон NAI/TAI.",
  task_limit_reached: "Достигнут лимит: не более 3 задач в матрице.",
  invalid_zone_type: "Неверный тип зоны: выберите NAI или TAI.",
  invalid_center: "Не удалось определить гекс на карте.",
  invalid_radius: "Радиус зоны должен быть от 1 до 4 гексов.",
  zone_geometry_missing: "У зоны нет центра.",
  zone_not_found: "Зона не найдена. Сначала поставьте зону NAI или TAI.",
  zone_type_mismatch: "Тип зоны не совпадает с задачей.",
  indicator_required: "Укажите признак для задачи.",
  invalid_due_turn: "Срок доклада должен быть целым номером хода.",
  duplicate_zone_id: "Зона с таким обозначением уже есть.",
  duplicate_task_id: "Задача с таким номером уже есть.",
  task_not_found: "Задача не найдена.",
  outside_map: "Точка вне карты.",
});

const FOUND_TYPES = new Set(["istar_indicator_found", "indicator_found", "found"]);
const OVERDUE_TYPES = new Set(["istar_task_overdue", "istar_overdue", "overdue", "task_overdue"]);

// ---------------------------------------------------------------------------
// Утилиты
// ---------------------------------------------------------------------------

function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
function isInt(n) { return typeof n === "number" && Number.isInteger(n); }
function num(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}
function clampRadius(r) {
  const n = Math.round(num(r) ?? DEFAULT_ZONE_RADIUS);
  return Math.max(MIN_ZONE_RADIUS, Math.min(MAX_ZONE_RADIUS, n));
}
function normType(t) {
  const v = String(t ?? "").trim().toUpperCase();
  return v === "NAI" || v === "TAI" ? v : null;
}
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = String(text);
  return n;
}
function btn(cls, text, label) {
  const b = el("button", cls, text);
  b.type = "button";
  if (label) b.setAttribute("aria-label", label);
  return b;
}

/** Точка -> {x, y} (odd-q, как в движке). */
export function normalizeHexPoint(p) {
  if (p == null) return null;
  let x, y;
  if (Array.isArray(p)) [x, y] = p;
  else if (typeof p === "object") {
    if (p.hex != null && p.hex !== p) return normalizeHexPoint(p.hex);
    if (Array.isArray(p.cell)) return normalizeHexPoint(p.cell);
    x = p.x ?? p.col ?? p.q;
    y = p.y ?? p.row ?? p.r;
  } else return null;
  x = num(x); y = num(y);
  if (x == null || y == null || !isInt(x) || !isInt(y)) return null;
  return { x, y };
}

function zoneCenter(z) { return z ? normalizeHexPoint(z.center) : null; }

function ensureShape(m) {
  const out = clone(m) || {};
  out.zones = Array.isArray(out.zones) ? out.zones : [];
  out.tasks = Array.isArray(out.tasks) ? out.tasks : [];
  out.notifications = Array.isArray(out.notifications) ? out.notifications : [];
  return out;
}

// ---------------------------------------------------------------------------
// Запасная реализация контракта engine/istar_tasks.js (если модуль не передан)
// ---------------------------------------------------------------------------

export const fallbackTasksApi = Object.freeze({
  MAX_ISTAR_ZONES: MAX_ZONES,
  MAX_ISTAR_TASKS: MAX_TASKS,
  createIstarMatrix(opts = {}) {
    return { schema: "frago-istar-tasks-v1", side: opts.side ?? null, zones: [], tasks: [], notifications: [] };
  },
  addZone(matrix, spec = {}) {
    const m = ensureShape(matrix);
    const type = normType(spec.type ?? spec.zoneType);
    if (!type) return { ok: false, matrix: m, zone: null, error: "invalid_zone_type" };
    if (m.zones.length >= MAX_ZONES) return { ok: false, matrix: m, zone: null, error: "zone_limit_reached" };
    const center = normalizeHexPoint(spec.center ?? spec);
    if (!center) return { ok: false, matrix: m, zone: null, error: "invalid_center" };
    let id = spec.id;
    if (!id) { let n = 1; const ids = new Set(m.zones.map((z) => z.id)); while (ids.has(type + "-" + n)) n++; id = type + "-" + n; }
    const zone = { id, type, label: spec.label != null ? String(spec.label) : id, center, radius: Math.max(0, Math.round(num(spec.radius) ?? 0)), cells: [], note: spec.note ?? "", phaseId: spec.phaseId ?? null };
    m.zones.push(zone);
    return { ok: true, matrix: m, zone: clone(zone), error: null };
  },
  removeZone(matrix, zoneId) {
    const m = ensureShape(matrix);
    const i = m.zones.findIndex((z) => z.id === zoneId);
    if (i < 0) return { ok: false, matrix: m, removedZone: null, removedTaskIds: [], error: "zone_not_found" };
    const [removedZone] = m.zones.splice(i, 1);
    const removedTaskIds = m.tasks.filter((t) => t.zoneId === zoneId).map((t) => t.id);
    m.tasks = m.tasks.filter((t) => t.zoneId !== zoneId);
    return { ok: true, matrix: m, removedZone, removedTaskIds, error: null };
  },
  addTask(matrix, spec = {}) {
    const m = ensureShape(matrix);
    if (m.tasks.length >= MAX_TASKS) return { ok: false, matrix: m, task: null, error: "task_limit_reached" };
    const zone = m.zones.find((z) => z.id === spec.zoneId);
    if (!zone) return { ok: false, matrix: m, task: null, error: "zone_not_found" };
    const indicator = String(spec.indicator ?? "").trim();
    if (!indicator) return { ok: false, matrix: m, task: null, error: "indicator_required" };
    let id = spec.id;
    if (!id) { let n = 1; const ids = new Set(m.tasks.map((t) => t.id)); while (ids.has("T-" + n)) n++; id = "T-" + n; }
    const task = { id, zoneId: zone.id, zoneType: zone.type, indicator, assigneeUnitId: spec.assigneeUnitId ?? null, dueTurn: spec.dueTurn ?? null, note: spec.note ?? "", status: "active", phaseId: spec.phaseId ?? null };
    m.tasks.push(task);
    return { ok: true, matrix: m, task: clone(task), error: null };
  },
  removeTask(matrix, taskId) {
    const m = ensureShape(matrix);
    const i = m.tasks.findIndex((t) => t.id === taskId);
    if (i < 0) return { ok: false, matrix: m, removedTask: null, error: "task_not_found" };
    const [removedTask] = m.tasks.splice(i, 1);
    return { ok: true, matrix: m, removedTask, error: null };
  },
});

// ---------------------------------------------------------------------------
// Уведомления командиру
// ---------------------------------------------------------------------------

const toastHosts = new WeakMap();

function toastHost(container, position) {
  const root = container || document.body;
  let host = toastHosts.get(root);
  if (!host || !host.isConnected) {
    host = el("div", "istar-toast-host");
    host.setAttribute("role", "region");
    host.setAttribute("aria-label", "Уведомления командиру ISTAR");
    root.appendChild(host);
    toastHosts.set(root, host);
  }
  host.classList.toggle("istar-toast-bottom", position === "bottom");
  return host;
}

function eventKind(ev) {
  const t = String(ev && (ev.type ?? ev.kind ?? ev.event) || "").toLowerCase();
  if (FOUND_TYPES.has(t)) return "found";
  if (OVERDUE_TYPES.has(t)) return "overdue";
  if (ev && ev.status === "overdue") return "overdue";
  if (ev && ev.status === "found") return "found";
  return null;
}

/**
 * Показать уведомление командиру.
 * @param {object} event уведомление engine/istar_tasks.js: {type:"istar_indicator_found"|"istar_task_overdue", zoneId, zoneType, indicator, assigneeUnitId, turn, taskId, ...}
 *   Также принимаются type "overdue" / "found" и результат evaluateIstarTasks ({newNotifications:[...]}).
 * @param {{container?:Element, duration?:number, position?:"top"|"bottom", onFocus?:Function, resolveUnit?:Function, resolveZone?:Function, currentTurn?:number}} [options]
 * @returns {{el:Element, close:Function}|Array|null}
 */
export function showIstarToast(event, options = {}) {
  if (typeof document === "undefined" || !event) return null;
  if (Array.isArray(event)) return event.map((e) => showIstarToast(e, options)).filter(Boolean);
  if (Array.isArray(event.newNotifications)) return showIstarToast(event.newNotifications, options);
  const kind = eventKind(event);
  if (!kind) return null;
  const host = toastHost(options.container, options.position);
  const maxVisible = options.maxVisible ?? 3;
  while (host.children.length >= maxVisible) host.firstElementChild.remove();

  const zoneId = event.zoneId ?? event.zone ?? "";
  const zoneType = normType(event.zoneType) || (String(zoneId).toUpperCase().startsWith("TAI") ? "TAI" : "NAI");
  const zoneObj = typeof options.resolveZone === "function" ? options.resolveZone(zoneId) : null;
  const zoneLabel = zoneObj && zoneObj.label && zoneObj.label !== zoneId ? " («" + zoneObj.label + "»)" : "";
  const unitName = event.assigneeName || (typeof options.resolveUnit === "function" ? options.resolveUnit(event.assigneeUnitId) : null) || event.assigneeUnitId || null;
  const source = event.source || event.sourceRu || event.observer || null;

  const t = el("div", "istar-toast istar-toast-" + kind + (kind === "found" && zoneType === "TAI" ? " istar-toast-tai" : ""));
  t.setAttribute("role", kind === "found" && zoneType === "TAI" ? "alert" : "status");
  t.dataset.kind = kind;
  if (event.taskId) t.dataset.taskId = event.taskId;
  if (zoneId) t.dataset.zoneId = zoneId;

  const icon = el("span", "istar-toast-icon", kind === "found" ? (zoneType === "TAI" ? "◎" : "◉") : "⏱");
  icon.setAttribute("aria-hidden", "true");
  const body = el("div", "istar-toast-body");
  const kicker = el("div", "istar-toast-kicker", "ISTAR · командиру");
  const title = el("div", "istar-toast-title", kind === "found"
    ? "Признак обнаружен — " + (zoneId || "зона")
    : "Задача просрочена — " + (zoneId || event.taskId || "задача"));
  body.append(kicker, title);

  const rows = el("dl", "istar-toast-rows");
  const addRow = (k, v) => {
    if (v == null || v === "") return;
    rows.append(el("dt", null, k), el("dd", null, v));
  };
  addRow("Зона", (zoneId || "—") + zoneLabel + (zoneType ? " · " + (zoneType === "TAI" ? "поражение" : "наблюдение") : ""));
  addRow("Признак", event.indicator);
  if (kind === "found") {
    addRow("Источник", source || unitName);
    addRow("Ход", event.turn);
    if (event.late) addRow("Отметка", "обнаружено после срока");
  } else {
    addRow("Ответственный", unitName || "не назначен");
    addRow("Срок доклада", event.dueTurn != null ? "до хода " + event.dueTurn : null);
    addRow("Текущий ход", event.turn ?? options.currentTurn);
  }
  body.append(rows);
  if (event.messageRu && !rows.children.length) body.append(el("div", "istar-toast-msg", event.messageRu));

  const close = btn("istar-toast-close", "×", "Закрыть уведомление");
  t.append(icon, body, close);

  let timer = null;
  const api = {
    el: t,
    close() {
      if (timer) clearTimeout(timer);
      timer = null;
      if (!t.isConnected) return;
      t.classList.add("istar-toast-leaving");
      setTimeout(() => t.remove(), 160);
    },
  };
  close.addEventListener("click", (e) => { e.stopPropagation(); api.close(); });
  if (typeof options.onFocus === "function") {
    body.classList.add("istar-toast-focusable");
    body.tabIndex = 0;
    body.setAttribute("role", "button");
    const focus = () => options.onFocus(event, zoneObj);
    body.addEventListener("click", focus);
    body.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); focus(); } });
  }
  host.appendChild(t);
  const duration = options.duration ?? (kind === "overdue" ? 9000 : 8000);
  if (duration > 0) timer = setTimeout(api.close, duration);
  return api;
}

export function clearIstarToasts(container) {
  const host = toastHosts.get(container || document.body);
  if (host) host.replaceChildren();
}

// ---------------------------------------------------------------------------
// Редактор
// ---------------------------------------------------------------------------

/**
 * Создаёт редактор зон NAI/TAI и матрицы задач ISTAR.
 * @param {object} [options]
 * @param {object} [options.engine|options.tasksApi] модуль engine/istar_tasks.js (по умолчанию импортируется статически)
 * @param {object} [options.matrix] начальная матрица
 * @param {Function} [options.getMatrix] источник матрицы (если хранится снаружи)
 * @param {object} [options.layer] слой createIstarLayer (setZones / setMatrix)
 * @param {object} [options.map] карта ui/map.js (cellAtScreen, center)
 * @param {object|Function} [options.view] вид как у слоя ISTAR ({map} или {hexToScreen})
 * @param {HTMLCanvasElement} [options.canvas]
 * @param {boolean} [options.bindPointer=false] самостоятельно ловить тапы по canvas
 * @param {Array|Function} [options.units|options.getUnits] дружественные подразделения
 * @param {number|Function} [options.turn|options.getTurn]
 * @param {Array} [options.indicatorPresets]
 * @param {Element} [options.container=document.body]
 * @param {Function} [options.onChange] (matrix, {action, ...})
 * @param {Function} [options.onFocusZone] (zone) — фокус карты на зоне (тап по уведомлению / «Показать»)
 * @param {Function} [options.onRequestRedraw]
 * @param {boolean} [options.showLauncher=false] плавающая кнопка «ISTAR»
 */
export function createIstarEditor(options = {}) {
  const api = Object.assign({}, fallbackTasksApi, istarTasksEngine || {}, options.engine || options.tasksApi || {});
  const container = options.container || document.body;
  const canvas = options.canvas || (options.map && options.map.ctx && options.map.ctx.canvas) || null;

  const state = {
    matrix: ensureShape(options.matrix ?? (typeof options.getMatrix === "function" ? options.getMatrix() : null) ?? api.createIstarMatrix({ side: options.side })),
    open: false,
    tab: "zones",
    placing: false,
    placeType: "NAI",
    placeRadius: DEFAULT_ZONE_RADIUS,
    selectedZoneId: null,
    movingZoneId: null,
    turn: 1,
    units: [],
    message: null,
    messageKind: "info",
    taskDraftOpen: false,
    destroyed: false,
  };

  const presets = normalizePresets(options.indicatorPresets ?? api.INDICATOR_PRESETS ?? DEFAULT_INDICATOR_PRESETS);
  const toasts = [];
  const seenEvents = new Set();

  function normalizePresets(list) {
    const src = Array.isArray(list) && list.length ? list : DEFAULT_INDICATOR_PRESETS;
    return src.map((p) => (typeof p === "string" ? { id: p, labelRu: p } : { id: p.id ?? p.labelRu ?? p.label, labelRu: p.labelRu ?? p.label ?? p.name ?? String(p.id) }));
  }

  function currentTurn() {
    const src = options.getTurn ?? options.turn;
    const v = typeof src === "function" ? src() : src;
    const n = num(v);
    return n != null ? n : state.turn;
  }

  function unitsList() {
    const src = options.getUnits ?? options.units;
    let list = typeof src === "function" ? src() : src;
    if (list && !Array.isArray(list) && typeof list === "object") list = Object.values(list);
    if (!Array.isArray(list)) list = state.units;
    const side = options.side ?? state.matrix.side;
    return list.filter((u) => u && u.id != null && (!side || !u.side || String(u.side).toLowerCase() === String(side).toLowerCase()) && !u.contact);
  }
  function unitName(id) {
    if (id == null) return null;
    const u = unitsList().find((x) => String(x.id) === String(id)) || state.units.find((x) => String(x.id) === String(id));
    return u ? (u.name || u.label || u.shortName || String(u.id)) : String(id);
  }

  // --- DOM каркас ---
  const root = el("section", "istar-ed");
  root.setAttribute("aria-label", "Редактор ISTAR: зоны NAI/TAI и матрица задач");
  root.hidden = true;
  const head = el("header", "istar-ed-head");
  const titleWrap = el("div", "istar-ed-titlewrap");
  titleWrap.append(el("span", "istar-ed-kicker", "ISTAR · Этап 2"), el("h2", "istar-ed-title", "Зоны и задачи разведки"));
  const closeBtn = btn("istar-ed-iconbtn istar-ed-close", "×", "Закрыть редактор ISTAR");
  head.append(titleWrap, closeBtn);

  const tabs = el("div", "istar-ed-tabs");
  tabs.setAttribute("role", "tablist");
  const tabZones = btn("istar-ed-tab", "Зоны NAI/TAI");
  const tabTasks = btn("istar-ed-tab", "Матрица задач");
  tabZones.dataset.tab = "zones"; tabTasks.dataset.tab = "tasks";
  tabZones.setAttribute("role", "tab"); tabTasks.setAttribute("role", "tab");
  tabs.append(tabZones, tabTasks);

  const msg = el("div", "istar-ed-msg");
  msg.setAttribute("role", "status");
  msg.hidden = true;

  const bodyEl = el("div", "istar-ed-body");
  const zonesPane = el("div", "istar-ed-pane istar-ed-pane-zones");
  const tasksPane = el("div", "istar-ed-pane istar-ed-pane-tasks");
  bodyEl.append(zonesPane, tasksPane);
  root.append(head, tabs, msg, bodyEl);
  container.appendChild(root);

  const placeBar = el("div", "istar-ed-placebar");
  placeBar.hidden = true;
  placeBar.setAttribute("role", "status");
  container.appendChild(placeBar);

  let launcher = null;
  if (options.showLauncher) {
    launcher = btn("istar-ed-launcher", "ISTAR", "Открыть редактор ISTAR");
    launcher.addEventListener("click", () => editor.toggle());
    container.appendChild(launcher);
  }

  function setMessage(text, kind = "info") {
    state.message = text || null;
    state.messageKind = kind;
    msg.hidden = !text;
    msg.textContent = text || "";
    msg.dataset.kind = kind;
  }

  function syncLayer() {
    const layer = options.layer;
    if (layer) {
      try {
        if (typeof layer.setZones === "function") layer.setZones(state.matrix.zones.map((z) => Object.assign({}, z, { selected: z.id === state.selectedZoneId })));
        if (typeof layer.setMatrix === "function") layer.setMatrix(state.matrix);
      } catch (_) { /* слой не обязателен */ }
    }
    if (typeof options.onRequestRedraw === "function") options.onRequestRedraw();
  }

  function commit(matrix, info) {
    state.matrix = ensureShape(matrix);
    syncLayer();
    render();
    if (typeof options.onChange === "function") options.onChange(state.matrix, info || {});
  }

  function errText(code) { return ERROR_RU[code] || ("Не удалось выполнить действие" + (code ? " (" + code + ")" : "") + "."); }

  // --- координаты ---
  function viewObj() {
    const v = typeof options.view === "function" ? options.view() : options.view;
    return v || {};
  }
  function mapObj() {
    const v = viewObj();
    return options.map || v.map || (v.center || v.cellAtScreen ? v : null);
  }
  function screenToHex(sx, sy) {
    const map = mapObj();
    const v = viewObj();
    const fn = v.screenToHex || v.cellAtScreen || (map && map.cellAtScreen);
    if (typeof fn === "function") {
      const owner = fn === v.screenToHex || fn === v.cellAtScreen ? v : map;
      let x = sx, y = sy;
      if (canvas && options.screenRelativeToCanvas) {
        const r = canvas.getBoundingClientRect();
        x -= r.left; y -= r.top;
      }
      const c = fn.call(owner, x, y);
      return normalizeHexPoint(c);
    }
    return null;
  }

  /**
   * Приводит аргумент тапа к гексу.
   * Гекс: {col,row} | {x,y} | {q,r} | [col,row] | {hex}. Экран: {clientX,clientY} | {sx,sy} | {x,y,coords:"screen"} | событие указателя.
   */
  function resolveTapHex(input, opts = {}) {
    if (input == null) return null;
    if (typeof input === "object" && !Array.isArray(input)) {
      const isScreen = opts.coords === "screen" || input.coords === "screen" || input.clientX != null || input.sx != null || input.screenX != null;
      if (isScreen) {
        let sx = num(input.clientX ?? input.sx ?? input.screenX ?? input.x);
        let sy = num(input.clientY ?? input.sy ?? input.screenY ?? input.y);
        if (sx == null || sy == null) return null;
        if (opts.relativeToCanvas && canvas) { const r = canvas.getBoundingClientRect(); sx -= r.left; sy -= r.top; }
        return screenToHex(sx, sy);
      }
    }
    if (Array.isArray(input) && opts.coords === "screen") return screenToHex(input[0], input[1]);
    return normalizeHexPoint(input);
  }

  function zoneAtHex(hex) {
    if (!hex) return null;
    const zones = state.matrix.zones;
    const center = zones.find((z) => { const c = zoneCenter(z); return c && c.x === hex.x && c.y === hex.y; });
    if (center) return center;
    if (typeof api.isPointInZone === "function") {
      // Самая маленькая зона, содержащая гекс.
      const inside = zones.filter((z) => { try { return api.isPointInZone(hex, z); } catch (_) { return false; } });
      inside.sort((a, b) => (a.radius ?? 0) - (b.radius ?? 0));
      return inside[0] || null;
    }
    return null;
  }

  // --- операции с зонами ---
  function addZoneAt(hex, spec = {}) {
    if (!hex) { setMessage(ERROR_RU.outside_map, "warn"); render(); return { ok: false, error: "outside_map" }; }
    const type = normType(spec.type) || state.placeType;
    const radius = clampRadius(spec.radius ?? state.placeRadius);
    const res = api.addZone(state.matrix, { type, center: { x: hex.x, y: hex.y }, radius, label: spec.label });
    if (!res || !res.ok) {
      const code = res && res.error;
      setMessage(errText(code), "warn");
      if (code === "zone_limit_reached") state.placing = false;
      render();
      return { ok: false, error: code || "failed" };
    }
    state.selectedZoneId = res.zone.id;
    state.placing = false;
    setMessage("Зона " + res.zone.id + " поставлена: центр " + hex.x + ", " + hex.y + ", радиус " + radius + ".", "ok");
    commit(res.matrix, { action: "addZone", zone: res.zone });
    return { ok: true, zone: res.zone };
  }

  /** Правка зоны без потери привязанных задач (removeZone движка удаляет задачи зоны). */
  function updateZone(zoneId, patch = {}) {
    const m = ensureShape(state.matrix);
    if (typeof api.updateZone === "function") {
      const r = api.updateZone(state.matrix, zoneId, patch);
      if (r && r.ok) { commit(r.matrix, { action: "updateZone", zoneId }); return { ok: true }; }
      if (r && r.error) { setMessage(errText(r.error), "warn"); render(); return { ok: false, error: r.error }; }
    }
    const z = m.zones.find((x) => x.id === zoneId);
    if (!z) { setMessage(errText("zone_not_found"), "warn"); render(); return { ok: false, error: "zone_not_found" }; }
    if (patch.type != null) {
      const t = normType(patch.type);
      if (!t) return { ok: false, error: "invalid_zone_type" };
      const oldAuto = !z.label || z.label === z.id;
      z.type = t;
      if (oldAuto) z.label = z.id;
      for (const task of m.tasks) if (task.zoneId === z.id) task.zoneType = t;
    }
    if (patch.radius != null) z.radius = clampRadius(patch.radius);
    if (patch.label != null) z.label = String(patch.label).trim() || z.id;
    if (patch.note != null) z.note = String(patch.note);
    if (patch.center != null) {
      const c = normalizeHexPoint(patch.center);
      if (!c) { setMessage(errText("invalid_center"), "warn"); render(); return { ok: false, error: "invalid_center" }; }
      z.center = c;
    }
    commit(m, { action: "updateZone", zoneId, zone: clone(z) });
    return { ok: true, zone: clone(z) };
  }

  function deleteZone(zoneId) {
    const res = api.removeZone(state.matrix, zoneId);
    if (!res || !res.ok) { setMessage(errText(res && res.error), "warn"); render(); return { ok: false }; }
    if (state.selectedZoneId === zoneId) state.selectedZoneId = null;
    if (state.movingZoneId === zoneId) state.movingZoneId = null;
    const n = (res.removedTaskIds || []).length;
    setMessage("Зона " + zoneId + " удалена" + (n ? ", вместе с задачами: " + n : "") + ".", "ok");
    commit(res.matrix, { action: "removeZone", zoneId, removedTaskIds: res.removedTaskIds || [] });
    return { ok: true };
  }

  // --- операции с задачами ---
  function addTask(spec) {
    const res = api.addTask(state.matrix, spec);
    if (!res || !res.ok) { setMessage(errText(res && res.error), "warn"); render(); return { ok: false, error: res && res.error }; }
    state.taskDraftOpen = false;
    setMessage("Задача " + res.task.id + " добавлена.", "ok");
    commit(res.matrix, { action: "addTask", task: res.task });
    return { ok: true, task: res.task };
  }

  function updateTask(taskId, patch = {}) {
    if (typeof api.updateTask === "function") {
      const r = api.updateTask(state.matrix, taskId, patch);
      if (r && r.ok) { commit(r.matrix, { action: "updateTask", taskId }); return { ok: true }; }
    }
    const m = ensureShape(state.matrix);
    const t = m.tasks.find((x) => x.id === taskId);
    if (!t) { setMessage(errText("task_not_found"), "warn"); render(); return { ok: false, error: "task_not_found" }; }
    if (patch.zoneId != null) {
      const z = m.zones.find((x) => x.id === patch.zoneId);
      if (!z) { setMessage(errText("zone_not_found"), "warn"); render(); return { ok: false, error: "zone_not_found" }; }
      t.zoneId = z.id; t.zoneType = z.type;
    }
    if (patch.indicator != null) {
      const ind = String(patch.indicator).trim();
      if (!ind) { setMessage(errText("indicator_required"), "warn"); render(); return { ok: false, error: "indicator_required" }; }
      t.indicator = ind;
    }
    if (patch.assigneeUnitId !== undefined) t.assigneeUnitId = patch.assigneeUnitId ? String(patch.assigneeUnitId) : null;
    if (patch.dueTurn !== undefined) {
      const d = patch.dueTurn == null || patch.dueTurn === "" ? null : num(patch.dueTurn);
      if (d != null && (!isInt(d) || d < 0)) { setMessage(errText("invalid_due_turn"), "warn"); render(); return { ok: false }; }
      t.dueTurn = d;
    }
    if (patch.note != null) t.note = String(patch.note);
    commit(m, { action: "updateTask", taskId, task: clone(t) });
    return { ok: true };
  }

  function deleteTask(taskId) {
    const res = api.removeTask(state.matrix, taskId);
    if (!res || !res.ok) { setMessage(errText(res && res.error), "warn"); render(); return { ok: false }; }
    setMessage("Задача " + taskId + " удалена.", "ok");
    commit(res.matrix, { action: "removeTask", taskId });
    return { ok: true };
  }

  function completeTask(taskId) {
    if (typeof api.completeTask !== "function") return { ok: false };
    const res = api.completeTask(state.matrix, taskId, currentTurn());
    if (!res || !res.ok) return { ok: false };
    setMessage("Задача " + taskId + " отмечена выполненной.", "ok");
    commit(res.matrix, { action: "completeTask", taskId });
    return { ok: true };
  }

  // --- отрисовка: зоны ---
  function segmented(values, current, onPick, cls) {
    const wrap = el("div", "istar-ed-seg " + (cls || ""));
    wrap.setAttribute("role", "group");
    for (const v of values) {
      const b = btn("istar-ed-segbtn" + (v.value === current ? " istar-ed-on" : "") + (v.cls ? " " + v.cls : ""), v.label);
      b.dataset.value = String(v.value);
      b.setAttribute("aria-pressed", String(v.value === current));
      b.addEventListener("click", () => onPick(v.value));
      wrap.appendChild(b);
    }
    return wrap;
  }

  function radiusPicker(current, onPick, name) {
    const wrap = el("div", "istar-ed-radius");
    wrap.dataset.radiusFor = name;
    const minus = btn("istar-ed-step", "−", "Уменьшить радиус");
    minus.disabled = current <= MIN_ZONE_RADIUS;
    minus.addEventListener("click", () => onPick(clampRadius(current - 1)));
    const val = el("output", "istar-ed-radiusval", current + " гекс.");
    const plus = btn("istar-ed-step", "+", "Увеличить радиус");
    plus.disabled = current >= MAX_ZONE_RADIUS;
    plus.addEventListener("click", () => onPick(clampRadius(current + 1)));
    wrap.append(minus, val, plus);
    return wrap;
  }

  function field(labelText, control) {
    const l = el("label", "istar-ed-field");
    l.append(el("span", "istar-ed-label", labelText), control);
    return l;
  }

  function renderZones() {
    zonesPane.replaceChildren();
    const zones = state.matrix.zones;
    const full = zones.length >= MAX_ZONES;

    const tool = el("div", "istar-ed-card istar-ed-placetool");
    const toolHead = el("div", "istar-ed-row istar-ed-between");
    toolHead.append(el("span", "istar-ed-subtitle", "Новая зона"), el("span", "istar-ed-counter istar-ed-zonecount", zones.length + " / " + MAX_ZONES));
    tool.append(toolHead);
    const typeSeg = segmented([
      { value: "NAI", label: "NAI · наблюдение", cls: "istar-ed-nai" },
      { value: "TAI", label: "TAI · поражение", cls: "istar-ed-tai" },
    ], state.placeType, (v) => { state.placeType = v; render(); }, "istar-ed-typeseg");
    tool.append(field("Тип зоны", typeSeg));
    tool.append(field("Радиус (1–4 гекса)", radiusPicker(state.placeRadius, (r) => { state.placeRadius = r; render(); }, "new")));
    const placeBtn = btn("istar-ed-btn istar-ed-primary istar-ed-placebtn", state.placing ? "Отменить постановку" : "+ Зона " + state.placeType);
    placeBtn.disabled = full && !state.placing;
    placeBtn.setAttribute("aria-pressed", String(state.placing));
    placeBtn.addEventListener("click", () => { if (state.placing) editor.cancelZonePlacement(); else editor.startZonePlacement(); });
    tool.append(placeBtn);
    const hint = el("p", "istar-ed-hint", full
      ? "Поставлено 3 / 3 зоны. Удалите одну из зон, чтобы поставить новую."
      : state.placing
        ? "Коснитесь гекса на карте, чтобы поставить зону " + state.placeType + "."
        : "Нажмите «+ Зона», затем коснитесь гекса на карте. Существующую зону можно выбрать в списке или касанием её центра.");
    if (full) hint.classList.add("istar-ed-hint-warn");
    tool.append(hint);
    zonesPane.append(tool);

    const list = el("div", "istar-ed-list istar-ed-zonelist");
    if (!zones.length) list.append(el("p", "istar-ed-empty", "Зон пока нет."));
    for (const z of zones) {
      const selected = z.id === state.selectedZoneId;
      const card = el("div", "istar-ed-card istar-ed-zone" + (selected ? " istar-ed-selected" : ""));
      card.dataset.zoneId = z.id;
      const row = btn("istar-ed-zonehead", null);
      row.setAttribute("aria-expanded", String(selected));
      const badge = el("span", "istar-ed-badge " + (z.type === "TAI" ? "istar-ed-badge-tai" : "istar-ed-badge-nai"), z.type);
      const c = zoneCenter(z);
      const info = el("span", "istar-ed-zoneinfo");
      info.append(el("span", "istar-ed-zonename", z.label && z.label !== z.id ? z.id + " · " + z.label : z.id));
      info.append(el("span", "istar-ed-zonemeta", (c ? "центр " + c.x + ", " + c.y : "без центра") + " · радиус " + (z.radius ?? 0)));
      row.append(badge, info, el("span", "istar-ed-chev", selected ? "▾" : "▸"));
      row.addEventListener("click", () => { state.selectedZoneId = selected ? null : z.id; state.movingZoneId = null; syncLayer(); render(); });
      card.append(row);

      if (selected) {
        const ed = el("div", "istar-ed-zoneedit");
        ed.append(field("Тип", segmented([
          { value: "NAI", label: "NAI", cls: "istar-ed-nai" },
          { value: "TAI", label: "TAI", cls: "istar-ed-tai" },
        ], z.type, (v) => { if (v !== z.type) updateZone(z.id, { type: v }); }, "istar-ed-zonetype")));
        ed.append(field("Радиус", radiusPicker(clampRadius(z.radius ?? DEFAULT_ZONE_RADIUS), (r) => updateZone(z.id, { radius: r }), z.id)));
        const label = el("input", "istar-ed-input istar-ed-zonelabel");
        label.type = "text"; label.maxLength = 60; label.value = z.label || "";
        label.placeholder = z.id;
        label.addEventListener("change", () => updateZone(z.id, { label: label.value }));
        ed.append(field("Подпись", label));
        const actions = el("div", "istar-ed-actions");
        const move = btn("istar-ed-btn istar-ed-movebtn" + (state.movingZoneId === z.id ? " istar-ed-on" : ""), state.movingZoneId === z.id ? "Отменить перенос" : "Перенести");
        move.addEventListener("click", () => {
          if (state.movingZoneId === z.id) { state.movingZoneId = null; setMessage(null); }
          else { state.movingZoneId = z.id; state.placing = false; setMessage("Коснитесь нового гекса для центра зоны " + z.id + ".", "info"); }
          render();
        });
        const show = btn("istar-ed-btn istar-ed-showbtn", "Показать");
        show.addEventListener("click", () => focusZone(z));
        const del = btn("istar-ed-btn istar-ed-danger istar-ed-delzone", "Удалить");
        del.addEventListener("click", () => {
          const linked = state.matrix.tasks.filter((t) => t.zoneId === z.id).length;
          if (linked && del.dataset.confirm !== "1") {
            del.dataset.confirm = "1";
            del.textContent = "Удалить с задачами (" + linked + ")?";
            return;
          }
          deleteZone(z.id);
        });
        actions.append(move, show, del);
        ed.append(actions);
        card.append(ed);
      }
      list.append(card);
    }
    zonesPane.append(list);
  }

  // --- отрисовка: задачи ---
  function zoneSelect(current) {
    const s = el("select", "istar-ed-input istar-ed-select istar-ed-zonesel");
    for (const z of state.matrix.zones) {
      const o = el("option", null, z.id + (z.label && z.label !== z.id ? " · " + z.label : "") + " (" + z.type + ")");
      o.value = z.id;
      s.append(o);
    }
    if (current) s.value = current;
    return s;
  }

  function indicatorControl(current) {
    const wrap = el("div", "istar-ed-indwrap");
    const s = el("select", "istar-ed-input istar-ed-select istar-ed-indsel");
    let matched = false;
    for (const p of presets) {
      const o = el("option", null, p.labelRu);
      o.value = p.labelRu;
      if (current && p.labelRu === current) matched = true;
      s.append(o);
    }
    const custom = el("option", null, "Свой признак…");
    custom.value = "__custom__";
    s.append(custom);
    const inp = el("input", "istar-ed-input istar-ed-indcustom");
    inp.type = "text"; inp.maxLength = 80; inp.placeholder = "Свой признак";
    inp.hidden = true;
    if (current && !matched) { s.value = "__custom__"; inp.hidden = false; inp.value = current; }
    else if (current) s.value = current;
    s.addEventListener("change", () => { inp.hidden = s.value !== "__custom__"; if (!inp.hidden) inp.focus(); });
    wrap.append(s, inp);
    wrap.getValue = () => (s.value === "__custom__" ? inp.value.trim() : s.value);
    return wrap;
  }

  function unitSelect(current) {
    const s = el("select", "istar-ed-input istar-ed-select istar-ed-unitsel");
    const none = el("option", null, "Не назначен");
    none.value = "";
    s.append(none);
    const list = unitsList();
    for (const u of list) {
      const o = el("option", null, u.name || u.label || String(u.id));
      o.value = String(u.id);
      s.append(o);
    }
    if (current && !list.some((u) => String(u.id) === String(current))) {
      const o = el("option", null, String(current));
      o.value = String(current);
      s.append(o);
    }
    s.value = current ? String(current) : "";
    return s;
  }

  function dueControl(value, minTurn) {
    const wrap = el("div", "istar-ed-due");
    const minus = btn("istar-ed-step", "−", "Срок раньше");
    const inp = el("input", "istar-ed-input istar-ed-dueinput");
    inp.type = "number"; inp.inputMode = "numeric"; inp.step = "1";
    inp.min = String(minTurn);
    inp.value = String(value);
    inp.setAttribute("aria-label", "Срок доклада, ход");
    const plus = btn("istar-ed-step", "+", "Срок позже");
    const fix = () => { let v = Math.round(num(inp.value) ?? minTurn); if (v < minTurn) v = minTurn; inp.value = String(v); };
    minus.addEventListener("click", () => { fix(); inp.value = String(Math.max(minTurn, Number(inp.value) - 1)); });
    plus.addEventListener("click", () => { fix(); inp.value = String(Number(inp.value) + 1); });
    inp.addEventListener("change", fix);
    wrap.append(minus, inp, plus);
    wrap.getValue = () => { fix(); return Number(inp.value); };
    return wrap;
  }

  function statusBadge(t) {
    const st = t.status || "active";
    return el("span", "istar-ed-status istar-ed-status-" + st, TASK_STATUS_LABELS[st] || st);
  }

  function taskForm(task) {
    const isNew = !task;
    const turn = currentTurn();
    const form = el("div", "istar-ed-card istar-ed-taskform");
    form.dataset.taskForm = isNew ? "new" : task.id;
    const zs = zoneSelect(task ? task.zoneId : null);
    form.append(field("Зона", zs));
    const ind = indicatorControl(task ? task.indicator : null);
    form.append(field("Признак", ind));
    const us = unitSelect(task ? task.assigneeUnitId : null);
    form.append(field("Ответственный отряд", us));
    const minTurn = isNew ? turn + 1 : 0;
    const due = dueControl(task && task.dueTurn != null ? task.dueTurn : turn + 2, minTurn);
    form.append(field("Срок доклада (ход)", due));
    const note = el("textarea", "istar-ed-input istar-ed-note");
    note.rows = 2; note.maxLength = 200; note.placeholder = "Примечание";
    note.value = task ? (task.note || "") : "";
    form.append(field("Примечание", note));
    const actions = el("div", "istar-ed-actions");
    const save = btn("istar-ed-btn istar-ed-primary istar-ed-savetask", isNew ? "Добавить задачу" : "Сохранить");
    save.addEventListener("click", () => {
      const spec = { zoneId: zs.value, indicator: ind.getValue(), assigneeUnitId: us.value || null, dueTurn: due.getValue(), note: note.value.trim() };
      if (!spec.zoneId) { setMessage("Сначала поставьте зону NAI или TAI.", "warn"); render(); return; }
      if (isNew) addTask(spec); else updateTask(task.id, spec);
    });
    const cancel = btn("istar-ed-btn istar-ed-canceltask", "Отмена");
    cancel.addEventListener("click", () => { if (isNew) state.taskDraftOpen = false; else state.editingTaskId = null; render(); });
    actions.append(save, cancel);
    form.append(actions);
    return form;
  }

  function renderTasks() {
    tasksPane.replaceChildren();
    const tasks = state.matrix.tasks;
    const zones = state.matrix.zones;
    const headRow = el("div", "istar-ed-row istar-ed-between");
    headRow.append(el("span", "istar-ed-subtitle", "Матрица задач"), el("span", "istar-ed-counter istar-ed-taskcount", tasks.length + " / " + MAX_TASKS));
    tasksPane.append(headRow);

    const list = el("div", "istar-ed-list istar-ed-tasklist");
    if (!tasks.length) list.append(el("p", "istar-ed-empty", "Задач пока нет."));
    for (const t of tasks) {
      const card = el("div", "istar-ed-card istar-ed-task");
      card.dataset.taskId = t.id;
      if (state.editingTaskId === t.id) { card.append(taskForm(t)); list.append(card); continue; }
      const top = el("div", "istar-ed-row istar-ed-between");
      const z = zones.find((x) => x.id === t.zoneId);
      top.append(el("span", "istar-ed-taskid", t.id + " · " + (t.zoneId || "—") + (z ? "" : " (зона удалена)")), statusBadge(t));
      card.append(top);
      const dl = el("dl", "istar-ed-taskrows");
      const add = (k, v) => dl.append(el("dt", null, k), el("dd", null, v));
      add("Признак", t.indicator || "—");
      add("Ответственный", t.assigneeUnitId ? unitName(t.assigneeUnitId) : "не назначен");
      add("Срок доклада", t.dueTurn != null ? "до хода " + t.dueTurn : "без срока");
      if (t.note) add("Примечание", t.note);
      card.append(dl);
      const actions = el("div", "istar-ed-actions");
      const edit = btn("istar-ed-btn istar-ed-edittask", "Изменить");
      edit.addEventListener("click", () => { state.editingTaskId = t.id; state.taskDraftOpen = false; render(); });
      actions.append(edit);
      if (t.status !== "completed" && typeof api.completeTask === "function") {
        const done = btn("istar-ed-btn istar-ed-donetask", "Выполнена");
        done.addEventListener("click", () => completeTask(t.id));
        actions.append(done);
      }
      const del = btn("istar-ed-btn istar-ed-danger istar-ed-deltask", "Удалить");
      del.addEventListener("click", () => deleteTask(t.id));
      actions.append(del);
      card.append(actions);
      list.append(card);
    }
    tasksPane.append(list);

    if (state.taskDraftOpen && tasks.length < MAX_TASKS) tasksPane.append(taskForm(null));
    const addBtn = btn("istar-ed-btn istar-ed-primary istar-ed-addtask", "+ Задача");
    addBtn.disabled = tasks.length >= MAX_TASKS || !zones.length || state.taskDraftOpen;
    addBtn.addEventListener("click", () => { state.taskDraftOpen = true; state.editingTaskId = null; render(); });
    tasksPane.append(addBtn);
    if (tasks.length >= MAX_TASKS) tasksPane.append(el("p", "istar-ed-hint istar-ed-hint-warn", "В матрице 3 / 3 задачи. Удалите задачу, чтобы добавить новую."));
    else if (!zones.length) tasksPane.append(el("p", "istar-ed-hint", "Сначала поставьте хотя бы одну зону NAI или TAI."));
  }

  function renderPlaceBar() {
    const active = state.placing || !!state.movingZoneId;
    placeBar.hidden = !active;
    root.classList.toggle("istar-ed-compact", active);
    placeBar.replaceChildren();
    if (!active) return;
    const text = state.placing
      ? "Постановка " + state.placeType + " · радиус " + state.placeRadius + ": коснитесь гекса"
      : "Перенос " + state.movingZoneId + ": коснитесь нового гекса";
    placeBar.append(el("span", "istar-ed-placetext", text));
    const cancel = btn("istar-ed-btn istar-ed-placecancel", "Отмена");
    cancel.addEventListener("click", () => { state.placing = false; state.movingZoneId = null; setMessage(null); render(); });
    placeBar.append(cancel);
  }

  function render() {
    if (state.destroyed) return;
    root.hidden = !state.open;
    tabZones.classList.toggle("istar-ed-on", state.tab === "zones");
    tabTasks.classList.toggle("istar-ed-on", state.tab === "tasks");
    tabZones.setAttribute("aria-selected", String(state.tab === "zones"));
    tabTasks.setAttribute("aria-selected", String(state.tab === "tasks"));
    tabZones.textContent = "Зоны NAI/TAI · " + state.matrix.zones.length + "/" + MAX_ZONES;
    tabTasks.textContent = "Матрица задач · " + state.matrix.tasks.length + "/" + MAX_TASKS;
    zonesPane.hidden = state.tab !== "zones";
    tasksPane.hidden = state.tab !== "tasks";
    renderZones();
    renderTasks();
    renderPlaceBar();
    if (launcher) launcher.setAttribute("aria-expanded", String(state.open));
  }

  function focusZone(zone) {
    if (!zone) return;
    if (typeof options.onFocusZone === "function") { options.onFocusZone(zone); return; }
    const map = mapObj();
    const c = zoneCenter(zone);
    if (map && c && typeof map.centerOn === "function") map.centerOn(c.x, c.y);
  }

  // --- указатель на карте (необязательно) ---
  let unbind = null;
  function bindPointer() {
    if (!canvas || unbind) return;
    let down = null;
    let dragZone = null;
    const onDown = (e) => {
      down = { x: e.clientX, y: e.clientY, t: Date.now() };
      dragZone = null;
      if (state.open && !state.placing && !state.movingZoneId) {
        const hex = screenToHex(e.clientX, e.clientY);
        const z = hex && state.matrix.zones.find((zz) => { const c = zoneCenter(zz); return c && c.x === hex.x && c.y === hex.y; });
        if (z) dragZone = z.id;
      }
    };
    const onUp = (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const dz = dragZone;
      down = null; dragZone = null;
      if (dz && moved > 10) {
        const hex = screenToHex(e.clientX, e.clientY);
        if (hex) {
          updateZone(dz, { center: hex });
          state.selectedZoneId = dz;
          setMessage("Зона " + dz + " перенесена в " + hex.x + ", " + hex.y + ".", "ok");
          render();
          e.stopPropagation();
        }
        return;
      }
      if (moved > 10) return;
      if (!(state.placing || state.movingZoneId || (state.open && dz))) return;
      const r = editor.handleMapTap({ clientX: e.clientX, clientY: e.clientY });
      if (r.handled) { e.stopPropagation(); e.preventDefault(); }
    };
    const swallowClick = (e) => { if (state.placing || state.movingZoneId) { e.stopPropagation(); e.preventDefault(); } };
    canvas.addEventListener("pointerdown", onDown, true);
    canvas.addEventListener("pointerup", onUp, true);
    canvas.addEventListener("click", swallowClick, true);
    unbind = () => {
      canvas.removeEventListener("pointerdown", onDown, true);
      canvas.removeEventListener("pointerup", onUp, true);
      canvas.removeEventListener("click", swallowClick, true);
      unbind = null;
    };
  }

  // --- события кнопок каркаса ---
  closeBtn.addEventListener("click", () => editor.close());
  tabZones.addEventListener("click", () => editor.setTab("zones"));
  tabTasks.addEventListener("click", () => editor.setTab("tasks"));

  const editor = {
    get el() { return root; },
    get state() { return state.matrix; },
    get matrix() { return state.matrix; },
    get zones() { return state.matrix.zones; },
    get tasks() { return state.matrix.tasks; },
    get selectedZoneId() { return state.selectedZoneId; },

    open(tab) { state.open = true; if (tab) state.tab = tab === "tasks" ? "tasks" : "zones"; render(); return editor; },
    close() { state.open = false; state.placing = false; state.movingZoneId = null; render(); return editor; },
    toggle(tab) { return state.open ? editor.close() : editor.open(tab); },
    isOpen() { return state.open; },
    setTab(tab) { state.tab = tab === "tasks" ? "tasks" : "zones"; render(); return editor; },

    startZonePlacement(opts = {}) {
      if (state.matrix.zones.length >= MAX_ZONES) {
        state.placing = false;
        setMessage("Поставлено 3 / 3 зоны. Удалите одну из зон, чтобы поставить новую.", "warn");
        render();
        return false;
      }
      if (normType(opts.type)) state.placeType = normType(opts.type);
      if (opts.radius != null) state.placeRadius = clampRadius(opts.radius);
      state.placing = true;
      state.movingZoneId = null;
      state.open = true;
      state.tab = "zones";
      setMessage("Режим постановки: коснитесь гекса на карте.", "info");
      render();
      return true;
    },
    cancelZonePlacement() { state.placing = false; state.movingZoneId = null; setMessage(null); render(); return editor; },
    isPlacing() { return state.placing || !!state.movingZoneId; },
    setPlacement(type, radius) {
      if (normType(type)) state.placeType = normType(type);
      if (radius != null) state.placeRadius = clampRadius(radius);
      render();
      return editor;
    },

    /**
     * Обработать тап по карте. Возвращает {handled, action, hex, zone}.
     * handled=true — тап израсходован редактором (постановка, перенос), обычную обработку карты пропускать.
     */
    handleMapTap(hexOrScreen, opts = {}) {
      const hex = resolveTapHex(hexOrScreen, opts);
      if (state.placing) {
        if (!hex) { setMessage(ERROR_RU.outside_map, "warn"); render(); return { handled: true, action: "outside", hex: null }; }
        const r = addZoneAt(hex, opts);
        return { handled: true, action: r.ok ? "placed" : "rejected", hex, zone: r.zone || null, error: r.error || null };
      }
      if (state.movingZoneId) {
        const id = state.movingZoneId;
        if (!hex) { setMessage(ERROR_RU.outside_map, "warn"); render(); return { handled: true, action: "outside", hex: null }; }
        state.movingZoneId = null;
        const r = updateZone(id, { center: hex });
        if (r.ok) setMessage("Зона " + id + " перенесена в " + hex.x + ", " + hex.y + ".", "ok");
        render();
        return { handled: true, action: "moved", hex, zone: state.matrix.zones.find((z) => z.id === id) || null };
      }
      const z = zoneAtHex(hex);
      if (z && (state.open || opts.selectZone)) {
        state.selectedZoneId = z.id;
        if (opts.openEditor) { state.open = true; state.tab = "zones"; }
        syncLayer();
        render();
        return { handled: !!opts.consume, action: "selected", hex, zone: z };
      }
      return { handled: false, action: "none", hex, zone: null };
    },

    selectZone(zoneId) { state.selectedZoneId = zoneId; syncLayer(); render(); return editor; },
    addZoneAt,
    updateZone,
    removeZone: deleteZone,
    addTask,
    updateTask,
    removeTask: deleteTask,
    completeTask,

    setState(matrix) {
      const m = matrix ?? (typeof options.getMatrix === "function" ? options.getMatrix() : null);
      if (m) state.matrix = ensureShape(m);
      if (state.selectedZoneId && !state.matrix.zones.some((z) => z.id === state.selectedZoneId)) state.selectedZoneId = null;
      syncLayer();
      render();
      return editor;
    },
    setMatrix(m) { return editor.setState(m); },
    setUnits(list) { state.units = Array.isArray(list) ? list.slice() : []; render(); return editor; },
    setTurn(turn) { const n = num(turn); if (n != null) state.turn = n; render(); return editor; },
    refresh() {
      if (typeof options.getMatrix === "function") {
        const m = options.getMatrix();
        if (m) state.matrix = ensureShape(m);
      }
      render();
      return editor;
    },

    /** Показать уведомления командиру: одно событие, массив или результат evaluateIstarTasks. */
    notify(eventOrEvents, opts = {}) {
      if (!eventOrEvents) return [];
      let list = eventOrEvents;
      if (!Array.isArray(list)) list = Array.isArray(list.newNotifications) ? list.newNotifications : [list];
      const out = [];
      for (const raw of list) {
        if (!raw || !eventKind(raw)) continue;
        const ev = Object.assign({}, raw);
        // Уведомление о просрочке движка не несёт dueTurn — берём срок из строки матрицы.
        if (ev.dueTurn == null && ev.taskId != null) {
          const t = state.matrix.tasks.find((x) => x.id === ev.taskId);
          if (t && t.dueTurn != null) ev.dueTurn = t.dueTurn;
        }
        const key = ev.id || [eventKind(ev), ev.taskId, ev.turn].join("|");
        if (opts.dedupe !== false && seenEvents.has(key)) continue;
        seenEvents.add(key);
        const t = showIstarToast(ev, Object.assign({
          container,
          currentTurn: currentTurn(),
          resolveUnit: unitName,
          resolveZone: (id) => state.matrix.zones.find((z) => z.id === id) || null,
          onFocus: options.onFocusZone || options.map ? (e, z) => focusZone(z || state.matrix.zones.find((zz) => zz.id === e.zoneId)) : undefined,
        }, options.toast || {}, opts));
        if (t) { toasts.push(t); out.push(t); }
      }
      render();
      return out;
    },
    pushEvents(events, opts) { return editor.notify(events, opts); },
    clearToasts() { for (const t of toasts) t.close(); toasts.length = 0; clearIstarToasts(container); return editor; },
    resetSeenEvents() { seenEvents.clear(); return editor; },

    destroy() {
      state.destroyed = true;
      if (unbind) unbind();
      editor.clearToasts();
      root.remove();
      placeBar.remove();
      if (launcher) launcher.remove();
    },
  };

  if (options.bindPointer) bindPointer();
  state.turn = currentTurn();
  render();
  if (options.open) editor.open();
  return editor;
}

export default createIstarEditor;
