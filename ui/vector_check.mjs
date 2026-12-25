export default async function (api) {
  await api.goto("http://127.0.0.1:8811/ui/symbols_gallery.html");
  await api.sleep(800);
  const h = await api.eval("document.documentElement.scrollHeight");
  console.log("ready", await api.eval("window.GalleryReady === true"), "svg", await api.eval("document.querySelectorAll('svg').length"), "h", h);
  const step = 800;
  let i = 0;
  for (let y = 0; y < h; y += step, i++) {
    const yy = Math.min(y, Math.max(0, h - step));
    await api.eval("window.scrollTo(0," + yy + ")");
    await api.sleep(300);
    const real = await api.eval("window.scrollY");
    await api.shot("/tmp/gal_slice_" + i + ".png");
    console.log("slice", i, "want", yy, "real", real);
    if (yy + step >= h) break;
  }

  await api.goto("http://127.0.0.1:8811/index.html");
  await api.sleep(3000);
  await api.eval("HostomelProto.centerOn(84, 33, 15)");
  await api.sleep(7000);
  console.log(JSON.stringify(await api.eval("HostomelProto.state()")));
  console.log("errors", JSON.stringify(api.logs));
  await api.shot("/workspace/hostomel-game/preview/otm_vector_units.png");
  await api.goto("http://127.0.0.1:8811/index_stage1.html");
  await api.sleep(2500);
  console.log("stage1 legacy symbols", await api.eval("typeof UnitSymbols + ' vector:' + typeof VectorSymbols"));
}
