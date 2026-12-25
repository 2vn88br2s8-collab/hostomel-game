let lastClick = null;

const OUT = "/workspace/hostomel-game/preview/";
const res = [];
const check = (name, ok, info) => { res.push({ name, ok: !!ok }); console.log((ok ? "OK   " : "FAIL ") + name + (info !== undefined ? " — " + JSON.stringify(info) : "")); };
let ev;
async function clickCell(x, y, shift = false) {
  lastClick = x + ":" + y;
  const p = await ev("window.HostomelUI.screenOf(" + x + "," + y + ")");
  await api.click(Math.round(p[0]), Math.round(p[1]), "left", shift ? 8 : 0);
  await api.sleep(150);
}
async function clickId(id) {
  const p = await ev("(() => { const r = document.getElementById('" + id + "').getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; })()");
  await api.click(Math.round(p[0]), Math.round(p[1]));
  await api.sleep(150);
}
const layout = () => ev("(() => { const t = document.getElementById('tools'); const ids = ['endTurn','btnMove','btnCovert','btnHold','btnObserve','btnCancel','explain','detect','unitList','turnLog','saveLocal','mapDetails']; const out = {}; for (const id of ids) { const r = document.getElementById(id).getBoundingClientRect(); out[id] = r.bottom <= innerHeight && r.top >= 0; } return { scrollHeight: t.scrollHeight, clientHeight: t.clientHeight, visible: out, docScroll: document.documentElement.scrollHeight > innerHeight, size: [innerWidth, innerHeight] }; })()");
const layoutOk = (l) => l.scrollHeight <= l.clientHeight + 1 && !l.docScroll && Object.values(l.visible).every(Boolean);

// Оракул утечки: полное состояние берётся только в тесте, чтобы узнать, кто не обнаружен.
const oracle = () => ev("(() => { const H = window.HostomelUI; const g = H.game(); const full = g.getState(); const side = H.ui.viewSide; const v = g.viewFor(side); const known = new Set([...v.units, ...(v.contacts || [])].map(u => u.id)); const hidden = full.units.filter(u => u.side !== side && u.alive && !known.has(u.id)).map(u => ({ id: u.id, name: u.name, x: u.x, y: u.y })); return { side, phase: full.phase, hidden, detected: v.units.filter(u => u.side !== side).map(u => u.id), contacts: (v.contacts || []).map(c => [c.id, c.contactAge]) }; })()");
const pageData = () => ev("(() => { const H = window.HostomelUI; return { html: document.documentElement.outerHTML, text: document.body.innerText, drawn: (window.__drawnText || []).join('|'), state: JSON.stringify(H.state()), ui: JSON.stringify({ viewSide: H.ui.viewSide, detTarget: H.ui.detTarget, log: H.ui.lastTurnLog, sel: H.ui.orders.selectedId }) }; })()");
async function leakCheck(tag) {
  const o = await oracle();
  const d = await pageData();
  const blob = d.html + "\n" + d.text + "\n" + d.drawn + "\n" + d.state + "\n" + d.ui;
  // имена сторон могут совпадать («Отделение ПЗРК» есть у обеих сторон): имя считается утечкой,
  // только если его не носит ни один известный стороне отряд или маркер
  const knownNames = await ev("(() => { const v = window.HostomelUI.view(window.HostomelUI.ui.viewSide); return [...v.units, ...(v.contacts || [])].map(u => u.name); })()");
  const leakedIds = o.hidden.filter(h => blob.includes(h.id) || (h.name && !knownNames.includes(h.name) && (d.text.includes(h.name) || d.drawn.includes(h.name)))).map(h => h.id);
  // позиции: подписи вида «x:y» скрытых отрядов в тексте панелей и на холсте
  const hoverTarget = await ev("window.HostomelUI.ui.hover ? window.HostomelUI.ui.hover.join(':') : null");
  const shown = (d.text + "\n" + d.drawn).replace(/(?:→|в клетку) (\d+:\d+)/g, (m, p) => (p === hoverTarget || p === lastClick ? "→ курсор" : m));
  const leakedPos = o.hidden.filter(h => new RegExp("(^|[^0-9])" + h.x + ":" + h.y + "([^0-9]|$)").test(shown)).map(h => h.id + "@" + h.x + ":" + h.y);
  check("no leak " + tag + " (side " + o.side + ", hidden " + o.hidden.length + ", detected " + o.detected.length + ", lost " + o.contacts.length + ")", o.hidden.length > 0 && leakedIds.length === 0 && leakedPos.length === 0, { leakedIds, leakedPos, hidden: o.hidden.map(h => h.id), detected: o.detected, contacts: o.contacts });
  return o;
}
const advance = (side) => ev("(async () => { const H = window.HostomelUI; const g = H.game(); const v = g.viewFor('" + side + "'); for (const u of v.units.filter(u => u.side === '" + side + "')) { const tx = '" + side + "' === 'rf' ? Math.min(u.x + 6, 100) : Math.max(u.x - 5, 60); const pp = g.previewPath(u.id, tx, u.y, 'move'); if (pp && pp.path && pp.path.length) g.planOrder({ unitId: u.id, type: 'move', path: pp.path }); } H.endPlanning(); return true; })()");
async function waitHandover() {
  for (let i = 0; i < 40; i++) { if ((await ev("document.getElementById('handover').style.display")) === "flex") return true; await api.sleep(250); }
  return false;
}

export default async function (api_) {
  globalThis.api = api_; ev = api_.eval;
  await ev("1");
  await api.goto("http://127.0.0.1:8765/index.html?v=" + Date.now());
  await api.sleep(500);
  // запись текста, рисуемого на холсте
  await ev("(() => { window.__drawnText = []; for (const m of ['fillText', 'strokeText']) { const orig = CanvasRenderingContext2D.prototype[m]; CanvasRenderingContext2D.prototype[m] = function (t, ...a) { window.__drawnText.push(String(t)); if (window.__drawnText.length > 5000) window.__drawnText.splice(0, 2500); return orig.call(this, t, ...a); }; } })()");
  await api.sleep(3000);
  await ev("window.HostomelUI.start('hotseat')");
  await api.sleep(500);

  const mask = await ev("(() => { const v = window.HostomelUI.view('rf'); return { mask: v.visibleMask instanceof Uint8Array ? v.visibleMask.length : typeof v.visibleMask, ones: v.visibleMask ? v.visibleMask.reduce((a, b) => a + b, 0) : null, cells: v.visibleCells ? v.visibleCells.length : null }; })()");
  check("engine exposes visibleMask", mask.mask === 19200 && mask.ones === mask.cells, mask);
  const src = await ev("Promise.all(['ui/app.js','ui/orders.js','ui/panels.js'].map(p => fetch(p).then(r => r.text()))).then(a => a.map(t => (t.match(/getState\\s*\\(/g) || []).length))");
  check("UI sources contain no getState( calls", src.every(n => n === 0), src);

  await leakCheck("start, before handover");
  const cond = await ev("document.getElementById('condLabel').textContent");
  check("weather and light shown", /Погода: видимость/.test(cond) && /свет: (день|сумерки|ночь)/.test(cond), cond);

  await clickCell(68, 33);
  let l = await layout();
  check("layout 1280x800 no scroll, unit selected", layoutOk(l), l);
  const sector = await ev("window.HostomelUI.ui.orders.selectedId");
  check("own unit selected", sector === "rf_bmd", sector);
  await api.shot(OUT + "stage2_fog_sector.png");

  // наблюдение
  await clickId("btnObserve");
  check("observe mode active", await ev("document.getElementById('btnObserve').classList.contains('active') && document.getElementById('observeRow').style.display !== 'none'"));
  await ev("(() => { const i = document.getElementById('observeWidth'); i.value = '40'; i.dispatchEvent(new Event('change')); })()");
  await clickCell(76, 30);
  const obs = await ev("JSON.stringify(window.HostomelUI.state().orders)");
  const obsO = JSON.parse(obs).rf_bmd;
  check("observe order issued by map click with width 40", obsO && obsO.type === "observe" && obsO.width === 40 && Math.abs(obsO.azimuth - 70) < 25, obsO);
  await api.shot(OUT + "stage2_observe.png");

  // hold через движок
  await ev("window.HostomelUI.select('rf_dsh2')");
  await clickId("btnHold");
  let ho = JSON.parse(await ev("JSON.stringify(window.HostomelUI.state().orders)")).rf_dsh2;
  check("hold stored by engine as explicit order", ho && ho.type === "hold", ho);
  const card = await ev("document.getElementById('unitCard').innerText");
  check("hold shown in card", /Приказ: удерживать/.test(card), card.split("\n").filter(x => x.startsWith("Приказ")));
  const saved = await ev("JSON.stringify(window.HostomelUI.save())");
  await ev("window.HostomelUI.start('rf')");
  await api.sleep(300);
  await ev("window.HostomelUI.load(" + saved + ")");
  await api.sleep(300);
  ho = JSON.parse(await ev("JSON.stringify(window.HostomelUI.view('rf').orders)")).rf_dsh2;
  await ev("window.HostomelUI.select('rf_dsh2')");
  const card2 = await ev("document.getElementById('unitCard').innerText");
  check("hold survives save and load", ho && ho.type === "hold" && /Приказ: удерживать/.test(card2), { ho, card: card2.split("\n").filter(x => x.startsWith("Приказ")) });
  await ev("window.HostomelUI.select('rf_dsh2')");
  await clickId("btnCancel");

  // сближение сторон, чтобы появились обнаружения и потерянные контакты
  for (let t = 1; t <= 3; t++) {
    await advance("rf");
    await api.sleep(300);
    const h1 = await waitHandover();
    if (t === 1) {
      check("handover shown after RF planning", h1);
      await api.shot("/tmp/stage2_handover_probe.png");
      const hs = await ev("(() => ({ tools: document.getElementById('unitList').innerHTML + document.getElementById('unitCard').innerHTML + document.getElementById('turnLog').innerHTML + document.getElementById('explainBody').innerHTML + document.getElementById('detectBody').innerHTML, overlay: getComputedStyle(document.getElementById('handover')).backgroundColor, overlayShown: document.getElementById('handover').style.display }))()");
      check("handover screen: no orders or unit lists in panels", hs.tools.trim() === "", hs.tools.slice(0, 80));
      check("handover screen: opaque overlay shown", hs.overlayShown === "flex" && !/rgba/.test(hs.overlay), hs.overlay);
      await api.shot(OUT + "stage2_handover.png");
      await leakCheck("on handover screen (RF -> ZSU)");
    }
    await ev("window.HostomelUI.continueHandover()");
    await api.sleep(300);
    if (t === 1) {
      check("after handover view is ZSU", (await ev("window.HostomelUI.ui.viewSide")) === "zsu");
      await leakCheck("after handover, ZSU planning");
      await api.shot(OUT + "stage2_zsu_view.png");
    }
    await advance("zsu");
    await api.sleep(300);
    await waitHandover();
    if (t === 1) await leakCheck("on handover screen (after turn)");
    await ev("window.HostomelUI.continueHandover()");
    await api.sleep(300);
  }
  check("after 3 turns view is RF", (await ev("window.HostomelUI.ui.viewSide")) === "rf");
  const o = await leakCheck("turn 4, RF planning, with detected and lost contacts");
  const focus = JSON.parse(await ev("JSON.stringify((() => { const v = window.HostomelUI.view('rf'); const c = (v.contacts || [])[0] || v.units.find(u => u.contact === 'detected'); return c ? [c.x, c.y] : [84, 32]; })())"));
  await ev("window.HostomelUI.centerOn(" + focus[0] + ", " + focus[1] + ", 15)");
  await api.sleep(1500);
  await api.shot(OUT + "stage2_detected_lost.png");

  // разбор обнаружения
  const det = JSON.parse(await ev("JSON.stringify(window.HostomelUI.view('rf').units.filter(u => u.contact === 'detected').map(u => [u.id, u.x, u.y, u.detectedBy]))"));
  if (det.length) {
    const [tid, tx, ty, by] = det[0];
    const obsId = (by && by[0]) || "rf_bmd";
    await ev("window.HostomelUI.select('" + obsId + "')");
    await ev("window.HostomelUI.centerOn(" + tx + ", " + ty + ", 15)");
    await api.sleep(300);
    await clickCell(tx, ty);
    const stillSel = await ev("window.HostomelUI.ui.orders.selectedId");
    const body = await ev("document.getElementById('detectBody').innerText");
    const eng = JSON.parse(await ev("JSON.stringify(window.HostomelUI.game().explainDetection('" + obsId + "', '" + tid + "'))"));
    const fmt = (v, d = 1) => (Math.round(v * Math.pow(10, d)) / Math.pow(10, d)).toString().replace(".", ",");
    const okSel = stillSel === obsId;
    const okP = eng && body.includes("Итог P " + fmt(eng.P, 2)) && body.includes("Порог " + fmt(eng.threshold, 2));
    const fields = ["Расстояние", "Обзор", "Свет", "Предел погоды", "Сектор", "Преграды", "Заметность S"].every(f => body.includes(f));
    check("detection breakdown opens, observer stays selected", okSel && !(await ev("document.getElementById('detect').classList.contains('collapsed')")), { stillSel, obsId, tid });
    check("detection breakdown matches explainDetection", okP && fields, { body, P: eng && eng.P, threshold: eng && eng.threshold });
    l = await layout();
    check("layout 1280x800 no scroll, detection breakdown open", layoutOk(l), l);
    await api.shot(OUT + "stage2_detection.png");
    await clickId("detectToggle");
    check("detection panel collapsible", await ev("document.getElementById('detect').classList.contains('collapsed')"));
    await clickId("detectToggle");
  } else check("detected enemy available for breakdown", false, det);

  // необнаруженный противник: щелчок по его клетке не выбирает его и не показывает разбор
  const hid = o.hidden[0];
  if (hid) {
    await ev("window.HostomelUI.centerOn(" + hid.x + ", " + hid.y + ", 15)");
    await api.sleep(300);
    const before = await ev("document.getElementById('detectBody').innerText");
    await clickCell(hid.x, hid.y);
    const after = await ev("(() => ({ sel: window.HostomelUI.ui.orders.selectedId, det: window.HostomelUI.ui.detTarget, body: document.getElementById('detectBody').innerText }))()");
    check("click on undetected enemy cell does not select it or show breakdown", after.sel !== hid.id && after.det !== hid.id, { before: before.slice(0, 60), after });
  }
  await leakCheck("end");
  const failed = res.filter(r => !r.ok).length;
  console.log("RESULT " + (res.length - failed) + "/" + res.length + " passed");
};
