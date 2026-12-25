// Проверки интерфейса этапа 3 (огонь, потери, мораль). Запуск: CDP_PROFILE=/tmp/cdp-profile-s3ui-b CDP_PORT=9446 node tests/cdp.mjs ui/check_stage3.mjs
const IMG = "/workspace/hostomel-game/tests/reports/img/";
const res = [];
const check = (name, ok, info) => { res.push({ name, ok: !!ok }); console.log((ok ? "OK   " : "FAIL ") + name + (info !== undefined ? " — " + JSON.stringify(info).slice(0, 900) : "")); };
let api, ev;
const sleep = (ms) => api.sleep(ms);
async function clickCell(x, y, button = "left") {
  const p = await ev("window.HostomelUI.screenOf(" + x + "," + y + ")");
  await api.click(Math.round(p[0]), Math.round(p[1]), button);
  await sleep(180);
}
async function clickId(id) {
  const p = await ev("(() => { const el = document.getElementById('" + id + "'); el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2); return [r.left + r.width/2, r.top + r.height/2, top ? top.id : null, el.disabled]; })()");
  await api.click(Math.round(p[0]), Math.round(p[1]));
  await sleep(180);
  return p;
}
const J = async (expr) => JSON.parse(await ev("JSON.stringify(" + expr + ")"));
const text = (id) => ev("document.getElementById('" + id + "').innerText");
async function waitAnim() { await sleep(400); for (let i = 0; i < 80; i++) { if (!(await ev("!!window.HostomelUI.ui.animating"))) return; await sleep(200); } }
async function waitHandover() { for (let i = 0; i < 60; i++) { if ((await ev("document.getElementById('handover').style.display")) === "flex") return true; await sleep(200); } return false; }
const orders = () => J("window.HostomelUI.state().orders");
const standing = () => J("window.HostomelUI.state().standingOrders || {}");

// Сближение: каждая сторона двигает свои отряды к центру между сторонами.
async function advanceBoth(turns) {
  for (let t = 0; t < turns; t++) {
    for (const side of ["rf", "zsu"]) {
      const v = await J("window.HostomelUI.view('" + side + "')");
      if (v.phase !== "plan") { await ev("window.HostomelUI.continueHandover()"); await sleep(200); }
      await ev("(async () => { const g = window.HostomelUI.game(); const v = g.viewFor('" + side + "'); for (const u of v.units.filter(u => u.side === '" + side + "')) { const tx = '" + side + "' === 'rf' ? Math.min(u.x + 6, 92) : Math.max(u.x - 5, 66); const pp = g.previewPath(u.id, tx, u.y, 'move'); if (pp && pp.path && pp.path.length) g.planOrder({ unitId: u.id, type: 'move', path: pp.path }); } return true; })()");
      await ev("window.HostomelUI.endPlanning()");
      await sleep(300);
      await waitAnim();
      await sleep(200);
      const ph = await ev("window.HostomelUI.game().viewFor('" + side + "').phase");
      if (ph === "end") return;
    }
    await ev("window.HostomelUI.continueHandover()");
    await sleep(200);
  }
}

const oracle = () => J("(() => { const H = window.HostomelUI; const g = H.game(); const full = g.getState(); const side = H.ui.viewSide; const v = g.viewFor(side); const known = new Set([...v.units, ...(v.contacts || [])].map(u => u.id)); return { side, hidden: full.units.filter(u => u.side !== side && u.alive && !known.has(u.id)).map(u => ({ id: u.id, name: u.name, x: u.x, y: u.y })), knownNames: [...v.units, ...(v.contacts || [])].map(u => u.name) }; })()");
async function leakCheck(tag) {
  const o = await oracle();
  const d = await J("(() => { const H = window.HostomelUI; return { html: document.documentElement.outerHTML, text: document.body.innerText, drawn: (window.__drawnText || []).join('|'), log: JSON.stringify(H.ui.lastTurnLog) }; })()");
  const blob = d.html + "\n" + d.text + "\n" + d.drawn + "\n" + d.log;
  const leakedIds = o.hidden.filter(h => blob.includes(h.id) || (h.name && !o.knownNames.includes(h.name) && (d.text.includes(h.name) || d.drawn.includes(h.name)))).map(h => h.id);
  check("hotseat без утечки: " + tag + " (скрыто " + o.hidden.length + ")", leakedIds.length === 0, { leakedIds });
}

export default async function (api_) {
  api = api_; ev = api.eval;
  await api.goto("http://127.0.0.1:8765/index.html?v=" + Date.now());
  await sleep(3000);
  await ev("(() => { window.__drawnText = []; for (const m of ['fillText', 'strokeText']) { const orig = CanvasRenderingContext2D.prototype[m]; CanvasRenderingContext2D.prototype[m] = function (t, ...a) { window.__drawnText.push(String(t)); if (window.__drawnText.length > 5000) window.__drawnText.splice(0, 2500); return orig.call(this, t, ...a); }; } })()");
  await ev("window.HostomelUI.start('rf')");
  await sleep(500);

  // --- кнопки и карточка ---
  await ev("window.HostomelUI.select('rf_dsh1')");
  await sleep(200);
  const btns = await J("['btnFire','btnFirePrep','btnHold','btnMove','btnCovert'].map(id => { const b = document.getElementById(id); const r = b.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2); return [id, b.textContent, !b.disabled, top === b]; })");
  check("кнопки «Огонь» и «Огонь по условию» есть, доступны и не перекрыты", btns.every(b => b[2] && b[3]) && btns.some(b => b[1] === "Огонь") && btns.some(b => b[1] === "Огонь по условию"), btns);
  let card = await text("unitCard");
  check("карточка своего отряда: личный состав текущий/штатный, техника, состояние словами, подавление", /личный состав 22 из 22/.test(card) && /БМД 0 из 3/.test(card) && /Состояние: устойчив/.test(card) && /подавление 0/.test(card) && (await ev("!!document.querySelector('#unitCard .supBar')")), card);

  // --- Держать ---
  await clickId("btnHold");
  let o = await orders();
  check("«Держать» (кнопка «Удерживать») задаёт приказ hold", o.rf_dsh1 && o.rf_dsh1.type === "hold", o.rf_dsh1);

  // --- действие при контакте ---
  await clickId("btnMove");
  await ev("(() => { const r = document.querySelector('input[name=onContact][value=halt]'); r.click(); })()");
  await sleep(150);
  await clickCell(57, 16);
  o = await orders();
  check("движение с действием при контакте «встать»", o.rf_dsh1 && o.rf_dsh1.type === "move" && o.rf_dsh1.onContact && o.rf_dsh1.onContact.action === "halt", o.rf_dsh1);
  await ev("(() => { const r = document.querySelector('input[name=onContact][value=withdraw]'); r.click(); })()");
  await sleep(150);
  const picking = await ev("!!window.HostomelUI.ui.orders.pickingWithdraw");
  await clickCell(56, 15);
  o = await orders();
  check("«отойти» + щелчок по карте задаёт точку отхода при контакте", picking && o.rf_dsh1 && o.rf_dsh1.onContact && o.rf_dsh1.onContact.action === "withdraw" && JSON.stringify(o.rf_dsh1.onContact.to) === "[56,15]", { picking, order: o.rf_dsh1 });
  card = await text("unitCard");
  check("карточка показывает действие при контакте", /при контакте: отойти в 56:15/.test(card), card.split("\n").filter(l => l.startsWith("Приказ")));

  // --- огонь по условию ---
  await clickId("btnFirePrep");
  await ev("(() => { const w = document.getElementById('prepWidth'); w.value = '90'; w.dispatchEvent(new Event('change')); const r = document.getElementById('prepRange'); r.value = '7'; r.dispatchEvent(new Event('change')); })()");
  await sleep(150);
  await clickCell(64, 14);
  let st = await standing();
  const fp = st.rf_dsh1;
  check("«Огонь по условию»: сектор по щелчку, ширина 90°, дальность 7", fp && fp.type === "firePrep" && fp.sector.width === 90 && fp.rangeTiles === 7 && Math.abs(fp.sector.azimuth - 90) < 1, fp);
  o = await orders();
  check("огонь по условию хранится отдельно от приказа движения", o.rf_dsh1 && o.rf_dsh1.type === "move", o.rf_dsh1);
  card = await text("unitCard");
  check("карточка показывает действующий огонь по условию", /огонь по условию: сектор/.test(card), card.split("\n").filter(l => /условию/.test(l)));
  await ev("window.HostomelUI.centerOn(60, 15, 15)");
  await sleep(1200);
  await api.shot(IMG + "s3_01_fire_prep_sector.png");

  // --- огонь по необнаруженной цели ---
  await clickId("btnFire");
  const hidden = (await oracle()).hidden[0];
  await clickCell(hidden.x, hidden.y);
  const pend = await J("window.HostomelUI.fire.pending()");
  o = await orders();
  check("щелчок по клетке необнаруженного противника не выбирает его целью", !pend || !pend.target || pend.target.unitId !== hidden.id, { pend: pend && pend.target, order: o.rf_dsh1 });
  await leakCheck("режим «Огонь», щелчок по скрытому противнику");

  // --- сближение в hotseat ---
  await ev("window.HostomelUI.start('hotseat')");
  await sleep(400);
  let det = [];
  for (let t = 0; t < 8 && !det.length; t++) {
    await advanceBoth(1);
    if ((await ev("window.HostomelUI.ui.viewSide")) !== "rf") { await ev("window.HostomelUI.continueHandover()"); await sleep(200); }
    det = await J("window.HostomelUI.view('rf').units.filter(u => u.contact === 'detected').map(u => [u.id, u.x, u.y, u.detectedBy, u.moraleState])");
  }
  const turnNow = await ev("window.HostomelUI.state().turn");
  check("после сближения РФ видит обнаруженного противника", det.length > 0, { det, turnNow, viewSide: await ev("window.HostomelUI.ui.viewSide") });
  await leakCheck("после сближения");

  if (det.length) {
    let [tid, tx, ty, by] = det[0];
    let shooter = (by && by[0]) || "rf_bmd";
    await ev("window.HostomelUI.centerOn(" + tx + ", " + ty + ", 16)");
    await sleep(800);
    await ev("window.HostomelUI.select('" + shooter + "')");
    const ecard = await (async () => { await ev("window.HostomelUI.select('" + tid + "')"); await sleep(150); const c = await text("unitCard"); await ev("window.HostomelUI.select('" + shooter + "')"); return c; })();
    check("карточка обнаруженного противника: состояние словами, без численности и подавления", /обнаруженный противник/.test(ecard) && /состояние: (устойчив|подавлен|отходит|небоеспособен)/.test(ecard) && !/личный состав/.test(ecard) && !/подавление/.test(ecard), ecard);

    await clickId("btnFire");
    await clickCell(tx, ty);
    const pf = await J("window.HostomelUI.fire.pending()");
    const bdText = await text("fireBreakdown");
    const eng = await J("window.HostomelUI.game().previewFire('" + shooter + "', { unitId: '" + tid + "' }, { side: 'rf' })");
    const pct = (v) => Math.round(v * 100) + " %";
    const need = ["Дальность", "Базовый шанс", "× ", "Укрытие цели", "Шанс пробить укрытие", "Итог: шанс попадания"];
    const confirmEnabled = await ev("!document.getElementById('btnFireConfirm').disabled");
    o = await orders();
    check("до подтверждения показан разбор попадания из previewFire", pf && pf.target.unitId === tid && need.every(n => bdText.includes(n)) && eng && bdText.includes(pct(eng.pHit)) && bdText.includes(eng.distanceM + " м") && !(o[shooter] && o[shooter].type === "fire"), { bdText, pHit: eng && eng.pHit, confirmEnabled });
    let fireShooter = shooter, fireTarget = [tx, ty], fireTid = tid;
    if (!(eng && eng.ok)) {
      // цель вне дальности выбранного оружия: выбрать другое доступное оружие или более близкую пару
      const cands = await J("(() => { const g = window.HostomelUI.game(); const v = g.viewFor('rf'); const out = []; for (const u of v.units.filter(u => u.side === 'rf')) for (const e of v.units.filter(u => u.contact === 'detected')) { const p = g.previewFire(u.id, { unitId: e.id }, { side: 'rf' }); const ws = (p && p.availableWeapons) || []; const ok = (p && p.ok) ? null : (ws.find(w => w.ok) || null); if ((p && p.ok) || ok) out.push([u.id, e.id, e.x, e.y, ok ? ok.id : null]); } return out; })()");
      if (cands.length) {
        const [sid, eid, ex, ey, wid] = cands[0];
        fireShooter = sid; fireTid = eid; fireTarget = [ex, ey];
        await ev("window.HostomelUI.select('" + sid + "')");
        await clickId("btnFire");
        await clickCell(ex, ey);
        if (wid) { await ev("(() => { const s = document.getElementById('fireWeapon'); s.value = '" + wid + "'; s.dispatchEvent(new Event('change')); })()"); await sleep(200); }
      }
    }
    const pf2 = await J("window.HostomelUI.fire.pending()");
    if (pf2 && pf2.bd && pf2.bd.ok) {
      shooter = fireShooter;
      await ev("(() => { const b = document.getElementById('fireBreakdown'); b.scrollTop = b.scrollHeight; })()");
      await sleep(200);
      await api.shot(IMG + "s3_02_fire_breakdown.png");
      await clickId("btnFireConfirm");
      o = await orders();
      check("«Подтвердить огонь» отдаёт приказ fire по обнаруженной цели", o[shooter] && o[shooter].type === "fire" && o[shooter].target.unitId === fireTid, { order: o[shooter], shooter, fireTid, pending: pf2 && pf2.bd && { weapon: pf2.bd.weaponId, ok: pf2.bd.ok, pHit: pf2.bd.pHit } });
    } else {
      check("«Подтвердить огонь» отдаёт приказ fire по обнаруженной цели", false, { reason: eng && eng.reason, note: "preview not ok" });
    }
    // огонь по условию в движении: ×0,7 в разборе
    const moved = await J("window.HostomelUI.game().previewFire('" + shooter + "', { unitId: '" + tid + "' }, { side: 'rf', isPrep: true, shooterMoved: true })");
    check("previewFire: движение с огнём по условию даёт ×0,7", moved && moved.modifiers && Math.abs(moved.modifiers.kShooterMoved - 0.7) < 1e-9, moved && moved.modifiers);
    await leakCheck("приказ огня отдан");

    // выполнить ход и проверить журнал
    await ev("window.HostomelUI.endPlanning()");
    await sleep(300);
    await waitAnim();
    await sleep(200);
    await waitHandover();
    await ev("window.HostomelUI.continueHandover()");
    await sleep(300);
    // ход ЗСУ без действий; ход выполняется после планирования второй стороны
    await ev("window.HostomelUI.endPlanning()");
    await sleep(300);
    await waitAnim();
    await sleep(200);
    const logAfterRf = (await J("window.HostomelUI.ui.lastTurnLog")).join("\n");
    await waitHandover();
    await ev("window.HostomelUI.continueHandover()");
    await sleep(300);
    await ev("document.getElementById('logDetails').open = true");
    await api.shot(IMG + "s3_05_fire_log.png");
    await ev("document.getElementById('logDetails').open = false");
    // журнал хранит последний выполненный ход; проверим события огня в журнале стороны
    const logEvents = await J("window.HostomelUI.game().getEventLogFor('rf').map(e => [e.turn, e.type])");
    const logText = logAfterRf;
    const hadFire = logEvents.some(e => ["fire", "hit", "miss", "fireSkipped"].includes(e[1]));
    check("журнал хода показывает события огня", hadFire && /Огонь|Промах|Попадание|огонь не велся/.test(logText), { logText, fireEvents: logEvents.filter(e => /fire|hit|miss|loss|morale|suppress/.test(e[1])) });
  }

  // --- до хода 9: Д-30, затем бой до победы или конца ---
  let d30 = false, victory = null, moraleSeen = false;
  for (let t = 0; t < 30; t++) {
    const phase = await ev("window.HostomelUI.game().viewFor('rf').phase");
    if (phase === "end") break;
    // обе стороны стреляют по обнаруженным, если есть
    for (const side of ["rf", "zsu"]) {
      let vs = await ev("window.HostomelUI.ui.viewSide");
      const vs0 = await ev("window.HostomelUI.ui.viewSide");
      const ph = await ev("window.HostomelUI.game().viewFor('" + vs0 + "').phase");
      if (ph === "handover") { await ev("window.HostomelUI.continueHandover()"); await sleep(200); }
      vs = await ev("window.HostomelUI.ui.viewSide");
      await ev("(() => { const g = window.HostomelUI.game(); const side = window.HostomelUI.ui.viewSide; const v = g.viewFor(side); const en = v.units.filter(u => u.contact === 'detected'); if (!en.length) { const foes = g.getState().units.filter(u => u.side !== side && u.alive); for (const u of v.units.filter(u => u.side === side)) { let f = null, fd = 1e9; for (const e of foes) { const d = Math.hypot(e.x - u.x, e.y - u.y); if (d < fd) { fd = d; f = e; } } if (!f || fd < 3) continue; const tx = Math.round(u.x + (f.x - u.x) / fd * Math.min(6, fd - 2)), ty = Math.round(u.y + (f.y - u.y) / fd * Math.min(6, fd - 2)); const pp = g.previewPath(u.id, tx, ty, 'move'); if (pp && pp.path && pp.path.length) g.planOrder({ unitId: u.id, type: 'move', path: pp.path }); } return true; } for (const u of v.units.filter(u => u.side === side)) { let best = null, bd = 1e9; for (const e of en) { const d = Math.hypot(e.x - u.x, e.y - u.y); if (d < bd) { bd = d; best = e; } } const p = g.previewFire(u.id, { unitId: best.id }, { side }); const wok = p && !p.ok && (p.availableWeapons || []).find(w => w.ok); if (p && p.ok) g.planOrder({ unitId: u.id, type: 'fire', target: { unitId: best.id } }); else if (wok) g.planOrder({ unitId: u.id, type: 'fire', target: { unitId: best.id }, weapon: wok.id }); else { const tx = side === 'rf' ? Math.min(best.x, u.x + 6) : Math.max(best.x, u.x - 6); const pp = g.previewPath(u.id, tx, best.y, 'move'); if (pp && pp.path && pp.path.length) g.planOrder({ unitId: u.id, type: 'move', path: pp.path }); } } return true; })()");
      await ev("window.HostomelUI.endPlanning()");
      await sleep(300);
      await waitAnim();
      await sleep(200);
      const lt = (await J("window.HostomelUI.ui.lastTurnLog")).join("\n");
      if (/Д-30|обстрел полосы|Подавление только/.test(lt)) d30 = true;
      const nonSteady = await J("['rf','zsu'].flatMap(s => window.HostomelUI.view(s).units.filter(u => u.side === s && u.moraleStateCode && u.moraleStateCode !== 'steady').map(u => [s, u.id, u.moraleStateCode, u.suppression]))");
      if (moraleSeen !== "done" && nonSteady.length) moraleSeen = { pending: nonSteady };
      if (moraleSeen && moraleSeen.pending && (await ev("window.HostomelUI.game().viewFor('rf').phase")) !== "end") {
        if ((await ev("window.HostomelUI.game().viewFor('rf').phase")) === "handover") { await ev("window.HostomelUI.continueHandover()"); await sleep(200); }
        const sideNow = await ev("window.HostomelUI.ui.viewSide");
        const cur = await J("window.HostomelUI.view('" + sideNow + "').units.filter(u => u.side === '" + sideNow + "' && u.moraleStateCode && u.moraleStateCode !== 'steady').map(u => [u.id, u.moraleStateCode, u.suppression])");
        const u = cur[0];
        if (u && (await ev("window.HostomelUI.game().viewFor('" + sideNow + "').phase")) === "plan") {
          await ev("window.HostomelUI.select('" + u[0] + "')");
          await sleep(200);
          const c = await text("unitCard");
          const code = await ev("(() => { const v = window.HostomelUI.view('" + sideNow + "'); const q = v.units.find(q => q.id === '" + u[0] + "'); return q ? q.moraleStateCode + '|' + q.moraleState : null; })()");
          await api.shot(IMG + "s3_03_morale_state.png");
          check("карточка показывает состояние морали словами и подавление", /Состояние: (подавлен|отходит|небоеспособен)/.test(c) && /подавление/.test(c), { c, u, code, sideNow });
          await ev("window.HostomelUI.select(null)");
          moraleSeen = "done";
        }
      }
      if ((await ev("window.HostomelUI.game().viewFor('rf').phase")) === "end") break;
    }
    if ((await ev("window.HostomelUI.game().viewFor('rf').phase")) === "end") break;
  }
  const result = await J("(() => ({ phase: window.HostomelUI.game().viewFor('rf').phase, result: window.HostomelUI.game().viewFor('rf').result, turn: window.HostomelUI.game().viewFor('rf').turn, shown: getComputedStyle(document.getElementById('result')).display, text: document.getElementById('resultText').innerText }))()");
  const d30log = await J("window.HostomelUI.game().getEventLog().filter(e => e.type === 'scenarioEvent').map(e => [e.turn, e.data.eventId, e.data.text])");
  check("событие Д-30 произошло в движке", d30log.length > 0, d30log);
  check("событие Д-30 видно в журнале хода", d30, { d30 });
  if (moraleSeen !== "done") check("карточка показывает состояние морали словами и подавление", false, { moraleSeen });
  if (result.result && result.result.code === "landingForceDestroyed") {
    check("экран победы «десант выбыл из боя»", result.shown !== "none" && /Десант выбыл из боя/.test(result.text), result);
    await api.shot(IMG + "s3_04_victory_landing_destroyed.png");
  } else {
    // Обычная партия сценария доходит до 33-го хода, и десант не выбывает целиком.
    // Для экрана «десант выбыл из боя» начинаем отдельную партию: один ослабленный отряд РФ и три отряда ЗСУ рядом (как в engine/selftest 3-8).
    await ev(`(() => {
      const sc = window.HostomelUI.ui.data.scenario;
      sc.units = sc.units.filter((u) => ["rf_dsh1", "zsu_inf", "zsu_ptrk", "zsu_recon"].includes(u.id)).map((u) => {
        if (u.id === "rf_dsh1") return Object.assign({}, u, { x: 20, y: 65, facing: 90, composition: { personnel: { current: 1 }, equipment: [{ id: "bmd", present: 0 }] } });
        if (u.id === "zsu_inf") return Object.assign({}, u, { x: 22, y: 65, facing: 270 });
        if (u.id === "zsu_ptrk") return Object.assign({}, u, { x: 22, y: 66, facing: 270 });
        if (u.id === "zsu_recon") return Object.assign({}, u, { x: 22, y: 64, facing: 270 });
        return u;
      });
    })()`);
    await ev("window.HostomelUI.start('hotseat')");
    await sleep(400);
    for (let t = 0; t < 10; t++) {
      const ph = await ev("window.HostomelUI.game().getState().phase");
      if (ph === "end") break;
      if (ph === "handover") { await ev("window.HostomelUI.continueHandover()"); await sleep(200); }
      const side = await ev("window.HostomelUI.ui.viewSide");
      if (side === "zsu") {
        await ev("(() => { const g = window.HostomelUI.game(); for (const id of ['zsu_inf','zsu_ptrk','zsu_recon']) { const p = g.previewFire(id, { unitId: 'rf_dsh1' }, { side: 'zsu' }); const wok = p && !p.ok && (p.availableWeapons || []).find(w => w.ok); const o = { unitId: id, type: 'fire', target: { unitId: 'rf_dsh1' } }; if (wok) o.weapon = wok.id; g.planOrder(o); } })()");
      }
      await ev("window.HostomelUI.endPlanning()");
      await sleep(300);
      await waitAnim();
      await sleep(300);
    }
    const forced = await J("(() => ({ phase: window.HostomelUI.game().getState().phase, result: window.HostomelUI.game().getState().result, turn: window.HostomelUI.game().getState().turn, shown: getComputedStyle(document.getElementById('result')).display, text: document.getElementById('resultText').innerText, natural: " + JSON.stringify(result) + " }))()");
    check("экран победы «десант выбыл из боя»", forced.result && forced.result.code === "landingForceDestroyed" && forced.shown !== "none" && /Десант выбыл из боя/.test(forced.text), forced);
    await api.shot(IMG + "s3_04_victory_landing_destroyed.png");
  }
  await leakCheck("конец проверки");
  const errs = api.logs.filter(l => /EXC|error/i.test(l));
  check("нет ошибок в консоли", errs.length === 0, errs.slice(0, 5));
  console.log("RESULT " + res.filter(r => r.ok).length + "/" + res.length + " passed");
}
