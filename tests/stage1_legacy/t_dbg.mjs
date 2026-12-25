export default async function (api) {
  await api.goto("http://localhost:8765/index_stage1.html");
  await api.sleep(1200);
  await api.eval("window.__game.startMatch('rf');");
  console.log(await api.eval("(() => { const g = window.__game; const u = g.state.units.find(u=>u.id==='rf_pzrk'); const d = g.dijkstra(u, 4); return JSON.stringify([...d.dist.entries()].map(([k,v]) => [k%160, Math.floor(k/160), v])); })()"));
  console.log(await api.eval("window.__game.state.map.grid.slice(17,26).map(r => r.slice(56,68)).join('\\n')"));
  console.log(await api.eval("JSON.stringify(window.__game.state.terrain.types.P)"));
};
