export default async function (api) {
  const ev = api.eval;
  const clickSel = async (sel) => { const p = await ev("(() => { const r = document.querySelector(" + JSON.stringify(sel) + ").getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; })()"); await api.click(Math.round(p[0]), Math.round(p[1])); await api.sleep(150); };
  const clickCell = async (x, y) => { const p = await ev("window.HostomelUI.screenOf(" + x + "," + y + ")"); await api.click(Math.round(p[0]), Math.round(p[1])); await api.sleep(150); };
  for (const mode of ["rf", "zsu"]) {
    await api.goto("http://127.0.0.1:8765/index.html?v=" + Date.now()); await api.sleep(3500);
    await ev("window.HostomelUI.start('" + mode + "')"); await api.sleep(400);
    if (mode === "rf") { await clickCell(68, 33); await clickCell(68, 30); } else { await ev("window.HostomelUI.centerOn(84, 30, 15)"); await api.sleep(400); await clickCell(84, 30); await clickCell(82, 31); }
    await clickSel("#endTurn");
    let shot = false;
    for (let i = 0; i < 60; i++) {
      const a = await ev("(() => ({ anim: !!window.HostomelUI.ui.animating, label: document.getElementById('turnLabel').textContent, phase: document.getElementById('phaseLabel').textContent, ph: window.HostomelUI.state().phase }))()");
      if (a.anim) { console.log(mode, JSON.stringify(a)); if (!shot && i >= 0) { await api.shot("/workspace/hostomel-game/tests/reports/img/s2_anim_mode_" + mode + ".png"); shot = true; } }
      if (shot && !a.anim) break;
      await api.sleep(40);
    }
  }
};
