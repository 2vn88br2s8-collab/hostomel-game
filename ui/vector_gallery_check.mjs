export default async function (api) {
  await api.goto("http://127.0.0.1:8811/ui/symbols_gallery.html");
  await api.sleep(800);
  const h = await api.eval("document.documentElement.scrollHeight");
  // уменьшаем страницу так, чтобы вся галерея попала в кадр 1280×800
  const k = Math.min(1, 790 / h);
  await api.eval("document.body.style.zoom='" + k + "'; window.scrollTo(0,0);");
  await api.sleep(500);
  console.log("ready", await api.eval("window.GalleryReady === true"), "svg", await api.eval("document.querySelectorAll('svg').length"), "h", h, "zoom", k);
  await api.shot("/workspace/hostomel-game/preview/vector_symbols_gallery.png");
  // крупный фрагмент верхней части в масштабе 1:1 для проверки
  await api.eval("document.body.style.zoom='1'");
  await api.sleep(300);
  await api.shot("/tmp/gallery_top.png");
  await api.eval("window.scrollTo(0, 1000)");
  await api.sleep(300);
  await api.shot("/tmp/gallery_mid.png");
  await api.eval("window.scrollTo(0, 99999)");
  await api.sleep(300);
  await api.shot("/tmp/gallery_bottom.png");
}
