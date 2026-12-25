export default async function (api) {
  const ev = api.eval;
  const clickSel = async (sel) => { const p = await ev("(() => { const r = document.querySelector(" + JSON.stringify(sel) + ").getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; })()"); await api.click(Math.round(p[0]), Math.round(p[1])); await api.sleep(150); };
  const clickCell = async (x, y) => { const p = await ev("window.HostomelUI.screenOf(" + x + "," + y + ")"); await api.click(Math.round(p[0]), Math.round(p[1])); await api.sleep(150); };
  await api.goto("http://127.0.0.1:8765/index.html?v=" + Date.now()); await api.sleep(3500);
  await ev("window.HostomelUI.start('hotseat')"); await api.sleep(400);
  await clickCell(68, 33); await clickCell(68, 30);
  await clickSel("#endTurn"); await api.sleep(300);
  await clickSel("#handoverNext"); await api.sleep(300);
  await ev("window.HostomelUI.centerOn(84, 30, 15)"); await api.sleep(400);
  await clickCell(84, 30); await clickCell(82, 31);
  await clickSel("#endTurn");
  for (let i = 0; i < 40; i++) {
    const a = await ev("(() => ({ anim: !!window.HostomelUI.ui.animating, label: document.getElementById('turnLabel').textContent, phase: document.getElementById('phaseLabel').textContent, ho: getComputedStyle(document.getElementById('handover')).display }))()");
    if (a.anim) { console.log("anim", i, JSON.stringify(a)); await api.shot("/workspace/hostomel-game/tests/reports/img/s2_anim_" + String(i).padStart(2, "0") + ".png"); }
    await api.sleep(30);
  }
};
