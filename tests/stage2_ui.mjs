// Этап 2 (2-T1): проверки интерфейса. Запуск: CDP_PORT=9411 node tests/cdp.mjs tests/stage2_ui.mjs
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const IMG = "/workspace/hostomel-game/tests/reports/img/";
const R = { checks: [], info: {}, shots: [], leaks: [] };
const check = (name, ok, detail) => { R.checks.push({ name, ok: !!ok, detail }); console.log((ok ? "OK   " : "FAIL ") + name + (detail !== undefined ? " — " + JSON.stringify(detail).slice(0, 1200) : "")); };
const info = (k, v) => { R.info[k] = v; console.log("INFO " + k + " — " + JSON.stringify(v).slice(0, 1500)); };

export default async function (api) {
  const ev = (e) => api.eval(e);
  const shot = async (n) => { await api.shot(IMG + n); R.shots.push("tests/reports/img/" + n); };
  const rectOf = (sel) => ev("(() => { const el = document.querySelector(" + JSON.stringify(sel) + "); if (!el) return null; const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2); return { p: [r.left + r.width/2, r.top + r.height/2], hit: top ? (top.id || top.className || top.tagName) : null, shown: r.width > 0 && r.height > 0, open: el.closest('details') ? el.closest('details').open : null }; })()");
  const clickSel = async (sel) => { const r = await rectOf(sel); if (!r) return null; await api.click(Math.round(r.p[0]), Math.round(r.p[1])); await api.sleep(150); return r; };
  const clickCell = async (x, y, shift = false, button = "left") => { const p = await ev("window.HostomelUI.screenOf(" + x + "," + y + ")"); await api.click(Math.round(p[0]), Math.round(p[1]), button, shift ? 8 : 0); await api.sleep(150); return p; };
  const ui = () => ev("(() => { const H = window.HostomelUI; const o = H.ui.orders; const v = H.state(); return { sel: o.selectedId, type: o.orderType, viewSide: H.ui.viewSide, turn: v.turn, phase: v.phase, planningSide: v.planningSide, orders: v.orders, label: document.getElementById('turnLabel').textContent, phaseLabel: document.getElementById('phaseLabel').textContent, card: document.getElementById('unitCard').innerText.split('\\n').filter(l => l.startsWith('Приказ')).join(''), btnMove: document.getElementById('btnMove').classList.contains('active'), btnCovert: document.getElementById('btnCovert').classList.contains('active'), btnHold: document.getElementById('btnHold').classList.contains('active') }; })()");
  const closeFolds = () => ev("(() => { for (const d of document.querySelectorAll('#tools details')) d.open = false; })()");
  const layout = () => ev("(() => { const t = document.getElementById('tools'); const ids = ['endTurn','btnMove','btnCovert','btnHold','btnObserve','btnCancel','explain','detect','unitList','turnLog','saveLocal','loadLocal','mapDetails']; const out = {}; for (const id of ids) { const el = document.getElementById(id); const r = el.getBoundingClientRect(); out[id] = r.width > 0 && r.bottom <= innerHeight + 0.5 && r.top >= 0; } return { scrollHeight: t.scrollHeight, clientHeight: t.clientHeight, visible: out, docScroll: document.documentElement.scrollHeight > innerHeight, size: [innerWidth, innerHeight] }; })()");
  const layoutOk = (l) => l.scrollHeight <= l.clientHeight + 1 && !l.docScroll && Object.values(l.visible).every(Boolean);
  const waitAnim = async () => { for (let i = 0; i < 60; i++) { if (!(await ev("!!window.HostomelUI.ui.animating"))) return; await api.sleep(200); } };
  const handoverShown = () => ev("getComputedStyle(document.getElementById('handover')).display !== 'none'");
  const oracle = () => ev("(() => { const H = window.HostomelUI; const g = H.game(); const full = g.getState(); const side = H.ui.viewSide; const v = g.viewFor(side); const known = new Set([...v.units, ...(v.contacts || [])].map(u => u.id)); const hidden = full.units.filter(u => u.side !== side && u.alive && !known.has(u.id)).map(u => ({ id: u.id, name: u.name, x: u.x, y: u.y })); return { side, phase: full.phase, turn: full.turn, hidden, detected: v.units.filter(u => u.side !== side).map(u => u.id), contacts: (v.contacts || []).map(c => [c.id, c.contactAge]), knownNames: [...v.units, ...(v.contacts || [])].map(u => u.name) }; })()");
  async function leakCheck(tag) {
    const o = await oracle();
    const d = await ev("(() => { const H = window.HostomelUI; return { html: document.documentElement.outerHTML, text: document.body.innerText, drawn: (window.__drawnText || []).slice(-3000).join('|'), state: JSON.stringify(H.view(H.ui.viewSide), (k, v) => v instanceof Uint8Array ? undefined : v), ui: JSON.stringify({ viewSide: H.ui.viewSide, detTarget: H.ui.detTarget, log: H.ui.lastTurnLog, sel: H.ui.orders.selectedId }), log: document.getElementById('turnLog').innerText, logEvents: JSON.stringify(H.game().getEventLog()) }; })()");
    const page = d.html + "\n" + d.text + "\n" + d.drawn + "\n" + d.state + "\n" + d.ui + "\n" + d.log;
    const leakedIds = o.hidden.filter((h) => page.includes(h.id)).map((h) => h.id);
    const leakedPos = o.hidden.filter((h) => !o.knownNames.includes(h.name) && (d.text.includes(h.name) || d.drawn.includes(h.name))).map((h) => h.id);
    // журнал движка: шаги скрытых отрядов, помеченные видимыми для этой стороны
    const log = JSON.parse(d.logEvents);
    const hiddenIds = new Set(o.hidden.map((h) => h.id));
    const logHidden = log.filter((e) => hiddenIds.has(e.unitId) && (!e.visibleTo || e.visibleTo.includes(o.side)));
    const res = { tag, side: o.side, turn: o.turn, phase: o.phase, hidden: o.hidden.map((h) => h.id), detected: o.detected, contacts: o.contacts, leakedIds, leakedNames: leakedPos, logPanel: d.log, engineLogHiddenEnemyEventsVisibleToSide: logHidden.length, engineLogSample: logHidden.slice(0, 2) };
    R.leaks.push(res);
    check("нет утечки: " + tag, leakedIds.length === 0 && leakedPos.length === 0, res);
    return { o, d, res };
  }
  const start = async (mode) => { await ev("window.HostomelUI.start('" + mode + "')"); await api.sleep(500); };

  await api.goto(BASE + "index.html?v=" + Date.now());
  await api.sleep(3500);
  await ev("(() => { window.__drawnText = []; for (const m of ['fillText', 'strokeText']) { const orig = CanvasRenderingContext2D.prototype[m]; CanvasRenderingContext2D.prototype[m] = function (t, ...a) { window.__drawnText.push(String(t)); if (window.__drawnText.length > 6000) window.__drawnText.splice(0, 3000); return orig.call(this, t, ...a); }; } })()");
  await start("hotseat");
  await shot("s2_01_rf_start.png");
  await leakCheck("начало, планирование РФ");

  // ---------- регрессия S2.0 ----------
  let u = await ui();
  check("шапка: Ход 1 / 33 · 11:00", /Ход 1 \/ 33 · 11:00/.test(u.label), u.label);
  await clickCell(68, 33);
  u = await ui();
  check("выбор rf_bmd щелчком по карте", u.sel === "rf_bmd", u.sel);
  await closeFolds();
  let l = await layout();
  check("1280×800: левая панель без прокрутки, отряд выбран (S2.0-4)", layoutOk(l), l);
  await shot("s2_02_layout_1280.png");
  const exRect = await ev("(() => { const el = document.getElementById('explain'); const r = el.getBoundingClientRect(); return { inTools: document.getElementById('tools').contains(el), right: r.right }; })()");
  const hp = await ev("window.HostomelUI.screenOf(68, 31)");
  await api.move(Math.round(hp[0]), Math.round(hp[1]));
  await api.sleep(200);
  const exText = await ev("document.getElementById('explain').innerText");
  check("S2.0-3: разбор движения в левой панели, не закрывает карту", exRect.inTools && exRect.right <= 330, { exRect, exText: exText.slice(0, 120) });

  await clickCell(68, 30);
  u = await ui();
  check("S2.0-5: один щелчок отдаёт приказ движения", u.orders.rf_bmd && u.orders.rf_bmd.type === "move" && u.orders.rf_bmd.path.length === 3, u.orders);
  check("S2.0-5: кнопки подтверждения нет", await ev("!document.getElementById('pendingBox') && !document.getElementById('btnConfirm')"));
  await shot("s2_03_order_one_click.png");

  await clickSel("#btnCovert");
  u = await ui();
  const covertOn = u.type === "covertMove";
  await ev("window.HostomelUI.centerOn(72, 37, 15)"); await api.sleep(800);
  const onScreen = await ev("(() => { const p = window.HostomelUI.screenOf(72, 37); const e = document.elementFromPoint(p[0], p[1]); return { p, hit: e ? e.id : null }; })()");
  info("dsh2 screen", onScreen);
  await clickCell(72, 37);
  u = await ui();
  await shot("s2_04_carryover.png");
  check("S2.0-1: тип приказа не переносится на следующий отряд (щелчок по карте)", covertOn && u.sel === "rf_dsh2" && u.type === "move" && !u.btnCovert, { covertOn, sel: u.sel, type: u.type, btnCovert: u.btnCovert });
  await shot("s2_04_carryover.png");
  await clickSel("#btnCovert");
  await clickSel(".uRow[data-id=rf_hq]");
  u = await ui();
  check("S2.0-1: тип приказа не переносится на следующий отряд (список)", u.sel === "rf_hq" && u.type === "move" && !u.btnCovert, { sel: u.sel, type: u.type });

  await clickSel("#btnHold");
  u = await ui();
  check("S2.0-2: удерживать показано как «Приказ: удерживать»", u.sel === "rf_hq" && /Приказ: удерживать/.test(u.card) && u.orders.rf_hq && u.orders.rf_hq.type === "hold", { sel: u.sel, card: u.card, order: u.orders.rf_hq });
  await shot("s2_05_hold.png");
  await clickSel(".uRow[data-id=rf_bmd]");
  await clickSel(".uRow[data-id=rf_hq]");
  u = await ui();
  check("S2.0-2: удерживать помнится после повторного выбора", /Приказ: удерживать/.test(u.card), u.card);

  // hold через сохранение в интерфейсе
  const saveBtn = await rectOf("#saveLocal");
  info("save button", saveBtn);
  const saved = await ev("JSON.stringify(window.HostomelUI.save())");
  await start("hotseat");
  await ev("window.HostomelUI.load(" + saved + ")");
  await api.sleep(400);
  u = await ui();
  await clickSel(".uRow[data-id=rf_hq]");
  const u2 = await ui();
  check("hold сохраняется через сохранение и загрузку (интерфейс)", u.orders.rf_hq && u.orders.rf_hq.type === "hold" && /Приказ: удерживать/.test(u2.card), { order: u.orders.rf_hq, card: u2.card, viewSide: u.viewSide });
  await shot("s2_06_hold_loaded.png");
  // сохранение в браузере
  await ev("localStorage.removeItem('hostomel-save-v1')");
  const sv = await rectOf("#saveDetails");
  if (sv && sv.open === false) await clickSel("#saveDetails summary");
  await clickSel("#saveLocal");
  const ls = await ev("localStorage.getItem('hostomel-save-v1')");
  info("localStorage save", { hadDetailsClosed: sv && sv.open, saved: !!ls, hold: ls ? JSON.parse(ls).pendingOrders : null });

  // ---------- наблюдение ----------
  await clickSel(".uRow[data-id=rf_bmd]");
  await clickSel("#btnObserve");
  const obsActive = await ev("document.getElementById('btnObserve').classList.contains('active')");
  await clickCell(76, 30);
  u = await ui();
  check("приказ observe отдаётся щелчком по карте", obsActive && u.orders.rf_bmd && u.orders.rf_bmd.type === "observe", u.orders.rf_bmd);
  await shot("s2_07_observe.png");
  await closeFolds();
  l = await layout();
  check("1280×800: без прокрутки при observe", layoutOk(l), l);

  // ---------- hotseat: передача и выполнение ----------
  await clickSel("#endTurn");
  await api.sleep(400);
  check("экран передачи после планирования РФ", await handoverShown());
  const ho = await ev("(() => ({ text: document.getElementById('handover').innerText, center: (document.elementFromPoint(760, 420) || {}).id, bg: getComputedStyle(document.getElementById('handover')).backgroundColor, panels: document.getElementById('unitList').innerText + document.getElementById('unitCard').innerText + document.getElementById('turnLog').innerText }))()");
  check("экран передачи закрывает карту и панели", ho.center === "handover" || ho.center === "handoverText" || /handover/.test(ho.center || ""), ho);
  await shot("s2_08_handover.png");
  await leakCheck("экран передачи РФ → ЗСУ");
  await clickSel("#handoverNext");
  await api.sleep(400);
  u = await ui();
  check("после передачи вид ЗСУ", u.viewSide === "zsu", u.viewSide);
  await leakCheck("планирование ЗСУ, ход 1");
  await shot("s2_09_zsu_view.png");

  // запись кадров анимации на каждом кадре отрисовки
  await ev("(() => { window.__animRec = []; const tick = () => { const H = window.HostomelUI; if (H.ui.animating) window.__animRec.push({ anim: true, label: document.getElementById('turnLabel').textContent, phase: document.getElementById('phaseLabel').textContent, handover: getComputedStyle(document.getElementById('handover')).display }); requestAnimationFrame(tick); }; requestAnimationFrame(tick); })()");
  // ЗСУ: разведка идёт к полосе
  const rowInfo = await rectOf(".uRow[data-id=zsu_recon]");
  await ev("window.HostomelUI.select('zsu_recon')");
  const rt = await ev("(() => { const g = window.HostomelUI.game(); const r = g.reachable('zsu_recon', 'move'); let best = null; for (const c of r.cells) { const d = Math.hypot(c.x-77, c.y-36); if (!best || d < best.d) best = {c, d}; } return [best.c.x, best.c.y]; })()");
  await ev("window.HostomelUI.centerOn(" + rt[0] + "," + rt[1] + ", 15)"); await api.sleep(600);
  await clickCell(rt[0], rt[1]);
  await clickSel("#endTurn");
  // анимация выполнения: опрашиваем сразу после щелчка
  let animLabels = [];
  for (let i = 0; i < 80; i++) { const a = await ev("(() => ({ anim: !!window.HostomelUI.ui.animating, label: document.getElementById('turnLabel').textContent, phase: document.getElementById('phaseLabel').textContent, rec: window.__animRec || null }))()"); if (a.anim) animLabels.push(a); if (a.rec && a.rec.length) { animLabels.push(...a.rec); break; } if (!a.anim && i > 2) break; await api.sleep(30); }
  if (animLabels.length) await shot("s2_10_execution.png");
  check("S2.0-6: во время анимации шапка показывает исполняемый ход 1", animLabels.length > 0 && animLabels.every((a) => /Ход 1 \/ 33/.test(a.label)), animLabels.slice(0, 3));
  await waitAnim();
  await api.sleep(300);
  await leakCheck("после хода 1, экран передачи");
  if (await handoverShown()) { await clickSel("#handoverNext"); await api.sleep(400); }
  u = await ui();
  info("after turn 1", { turn: u.turn, phase: u.phase, viewSide: u.viewSide, label: u.label });
  await leakCheck("ход 2, планирование " + u.viewSide);

  // журнал хода: есть ли там скрытые перемещения
  const logPanel = await ev("document.getElementById('turnLog').innerText");
  info("log panel after turn 1", logPanel);

  // ---------- сближение: обнаружения и маркеры ----------
  for (let t = 2; t <= 6; t++) {
    // текущая сторона двигает разведку/отряды к противнику, если возможно
    const side = (await ui()).viewSide;
    const ids = await ev("JSON.stringify(window.HostomelUI.view('" + side + "').units.filter(u => u.side === '" + side + "').map(u => u.id))");
    for (const id of JSON.parse(ids)) {
      const tgt = await ev("(() => { const g = window.HostomelUI.game(); const full = g.getState(); const me = full.units.find(u => u.id === '" + id + "'); const en = full.units.filter(u => u.side !== me.side); const r = g.reachable('" + id + "', 'move'); let best = null; const dmin = (x, y) => Math.min(...en.map(e => Math.hypot(e.x - x, e.y - y))); const cur = dmin(me.x, me.y); for (const c of r.cells) { const d = dmin(c.x, c.y); if (!best || d < best.d) best = { x: c.x, y: c.y, d }; } return best && best.d < cur ? [best.x, best.y] : null; })()");
      if (tgt) { await ev("window.HostomelUI.select('" + id + "')"); await ev("window.HostomelUI.setOrderType('move')"); await clickCell(tgt[0], tgt[1]); }
    }
    await clickSel("#endTurn"); await api.sleep(300);
    if (await handoverShown()) { await leakCheck("передача, ход " + t); await clickSel("#handoverNext"); await api.sleep(300); }
    await waitAnim(); await api.sleep(300);
    if (await handoverShown()) { await leakCheck("передача после хода " + t); await clickSel("#handoverNext"); await api.sleep(300); }
    const o = await leakCheck("планирование после хода " + t);
    const v = await ev("JSON.stringify({ contacts: window.HostomelUI.view(window.HostomelUI.ui.viewSide).contacts, det: window.HostomelUI.view(window.HostomelUI.ui.viewSide).units.filter(u => u.contact === 'detected').map(u => u.id) })");
    info("turn " + (t + 1) + " contacts", v);
  }
  const focus = JSON.parse(await ev("JSON.stringify((() => { const v = window.HostomelUI.view(window.HostomelUI.ui.viewSide); const c = (v.contacts || [])[0] || v.units.find(u => u.contact === 'detected'); return c ? [c.x, c.y] : [80, 32]; })())"));
  await ev("window.HostomelUI.centerOn(" + focus[0] + ", " + focus[1] + ", 15)");
  await api.sleep(1200);
  await shot("s2_11_contacts.png");
  info("log panel later", await ev("document.getElementById('turnLog').innerText"));

  // маркер: возраст показан?
  const markerInfo = await ev("(() => { const v = window.HostomelUI.view(window.HostomelUI.ui.viewSide); return { contacts: v.contacts, drawn: (window.__drawnText || []).slice(-400) }; })()");
  info("markers and drawn text", markerInfo);

  // ---------- разбор обнаружения ----------
  const side = (await ui()).viewSide;
  const det = JSON.parse(await ev("JSON.stringify(window.HostomelUI.view('" + side + "').units.filter(u => u.contact === 'detected').map(u => [u.id, u.x, u.y, u.detectedBy]))"));
  const comparisons = [];
  for (const [tid, tx, ty, by] of det) {
    for (const obsId of (by && by.length ? by : [])) {
      await ev("window.HostomelUI.select('" + obsId + "')");
      await ev("window.HostomelUI.centerOn(" + tx + ", " + ty + ", 15)");
      await api.sleep(300);
      await clickCell(tx, ty);
      const body = await ev("document.getElementById('detectBody').innerText");
      const eng = JSON.parse(await ev("JSON.stringify(window.HostomelUI.game().explainDetection('" + obsId + "', '" + tid + "'))"));
      const stillSel = await ev("window.HostomelUI.ui.orders.selectedId");
      comparisons.push({ obsId, tid, stillSel, body, eng });
    }
  }
  const fmt = (v, d = 1) => (Math.round(v * Math.pow(10, d)) / Math.pow(10, d)).toString().replace(".", ",");
  const cmpRes = comparisons.map((c) => {
    const e = c.eng; if (!e) return { obsId: c.obsId, tid: c.tid, ok: false, why: "explainDetection null" };
    const b = c.body;
    const checks = {
      distance: b.includes("Расстояние " + fmt(e.distance) + " кл."),
      sight: b.includes("Обзор " + fmt(e.sight) + " кл."),
      weather: b.includes("Предел погоды " + fmt(e.weatherLimit) + " кл."),
      Reff: b.includes("Дальность с сектором " + fmt(e.effectiveRange) + " кл."),
      sector: b.includes("×" + fmt(e.sectorFactor, 2)) && b.includes(e.sector.inside ? "в секторе да" : "в секторе нет"),
      obstacles: e.obstacles.blocked ? b.includes("линия перекрыта") : b.includes("перекрытие " + fmt(e.obstacles.opacity, 2) + " из " + fmt(e.obstacles.threshold, 1)),
      S: b.includes("Заметность S " + fmt(e.conspicuity.S, 2)),
      P: b.includes("Итог P " + fmt(e.P, 2)),
      threshold: b.includes("Порог " + fmt(e.threshold, 2)),
      selected: c.stillSel === c.obsId,
    };
    return { obsId: c.obsId, tid: c.tid, ok: Object.values(checks).every(Boolean), checks, body: b };
  });
  info("breakdown comparisons", cmpRes);
  check("разбор обнаружения совпадает с explainDetection (все поля)", cmpRes.length > 0 && cmpRes.every((c) => c.ok), cmpRes.map((c) => ({ obsId: c.obsId, tid: c.tid, ok: c.ok, checks: c.checks })));
  await closeFolds();
  l = await layout();
  check("1280×800: без прокрутки при открытом разборе обнаружения", layoutOk(l), l);
  await shot("s2_12_detection.png");

  // необнаруженный противник
  const o = await oracle();
  if (o.hidden.length) {
    const h = o.hidden[0];
    await ev("window.HostomelUI.centerOn(" + h.x + ", " + h.y + ", 15)");
    await api.sleep(300);
    const before = await ev("document.getElementById('detectBody').innerText");
    await clickCell(h.x, h.y);
    const after = await ev("(() => ({ sel: window.HostomelUI.ui.orders.selectedId, det: window.HostomelUI.ui.detTarget, body: document.getElementById('detectBody').innerText }))()");
    check("щелчок по клетке необнаруженного противника не показывает разбор этого противника", after.det !== h.id && !after.body.includes(h.name), { hidden: h.id, before: before.slice(0, 80), after });
  } else info("no hidden enemy at end of approach", o);
  await leakCheck("конец сближения");

  // ---------- полная партия 33 хода в hotseat ----------
  await start("hotseat");
  const trace = [];
  for (let i = 0; i < 300; i++) {
    const s = await ui();
    if (s.phase === "end") break;
    if (await handoverShown()) { await clickSel("#handoverNext"); await api.sleep(150); continue; }
    if (s.phase === "plan") { trace.push([s.turn, s.viewSide, s.label]); await clickSel("#endTurn"); await api.sleep(300); await waitAnim(); continue; }
    await api.sleep(300);
  }
  const end = await ui();
  const result = await ev("(() => ({ display: getComputedStyle(document.getElementById('result')).display, text: document.getElementById('resultText').innerText }))()");
  const lastTurns = [...new Set(trace.map((t) => t[0]))];
  check("hotseat: партия без приказов доходит до конца 33-го хода, победа на экране", end.phase === "end" && Math.max(...lastTurns) === 33 && result.display !== "none" && /Победа/.test(result.text), { phase: end.phase, maxTurn: Math.max(...lastTurns), turnsPlanned: lastTurns.length, result, label: end.label, turnState: end.turn });
  await shot("s2_13_result_turn33.png");
  info("weather at end", await ev("document.getElementById('condLabel').textContent"));

  R.console = api.logs;
  (await import("node:fs")).writeFileSync("/workspace/hostomel-game/tests/reports/stage2_ui.json", JSON.stringify(R, null, 1));
  const f = R.checks.filter((c) => !c.ok).length;
  console.log("RESULT " + (R.checks.length - f) + "/" + R.checks.length + " passed");
  console.log("CONSOLE", JSON.stringify(api.logs));
};
