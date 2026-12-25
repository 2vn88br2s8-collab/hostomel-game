// Этап 2: приказы отдаются одним щелчком, кнопки «Подтвердить приказ» больше нет — её нажатия убраны.
// Этап 2: приказы отдаются одним щелчком, кнопки «Подтвердить приказ» больше нет — её нажатия убраны.
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const IMG = "/workspace/hostomel-game/tests/reports/img/stage2_regression/";
const log = (k, v) => console.log(k, JSON.stringify(v));
export default async function (api) {
  const ev = (e) => api.eval(e);
  const shot = (n) => api.shot(IMG + n);
  const rect = (sel) => ev("(() => { const el = document.querySelector('" + sel + "'); el.scrollIntoView({block:'center'}); const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2); return [r.left + r.width/2, r.top + r.height/2, top === el || el.contains(top), document.getElementById('tools').scrollTop]; })()");
  const clickSel = async (sel) => { const p = await rect(sel); log("click " + sel, p); await api.click(Math.round(p[0]), Math.round(p[1])); await api.sleep(200); return p; };
  const clickCell = async (x, y, shift = false) => { const p = await ev("window.HostomelUI.screenOf(" + x + "," + y + ")"); const hit = await ev("(() => { const e = document.elementFromPoint(" + Math.round(p[0]) + "," + Math.round(p[1]) + "); return e ? e.id || e.tagName : null; })()"); log("cell " + x + "," + y, { p, hit }); await api.click(Math.round(p[0]), Math.round(p[1]), "left", shift ? 8 : 0); await api.sleep(150); };
  const uiState = () => ev("(() => { const o = window.HostomelUI.ui.orders; const s = window.HostomelUI.state(); return { sel: o.selectedId, type: o.orderType, pending: o.pending ? o.pending.type : null, card: document.getElementById('unitCard').innerText.split('\\n').filter(l => l.startsWith('Приказ')).join(''), orders: s.orders, turn: s.turn, phase: s.phase, side: s.planningSide, flash: document.getElementById('flash').innerText }; })()");
  const st = () => ev("(() => { const s = window.HostomelUI.state(); return { turn: s.turn, phase: s.phase, side: s.planningSide, units: s.units.map(u => u.id + ':' + u.x + ',' + u.y).join(' '), orders: s.orders }; })()");

  await api.goto(BASE + "index.html");
  await api.sleep(3500);
  await clickSel("[data-mode=hotseat]");
  await api.sleep(500);
  // выбор через список
  await clickSel(".uRow[data-id=rf_bmd]");
  await clickSel("#btnCovert");
  log("bmd covert", await uiState());
  await clickSel(".uRow[data-id=rf_dsh2]");
  log("dsh2 via list after covert", await uiState());
  await shot("16_carryover_list.png");
  // клик по знаку dsh2
  await clickCell(72, 37);
  log("dsh2 via map click", await uiState());

  // hold, затем клик по клетке
  await clickSel(".uRow[data-id=rf_hq]");
  await clickSel("#btnHold");
  log("hold", await uiState());
  await shot("17_hold.png");

  // сохранение: отдать приказ, сохранить, изменить, загрузить
  await clickSel(".uRow[data-id=rf_bmd]");
  await clickSel("#btnMove");
  await clickCell(68, 30);
  
  log("ordered bmd", await uiState());
  await clickSel("#saveLocal");
  const saved = await ev("localStorage.getItem('hostomel-save-v1')");
  log("saved", saved ? { schema: JSON.parse(saved).schema, pending: JSON.parse(saved).pendingOrders } : null);
  await shot("18_saved.png");
  // отменить приказ и загрузить
  await clickSel(".uRow[data-id=rf_bmd]");
  await clickSel("#btnCancel");
  log("cancelled", await uiState());
  await clickSel("#loadLocal");
  await api.sleep(300);
  log("loaded", await st());
  await shot("19_loaded.png");

  // экспорт
  await ev("(() => { window.__dl = null; const orig = URL.createObjectURL; URL.createObjectURL = (b) => { b.text().then(t => window.__dl = t); return orig(b); }; })()");
  await clickSel("#saveExport");
  await api.sleep(500);
  const dl = await ev("window.__dl");
  log("export", dl ? { schema: JSON.parse(dl).schema, len: dl.length } : null);
  if (dl) {
    // изменить состояние: отменить приказ, затем импорт
    await clickSel(".uRow[data-id=rf_bmd]");
    await clickSel("#btnCancel");
    await ev("(() => { const dt = new DataTransfer(); dt.items.add(new File([" + JSON.stringify(dl) + "], 'save.json', { type: 'application/json' })); const inp = document.getElementById('importFile'); inp.files = dt.files; inp.dispatchEvent(new Event('change')); })()");
    await api.sleep(400);
    log("after import", await st());
    await shot("20_imported.png");
  }

  // разбор при скрытном движении
  await clickSel(".uRow[data-id=rf_bmd]");
  await clickSel("#btnCovert");
  const hp = await ev("window.HostomelUI.screenOf(68, 31)");
  await api.move(Math.round(hp[0]), Math.round(hp[1]));
  await api.sleep(200);
  log("explain covert", await ev("(() => ({ text: document.getElementById('explain').innerText, engine: window.HostomelUI.game().explainMove('rf_bmd', 68, 31, 'covertMove') }))()"));
  await shot("21_explain_covert.png");

  // боевой режим на дороге
  await clickSel("#btnMove");
  await ev("(() => { const c = document.getElementById('combatRoad'); c.scrollIntoView({block:'center'}); })()");
  await clickSel("#combatRoad");
  await api.move(Math.round(hp[0]), Math.round(hp[1]));
  await api.sleep(200);
  log("explain combat road", await ev("(() => ({ text: document.getElementById('explain').innerText, engine: window.HostomelUI.game().explainMove('rf_bmd', 68, 31, 'combat'), checked: document.getElementById('combatRoad').checked }))()"));
  await clickCell(68, 30);
  log("combat preview", await uiState());
  
  log("combat confirmed", await uiState());
  await shot("22_combat_road.png");

  // подсветка достижимости: сравнить число закрашенных клеток? снимем пиксели
  await clickSel("#btnMove");
  const shade = await ev("(() => { const c = document.getElementById('map'); return { w: c.width, h: c.height }; })()");
  log("canvas", shade);
  await shot("23_reach_move.png");

  // режим ЗСУ: тайлы
  await clickSel("#toMenu");
  await api.sleep(300);
  await clickSel("[data-mode=zsu]");
  await api.sleep(3000);
  log("zsu tiles", await ev("window.HostomelUI.mapState()"));
  await shot("24_mode_zsu.png");
  // конец планирования в режиме одной стороны сразу выполняет ход
  await clickSel("#endTurn");
  await api.sleep(5000);
  log("zsu after end", await st());
  console.log("CONSOLE", JSON.stringify(api.logs));
}
