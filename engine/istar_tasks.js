// ISTAR: зоны NAI/TAI и матрица задач разведки (Этап 1, задел под Этап 2 и фазовые приказы MDMP).
// Чистый ES-модуль без DOM. Все функции чистые: входные объекты не изменяются.
// Правила одинаковы для обеих сторон (zsu / rf). Тактический уровень батальон — рота — взвод.
//
// Координаты — как во всём движке: смещённые координаты гексов odd-q { x: col, y: row }
// (см. engine/hex.js). Расстояние в радиусе зоны считается в шагах гекс-сетки (hexGridDist).

import { hexGridDist } from "./hex.js";

export const ISTAR_SCHEMA = "frago-istar-tasks-v1";
export const MAX_ISTAR_ZONES = 3;
export const MAX_ISTAR_TASKS = 3;

/** NAI — район особого интереса (наблюдение), TAI — район целевого воздействия (поражение). */
export const ZONE_TYPES = Object.freeze({ NAI: "NAI", TAI: "TAI" });

export const TASK_STATUSES = Object.freeze({
  ACTIVE: "active",
  FOUND: "found",
  OVERDUE: "overdue",
  COMPLETED: "completed",
});

const SIDES = Object.freeze(["zsu", "rf"]);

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

/**
 * Приводит точку к { x, y }. Принимает { x, y }, { q, r } (как псевдонимы col/row),
 * { col, row }, [x, y]. Возвращает null, если координаты не целые числа.
 * @param {*} p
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
  x = typeof x === "string" && x.trim() !== "" ? Number(x) : x;
  y = typeof y === "string" && y.trim() !== "" ? Number(y) : y;
  if (!isInt(x) || !isInt(y)) return null;
  return { x, y };
}

function cellKey(c) {
  return c.x + "," + c.y;
}

function normText(s) {
  return String(s ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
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

function ensureMatrixShape(matrix) {
  const m = clone(matrix) || {};
  m.schema = m.schema || ISTAR_SCHEMA;
  m.side = normSide(m.side);
  m.maxZones = MAX_ISTAR_ZONES;
  m.maxTasks = MAX_ISTAR_TASKS;
  m.zones = Array.isArray(m.zones) ? m.zones : [];
  m.tasks = Array.isArray(m.tasks) ? m.tasks : [];
  m.notifications = Array.isArray(m.notifications) ? m.notifications : [];
  return m;
}

function fail(matrix, error, extra = {}) {
  return { ok: false, matrix: ensureMatrixShape(matrix), error, ...extra };
}

// ---------------------------------------------------------------------------
// Создание матрицы
// ---------------------------------------------------------------------------

/**
 * Создаёт матрицу ISTAR.
 * @param {{side?: "zsu"|"rf", phaseId?: string|null, zones?: object[], tasks?: object[], id?: string}} [opts]
 * @returns {{schema:string, id:string|null, side:string|null, phaseId:string|null, maxZones:number, maxTasks:number, zones:object[], tasks:object[], notifications:object[], warnings:string[]}}
 *   Начальные zones/tasks добавляются по порядку; всё, что не прошло проверку или превысило лимит, отбрасывается и попадает в warnings.
 */
export function createIstarMatrix(opts = {}) {
  const o = opts || {};
  let m = {
    schema: ISTAR_SCHEMA,
    id: o.id != null ? String(o.id) : null,
    side: normSide(o.side),
    phaseId: o.phaseId != null ? String(o.phaseId) : null,
    maxZones: MAX_ISTAR_ZONES,
    maxTasks: MAX_ISTAR_TASKS,
    zones: [],
    tasks: [],
    notifications: [],
  };
  const warnings = [];
  for (const z of Array.isArray(o.zones) ? o.zones : []) {
    const res = addZone(m, z);
    if (res.ok) m = res.matrix; else warnings.push("zone " + (z && z.id != null ? z.id : "?") + ": " + res.error);
  }
  for (const t of Array.isArray(o.tasks) ? o.tasks : []) {
    const res = addTask(m, t);
    if (res.ok) m = res.matrix; else warnings.push("task " + (t && t.id != null ? t.id : "?") + ": " + res.error);
  }
  m.warnings = warnings;
  return m;
}

// ---------------------------------------------------------------------------
// Зоны
// ---------------------------------------------------------------------------

function normalizeZoneType(t) {
  if (t == null) return null;
  const v = String(t).trim().toUpperCase();
  return v === "NAI" || v === "TAI" ? v : null;
}

function nextZoneId(matrix, type) {
  let n = 1;
  const ids = new Set(matrix.zones.map((z) => z.id));
  while (ids.has(type + "-" + n)) n++;
  return type + "-" + n;
}

/**
 * Добавляет зону NAI/TAI. Геометрия: центр + радиус (в шагах гекс-сетки) и/или явный список cells.
 * Точка внутри зоны, если она есть в cells ИЛИ расстояние до центра <= radius.
 * @param {object} matrix
 * @param {{id?:string, type:"NAI"|"TAI", label?:string, center?:object|Array, radius?:number, cells?:Array, note?:string, phaseId?:string|null}} zoneSpec
 * @returns {{ok:boolean, matrix:object, zone:object|null, error:string|null}}
 */
export function addZone(matrix, zoneSpec) {
  const m = ensureMatrixShape(matrix);
  const spec = zoneSpec || {};
  const type = normalizeZoneType(spec.type ?? spec.zoneType);
  if (!type) return fail(m, "invalid_zone_type", { zone: null });
  if (m.zones.length >= MAX_ISTAR_ZONES) return fail(m, "zone_limit_reached", { zone: null });

  const id = spec.id != null && String(spec.id).trim() !== "" ? String(spec.id).trim() : nextZoneId(m, type);
  if (m.zones.some((z) => z.id === id)) return fail(m, "duplicate_zone_id", { zone: null });

  let center = null;
  if (spec.center != null) {
    center = normalizePoint(spec.center);
    if (!center) return fail(m, "invalid_center", { zone: null });
  } else if (spec.x != null || spec.q != null || spec.col != null) {
    center = normalizePoint(spec);
    if (!center) return fail(m, "invalid_center", { zone: null });
  }

  let radius = 0;
  if (spec.radius != null) {
    const r = Number(spec.radius);
    if (!isFiniteNum(r) || r < 0 || !Number.isInteger(r)) return fail(m, "invalid_radius", { zone: null });
    radius = r;
  }

  const cells = [];
  const seen = new Set();
  if (spec.cells != null) {
    if (!Array.isArray(spec.cells)) return fail(m, "invalid_cells", { zone: null });
    for (const c of spec.cells) {
      const p = normalizePoint(c);
      if (!p) return fail(m, "invalid_cells", { zone: null });
      if (!seen.has(cellKey(p))) { seen.add(cellKey(p)); cells.push(p); }
    }
  }
  if (!center && cells.length === 0) return fail(m, "zone_geometry_missing", { zone: null });

  const zone = {
    id,
    type,
    label: spec.label != null ? String(spec.label) : id,
    center,
    radius: center ? radius : 0,
    cells,
    note: spec.note != null ? String(spec.note) : "",
    phaseId: spec.phaseId != null ? String(spec.phaseId) : (m.phaseId ?? null),
  };
  m.zones.push(zone);
  return { ok: true, matrix: m, zone: clone(zone), error: null };
}

/**
 * Удаляет зону и все задачи, привязанные к ней.
 * @returns {{ok:boolean, matrix:object, removedZone:object|null, removedTaskIds:string[], error:string|null}}
 */
export function removeZone(matrix, zoneId) {
  const m = ensureMatrixShape(matrix);
  const idx = m.zones.findIndex((z) => z.id === zoneId);
  if (idx < 0) return { ok: false, matrix: m, removedZone: null, removedTaskIds: [], error: "zone_not_found" };
  const [removedZone] = m.zones.splice(idx, 1);
  const removedTaskIds = m.tasks.filter((t) => t.zoneId === zoneId).map((t) => t.id);
  m.tasks = m.tasks.filter((t) => t.zoneId !== zoneId);
  return { ok: true, matrix: m, removedZone, removedTaskIds, error: null };
}

/**
 * Проверяет, лежит ли точка внутри зоны (cells или круг радиуса radius вокруг center по гекс-сетке).
 * @param {*} point {x,y} | {q,r} | [x,y]
 * @param {object} zone
 * @returns {boolean}
 */
export function isPointInZone(point, zone) {
  if (!zone) return false;
  const p = normalizePoint(point);
  if (!p) return false;
  if (Array.isArray(zone.cells)) {
    for (const c of zone.cells) {
      const cp = normalizePoint(c);
      if (cp && cp.x === p.x && cp.y === p.y) return true;
    }
  }
  const center = normalizePoint(zone.center);
  if (center) {
    const radius = isFiniteNum(Number(zone.radius)) ? Number(zone.radius) : 0;
    if (hexGridDist(center.x, center.y, p.x, p.y) <= radius) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Задачи
// ---------------------------------------------------------------------------

function nextTaskId(matrix) {
  let n = 1;
  const ids = new Set(matrix.tasks.map((t) => t.id));
  while (ids.has("T-" + n)) n++;
  return "T-" + n;
}

function normalizeDueTurn(v) {
  if (v == null || v === "") return { ok: true, value: null };
  const n = Number(v);
  if (!isFiniteNum(n) || !Number.isInteger(n) || n < 0) return { ok: false, value: null };
  return { ok: true, value: n };
}

/**
 * Добавляет строку матрицы задач.
 * @param {object} matrix
 * @param {{id?:string, zoneId:string, zoneType?:"NAI"|"TAI", indicator:string, assigneeUnitId?:string|null, dueTurn?:number|null, note?:string, phaseId?:string|null}} taskSpec
 * @returns {{ok:boolean, matrix:object, task:object|null, error:string|null}}
 *   Строка: { id, zoneId, zoneType, indicator, assigneeUnitId, dueTurn, note, status, phaseId }.
 *   zoneType берётся из зоны; если указан и не совпадает с типом зоны — ошибка zone_type_mismatch.
 */
export function addTask(matrix, taskSpec) {
  const m = ensureMatrixShape(matrix);
  const spec = taskSpec || {};
  if (m.tasks.length >= MAX_ISTAR_TASKS) return fail(m, "task_limit_reached", { task: null });
  const zoneId = spec.zoneId != null ? String(spec.zoneId) : null;
  const zone = m.zones.find((z) => z.id === zoneId);
  if (!zone) return fail(m, "zone_not_found", { task: null });
  if (spec.zoneType != null) {
    const zt = normalizeZoneType(spec.zoneType);
    if (!zt) return fail(m, "invalid_zone_type", { task: null });
    if (zt !== zone.type) return fail(m, "zone_type_mismatch", { task: null });
  }
  const indicator = spec.indicator != null ? String(spec.indicator).trim() : "";
  if (!indicator) return fail(m, "indicator_required", { task: null });
  const due = normalizeDueTurn(spec.dueTurn);
  if (!due.ok) return fail(m, "invalid_due_turn", { task: null });

  const id = spec.id != null && String(spec.id).trim() !== "" ? String(spec.id).trim() : nextTaskId(m);
  if (m.tasks.some((t) => t.id === id)) return fail(m, "duplicate_task_id", { task: null });

  const task = {
    id,
    zoneId: zone.id,
    zoneType: zone.type,
    indicator,
    assigneeUnitId: spec.assigneeUnitId != null ? String(spec.assigneeUnitId) : null,
    dueTurn: due.value,
    note: spec.note != null ? String(spec.note) : "",
    status: TASK_STATUSES.ACTIVE,
    phaseId: spec.phaseId != null ? String(spec.phaseId) : (zone.phaseId ?? m.phaseId ?? null),
  };
  m.tasks.push(task);
  return { ok: true, matrix: m, task: clone(task), error: null };
}

/**
 * Удаляет задачу из матрицы.
 * @returns {{ok:boolean, matrix:object, removedTask:object|null, error:string|null}}
 */
export function removeTask(matrix, taskId) {
  const m = ensureMatrixShape(matrix);
  const idx = m.tasks.findIndex((t) => t.id === taskId);
  if (idx < 0) return { ok: false, matrix: m, removedTask: null, error: "task_not_found" };
  const [removedTask] = m.tasks.splice(idx, 1);
  return { ok: true, matrix: m, removedTask, error: null };
}

/**
 * Отмечает задачу выполненной (командир закрыл задачу: доклад принят, цель поражена и т. п.).
 * @returns {{ok:boolean, matrix:object, task:object|null, error:string|null}}
 */
export function completeTask(matrix, taskId, turn = null) {
  const m = ensureMatrixShape(matrix);
  const t = m.tasks.find((x) => x.id === taskId);
  if (!t) return { ok: false, matrix: m, task: null, error: "task_not_found" };
  if (t.status === TASK_STATUSES.COMPLETED) return { ok: true, matrix: m, task: clone(t), error: null };
  t.status = TASK_STATUSES.COMPLETED;
  t.completedTurn = isFiniteNum(Number(turn)) && turn != null ? Number(turn) : null;
  return { ok: true, matrix: m, task: clone(t), error: null };
}

// ---------------------------------------------------------------------------
// Контакты и признаки
// ---------------------------------------------------------------------------

/** Разворачивает deliveredContacts любой поддерживаемой формы в плоский массив. */
function flattenContacts(delivered, matrixSide) {
  if (delivered == null) return [];
  if (Array.isArray(delivered)) return delivered.flatMap((c) => (c && typeof c === "object" && !contactLooksLikeContact(c) ? flattenContacts(c, matrixSide) : [c]));
  if (typeof delivered !== "object") return [];
  if (Array.isArray(delivered.contacts)) return flattenContacts(delivered.contacts, matrixSide);
  if (delivered.contacts && typeof delivered.contacts === "object") return flattenContacts(delivered.contacts, matrixSide);
  const keys = Object.keys(delivered);
  const sideKeys = keys.filter((k) => SIDES.includes(k.toLowerCase()));
  if (sideKeys.length && sideKeys.length === keys.length) {
    // { rf: {...}, zsu: {...} } — контакты, доставленные каждой стороне.
    const pick = matrixSide && delivered[matrixSide] != null ? [matrixSide] : sideKeys;
    return pick.flatMap((k) => flattenContacts(delivered[k], matrixSide).map((c) => (
      c && typeof c === "object" && c.forSide == null ? Object.assign({}, c, { forSide: k.toLowerCase() }) : c
    )));
  }
  if (contactLooksLikeContact(delivered)) return [delivered];
  // Карта по id.
  return keys.map((k) => {
    const c = delivered[k];
    if (c && typeof c === "object" && c.id == null && c.targetId == null) return Object.assign({ id: k }, c);
    return c;
  });
}

function contactLooksLikeContact(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return false;
  return ["x", "y", "q", "r", "col", "row", "pos", "position", "cell", "hex", "at", "lastKnownPos", "lastKnown", "targetId", "status", "contact"]
    .some((k) => k in c && typeof c[k] !== "object" || (k in c && c[k] != null && typeof c[k] === "object" && ["pos", "position", "cell", "hex", "at", "lastKnownPos"].includes(k)));
}

function contactPoint(c) {
  const direct = normalizePoint(c);
  if (direct) return direct;
  for (const k of ["pos", "position", "cell", "hex", "at", "lastKnownPos"]) {
    const p = normalizePoint(c[k]);
    if (p) return p;
  }
  if (c.lastKnown && typeof c.lastKnown === "object") {
    const p = normalizePoint(c.lastKnown);
    if (p) return p;
  }
  return null;
}

function contactId(c, i) {
  const v = c.id ?? c.targetId ?? c.unitId ?? c.contactId;
  return v != null ? String(v) : "contact#" + i;
}

/** Приводит контакт к единому виду или возвращает null, если контакт не учитывается. */
function normalizeContact(raw, i, matrixSide) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.delivered === false || raw.alive === false) return null;
  const forSide = normSide(raw.forSide ?? raw.observerSide ?? raw.viewerSide);
  if (matrixSide && forSide && forSide !== matrixSide) return null;
  // Доставленный контакт из engine/istar.js (есть contactId/deliveryTurn) несёт в side сторону-получателя
  // донесения (наблюдателя), а не сторону цели. Для таких контактов side трактуется как forSide.
  const deliveredFromIstar = raw.forSide == null && raw.observerSide == null && raw.viewerSide == null
    && raw.targetSide == null && raw.enemySide == null
    && (raw.deliveryTurn != null || (raw.contactId != null && Array.isArray(raw.observers)));
  const recipientSide = deliveredFromIstar ? normSide(raw.side) : forSide;
  if (deliveredFromIstar && matrixSide && recipientSide && recipientSide !== matrixSide) return null;
  const targetSide = deliveredFromIstar ? null : normSide(raw.targetSide ?? raw.enemySide ?? raw.side);
  // Контакт о собственном подразделении не является признаком противника.
  if (matrixSide && targetSide && targetSide === matrixSide) return null;
  const point = contactPoint(raw);
  if (!point) return null;
  const status = raw.status ?? (typeof raw.contact === "string" ? raw.contact : null);
  return {
    id: contactId(raw, i),
    point,
    targetSide,
    status: status != null ? String(status) : null,
    raw,
  };
}

const GENERIC_INDICATORS = new Set([
  "", "any", "любой", "любой контакт", "контакт", "противник", "силы противника",
  "подразделение противника", "появление противника", "активность противника", "*",
]);

/** Группы признаков: ключевые слова признака -> типы/категории/теги контакта. */
const INDICATOR_GROUPS = [
  {
    keys: ["техник", "бронетехник", "брон", "машин", "vehicle", "armor", "armour", "mech", "tank", "танк", "бмд", "бмп", "бтр", "колонн"],
    types: ["mech", "armor", "armour", "tank", "vehicle", "apc", "ifv", "bmd", "bmp", "btr", "mechanized", "motorized"],
    words: ["техник", "брон", "танк", "бмд", "бмп", "бтр", "машин", "колонн", "vehicle", "armor", "mech", "bmd", "bmp", "btr", "tank", "apc", "ifv"],
    mobility: ["vehicle", "tracked", "wheeled"],
  },
  {
    keys: ["пехот", "infantry", "спешен", "десант", "стрелк"],
    types: ["infantry", "airassault", "dismounted", "motor_rifle"],
    words: ["пехот", "десант", "стрелк", "infantry", "airassault", "dsh"],
    mobility: [],
  },
  {
    keys: ["артиллер", "миномет", "огнев", "artillery", "mortar", "огневая позиция"],
    types: ["mortar", "artillery", "howitzer", "mlrs", "fire_support"],
    words: ["артиллер", "миномет", "гаубиц", "рсзо", "artillery", "mortar"],
    mobility: [],
  },
  {
    keys: ["развед", "recon", "дозор", "наблюдател"],
    types: ["recon", "scout"],
    words: ["развед", "дозор", "recon", "scout"],
    mobility: [],
  },
  {
    keys: ["птрк", "противотанк", "atgm", "пзрк", "manpads", "пво"],
    types: ["atgm", "manpads", "air_defense"],
    words: ["птрк", "противотанк", "пзрк", "atgm", "manpads"],
    mobility: [],
  },
  {
    keys: ["пункт управления", "штаб", "ксп", "кп ", "command", "hq"],
    types: ["hq", "command", "command_post"],
    words: ["пункт управления", "штаб", "ксп", "command", "hq"],
    mobility: [],
  },
  {
    keys: ["инженер", "сапер", "разгражден", "engineer", "переправ"],
    types: ["engineer", "sapper", "breaching"],
    words: ["инженер", "сапер", "разгражден", "engineer"],
    mobility: [],
  },
];

function contactTokens(raw) {
  const parts = [];
  for (const k of ["type", "unitType", "category", "kind", "class", "symbol", "name", "label", "text", "description", "mobility", "chassis", "echelon"]) {
    if (raw[k] != null && typeof raw[k] !== "object") parts.push(String(raw[k]));
  }
  // Контакты движка ({ targetId, status, x, y }) не несут тип — берём подсказки из идентификатора (например, rf_bmd, zsu_recon).
  for (const k of ["id", "targetId", "unitId"]) {
    if (raw[k] != null && typeof raw[k] !== "object") parts.push(String(raw[k]).replace(/[_\-]+/g, " "));
  }
  for (const k of ["tags", "categories", "indicators"]) {
    if (Array.isArray(raw[k])) parts.push(...raw[k].map(String));
  }
  return parts.map(normText).filter(Boolean);
}

/**
 * Совпадает ли признак задачи с контактом.
 * Общий признак («любой контакт», «противник») совпадает с любым контактом противника.
 */
export function indicatorMatchesContact(indicator, contact) {
  const raw = contact && contact.raw ? contact.raw : contact;
  if (!raw || typeof raw !== "object") return false;
  const ind = normText(indicator);
  if (GENERIC_INDICATORS.has(ind)) return true;
  const tokens = contactTokens(raw);
  const typeTokens = ["type", "unitType", "category", "kind", "class", "symbol"]
    .map((k) => (raw[k] != null ? normText(raw[k]) : ""))
    .filter(Boolean);
  if (tokens.includes(ind) || typeTokens.includes(ind)) return true;

  for (const g of INDICATOR_GROUPS) {
    if (!g.keys.some((k) => ind.includes(normText(k)))) continue;
    if (typeTokens.some((t) => g.types.includes(t))) return true;
    if (tokens.some((t) => g.words.some((w) => t.includes(normText(w))))) return true;
    if (g.mobility.length && raw.mobility != null && g.mobility.includes(normText(raw.mobility)) && !typeTokens.includes("infantry")) return true;
  }
  // Прямое вхождение текста признака в описание контакта или наоборот.
  if (ind.length >= 3 && tokens.some((t) => t.includes(ind) || (t.length >= 3 && ind.includes(t)))) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Оценка матрицы
// ---------------------------------------------------------------------------

function zoneTypeRu(zt) {
  return zt === "TAI" ? "поражение" : "наблюдение";
}

/**
 * Оценивает матрицу задач по доставленным контактам на ходе turn.
 * - active/overdue задача, чей признак обнаружен в её зоне -> status "found" + отдельное уведомление командиру
 *   (повторно уведомление по той же задаче не создаётся).
 * - active задача с dueTurn != null и turn > dueTurn без обнаружения -> status "overdue".
 * - found и completed не откатываются.
 * @param {object} matrix
 * @param {Array|object} deliveredContacts массив контактов, {contacts:[...]}, карта по id или {rf:{...}, zsu:{...}}
 * @param {number} turn
 * @param {{lateDetection?: boolean}} [opts] lateDetection (по умолчанию true): просроченная задача может стать found при позднем обнаружении.
 * @returns {{matrix:object, notifications:object[], newNotifications:object[], foundTaskIds:string[], overdueTaskIds:string[], summary:object}}
 */
export function evaluateIstarTasks(matrix, deliveredContacts, turn, opts = {}) {
  const m = ensureMatrixShape(matrix);
  const t = Number(turn);
  const curTurn = isFiniteNum(t) ? t : 0;
  const lateDetection = opts.lateDetection !== false;

  const contacts = flattenContacts(deliveredContacts, m.side)
    .map((c, i) => normalizeContact(c, i, m.side))
    .filter(Boolean);

  const newNotifications = [];
  const foundTaskIds = [];
  const overdueTaskIds = [];

  const alreadyNotified = (taskId, type) =>
    m.notifications.some((n) => n && n.taskId === taskId && n.type === type) ||
    newNotifications.some((n) => n.taskId === taskId && n.type === type);

  for (const task of m.tasks) {
    const zone = m.zones.find((z) => z.id === task.zoneId);
    const canBeFound = task.status === TASK_STATUSES.ACTIVE || (lateDetection && task.status === TASK_STATUSES.OVERDUE);
    if (canBeFound && zone) {
      const hits = contacts.filter((c) => isPointInZone(c.point, zone) && indicatorMatchesContact(task.indicator, c));
      if (hits.length) {
        const wasOverdue = task.status === TASK_STATUSES.OVERDUE;
        task.status = TASK_STATUSES.FOUND;
        task.foundTurn = curTurn;
        task.matchedContactIds = [...new Set(hits.map((h) => h.id))];
        foundTaskIds.push(task.id);
        if (!alreadyNotified(task.id, "istar_indicator_found")) {
          const zoneLabel = zone.label || zone.id;
          newNotifications.push({
            id: "istar_found_" + task.id,
            type: "istar_indicator_found",
            severity: task.zoneType === "TAI" ? "high" : "info",
            turn: curTurn,
            side: m.side,
            taskId: task.id,
            zoneId: zone.id,
            zoneType: task.zoneType,
            indicator: task.indicator,
            assigneeUnitId: task.assigneeUnitId ?? null,
            contactIds: task.matchedContactIds.slice(),
            late: wasOverdue,
            phaseId: task.phaseId ?? null,
            titleRu: "ISTAR: обнаружен признак — " + zone.id,
            messageRu: "Зона " + zone.id + " («" + zoneLabel + "», " + zoneTypeRu(task.zoneType) + "): обнаружен признак «" + task.indicator + "»" +
              (wasOverdue ? " (после срока)" : "") + ". Ход " + curTurn + ". Доложить командиру.",
          });
        }
        continue;
      }
    }
    if (task.status === TASK_STATUSES.ACTIVE && task.dueTurn != null && curTurn > task.dueTurn) {
      task.status = TASK_STATUSES.OVERDUE;
      task.overdueTurn = curTurn;
      overdueTaskIds.push(task.id);
      if (!alreadyNotified(task.id, "istar_task_overdue")) {
        newNotifications.push({
          id: "istar_overdue_" + task.id,
          type: "istar_task_overdue",
          severity: "warning",
          turn: curTurn,
          side: m.side,
          taskId: task.id,
          zoneId: task.zoneId,
          zoneType: task.zoneType,
          indicator: task.indicator,
          assigneeUnitId: task.assigneeUnitId ?? null,
          contactIds: [],
          phaseId: task.phaseId ?? null,
          titleRu: "ISTAR: задача просрочена — " + task.zoneId,
          messageRu: "Задача по зоне " + task.zoneId + " («" + task.indicator + "»): срок доклада до хода " + task.dueTurn + " истёк, признак не обнаружен.",
        });
      }
    }
  }

  m.notifications.push(...newNotifications.map(clone));

  const counts = { active: 0, found: 0, overdue: 0, completed: 0 };
  for (const task of m.tasks) if (counts[task.status] != null) counts[task.status]++;
  const summary = {
    turn: curTurn,
    side: m.side,
    contactsConsidered: contacts.length,
    zones: m.zones.length,
    tasks: m.tasks.length,
    counts,
    foundTaskIds: foundTaskIds.slice(),
    overdueTaskIds: overdueTaskIds.slice(),
    newNotifications: newNotifications.length,
  };
  return {
    matrix: m,
    notifications: newNotifications,
    newNotifications,
    foundTaskIds,
    overdueTaskIds,
    summary,
  };
}

// ---------------------------------------------------------------------------
// Проверка
// ---------------------------------------------------------------------------

/**
 * Проверяет целостность матрицы.
 * @returns {{ok:boolean, errors:string[]}}
 */
export function validateIstarMatrix(matrix) {
  const errors = [];
  if (!matrix || typeof matrix !== "object") return { ok: false, errors: ["matrix_not_object"] };
  if (matrix.schema && matrix.schema !== ISTAR_SCHEMA) errors.push("schema_mismatch");
  if (matrix.side != null && !SIDES.includes(matrix.side)) errors.push("invalid_side");
  const zones = Array.isArray(matrix.zones) ? matrix.zones : null;
  const tasks = Array.isArray(matrix.tasks) ? matrix.tasks : null;
  if (!zones) errors.push("zones_not_array");
  if (!tasks) errors.push("tasks_not_array");
  if (zones) {
    if (zones.length > MAX_ISTAR_ZONES) errors.push("zone_limit_exceeded");
    const ids = new Set();
    for (const z of zones) {
      if (!z || typeof z !== "object") { errors.push("zone_not_object"); continue; }
      if (!z.id) errors.push("zone_id_missing");
      if (ids.has(z.id)) errors.push("duplicate_zone_id:" + z.id);
      ids.add(z.id);
      if (!normalizeZoneType(z.type)) errors.push("invalid_zone_type:" + z.id);
      const hasCenter = !!normalizePoint(z.center);
      const hasCells = Array.isArray(z.cells) && z.cells.length > 0 && z.cells.every((c) => normalizePoint(c));
      if (!hasCenter && !hasCells) errors.push("zone_geometry_missing:" + z.id);
      if (z.radius != null && (!isFiniteNum(Number(z.radius)) || Number(z.radius) < 0)) errors.push("invalid_radius:" + z.id);
    }
  }
  if (tasks) {
    if (tasks.length > MAX_ISTAR_TASKS) errors.push("task_limit_exceeded");
    const ids = new Set();
    const zoneById = new Map((zones || []).map((z) => [z && z.id, z]));
    for (const t of tasks) {
      if (!t || typeof t !== "object") { errors.push("task_not_object"); continue; }
      if (!t.id) errors.push("task_id_missing");
      if (ids.has(t.id)) errors.push("duplicate_task_id:" + t.id);
      ids.add(t.id);
      const z = zoneById.get(t.zoneId);
      if (!z) errors.push("zone_not_found:" + t.id);
      else if (t.zoneType !== z.type) errors.push("zone_type_mismatch:" + t.id);
      if (!t.indicator) errors.push("indicator_required:" + t.id);
      if (!Object.values(TASK_STATUSES).includes(t.status)) errors.push("invalid_status:" + t.id);
      if (!normalizeDueTurn(t.dueTurn).ok) errors.push("invalid_due_turn:" + t.id);
    }
  }
  return { ok: errors.length === 0, errors };
}

export { otherSide as opposingSide };
