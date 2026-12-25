/* Этап 1: карта и движение. Пошаговая игра, скрытые приказы, одновременное выполнение. */
(function () {
  const TS = 32;
  const $ = (id) => document.getElementById(id);

  const state = {
    terrain: null, map: null, unitsData: null, rules: null,
    mode: null,          // 'rf' | 'zsu' | 'hotseat'
    humanSides: [],
    units: [],
    turn: 1,
    phase: "menu",       // menu | plan | handover | execute | end
    planningSide: null,
    orders: { rf: {}, zsu: {} },
    selected: null,
    orderMode: "move",   // move | covert
    hover: null,
    cam: { x: 0, y: 0 },
    zoom: 1,
    showGrid: false,
    anim: null,
    result: null,
    log: [],
  };

  let full, fctx, view, vctx, mini, mctx;

  // ---------- данные ----------
  async function loadAll() {
    const [terrain, map, unitsData, rules] = await Promise.all([
      fetch("data/terrain.json").then((r) => r.json()),
      fetch("data/map.json").then((r) => r.json()),
      fetch("data/units.json").then((r) => r.json()),
      fetch("data/rules.json").then((r) => r.json()),
    ]);
    HostomelTiles.expandMap(map);
    Object.assign(state, { terrain, map, unitsData, rules });
    full = document.createElement("canvas");
    full.width = map.width * TS; full.height = map.height * TS;
    fctx = full.getContext("2d");
    HostomelTiles.drawMap(fctx, map, terrain, {});
  }

  const grid = () => state.map.grid;
  const W = () => state.map.width, H = () => state.map.height;
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < W() && y < H();
  const tileAt = (x, y) => grid()[y][x];

  function unitAt(x, y) { return state.units.find((u) => u.alive && u.x === x && u.y === y) || null; }
  function sideUnits(side) { return state.units.filter((u) => u.side === side && u.alive); }

  function moveBudget(u, covert) {
    const b = covert ? Math.max(1, Math.floor(u.move * state.rules.movement.covertMoveFactor)) : u.move;
    return b;
  }

  function terrainCost(u, x, y) {
    const code = tileAt(x, y);
    const t = state.terrain.types[code];
    if (!t) return null;
    if (u.mobility === "air") return 1;
    if (u.mobility === "vehicle") {
      if (t.vehicleMoveCost === null || t.vehicleMoveCost === undefined) return null;
      return t.vehicleMoveCost;
    }
    if (t.moveCost === null || t.moveCost === undefined) return null;
    return t.moveCost;
  }

  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

  // Дейкстра: стоимость достижения клеток
  function dijkstra(u, budget) {
    const dist = new Map();
    const prev = new Map();
    const key = (x, y) => y * W() + x;
    dist.set(key(u.x, u.y), 0);
    const open = [[0, u.x, u.y]];
    while (open.length) {
      open.sort((a, b) => a[0] - b[0]);
      const [d, x, y] = open.shift();
      if (d > dist.get(key(x, y))) continue;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (!inBounds(nx, ny)) continue;
        const c = terrainCost(u, nx, ny);
        if (c === null) continue;
        // диагональ: нельзя протискиваться между двумя непроходимыми клетками
        if (dx !== 0 && dy !== 0) {
          if (terrainCost(u, x + dx, y) === null && terrainCost(u, x, y + dy) === null) continue;
        }
        const step = c * (dx !== 0 && dy !== 0 ? state.rules.movement.diagonalCostMultiplier : 1);
        const nd = d + step;
        if (nd > budget + 1e-9) continue;
        const k = key(nx, ny);
        if (!dist.has(k) || nd < dist.get(k) - 1e-9) {
          dist.set(k, nd);
          prev.set(k, [x, y]);
          open.push([nd, nx, ny]);
        }
      }
    }
    return { dist, prev, key };
  }

  function pathTo(u, tx, ty, covert) {
    const budget = moveBudget(u, covert);
    const { dist, prev, key } = dijkstra(u, budget);
    const k = key(tx, ty);
    if (!dist.has(k)) return null;
    const path = [];
    let cur = [tx, ty];
    while (!(cur[0] === u.x && cur[1] === u.y)) {
      path.push(cur);
      cur = prev.get(key(cur[0], cur[1]));
      if (!cur) return null;
    }
    path.reverse();
    return { path, cost: dist.get(k) };
  }

  // ---------- запуск партии ----------
  function startMatch(mode) {
    state.mode = mode;
    state.humanSides = mode === "hotseat" ? ["rf", "zsu"] : [mode];
    state.units = state.unitsData.units.map((u) => Object.assign({ alive: true }, u));
    state.turn = 1;
    state.orders = { rf: {}, zsu: {} };
    state.result = null;
    state.selected = null;
    state.log = [];
    $("menu").style.display = "none";
    $("result").style.display = "none";
    beginPlanning(state.humanSides[0]);
    centerOn(68, 28);
  }

  function beginPlanning(side) {
    state.planningSide = side;
    state.phase = "plan";
    state.selected = null;
    hideOverlays();
    updateHud();
    draw();
  }

  function hideOverlays() {
    $("handover").style.display = "none";
    $("menu").style.display = "none";
  }

  function sideName(side) { return side === "rf" ? "РФ" : "ЗСУ"; }

  // ---------- приказы ----------
  function currentOrder(u) { return state.orders[u.side][u.id] || null; }

  function setDestination(u, tx, ty, append) {
    const covert = state.orderMode === "covert";
    const existing = currentOrder(u);
    let start = u;
    let basePath = [];
    if (append && existing && existing.path.length) {
      const last = existing.path[existing.path.length - 1];
      start = Object.assign({}, u, { x: last[0], y: last[1] });
      basePath = existing.path.slice();
    }
    // бюджет: весь путь от начала, поэтому ищем путь от старта с полным бюджетом и проверяем суммарную стоимость
    const res = pathTo(start, tx, ty, covert);
    if (!res) { flash("Клетка недостижима за этот ход"); return; }
    const path = basePath.concat(res.path);
    // проверка общей стоимости
    const total = pathCost(u, path, covert);
    if (total > moveBudget(u, covert) + 1e-6) { flash("Не хватает очков движения"); return; }
    state.orders[u.side][u.id] = { type: covert ? "covert" : "move", covert, path, cost: total };
    updateHud(); draw();
  }

  function pathCost(u, path, covert) {
    let cost = 0, px = u.x, py = u.y;
    for (const [x, y] of path) {
      const c = terrainCost(u, x, y);
      if (c === null) return Infinity;
      const diag = x !== px && y !== py;
      cost += c * (diag ? state.rules.movement.diagonalCostMultiplier : 1);
      px = x; py = y;
    }
    return cost;
  }

  function cancelOrder(u) {
    if (!u) return;
    delete state.orders[u.side][u.id];
    updateHud(); draw();
  }

  // ---------- завершение планирования ----------
  function endPlanning() {
    if (state.phase !== "plan") return;
    const idx = state.humanSides.indexOf(state.planningSide);
    if (state.mode === "hotseat" && idx === 0) {
      state.phase = "handover";
      $("handoverText").textContent = "Передайте устройство второму игроку. Приказы " + sideName(state.planningSide) + " скрыты.";
      $("handoverNext").textContent = "Я — " + sideName(state.humanSides[1]) + ", начать планирование";
      $("handover").style.display = "flex";
      state.selected = null;
      draw();
      return;
    }
    executeTurn();
  }

  function handoverContinue() {
    beginPlanning(state.humanSides[1]);
  }

  // ---------- одновременное выполнение ----------
  function executeTurn() {
    state.phase = "execute";
    state.selected = null;
    $("handover").style.display = "none";
    const movers = [];
    for (const side of ["rf", "zsu"]) {
      // сторона, которой не управляет человек, удерживает позицию
      if (!state.humanSides.includes(side)) continue;
      for (const u of sideUnits(side)) {
        const o = state.orders[side][u.id];
        if (o && o.path.length) movers.push({ u, path: o.path.slice(), covert: o.covert, halted: false });
      }
    }
    const steps = [];
    let active = true;
    let guard = 0;
    while (active && guard++ < 200) {
      active = false;
      const intents = [];
      for (const m of movers) {
        if (m.halted || m.path.length === 0) continue;
        intents.push(m);
      }
      if (!intents.length) break;
      active = true;
      const pos = new Map();
      for (const u of state.units) if (u.alive) pos.set(u.id, [u.x, u.y]);
      // кто собирается уйти
      const leaving = new Set(intents.map((m) => m.u.id));
      const targetCount = new Map();
      for (const m of intents) {
        const [tx, ty] = m.path[0];
        const k = ty * W() + tx;
        targetCount.set(k, (targetCount.get(k) || 0) + 1);
      }
      const moved = [];
      for (const m of intents) {
        const [tx, ty] = m.path[0];
        const k = ty * W() + tx;
        let blocked = false;
        if (targetCount.get(k) > 1) blocked = true;
        const occ = state.units.find((o) => o.alive && o.id !== m.u.id && o.x === tx && o.y === ty);
        if (occ && !leaving.has(occ.id)) blocked = true;
        // обмен местами
        if (occ && leaving.has(occ.id)) {
          const om = intents.find((q) => q.u.id === occ.id);
          if (om && om.path[0][0] === m.u.x && om.path[0][1] === m.u.y) blocked = true;
        }
        if (blocked) { m.halted = true; m.blocked = true; }
        else moved.push(m);
      }
      // если тот, кто должен был уйти, остался из-за блокировки, клетка занята — повторная проверка
      let changed = true;
      while (changed) {
        changed = false;
        for (let i = moved.length - 1; i >= 0; i--) {
          const m = moved[i];
          const [tx, ty] = m.path[0];
          const occ = state.units.find((o) => o.alive && o.id !== m.u.id && o.x === tx && o.y === ty);
          if (occ) {
            const occMoves = moved.find((q) => q.u.id === occ.id);
            if (!occMoves) { m.halted = true; m.blocked = true; moved.splice(i, 1); changed = true; }
          }
        }
      }
      const frame = [];
      for (const m of moved) {
        const from = [m.u.x, m.u.y];
        const [tx, ty] = m.path.shift();
        m.u.x = tx; m.u.y = ty;
        frame.push({ id: m.u.id, from, to: [tx, ty] });
      }
      if (frame.length) steps.push(frame);
      else if (!intents.some((m) => !m.halted && m.path.length)) break;
      if (!moved.length) break;
    }
    const halted = movers.filter((m) => m.blocked).map((m) => m.u.name);
    state.log.push({ turn: state.turn, halted });
    animateSteps(steps, halted);
  }

  function animateSteps(steps, halted) {
    let i = 0;
    const stepDur = 260;
    function next() {
      if (i >= steps.length) {
        state.anim = null;
        finishTurn(halted);
        return;
      }
      const frame = steps[i++];
      const t0 = performance.now();
      function tick(now) {
        const t = Math.min(1, (now - t0) / stepDur);
        state.anim = { frame, t };
        draw();
        if (t < 1) requestAnimationFrame(tick);
        else next();
      }
      requestAnimationFrame(tick);
    }
    next();
  }

  function runwayCells() {
    const out = [];
    for (let y = 0; y < H(); y++) for (let x = 0; x < W(); x++) if (tileAt(x, y) === "P") out.push([x, y]);
    return out;
  }

  function checkVictory() {
    const atk = sideUnits("rf"), def = sideUnits("zsu");
    if (atk.length === 0) return { winner: "zsu", reason: "Десант уничтожен." };
    if (state.turn < state.rules.turns) return null;
    const rw = runwayCells();
    const rwSet = new Set(rw.map(([x, y]) => y * W() + x));
    const onRunwayAtk = atk.filter((u) => rwSet.has(u.y * W() + u.x)).length;
    const defOnRunway = def.some((u) => rwSet.has(u.y * W() + u.x));
    const defAdjacent = def.some((u) => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        if (rwSet.has((u.y + dy) * W() + (u.x + dx))) return true;
      }
      return false;
    });
    const rule = state.rules.victory.runwayControl;
    const held = onRunwayAtk >= rule.minAttackerUnitsOnRunway && !defOnRunway && !defAdjacent;
    return {
      winner: held ? "rf" : "zsu",
      reason: held
        ? "Атакующие удерживают полосу: на полосе " + onRunwayAtk + " отр. РФ, обороны на полосе и рядом нет."
        : "Полоса не удержана: на полосе " + onRunwayAtk + " отр. РФ" + (defOnRunway ? ", на полосе есть оборона" : "") + (defAdjacent ? ", оборона рядом с полосой" : "") + ".",
    };
  }

  function finishTurn(halted) {
    const res = checkVictory();
    state.orders = { rf: {}, zsu: {} };
    if (halted && halted.length) flash("Остановлены из-за столкновения: " + halted.join(", "));
    if (res) {
      state.phase = "end";
      state.result = res;
      $("resultText").innerHTML = "<b>" + (res.winner === "rf" ? "Победа РФ (атакующие)" : "Победа ЗСУ (оборона)") + "</b><br>" + res.reason;
      $("result").style.display = "flex";
      updateHud(); draw();
      return;
    }
    state.turn++;
    if (state.mode === "hotseat") {
      state.phase = "handover";
      $("handoverText").textContent = "Ход " + (state.turn - 1) + " выполнен. Передайте устройство игроку " + sideName(state.humanSides[0]) + ".";
      $("handoverNext").textContent = "Я — " + sideName(state.humanSides[0]) + ", начать планирование";
      $("handover").style.display = "flex";
      state.planningSide = null;
      state._afterHandover = state.humanSides[0];
      updateHud(); draw();
      return;
    }
    beginPlanning(state.humanSides[0]);
  }

  // ---------- отрисовка ----------
  function resize() {
    const main = $("main");
    view.width = main.clientWidth;
    view.height = main.clientHeight;
    clampCam(); draw();
  }
  function clampCam() {
    const vw = view.width / state.zoom, vh = view.height / state.zoom;
    state.cam.x = Math.max(0, Math.min(state.cam.x, Math.max(0, full.width - vw)));
    state.cam.y = Math.max(0, Math.min(state.cam.y, Math.max(0, full.height - vh)));
  }
  function centerOn(tx, ty) {
    state.cam.x = (tx + 0.5) * TS - view.width / state.zoom / 2;
    state.cam.y = (ty + 0.5) * TS - view.height / state.zoom / 2;
    clampCam(); draw();
  }

  function tileCenter(x, y) { return [(x + 0.5) * TS, (y + 0.5) * TS]; }

  function drawWorld() {
    vctx.drawImage(full, 0, 0);
    if (state.showGrid) {
      vctx.strokeStyle = "rgba(16,20,12,0.28)";
      vctx.beginPath();
      for (let x = 0; x <= W(); x++) { vctx.moveTo(x * TS + 0.5, 0); vctx.lineTo(x * TS + 0.5, H() * TS); }
      for (let y = 0; y <= H(); y++) { vctx.moveTo(0, y * TS + 0.5); vctx.lineTo(W() * TS, y * TS + 0.5); }
      vctx.stroke();
    }
    if (state.phase === "menu") return;

    // достижимая область
    const sel = state.selected;
    if (sel && state.phase === "plan" && sel.side === state.planningSide) {
      const covert = state.orderMode === "covert";
      const { dist, key } = dijkstra(sel, moveBudget(sel, covert));
      vctx.fillStyle = covert ? "rgba(120, 80, 200, 0.28)" : "rgba(255, 240, 120, 0.32)";
      for (const [k] of dist) {
        const x = k % W(), y = Math.floor(k / W());
        if (x === sel.x && y === sel.y) continue;
        vctx.fillRect(x * TS + 1, y * TS + 1, TS - 2, TS - 2);
      }
    }

    // приказы своей планирующей стороны
    if (state.phase === "plan" && state.planningSide) {
      for (const u of sideUnits(state.planningSide)) {
        const o = state.orders[state.planningSide][u.id];
        if (!o || !o.path.length) continue;
        drawPath(u, o.path, o.covert ? "#b48cff" : "#ffe066");
      }
    }

    // подсветка полосы
    // юниты
    const animPos = new Map();
    if (state.anim) {
      for (const f of state.anim.frame) {
        const t = state.anim.t;
        animPos.set(f.id, [f.from[0] + (f.to[0] - f.from[0]) * t, f.from[1] + (f.to[1] - f.from[1]) * t]);
      }
    }
    for (const u of state.units) {
      if (!u.alive) continue;
      const p = animPos.get(u.id) || [u.x, u.y];
      const [cx, cy] = tileCenter(p[0], p[1]);
      if (u === sel) {
        vctx.strokeStyle = "#ffffff";
        vctx.lineWidth = 2;
        vctx.strokeRect(u.x * TS + 1, u.y * TS + 1, TS - 2, TS - 2);
        vctx.lineWidth = 1;
      }
      UnitSymbols.drawSymbol(vctx, cx, cy + 2, { affiliation: u.side, fn: u.symbol, echelon: u.echelon, scale: 1 });
    }

    // предпросмотр пути при наведении
    if (sel && state.phase === "plan" && state.hover && sel.side === state.planningSide) {
      const [hx, hy] = state.hover;
      if (!(hx === sel.x && hy === sel.y) && !unitAt(hx, hy)) {
        const res = pathTo(sel, hx, hy, state.orderMode === "covert");
        if (res) drawPath(sel, res.path, "rgba(255,255,255,0.85)", true);
      }
    }
  }

  function drawPath(u, path, color, preview) {
    vctx.save();
    vctx.strokeStyle = color;
    vctx.lineWidth = preview ? 2 : 3;
    if (preview) vctx.setLineDash([4, 3]);
    vctx.beginPath();
    let [cx, cy] = tileCenter(u.x, u.y);
    vctx.moveTo(cx, cy);
    for (const [x, y] of path) { [cx, cy] = tileCenter(x, y); vctx.lineTo(cx, cy); }
    vctx.stroke();
    const last = path[path.length - 1];
    if (last) {
      const [lx, ly] = tileCenter(last[0], last[1]);
      vctx.fillStyle = color;
      vctx.fillRect(lx - 4, ly - 4, 8, 8);
    }
    // точки маршрута
    vctx.setLineDash([]);
    for (const [x, y] of path.slice(0, -1)) {
      const [px, py] = tileCenter(x, y);
      vctx.fillStyle = color;
      vctx.fillRect(px - 2, py - 2, 4, 4);
    }
    vctx.restore();
  }

  const MS = 2;
  let miniBase = null;
  function drawMini() {
    if (!miniBase) {
      mini.width = W() * MS; mini.height = H() * MS;
      miniBase = document.createElement("canvas");
      miniBase.width = mini.width; miniBase.height = mini.height;
      miniBase.getContext("2d").drawImage(full, 0, 0, full.width, full.height, 0, 0, mini.width, mini.height);
    }
    mctx.drawImage(miniBase, 0, 0);
    for (const u of state.units) {
      if (!u.alive) continue;
      mctx.fillStyle = u.side === "rf" ? "#ff3030" : "#2080ff";
      mctx.fillRect(u.x * MS - 1, u.y * MS - 1, 4, 4);
      mctx.strokeStyle = "#000";
      mctx.strokeRect(u.x * MS - 1.5, u.y * MS - 1.5, 5, 5);
    }
    mctx.strokeStyle = "#ffef9a";
    mctx.strokeRect(state.cam.x / TS * MS + 0.5, state.cam.y / TS * MS + 0.5, view.width / state.zoom / TS * MS, view.height / state.zoom / TS * MS);
  }

  function draw() {
    if (!full) return;
    vctx.imageSmoothingEnabled = false;
    vctx.fillStyle = "#1d2118";
    vctx.fillRect(0, 0, view.width, view.height);
    vctx.save();
    vctx.scale(state.zoom, state.zoom);
    vctx.translate(-Math.round(state.cam.x), -Math.round(state.cam.y));
    drawWorld();
    vctx.restore();
    drawMini();
  }

  // ---------- HUD ----------
  function updateHud() {
    const side = state.planningSide;
    $("turnLabel").textContent = "Ход " + state.turn + " / " + state.rules.turns;
    let phaseText = "";
    if (state.phase === "plan") phaseText = "Планирование: " + sideName(side);
    else if (state.phase === "execute") phaseText = "Выполнение приказов…";
    else if (state.phase === "handover") phaseText = "Передача хода";
    else if (state.phase === "end") phaseText = "Бой окончен";
    $("phaseLabel").textContent = phaseText;
    $("modeLabel").textContent = state.mode === "hotseat" ? "Вдвоём на одном устройстве" : (state.mode ? "Игра за " + sideName(state.mode) : "");
    $("endTurn").disabled = state.phase !== "plan";

    const u = state.selected;
    const card = $("unitCard");
    if (!u) { card.innerHTML = "<i>Отряд не выбран. Щёлкните по своему знаку.</i>"; }
    else {
      const o = currentOrder(u);
      const t = state.terrain.types[tileAt(u.x, u.y)];
      const mob = u.mobility === "vehicle" ? "техника" : (u.mobility === "air" ? "воздух" : "пешком");
      card.innerHTML =
        "<div class='cardHead'><canvas id='cardSym' width='88' height='80'></canvas><div><b>" + u.name + "</b><br>" +
        sideName(u.side) + " · " + mob + "<br>клетка " + u.x + ":" + u.y + " · " + t.name + "</div></div>" +
        "<table>" +
        "<tr><td>Здоровье</td><td>" + u.health + "</td></tr>" +
        "<tr><td>Мораль</td><td>" + u.morale + "</td></tr>" +
        "<tr><td>Боезапас</td><td>" + u.ammo + "</td></tr>" +
        "<tr><td>Движение</td><td>" + u.move + " (скрытно " + moveBudget(u, true) + ")</td></tr>" +
        "<tr><td>Обзор</td><td>" + u.sight + "</td></tr>" +
        "<tr><td>Дальность</td><td>" + u.range + "</td></tr>" +
        "</table>" +
        "<div>Приказ: " + (o ? (o.covert ? "скрытное движение" : "движение") + ", клеток " + o.path.length + ", стоимость " + (Math.round(o.cost * 10) / 10) : "нет") + "</div>";
      const cc = $("cardSym").getContext("2d");
      cc.imageSmoothingEnabled = false;
      UnitSymbols.drawSymbol(cc, 44, 40, { affiliation: u.side, fn: u.symbol, echelon: u.echelon, scale: 2 });
    }
    const own = u && u.side === state.planningSide && state.phase === "plan";
    $("btnMove").disabled = !own;
    $("btnCovert").disabled = !own;
    $("btnCancel").disabled = !own || !currentOrder(u);
    $("btnMove").classList.toggle("active", state.orderMode === "move");
    $("btnCovert").classList.toggle("active", state.orderMode === "covert");
  }

  let flashTimer = null;
  function flash(msg) {
    const el = $("flash");
    el.textContent = msg;
    el.style.display = "block";
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { el.style.display = "none"; }, 2600);
  }

  function buildLegend() {
    const box = $("legend");
    const rows = [
      ["infantry", "platoon", "Пехота (крест)"],
      ["airassault", "platoon", "Десантно-штурмовая пехота"],
      ["airborne", "platoon", "Парашютно-десантная пехота"],
      ["antitank", "squad", "Противотанковый (ПТРК)"],
      ["airdefence", "squad", "ПВО / ПЗРК"],
      ["mortar", "platoon", "Миномёт"],
      ["recon", "squad", "Разведка"],
      ["mech", "platoon", "Мех. пехота на бронетехнике (БМД/БТР)"],
      ["armour", "platoon", "Бронетехника"],
      ["helicopter", null, "Вертолёт"],
      ["command_post", "company", "Пункт управления"],
    ];
    box.innerHTML = "<b>Знаки (наказ №140)</b>";
    for (const [fn, ech, label] of rows) {
      const row = document.createElement("div");
      row.className = "legRow";
      const c1 = document.createElement("canvas"); c1.width = 44; c1.height = 40;
      const c2 = document.createElement("canvas"); c2.width = 44; c2.height = 40;
      c1.getContext("2d").drawImage(UnitSymbols.getSymbol({ affiliation: "zsu", fn, echelon: ech, scale: 1 }), 0, 0);
      c2.getContext("2d").drawImage(UnitSymbols.getSymbol({ affiliation: "rf", fn, echelon: ech, scale: 1 }), 0, 0);
      const span = document.createElement("span"); span.textContent = label;
      row.appendChild(c1); row.appendChild(c2); row.appendChild(span);
      box.appendChild(row);
    }
    const note = document.createElement("div");
    note.className = "legNote";
    note.innerHTML = "Синий прямоугольник — ЗСУ, красный ромб — РФ.<br>Эшелон: ● отделение, ●●● взвод, І рота.";
    box.appendChild(note);
    const terr = document.createElement("div");
    terr.className = "legNote";
    terr.innerHTML = "<b>Местность</b><br>Вода непроходима. Пойма — только пешком. Мост — переход через воду.";
    box.appendChild(terr);
  }

  // ---------- ввод ----------
  function screenToTile(e) {
    const r = view.getBoundingClientRect();
    const mx = (e.clientX - r.left) / state.zoom + state.cam.x;
    const my = (e.clientY - r.top) / state.zoom + state.cam.y;
    return [Math.floor(mx / TS), Math.floor(my / TS)];
  }

  let drag = null, dragged = false;
  function bindInput() {
    view.addEventListener("mousedown", (e) => {
      drag = { x: e.clientX, y: e.clientY, cx: state.cam.x, cy: state.cam.y, button: e.button };
      dragged = false;
    });
    window.addEventListener("mousemove", (e) => {
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 5) dragged = true;
        if (dragged) {
          state.cam.x = drag.cx - dx / state.zoom;
          state.cam.y = drag.cy - dy / state.zoom;
          clampCam(); draw();
        }
      }
      if (e.target === view) {
        const [tx, ty] = screenToTile(e);
        state.hover = inBounds(tx, ty) ? [tx, ty] : null;
        updateTip(e, tx, ty);
        if (state.selected) draw();
      }
    });
    window.addEventListener("mouseup", (e) => {
      if (drag && !dragged && e.target === view) {
        const [tx, ty] = screenToTile(e);
        if (inBounds(tx, ty)) handleClick(tx, ty, drag.button, e.shiftKey);
      }
      drag = null;
    });
    view.addEventListener("contextmenu", (e) => e.preventDefault());
    view.addEventListener("mouseleave", () => { $("tip").style.display = "none"; state.hover = null; });

    view.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = view.getBoundingClientRect();
      const px = e.clientX - r.left, py = e.clientY - r.top;
      const wx = px / state.zoom + state.cam.x, wy = py / state.zoom + state.cam.y;
      state.zoom = Math.max(0.25, Math.min(4, e.deltaY < 0 ? state.zoom * 2 : state.zoom / 2));
      state.cam.x = wx - px / state.zoom; state.cam.y = wy - py / state.zoom;
      clampCam(); draw();
    }, { passive: false });

    const keyMap = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1], ф: [-1, 0], в: [1, 0], ц: [0, -1], ы: [0, 1] };
    const keys = new Set();
    window.addEventListener("keydown", (e) => {
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (keyMap[k]) { keys.add(k); e.preventDefault(); }
      if (k === "Escape" && state.selected) cancelOrder(state.selected);
    });
    window.addEventListener("keyup", (e) => { const k = e.key.length === 1 ? e.key.toLowerCase() : e.key; keys.delete(k); });
    (function tick() {
      let dx = 0, dy = 0;
      keys.forEach((k) => { dx += keyMap[k][0]; dy += keyMap[k][1]; });
      if (dx || dy) { state.cam.x += dx * 14 / state.zoom; state.cam.y += dy * 14 / state.zoom; clampCam(); draw(); }
      requestAnimationFrame(tick);
    })();

    mini.addEventListener("mousedown", (e) => {
      const r = mini.getBoundingClientRect();
      centerOn((e.clientX - r.left) / MS, (e.clientY - r.top) / MS);
    });

    $("gridToggle").addEventListener("change", (e) => { state.showGrid = e.target.checked; draw(); });
    $("endTurn").addEventListener("click", endPlanning);
    $("btnMove").addEventListener("click", () => { state.orderMode = "move"; updateHud(); draw(); });
    $("btnCovert").addEventListener("click", () => { state.orderMode = "covert"; updateHud(); draw(); });
    $("btnCancel").addEventListener("click", () => cancelOrder(state.selected));
    $("handoverNext").addEventListener("click", () => {
      if (state._afterHandover) { const s = state._afterHandover; state._afterHandover = null; beginPlanning(s); }
      else handoverContinue();
    });
    $("legendToggle").addEventListener("click", () => {
      const l = $("legend");
      l.style.display = l.style.display === "none" ? "block" : "none";
    });
    document.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => startMatch(b.dataset.mode)));
    $("again").addEventListener("click", () => { $("result").style.display = "none"; $("menu").style.display = "flex"; state.phase = "menu"; });
    window.addEventListener("resize", resize);
  }

  function handleClick(tx, ty, button, shift) {
    if (state.phase !== "plan") return;
    const clicked = unitAt(tx, ty);
    if (button === 2) {
      if (state.selected) cancelOrder(state.selected);
      return;
    }
    if (clicked && clicked.side === state.planningSide) {
      state.selected = clicked;
      updateHud(); draw();
      return;
    }
    if (clicked) {
      // чужой отряд — просто показать карточку
      state.selected = clicked;
      updateHud(); draw();
      return;
    }
    const sel = state.selected;
    if (sel && sel.side === state.planningSide) {
      setDestination(sel, tx, ty, shift);
    }
  }

  function updateTip(e, tx, ty) {
    const tip = $("tip");
    if (!inBounds(tx, ty)) { tip.style.display = "none"; return; }
    const code = tileAt(tx, ty);
    const t = state.terrain.types[code];
    const fmt = (v) => (v === null || v === undefined ? "непроходимо" : String(v));
    const u = unitAt(tx, ty);
    tip.innerHTML = "<b>" + t.name + "</b> · " + tx + ":" + ty +
      "<br>Пехота: " + fmt(t.moveCost) + " · техника: " + fmt(t.vehicleMoveCost) +
      "<br>Укрытие: " + t.cover + " · маскировка: " + t.concealment +
      (u ? "<br><b>" + u.name + "</b> (" + sideName(u.side) + ")" : "");
    tip.style.display = "block";
    const mr = $("main").getBoundingClientRect();
    let lx = e.clientX - mr.left + 14, ly = e.clientY - mr.top + 14;
    if (lx + tip.offsetWidth > mr.width - 10) lx -= tip.offsetWidth + 28;
    if (ly + tip.offsetHeight > mr.height - 10) ly -= tip.offsetHeight + 28;
    tip.style.left = lx + "px"; tip.style.top = ly + "px";
  }

  // ---------- старт ----------
  window.addEventListener("DOMContentLoaded", async () => {
    view = $("view"); vctx = view.getContext("2d");
    mini = $("minimap"); mctx = mini.getContext("2d");
    await loadAll();
    buildLegend();
    bindInput();
    resize();
    centerOn(70, 30);
    $("menu").style.display = "flex";
    window.__game = {
      state, startMatch, endPlanning, handoverContinue, setDestination, cancelOrder, pathTo, dijkstra,
      select(id) { state.selected = state.units.find((u) => u.id === id) || null; updateHud(); draw(); },
      order(id, x, y, covert, append) {
        const u = state.units.find((q) => q.id === id);
        state.selected = u;
        state.orderMode = covert ? "covert" : "move";
        setDestination(u, x, y, !!append);
      },
      centerOn, checkVictory,
    };
  });
})();
