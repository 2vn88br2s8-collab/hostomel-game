export default async function (api) {
  await api.goto("http://127.0.0.1:8765/index.html");
  await api.sleep(6000);
  console.log(JSON.stringify(await api.eval("HostomelProto.state()")));
  await api.shot("/workspace/hostomel-game/preview/otm_airport_grid.png");
  await api.eval("HostomelProto.setDebug(true); HostomelProto.centerOn(100, 55, 14)");
  await api.sleep(6000);
  console.log(JSON.stringify(await api.eval("HostomelProto.state()")));
  await api.shot("/workspace/hostomel-game/preview/otm_debug_hostomel_bucha.png");
  await api.eval("HostomelProto.centerOn(80, 60, 13)");
  await api.sleep(6000);
  await api.shot("/workspace/hostomel-game/preview/otm_debug_overview.png");
}
