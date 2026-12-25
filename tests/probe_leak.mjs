export default async function (api) {
  const ev = api.eval;
  await api.goto("http://127.0.0.1:8765/index.html?v=" + Date.now());
  await api.sleep(3500);
  await ev("window.HostomelUI.start('hotseat')"); await api.sleep(400);
  await ev("window.HostomelUI.endPlanning()"); await api.sleep(300);
  await ev("window.HostomelUI.continueHandover()"); await api.sleep(400);
  const r = await ev(`(() => { const H = window.HostomelUI; const parts = { html: document.documentElement.outerHTML, text: document.body.innerText, state: JSON.stringify(H.state()), ui: JSON.stringify(H.ui, (k, v) => v instanceof Map ? [...v] : (v instanceof Uint8Array ? undefined : v)) }; const out = { uiKeys: Object.keys(H.ui) }; for (const key of Object.keys(H.ui)) { try { const s = JSON.stringify(H.ui[key], (k, v) => v instanceof Map ? [...v] : v); if (s && s.includes("rf_hq")) out["ui." + key] = s.slice(0, 160); } catch (e) {} } for (const [k, v] of Object.entries(parts)) { const i = v.indexOf('rf_hq'); out[k] = i >= 0 ? v.slice(Math.max(0, i - 200), i + 200) : null; } out.viewSide = H.ui.viewSide; return out; })()`);
  console.log(JSON.stringify(r, null, 1));
};
