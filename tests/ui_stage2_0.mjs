// Этап 2: приказы отдаются одним щелчком, кнопки «Подтвердить приказ» больше нет — её нажатия убраны.
// UI этапа 2.0: меню, стороны, приказы, передача хода, 8 ходов, сохранение, разбор, раскладка.
// Этап 2: приказы отдаются одним щелчком, кнопки «Подтвердить приказ» больше нет — её нажатия убраны.
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const IMG = "/workspace/hostomel-game/tests/reports/img/stage2_regression/";
const R = { steps: [], errors: [], shots: [] };
const log = (k, v) => { R.steps.push({ k, v }); console.log(k, JSON.stringify(v)); };
export default async function (api) {
  const ev = (e) => api.eval(e);
  const shot = async (n) => { await api.shot(IMG + n); R.shots.push("tests/reports/img/" + n); };
  const clickId = async (id) => {
    const p = await ev("(() => { const el = document.getElementById('" + id + "'); const r = el.getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2, el.disabled, r.width]; })()");
    await api.click(Math.round(p[0]), Math.round(p[1]));
    await api.sleep(150);
    return p;
  };
  const clickCell = async (x, y, shift = false, button = "left") => {
    const p = await ev("window.HostomelUI.screenOf(" + x + "," + y + ")");
    await api.click(Math.round(p[0]), Math.round(p[1]), button, shift ? 8 : 0);
    await api.sleep(120);
    return p;
  };
  const st = () => ev("(() => { const s = window.HostomelUI.state(); return { turn: s.turn, phase: s.phase, side: s.planningSide, next: s.handoverNext, mode: s.mode, orders: s.orders, result: s.result, units: s.units.map(u => u.id + ':' + u.x + ',' + u.y).join(' ') }; })()");
  const uiState = () => ev("(() => { const o = window.HostomelUI.ui.orders; return { sel: o.selectedId, type: o.orderType, combat: o.combatOnRoad, pending: o.pending ? { unitId: o.pending.unitId, type: o.pending.type, len: o.pending.path.length, wp: o.pending.waypoints, cost: o.pending.cost } : null, card: document.getElementById('unitCard').innerText, btnCovertActive: document.getElementById('btnCovert').classList.contains('active'), btnMoveActive: document.getElementById('btnMove').classList.contains('active'), flash: document.getElementById('flash').style.display !== 'none' ? document.getElementById('flash').innerText : null, pendingBox: document.getElementById('pendingBox') ? document.getElementById('pendingBox').style.display : null }; })()");
  const key = async (k, code, vk) => {
    await api.eval("1");
    // через CDP
  };

  await api.goto(BASE + "index.html");
  await api.sleep(3500);
  await shot("01_menu.png");
  log("menu", await ev("({menu: getComputedStyle(document.getElementById('menu')).display, status: document.getElementById('status').textContent, tiles: window.HostomelUI.mapState()})"));

  // ---------- hotseat ----------
  const hb = await ev("(() => { const r = document.querySelector('[data-mode=hotseat]').getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; })()");
  await api.click(Math.round(hb[0]), Math.round(hb[1]));
  await api.sleep(600);
  log("hotseat start", await st());
  await shot("02_hotseat_rf_plan.png");

  // выбрать rf_bmd кликом
  await clickCell(68, 33);
  log("select bmd", await uiState());
  // зона досягаемости
  const reach = await ev("(() => { const g = window.HostomelUI.game(); const r = g.reachable('rf_bmd', 'move'); return { n: r.cells.length, maxCost: Math.max(...r.cells.map(c => c.cost)) }; })()");
  log("reach bmd", reach);
  await shot("03_reach_bmd.png");

  // движение: клик по достижимой клетке -> предпросмотр, затем подтверждение
  const tgt = await ev("(() => { const g = window.HostomelUI.game(); const p = g.previewPath('rf_bmd', 68, 30, 'move'); return p ? p.path[p.path.length-1] : null; })()");
  await clickCell(68, 30);
  log("preview move", await uiState());
  await shot("04_preview_confirm.png");
  log("after confirm", { ui: await uiState(), st: (await st()).orders });

  // тип приказа переносится? выберем скрытное, затем другой отряд
  await clickId("btnCovert");
  log("covert selected on bmd", await uiState());
  await clickCell(72, 37); // rf_dsh2
  log("select dsh2 after covert", await uiState());
  await shot("05_order_type_carryover.png");
  // скрытный приказ dsh2
  const ct = await ev("(() => { const g = window.HostomelUI.game(); const r = g.reachable('rf_dsh2', 'covertMove'); const c = r.cells.find(c => c.x !== 72 || c.y !== 37); return c ? [c.x, c.y] : null; })()");
  // выбрать клетку рядом
  await clickCell(ct[0], ct[1]);
  log("covert preview", await uiState());
  log("covert confirmed", (await st()).orders);

  // hold
  await clickCell(64, 22); // rf_hq
  await clickId("btnHold");
  log("hold rf_hq", { ui: await uiState(), orders: (await st()).orders });
  await shot("06_hold.png");

  // Shift waypoints: rf_pzrk
  await clickCell(60, 19);
  await ev("window.HostomelUI.setOrderType('move')");
  const wps = await ev("(() => { const g = window.HostomelUI.game(); const r = g.reachable('rf_pzrk', 'move'); return r.cells.filter(c => Math.abs(c.x-60)+Math.abs(c.y-19) <= 2).map(c => [c.x, c.y]); })()");
  log("pzrk nearby reachable", wps);
  // первая точка
  const wp1 = wps.find((c) => c[0] === 60 && c[1] === 20) || wps[0];
  await clickCell(wp1[0], wp1[1]);
  const before = await uiState();
  // shift click соседнюю
  const wp2 = await ev("(() => { const g = window.HostomelUI.game(); const p = window.HostomelUI.ui.orders.pending; const last = p ? p.path[p.path.length-1] : [60,19]; const r = g.reachable('rf_pzrk', 'move', last); const c = r.cells.find(c => Math.max(Math.abs(c.x-last[0]), Math.abs(c.y-last[1])) === 1 && !(c.x===60 && c.y===19)); return c ? [c.x, c.y] : null; })()");
  if (wp2) await clickCell(wp2[0], wp2[1], true);
  log("shift waypoint", { wp1, wp2, before: before.pending, after: (await uiState()).pending });
  await shot("07_shift_waypoint.png");
  log("waypoint confirmed", (await st()).orders);

  // отмена приказа: выбрать rf_pzrk и отменить
  await clickCell(60, 19);
  await clickId("btnCancel");
  log("cancel pzrk", (await st()).orders);
  // правая кнопка отмена — повторно отдадим и отменим правой
  await clickCell(wp1[0], wp1[1]);
  await clickCell(60, 19);
  await clickCell(61, 21, false, "right");
  log("right click cancel", (await st()).orders);

  // разбор движения: навести на клетку
  await clickCell(68, 33);
  await ev("window.HostomelUI.setOrderType('move')");
  const hp = await ev("window.HostomelUI.screenOf(68, 31)");
  await api.move(Math.round(hp[0]), Math.round(hp[1]));
  await api.sleep(200);
  const expl = await ev("(() => { const el = document.getElementById('explain'); const r = el.getBoundingClientRect(); const g = window.HostomelUI.game(); return { display: getComputedStyle(el).display, text: el.innerText, rect: [r.left, r.top, r.right, r.bottom], engine: g.explainMove('rf_bmd', 68, 31, 'move'), preview: g.previewPath('rf_bmd', 68, 31, 'move') }; })()");
  log("explain", expl);
  await shot("08_explain.png");

  // панели
  const layout = await ev("(() => { const ids = ['tools','weather','info','explain','legend','attr','flash']; const o = {}; for (const id of ids) { const el = document.getElementById(id); const r = el.getBoundingClientRect(); o[id] = { display: getComputedStyle(el).display, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], scrollH: el.scrollHeight, clientH: el.clientHeight }; } o.win = [innerWidth, innerHeight]; o.toolsScroll = document.getElementById('tools').scrollHeight > document.getElementById('tools').clientHeight; return o; })()");
  log("layout", layout);
  await shot("09_layout_1280.png");

  // конец планирования -> передача
  await clickId("endTurn");
  await api.sleep(300);
  const ho = await ev("(() => ({ display: getComputedStyle(document.getElementById('handover')).display, text: document.getElementById('handoverText').innerText, canvasVisibleUnits: null, tools: document.getElementById('tools').innerText.slice(0, 400) }))()");
  log("handover", ho);
  // проверка, что экран передачи закрывает карту: elementFromPoint в центре
  const cover = await ev("(() => { const el = document.elementFromPoint(700, 400); return el ? (el.id || el.className || el.tagName) : null; })()");
  log("handover covers center", cover);
  await shot("10_handover.png");
  await clickId("handoverNext");
  await api.sleep(300);
  log("zsu plan", await st());
  await shot("11_zsu_plan.png");

  // приказы ЗСУ: движение одного
  await clickCell(84, 30);
  log("select recon", await uiState());
  const rt = await ev("(() => { const g = window.HostomelUI.game(); const r = g.reachable('zsu_recon', 'move'); let best = null; for (const c of r.cells) { const d = Math.hypot(c.x-77, c.y-36); if (!best || d < best.d) best = {c, d}; } return [best.c.x, best.c.y]; })()");
  await clickCell(rt[0], rt[1]);
  log("zsu recon order", (await st()).orders);

  // сохранение в браузере
  await clickId("saveLocal");
  const saved = await ev("localStorage.getItem('hostomel-save-v1')");
  log("saved local", saved ? { len: saved.length, schema: JSON.parse(saved).schema, turn: JSON.parse(saved).state.turn, pending: JSON.parse(saved).pendingOrders } : null);

  await clickId("endTurn");
  await api.sleep(400);
  await shot("12_execution.png");
  await api.sleep(5000);
  log("after turn 1", await st());
  await shot("13_after_turn1.png");

  // загрузка
  await clickId("loadLocal");
  await api.sleep(300);
  log("after load local", await st());

  // экспорт: перехватим скачивание
  await ev("(() => { window.__dl = null; const orig = URL.createObjectURL; URL.createObjectURL = (b) => { b.text().then(t => window.__dl = t); return orig(b); }; })()");
  await clickId("saveExport");
  await api.sleep(400);
  const dl = await ev("window.__dl");
  log("export", dl ? { schema: JSON.parse(dl).schema, turn: JSON.parse(dl).state.turn, len: dl.length } : null);
  if (dl) (await import("node:fs")).writeFileSync("/workspace/hostomel-game/tests/reports/export_save_stage2_regression.json", dl);

  // импорт файла
  if (dl) {
    await ev("(() => { const dt = new DataTransfer(); dt.items.add(new File([" + JSON.stringify(dl) + "], 'save.json', { type: 'application/json' })); const inp = document.getElementById('importFile'); inp.files = dt.files; inp.dispatchEvent(new Event('change')); })()");
    await api.sleep(400);
    log("after import", await st());
  }

  // доиграть до конца
  for (let i = 0; i < 400; i++) { // запас шагов на 33 хода с передачами и анимацией
    const s = await st();
    if (s.phase === "end") break;
    const hoDisp = await ev("getComputedStyle(document.getElementById('handover')).display");
    if (hoDisp !== "none") { await clickId("handoverNext"); await api.sleep(200); continue; }
    if (s.phase === "plan") { await clickId("endTurn"); await api.sleep(4500); continue; }
    await api.sleep(1000);
  }
  log("end", await st());
  log("result screen", await ev("({display: getComputedStyle(document.getElementById('result')).display, text: document.getElementById('resultText').innerText})"));
  await shot("14_result.png");

  // стороны по отдельности
  await clickId("again");
  await api.sleep(300);
  for (const mode of ["rf", "zsu"]) {
    const b = await ev("(() => { const r = document.querySelector('[data-mode=" + mode + "]').getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; })()");
    await api.click(Math.round(b[0]), Math.round(b[1]));
    await api.sleep(500);
    log("mode " + mode, await st());
    await shot("15_mode_" + mode + ".png");
    await clickId("toMenu");
    await api.sleep(200);
  }
  R.logs = api.logs;
  (await import("node:fs")).writeFileSync("/workspace/hostomel-game/tests/reports/ui_run_stage2_regression.json", JSON.stringify(R, null, 1));
  console.log("CONSOLE", JSON.stringify(api.logs));
}
