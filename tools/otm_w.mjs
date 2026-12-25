export default async function (api) {
  await api.goto("http://127.0.0.1:8765/index.html");
  await api.sleep(3000);
  for (let i = 0; i < 7; i++) await api.eval("document.getElementById('wnext').click()");
  console.log(await api.eval("document.getElementById('weather').innerText"));
  await api.eval("document.querySelector('#map').dispatchEvent(new MouseEvent('mouseup'))");
}
