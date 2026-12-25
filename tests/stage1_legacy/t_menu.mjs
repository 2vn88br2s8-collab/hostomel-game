export default async function (api) {
  await api.goto("http://localhost:8765/index_stage1.html");
  await api.sleep(1500);
  console.log(await api.eval("'menu=' + document.getElementById('menu').style.display + ' game=' + !!window.__game"));
  await api.shot("/workspace/hostomel-game/preview/s1_menu.png");
  await api.eval("window.__game.startMatch('rf')");
  await api.sleep(500);
  await api.shot("/workspace/hostomel-game/preview/s1_start_rf.png");
};
