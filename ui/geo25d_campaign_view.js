// ui/geo25d_campaign_view.js — 2.5D-карта Північного ТВД для окна Кампании / ЛБЗ.
// Загружает tools/geo_25d/data/north_theater.fmap (сетка 5-км гексов 83×47, реальный DEM),
// синхронизирует раскраску контроля 5-км гексов с живыми секторами кампании, поддерживает
// классическую топоподложку (100% офлайн), маркеры городов/секторов и тач/мышь управление.

import * as THREE from "../tools/geo_25d/vendor/three.module.min.js";
import { loadFmapUrl } from "../tools/geo_25d/src/map/MapLoader.js";
import { createScene } from "../tools/geo_25d/src/renderer/Scene.js";
import { createCamera } from "../tools/geo_25d/src/renderer/Camera.js";
import { createTerrain } from "../tools/geo_25d/src/renderer/Terrain.js";
import { createHexGrid } from "../tools/geo_25d/src/renderer/HexGrid.js";
import { createCameraControls } from "../tools/geo_25d/src/controls/CameraControls.js";

const NORTH_FMAP_URL = "./tools/geo_25d/data/north_theater.fmap";

const OWNER_FILL_TACTICAL = {
  zsu: "rgba(52, 138, 246, 0.34)",
  rf: "rgba(228, 62, 62, 0.34)",
  contested: "rgba(245, 168, 36, 0.40)",
  neutral: "rgba(100, 116, 139, 0.06)",
};

const OWNER_FILL_TOPO = {
  zsu: "rgba(37, 99, 235, 0.28)",
  rf: "rgba(220, 38, 38, 0.28)",
  contested: "rgba(234, 148, 18, 0.34)",
  neutral: "rgba(100, 116, 139, 0.04)",
};

const OWNER_BADGE_STROKE = {
  zsu: "#2563eb",
  rf: "#dc2626",
  contested: "#d97706",
};

const OWNER_SHORT = {
  zsu: "ЗСУ",
  rf: "РФ",
  contested: "Бои",
};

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

function makeCityTexture(name, isAirfield) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 56;
  const ctx = c.getContext("2d");
  ctx.font = "700 18px system-ui, -apple-system, sans-serif";
  const tw = Math.min(210, ctx.measureText(name).width);
  const pw = tw + 34;
  const px = (c.width - pw) / 2;

  ctx.fillStyle = isAirfield ? "rgba(28, 22, 8, 0.88)" : "rgba(12, 19, 28, 0.78)";
  ctx.strokeStyle = isAirfield ? "#fbbf24" : "rgba(255, 255, 255, 0.34)";
  ctx.lineWidth = isAirfield ? 2.4 : 1.6;
  drawRoundRect(ctx, px, 10, pw, 36, 9);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isAirfield ? "#fbbf24" : "#93c5fd";
  ctx.beginPath();
  ctx.arc(px + 15, 28, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#f8fafc";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(name, px + 26, 29, 195);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeSectorBadgeTexture(sec, isSelected) {
  const c = document.createElement("canvas");
  c.width = 340;
  c.height = 96;
  const ctx = c.getContext("2d");

  const shortName = String(sec.name || sec.id).split("(")[0].trim();
  const sub = `${OWNER_SHORT[sec.owner] || sec.owner} · ОП ${sec.importance}${sec.salientVulnerable ? " · ⚠ ФЛАНГ" : ""}`;
  const stroke = isSelected ? "#fbbf24" : (OWNER_BADGE_STROKE[sec.owner] || "#64748b");

  ctx.font = "700 21px system-ui, -apple-system, sans-serif";
  const w1 = ctx.measureText(shortName).width;
  ctx.font = "600 16px system-ui, -apple-system, sans-serif";
  const w2 = ctx.measureText(sub).width;
  const pw = Math.min(324, Math.max(150, Math.max(w1, w2) + 34));
  const px = (c.width - pw) / 2;

  ctx.fillStyle = isSelected ? "rgba(30, 24, 10, 0.94)" : "rgba(15, 23, 36, 0.88)";
  ctx.strokeStyle = stroke;
  ctx.lineWidth = isSelected ? 4.5 : 2.6;
  drawRoundRect(ctx, px, 10, pw, 72, 14);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "700 20px system-ui, -apple-system, sans-serif";
  ctx.fillStyle = isSelected ? "#fef3c7" : "#f8fafc";
  ctx.fillText(shortName, c.width / 2, 34, pw - 22);

  ctx.font = "600 15px system-ui, -apple-system, sans-serif";
  ctx.fillStyle = sec.owner === "zsu" ? "#93c5fd" : sec.owner === "rf" ? "#fca5a5" : "#fcd34d";
  ctx.fillText(sub, c.width / 2, 62, pw - 22);

  if (sec.salientVulnerable) {
    const bx = px + pw - 6;
    const by = 14;
    ctx.fillStyle = "#dc2626";
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(bx, by, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = "800 17px system-ui, sans-serif";
    ctx.fillText("!", bx, by + 1);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createGeo25dCampaignView(container, callbacks = {}) {
  let sceneCtx = null;
  let camCtrl = null;
  let controls = null;
  let world = null;
  let terrain = null;
  let hexGrid = null;
  let controlOverlay = null; // { canvas, ctx, texture, material, mesh }
  let landmarksGroup = null;
  let sectorsGroup = null;
  let landmarkEntries = [];
  let sectorEntries = [];
  let pickables = [];
  let ro = null;

  let initialized = false;
  let disposed = false;
  let active = true;
  let loadingPromise = null;
  let topoUnderlay = false;
  let cameraPreset = "25d";
  let showHexGrid = true;
  let currentExag = 38.0;
  let needsRender = true;
  let rafId = null;
  let lastScaledDist = -1;

  let lastCampaignState = null;
  let selectedSectorId = "hostomel_bucha_irpin";
  let selectedHex = null;
  let sectorCentroidsM = new Map();

  function requestRender() {
    needsRender = true;
    if (active && !disposed && !rafId) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function updateSpriteScales() {
    if (!camCtrl) return;
    const dist = camCtrl.state.distance;
    const scale = Math.max(0.62, Math.min(2.2, dist / 165));
    for (const item of landmarkEntries) {
      item.sprite.scale.set(item.baseW * scale, item.baseH * scale, 1);
    }
    for (const item of sectorEntries) {
      item.sprite.scale.set(item.baseW * scale, item.baseH * scale, 1);
    }
    lastScaledDist = dist;
  }

  function tick() {
    rafId = null;
    if (!active || disposed || !sceneCtx || !camCtrl) return;
    if (Math.abs(camCtrl.state.distance - lastScaledDist) > 0.25) {
      updateSpriteScales();
      needsRender = true;
    }
    if (needsRender) {
      needsRender = false;
      sceneCtx.renderer.render(sceneCtx.scene, camCtrl.camera);
    }
  }

  function computeSectorCentroids() {
    sectorCentroidsM.clear();
    if (!world?.fmap?.hexGrid || !world?.fmap?.campaign?.sectors) return;
    const hg = world.fmap.hexGrid;
    const fmapSectors = world.fmap.campaign.sectors;
    const accum = fmapSectors.map(() => ({ sx: 0, sy: 0, n: 0 }));

    if (hg.sectorIdx) {
      for (let r = 0; r < hg.rows; r++) {
        for (let c = 0; c < hg.cols; c++) {
          const ch = hg.sectorIdx[r * hg.cols + c];
          if (!ch || ch === ".") continue;
          const idx = Number(ch);
          if (idx >= 0 && idx < accum.length) {
            const [mx, my] = world.hexCenterM(c, r);
            accum[idx].sx += mx;
            accum[idx].sy += my;
            accum[idx].n += 1;
          }
        }
      }
    }

    for (let i = 0; i < fmapSectors.length; i++) {
      const sec = fmapSectors[i];
      if (accum[i].n > 0) {
        sectorCentroidsM.set(sec.id, [accum[i].sx / accum[i].n, accum[i].sy / accum[i].n]);
      }
    }
  }

  function createControlOverlay() {
    const texW = 1024;
    const texH = Math.round((texW * world.heightM) / world.widthM);
    const canvas = document.createElement("canvas");
    canvas.width = texW;
    canvas.height = texH;
    const ctx = canvas.getContext("2d");

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;

    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const mesh = new THREE.Mesh(terrain.mesh.geometry, material);
    mesh.name = "campaignControlOverlay";
    mesh.renderOrder = 4;
    sceneCtx.worldRoot.add(mesh);

    controlOverlay = { canvas, ctx, texture, material, mesh, texW, texH };
  }

  function redrawControlOverlay() {
    if (!controlOverlay || !world?.fmap?.hexGrid) return;
    const { ctx, texW, texH, texture } = controlOverlay;
    const hg = world.fmap.hexGrid;
    const { widthM, heightM } = world;
    const fmapSectors = world.fmap.campaign?.sectors || [];

    const liveById = new Map((lastCampaignState?.sectors || []).map((s) => [s.id, s]));
    const palette = topoUnderlay ? OWNER_FILL_TOPO : OWNER_FILL_TACTICAL;

    ctx.clearRect(0, 0, texW, texH);

    const toPxX = (mx) => (mx / widthM) * texW;
    const toPxY = (my) => (my / heightM) * texH;

    const cosA = [];
    const sinA = [];
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      cosA.push(hg.hexS * Math.cos(a));
      sinA.push(hg.hexS * Math.sin(a));
    }

    const hostomelSet = new Set((hg.hostomelHexes || []).map(([c, r]) => `${c},${r}`));

    for (let r = 0; r < hg.rows; r++) {
      for (let c = 0; c < hg.cols; c++) {
        const idx = r * hg.cols + c;
        const sCh = hg.sectorIdx?.[idx];
        const sIdx = sCh && sCh !== "." ? Number(sCh) : -1;
        const fmapSec = sIdx >= 0 ? fmapSectors[sIdx] : null;
        const liveSec = fmapSec ? liveById.get(fmapSec.id) : null;

        let owner = "neutral";
        if (liveSec) {
          owner = liveSec.owner;
        } else if (hg.owners) {
          const ch = hg.owners[idx];
          owner = ch === "Z" ? "zsu" : ch === "R" ? "rf" : ch === "C" ? "contested" : "neutral";
        }

        const isSelSec = !!(liveSec && liveSec.id === selectedSectorId);
        const isSalient = !!(liveSec && liveSec.salientVulnerable);
        const fill = palette[owner];
        if (!fill && !isSelSec) continue;

        const [cx, cy] = world.hexCenterM(c, r);
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const px = toPxX(cx + cosA[i]);
          const py = toPxY(cy + sinA[i]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();

        if (fill) {
          ctx.fillStyle = fill;
          ctx.fill();
        }
        if (isSelSec) {
          ctx.fillStyle = "rgba(251, 191, 36, 0.20)";
          ctx.fill();
          ctx.strokeStyle = "rgba(251, 191, 36, 0.72)";
          ctx.lineWidth = 1.2;
          ctx.stroke();
        } else if (isSalient) {
          ctx.strokeStyle = "rgba(220, 38, 38, 0.65)";
          ctx.lineWidth = 1.1;
          ctx.stroke();
        } else if (hostomelSet.has(`${c},${r}`)) {
          ctx.strokeStyle = "rgba(255, 224, 92, 0.52)";
          ctx.lineWidth = 1.0;
          ctx.stroke();
        }
      }
    }

    texture.needsUpdate = true;
  }

  function buildCityLandmarks() {
    landmarksGroup = new THREE.Group();
    landmarksGroup.name = "campaignCityLandmarks";
    landmarkEntries = [];

    for (const lm of world.fmap.campaign?.landmarks || []) {
      const mx = lm.mx ?? lm.m?.[0];
      const my = lm.my ?? lm.m?.[1];
      if (mx == null || my == null) continue;
      const isAirfield = lm.kind === "airfield";
      const tex = makeCityTexture(lm.name, isAirfield);
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      const [wx, wy, wz] = world.mToWorld(mx, my, 0, currentExag);
      sprite.position.set(wx, wy + (isAirfield ? 5.6 : 3.2), wz);
      sprite.renderOrder = isAirfield ? 24 : 16;
      landmarksGroup.add(sprite);
      landmarkEntries.push({
        sprite,
        baseW: isAirfield ? 20 : 14.5,
        baseH: isAirfield ? 4.4 : 3.2,
      });
    }
    sceneCtx.worldRoot.add(landmarksGroup);
  }

  function disposeGroupChildren(group) {
    if (!group) return;
    while (group.children.length) {
      const ch = group.children.pop();
      if (ch.geometry) ch.geometry.dispose();
      if (ch.material) {
        if (ch.material.map) ch.material.map.dispose();
        ch.material.dispose();
      }
    }
  }

  function rebuildSectorBadges() {
    if (!world || !sectorsGroup) return;
    disposeGroupChildren(sectorsGroup);
    sectorEntries = [];
    pickables = [];

    const sectors = lastCampaignState?.sectors || world.fmap.campaign?.sectors || [];
    for (const sec of sectors) {
      const centroid = sectorCentroidsM.get(sec.id);
      if (!centroid) continue;
      const isSel = sec.id === selectedSectorId;
      const tex = makeSectorBadgeTexture(sec, isSel);
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      const [wx, wy, wz] = world.mToWorld(centroid[0], centroid[1], 0, currentExag);
      sprite.position.set(wx, wy + (isSel ? 8.5 : 6.4), wz);
      sprite.renderOrder = isSel ? 30 : 22;
      sprite.userData = {
        data: { pickType: "sector", sectorId: sec.id },
      };
      sectorsGroup.add(sprite);
      pickables.push(sprite);
      sectorEntries.push({
        sprite,
        baseW: isSel ? 30 : 25.5,
        baseH: isSel ? 8.5 : 7.2,
      });
    }
    updateSpriteScales();
  }

  function buildHexInfo(col, row) {
    const info = world.getStrategicHexInfo(col, row);
    if (!info) return null;
    const liveById = new Map((lastCampaignState?.sectors || []).map((s) => [s.id, s]));
    const liveSec = info.sector ? liveById.get(info.sector.id) : null;
    const elevM = Math.round(world.sampleElevationM(info.mx, info.my));
    return {
      ...info,
      elevM,
      liveSector: liveSec || null,
      owner: liveSec ? liveSec.owner : info.owner,
    };
  }

  async function ensureInit() {
    if (initialized) return;
    if (loadingPromise) return loadingPromise;

    loadingPromise = (async () => {
      if (disposed) return;
      sceneCtx = createScene(container);
      const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
      camCtrl = createCamera(aspect, requestRender);
      camCtrl.state.minDist = 42;
      camCtrl.state.maxDist = 340;

      world = await loadFmapUrl(NORTH_FMAP_URL);
      if (disposed) {
        dispose();
        return;
      }
      currentExag = world.defaultExag;
      computeSectorCentroids();

      terrain = createTerrain(world);
      if (topoUnderlay) terrain.setTextureMode("topo");
      sceneCtx.worldRoot.add(terrain.group);

      createControlOverlay();

      hexGrid = createHexGrid(world);
      hexGrid.group.visible = showHexGrid;
      sceneCtx.worldRoot.add(hexGrid.group);

      buildCityLandmarks();

      sectorsGroup = new THREE.Group();
      sectorsGroup.name = "campaignSectorBadges";
      sceneCtx.worldRoot.add(sectorsGroup);

      controls = createCameraControls(sceneCtx.renderer.domElement, camCtrl, {
        getTerrainMesh: () => terrain?.mesh || null,
        getPickables: () => pickables,
        onHover(res) {
          if (!active || disposed || !world) return;
          let hex = null;
          if (res?.kind === "terrain" && res.point) {
            const [mx, my] = world.worldToM(res.point.x, res.point.z);
            hex = world.mToHex(mx, my);
          }
          hexGrid?.setHoveredHex(hex);
          requestRender();
        },
        onSelect(res) {
          if (!active || disposed || !world) return;
          if (res?.kind === "symbol" && res.meta?.sectorId) {
            const secId = res.meta.sectorId;
            selectedSectorId = secId;
            const centroid = sectorCentroidsM.get(secId);
            if (centroid) {
              const hex = world.mToHex(centroid[0], centroid[1]);
              if (hex) {
                selectedHex = hex;
                hexGrid?.setSelectedHex(hex);
                callbacks.onHexSelect?.(buildHexInfo(hex[0], hex[1]));
              }
            }
            redrawControlOverlay();
            rebuildSectorBadges();
            requestRender();
            callbacks.onSectorSelect?.(secId);
            return;
          }
          if (res?.kind === "terrain" && res.point) {
            const [mx, my] = world.worldToM(res.point.x, res.point.z);
            const hex = world.mToHex(mx, my);
            if (hex) {
              selectedHex = hex;
              hexGrid?.setSelectedHex(hex);
              const info = buildHexInfo(hex[0], hex[1]);
              if (info?.sector?.id) {
                selectedSectorId = info.sector.id;
                redrawControlOverlay();
                rebuildSectorBadges();
                callbacks.onSectorSelect?.(info.sector.id);
              }
              callbacks.onHexSelect?.(info);
              requestRender();
            }
          }
        },
      });

      controls.setMapBounds(world.worldWidth, world.worldDepth);

      if (typeof ResizeObserver !== "undefined") {
        ro = new ResizeObserver(() => resize());
        ro.observe(container);
      }

      resetView();
      initialized = true;
      redrawControlOverlay();
      rebuildSectorBadges();
      requestRender();
    })();

    return loadingPromise;
  }

  function syncCampaignState(state, selId) {
    lastCampaignState = state || lastCampaignState;
    if (selId) selectedSectorId = selId;
    if (!initialized || disposed) return;
    redrawControlOverlay();
    rebuildSectorBadges();
    requestRender();
  }

  function setTopoUnderlay(enabled) {
    topoUnderlay = !!enabled;
    if (terrain && !disposed) {
      terrain.setTextureMode(topoUnderlay ? "topo" : "tactical");
      redrawControlOverlay();
      requestRender();
    }
    return topoUnderlay;
  }

  function setPreset(mode) {
    cameraPreset = mode === "top" ? "top" : "25d";
    if (!camCtrl || disposed) return cameraPreset;
    const t = camCtrl.state.target;
    if (cameraPreset === "top") {
      camCtrl.setPreset({ target: [t.x, 0, t.z], distance: Math.max(150, camCtrl.state.distance), pitch: 1.46, yaw: 0 });
    } else {
      camCtrl.setPreset({ target: [t.x, 0, t.z], distance: Math.min(205, Math.max(115, camCtrl.state.distance)), pitch: 0.78, yaw: 0 });
    }
    requestRender();
    return cameraPreset;
  }

  function resetView() {
    if (!camCtrl || disposed) return;
    const isNarrow = (container.clientWidth || window.innerWidth) < 640;
    camCtrl.setPreset({
      target: [0, 0, 8],
      distance: isNarrow ? 235 : 190,
      pitch: cameraPreset === "top" ? 1.46 : 0.80,
      yaw: 0,
    });
    requestRender();
  }

  function zoomBy(factor) {
    if (!controls || disposed) return;
    controls.zoomByFactor(factor);
    requestRender();
  }

  function setActive(v) {
    active = !!v;
    if (!active && rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    } else if (active && initialized && !disposed) {
      resize();
      requestRender();
    }
  }

  function resize() {
    if (!sceneCtx || !camCtrl || disposed) return;
    sceneCtx.resize(camCtrl.camera);
    requestRender();
  }

  function getDebugState() {
    return {
      initialized,
      disposed,
      active,
      topoUnderlay,
      cameraPreset,
      hexCols: world?.fmap?.hexGrid?.cols || 0,
      hexRows: world?.fmap?.hexGrid?.rows || 0,
      spacingM: world?.fmap?.hexGrid?.spacingM || 0,
      selectedSectorId,
      selectedHex,
      distance: camCtrl ? Math.round(camCtrl.state.distance * 10) / 10 : null,
      sectorCount: sectorEntries.length,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    active = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (ro) {
      ro.disconnect();
      ro = null;
    }
    if (controls?.dispose) controls.dispose();
    if (controlOverlay) {
      controlOverlay.texture.dispose();
      controlOverlay.material.dispose();
      controlOverlay = null;
    }
    disposeGroupChildren(landmarksGroup);
    disposeGroupChildren(sectorsGroup);
    if (hexGrid?.dispose) hexGrid.dispose();
    if (terrain?.dispose) terrain.dispose();
    if (sceneCtx?.renderer) {
      try {
        sceneCtx.renderer.dispose();
        sceneCtx.renderer.forceContextLoss?.();
      } catch (_) {}
      const dom = sceneCtx.renderer.domElement;
      if (dom && dom.parentNode) dom.parentNode.removeChild(dom);
    }
    sceneCtx = null;
    camCtrl = null;
    controls = null;
    world = null;
    terrain = null;
    hexGrid = null;
    landmarksGroup = null;
    sectorsGroup = null;
    landmarkEntries = [];
    sectorEntries = [];
    pickables = [];
  }

  return {
    init: ensureInit,
    syncCampaignState,
    setTopoUnderlay,
    getTopoUnderlay: () => topoUnderlay,
    setPreset,
    getPreset: () => cameraPreset,
    resetView,
    zoomBy,
    setActive,
    resize,
    getDebugState,
    dispose,
  };
}
