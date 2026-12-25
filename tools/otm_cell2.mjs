export default async function (api) {
  await api.goto("http://127.0.0.1:8765/index.html");
  await api.sleep(4000);
  const info = await api.eval(`(() => {
    for (let r = 0; r < 120; r++) for (let c = 0; c < 160; c++) {
      const cell = HostomelProto.cell(c, r);
      if (cell && cell.vehicle.mode === 'offroad' && cell.vehicle.passable && cell.legacy === 'F') {
        HostomelProto.centerOn(c, r, 15);
        const a = HostomelProto.corner(c, r), b = HostomelProto.corner(c + 1, r + 1);
        return { c, r, x: (a[0]+b[0])/2, y: (a[1]+b[1])/2 };
      }
    }
  })()`);
  await api.sleep(400);
  await api.click(Math.round(info.x), Math.round(info.y));
  console.log(info.c, info.r, await api.eval("document.getElementById('info').innerText"));
  console.log(await api.eval("document.getElementById('legendGround').textContent"));
}
