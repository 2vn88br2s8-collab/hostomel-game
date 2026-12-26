import { hexDistTiles } from "../engine/hex.js";
// ui/orders.js — ввод приказов через API движка. Правила движения и проверка приказов — только в engine/.
// Здесь хранится лишь то, что относится к вводу: выбранный отряд, вид приказа, точки маршрута (Shift)
// и неподтверждённый предпросмотр маршрута.

export const ORDER_RU = { move: "движение", covertMove: "скрытное движение", hold: "удерживать", observe: "наблюдение", fire: "огонь", firePrep: "огонь по условию", breakContact: "разрыв контакта", rest: "отдых", sleep: "сон" };

// getView() — вид текущей стороны (game.viewFor). Полное состояние движка здесь не читается:
// в нём есть необнаруженные противники.
export function createOrders(game, getView) {
  let selectedId = null;
  let orderType = "move";      // move | covertMove
  let combatOnRoad = false;    // для move: боевой режим на дороге
  const waypoints = new Map(); // unitId -> [[x,y], ...] точки маршрута, заданные игроком
  let pending = null;          // { unitId, type, mode, path, cost, waypoints }
  // этап 3
  const onContactBy = new Map(); // unitId -> { action, to? } действие при контакте для приказов движения
  let pendingFire = null;        // { unitId, target, weapon?, isPrep } неподтверждённый приказ «Огонь»
  let prepWidth = 60;            // ширина сектора «Огонь по условию»
  let prepRange = null;          // дальность, клеток; null — по расстоянию до клетки щелчка
  let pickingWithdraw = false;   // следующий щелчок по карте задаёт точку отхода при контакте

  const state = () => getView();
  const unit = (id) => state().units.find((u) => u.id === id) || null;
  const currentOrder = (id) => {
    const s = state();
    const u = s.units.find((q) => q.id === id);
    if (!u) return null;
    const vo = s.orders || {};
    // вид этапа 2: orders[unitId]; прежний вид: orders[side][unitId]
    if (vo[u.side] && !vo[u.side].type && !vo[u.side].unitId) return vo[u.side][id] || null;
    return vo[id] || null;
  };
  const engineType = () => (orderType === "move" && combatOnRoad ? "combat" : (orderType === "breakContact" ? "breakContact" : orderType));

  // hold хранится движком явно ({ type: "hold" } в viewFor(side).orders) и переживает сохранение.

  // S2.0-1: тип приказа не переносится на другой отряд: берётся из приказа этого отряда, иначе «Движение».
  function select(id) {
    selectedId = id;
    pending = null;
    pendingFire = null;
    pickingWithdraw = false;
    const o = id ? currentOrder(id) : null;
    if (o && o.type === "observe") {
      orderType = "observe";
    } else if (o && (o.type === "breakContact" || o.type === "rest" || o.type === "sleep")) {
      orderType = o.type;
      combatOnRoad = false;
    } else if (o && o.type !== "hold") {
      orderType = o.type === "covertMove" ? "covertMove" : "move";
      combatOnRoad = o.mode === "combat";
    } else if ((o && o.type === "hold")) {
      orderType = "hold";
      combatOnRoad = false;
    } else {
      orderType = "move";
      combatOnRoad = false;
    }
  }

  const isHold = (id) => { if (!id) return false; const o = currentOrder(id); return !!o && o.type === "hold"; };

  let observeWidth = null; // null — ширина по умолчанию движка
  function setObserveWidth(w) { observeWidth = w && w >= 1 && w <= 360 ? w : null; }

  /** Приказ «Наблюдение»: направление задаётся клеткой на карте. */
  function observe(x, y) {
    const u = unit(selectedId);
    if (!canCommand(u)) return { ok: false, reason: "нельзя отдать приказ" };
    if (u.x === x && u.y === y) return { ok: false, reason: "Укажите клетку направления наблюдения" };
    const o = { unitId: u.id, type: "observe", target: { x, y } };
    if (observeWidth) o.width = observeWidth;
    const r = game.planOrder(o);
    if (r.ok) { waypoints.delete(u.id); orderType = "observe"; }
    return r;
  }

  function setOrderType(t) {
    orderType = t;
    pending = null;
    pendingFire = null;
    pickingWithdraw = false;
    // выбор движения снимает отметку «удерживать» только в интерфейсе; сам приказ меняется при отдаче нового
  }
  function setCombatOnRoad(v) { combatOnRoad = !!v; pending = null; }

  function canCommand(u) {
    const s = state();
    return !!u && s.phase === "plan" && u.side === s.planningSide && u.alive;
  }

  /** Предпросмотр маршрута в клетку (x, y). append — Shift: добавить точку к текущему маршруту. */
  function preview(x, y, append) {
    const u = unit(selectedId);
    if (!canCommand(u) || orderType === "hold" || orderType === "rest" || orderType === "sleep") return null;
    const o = currentOrder(u.id);
    const base = pending && pending.unitId === u.id ? pending : null;
    let basePath = [], baseWp = [];
    if (append) {
      if (base) { basePath = base.path.slice(); baseWp = base.waypoints.slice(); }
      else if (o && o.path && o.path.length) { basePath = o.path.slice(); baseWp = (waypoints.get(u.id) || [o.path[o.path.length - 1]]).slice(); }
    }
    const from = basePath.length ? basePath[basePath.length - 1] : [u.x, u.y];
    if (from[0] === x && from[1] === y) return null;
    const r = game.previewPath(u.id, x, y, engineType(), from);
    if (!r) return { ok: false, reason: "Клетка недостижима за этот ход" };
    const path = basePath.concat(r.path);
    const wp = baseWp.concat([[x, y]]);
    const via = game.pathVia(u.id, wp, engineType());
    if (!via.ok) return { ok: false, reason: via.reason === "не хватает запаса хода" ? "Не хватает запаса хода" : "Точка маршрута недостижима" };
    return { ok: true, unitId: u.id, type: orderType, mode: orderType === "move" && combatOnRoad ? "combat" : undefined, path: via.path, cost: via.cost, waypoints: wp, distanceM: via.distanceTiles * 100 };
  }

  /** Щелчок по клетке: показать предпросмотр, который затем подтверждается. */
  function propose(x, y, append) {
    const p = preview(x, y, append);
    if (!p) return null;
    if (p.ok) pending = p;
    return p;
  }

  function confirm() {
    if (!pending) return { ok: false, reason: "нет предпросмотра" };
    const p = pending;
    const order = { unitId: p.unitId, type: p.type, path: p.path };
    if (p.mode) order.mode = p.mode;
    const oc = onContactBy.get(p.unitId);
    if (oc && oc.action !== "continue" && (oc.action !== "withdraw" || oc.to)) order.onContact = oc.action === "withdraw" ? { action: "withdraw", to: oc.to.slice() } : { action: oc.action };
    const r = game.planOrder(order);
    if (r.ok) { waypoints.set(p.unitId, p.waypoints.slice()); pending = null; }
    return r;
  }
  function discardPending() { pending = null; }

  function hold() {
    const u = unit(selectedId);
    if (!canCommand(u)) return { ok: false, reason: "нельзя отдать приказ" };
    pending = null;
    waypoints.delete(u.id);
    const r = game.planOrder({ unitId: u.id, type: "hold" });
    if (r.ok) { orderType = "hold"; }
    return r;
  }

  function rest() {
    const u = unit(selectedId);
    if (!canCommand(u)) return { ok: false, reason: "нельзя отдать приказ" };
    pending = null;
    waypoints.delete(u.id);
    const r = game.planOrder({ unitId: u.id, type: "rest" });
    if (r.ok) { orderType = "rest"; }
    return r;
  }

  function dig() {
    const u = unit(selectedId);
    if (!canCommand(u)) return { ok: false, reason: "нельзя отдать приказ" };
    discardPending();
    const r = game.planOrder({ unitId: u.id, type: "dig" });
    if (r.ok) orderType = "dig";
    return r;
  }
  function layMines(mineType = "controllable") {
    const u = unit(selectedId);
    if (!canCommand(u)) return { ok: false, reason: "нельзя отдать приказ" };
    discardPending();
    const r = game.planOrder({ unitId: u.id, type: "layMines", mineType, target: [u.x, u.y] });
    if (r.ok) orderType = "layMines";
    return r;
  }
  function toggleMines() {
    const u = unit(selectedId);
    if (!canCommand(u)) return { ok: false, reason: "нельзя отдать приказ" };
    discardPending();
    const r = game.planOrder({ unitId: u.id, type: "toggleMines", target: [u.x, u.y] });
    if (r.ok) orderType = "toggleMines";
    return r;
  }
  function breach(method = "manual") {
    const u = unit(selectedId);
    if (!canCommand(u)) return { ok: false, reason: "нельзя отдать приказ" };
    discardPending();
    const r = game.planOrder({ unitId: u.id, type: "breach", method, target: [u.x, u.y] });
    if (r.ok) orderType = "breach";
    return r;
  }
  function sleep() {
    const u = unit(selectedId);
    if (!canCommand(u)) return { ok: false, reason: "нельзя отдать приказ" };
    pending = null;
    waypoints.delete(u.id);
    const r = game.planOrder({ unitId: u.id, type: "sleep" });
    if (r.ok) { orderType = "sleep"; }
    return r;
  }

  function breakContact(x, y, coverBy) {
    const u = unit(selectedId);
    if (!canCommand(u)) return { ok: false, reason: "нельзя отдать приказ" };
    pending = null;
    waypoints.delete(u.id);
    const ord = { unitId: u.id, type: "breakContact", to: [x, y] };
    if (coverBy && coverBy.length) ord.coverBy = coverBy;
    const r = game.planOrder(ord);
    if (r.ok) { orderType = "breakContact"; }
    return r;
  }

  function cancel() {
    const u = unit(selectedId);
    if (!u) return { ok: false };
    pending = null;
    waypoints.delete(u.id);
    if (orderType === "hold") orderType = "move";
    return game.cancelOrder(u.id);
  }

  function reset() { selectedId = null; pending = null; pendingFire = null; pickingWithdraw = false; onContactBy.clear(); waypoints.clear(); orderType = "move"; combatOnRoad = false; }

  /** Достижимые клетки для подсветки: при продолжении маршрута — от конца маршрута. */
  function reachableForSelection(append) {
    const u = unit(selectedId);
    if (!canCommand(u) || orderType === "hold") return null;
    let from = null;
    if (append) {
      if (pending && pending.unitId === u.id && pending.path.length) from = pending.path[pending.path.length - 1];
      else { const o = currentOrder(u.id); if (o && o.path && o.path.length) from = o.path[o.path.length - 1]; }
    }
    return game.reachable(u.id, engineType(), from);
  }


  // ---------------- этап 3: огонь, огонь по условию, действие при контакте ----------------
  const standingOf = (id) => {
    const s = state();
    const so = s.standingOrders || {};
    if (so[id]) return so[id];
    const u = s.units.find((q) => q.id === id);
    return u && u.firePrep ? u.firePrep : null;
  };
  const detectedEnemies = () => { const s = state(); return s.units.filter((u) => u.side !== s.side && u.contact === "detected" && u.alive !== false); };
  const markerAt = (x, y) => (state().contacts || []).find((m) => m.x === x && m.y === y) || null;
  const hasIndirect = (u) => Array.isArray(u && u.weapons) && u.weapons.some((w) => w.role === "indirect");
  const isMovingOrder = (o) => !!o && (o.type === "move" || o.type === "covertMove") && o.path && o.path.length > 0;

  /** Действие при контакте выбранного отряда: из уже отданного приказа движения, иначе из выбора в интерфейсе. */
  function onContactOf(id) {
    if (!id) return null;
    const o = currentOrder(id);
    if (o && o.onContact) return o.onContact;
    return onContactBy.get(id) || null;
  }
  function setOnContact(action, to) {
    const u = unit(selectedId);
    if (!canCommand(u)) return { ok: false, reason: "нельзя отдать приказ" };
    if (!["continue", "halt", "withdraw"].includes(action)) return { ok: false, reason: "неизвестное действие" };
    const prev = onContactOf(u.id);
    const oc = { action };
    if (action === "withdraw") {
      const t = to || (prev && prev.to);
      if (t) oc.to = [t[0], t[1]];
    }
    onContactBy.set(u.id, oc);
    pickingWithdraw = action === "withdraw" && !oc.to;
    const o = currentOrder(u.id);
    if (isMovingOrder(o)) {
      const upd = { unitId: u.id, type: o.type, path: o.path };
      if (o.mode) upd.mode = o.mode;
      if (action !== "continue" && (action !== "withdraw" || oc.to)) upd.onContact = oc;
      const r = game.planOrder(upd);
      if (!r.ok) return r;
    }
    return { ok: true, onContact: oc, needsPoint: pickingWithdraw };
  }
  function setWithdrawPoint(x, y) {
    const r = setOnContact("withdraw", [x, y]);
    pickingWithdraw = false;
    return r;
  }

  /**
   * Предпросмотр «Огонь» по клетке (x, y): цель — только обнаруженный противник;
   * для навесного оружия также клетка или маркер потерянного контакта.
   * Расчёт — game.previewFire с учётом тумана войны.
   */
  function proposeFire(x, y, weapon) {
    const u = unit(selectedId);
    if (!canCommand(u)) return { ok: false, reason: "нельзя отдать приказ" };
    const s = state();
    const enemy = detectedEnemies().find((e) => e.x === x && e.y === y) || null;
    let target = null;
    if (enemy) target = { unitId: enemy.id };
    else {
      const own = s.units.find((q) => q.side === s.side && q.x === x && q.y === y);
      if (own) return { ok: false, reason: "Цель огня — обнаруженный противник" };
      if (!hasIndirect(u)) return { ok: false, reason: "Цель огня — обнаруженный противник. Щёлкните по его знаку." };
      target = { x, y };
    }
    const o = currentOrder(u.id);
    const opts = { side: s.side, shooterMoved: isMovingOrder(o) };
    if (weapon) opts.weaponId = weapon;
    const bd = game.previewFire(u.id, target, opts);
    pendingFire = { unitId: u.id, target, weapon: weapon || null, bd, targetName: enemy ? enemy.name : null, marker: !enemy && !!markerAt(x, y) };
    if (!bd) return { ok: false, reason: "Нет расчёта огня по этой цели", pending: pendingFire };
    return { ok: !!bd.ok, reason: bd.reason || null, pending: pendingFire };
  }
  function setFireWeapon(weapon) {
    if (!pendingFire) return { ok: false, reason: "нет выбранной цели" };
    const t = pendingFire.target;
    const x = t.unitId ? (state().units.find((q) => q.id === t.unitId) || {}).x : t.x;
    const y = t.unitId ? (state().units.find((q) => q.id === t.unitId) || {}).y : t.y;
    if (x === undefined) return { ok: false, reason: "цель больше не видна" };
    return proposeFire(x, y, weapon || null);
  }
  function confirmFire() {
    if (!pendingFire) return { ok: false, reason: "нет выбранной цели" };
    const pf = pendingFire;
    if (!pf.bd || !pf.bd.ok) return { ok: false, reason: "огонь по этой цели невозможен" };
    const o = { unitId: pf.unitId, type: "fire", target: pf.target };
    if (pf.weapon) o.weapon = pf.weapon;
    const r = game.planOrder(o);
    if (r.ok) { pendingFire = null; orderType = "fire"; }
    return r;
  }
  function discardFire() { pendingFire = null; }

  /** «Огонь по условию»: щелчок задаёт направление сектора; дальность — из поля или расстояние до клетки. */
  function setFirePrep(x, y) {
    const u = unit(selectedId);
    if (!canCommand(u)) return { ok: false, reason: "нельзя отдать приказ" };
    if (u.x === x && u.y === y) return { ok: false, reason: "Укажите клетку направления сектора" };
    const d = hexDistTiles(u.x, u.y, x, y);
    const range = prepRange || Math.max(1, Math.round(d));
    const r = game.planOrder({ unitId: u.id, type: "firePrep", sector: { target: { x, y }, width: prepWidth }, rangeTiles: range });
    if (r.ok) orderType = "firePrep";
    return Object.assign({}, r, { rangeTiles: range });
  }
  function cancelFirePrep() {
    const u = unit(selectedId);
    if (!canCommand(u)) return { ok: false, reason: "нельзя отдать приказ" };
    return game.cancelFirePrep(u.id);
  }
  function setPrepWidth(w) { prepWidth = w && w >= 1 && w <= 360 ? Math.round(w) : 60; }
  function setPrepRange(r) { prepRange = r && r >= 1 ? Math.floor(r) : null; }

  return {
    get selectedId() { return selectedId; },
    get orderType() { return orderType; },
    get combatOnRoad() { return combatOnRoad; },
    get pending() { return pending; },
    engineType, select, setOrderType, setCombatOnRoad, canCommand, preview, propose, confirm, discardPending,
    hold, rest, sleep, dig, layMines, toggleMines, breach, breakContact, cancel, reset, currentOrder, observe, setObserveWidth,
    get observeWidth() { return observeWidth; }, reachableForSelection, unit,
    isHold,
    standingOf, onContactOf, setOnContact, setWithdrawPoint,
    proposeFire, setFireWeapon, confirmFire, discardFire,
    setFirePrep, cancelFirePrep, setPrepWidth, setPrepRange, detectedEnemies,
    get pendingFire() { return pendingFire; },
    get pickingWithdraw() { return pickingWithdraw; },
    setPickingWithdraw(v) { pickingWithdraw = !!v; },
    get prepWidth() { return prepWidth; },
    get prepRange() { return prepRange; },
    waypointsOf: (id) => waypoints.get(id) || null,
    forgetWaypoints: (id) => waypoints.delete(id),
  };
}
