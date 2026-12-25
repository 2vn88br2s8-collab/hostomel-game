
// Минимальный CDP-клиент: node tools/cdp.mjs <script.js>
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const port = Number(process.env.CDP_PORT || 9333);
const chrome = spawn("google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=" + port, "--window-size=1280,800", "--user-data-dir=" + (process.env.CDP_PROFILE || "/tmp/cdp-profile-tests") + "", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function targets() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch("http://127.0.0.1:" + port + "/json"); return await r.json(); } catch { await sleep(200); }
  }
  throw new Error("no chrome");
}
const list = await targets();
const page = list.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.onopen = r);
let id = 0;
const pending = new Map();
const logs = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Runtime.consoleAPICalled") logs.push(m.params.type + ": " + m.params.args.map((a) => a.value ?? a.description).join(" "));
  if (m.method === "Runtime.exceptionThrown") logs.push("EXC: " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
};
function send(method, params = {}) {
  return new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
}
await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

const api = {
  async goto(url) { await send("Page.navigate", { url }); await sleep(1500); },
  async eval(expr) {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    return r.result.result.value;
  },
  async shot(path) {
    const r = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path, Buffer.from(r.result.data, "base64"));
  },
  async click(x, y, button = "left", modifiers = 0) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, clickCount: 1, modifiers });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, clickCount: 1, modifiers });
    await sleep(80);
  },
  async move(x, y) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); await sleep(60); },
  sleep,
  logs,
};
try {
  // относительный путь (tests/x.mjs) раньше считался именем пакета: разрешаем его от текущего каталога
  const spec = process.argv[2];
  const mod = await import(/^[a-z]+:/i.test(spec) ? spec : pathToFileURL(path.resolve(spec)).href);
  await mod.default(api);
} catch (e) {
  console.log("SCRIPT ERROR", e);
}
console.log(logs.join("\n"));
ws.close();
chrome.kill();
process.exit(0);
