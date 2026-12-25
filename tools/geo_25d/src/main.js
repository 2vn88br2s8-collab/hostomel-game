/**
 * main.js — FragO Geo 2.5D v0.1 application bootstrap.
 * Connects offline FMAP v0.1 loader, Three.js 2.5D render layers, Nakaz 140 tactical symbols,
 * multi-touch camera controls, collapsible HUD panels, and 5 km / 100 m hex inspection.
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

const panelLeft = document.getElementById("panel-left");
const panelRight = document.getElementById("panel-right");
const btnToggleLayers = document.getElementById("btn-toggle-layers");
const btnToggleInspector = document.getElementById("btn-toggle-inspector");
const btnCloseLayers = document.getElementById("btn-close-layers");
const btnCloseInspector = document.getElementById("btn-close-inspector");

const exagSlider = document.getElementById("exag-slider");
const exagValEl = document.getElementById("exag-val");
const chkHex = document.getElementById("chk-hex");
const chkHexLabel = document.getElementById("chk-hex-label");
const chkBuildings = document.getElementById("chk-buildings");
const chkVeg = document.getElementById("chk-veg");
const chkSymbols = document.getElementById("chk-symbols");

const isMobileViewport = () => window.innerWidth <= 760;

function setPanelOpen(which, open) {
  const panel = which === "left" ? panelLeft : panelRight;
  const toggleBtn = which === "left" ? btnToggleLayers : btnToggleInspector;
  if (!panel || !toggleBtn) return;

  if (open && isMobileViewport()) {
    const otherPanel = which === "left" ? panelRight : panelLeft;
    const otherBtn = which === "left" ? btnToggleInspector : btnToggleLayers;
    otherPanel.classList.add("collapsed");
    otherBtn.classList.remove("active");
    otherBtn.setAttribute("aria-expanded", "false");
  }

  panel.classList.toggle("collapsed", !open);
  toggleBtn.classList.toggle("active", open);
  toggleBtn.setAttribute("aria-expanded", String(open));
}

const startOpen = !isMobileViewport();
setPanelOpen("left", startOpen);
setPanelOpen("right", startOpen);

btnToggleLayers.addEventListener("click", () => setPanelOpen("left", panelLeft.classList.contains("collapsed")));
btnCloseLayers.addEventListener("click", () => setPanelOpen("left", false));
btnToggleInspector.addEventListener("click", () => setPanelOpen("right", panelRight.classList.contains("collapsed")));
btnCloseInspector.addEventListener("click", () => setPanelOpen("right", false));
hoverBarEl.addEventListener("click", () => {
  if (isMobileViewport()) setPanelOpen("right", panelRight.classList.contains("collapsed"));
});

const sceneCtx = createScene(viewport);
let needsRender = true;
let lastScaledDist = -1;
function requestRender() {
  needsRender = true;
}

const camCtrl = createCamera(
  (viewport.clientWidth || window.innerWidth) / Math.max(1, viewport.clientHeight || window.innerHeight),
  requestRender
);

let current = null;
let loadSeq = 0;

function ownerLabelRu(owner) {
  if (owner === "zsu") return "ЗСУ";
  if (owner === "rf") return "РФ";
  if (owner === "contested") return "Оспаривается (ЛБЗ)";
  return "Нейтральная зона";
}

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
  const hg = world.fmap.hexGrid;
  const stats = world.isStrategic
    ? `<div class="kv"><span>Охват</span><strong>${(world.widthM / 1000).toFixed(0)} × ${(world.heightM / 1000).toFixed(0)} км</strong></div>` +
      `<div class="kv"><span>Гексы ТВД</span><strong>${hg ? `${hg.cols} × ${hg.rows} (5 км)` : "—"}</strong></div>` +
      `<div class="kv"><span>Рельеф DEM</span><strong>${d.minM}…${d.maxM} м (z=${d.zoom})</strong></div>` +
      `<div class="kv"><span>Реки / дороги</span><strong>${(v.rivers?.length || 0) + (v.lakes?.length || 0)} / ${v.roads?.length || 0}</strong></div>` +
      `<div class="kv"><span>Нас. пункты</span><strong>${world.fmap.campaign?.landmarks?.length || 0}</strong></div>` +
      `<div class="hint">Нажмите на любой 5-км гекс для деталей контроля и высоты. В районе <b>Гостомеля</b> доступен переход в тактический бой.</div>`
    : `<div class="kv"><span>Охват</span><strong>${(world.widthM / 1000).toFixed(1)} × ${(world.heightM / 1000).toFixed(1)} км</strong></div>` +
      `<div class="kv"><span>Рельеф DEM</span><strong>${d.minM}…${d.maxM} м (z=${d.zoom})</strong></div>` +
      `<div class="kv"><span>Гексы FragO</span><strong>${hg.cols} × ${hg.rows} (100 м)</strong></div>` +
      `<div class="kv"><span>Здания OSM</span><strong>${(v.buildings?.length || 0).toLocaleString("ru-RU")}</strong></div>` +
      `<div class="kv"><span>Леса / дороги</span><strong>${v.forests?.length || 0} / ${v.roads?.length || 0}</strong></div>` +
      `<div class="kv"><span>Подразделения</span><strong>${world.fmap.scenario?.units?.length || 0} (Наказ № 140)</strong></div>` +
      `<div class="hint">Нажмите на гекс или знак подразделения для инспекции координат и высоты.</div>`;

  inspectorEl.innerHTML =
    `<div class="insp-title">${m.name}</div>` +
    `<div class="insp-sub">FMAP v${world.fmap.version} · ${m.level === "strategic" ? "Стратегический ТВД (5 км гексы)" : "Тактический сектор (100 м гексы)"}</div>` +
    stats;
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
    hoverBarEl.textContent = `${u.name} · Гекс (${u.x}, ${u.y}) · ${elev.toFixed(1)} м`;
    inspectorEl.innerHTML =
      `<div class="insp-sym">${svg}</div>` +
      `<div class="insp-title">${u.name}</div>` +
      `<div class="insp-sub">Сторона: ${u.side === "zsu" ? "ЗСУ (Дружній)" : "РФ (Ворожий)"} · Тип: ${u.type}</div>` +
      `<div class="kv"><span>Гекс FragO</span><strong>(${u.x}, ${u.y})</strong></div>` +
      `<div class="kv"><span>Высота DEM</span><strong>${elev.toFixed(1)} м</strong></div>` +
      `<div class="kv"><span>Местность</span><strong>${world.getHexTerrainName(code)}</strong></div>` +
      `<div class="kv"><span>Координаты</span><strong>${lat.toFixed(5)}°N, ${lon.toFixed(5)}°E</strong></div>`;
  } else if (meta.pickType === "sector") {
    const s = meta.sector;
    const elev = world.sampleElevationM(s.centerM[0], s.centerM[1]);
    const svg = renderOrder140Svg(meta.spec, { size: 96, strokeWidth: 2.5 });
    const ownerLabel = ownerLabelRu(s.owner);
    hoverBarEl.textContent = `${s.name} · ${ownerLabel} · ${elev.toFixed(0)} м`;
    inspectorEl.innerHTML =
      `<div class="insp-sym">${svg}</div>` +
      `<div class="insp-title">${s.name}</div>` +
      `<div class="insp-sub">${s.oblast} · Контроль: ${ownerLabel}</div>` +
      `<div class="kv"><span>Полоса / эшелон</span><strong>${s.lane} / эш. ${s.tier}</strong></div>` +
      `<div class="kv"><span>Высота центра</span><strong>${elev.toFixed(0)} м</strong></div>` +
      `<div class="kv"><span>Местность</span><strong>${s.terrainTag}</strong></div>` +
      `<div class="kv"><span>Разведка</span><strong>${s.enemyStrengthEst}</strong></div>` +
      (s.linkedScenario === "hostomel" ? '<button id="btn-dive-hostomel" class="dive-btn">Открыть тактический бой: Гостомель →</button>' : "");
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
    hoverBarEl.textContent = `Гекс (${hex[0]}, ${hex[1]}) · ${elev.toFixed(1)} м · ${world.getHexTerrainName(code)}`;
    inspectorEl.innerHTML =
      `<div class="insp-title">Гекс (${hex[0]}, ${hex[1]})</div>` +
      `<div class="insp-sub">Совместимо с engine/hex.js (odd-q, 100 м)</div>` +
      `<div class="kv"><span>Высота DEM</span><strong>${elev.toFixed(1)} м</strong></div>` +
      `<div class="kv"><span>Местность</span><strong>${world.getHexTerrainName(code)} [${code}]</strong></div>` +
      `<div class="kv"><span>Координаты</span><strong>${lat.toFixed(5)}°N, ${lon.toFixed(5)}°E</strong></div>` +
      `<div class="kv"><span>Подразделение</span><strong>${unitHere ? unitHere.name : "Нет"}</strong></div>`;
  } else {
    const hex = world.mToHex(mx, my);
    current.hexGrid.setSelectedHex(hex);
    current.symbols.setSelected(null);
    if (hex) {
      const info = world.getStrategicHexInfo(hex[0], hex[1]);
      const ownerText = ownerLabelRu(info.owner);
      const areaText = info.sector ? `${info.oblast} · ${info.sector.name}` : info.oblast;
      hoverBarEl.textContent = `Гекс ${hex[0]}:${hex[1]} (5 км) · ${ownerText} · ${elev.toFixed(0)} м · ${info.sector ? info.sector.name : info.oblast}`;
      inspectorEl.innerHTML =
        `<div class="insp-title">Гекс ${hex[0]}:${hex[1]} (5 км)</div>` +
        `<div class="insp-sub">Северный ТВД · flat-top odd-q · 5 000 м</div>` +
        `<div class="kv"><span>Контроль</span><strong>${ownerText}</strong></div>` +
        `<div class="kv"><span>Высота DEM</span><strong>${elev.toFixed(0)} м</strong></div>` +
        `<div class="kv"><span>Область / район</span><strong>${areaText}</strong></div>` +
        (info.nearestCity ? `<div class="kv"><span>Ближ. н.п.</span><strong>${info.nearestCity.name} (${info.nearestCity.distKm.toFixed(0)} км)</strong></div>` : "") +
        `<div class="kv"><span>Координаты</span><strong>${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E</strong></div>` +
        (info.isHostomel ? '<button id="btn-dive-hostomel" class="dive-btn">Открыть тактический бой: Гостомель →</button>' : "");
      const diveBtn = document.getElementById("btn-dive-hostomel");
      if (diveBtn) diveBtn.addEventListener("click", () => loadMapByKey("hostomel"));
    } else {
      hoverBarEl.textContent = `ТВД Север · ${elev.toFixed(0)} м · ${lat.toFixed(3)}°N ${lon.toFixed(3)}°E`;
      inspectorEl.innerHTML =
        `<div class="insp-title">Точка на ТВД</div>` +
        `<div class="insp-sub">Северный театр военных действий</div>` +
        `<div class="kv"><span>Высота DEM</span><strong>${elev.toFixed(1)} м</strong></div>` +
        `<div class="kv"><span>Координаты</span><strong>${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E</strong></div>`;
    }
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

  sceneCtx.setLightingMode(sceneCtx.getLightingMode(), terrain.material);

  exagSlider.min = world.isStrategic ? "10" : "1";
  exagSlider.max = world.isStrategic ? "80" : "10";
  exagSlider.step = world.isStrategic ? "2" : "0.2";
  exagSlider.value = String(world.defaultExag);
  exagValEl.textContent = world.defaultExag.toFixed(1) + "×";

  if (chkHexLabel) {
    chkHexLabel.textContent = world.isStrategic ? "Гексы ТВД (5 км)" : "Гексы FragO (100 м)";
  }

  hexGrid.group.visible = chkHex.checked && hexGrid.hasGrid;
  buildings.group.visible = chkBuildings.checked && buildings.count > 0;
  vegetation.group.visible = chkVeg.checked && vegetation.count > 0;
  symbols.group.visible = chkSymbols.checked;

  chkHex.disabled = !hexGrid.hasGrid;
  chkBuildings.disabled = buildings.count === 0;
  chkVeg.disabled = vegetation.count === 0;

  if (world.isStrategic) {
    camCtrl.setPreset({ target: [0, 0, 4], distance: 215, pitch: 0.84, yaw: -0.06 });
  } else {
    camCtrl.setPreset({ target: [-4, 0, -14], distance: 125, pitch: 0.72, yaw: 0.16 });
  }

  controls.setMapBounds(world.worldWidth, world.worldDepth);
  symbols.updateScale(camCtrl.state.distance);
  lastScaledDist = camCtrl.state.distance;

  current = { key, world, terrain, buildings, vegetation, hexGrid, symbols, exag: world.defaultExag };
  requestRender();
  setActiveButton("[data-map]", "data-map", key);
  updateInspectorDefault(world);
  const hg = world.fmap.hexGrid;
  const gridTag = hg ? `, ${hg.cols}×${hg.rows} гексов` : "";
  statusEl.textContent = `Загружен ${world.id}.fmap (${world.fmap.dem.cols}×${world.fmap.dem.rows} DEM${gridTag}, офлайн)`;

  window.__FRAGO_GEO__ = {
    key,
    world,
    camCtrl,
    controls,
    setPanelOpen,
    loadMapByKey,
    setLightingMode: (m) => {
      sceneCtx.setLightingMode(m, current?.terrain?.material);
      setActiveButton("[data-light]", "data-light", m);
      requestRender();
    },
  };
}

async function loadMapByKey(key) {
  const url = MAP_URLS[key];
  if (!url) return;
  const seq = ++loadSeq;
  statusEl.textContent = `Загрузка ${key}.fmap…`;
  try {
    const world = await loadFmapUrl(url);
    if (seq !== loadSeq) return;
    mountWorld(key, world);
  } catch (err) {
    if (seq !== loadSeq) return;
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
      requestRender();
      return;
    }
    if (res.kind === "terrain") {
      const [mx, my] = current.world.worldToM(res.point.x, res.point.z);
      const elev = current.world.sampleElevationM(mx, my);
      const [lat, lon] = current.world.mToLatLng(mx, my);
      const hex = current.world.mToHex(mx, my);
      current.hexGrid.setHoveredHex(hex);
      requestRender();
      if (!current.world.isStrategic) {
        const code = hex ? current.world.getHexTerrainCode(hex[0], hex[1]) : null;
        hoverBarEl.textContent = hex
          ? `Гекс (${hex[0]}, ${hex[1]}) · ${elev.toFixed(1)} м · ${current.world.getHexTerrainName(code)} · ${lat.toFixed(4)}°N ${lon.toFixed(4)}°E`
          : `${elev.toFixed(1)} м · ${lat.toFixed(4)}°N ${lon.toFixed(4)}°E`;
      } else if (hex) {
        const info = current.world.getStrategicHexInfo(hex[0], hex[1]);
        hoverBarEl.textContent = `Гекс ${hex[0]}:${hex[1]} (5 км) · ${ownerLabelRu(info.owner)} · ${elev.toFixed(0)} м · ${info.sector ? info.sector.name : info.oblast}`;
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
      if (isMobileViewport()) setPanelOpen("right", true);
      requestRender();
    } else if (res.kind === "terrain") {
      showTerrainInspector(res.point);
      if (isMobileViewport()) setPanelOpen("right", true);
      requestRender();
    }
  },
  onDoubleClick(res) {
    if (!current || !res) return;
    if (res.kind === "symbol" && res.meta?.pickType === "sector" && res.meta.sector?.linkedScenario === "hostomel") {
      loadMapByKey("hostomel");
    } else if (res.kind === "terrain" && current.world.isStrategic) {
      const [mx, my] = current.world.worldToM(res.point.x, res.point.z);
      const hex = current.world.mToHex(mx, my);
      const info = hex ? current.world.getStrategicHexInfo(hex[0], hex[1]) : null;
      if (info?.isHostomel) loadMapByKey("hostomel");
    }
  },
});

document.querySelectorAll("[data-map]").forEach((btn) => {
  btn.addEventListener("click", () => loadMapByKey(btn.getAttribute("data-map")));
});

document.querySelectorAll("[data-light]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const mode = btn.getAttribute("data-light");
    sceneCtx.setLightingMode(mode, current?.terrain?.material);
    setActiveButton("[data-light]", "data-light", mode);
    requestRender();
  });
});

exagSlider.addEventListener("input", () => {
  const val = parseFloat(exagSlider.value);
  exagValEl.textContent = val.toFixed(1) + "×";
  if (!current) return;
  current.exag = val;
  current.terrain.applyExaggeration(val);
  current.buildings.updateExaggeration(val);
  current.vegetation.updateExaggeration(val);
  current.hexGrid.updateExaggeration(val);
  current.symbols.updateExaggeration(val);
  current.symbols.updateScale(camCtrl.state.distance);
  requestRender();
});

chkHex.addEventListener("change", () => {
  if (current) {
    current.hexGrid.group.visible = chkHex.checked && current.hexGrid.hasGrid;
    requestRender();
  }
});
chkBuildings.addEventListener("change", () => {
  if (current) {
    current.buildings.group.visible = chkBuildings.checked && current.buildings.count > 0;
    requestRender();
  }
});
chkVeg.addEventListener("change", () => {
  if (current) {
    current.vegetation.group.visible = chkVeg.checked && current.vegetation.count > 0;
    requestRender();
  }
});
chkSymbols.addEventListener("change", () => {
  if (current) {
    current.symbols.group.visible = chkSymbols.checked;
    requestRender();
  }
});

document.getElementById("btn-zoom-in").addEventListener("click", () => controls.zoomIn());
document.getElementById("btn-zoom-out").addEventListener("click", () => controls.zoomOut());

document.getElementById("btn-cam-oblique").addEventListener("click", () => {
  if (!current) return;
  camCtrl.setPreset({
    target: [camCtrl.state.target.x, 0, camCtrl.state.target.z],
    distance: current.world.isStrategic ? 205 : 115,
    pitch: 0.72,
    yaw: current.world.isStrategic ? -0.05 : 0.18,
  });
});
document.getElementById("btn-cam-top").addEventListener("click", () => {
  if (!current) return;
  camCtrl.setPreset({
    target: [camCtrl.state.target.x, 0, camCtrl.state.target.z],
    distance: current.world.isStrategic ? 230 : 145,
    pitch: 1.47,
    yaw: 0,
  });
});
document.getElementById("btn-cam-focus").addEventListener("click", () => {
  if (!current) return;
  if (current.world.isStrategic) {
    const [wx, , wz] = current.world.mToWorld(
      (30.25 - current.world.fmap.bounds.west) * current.world.fmap.projection.geoKx,
      (current.world.fmap.bounds.north - 50.56) * current.world.fmap.projection.geoKy
    );
    camCtrl.setPreset({ target: [wx, 0, wz], distance: 92, pitch: 0.66, yaw: 0.18 });
  } else {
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

window.addEventListener("resize", () => {
  sceneCtx.resize(camCtrl.camera);
  requestRender();
});

let lastTs = performance.now();

function animate(ts) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;
  controls.tick(dt);
  if (!needsRender) return;
  needsRender = false;
  const rStart = performance.now();
  if (current && Math.abs(camCtrl.state.distance - lastScaledDist) > 0.05) {
    current.symbols.updateScale(camCtrl.state.distance);
    lastScaledDist = camCtrl.state.distance;
  }
  sceneCtx.renderer.render(sceneCtx.scene, camCtrl.camera);
  const rMs = performance.now() - rStart;
  fpsEl.textContent = rMs < 1 ? "60 FPS" : Math.min(60, Math.round(1000 / Math.max(16, rMs))) + " FPS";
}
requestAnimationFrame(animate);

const params = new URLSearchParams(window.location.search);
const initialMap = params.get("map") === "hostomel" ? "hostomel" : "north_theater";
loadMapByKey(initialMap);
