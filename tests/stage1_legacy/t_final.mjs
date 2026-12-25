export default async function (api) {
  const P = "/workspace/hostomel-game/preview/";
  await api.goto("http://localhost:8765/index_stage1.html");
  await api.sleep(1200);
  await api.shot(P + "stage1_menu.png");
  const btn = await api.eval("(() => { const b = document.querySelector('[data-mode=hotseat]').getBoundingClientRect(); return [b.x + b.width/2, b.y + b.height/2]; })()");
  await api.click(btn[0], btn[1]);
  await api.sleep(200);
  await api.shot(P + "stage1_units_airport.png");
  const tileXY = async (tx, ty) => api.eval("(() => { const s = window.__game.state; const r = document.getElementById('view').getBoundingClientRect(); return [r.left + ((" + tx + " + 0.5) * 32 - Math.round(s.cam.x)) * s.zoom, r.top + ((" + ty + " + 0.5) * 32 - Math.round(s.cam.y)) * s.zoom]; })()");
  let p = await tileXY(60, 19);
  await api.click(p[0], p[1]);
  p = await tileXY(62, 22);
  await api.move(p[0], p[1]);
  await api.shot(P + "stage1_path_preview.png");
  await api.click(p[0], p[1]);
  console.log("order", await api.eval("JSON.stringify(window.__game.state.orders.rf)"));
  await api.eval("document.getElementById('endTurn').click()");
  await api.sleep(200);
  await api.shot(P + "stage1_handover.png");
  await api.eval("document.getElementById('handoverNext').click()");
  await api.eval("window.__game.centerOn(94, 38)");
  await api.eval("window.__game.order('zsu_inf', 94, 40, false)");
  await api.eval("window.__game.select('zsu_inf')");
  await api.sleep(100);
  await api.shot(P + "stage1_zsu_defenders.png");
  await api.eval("document.getElementById('side').scrollTop = 9999");
  await api.shot(P + "stage1_legend.png");
  await api.eval("document.getElementById('side').scrollTop = 0");
  await api.eval("document.getElementById('endTurn').click()");
  await api.sleep(300);
  await api.shot(P + "stage1_execution.png");
  await api.sleep(3500);
  console.log("turn", await api.eval("window.__game.state.turn + ' ' + window.__game.state.phase + ' ' + JSON.stringify(window.__game.state.units.filter(u=>['rf_pzrk','zsu_inf'].includes(u.id)).map(u=>u.id+':'+u.x+','+u.y))"));

  // доиграть до конца, двигая оборону к полосе
  for (let t = 2; t <= 8; t++) {
    await api.eval("document.getElementById('handoverNext').click()");
    await api.eval("document.getElementById('endTurn').click()");
    await api.eval("document.getElementById('handoverNext').click()");
    // ЗСУ: вести пехоту и разведку к полосе
    await api.eval(`(() => {
      const g = window.__game, s = g.state;
      for (const id of ['zsu_inf', 'zsu_recon', 'zsu_ptrk']) {
        const u = s.units.find(q => q.id === id);
        const d = g.dijkstra(u, u.move);
        let best = null, bd = Infinity;
        for (const [k] of d.dist) {
          const x = k % 160, y = Math.floor(k / 160);
          const dd = Math.hypot(x - 66, y - 28);
          if (dd < bd) { bd = dd; best = [x, y]; }
        }
        if (best) g.order(id, best[0], best[1], false);
      }
    })()`);
    await api.eval("document.getElementById('endTurn').click()");
    await api.sleep(2500);
  }
  console.log("end", await api.eval("window.__game.state.turn + ' ' + window.__game.state.phase + ' | ' + document.getElementById('resultText').innerText"));
  console.log(await api.eval("JSON.stringify(window.__game.state.units.map(u => u.id + '@' + u.x + ',' + u.y + ':' + window.__game.state.map.grid[u.y][u.x]))"));
  await api.shot(P + "stage1_result.png");

  await api.goto("http://localhost:8765/tools/symtest.html");
  await api.sleep(500);
  await api.shot(P + "stage1_symbols.png");
};
