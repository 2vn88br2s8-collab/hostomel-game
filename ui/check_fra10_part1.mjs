const OUT = "/workspace/hostomel-game/preview/";
const ev = (e) => api.eval(e);
const res = [];
const check = (name, ok, info) => { res.push({ name, ok: !!ok }); console.log((ok ? "OK   " : "FAIL ") + name + (info !== undefined ? " — " + JSON.stringify(info) : "")); };
async function clickCell(x, y, shift = false) {
  const p = await ev("window.HostomelUI.screenOf(" + x + "," + y + ")");
  await api.click(Math.round(p[0]), Math.round(p[1]), "left", shift ? 8 : 0);
  await api.sleep(120);
}
async function hoverCell(x, y) {
  const p = await ev("window.HostomelUI.screenOf(" + x + "," + y + ")");
  await api.move(Math.round(p[0]) + 2, Math.round(p[1]) + 2);
  await api.sleep(200);
}
async function clickId(id) {
  await ev("document.getElementById('" + id + "').scrollIntoView({block:'nearest'})");
  const p = await ev("(() => { const r = document.getElementById('" + id + "').getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; })()");
  await api.click(Math.round(p[0]), Math.round(p[1]));
  await api.sleep(150);
}
const uiState = () => ev("(() => { const o = window.HostomelUI.ui.orders; const s = window.HostomelUI.state(); return { sel: o.selectedId, type: o.orderType, card: document.getElementById('unitCard').innerText.split('\\n').filter(l => l.startsWith('Приказ')).join(''), btnCovert: document.getElementById('btnCovert').classList.contains('active'), btnMove: document.getElementById('btnMove').classList.contains('active'), btnHold: document.getElementById('btnHold').classList.contains('active'), orders: (s.orders && (s.orders.rf || s.orders.zsu)) ? s.orders : { [s.side]: s.orders || {} }, turn: s.turn, phase: s.phase, label: document.getElementById('turnLabel').textContent, phaseLabel: document.getElementById('phaseLabel').textContent }; })()");

export default async function (api_) { globalThis.api = api_;
  await api.goto("http://127.0.0.1:8765/index.html?v=" + Date.now());
  await api.sleep(3000);
  await ev("window.HostomelUI.start('hotseat')");
  await api.sleep(500);
  let u = await uiState();
  check("header turn 1 / 33", /Ход 1 \/ 33/.test(u.label), u.label);

  // layout S2.0-4
  await clickCell(68, 33);
  const lay = await ev("(() => { const t = document.getElementById('tools'); const ids = ['endTurn','btnMove','btnCovert','btnHold','btnCancel','saveLocal','loadLocal','saveExport','loadImport','turnLog','explain']; const out = {}; for (const id of ids) { const r = document.getElementById(id).getBoundingClientRect(); out[id] = r.bottom <= innerHeight && r.top >= 0 && r.height > 0; } return { scrollHeight: t.scrollHeight, clientHeight: t.clientHeight, scrollTop: t.scrollTop, visible: out, size: [innerWidth, innerHeight] }; })()");
  check("S2.0-4 left panel no scroll at 1280x800", lay.scrollHeight <= lay.clientHeight + 1 && Object.values(lay.visible).every(Boolean), lay);
  await api.shot(OUT + "fra10_layout_1280.png");

  // S2.0-3 explain docked
  await hoverCell(68, 30);
  const ex = await ev("(() => { const e = document.getElementById('explain'); const r = e.getBoundingClientRect(); return { inTools: document.getElementById('tools').contains(e), rect: [r.left, r.top, r.right, r.bottom].map(Math.round), text: document.getElementById('explainBody').innerText }; })()");
  check("S2.0-3 explanation docked in left panel", ex.inTools && ex.rect[2] <= 330, ex);
  await api.shot(OUT + "fra10_explain_docked.png");
  await clickId("explainToggle");
  check("S2.0-3 collapsible", await ev("document.getElementById('explain').classList.contains('collapsed') && document.getElementById('explainBody').getBoundingClientRect().height === 0"));
  await clickId("explainToggle");

  // S2.0-5 one action
  await clickCell(68, 30);
  u = await uiState();
  check("S2.0-5 click issues move order immediately", u.orders.rf.rf_bmd && u.orders.rf.rf_bmd.path.length === 3, u.orders.rf);
  check("S2.0-5 no confirm box", await ev("!document.getElementById('pendingBox') && !document.getElementById('btnConfirm')"));
  await api.shot(OUT + "fra10_order_one_click.png");
  // shift waypoint
  await clickCell(68, 28, true);
  u = await uiState();
  check("Shift waypoint appends and issues", u.orders.rf.rf_bmd.path.length === 5, u.orders.rf.rf_bmd.path);

  // S2.0-1 carryover
  await clickId("btnCovert");
  await ev("[...document.querySelectorAll('.uRow')].find(r => r.dataset.id === 'rf_dsh2').click()");
  u = await uiState();
  check("S2.0-1 order type resets for next unit (list)", u.sel === "rf_dsh2" && u.type === "move" && u.btnMove && !u.btnCovert, u);
  await api.shot(OUT + "fra10_carryover.png");
  await clickId("btnCovert");
  await clickCell(68, 33); // bmd стоит в 68:33; клетка 68:28 — конец его маршрута, а не знак bmd order is move -> selects move
  u = await uiState();
  check("selecting unit with move order shows move", u.sel === "rf_bmd" && u.type === "move", u);
  await clickId("btnCovert");
  await clickCell(72, 37);
  u = await uiState();
  check("S2.0-1 order type resets for next unit (map click)", u.sel === "rf_dsh2" && u.type === "move" && !u.btnCovert, u);

  // S2.0-2 hold
  await clickCell(64, 22);
  await clickId("btnCovert");
  await clickId("btnHold");
  u = await uiState();
  check("S2.0-2 hold shows 'Приказ: удерживать'", /Приказ: удерживать/.test(u.card) && u.btnHold && !u.btnCovert, u);
  await api.shot(OUT + "fra10_hold.png");
  await clickCell(72, 37);
  await clickCell(64, 22);
  u = await uiState();
  check("S2.0-2 hold remembered after reselect", /Приказ: удерживать/.test(u.card) && u.type === "hold", u);
  await clickId("btnCancel");
  u = await uiState();
  check("cancel clears hold", /Приказ: нет/.test(u.card), u);

  // end planning -> handover, second side, execute; S2.0-6
  await clickId("btnHold");
  await clickId("endTurn");
  await api.sleep(300);
  u = await uiState();
  check("handover after RF planning", u.phase === "handover", u.phase);
  await api.shot(OUT + "fra10_handover.png");
  await clickId("handoverNext");
  await ev("window.HostomelUI.centerOn(90, 37, 15)");
  await clickCell(84, 30);
  await clickId("btnMove");
  await clickCell(81, 30);
  u = await uiState();
  check("ZSU order by one click", !!u.orders.zsu.zsu_recon, u.orders.zsu);
  await clickId("endTurn");
  await api.sleep(400);
  u = await uiState();
  check("S2.0-6 header shows executed turn during animation", /Ход 1 \/ 33 · 11:00/.test(u.label) && /Выполнение/.test(u.phaseLabel), u);
  await api.shot(OUT + "fra10_execution.png");
  await api.sleep(5000);
  u = await uiState();
  check("after turn 1: turn 2, handover", u.turn === 2 && u.phase === "handover" && /Ход 2 \/ 33 · 11:12/.test(u.label), u);
  const pos = await ev("[...window.HostomelUI.view('rf').units, ...window.HostomelUI.view('zsu').units].filter(u => ['rf_bmd','zsu_recon'].includes(u.id)).map(u => u.id + ':' + u.x + ',' + u.y).join(' ')");
  check("units moved", pos.includes("rf_bmd:68,28") && pos.includes("zsu_recon:81,30"), pos);
  await clickId("handoverNext");

  // turn 2
  await ev("window.HostomelUI.centerOn(66, 26, 15)");
  await api.sleep(200);
  await clickCell(68, 28);
  await clickCell(68, 26);
  console.log("t2 rf", JSON.stringify((await uiState()).orders));
  await clickId("endTurn");
  await clickId("handoverNext");
  await ev("window.HostomelUI.endPlanning()");
  await api.sleep(150);
  u = await uiState();
  check("S2.0-6 header during turn 2 animation", /Ход 2 \/ 33 · 11:12/.test(u.label), u);
  await api.sleep(5000);
  u = await uiState();
  check("after turn 2: turn 3", u.turn === 3 && /Ход 3 \/ 33 · 11:24/.test(u.label), u);

  // save/load
  await clickId("handoverNext");
  await ev("window.HostomelUI.saveLocal()");
  await ev("window.HostomelUI.start('rf')");
  await ev("window.HostomelUI.loadLocal()");
  u = await uiState();
  check("localStorage load restores turn 3", u.turn === 3 && u.phase === "plan", u);
  console.log("SUMMARY", res.filter(r => r.ok).length + "/" + res.length);
}
