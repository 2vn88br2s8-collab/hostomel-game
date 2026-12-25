// Этап 3 (независимый тестировщик): интерфейс огня, потерь и морали. Запуск:
// CDP_PROFILE=/tmp/cdp-profile-s3test CDP_PORT=9452 node tests/cdp.mjs tests/stage3_ui.mjs
const IMG = "/workspace/hostomel-game/tests/reports/img/";
const res = [];
const check = (name, ok, detail) => { res.push({ name, ok: !!ok, detail }); console.log((ok ? "OK   " : "FAIL ") + name + (detail !== undefined ? " — " + JSON.stringify(detail).slice(0, 900) : "")); };
const info = (k, v) => console.log("INFO " + k + " — " + JSON.stringify(v).slice(0, 1200));
let api, ev;
const sleep = (ms) => api.sleep(ms);
const J = async (expr) => JSON.parse(await ev("JSON.stringify(" + expr + ")"));
const text = (id) => ev("(() => { const e = document.getElementById('" + id + "'); return e ? e.innerText : null; })()");
async function clickCell(x, y) {
  const p = await ev("window.HostomelUI.screenOf(" + x + "," + y + ")");
  await api.click(Math.round(p[0]), Math.round(p[1]));
  await sleep(200);
}
async function clickId(id) {
  const p = await ev("(() => { const el = document.getElementById('" + id + "'); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2); return [r.left + r.width/2, r.top + r.height/2, !el.disabled, top === el || el.contains(top)]; })()");
  if (!p) return null;
  await api.click(Math.round(p[0]), Math.round(p[1]));
  await sleep(200);
  return p;
}
async function waitAnim() { await sleep(400); for (let i = 0; i < 80; i++) { if (!(await ev("!!window.HostomelUI.ui.animating"))) return; await sleep(200); } }
const orders = () => J("window.HostomelUI.state().orders");
const standing = () => J("window.HostomelUI.state().standingOrders || {}");
const layout = () => J("(() => {\n  const t = document.getElementById('tools');\n  const fb = document.getElementById('fireBreakdown');\n  const tl = document.getElementById('turnLog');\n  const ld = document.getElementById('logDetails');\n  const vis = (id) => { const e = document.getElementById(id); if (!e) return null; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom <= innerHeight + 1 && r.top >= -1; };\n  return { toolsScroll: t.scrollHeight - t.clientHeight, toolsH: t.clientHeight, docScroll: document.documentElement.scrollHeight > innerHeight + 1 || document.body.scrollHeight > innerHeight + 1,\n    fb: fb ? { scroll: fb.scrollHeight - fb.clientHeight, h: fb.clientHeight, sh: fb.scrollHeight, shown: getComputedStyle(fb.parentElement).display !== 'none' } : null,\n    log: tl ? { h: tl.clientHeight, sh: tl.scrollHeight, maxH: getComputedStyle(tl).maxHeight, open: ld ? ld.open : null, lines: tl.children.length } : null,\n    visible: { endTurn: vis('endTurn'), btnFire: vis('btnFire'), btnFireConfirm: vis('btnFireConfirm'), turnLog: vis('turnLog') } };\n})()");

async function endBothAndWait() {
  for (let i = 0; i < 2; i++) {
    const ph = await ev("window.HostomelUI.game().getState().phase");
    if (ph === "handover") { await ev("window.HostomelUI.continueHandover()"); await sleep(250); }
    if ((await ev("window.HostomelUI.game().getState().phase")) !== "plan") break;
    await ev("window.HostomelUI.endPlanning()");
    await sleep(300);
    await waitAnim();
    await sleep(300);
  }
  const ph = await ev("window.HostomelUI.game().getState().phase");
  if (ph === "handover") { await ev("window.HostomelUI.continueHandover()"); await sleep(250); }
}

async function advanceBoth(turns) {
  for (let t = 0; t < turns; t++) {
    for (const side of ["rf", "zsu"]) {
      const ph = await ev("window.HostomelUI.game().getState().phase");
      if (ph === "end") return;
      if (ph === "handover") { await ev("window.HostomelUI.continueHandover()"); await sleep(200); }
      await ev("(() => { const g = window.HostomelUI.game(); const v = g.viewFor('" + side + "'); for (const u of v.units.filter(u => u.side === '" + side + "')) { const tx = '" + side + "' === 'rf' ? Math.min(u.x + 6, 92) : Math.max(u.x - 5, 66); const pp = g.previewPath(u.id, tx, u.y, 'move'); if (pp && pp.path && pp.path.length) g.planOrder({ unitId: u.id, type: 'move', path: pp.path }); } return true; })()");
      await ev("window.HostomelUI.endPlanning()");
      await sleep(300);
      await waitAnim();
      await sleep(200);
    }
    const ph = await ev("window.HostomelUI.game().getState().phase");
    if (ph === "handover") { await ev("window.HostomelUI.continueHandover()"); await sleep(200); }
  }
}

export default async function (api_) {
  api = api_; ev = api.eval;
  await api.goto("http://127.0.0.1:8765/index.html?v=" + Date.now());
  await sleep(3000);
  await ev("window.HostomelUI.start('hotseat')");
  await sleep(500);
  info("viewport", await J("[innerWidth, innerHeight]"));

  // ---------- 1. Держать, действие при контакте, огонь по условию ----------
  await ev("window.HostomelUI.select('rf_dsh1')");
  await sleep(200);
  let card = await text("unitCard");
  check("карточка своего отряда: состав, состояние словами, подавление", /личный состав 22 из 22/.test(card) && /Состояние: устойчив/.test(card) && /подавление 0/.test(card), card);
  await clickId("btnHold");
  let o = await orders();
  check("кнопка «Удерживать» отдаёт приказ hold", o.rf_dsh1 && o.rf_dsh1.type === "hold", o.rf_dsh1);

  await clickId("btnMove");
  const ocVisible = await ev("getComputedStyle(document.getElementById('contactRow')).display !== 'none'");
  await ev("(() => { const r = document.querySelector('input[name=onContact][value=halt]'); r.click(); })()");
  await sleep(150);
  await clickCell(58, 15);
  o = await orders();
  let haltOrder = o.rf_dsh1;
  if (!(haltOrder && haltOrder.type === "move")) { await ev("window.HostomelUI.confirm()"); await sleep(200); o = await orders(); haltOrder = o.rf_dsh1; }
  check("движение с действием при контакте «встать»", ocVisible && haltOrder && haltOrder.type === "move" && haltOrder.onContact && haltOrder.onContact.action === "halt", { ocVisible, haltOrder });

  await clickId("btnFirePrep");
  const defW = await ev("document.getElementById('prepWidth').value");
  await clickCell(64, 14);
  let st = await standing();
  let fp = st.rf_dsh1 || (st.rf && st.rf.rf_dsh1);
  check("«Огонь по условию»: сектор по щелчку, ширина по умолчанию 60°, дальность задана", fp && fp.type === "firePrep" && fp.sector.width === 60 && fp.rangeTiles >= 1, { defW, fp, st });
  card = await text("unitCard");
  check("карточка показывает действующий огонь по условию", /условию/.test(card), card.split("\n").filter((l) => /условию|Приказ/.test(l)));
  await api.shot(IMG + "s3t_01_fireprep.png");

  // ---------- 2. Сближение до обнаружения ----------
  await ev("window.HostomelUI.start('hotseat')");
  await sleep(400);
  let det = [];
  for (let t = 0; t < 8 && !det.length; t++) {
    await advanceBoth(1);
    if ((await ev("window.HostomelUI.ui.viewSide")) !== "rf") { await ev("window.HostomelUI.continueHandover()"); await sleep(200); }
    det = await J("window.HostomelUI.view('rf').units.filter(u => u.contact === 'detected').map(u => [u.id, u.x, u.y, u.detectedBy, u.moraleState])");
  }
  check("после сближения есть обнаруженный противник", det.length > 0, { det, turn: await ev("window.HostomelUI.state().turn"), side: await ev("window.HostomelUI.ui.viewSide") });

  // ---------- 3. Выбор цели и разбор попадания ----------
  let shooter = null, tid = null;
  if (det.length) {
    let tx, ty;
    [tid, tx, ty] = det[0];
    shooter = (det[0][3] && det[0][3][0]) || "rf_bmd";
    await ev("window.HostomelUI.centerOn(" + tx + ", " + ty + ", 16)");
    await sleep(900);
    await ev("window.HostomelUI.select('" + tid + "')");
    await sleep(200);
    const ecard = await text("unitCard");
    check("карточка обнаруженного противника: состояние словами, без численности и подавления", /состояние: (устойчив|подавлен|отходит|небоеспособен)/.test(ecard) && !/личный состав/.test(ecard) && !/подавление/.test(ecard), ecard);
    await ev("window.HostomelUI.select('" + shooter + "')");
    await sleep(200);
    await clickId("btnFire");
    await clickCell(tx, ty);
    const pf = await J("window.HostomelUI.fire.pending()");
    const bdText = await text("fireBreakdown");
    const eng = await J("window.HostomelUI.game().previewFire('" + shooter + "', { unitId: '" + tid + "' }, { side: 'rf' })");
    o = await orders();
    const pct = (v) => Math.round(v * 100) + " %";
    check("щелчок по обнаруженному противнику выбирает цель и показывает разбор previewFire до подтверждения",
      pf && pf.target && pf.target.unitId === tid && eng && bdText.includes(pct(eng.pHit)) && /Дальность/.test(bdText) && /Итог: шанс попадания/.test(bdText) && !(o[shooter] && o[shooter].type === "fire"),
      { target: pf && pf.target, bdText, engP: eng && eng.pHit, ok: eng && eng.ok, reason: eng && eng.reason });
    const lay1 = await layout();
    info("раскладка 1280×800 при открытом разборе попадания", lay1);
    check("1280×800: разбор попадания помещается без внутренней прокрутки", lay1.fb && lay1.fb.scroll <= 1, lay1.fb);
    check("1280×800: панель без прокрутки при открытом разборе попадания, кнопка подтверждения видна", lay1.toolsScroll <= 1 && !lay1.docScroll && lay1.visible.btnFireConfirm !== false, { toolsScroll: lay1.toolsScroll, docScroll: lay1.docScroll, visible: lay1.visible });
    await api.shot(IMG + "s3t_02_fire_breakdown.png");

    const sel = await J("(() => { const s = document.getElementById('fireWeapon'); return s ? [...s.options].map(o => [o.value, o.textContent, o.selected]) : null; })()");
    info("список оружия в разборе", sel);
    if (sel && sel.length > 1) {
      const cur = sel.find((s) => s[2]);
      const other = sel.find((s) => !s[2]);
      await ev("(() => { const s = document.getElementById('fireWeapon'); s.value = '" + other[0] + "'; s.dispatchEvent(new Event('change')); })()");
      await sleep(300);
      const pf2 = await J("window.HostomelUI.fire.pending()");
      const bd2 = await text("fireBreakdown");
      const eng2 = await J("window.HostomelUI.game().previewFire('" + shooter + "', { unitId: '" + tid + "' }, { side: 'rf', weaponId: '" + other[0] + "' })");
      const warnShown = /Огонь невозможен/.test(bd2);
      const confirmDis = await ev("document.getElementById('btnFireConfirm').disabled");
      check("смена оружия пересчитывает разбор: выбранное оружие и его шанс совпадают с previewFire", pf2 && pf2.bd && pf2.bd.weaponId === other[0] && eng2 && bd2.includes(pct(eng2.pHit)), { cur, other, weapon: pf2 && pf2.bd && pf2.bd.weaponId, bd2, eng2: eng2 && { pHit: eng2.pHit, ok: eng2.ok, reason: eng2.reason } });
      check("смена оружия: предупреждение «огонь невозможен» соответствует расчёту нового оружия", eng2 && (warnShown === !eng2.ok) && (confirmDis === !eng2.ok), { warnShown, confirmDis, engOk: eng2 && eng2.ok, reason: eng2 && eng2.reason });
    } else info("смена оружия", "у стрелка одно оружие");

    const pf4 = await J("window.HostomelUI.fire.pending()");
    if (!(pf4 && pf4.bd && pf4.bd.ok)) {
      const wok = pf4 && pf4.bd && (pf4.bd.availableWeapons || []).find((w) => w.ok);
      if (wok) { await ev("(() => { const s = document.getElementById('fireWeapon'); s.value = '" + wok.id + "'; s.dispatchEvent(new Event('change')); })()"); await sleep(300); }
    }
    const pf5 = await J("window.HostomelUI.fire.pending()");
    if (pf5 && pf5.bd && pf5.bd.ok) {
      await clickId("btnFireConfirm");
      o = await orders();
      check("«Подтвердить огонь» отдаёт приказ fire по выбранной цели", o[shooter] && o[shooter].type === "fire" && o[shooter].target.unitId === tid, o[shooter]);
    } else check("«Подтвердить огонь» отдаёт приказ fire по выбранной цели", false, { note: "нет оружия, достающего цель", bd: pf5 && pf5.bd && { reason: pf5.bd.reason, avail: pf5.bd.availableWeapons } });
  }

  // ---------- 4. Ход с огнём: журнал ----------
  await endBothAndWait();
  await ev("(() => { const d = document.getElementById('logDetails'); if (d) d.open = true; })()");
  await sleep(200);
  const logText = await text("turnLog");
  const logEvents = await J("window.HostomelUI.game().getEventLog().filter(e => e.turn === window.HostomelUI.game().getState().turn - 1).map(e => [e.type, e.unitId])");
  const hadFire = logEvents.some((e) => ["fire", "hit", "miss", "fireSkipped"].includes(e[0]));
  check("журнал хода показывает события огня", hadFire && /Огонь|Промах|Попадание|огонь не вел/.test(logText || ""), { logText, logEvents });
  const gory = /(убит|труп|кров|смерт|погиб|уничтож|разгром|истреб)/i;
  check("журнал подаёт потери сдержанно (нет слов о гибели/крови)", !gory.test(logText || ""), logText);
  const lay2 = await layout();
  info("журнал хода: размеры", lay2.log);
  check("журнал хода показывает все строки хода без прокрутки (высота не ограничена 48 px)", lay2.log && lay2.log.sh <= lay2.log.h + 1, lay2.log);
  await api.shot(IMG + "s3t_03_log.png");

  // ---------- 5. Мораль в карточке после обстрела ----------
  let moraleCard = null;
  for (let t = 0; t < 10 && !moraleCard; t++) {
    for (const side of ["rf", "zsu"]) {
      const ph = await ev("window.HostomelUI.game().getState().phase");
      if (ph === "end") break;
      if (ph === "handover") { await ev("window.HostomelUI.continueHandover()"); await sleep(200); }
      await ev("(() => { const g = window.HostomelUI.game(); const v = g.viewFor('" + side + "'); const foes = v.units.filter(u => u.side !== '" + side + "' && u.contact === 'detected'); for (const u of v.units.filter(u => u.side === '" + side + "')) { if (!foes.length) continue; const f = foes.slice().sort((a,b)=>Math.hypot(a.x-u.x,a.y-u.y)-Math.hypot(b.x-u.x,b.y-u.y))[0]; const p = g.previewFire(u.id, { unitId: f.id }, { side: '" + side + "' }); if (p && p.ok) g.planOrder({ unitId: u.id, type: 'fire', target: { unitId: f.id } }); else if (p && p.availableWeapons) { const w = p.availableWeapons.find(q => q.ok); if (w) g.planOrder({ unitId: u.id, type: 'fire', target: { unitId: f.id }, weapon: w.id }); } } return true; })()");
      await ev("window.HostomelUI.endPlanning()");
      await sleep(300);
      await waitAnim();
      await sleep(250);
    }
    let ph = await ev("window.HostomelUI.game().getState().phase");
    if (ph === "handover") { await ev("window.HostomelUI.continueHandover()"); await sleep(200); }
    const side = await ev("window.HostomelUI.ui.viewSide");
    const changed = await J("window.HostomelUI.view('" + side + "').units.filter(u => u.side === '" + side + "' && u.moraleStateCode && u.moraleStateCode !== 'steady').map(u => [u.id, u.moraleState, u.moraleStateCode, u.suppression, u.composition && u.composition.personnel && [u.composition.personnel.current, u.composition.personnel.authorized]])");
    const lost = await J("window.HostomelUI.view('" + side + "').units.filter(u => u.side === '" + side + "' && u.composition && u.composition.personnel && typeof u.composition.personnel.authorized === 'number' && u.composition.personnel.current < u.composition.personnel.authorized).map(u => [u.id, u.composition.personnel.current, u.composition.personnel.authorized])");
    if (changed.length || lost.length) {
      const id = (lost[0] || changed[0])[0];
      await ev("window.HostomelUI.select('" + id + "')");
      await sleep(250);
      const c = await text("unitCard");
      moraleCard = { id, side, changed, lost, card: c, turn: await ev("window.HostomelUI.state().turn") };
    }
    if (ph === "end") break;
  }
  info("мораль/потери", moraleCard && { id: moraleCard.id, changed: moraleCard.changed, lost: moraleCard.lost, turn: moraleCard.turn, card: moraleCard.card });
  if (moraleCard) {
    const c = moraleCard.card;
    const mine = moraleCard.changed.find((q) => q[0] === moraleCard.id);
    if (mine) check("карточка показывает изменившееся состояние морали словами и подавление", c.includes("Состояние: " + mine[1]) && /подавление \d+/.test(c), { mine, c });
    else check("карточка показывает состояние морали словами и подавление", /Состояние: (устойчив|подавлен|отходит|небоеспособен)/.test(c) && /подавление \d+/.test(c), c);
    const l = moraleCard.lost.find((q) => q[0] === moraleCard.id);
    if (l) check("карточка показывает текущий состав с потерями", c.includes("личный состав " + l[1] + " из " + l[2]), { l, c });
    await api.shot(IMG + "s3t_04_morale.png");
  } else check("за 10 ходов взаимного огня появилось изменение морали или потери", false, { turn: await ev("window.HostomelUI.state().turn") });
  await ev("(() => { const d = document.getElementById('logDetails'); if (d) d.open = true; })()");
  const logAll = await text("turnLog");
  info("журнал после боя", logAll);
  check("журнал после боя без смакования насилия", !/(убит|труп|кров|смерт|погиб|уничтож)/i.test(logAll || ""), logAll);
  const lay3 = await layout();
  info("журнал после боя: размеры", lay3.log);

  // ---------- 6. Смена оружия: цель вне дальности одного из видов ----------
  {
    const side = await ev("window.HostomelUI.ui.viewSide");
    const v = await J("window.HostomelUI.view('" + side + "')");
    const own = v.units.filter((u) => u.side === side);
    const foes = v.units.filter((u) => u.side !== side && (u.contact === "detected" || !v.fogOfWar));
    let found = null;
    for (const u of own) for (const f of foes) {
      const p = await J("window.HostomelUI.game().previewFire('" + u.id + "', { unitId: '" + f.id + "' }, { side: '" + side + "' })");
      if (!p || !p.availableWeapons || p.availableWeapons.length < 2) continue;
      const okW = p.availableWeapons.find((w) => w.ok), badW = p.availableWeapons.find((w) => !w.ok);
      if (okW && badW) { found = { u: u.id, f: [f.id, f.x, f.y], okW: okW.id, badW: badW.id, reason: badW.reason }; break; }
    }
    info("пара для смены оружия с разной дальностью", found);
    if (found) {
      if ((await ev("window.HostomelUI.game().getState().phase")) === "handover") { await ev("window.HostomelUI.continueHandover()"); await sleep(200); }
      await ev("window.HostomelUI.centerOn(" + found.f[1] + ", " + found.f[2] + ", 15)");
      await sleep(800);
      await ev("window.HostomelUI.select('" + found.u + "')");
      await clickId("btnFire");
      await clickCell(found.f[1], found.f[2]);
      const hasSel = await ev("!!document.getElementById('fireWeapon')");
      if (hasSel) {
        await ev("(() => { const s = document.getElementById('fireWeapon'); s.value = '" + found.badW + "'; s.dispatchEvent(new Event('change')); })()");
        await sleep(300);
        const badText = await text("fireBreakdown");
        const badConfirm = await ev("document.getElementById('btnFireConfirm').disabled");
        await ev("(() => { const s = document.getElementById('fireWeapon'); s.value = '" + found.okW + "'; s.dispatchEvent(new Event('change')); })()");
        await sleep(300);
        const okText = await text("fireBreakdown");
        const okConfirm = await ev("document.getElementById('btnFireConfirm').disabled");
        const pf = await J("window.HostomelUI.fire.pending()");
        check("после смены на оружие вне дальности показано предупреждение и подтверждение недоступно", /Огонь невозможен/.test(badText) && badConfirm, { badText, badConfirm });
        check("после возврата к оружию в дальности предупреждение «вне дальности» исчезает и подтверждение доступно", !/Огонь невозможен/.test(okText) && !okConfirm && pf && pf.bd && pf.bd.weaponId === found.okW && pf.bd.ok, { okText, okConfirm, weapon: pf && pf.bd && pf.bd.weaponId });
        await api.shot(IMG + "s3t_05_weapon_switch.png");
      } else check("список выбора оружия доступен при нескольких видах оружия", false, { found });
    }
  }

  const errs = api.logs.filter((l) => /EXC|error/i.test(l));
  check("нет ошибок в консоли", errs.length === 0, errs.slice(0, 5));
  const ok = res.filter((r) => r.ok).length;
  console.log("RESULT " + ok + "/" + res.length + " passed");
};
