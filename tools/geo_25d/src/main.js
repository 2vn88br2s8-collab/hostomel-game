/**
 * main.js — FragO Geo 2.5D v0.1 application bootstrap.
 * Connects offline FMAP v0.1 loader, Three.js 2.5D render layers, Nakaz 140 tactical symbols,
 * camera controls, and tactical HUD.
 */

import { loadFmapUrl, loadFmapFile } from "./map/MapLoader.js";
import { createScene } from "./renderer/Scene.js";
import { createCamera } from "./renderer/Camera.js";
import { createTerrain } from "./renderer/Terrain.js";
import { createBuildings } from "./renderer/Buildings.js";
import { createVegetation } from "./renderer/Vegetation.js";
import { createHexGrid } from "./renderer/HexGrid.js";
import { createUnitSymbols } from "./tactical/UnitSymbols.js";
import { createCameraControls } from "./controls/CameraControls.js";
import { renderOrder140Svg } from "../../symbol_builder/order140_svg.js";

const MAP_URLS = {
  north_theater: "./data/north_theater.fmap",
  hostomel: "./data/hostomel.fmap",
};

const viewport = document.getElementById("viewport");
const statusEl = document.getElementById("status-text");
const fpsEl = document.getElementById("fps-badge");
const inspectorEl = document.getElementById("inspector-body");
const hoverBarEl = document.getElementById("hover-bar");

const exagSlider = document.getElementById("exag-slider");
const exagValEl = document.getElementById("exag-val");
const chkHex = document.getElementById("chk-hex");
const chkBuildings = document.getElementById("chk-buildings");
const chkVeg = document.getElementById("chk-veg");
const chkSymbols = document.getElementById("chk-symbols");

const sceneCtx = createScene(viewport);
const camCtrl = createCamera((viewport.clientWidth || window.innerWidth) / Math.max(1, viewport.clientHeight || window.innerHeight));

let current = null; // { key, world, terrain, buildings, vegetation, hexGrid, symbols, exag }

function disposeCurrent() {
  if (!current) return;
  sceneCtx.worldRoot.clear();
  current.terrain?.dispose();
  current.buildings?.dispose();
  current.vegetation?.dispose();
  current.hexGrid?.dispose();
  current.symbols?.dispose();
  current = null;
}

function setActiveButton(selector, attr, val) {
  document.querySelectorAll(selector).forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute(attr) === val);
  });
}

function updateInspectorDefault(world) {
  const m = world.fmap.meta;
  const d = world.fmap.dem;
  const v = world.fmap.vectors || {};
  const stats = world.isStrategic
    ? `
      <div class="kv"><span>Охват</span><strong>${(world.widthM / 1000).toFixed(0)} × ${(world.heightM / 1000).toFixed(0)} км</strong></div>
      <div class="kv"><span>Рельеф DEM</span><strong>${d.minM}…${d.maxM} м (z=${d.zoom})</strong></div>
      <div class="kv"><span>Секторы / полосы</span><strong>${world.fmap.campaign?.sectors?.length || 0} / ${world.fmap.campaign?.lanes?.length || 0}</strong></div>
      <div class="kv"><span>Реки / дороги</span><strong>${(v.rivers?.length || 0) + (v.lakes?.length || 0)} / ${v.roads?.length || 0}</strong></div>
      <div class="kv"><span>Нас. пункты</span><strong>${world.fmap.campaign?.landmarks?.length || 0}</strong></div>
      <div class="hint">Кликните по сектору для подробностей или дважды кликните по <b>Гостомелю</b> для перехода на тактический уровень.</div>
    `
    : `
      <div class="kv"><span>Охват</span><strong>${(world.widthM / 1000).toFixed(1)} × ${(world.heightM / 1000).toFixed(1)} км</strong></div>
      <div class="kv"><span>Рельеф DEM</span><strong>${d.minM}…${d.maxM} м (z=${d.zoom})</strong></div>
      <div class="kv"><span>Гексы FragO</span><strong>${world.fmap.hexGrid.cols} × ${world.fmap.hexGrid.rows} (100 м)</strong></div>
      <div class="kv"><span>Здания OSM</span><strong>${(v.buildings?.length || 0).toLocaleString("ru-RU")}</strong></div>
      <div class="kv"><span>Леса / дороги</span><strong>${v.forests?.length || 0} / ${v.roads?.length || 0}</strong></div>
      <div class="kv"><span>Подразделения</span><strong>${world.fmap.scenario?.units?.length || 0} (Наказ № 140)</strong></div>
      <div class="hint">Кликните по гексу или знаку подразделения для инспекции координат и высоты.</div>
    `;

  inspectorEl.innerHTML = `
    <div class="insp-title">${m.name}</div>
    <div class="insp-sub">FMAP v${world.fmap.version} · ${m.level === "strategic" ? "Стратегический ТВД" : "Тактический сектор"}</div>
    ${stats}
  `;
}

function showSymbolInspector(meta) {
  if (!current) return;
  const world = current.world;
  if (meta.pickType === "unit") {
    const u = meta.unit;
    const [mx, my] = world.hexCenterM(u.x, u.y);
    const elev = world.sampleElevationM(mx, my);
    const [lat, lon] = world.mToLatLng(mx, my);
    const code = world.getHexTerrainCode(u.x, u.y);
    const svg = renderOrder140Svg(meta.spec, { size: 96, strokeWidth: 2.5 });
    inspectorEl.innerHTML = `
      <div class="insp-sym">${svg}</div>
      <div class="insp-title">${u.name}</div>
      <div class="insp-sub">Сторона: ${u.side === "zsu" ? "ЗСУ (Дружній)" : "РФ (Ворожий)"} · Тип: ${u.type}</div>
      <div class="kv"><span>Гекс FragO</span><strong>(${u.x}, ${u.y})</strong></div>
      <div class="kv"><span>Высота DEM</span><strong>${elev.toFixed(1)} м</strong></div>
      <div class="kv"><span>Местность</span><strong>${world.getHexTerrainName(code)}</strong></div>
      <div class="kv"><span>Координаты</span><strong>${lat.toFixed(5)}°N, ${lon.toFixed(5)}°E</strong></div>
    `;
  } else if (meta.pickType === "sector") {
    const s = meta.sector;
    const elev = world.sampleElevationM(s.centerM[0], s.centerM[1]);
    const svg = renderOrder140Svg(meta.spec, { size: 96, strokeWidth: 2.5 });
    const ownerLabel = s.owner === "zsu" ? "ЗСУ" : s.owner === "rf" ? "РФ" : "Оспаривается (бой)";
    inspectorEl.innerHTML = `
      <div class="insp-sym">${svg}</div>
      <div class="insp-title">${s.name}</div>
      <div class="insp-sub">${s.oblast} · Контроль: ${ownerLabel}</div>
      <div class="kv"><span>Полоса / эшелон</span><strong>${s.lane} / эш. ${s.tier}</strong></div>
      <div class="kv"><span>Высота центра</span><strong>${elev.toFixed(0)} м</strong></div>
      <div class="kv"><span>Местность</span><strong>${s.terrainTag}</strong></div>
      <div class="kv"><span>Разведка</span><strong>${s.enemyStrengthEst}</strong></div>
      ${s.linkedScenario === "hostomel" ? '<button id="btn-dive-hostomel" class="dive-btn">Открыть тактический Гостомель →</button>' : ""}
    `;
    const diveBtn = document.getElementById("btn-dive-hostomel");
    if (diveBtn) diveBtn.addEventListener("click", () => loadMapByKey("hostomel"));
  }
}

function showTerrainInspector(point) {
  if (!current) return;
  const world = current.world;
  const [mx, my] = world.worldToM(point.x, point.z);
  const elev = world.sampleElevationM(mx, my);
  const [lat, lon] = world.mToLatLng(mx, my);

  if (!world.isStrategic) {
    const hex = world.mToHex(mx, my);
    current.hexGrid.setSelectedHex(hex);
    current.symbols.setSelected(null);
    if (!hex) return;
    const code = world.getHexTerrainCode(hex[0], hex[1]);
    const unitHere = (world.fmap.scenario?.units || []).find((u) => u.x === hex[0] && u.y === hex[1]);
    inspectorEl.innerHTML = `
      <div class="insp-title">Гекс (${hex[0]}, ${hex[1]})</div>
      <div class="insp-sub">Совместимо с engine/hex.js (odd-q, 100 м)</div>
      <div class="kv"><span>Высота DEM</span><strong>${elev.toFixed(1)} м</strong></div>
      <div class="kv"><span>Местность</span><strong>${world.getHexTerrainName(code)} [${code}]</strong></div>
      <div class="kv"><span>Координаты</span><strong>${lat.toFixed(5)}°N, ${lon.toFixed(5)}°E</strong></div>
      <div class="kv"><span>Подразделение</span><strong>${unitHere ? unitHere.name : "Нет"}</strong></div>
    `;
  } else {
    current.symbols.setSelected(null);
    inspectorEl.innerHTML = `
      <div class="insp-title">Точка на ТВД</div>
      <div class="insp-sub">Северный театр военных действий</div>
      <div class="kv"><span>Высота DEM</span><strong>${elev.toFixed(1)} м</strong></div>
      <div class="kv"><span>Координаты</span><strong>${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E</strong></div>
      <div class="kv"><span>От СЗ угла</span><strong>${(mx / 1000).toFixed(1)} км В, ${(my / 1000).toFixed(1)} км Ю</strong></div>
    `;
  }
}

function mountWorld(key, world) {
  disposeCurrent();

  const terrain = createTerrain(world);
  const buildings = createBuildings(world);
  const vegetation = createVegetation(world);
  const hexGrid = createHexGrid(world);
  const symbols = createUnitSymbols(world);

  sceneCtx.worldRoot.add(terrain.group);
  sceneCtx.worldRoot.add(buildings.group);
  sceneCtx.worldRoot.add(vegetation.group);
  sceneCtx.worldRoot.add(hexGrid.group);
  sceneCtx.worldRoot.add(symbols.group);

  // Sync lighting tint with new terrain material
  sceneCtx.setLightingMode(sceneCtx.getLightingMode(), terrain.material);

  // Configure UI controls for this map scale
  exagSlider.min = world.isStrategic ? "10" : "1";
  exagSlider.max = world.isStrategic ? "80" : "10";
  exagSlider.step = world.isStrategic ? "2" : "0.2";
  exagSlider.value = String(world.defaultExag);
  exagValEl.textContent = world.defaultExag.toFixed(1) + "×";

  hexGrid.group.visible = chkHex.checked && hexGrid.hasGrid;
  buildings.group.visible = chkBuildings.checked && buildings.count > 0;
  vegetation.group.visible = chkVeg.checked && vegetation.count > 0;
  symbols.group.visible = chkSymbols.checked;

  chkHex.disabled = !hexGrid.hasGrid;
  chkBuildings.disabled = buildings.count === 0;
  chkVeg.disabled = vegetation.count === 0;

  // Set default oblique 2.5D camera framing
  if (world.isStrategic) {
    camCtrl.setPreset({ target: [0, 0, 4], distance: 215, pitch: 0.84, yaw: -0.06 });
  } else {
    // Frame Antonov Airfield + Hostomel + Irpin river nicely in 2.5D
    camCtrl.setPreset({ target: [-4, 0, -14], distance: 125, pitch: 0.72, yaw: 0.16 });
  }

  controls.setMapBounds(world.worldWidth, world.worldDepth);
  symbols.updateScale(camCtrl.state.distance);

  current = { key, world, terrain, buildings, vegetation, hexGrid, symbols, exag: world.defaultExag };
  setActiveButton("[data-map]", "data-map", key);
  updateInspectorDefault(world);
  statusEl.textContent = `Загружен ${world.id}.fmap (${world.fmap.dem.cols}×${world.fmap.dem.rows} DEM, офлайн)`;

  // Expose minimal debug handle for automated verification
  window.__FRAGO_GEO__ = {
    key,
    world,
    camCtrl,
    loadMapByKey,
    setLightingMode: (m) => {
      sceneCtx.setLightingMode(m, current?.terrain?.material);
      setActiveButton("[data-light]", "data-light", m);
    },
  };
}

async function loadMapByKey(key) {
  const url = MAP_URLS[key];
  if (!url) return;
  statusEl.textContent = `Загрузка ${key}.fmap…`;
  try {
    const world = await loadFmapUrl(url);
    mountWorld(key, world);
  } catch (err) {
    console.error(err);
    statusEl.textContent = "Ошибка загрузки FMAP: " + err.message;
  }
}

const controls = createCameraControls(sceneCtx.renderer.domElement, camCtrl, {
  getTerrainMesh: () => current?.terrain?.mesh,
  getPickables: () => (current?.symbols?.group.visible ? current.symbols.pickables : []),
  onHover(res) {
    if (!current || !res) {
      current?.hexGrid?.setHoveredHex(null);
      return;
    }
    if (res.kind === "terrain") {
      const [mx, my] = current.world.worldToM(res.point.x, res.point.z);
      const elev = current.world.sampleElevationM(mx, my);
      const [lat, lon] = current.world.mToLatLng(mx, my);
      if (!current.world.isStrategic) {
        const hex = current.world.mToHex(mx, my);
        current.hexGrid.setHoveredHex(hex);
        const code = hex ? current.world.getHexTerrainCode(hex[0], hex[1]) : null;
        hoverBarEl.textContent = hex
          ? `Гекс (${hex[0]}, ${hex[1]}) · ${elev.toFixed(1)} м · ${current.world.getHexTerrainName(code)} · ${lat.toFixed(4)}°N ${lon.toFixed(4)}°E`
          : `${elev.toFixed(1)} м · ${lat.toFixed(4)}°N ${lon.toFixed(4)}°E`;
      } else {
        hoverBarEl.textContent = `ТВД Север · ${elev.toFixed(0)} м · ${lat.toFixed(3)}°N ${lon.toFixed(3)}°E`;
      }
    } else if (res.kind === "symbol" && res.meta) {
      const name = res.meta.unit?.name || res.meta.sector?.name || "";
      hoverBarEl.textContent = `Знак № 140: ${name}`;
    }
  },
  onSelect(res) {
    if (!current || !res) return;
    if (res.kind === "symbol" && res.meta) {
      current.symbols.setSelected(res.meta);
      if (res.meta.hex) current.hexGrid.setSelectedHex(res.meta.hex);
      showSymbolInspector(res.meta);
    } else if (res.kind === "terrain") {
      showTerrainInspector(res.point);
    }
  },
  onDoubleClick(res) {
    if (!current || !res) return;
    if (res.kind === "symbol" && res.meta?.pickType === "sector" && res.meta.sector?.linkedScenario === "hostomel") {
      loadMapByKey("hostomel");
    }
  },
});

// Wire UI events
document.querySelectorAll("[data-map]").forEach((btn) => {
  btn.addEventListener("click", () => loadMapByKey(btn.getAttribute("data-map")));
});

document.querySelectorAll("[data-light]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const mode = btn.getAttribute("data-light");
    sceneCtx.setLightingMode(mode, current?.terrain?.material);
    setActiveButton("[data-light]", "data-light", mode);
  });
});

exagSlider.addEventListener("input", () => {
  if (!current) return;
  const val = parseFloat(exagSlider.value);
  current.exag = val;
  exagValEl.textContent = val.toFixed(1) + "×";
  current.terrain.applyExaggeration(val);
  current.buildings.updateExaggeration(val);
  current.vegetation.updateExaggeration(val);
  current.hexGrid.updateExaggeration(val);
  current.symbols.reposition(val);
});

chkHex.addEventListener("change", () => { if (current) current.hexGrid.group.visible = chkHex.checked && current.hexGrid.hasGrid; });
chkBuildings.addEventListener("change", () => { if (current) current.buildings.group.visible = chkBuildings.checked; });
chkVeg.addEventListener("change", () => { if (current) current.vegetation.group.visible = chkVeg.checked; });
chkSymbols.addEventListener("change", () => { if (current) current.symbols.group.visible = chkSymbols.checked; });

document.getElementById("btn-cam-oblique").addEventListener("click", () => {
  if (!current) return;
  if (current.world.isStrategic) camCtrl.setPreset({ target: [0, 0, 4], distance: 215, pitch: 0.84, yaw: -0.06 });
  else camCtrl.setPreset({ target: [-4, 0, -14], distance: 125, pitch: 0.72, yaw: 0.16 });
});
document.getElementById("btn-cam-top").addEventListener("click", () => {
  if (!current) return;
  camCtrl.setPreset({ target: [0, 0, 0], distance: current.world.isStrategic ? 250 : 175, pitch: 1.47, yaw: 0 });
});
document.getElementById("btn-cam-focus").addEventListener("click", () => {
  if (!current) return;
  if (current.world.isStrategic) {
    // Focus Kyiv - Hostomel - Irpin corridor
    const [wx, , wz] = current.world.mToWorld(
      (30.25 - current.world.fmap.bounds.west) * current.world.fmap.projection.geoKx,
      (current.world.fmap.bounds.north - 50.56) * current.world.fmap.projection.geoKy
    );
    camCtrl.setPreset({ target: [wx, 0, wz], distance: 92, pitch: 0.66, yaw: 0.18 });
  } else {
    // Focus Antonov Airfield (hex 72, 25)
    const [mx, my] = current.world.hexCenterM(84, 30);
    const [wx, , wz] = current.world.mToWorld(mx, my);
    camCtrl.setPreset({ target: [wx, 0, wz], distance: 66, pitch: 0.62, yaw: 0.28 });
  }
});

document.getElementById("fmap-file").addEventListener("change", async (ev) => {
  const file = ev.target.files?.[0];
  if (!file) return;
  try {
    const world = await loadFmapFile(file);
    mountWorld(world.id, world);
  } catch (err) {
    statusEl.textContent = "Ошибка файла FMAP: " + err.message;
  }
});

window.addEventListener("resize", () => sceneCtx.resize(camCtrl.camera));

// Render loop
let lastTs = performance.now();
let frames = 0;
let fpsAcc = 0;

function animate(ts) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;
  controls.tick(dt);
  if (current) {
    current.symbols.updateScale(camCtrl.state.distance);
  }
  sceneCtx.renderer.render(sceneCtx.scene, camCtrl.camera);

  frames++;
  fpsAcc += dt;
  if (fpsAcc >= 0.5) {
    fpsEl.textContent = Math.round(frames / fpsAcc) + " FPS";
    frames = 0;
    fpsAcc = 0;
  }
}
requestAnimationFrame(animate);

// Boot initial map from query string (?map=hostomel or ?map=north_theater)
const params = new URLSearchParams(window.location.search);
const initialMap = params.get("map") === "hostomel" ? "hostomel" : "north_theater";
loadMapByKey(initialMap);
