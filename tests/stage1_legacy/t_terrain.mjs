export default async function (api) {
  await api.goto("http://localhost:8765/index_stage1.html");
  await api.sleep(1200);
  await api.eval("window.__game.startMatch('rf')");
  const res = await api.eval(`(() => {
    const g = window.__game, s = g.state, grid = s.map.grid;
    const out = [];
    // найти воду с мостом рядом
    const bridges = [];
    for (let y = 1; y < 119; y++) for (let x = 1; x < 159; x++) if (grid[y][x] === 'D') bridges.push([x, y]);
    const b = bridges.find(([x, y]) => grid[y][x-1] !== 'V' && grid[y][x+1] !== 'V') || bridges[0];
    out.push('bridge ' + b + ' neigh ' + [grid[b[1]][b[0]-1], grid[b[1]][b[0]+1], grid[b[1]-1][b[0]], grid[b[1]+1][b[0]]].join(''));
    // вода: проверить, что ни одна достижимая клетка не вода
    const u = s.units.find(q => q.id === 'rf_bmd');
    const foot = s.units.find(q => q.id === 'zsu_inf');
    function reach(unit, x, y, budget) {
      const save = [unit.x, unit.y, unit.move];
      unit.x = x; unit.y = y; unit.move = budget;
      const d = g.dijkstra(unit, budget);
      const cells = [...d.dist.keys()].map(k => [k % 160, Math.floor(k / 160)]);
      [unit.x, unit.y, unit.move] = save;
      return cells;
    }
    // поставить технику рядом с водой без моста
    let waterSpot = null;
    outer: for (let y = 1; y < 119; y++) for (let x = 1; x < 159; x++) {
      if (grid[y][x] === 'F' && grid[y][x+1] === 'V' && grid[y][x+2] === 'V') { waterSpot = [x, y]; break outer; }
    }
    const rv = reach(u, waterSpot[0], waterSpot[1], 16);
    out.push('vehicle near water ' + waterSpot + ' reaches water: ' + rv.some(([x, y]) => grid[y][x] === 'V'));
    const rf = reach(foot, waterSpot[0], waterSpot[1], 5);
    out.push('foot near water reaches water: ' + rf.some(([x, y]) => grid[y][x] === 'V'));
    // болото
    let marshSpot = null;
    outer2: for (let y = 1; y < 119; y++) for (let x = 1; x < 159; x++) {
      if (grid[y][x] === 'F' && (grid[y][x+1] === 'M')) { marshSpot = [x, y]; break outer2; }
    }
    const mv = reach(u, marshSpot[0], marshSpot[1], 16);
    const mf = reach(foot, marshSpot[0], marshSpot[1], 5);
    out.push('marsh ' + marshSpot + ' vehicle enters marsh: ' + mv.some(([x, y]) => grid[y][x] === 'M') + ' foot enters marsh: ' + mf.some(([x, y]) => grid[y][x] === 'M'));
    // мост: техника на клетке рядом с мостом, бюджет большой, может ли пройти на другую сторону через мост
    const bx = b[0], by = b[1];
    const veh = reach(u, bx, by, 3);
    out.push('from bridge reachable ' + veh.length + ' codes ' + [...new Set(veh.map(([x, y]) => grid[y][x]))].join(''));
    // дорога: дальность техники
    let road = null;
    outer3: for (let y = 2; y < 118; y++) for (let x = 2; x < 158; x++) if (grid[y][x] === 'R') { road = [x, y]; break outer3; }
    const rr = reach(u, road[0], road[1], 16);
    let maxd = 0;
    for (const [x, y] of rr) maxd = Math.max(maxd, Math.abs(x - road[0]) + Math.abs(y - road[1]));
    out.push('vehicle from road ' + road + ' cells ' + rr.length + ' max manhattan ' + maxd);
    const fr = reach(foot, road[0], road[1], 4);
    let maxf = 0;
    for (const [x, y] of fr) maxf = Math.max(maxf, Math.abs(x - road[0]) + Math.abs(y - road[1]));
    out.push('foot cells ' + fr.length + ' max manhattan ' + maxf);
    return out.join('\\n');
  })()`);
  console.log(res);
};
