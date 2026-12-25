export default async function (api) {
  const P = "/workspace/hostomel-game/preview/";
  await api.goto("http://localhost:8765/index_stage1.html");
  await api.sleep(1200);
  const btn = await api.eval("(() => { const b = document.querySelector('[data-mode=rf]').getBoundingClientRect(); return [b.x + b.width/2, b.y + b.height/2]; })()");
  await api.click(btn[0], btn[1]);
  await api.sleep(300);
  await api.eval("window.__game.centerOn(66, 27)");
  const info = () => api.eval("(() => { const s = window.__game.state; return JSON.stringify({turn: s.turn, phase: s.phase, side: s.planningSide, units: s.units.filter(u=>u.side==='rf').map(u => u.id + '@' + u.x + ',' + u.y)}); })()");
  const tileXY = async (tx, ty) => api.eval("(() => { const s = window.__game.state; const r = document.getElementById('view').getBoundingClientRect(); return [r.left + ((" + tx + " + 0.5) * 32 - Math.round(s.cam.x)) * s.zoom, r.top + ((" + ty + " + 0.5) * 32 - Math.round(s.cam.y)) * s.zoom]; })()");
  const clickTile = async (tx, ty, mod = 0) => { const p = await tileXY(tx, ty); await api.click(p[0], p[1], "left", mod); };

  await clickTile(60, 19);
  console.log("selected", await api.eval("window.__game.state.selected && window.__game.state.selected.id"));
  let p = await tileXY(60, 22);
  await api.move(p[0], p[1]);
  await api.shot(P + "s1_path_preview.png");
  await api.click(p[0], p[1]);
  console.log("order", await api.eval("JSON.stringify(window.__game.state.orders.rf)"));
  await clickTile(61, 23, 8);
  console.log("waypoint", await api.eval("JSON.stringify(window.__game.state.orders.rf)"));

  await clickTile(72, 37);
  await api.eval("document.getElementById('btnCovert').click()");
  await clickTile(71, 36);
  console.log("covert", await api.eval("JSON.stringify(window.__game.state.orders.rf)"));
  await clickTile(66, 29);
  await api.shot(P + "s1_units_airport.png");

  await api.eval("document.getElementById('side').scrollTop = 9999");
  await api.shot(P + "s1_legend.png");
  await api.eval("document.getElementById('side').scrollTop = 0");

  await api.eval("document.getElementById('endTurn').click()");
  await api.sleep(350);
  await api.shot(P + "s1_execution.png");
  await api.sleep(4000);
  console.log("after turn1", await info());

  for (let t = 2; t <= 8; t++) {
    await api.eval("document.getElementById('endTurn').click()");
    await api.sleep(1200);
  }
  console.log("end", await info());
  console.log(await api.eval("document.getElementById('resultText').innerText + ' | ' + document.getElementById('result').style.display"));
  await api.shot(P + "s1_result.png");
};
