export default async function (api) {
  await api.goto("http://127.0.0.1:8765/index.html?v=" + Date.now());
  await api.sleep(3500);
  await api.eval("window.HostomelUI.start('hotseat')");
  await api.sleep(400);
  console.log("view orders", await api.eval("JSON.stringify(window.HostomelUI.state().orders)"));
  console.log("game state orders", await api.eval("JSON.stringify(window.HostomelUI.game().getState().orders)"));
};
