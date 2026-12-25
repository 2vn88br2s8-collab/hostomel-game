// Этап 2: дополнительные проверки интерфейса — анимация (S2.0-6), раскладка при observe и разборе, маркеры, журнал.
const IMG = "/workspace/hostomel-game/tests/reports/img/";
const R = { checks: [], info: {}, shots: [] };
const check = (name, ok, detail) => { R.checks.push({ name, ok: !!ok, detail }); console.log((ok ? "OK   " : "FAIL ") + name + (detail !== undefined ? " — " + JSON.stringify(detail).slice(0, 1500) : "")); };
const info = (k, v) => { R.info[k] = v; console.log("INFO " + k + " — " + JSON.stringify(v).slice(0, 2000)); };
export default async function (api) {
  const ev = (e) => api.eval(e);
  const shot = async (n) => { await api.shot(IMG + n); R.shots.push("tests/reports/img/" + n); };
  const clickSel = async (sel) => { const p = await ev("(() => { const el = document.querySelector(" + JSON.stringify(sel) + "); if (!el) return null; const r = el.getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; })()"); if (!p) return; await api.click(Math.round(p[0]), Math.round(p[1])); await api.sleep(150); };
  const clickCell = async (x, y) => { const p = await ev("window.HostomelUI.screenOf(" + x + "," + y + ")"); await api.click(Math.round(p[0]), Math.round(p[1])); await api.sleep(150); };
  const labels = () => ev("(() => ({ anim: !!window.HostomelUI.ui.animating, label: document.getElementById('turnLabel').textContent, phase: document.getElementById('phaseLabel').textContent, turn: window.HostomelUI.state().turn, ph: window.HostomelUI.state().phase }))()");
  const layout = () => ev("(() => { const t = document.getElementById('tools'); const ids = ['endTurn','btnMove','btnCovert','btnHold','btnObserve','btnCancel','explain','detect','unitList','turnLog','saveLocal','loadLocal','mapDetails']; const out = {}; for (const id of ids) { const el = document.getElementById(id); const r = el.getBoundingClientRect(); out[id] = r.width > 0 && r.bottom <= innerHeight + 0.5 && r.top >= 0; } const folds = {}; for (const d of t.querySelectorAll('details')) folds[d.id] = d.open; return { scrollHeight: t.scrollHeight, clientHeight: t.clientHeight, visible: out, folds, docScroll: document.documentElement.scrollHeight > innerHeight }; })()");
  const waitAnim = async () => { for (let i = 0; i < 80; i++) { if (!(await ev("!!window.HostomelUI.ui.animating"))) return; await api.sleep(150); } };
  const handover = () => ev("getComputedStyle(document.getElementById('handover')).display !== 'none'");

  await api.goto("http://127.0.0.1:8765/index.html?v=" + Date.now());
  await api.sleep(3500);
  await ev("(() => { window.__drawnText = []; for (const m of ['fillText', 'strokeText']) { const orig = CanvasRenderingContext2D.prototype[m]; CanvasRenderingContext2D.prototype[m] = function (t, ...a) { window.__drawnText.push(String(t)); if (window.__drawnText.length > 6000) window.__drawnText.splice(0, 3000); return orig.call(this, t, ...a); }; } })()");
  await ev("window.HostomelUI.start('hotseat')"); await api.sleep(500);

  // раскладка при observe, все сворачиваемые блоки закрыты
  await ev("(() => { for (const d of document.querySelectorAll('#tools details')) d.open = false; })()");
  await clickSel(".uRow[data-id=rf_bmd]");
  let l = await layout();
  check("1280×800: без прокрутки, отряд выбран, блоки свёрнуты", l.scrollHeight <= l.clientHeight + 1 && Object.values(l.visible).every(Boolean), l);
  await clickSel("#btnObserve");
  l = await layout();
  check("1280×800: без прокрутки в режиме observe (блоки свёрнуты)", l.scrollHeight <= l.clientHeight + 1 && Object.values(l.visible).every(Boolean), l);
  await shot("s2_14_observe_layout.png");
  await clickSel("#btnMove");

  // S2.0-6: ход 1 с движением обеих сторон
  await ev("window.HostomelUI.centerOn(68, 33, 15)"); await api.sleep(500);
  await clickCell(68, 33); await clickCell(68, 30);
  await clickSel("#endTurn"); await api.sleep(300);
  await clickSel("#handoverNext"); await api.sleep(300);
  await ev("window.HostomelUI.centerOn(84, 30, 15)"); await api.sleep(500);
  await clickCell(84, 30); await clickCell(82, 31);
  const zorders = await ev("JSON.stringify(window.HostomelUI.state().orders)");
  await clickSel("#endTurn");
  const anim = [];
  for (let i = 0; i < 60; i++) { const a = await labels(); anim.push(a); if (!a.anim && i > 3) break; await api.sleep(60); }
  const during = anim.filter((a) => a.anim);
  if (during.length) await shot("s2_10_execution.png");
  check("S2.0-6: во время анимации хода 1 шапка показывает «Ход 1 / 33 · 11:00»", during.length > 0 && during.every((a) => /Ход 1 \/ 33 · 11:00/.test(a.label)), { zorders, during: during.slice(0, 3), n: during.length, after: anim[anim.length - 1] });
  await waitAnim(); await api.sleep(300);
  if (await handover()) { await clickSel("#handoverNext"); await api.sleep(300); }
  info("after turn 1", await labels());

  // маркер: получить потерянный контакт и посмотреть возраст на карте
  const hist = [];
  for (let t = 2; t <= 8; t++) {
    for (const side of ["rf", "zsu"]) {
      const cur = await ev("window.HostomelUI.ui.viewSide");
      if (cur !== side) { info("unexpected side", { t, cur, side }); }
      const ids = JSON.parse(await ev("JSON.stringify(window.HostomelUI.view('" + side + "').units.filter(u => u.side === '" + side + "').map(u => u.id))"));
      for (const id of ids) {
        const tgt = await ev("(() => { const g = window.HostomelUI.game(); const full = g.getState(); const me = full.units.find(u => u.id === '" + id + "'); const en = full.units.filter(u => u.side !== me.side); const r = g.reachable('" + id + "', 'move'); const dmin = (x, y) => Math.min(...en.map(e => Math.hypot(e.x - x, e.y - y))); const cur = dmin(me.x, me.y); let best = null; for (const c of r.cells) { const d = dmin(c.x, c.y); if (!best || d < best.d) best = { x: c.x, y: c.y, d }; } return best && best.d < cur && best.d > 1.5 ? [best.x, best.y] : null; })()");
        if (tgt) { await ev("window.HostomelUI.select('" + id + "'); window.HostomelUI.setOrderType('move')"); await ev("window.HostomelUI.centerOn(" + tgt[0] + "," + tgt[1] + ", 14)"); await api.sleep(250); await clickCell(tgt[0], tgt[1]); }
      }
      await clickSel("#endTurn"); await api.sleep(250);
      if (await handover()) { await clickSel("#handoverNext"); await api.sleep(250); }
      await waitAnim(); await api.sleep(250);
      if (await handover()) { await clickSel("#handoverNext"); await api.sleep(250); }
    }
    const c = JSON.parse(await ev("JSON.stringify({ side: window.HostomelUI.ui.viewSide, turn: window.HostomelUI.state().turn, rf: window.HostomelUI.view('rf').contacts, zsu: window.HostomelUI.view('zsu').contacts })"));
    hist.push(c);
    const side = c.side;
    const mine = c[side] || [];
    if (mine.length) {
      await ev("window.__drawnText = []");
      await ev("window.HostomelUI.centerOn(" + mine[0].x + ", " + mine[0].y + ", 15)");
      await api.sleep(1200);
      const drawn = JSON.parse(await ev("JSON.stringify([...new Set(window.__drawnText)])"));
      const shotName = "s2_15_marker_age" + mine[0].contactAge + ".png";
      await shot(shotName);
      hist[hist.length - 1].drawn = drawn;
      hist[hist.length - 1].shot = shotName;
    }
  }
  info("marker history UI", hist);
  const ages = hist.flatMap((h) => (h[h.side] || []).map((m) => m.contactAge));
  check("маркеры потерянного контакта появляются в виде стороны", ages.length > 0, ages);
  const withAgeLabel = hist.filter((h) => h.drawn && (h[h.side] || []).length).map((h) => ({ age: h[h.side][0].contactAge, labels: h.drawn.filter((s) => /ход|назад|\d/.test(s)).slice(0, 12), shot: h.shot }));
  info("marker labels", withAgeLabel);

  // разбор обнаружения: раскладка
  const side = await ev("window.HostomelUI.ui.viewSide");
  const det = JSON.parse(await ev("JSON.stringify(window.HostomelUI.view('" + side + "').units.filter(u => u.contact === 'detected').map(u => [u.id, u.x, u.y, u.detectedBy]))"));
  if (det.length) {
    const [tid, tx, ty, by] = det[0];
    await ev("window.HostomelUI.select('" + by[0] + "')");
    await ev("window.HostomelUI.centerOn(" + tx + ", " + ty + ", 15)"); await api.sleep(400);
    await clickCell(tx, ty);
    await ev("(() => { for (const d of document.querySelectorAll('#tools details')) d.open = false; })()");
    await api.sleep(200);
    l = await layout();
    const body = await ev("document.getElementById('detectBody').innerText");
    check("1280×800: без прокрутки при открытом разборе обнаружения (блоки свёрнуты)", l.scrollHeight <= l.clientHeight + 1 && Object.values(l.visible).every(Boolean), { l, body: body.slice(0, 200) });
    await shot("s2_16_detection_layout.png");
  } else info("no detected enemy for layout", det);
  // журнал
  const logOpen = await ev("document.getElementById('logDetails').open");
  if (!logOpen) await clickSel("#logDetails summary");
  info("log panel", await ev("document.getElementById('turnLog').innerText"));
  const evlog = JSON.parse(await ev("JSON.stringify(window.HostomelUI.game().getEventLog())"));
  const full = JSON.parse(await ev("JSON.stringify(window.HostomelUI.game().getState().units.map(u => [u.id, u.side, u.x, u.y]))"));
  const views = {};
  for (const s of ["rf", "zsu"]) views[s] = JSON.parse(await ev("JSON.stringify([...window.HostomelUI.view('" + s + "').units, ...(window.HostomelUI.view('" + s + "').contacts || [])].map(u => u.id))"));
  const hiddenMoves = {};
  for (const s of ["rf", "zsu"]) hiddenMoves[s] = evlog.filter((e) => e.type === "moveStep" && e.side !== s && !views[s].includes(e.unitId) && (!e.visibleTo || e.visibleTo.includes(s))).length;
  info("getEventLog hidden enemy moveSteps visible to side (current contacts)", { hiddenMoves, total: evlog.length, visibleTo: [...new Set(evlog.filter((e) => e.type === "moveStep").map((e) => JSON.stringify(e.visibleTo)))] });
  const halted = evlog.filter((e) => e.type === "moveHalted").map((e) => [e.turn, e.unitId, e.side, e.visibleTo, e.data.reason]);
  info("moveHalted events", halted);
  R.console = api.logs;
  (await import("node:fs")).writeFileSync("/workspace/hostomel-game/tests/reports/stage2_ui_extra.json", JSON.stringify(R, null, 1));
  const f = R.checks.filter((c) => !c.ok).length;
  console.log("RESULT " + (R.checks.length - f) + "/" + R.checks.length + " passed");
  console.log("CONSOLE", JSON.stringify(api.logs));
};
