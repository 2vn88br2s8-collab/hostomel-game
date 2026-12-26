// ui/geo25d_campaign_view.js — 2.5D-карта Північного ТВД для окна Кампании / ЛБЗ.
// Загружает tools/geo_25d/data/north_theater.fmap (сетка 5-км гексов 83×47, реальный DEM),
// синхронизирует раскраску контроля 5-км гексов с живыми секторами кампании, поддерживает
// тонкую пунктирную сетку 5-км гексов, выразительную линию фронта (ЛБС) и тач/мышь управление.
// Старая топоподложка на стратегической карте ТВД не используется — только чистый 2.5D-рельеф.

import * as THREE from "../tools/geo_25d/vendor/three.module.min.js";
import { loadFmapUrl } from "../tools/geo_25d/src/map/MapLoader.js";
import { createScene } from "../tools/geo_25d/src/renderer/Scene.js";
import { createCamera } from "../tools/geo_25d/src/renderer/Camera.js";
import { createTerrain } from "../tools/geo_25d/src/renderer/Terrain.js";
import { createHexGrid } from "../tools/geo_25d/src/renderer/HexGrid.js";
import { createCameraControls } from "../tools/geo_25d/src/controls/CameraControls.js";

const NORTH_FMAP_URL = "./tools/geo_25d/data/north_theater.fmap";

// Заметно прозрачная заливка контроля: рельеф, реки, озёра, дороги и города читаются сквозь неё.
const OWNER_FILL = {
  zsu: "rgba(52, 138, 246, 0.11)",
  rf: "rgba(228, 62, 62, 0.11)",
  contested: "rgba(245, 168, 36, 0.14)",
  neutral: "rgba(100, 116, 139, 0.0)",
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

  ctx.fillStyle = isAirfield ? "rgba(28, 22, 8, 0.88)" : "rgba(18, 24, 18, 0.84)";
  ctx.strokeStyle = isAirfield ? "#fbbf24" : "rgba(243, 244, 238, 0.32)";
  ctx.lineWidth = isAirfield ? 2.4 : 1.6;
  drawRoundRect(ctx, px, 10, pw, 36, 9);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isAirfield ? "#fbbf24" : "#93c5fd";
  ctx.beginPath();
  ctx.arc(px + 15, 28, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
  ctx.shadowBlur = 3;
  ctx.fillStyle = "#f3f4ee";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(name, px + 26, 29, 195);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const BATTLE_SHORT_TAG = {
  hostomel_2022_02_24: "⚔ Гостомель",
  irpin_m07_bridge_2022: "⚔ Мост М-07",
  moshchun_2022: "⚔ Мощун",
};

// Бои, которые действительно относятся к сектору (миссия с sectorId == id сектора).
// sector.scenarioId — запасная привязка к чужому бою, на плашках её не показываем.
function dedicatedBattleTag(sec, missions) {
  const list = (Array.isArray(missions) ? missions : []).filter((m) => m && m.sectorId === sec.id && m.category !== "tutorial");
  return list.map((m) => BATTLE_SHORT_TAG[m.id] || ("⚔ " + String(m.shortTitle || m.title || "").split(" (")[0])).join(" / ");
}

function makeSectorBadgeTexture(sec, isSelected, missions) {
  const c = document.createElement("canvas");
  c.width = 360;
  c.height = 104;
  const ctx = c.getContext("2d");

  const shortName = String(sec.name || sec.id).split("(")[0].trim();
  const battleTag = dedicatedBattleTag(sec, missions);
  const sub = `${OWNER_SHORT[sec.owner] || sec.owner} · ОП ${sec.importance}${battleTag ? " · " + battleTag : ""}${sec.salientVulnerable ? " · ⚠" : ""}`;
  const stroke = isSelected ? "#60a5fa" : (OWNER_BADGE_STROKE[sec.owner] || "#64748b");

  ctx.font = "700 20px system-ui, -apple-system, sans-serif";
  const w1 = ctx.measureText(shortName).width;
  ctx.font = "600 15px system-ui, -apple-system, sans-serif";
  const w2 = ctx.measureText(sub).width;
  const pw = Math.min(344, Math.max(166, Math.max(w1, w2) + 38));
  const px = (c.width - pw) / 2;

  ctx.fillStyle = isSelected ? "rgba(23, 37, 64, 0.92)" : "rgba(18, 24, 18, 0.86)";
  ctx.strokeStyle = stroke;
  ctx.lineWidth = isSelected ? 4.2 : 2.6;
  drawRoundRect(ctx, px, 12, pw, 76, 15);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "700 20px system-ui, -apple-system, sans-serif";
  ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
  ctx.shadowBlur = 3;
  ctx.fillStyle = "#f3f4ee";
  ctx.fillText(shortName, c.width / 2, 37, pw - 24);

  ctx.font = "600 14.5px system-ui, -apple-system, sans-serif";
  ctx.fillStyle = sec.owner === "zsu" ? "#93c5fd" : sec.owner === "rf" ? "#fca5a5" : "#fcd34d";
  ctx.fillText(sub, c.width / 2, 66, pw - 24);

  if (sec.salientVulnerable) {
    const bx = px + pw - 6;
    const by = 16;
    ctx.fillStyle = "#dc2626";
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2.4;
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
  // Старая топоподложка на стратегической карте ТВД отключена (всегда чистый 2.5D-рельеф).
  const topoUnderlay = false;
  let cameraPreset = "25d";
  let showHexGrid = true;
  let currentExag = 38.0;
  let needsRender = true;
  let rafId = null;
  let lastScaledDist = -1;

  let lastCampaignState = null;
  let selectedSectorId = "hostomel_bucha_irpin";
  let sectorChosen = false; // гексы выбранного сектора — только после явного выбора
  let selectedHex = null;
  let lastGridAlpha = -1;
  let hexScreenPx = 0;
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
    const narrow = (container.clientWidth || window.innerWidth) < 640;
    // На ПК плашки не уменьшаем ниже базового размера, чтобы подписи читались на дальнем виде.
    const scale = Math.max(narrow ? 0.8 : 1.0, Math.min(2.2, dist / 165));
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
    if (initialized && controlOverlay) {
      const px = hexSpacingScreenPx();
      const a = showHexGrid ? Math.max(0, Math.min(1, (px - HEX_SHOW_PX_25D) / 6)) : 0;
      if (Math.abs(a - lastGridAlpha) > 0.01) {
        redrawControlOverlay();
        needsRender = true;
      }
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
    const texW = 2048;
    const texH = Math.round((texW * world.heightM) / world.widthM);
    const canvas = document.createElement("canvas");
    canvas.width = texW;
    canvas.height = texH;
    const ctx = canvas.getContext("2d");

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    // Без мипмапов: тонкий пунктир сетки не замыливается в сплошную линию на маленьком экране телефона.
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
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
    const palette = OWNER_FILL;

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

        const isSelSec = sectorChosen && !!(liveSec && liveSec.id === selectedSectorId);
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
          ctx.fillStyle = "rgba(251, 191, 36, 0.08)";
          ctx.fill();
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

    hexScreenPx = hexSpacingScreenPx();
    const gridAlpha = showHexGrid ? Math.max(0, Math.min(1, (hexScreenPx - HEX_SHOW_PX_25D) / 6)) : 0;
    lastGridAlpha = gridAlpha;
    if (gridAlpha > 0) drawDashedHexGrid(ctx, toPxX, toPxY, cosA, sinA, gridAlpha);
    if (sectorChosen) drawSelectedSectorHexes(ctx, toPxX, toPxY, cosA, sinA);
    drawFrontlineOnOverlay(ctx, toPxX, toPxY);

    texture.needsUpdate = true;
  }

  // Тонкая пунктирная сетка 5-км гексов (рисуется в текстуре оверлея — всегда 1 px, без ограничений WebGL linewidth).
  // Порог: глобальная сетка появляется, когда шаг 5-км гекса на экране ≥ этого значения (px).
  const HEX_SHOW_PX_25D = 20;

  function hexSpacingScreenPx() {
    if (!camCtrl || !world?.fmap?.hexGrid || !sceneCtx) return 0;
    const hg = world.fmap.hexGrid;
    const cam = camCtrl.camera;
    cam.updateMatrixWorld();
    const c = Math.floor(hg.cols / 2);
    const r = Math.floor(hg.rows / 2);
    const c2 = c + 1 < hg.cols ? c + 1 : c - 1;
    const projPt = (cc, rr) => {
      const [mx, my] = world.hexCenterM(cc, rr);
      const [wx, wy, wz] = world.mToWorld(mx, my, 0, currentExag);
      const v = new THREE.Vector3(wx, wy, wz).project(cam);
      const el = sceneCtx.renderer.domElement;
      return [(v.x * 0.5 + 0.5) * el.clientWidth, (-v.y * 0.5 + 0.5) * el.clientHeight];
    };
    const a = projPt(c, r);
    const b = projPt(c2, r);
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
  }

  function hexSectorId25d(c, r) {
    const hg = world.fmap.hexGrid;
    const fmapSectors = world.fmap.campaign?.sectors || [];
    const ch = hg.sectorIdx?.[r * hg.cols + c];
    const i = ch && ch !== "." ? Number(ch) : -1;
    return i >= 0 && fmapSectors[i] ? fmapSectors[i].id : null;
  }

  // Тонкий пунктирный контур гексов только выбранного сектора (виден и на обзорном масштабе).
  function drawSelectedSectorHexes(ctx, toPxX, toPxY, cosA, sinA) {
    const hg = world.fmap.hexGrid;
    const narrow = (container.clientWidth || window.innerWidth) < 640;
    ctx.save();
    ctx.strokeStyle = "rgba(255, 214, 120, 0.95)";
    ctx.lineWidth = narrow ? 2.4 : 2.0;
    ctx.setLineDash(narrow ? [9, 7] : [8, 6]);
    ctx.beginPath();
    for (let r = 0; r < hg.rows; r++) {
      for (let c = 0; c < hg.cols; c++) {
        if (hexSectorId25d(c, r) !== selectedSectorId) continue;
        const [cx, cy] = world.hexCenterM(c, r);
        for (let i = 0; i < 6; i++) {
          const px = toPxX(cx + cosA[i]);
          const py = toPxY(cy + sinA[i]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawDashedHexGrid(ctx, toPxX, toPxY, cosA, sinA, alpha = 1) {
    const hg = world.fmap.hexGrid;
    ctx.save();
    ctx.globalAlpha = alpha;
    // Текстура 2048 px ужимается на экране (~0.5×), поэтому штрих ~11 px текстуры ≈ 5–6 px экрана.
    const narrow = (container.clientWidth || window.innerWidth) < 640;
    ctx.strokeStyle = narrow ? "rgba(240, 247, 255, 0.7)" : "rgba(236, 244, 255, 0.55)";
    ctx.lineWidth = narrow ? 2.6 : 1.8;
    ctx.setLineDash(narrow ? [16, 11] : [11, 8]);
    ctx.beginPath();
    for (let r = 0; r < hg.rows; r++) {
      for (let c = 0; c < hg.cols; c++) {
        const [cx, cy] = world.hexCenterM(c, r);
        for (let e = 0; e < 6; e++) {
          if (e >= 3 && c > 0 && r > 0) continue;
          const i1 = (e + 1) % 6;
          ctx.moveTo(toPxX(cx + cosA[e]), toPxY(cy + sinA[e]));
          ctx.lineTo(toPxX(cx + cosA[i1]), toPxY(cy + sinA[i1]));
        }
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  // ---- Линия фронта (ЛБС) -----------------------------------------------------
  function hexOwnerResolver() {
    const hg = world.fmap.hexGrid;
    const fmapSectors = world.fmap.campaign?.sectors || [];
    const liveById = new Map((lastCampaignState?.sectors || []).map((s) => [s.id, s]));
    return (c, r) => {
      if (c < 0 || r < 0 || c >= hg.cols || r >= hg.rows) return null;
      const idx = r * hg.cols + c;
      const sCh = hg.sectorIdx?.[idx];
      const sIdx = sCh && sCh !== "." ? Number(sCh) : -1;
      const fmapSec = sIdx >= 0 ? fmapSectors[sIdx] : null;
      const liveSec = fmapSec ? liveById.get(fmapSec.id) : null;
      if (liveSec?.owner) return liveSec.owner;
      const ch = hg.owners?.[idx];
      return ch === "Z" ? "zsu" : ch === "R" ? "rf" : ch === "C" ? "contested" : "neutral";
    };
  }

  function sideOf(owner) {
    if (owner === "rf") return "rf";
    if (owner === "zsu" || owner === "contested") return "ua";
    return "neutral";
  }

  // Рёбра 5-км гексов на стыке (ЗСУ | спорные) ↔ РФ — живая граница контроля.
  function collectFrontEdgesM() {
    const hg = world.fmap.hexGrid;
    const ownerAt = hexOwnerResolver();
    const cosA = [], sinA = [];
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      cosA.push(hg.hexS * Math.cos(a));
      sinA.push(hg.hexS * Math.sin(a));
    }
    const edges = [];
    const seen = new Set();
    for (let r = 0; r < hg.rows; r++) {
      for (let c = 0; c < hg.cols; c++) {
        const side = sideOf(ownerAt(c, r));
        if (side === "neutral") continue;
        const [cx, cy] = world.hexCenterM(c, r);
        for (let e = 0; e < 6; e++) {
          const i1 = (e + 1) % 6;
          const x0 = cx + cosA[e], y0 = cy + sinA[e];
          const x1 = cx + cosA[i1], y1 = cy + sinA[i1];
          const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
          const nb = world.mToHex(mx + (mx - cx) * 0.3, my + (my - cy) * 0.3);
          if (!nb || (nb[0] === c && nb[1] === r)) continue;
          const other = sideOf(ownerAt(nb[0], nb[1]));
          if (other === "neutral" || other === side) continue;
          const k0 = `${Math.round(x0)},${Math.round(y0)}`;
          const k1 = `${Math.round(x1)},${Math.round(y1)}`;
          const key = k0 < k1 ? `${k0}|${k1}` : `${k1}|${k0}`;
          if (seen.has(key)) continue;
          seen.add(key);
          edges.push([x0, y0, x1, y1]);
        }
      }
    }
    return edges;
  }

  // Сшиваем отдельные рёбра гексов в непрерывные ломаные линии фронта.
  function chainEdges(edges) {
    const key = (x, y) => `${Math.round(x)},${Math.round(y)}`;
    const adj = new Map();
    const pts = new Map();
    edges.forEach((e, i) => {
      const a = key(e[0], e[1]), b = key(e[2], e[3]);
      pts.set(a, [e[0], e[1]]);
      pts.set(b, [e[2], e[3]]);
      if (!adj.has(a)) adj.set(a, []);
      if (!adj.has(b)) adj.set(b, []);
      adj.get(a).push({ i, to: b });
      adj.get(b).push({ i, to: a });
    });
    const used = new Array(edges.length).fill(false);
    const chains = [];
    const walk = (start) => {
      const chain = [pts.get(start)];
      let cur = start;
      for (;;) {
        const nxt = (adj.get(cur) || []).find((l) => !used[l.i]);
        if (!nxt) break;
        used[nxt.i] = true;
        chain.push(pts.get(nxt.to));
        cur = nxt.to;
        if (cur === start) break;
      }
      if (chain.length >= 2) chains.push(chain);
    };
    for (const [k, links] of adj) if (links.length !== 2) walk(k);
    for (let i = 0; i < edges.length; i++) {
      if (!used[i]) walk(key(edges[i][0], edges[i][1]));
    }
    return chains;
  }

  // Сглаживание Чайкина: убирает «лесенку» гекс-рёбер, линия фронта становится плавной.
  function smoothChain(chain, iterations = 3) {
    let pts = chain;
    const closed = pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1;
    for (let it = 0; it < iterations; it++) {
      if (pts.length < 3) break;
      const out = [];
      if (!closed) out.push(pts[0]);
      const n = closed ? pts.length - 1 : pts.length - 1;
      for (let i = 0; i < n; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        if (!closed && i === 0) {
          out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
          out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
          continue;
        }
        out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
        out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
      }
      if (!closed) out.push(pts[pts.length - 1]);
      else out.push(out[0]);
      pts = out;
    }
    return pts;
  }

  // Скользящее среднее по длине линии: гасит «волну» гексовой лесенки, сохраняя ход ЛБС.
  function relaxChain(chain, radiusM = 3200, stepM = 700) {
    if (chain.length < 3) return chain;
    const closed = chain.length > 3 && Math.hypot(chain[0][0] - chain[chain.length - 1][0], chain[0][1] - chain[chain.length - 1][1]) < 1;
    // resample by arc length
    const src = chain;
    const rs = [src[0]];
    for (let i = 0; i < src.length - 1; i++) {
      const a = src[i], b = src[i + 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.round(len / stepM));
      for (let k = 1; k <= n; k++) rs.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    }
    const n = rs.length;
    const rad = Math.max(1, Math.round(radiusM / stepM));
    const out = [];
    const last = closed ? n - 1 : n;
    for (let i = 0; i < last; i++) {
      if (!closed && (i === 0 || i === last - 1)) { out.push(rs[i]); continue; }
      let sx = 0, sy = 0, w = 0;
      for (let d = -rad; d <= rad; d++) {
        let j = i + d;
        if (closed) j = ((j % last) + last) % last;
        else if (j < 0 || j >= last) continue;
        const wt = 1 - Math.abs(d) / (rad + 1);
        sx += rs[j][0] * wt; sy += rs[j][1] * wt; w += wt;
      }
      out.push([sx / w, sy / w]);
    }
    if (closed) out.push(out[0]);
    return out;
  }

  // Линия фронта (ЛБС) рисуется в текстуре оверлея, лежащей прямо на рельефе:
  // плавная лента по живой границе гексов (ЗСУ/спорные) ↔ РФ.
  function drawFrontlineOnOverlay(ctx, toPxX, toPxY) {
    if (!world?.fmap?.hexGrid) return;
    const narrow = (container.clientWidth || window.innerWidth) < 640;
    const k = narrow ? 2.3 : 1.0;
    const stroke = (lines, width, color) => {
      if (!lines.length) return;
      ctx.save();
      ctx.beginPath();
      for (const line of lines) {
        if (!line || line.length < 2) continue;
        ctx.moveTo(toPxX(line[0][0]), toPxY(line[0][1]));
        for (let i = 1; i < line.length; i++) ctx.lineTo(toPxX(line[i][0]), toPxY(line[i][1]));
      }
      ctx.lineWidth = width * k;
      ctx.strokeStyle = color;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.restore();
    };

    const liveLines = chainEdges(collectFrontEdgesM()).map((ch) => smoothChain(relaxChain(ch, 4600), 2));
    const flotLines = (world.fmap.vectors?.flotSegments || [])
      .map((seg) => (Array.isArray(seg) ? seg : seg?.pts))
      .filter((seg) => Array.isArray(seg) && seg.length >= 2);

    // Архивная ЛБЗ DeepStateMap — тонкий тёмно-красный ориентир.
    stroke(flotLines, 2.2, "rgba(90, 10, 10, 0.55)");

    // Живая ЛБС: мягкое свечение, тёмная окантовка, яркая красно-оранжевая лента, светлая сердцевина.
    stroke(liveLines, 22, "rgba(255, 59, 47, 0.20)");
    stroke(liveLines, 12, "rgba(18, 2, 2, 0.95)");
    stroke(liveLines, 7, "rgba(255, 42, 31, 1)");
    stroke(liveLines, 2.2, "rgba(255, 214, 190, 0.95)");
  }

  function buildCityLandmarks() {
    landmarksGroup = new THREE.Group();
    landmarksGroup.name = "campaignCityLandmarks";
    landmarkEntries = [];
    const cityK = (container.clientWidth || window.innerWidth) < 640 ? 1.0 : 1.4;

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
        baseW: (isAirfield ? 24 : 18) * cityK,
        baseH: (isAirfield ? 5.3 : 4.0) * cityK,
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
    const badgeK = (container.clientWidth || window.innerWidth) < 640 ? 1.0 : 1.45;
    for (const sec of sectors) {
      const centroid = sectorCentroidsM.get(sec.id);
      if (!centroid) continue;
      const isSel = sec.id === selectedSectorId;
      const tex = makeSectorBadgeTexture(sec, isSel && sectorChosen, callbacks.missions);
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
        baseW: (isSel && sectorChosen ? 33 : 28.5) * badgeK,
        baseH: (isSel && sectorChosen ? 9.4 : 8.1) * badgeK,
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
      // Телефон: жесты одним/двумя пальцами обрабатывает карта, а не прокрутка страницы.
      if (sceneCtx.renderer?.domElement) {
        sceneCtx.renderer.domElement.style.touchAction = "none";
      }
      container.style.touchAction = "none";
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

      terrain = createTerrain(world, { cleanStrategicBase: true });
      terrain.setTextureMode("tactical");
      sceneCtx.worldRoot.add(terrain.group);

      createControlOverlay();

      hexGrid = createHexGrid(world);
      hexGrid.group.visible = showHexGrid;
      // Пунктирная сетка рисуется в оверлее (тонкая, чёткая); 3D-линии сетки скрываем, кольца hover/выбора оставляем.
      for (const ch of hexGrid.group.children) {
        if (ch.isLineSegments) ch.visible = false;
      }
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
            sectorChosen = true;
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
                sectorChosen = true;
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

  function syncCampaignState(state, selId, chosen) {
    lastCampaignState = state || lastCampaignState;
    if (selId) selectedSectorId = selId;
    if (typeof chosen === "boolean") sectorChosen = chosen;
    if (!initialized || disposed) return;
    redrawControlOverlay();
    rebuildSectorBadges();
    requestRender();
  }

  // Совместимость с campaign_screen.js: кнопка «Топокарта» на стратегической карте ТВД — безопасный no-op.
  function setTopoUnderlay(_enabled) {
    if (terrain && !disposed && terrain.getTextureMode?.() !== "tactical") {
      terrain.setTextureMode("tactical");
      requestRender();
    }
    return false;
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

  function focusSector(sectorId) {
    if (!sectorId) return false;
    selectedSectorId = sectorId;
    sectorChosen = true;
    if (!world || !camCtrl || disposed) return false;
    const centroid = sectorCentroidsM.get(sectorId);
    if (!centroid) return false;
    const [wx, , wz] = world.mToWorld(centroid[0], centroid[1], 0, currentExag);
    const isNarrow = (container.clientWidth || window.innerWidth) < 640;
    camCtrl.setPreset({
      target: [wx, 0, wz],
      distance: isNarrow ? 155 : 128,
      pitch: cameraPreset === "top" ? 1.46 : 0.78,
      yaw: 0,
    });
    const hex = world.mToHex(centroid[0], centroid[1]);
    if (hex) {
      selectedHex = hex;
      hexGrid?.setSelectedHex(hex);
    }
    redrawControlOverlay();
    rebuildSectorBadges();
    requestRender();
    return true;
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
      sectorChosen,
      hexScreenPx: Math.round(hexScreenPx * 10) / 10,
      globalHexes: lastGridAlpha > 0,
      gridAlpha: Math.round(Math.max(0, lastGridAlpha) * 100) / 100,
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
    focusSector,
    zoomBy,
    setActive,
    resize,
    getDebugState,
    dispose,
  };
}
