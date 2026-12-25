export default async function (api) {
  const P = "/workspace/hostomel-game/preview/";
  await api.goto("http://localhost:8765/index_stage1.html");
  await api.sleep(1200);
  const btn = await api.eval("(() => { const b = document.querySelector('[data-mode=hotseat]').getBoundingClientRect(); return [b.x + b.width/2, b.y + b.height/2]; })()");
  await api.click(btn[0], btn[1]);
  await api.eval("window.__game.centerOn(66, 27)");
  console.log("hs start", await api.eval("window.__game.state.planningSide + ' ' + window.__game.state.mode"));
  await api.eval("window.__game.order('rf_pzrk', 60, 21, false)");
  await api.eval("document.getElementById('endTurn').click()");
  console.log("handover", await api.eval("window.__game.state.phase + ' | ' + document.getElementById('handover').style.display + ' | ' + document.getElementById('handoverText').textContent"));
  await api.shot(P + "s1_handover.png");
  await api.eval("document.getElementById('handoverNext').click()");
  console.log("second", await api.eval("window.__game.state.planningSide + ' rf orders stored ' + JSON.stringify(window.__game.state.orders.rf)"));
  await api.eval("window.__game.centerOn(92, 38)");
  await api.eval("window.__game.order('zsu_recon', 84, 32, true)");
  console.log("zsu order", await api.eval("JSON.stringify(window.__game.state.orders.zsu)"));
  await api.shot(P + "s1_zsu_plan.png");
  await api.eval("document.getElementById('endTurn').click()");
  await api.sleep(3000);
  console.log("after hs turn", await api.eval("JSON.stringify({turn: window.__game.state.turn, phase: window.__game.state.phase, pos: window.__game.state.units.filter(u=>['rf_pzrk','zsu_recon'].includes(u.id)).map(u=>u.id+':'+u.x+','+u.y), ho: document.getElementById('handoverText').textContent})"));
  await api.shot(P + "s1_handover_after_turn.png");

  const pos = (ids) => api.eval("JSON.stringify(window.__game.state.units.filter(u=>" + JSON.stringify(ids) + ".includes(u.id)).map(u=>u.id+':'+u.x+','+u.y)) + ' log=' + JSON.stringify(window.__game.state.log.slice(-1))");
  await api.goto("http://localhost:8765/index_stage1.html");
  await api.sleep(1000);
  await api.eval("window.__game.startMatch('rf')");
  await api.eval("(() => { const s = window.__game.state; const a = s.units.find(u => u.id === 'rf_pzrk'); const b = s.units.find(u => u.id === 'rf_dsh1'); a.x = 60; a.y = 19; b.x = 62; b.y = 19; s.orders.rf[a.id] = { type: 'move', covert: false, path: [[61, 19]], cost: 1 }; s.orders.rf[b.id] = { type: 'move', covert: false, path: [[61, 19]], cost: 1 }; })()");
  await api.eval("window.__game.endPlanning()");
  await api.sleep(1500);
  console.log("same tile", await pos(["rf_pzrk", "rf_dsh1"]));

  await api.eval("(() => { const s = window.__game.state; const a = s.units.find(u => u.id === 'rf_pzrk'); const b = s.units.find(u => u.id === 'rf_dsh1'); a.x = 60; a.y = 19; b.x = 61; b.y = 19; s.orders.rf = {}; s.orders.rf[a.id] = { type: 'move', covert: false, path: [[61, 19]], cost: 1 }; })()");
  await api.eval("window.__game.endPlanning()");
  await api.sleep(1500);
  console.log("occupied", await pos(["rf_pzrk", "rf_dsh1"]));

  await api.eval("(() => { const s = window.__game.state; const a = s.units.find(u => u.id === 'rf_pzrk'); const b = s.units.find(u => u.id === 'rf_dsh1'); a.x = 60; a.y = 19; b.x = 61; b.y = 19; s.orders.rf = {}; s.orders.rf[a.id] = { type: 'move', covert: false, path: [[61, 19]], cost: 1 }; s.orders.rf[b.id] = { type: 'move', covert: false, path: [[60, 19]], cost: 1 }; })()");
  await api.eval("window.__game.endPlanning()");
  await api.sleep(1500);
  console.log("swap", await pos(["rf_pzrk", "rf_dsh1"]));

  // следование: b уходит, a входит в его клетку
  await api.eval("(() => { const s = window.__game.state; const a = s.units.find(u => u.id === 'rf_pzrk'); const b = s.units.find(u => u.id === 'rf_dsh1'); a.x = 60; a.y = 19; b.x = 61; b.y = 19; s.orders.rf = {}; s.orders.rf[a.id] = { type: 'move', covert: false, path: [[61, 19]], cost: 1 }; s.orders.rf[b.id] = { type: 'move', covert: false, path: [[62, 19]], cost: 1 }; })()");
  await api.eval("window.__game.endPlanning()");
  await api.sleep(1500);
  console.log("follow", await pos(["rf_pzrk", "rf_dsh1"]));

  // местность вокруг воды/моста
  console.log(await api.eval("(() => { const g = window.__game.state.map.grid; const out=[]; for (let y=0;y<120;y++) for (let x=0;x<160;x++) if (g[y][x]==='D') out.push([x,y]); return JSON.stringify(out.slice(0,80)); })()"));
};
