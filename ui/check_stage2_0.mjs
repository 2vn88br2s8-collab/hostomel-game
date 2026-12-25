const shot = (n) => api.shot("/workspace/hostomel-game/preview/" + n);
const ev = (e) => api.eval(e);
async function clickCell(x, y, shift = false) {
  const p = await ev("window.HostomelUI.screenOf(" + x + "," + y + ")");
  await api.click(Math.round(p[0]), Math.round(p[1]), "left", shift ? 8 : 0);
  await api.sleep(100);
}
async function hoverCell(x, y) {
  const p = await ev("window.HostomelUI.screenOf(" + x + "," + y + ")");
  await api.move(Math.round(p[0]), Math.round(p[1]));
  await api.sleep(150);
}
async function clickId(id) {
  const p = await ev("(() => { const r = document.getElementById('" + id + "').getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; })()");
  await api.click(Math.round(p[0]), Math.round(p[1]));
  await api.sleep(150);
}
const st = () => ev("(() => { const s = window.HostomelUI.state(); return { turn: s.turn, phase: s.phase, side: s.planningSide, next: s.handoverNext, orders: s.orders, units: s.units.map(u => u.id + ':' + u.x + ',' + u.y).join(' ') , label: document.getElementById('turnLabel').textContent, phaseLabel: document.getElementById('phaseLabel').textContent }; })()");
const log = (k, v) => console.log(k, JSON.stringify(v));

export default async function (api_) { globalThis.api = api_;
  await api.goto("http://127.0.0.1:8765/index.html");
  await api.sleep(3000);
  await shot("stage2_0_menu.png");
  await clickId("menu"); // noop
  // hotseat button
  const hb = await ev("(() => { const r = document.querySelector('[data-mode=hotseat]').getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; })()");
  await api.click(Math.round(hb[0]), Math.round(hb[1]));
  await api.sleep(500);
  log("start", await st());

  // select BMD by click
  await clickCell(68, 33);
  log("selected", await ev("window.HostomelUI.ui.orders.selectedId"));
  await hoverCell(68, 30);
  log("explain", await ev("document.getElementById('explain').innerText"));
  await shot("stage2_0_reach_bmd.png");
  await shot("stage2_0_explain.png");

  // propose move and confirm
  await clickCell(68, 30);
  log("pending", await ev("JSON.stringify(window.HostomelUI.ui.orders.pending)"));
  await clickId("btnConfirm");
  log("after confirm", (await st()).orders);
  // shift waypoint for dsh1
  await clickCell(57, 14);
  await clickCell(57, 17);
  await clickId("btnConfirm");
  await ev("window.HostomelUI.select('rf_bmd')");
  await clickCell(68, 28, true);
  log("shift pending", await ev("JSON.stringify(window.HostomelUI.ui.orders.pending)"));
  await clickId("btnConfirm");
  // covert
  await ev("window.HostomelUI.confirm()");
  await clickCell(60, 19);
  await clickId("btnCovert");
  await clickCell(61, 19);
  await clickId("btnConfirm");
  // hold
  await clickCell(64, 22);
  await clickId("btnHold");
  log("rf orders", (await st()).orders);
  await shot("stage2_0_rf_plan.png");

  // save to localStorage
  await ev("window.HostomelUI.saveLocal()");
  log("ls", await ev("(localStorage.getItem('hostomel-save-v1')||'').length"));

  await clickId("endTurn");
  await api.sleep(300);
  log("handover", await st());
  log("handover text", await ev("document.getElementById('handoverText').textContent"));
  await shot("stage2_0_handover.png");
  await clickId("handoverNext");
  log("zsu plan", await st());
  await ev("window.HostomelUI.centerOn(90, 37, 15)");
  await api.sleep(300);

  await clickCell(84, 30);
  await clickId("btnMove");
  await clickCell(81, 30);
  log("zsu pending", await ev("JSON.stringify(window.HostomelUI.ui.orders.pending) + ' flash=' + document.getElementById('flash').textContent + ' confirmDisabled=' + document.getElementById('btnConfirm').disabled + ' rect=' + JSON.stringify(document.getElementById('btnConfirm').getBoundingClientRect())"));
  await clickId("btnConfirm");
  log("zsu after confirm", await ev("JSON.stringify(window.HostomelUI.state().orders.zsu) + ' pending=' + JSON.stringify(window.HostomelUI.ui.orders.pending)"));
  await clickCell(96, 40);
  await clickId("btnMove");
  await clickCell(95, 39);
  await clickId("btnConfirm");
  log("zsu orders", (await st()).orders);
  await shot("stage2_0_zsu_plan.png");
  await clickId("endTurn");
  await api.sleep(700);
  await shot("stage2_0_execution.png");
  await api.sleep(5000);
  log("after turn 1", await st());
  log("turn log", await ev("document.getElementById('turnLog').innerText"));
  log("handover text", await ev("document.getElementById('handoverText').textContent + ' | ' + document.getElementById('handover').style.display"));
  await shot("stage2_0_handover_after_turn.png");

  // load local save (turn 1 rf planning) and check
  await ev("window.HostomelUI.loadLocal()");
  log("loaded", await st());

  // replay turn 1 quickly via hooks then turn 2
  await ev("window.HostomelUI.endPlanning()");
  await ev("window.HostomelUI.continueHandover()");
  await ev("window.HostomelUI.select('zsu_recon'); window.HostomelUI.propose(80,30); window.HostomelUI.confirm()");
  await ev("window.HostomelUI.endPlanning()");
  await api.sleep(5500);
  await ev("window.HostomelUI.continueHandover()");
  log("turn 2 rf", await st());
  await ev("window.HostomelUI.select('rf_bmd'); window.HostomelUI.setOrderType('covertMove'); window.HostomelUI.propose(68,29); window.HostomelUI.confirm()");
  await ev("window.HostomelUI.endPlanning()");
  await ev("window.HostomelUI.continueHandover()");
  await ev("window.HostomelUI.select('zsu_inf'); window.HostomelUI.propose(92,38); window.HostomelUI.confirm()");
  await ev("window.HostomelUI.endPlanning()");
  await api.sleep(5500);
  log("after turn 2", await st());
  log("turn log", await ev("document.getElementById('turnLog').innerText"));
  await shot("stage2_0_turn3.png");

  // export save object and reload it
  const sv = await ev("JSON.stringify(window.HostomelUI.save())");
  log("save schema", JSON.parse(sv).schema, JSON.parse(sv).turns.length);
  await ev("window.HostomelUI.start('rf')");
  log("load back", await ev("JSON.stringify(window.HostomelUI.load(" + sv + "))"));
  log("after load", await st());
}
