// ui/geo25d_view.js — Интеграция 2.5D-движка tools/geo_25d/ в основную игру FragO.
// Переиспользует модули Three.js/FMAP напрямую, синхронизирует живое состояние боя (viewFor),
// поддерживает классическую топографическую подложку на 3D-рельефе (100% офлайн) и клики в игру.

import * as THREE from "../tools/geo_25d/vendor/three.module.min.js";
import { loadFmapUrl } from "../tools/geo_25d/src/map/MapLoader.js";
import { createScene, LIGHTING_MODES } from "../tools/geo_25d/src/renderer/Scene.js";
import { createCamera } from "../tools/geo_25d/src/renderer/Camera.js";
import { createTerrain } from "../tools/geo_25d/src/renderer/Terrain.js";
import { createBuildings } from "../tools/geo_25d/src/renderer/Buildings.js";
import { createVegetation } from "../tools/geo_25d/src/renderer/Vegetation.js";
import { createHexGrid } from "../tools/geo_25d/src/renderer/HexGrid.js";
import { createCameraControls } from "../tools/geo_25d/src/controls/CameraControls.js";
import { getOrder140UnitSvg } from "./order140_bridge.js";
import { renderOrder140Svg } from "../tools/symbol_builder/order140_svg.js";

const FMAP_URL = "./tools/geo_25d/data/hostomel.fmap";
const LIGHT_ORDER = ["day", "dusk", "thermal"];

function drawRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function makeLandmarkTexture(text, dotColor, borderColor) {
  const c = document.createElement("canvas");
  c.width = 320;
  c.height = 68;
  const ctx = c.getContext("2d");
  ctx.font = "700 22px system-ui, -apple-system, sans-serif";
  const tw = Math.min(274, ctx.measureText(text).width);
  const pw = tw + 40;
  const px = (c.width - pw) / 2;

  ctx.fillStyle = "rgba(10, 15, 22, 0.80)";
  ctx.strokeStyle = borderColor || "rgba(255,255,255,0.28)";
  ctx.lineWidth = 2;
  drawRoundRect(ctx, px, 12, pw, 44, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = dotColor || "#ffd24c";
  ctx.beginPath();
  ctx.arc(px + 18, 34, 6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#f2f6fa";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, px + 31, 35, 250);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeUnitTexture(unit, isSelected, onReady) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");

  const isZsu = unit.side === "zsu";
  const accent = isSelected ? "#ffd24c" : isZsu ? "#4fc3ff" : "#ff6b6b";
  const faded = unit.contact === "lost";

  const drawCard = (img) => {
    ctx.clearRect(0, 0, 256, 256);
    ctx.save();
    if (faded) ctx.globalAlpha = 0.62;

    // Selection glow ring
    if (isSelected) {
      ctx.fillStyle = "rgba(255, 210, 76, 0.28)";
      drawRoundRect(ctx, 18, 6, 220, 174, 22);
      ctx.fill();
    }

    // Symbol backing plate
    ctx.fillStyle = "rgba(10, 16, 24, 0.86)";
    ctx.strokeStyle = accent;
    ctx.lineWidth = isSelected ? 6 : 3.5;
    drawRoundRect(ctx, 28, 14, 200, 158, 16);
    ctx.fill();
    ctx.stroke();

    if (img) {
      ctx.drawImage(img, 54, 24, 148, 136);
    }

    // Side & strength badge
    const pers = unit.personnel != null ? unit.personnel : null;
    const maxP = unit.maxPersonnel != null ? unit.maxPersonnel : pers;
    const badgeTxt = faded && unit.age != null
      ? `−${unit.age} ход`
      : pers != null
        ? `${isZsu ? "ЗСУ" : "РФ"} · ${pers}/${maxP}`
        : (isZsu ? "ЗСУ" : "РФ");

    ctx.font = "700 18px system-ui, sans-serif";
    const bw = Math.min(184, ctx.measureText(badgeTxt).width + 20);
    const bx = (256 - bw) / 2;
    ctx.fillStyle = isSelected ? "#ffd24c" : accent;
    drawRoundRect(ctx, bx, 2, bw, 26, 8);
    ctx.fill();
    ctx.fillStyle = "#091017";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(badgeTxt, 128, 15, bw - 8);

    // Bottom name pill
    const name = (unit.name || unit.id || "").slice(0, 26);
    ctx.fillStyle = "rgba(10, 15, 22, 0.90)";
    ctx.strokeStyle = isSelected ? "rgba(255, 210, 76, 0.85)" : "rgba(255,255,255,0.22)";
    ctx.lineWidth = 2;
    drawRoundRect(ctx, 10, 182, 236, 48, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#eef4fa";
    ctx.font = "700 20px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(name, 128, 206, 220);

    // Suppression/morale bar if degraded
    if (!faded && (unit.suppression > 0 || (unit.morale != null && unit.morale < 90))) {
      const sup = Math.min(1, (unit.suppression || 0) / 100);
      ctx.fillStyle = "rgba(255, 160, 40, 0.9)";
      ctx.fillRect(24, 234, Math.round(208 * Math.max(0.08, sup)), 6);
    }

    ctx.restore();
  };

  drawCard(null);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  let svg = getOrder140UnitSvg(unit, 144);
  if (!svg) {
    svg = renderOrder140Svg({
      affiliation: unit.side === "zsu" ? "zsu" : "rf",
      category: "unit",
      functionId: "infantry",
      echelon: unit.echelon || "platoon",
    }, { size: 144, strokeWidth: 2.6 });
  }

  const img = new Image();
  img.onload = () => {
    drawCard(img);
    tex.needsUpdate = true;
    if (onReady) onReady();
  };
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  return tex;
}

export function createGeo25dView(container, callbacks = {}) {
  let active = false;
  let initialized = false;
  let loadingPromise = null;
  let rafId = null;
  let needsRender = true;
  let lastScaledDist = -1;

  let sceneCtx = null;
  let camCtrl = null;
  let controls = null;
  let world = null;
  let terrain = null;
  let buildings = null;
  let vegetation = null;
  let hexGrid = null;
  let landmarksGroup = null;
  let liveUnitsGroup = null;
  let ordersGroup = null;

  let currentExag = 3.8;
  let topoUnderlay = false;
  let showGrid = true;
  let showUnits = true;
  let lightingMode = "day";
  let cameraPreset = "25d";

  // Live unit sprite tracking
  const unitTexCache = new Map();
  let unitEntries = []; // { mx, my, sprite, stem, baseSize, stemHeight, meta }
  let landmarkEntries = [];
  let pickables = [];
  let lastState = null;

  function requestRender() {
    needsRender = true;
    if (active && !rafId) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function updateSpriteScales() {
    if (!camCtrl) return;
    const dist = camCtrl.state.distance;
    const scale = Math.max(0.55, Math.min(2.3, dist / 95));
    for (const item of unitEntries) {
      item.sprite.scale.set(item.baseSize * scale, item.baseSize * scale, 1);
    }
    for (const item of landmarkEntries) {
      item.sprite.scale.set(item.baseSize * scale * 1.45, item.baseSize * scale * 0.34, 1);
    }
    lastScaledDist = dist;
  }

  function tick() {
    rafId = null;
    if (!active || !sceneCtx || !camCtrl) return;
    if (Math.abs(camCtrl.state.distance - lastScaledDist) > 0.15) {
      updateSpriteScales();
      needsRender = true;
    }
    if (needsRender) {
      needsRender = false;
      sceneCtx.renderer.render(sceneCtx.scene, camCtrl.camera);
    }
  }

  function updateAllPositionsForExag() {
    if (!world) return;
    for (const item of unitEntries) {
      const [wx, wy, wz] = world.mToWorld(item.mx, item.my, 0, currentExag);
      item.sprite.position.set(wx, wy + item.stemHeight + item.baseSize * 0.42, wz);
      if (item.stem) {
        const pos = item.stem.geometry.attributes.position;
        pos.setXYZ(0, wx, wy + 0.08, wz);
        pos.setXYZ(1, wx, wy + item.stemHeight, wz);
        pos.needsUpdate = true;
      }
    }
    for (const item of landmarkEntries) {
      const [wx, wy, wz] = world.mToWorld(item.mx, item.my, 0, currentExag);
      item.sprite.position.set(wx, wy + item.lift, wz);
    }
  }

  function buildLandmarks() {
    landmarksGroup = new THREE.Group();
    landmarksGroup.name = "landmarksGroup";
    landmarkEntries = [];
    for (const kp of world.fmap.scenario?.keyPoints || []) {
      const centerM = world.hexCenterM(kp.x, kp.y);
      if (!centerM) continue;
      const isObj = kp.kind === "objective" || kp.kind === "bridge";
      const tex = makeLandmarkTexture(
        kp.label,
        isObj ? "#ffd24c" : "#a8c7e8",
        isObj ? "rgba(255, 210, 76, 0.72)" : "rgba(255,255,255,0.24)"
      );
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      const lift = 1.6;
      const baseSize = isObj ? 12.0 : 9.5;
      const [wx, wy, wz] = world.mToWorld(centerM[0], centerM[1], 0, currentExag);
      sprite.position.set(wx, wy + lift, wz);
      sprite.renderOrder = 15;
      landmarksGroup.add(sprite);
      landmarkEntries.push({ mx: centerM[0], my: centerM[1], sprite, lift, baseSize });
    }
    sceneCtx.worldRoot.add(landmarksGroup);
  }

  function clearGroup(group) {
    if (!group) return;
    while (group.children.length) {
      const ch = group.children.pop();
      if (ch.geometry) ch.geometry.dispose();
      if (ch.material && !ch.userData?.sharedTexture) {
        if (ch.material.dispose) ch.material.dispose();
      }
    }
  }

  function rebuildLiveUnits(state) {
    if (!world || !liveUnitsGroup) return;
    clearGroup(liveUnitsGroup);
    unitEntries = [];
    pickables = [];

    const view = state?.view;
    if (!view || !view.units) return;
    const selectedId = state.selectedId || null;

    // 1. Live units from viewFor(side) — strictly respects Fog of War
    const alive = view.units.filter((u) => u && u.alive !== false);
    for (const u of alive) {
      const centerM = world.hexCenterM(u.x, u.y);
      if (!centerM) continue;
      const isSel = u.id === selectedId;
      const cacheKey = [
        u.id, u.side, u.symbol || u.fn || "", u.echelon || "",
        u.personnel ?? "", u.maxPersonnel ?? "",
        u.suppression ? Math.round(u.suppression / 10) : 0,
        isSel ? 1 : 0, u.contact || "",
      ].join("|");

      let tex = unitTexCache.get(cacheKey);
      if (!tex) {
        tex = makeUnitTexture(u, isSel, () => requestRender());
        unitTexCache.set(cacheKey, tex);
      }

      const [wx, wy, wz] = world.mToWorld(centerM[0], centerM[1], 0, currentExag);
      const baseSize = isSel ? 8.2 : 7.0;
      const stemHeight = isSel ? 2.8 : 2.1;

      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(wx, wy + stemHeight + baseSize * 0.42, wz);
      sprite.renderOrder = isSel ? 30 : 22;
      sprite.userData = {
        sharedTexture: true,
        data: { pickType: "unit", unit: u, hex: [u.x, u.y] },
      };
      liveUnitsGroup.add(sprite);
      pickables.push(sprite);

      const stemGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(wx, wy + 0.08, wz),
        new THREE.Vector3(wx, wy + stemHeight, wz),
      ]);
      const stemMat = new THREE.LineBasicMaterial({
        color: isSel ? 0xffd24c : (u.side === "zsu" ? 0x4fc3ff : 0xff6b6b),
        transparent: true,
        opacity: isSel ? 0.98 : 0.82,
      });
      const stem = new THREE.Line(stemGeo, stemMat);
      stem.renderOrder = 20;
      liveUnitsGroup.add(stem);

      unitEntries.push({ mx: centerM[0], my: centerM[1], sprite, stem, baseSize, stemHeight });
    }

    // 2. Lost contacts (faded markers)
    for (const c of view.contacts || []) {
      const centerM = world.hexCenterM(c.x, c.y);
      if (!centerM) continue;
      const fakeUnit = {
        id: c.id || ("contact_" + c.x + "_" + c.y),
        name: c.name || "Контакт",
        side: c.side || (view.side === "zsu" ? "rf" : "zsu"),
        symbol: c.symbol || "infantry",
        echelon: c.echelon || "",
        contact: "lost",
        age: c.age,
      };
      const cacheKey = `lost|${fakeUnit.id}|${fakeUnit.age ?? 0}`;
      let tex = unitTexCache.get(cacheKey);
      if (!tex) {
        tex = makeUnitTexture(fakeUnit, false, () => requestRender());
        unitTexCache.set(cacheKey, tex);
      }
      const [wx, wy, wz] = world.mToWorld(centerM[0], centerM[1], 0, currentExag);
      const baseSize = 6.2;
      const stemHeight = 1.6;
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, opacity: 0.72 });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(wx, wy + stemHeight + baseSize * 0.42, wz);
      sprite.renderOrder = 18;
      sprite.userData = { sharedTexture: true, data: { pickType: "hex", hex: [c.x, c.y] } };
      liveUnitsGroup.add(sprite);
      unitEntries.push({ mx: centerM[0], my: centerM[1], sprite, stem: null, baseSize, stemHeight });
    }

    liveUnitsGroup.visible = showUnits;
    updateSpriteScales();
  }

  function addElevatedPolyline(hexPoints, colorHex, opacity = 0.92) {
    if (!hexPoints || hexPoints.length < 2) return;
    const pts = [];
    for (const [col, row] of hexPoints) {
      const m = world.hexCenterM(col, row);
      if (!m) continue;
      const [wx, wy, wz] = world.mToWorld(m[0], m[1], 0, currentExag);
      pts.push(new THREE.Vector3(wx, wy + 0.55, wz));
    }
    if (pts.length < 2) return;
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity });
    const line = new THREE.Line(geo, mat);
    line.renderOrder = 16;
    ordersGroup.add(line);
  }

  function rebuildOrders(state) {
    if (!world || !ordersGroup) return;
    clearGroup(ordersGroup);
    const view = state?.view;
    if (!view || view.phase !== "plan") return;

    const orders = view.orders || {};
    const sideOrders = view.planningSide && orders[view.planningSide] && typeof orders[view.planningSide] === "object"
      ? orders[view.planningSide]
      : orders;

    for (const u of view.units || []) {
      if (!u.alive || u.side !== view.planningSide) continue;
      const o = sideOrders[u.id];
      if (!o) continue;
      if (o.path && o.path.length) {
        const col = o.type === "covertMove" ? 0xa864f0 : 0xf0b820;
        addElevatedPolyline([[u.x, u.y], ...o.path], col, 0.92);
      }
      if (o.type === "fire" && o.target) {
        addElevatedPolyline([[u.x, u.y], [o.target[0], o.target[1]]], 0xff4d4d, 0.95);
      }
    }

    if (state.pendingOrder && state.pendingOrder.path && state.pendingOrder.path.length) {
      const u = (view.units || []).find((q) => q.id === state.pendingOrder.unitId);
      if (u) {
        addElevatedPolyline([[u.x, u.y], ...state.pendingOrder.path], 0x38d9a9, 0.96);
      }
    }
  }

  async function ensureInit() {
    if (initialized) return;
    if (loadingPromise) return loadingPromise;

    loadingPromise = (async () => {
      sceneCtx = createScene(container);
      const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
      camCtrl = createCamera(aspect, requestRender);

      world = await loadFmapUrl(FMAP_URL);
      currentExag = world.defaultExag;

      terrain = createTerrain(world);
      if (topoUnderlay) terrain.setTextureMode("topo");
      sceneCtx.worldRoot.add(terrain.group);

      buildings = createBuildings(world);
      sceneCtx.worldRoot.add(buildings.group);

      vegetation = createVegetation(world);
      sceneCtx.worldRoot.add(vegetation.group);

      hexGrid = createHexGrid(world);
      hexGrid.group.visible = showGrid;
      sceneCtx.worldRoot.add(hexGrid.group);

      buildLandmarks();

      ordersGroup = new THREE.Group();
      ordersGroup.name = "liveOrdersGroup";
      sceneCtx.worldRoot.add(ordersGroup);

      liveUnitsGroup = new THREE.Group();
      liveUnitsGroup.name = "liveUnitsGroup";
      sceneCtx.worldRoot.add(liveUnitsGroup);

      sceneCtx.setLightingMode(lightingMode, terrain.material);

      controls = createCameraControls(sceneCtx.renderer.domElement, camCtrl, {
        getTerrainMesh: () => terrain?.mesh || null,
        getPickables: () => (showUnits ? pickables : []),
        onHover(res) {
          if (!active || !world) return;
          let hex = null;
          if (res?.kind === "symbol" && res.meta?.hex) {
            hex = res.meta.hex;
          } else if (res?.kind === "terrain" && res.point) {
            const [mx, my] = world.worldToM(res.point.x, res.point.z);
            hex = world.mToHex(mx, my);
          }
          hexGrid?.setHoveredHex(hex);
          requestRender();
          callbacks.onHexHover?.(hex);
        },
        onSelect(res) {
          if (!active || !world) return;
          let hex = null;
          if (res?.kind === "symbol" && res.meta?.hex) {
            hex = res.meta.hex;
          } else if (res?.kind === "terrain" && res.point) {
            const [mx, my] = world.worldToM(res.point.x, res.point.z);
            hex = world.mToHex(mx, my);
          }
          if (hex) {
            hexGrid?.setSelectedHex(hex);
            requestRender();
            callbacks.onHexClick?.(hex, 0, false);
          }
        },
      });

      controls.setMapBounds(world.worldWidth, world.worldDepth);

      // Default camera centered on Antonov Airfield (hostomel tactical focus)
      const apM = world.hexCenterM(73, 25) || [world.widthM / 2, world.heightM / 2];
      const [apX, , apZ] = world.mToWorld(apM[0], apM[1], 0, currentExag);
      camCtrl.setPreset({ target: [apX, 0, apZ], distance: 120, pitch: 0.78, yaw: 0.0 });

      initialized = true;
      if (lastState) syncState(lastState);
      requestRender();
    })();

    return loadingPromise;
  }

  function syncState(state) {
    lastState = state;
    if (!initialized || !world) return;
    rebuildLiveUnits(state);
    rebuildOrders(state);

    // Highlight selected unit hex
    const selId = state?.selectedId;
    const selUnit = selId && state?.view?.units
      ? state.view.units.find((u) => u.id === selId && u.alive !== false)
      : null;
    if (selUnit) {
      hexGrid?.setSelectedHex([selUnit.x, selUnit.y]);
    } else if (!state?.keepSelectedHex) {
      hexGrid?.setSelectedHex(null);
    }
    requestRender();
  }

  async function show() {
    active = true;
    container.style.display = "block";
    container.setAttribute("aria-hidden", "false");
    await ensureInit();
    resize();
    if (lastState) syncState(lastState);
    requestRender();
  }

  function hide() {
    active = false;
    container.style.display = "none";
    container.setAttribute("aria-hidden", "true");
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function setTopoUnderlay(enabled) {
    topoUnderlay = !!enabled;
    if (terrain) {
      terrain.setTextureMode(topoUnderlay ? "topo" : "tactical");
      requestRender();
    }
    return topoUnderlay;
  }

  function setPreset(mode) {
    cameraPreset = mode === "top" ? "top" : "25d";
    if (!camCtrl) return;
    const t = camCtrl.state.target;
    if (cameraPreset === "top") {
      camCtrl.setPreset({ target: [t.x, 0, t.z], distance: Math.max(95, camCtrl.state.distance), pitch: 1.46, yaw: 0 });
    } else {
      camCtrl.setPreset({ target: [t.x, 0, t.z], distance: Math.min(145, Math.max(75, camCtrl.state.distance)), pitch: 0.78, yaw: 0 });
    }
    requestRender();
  }

  function setLighting(mode) {
    lightingMode = LIGHTING_MODES[mode] ? mode : "day";
    if (sceneCtx && terrain) {
      sceneCtx.setLightingMode(lightingMode, terrain.material);
      requestRender();
    }
    return lightingMode;
  }

  function cycleLighting() {
    const idx = LIGHT_ORDER.indexOf(lightingMode);
    return setLighting(LIGHT_ORDER[(idx + 1) % LIGHT_ORDER.length]);
  }

  function setExaggeration(v) {
    currentExag = Math.max(0, Math.min(10, Number(v) || 0));
    if (terrain) terrain.applyExaggeration(currentExag);
    if (buildings) buildings.updateExaggeration(currentExag);
    if (vegetation) vegetation.updateExaggeration(currentExag);
    if (hexGrid) hexGrid.updateExaggeration(currentExag);
    updateAllPositionsForExag();
    if (lastState) rebuildOrders(lastState);
    requestRender();
  }

  function setGrid(v) {
    showGrid = !!v;
    if (hexGrid) {
      hexGrid.group.visible = showGrid;
      requestRender();
    }
  }

  function setUnits(v) {
    showUnits = !!v;
    if (liveUnitsGroup) {
      liveUnitsGroup.visible = showUnits;
      requestRender();
    }
  }

  function zoomBy(factor) {
    if (!controls) return;
    controls.zoomByFactor(factor);
    requestRender();
  }

  function centerOnHex(col, row, dist = null) {
    if (!world || !camCtrl) return;
    const m = world.hexCenterM(Math.round(col), Math.round(row));
    if (!m) return;
    const [wx, , wz] = world.mToWorld(m[0], m[1], 0, currentExag);
    camCtrl.state.target.set(wx, 0, wz);
    if (dist != null) {
      camCtrl.state.distance = Math.max(camCtrl.state.minDist, Math.min(camCtrl.state.maxDist, dist));
    }
    camCtrl.apply();
    requestRender();
  }

  function fitAll() {
    if (!camCtrl) return;
    camCtrl.setPreset({
      target: [0, 0, 0],
      distance: 195,
      pitch: cameraPreset === "top" ? 1.46 : 0.82,
      yaw: 0,
    });
    requestRender();
  }

  function resize() {
    if (!sceneCtx || !camCtrl) return;
    sceneCtx.resize(camCtrl.camera);
    requestRender();
  }

  function getState() {
    return {
      active,
      initialized,
      topoUnderlay,
      textureMode: terrain ? terrain.getTextureMode() : (topoUnderlay ? "topo" : "tactical"),
      lightingMode,
      lightingLabel: LIGHTING_MODES[lightingMode]?.label || lightingMode,
      cameraPreset,
      exaggeration: currentExag,
      distance: camCtrl ? Math.round(camCtrl.state.distance * 10) / 10 : null,
      unitCount: unitEntries.length,
      showGrid,
      showUnits,
    };
  }

  return {
    show,
    hide,
    isActive: () => active,
    syncState,
    setTopoUnderlay,
    getTopoUnderlay: () => topoUnderlay,
    setPreset,
    setLighting,
    cycleLighting,
    setExaggeration,
    setGrid,
    setUnits,
    zoomBy,
    centerOnHex,
    fitAll,
    resize,
    getState,
  };
}
