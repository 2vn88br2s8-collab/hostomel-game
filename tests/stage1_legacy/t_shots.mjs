export default async function (api) {
  const P = "/workspace/hostomel-game/preview/";
  await api.goto("http://localhost:8765/index_stage1.html");
  await api.sleep(1200);
  await api.eval("window.__game.startMatch('rf')");
  await api.sleep(200);
  await api.shot(P + "stage1_units_airport.png");
  await api.eval("window.__game.order('rf_bmd', 74, 33, false)");
  await api.eval("window.__game.select('rf_bmd')");
  await api.eval("document.getElementById('endTurn').click()");
  await api.sleep(180);
  console.log(await api.eval("window.__game.state.phase"));
  await api.shot(P + "stage1_execution.png");
  await api.sleep(2500);
  console.log(await api.eval("window.__game.state.units.find(u=>u.id==='rf_bmd').x + ',' + window.__game.state.units.find(u=>u.id==='rf_bmd').y + ' turn ' + window.__game.state.turn"));
  // отмена
  await api.eval("window.__game.order('rf_pzrk', 60, 21, false)");
  const before = await api.eval("Object.keys(window.__game.state.orders.rf).length");
  await api.eval("window.__game.select('rf_pzrk'); document.getElementById('btnCancel').click()");
  const after = await api.eval("Object.keys(window.__game.state.orders.rf).length");
  console.log("cancel", before, after);
  // waypoint
  await api.eval("window.__game.order('rf_hq', 64, 24, false)");
  await api.eval("window.__game.state.selected = window.__game.state.units.find(u=>u.id==='rf_hq'); window.__game.setDestination(window.__game.state.selected, 65, 25, true)");
  console.log("wp", await api.eval("JSON.stringify(window.__game.state.orders.rf.rf_hq)"));
};
