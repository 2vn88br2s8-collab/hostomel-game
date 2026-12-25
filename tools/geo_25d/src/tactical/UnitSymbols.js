/**
 * UnitSymbols.js — Genuine Nakaz 140 tactical symbols rendered offline via
 * tools/symbol_builder/order140_svg.js onto Three.js CanvasTexture billboards,
 * with smart camera-distance scaling, ground anchor pins, selection rings,
 * and strategic landmark/sector badges.
 */

import * as THREE from "../../vendor/three.module.min.js";
import { renderOrder140Svg, specFromGameKey } from "../../../symbol_builder/order140_svg.js";

function svgToCanvasTexture(svgString, labelText, { width = 384, height = 256, accentColor = "#ffd24c", badge = "" } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;

  function drawOverlay() {
    if (badge) {
      ctx.save();
      ctx.font = "700 18px system-ui, -apple-system, sans-serif";
      const bw = ctx.measureText(badge).width + 16;
      const bx = (width - bw) / 2;
      ctx.fillStyle = accentColor;
      ctx.beginPath();
      ctx.roundRect(bx, 6, bw, 24, 6);
      ctx.fill();
      ctx.fillStyle = "#0b1117";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(badge, width / 2, 18);
      ctx.restore();
    }
    if (labelText) {
      ctx.save();
      ctx.font = "600 19px system-ui, -apple-system, sans-serif";
      const text = labelText.length > 28 ? labelText.slice(0, 27) + "…" : labelText;
      const tw = ctx.measureText(text).width + 20;
      const tx = (width - tw) / 2;
      const ty = height - 40;
      ctx.fillStyle = "rgba(10, 16, 24, 0.84)";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(tx, ty, tw, 32, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#eef5ff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, width / 2, ty + 16);
      ctx.restore();
    }
    texture.needsUpdate = true;
  }

  const img = new Image();
  const encoded = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
  img.onload = () => {
    ctx.clearRect(0, 0, width, height);
    // Subtle dark halo behind symbol for terrain contrast
    const symSize = 156;
    const sx = (width - symSize) / 2;
    const sy = badge ? 34 : 24;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.65)";
    ctx.shadowBlur = 10;
    ctx.drawImage(img, sx, sy, symSize, symSize * (img.height / Math.max(1, img.width)));
    ctx.restore();
    drawOverlay();
  };
  img.src = encoded;
  drawOverlay();
  return texture;
}

function makeLabelTexture(text, { color = "#f2f7ff", bg = "rgba(12,18,26,0.78)", border = "rgba(255,255,255,0.28)", dotColor = null } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 72;
  const ctx = canvas.getContext("2d");

  ctx.font = "600 24px system-ui, -apple-system, sans-serif";
  const tw = Math.min(290, ctx.measureText(text).width + (dotColor ? 38 : 26));
  const x = (320 - tw) / 2;
  const y = 14;
  ctx.fillStyle = bg;
  ctx.strokeStyle = border;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x, y, tw, 42, 9);
  ctx.fill();
  ctx.stroke();

  if (dotColor) {
    ctx.fillStyle = dotColor;
    ctx.beginPath();
    ctx.arc(x + 17, y + 21, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 160 + (dotColor ? 6 : 0), y + 21);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildUnitSpec(unit) {
  const aff = unit.side === "zsu" ? "friendly" : "hostile";
  const key = unit.type === "mech" && unit.side === "rf" ? "bmd" : unit.type;
  const base = specFromGameKey(key, { affiliation: aff });
  if (unit.type === "hq") {
    base.echelon = "battalion";
    base.hqStaff = true;
  } else if (unit.type === "atgm" || unit.type === "manpads" || unit.type === "recon") {
    base.echelon = "squad";
  } else {
    base.echelon = "platoon";
  }
  return base;
}

function buildSectorSpec(sector) {
  const aff = sector.owner === "zsu" ? "friendly" : sector.owner === "rf" ? "hostile" : "assumed_friendly";
  const isAirfield = sector.id === "hostomel_bucha_irpin";
  return {
    affiliation: aff,
    mainIcon: isAirfield ? "infantry" : sector.owner === "rf" ? "mechanized" : "mechanized",
    sector1: isAirfield ? "air_assault" : undefined,
    echelon: "brigade",
    uniqueDesignation: sector.lane === "left" ? "ЗХ" : sector.lane === "center" ? "ЦН" : "СХ",
  };
}

export function createUnitSymbols(world) {
  const group = new THREE.Group();
  group.name = "tacticalSymbolsGroup";
  const pickables = [];
  const items = [];
  const disposables = [];

  // Selection ring (reusable)
  const ringGeo = new THREE.RingGeometry(1.1, 1.45, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffd24c,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
  });
  const selRing = new THREE.Mesh(ringGeo, ringMat);
  selRing.visible = false;
  selRing.renderOrder = 30;
  group.add(selRing);
  disposables.push(ringGeo, ringMat);

  const stemGeo = new THREE.CylinderGeometry(0.08, 0.08, 1, 6);
  stemGeo.translate(0, 0.5, 0);
  disposables.push(stemGeo);

  let currentExag = world.defaultExag;
  let selectedItem = null;

  function addSymbolEntry({ mx, my, svg, label, badge, accentColor, meta, baseSize, stemHeight }) {
    const tex = svgToCanvasTexture(svg, label, { accentColor, badge });
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.renderOrder = 25;
    sprite.userData = { pickType: meta.pickType, data: meta };

    const stemMat = new THREE.MeshBasicMaterial({ color: accentColor, transparent: true, opacity: 0.7 });
    const stem = new THREE.Mesh(stemGeo, stemMat);

    group.add(stem);
    group.add(sprite);
    pickables.push(sprite);
    disposables.push(tex, mat, stemMat);

    const entry = { mx, my, sprite, stem, meta, baseSize, stemHeight, isLabel: false };
    items.push(entry);
    return entry;
  }

  function addLandmarkLabel({ mx, my, text, dotColor, border, lift, baseSize }) {
    const tex = makeLabelTexture(text, { dotColor, border });
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.renderOrder = 18;
    group.add(sprite);
    disposables.push(tex, mat);
    items.push({ mx, my, sprite, stem: null, meta: null, baseSize, stemHeight: lift, isLabel: true });
  }

  if (!world.isStrategic && world.fmap.scenario) {
    // --- TACTICAL HOSTOMEL UNITS (Nakaz 140) ---
    for (const u of world.fmap.scenario.units || []) {
      const centerM = world.hexCenterM(u.x, u.y);
      if (!centerM) continue;
      const spec = buildUnitSpec(u);
      const svg = renderOrder140Svg(spec, { size: 160, strokeWidth: 2.6 });
      const accent = u.side === "zsu" ? "#4fc3ff" : "#ff6b6b";
      addSymbolEntry({
        mx: centerM[0],
        my: centerM[1],
        svg,
        label: u.name,
        badge: u.side === "zsu" ? "ЗСУ" : "РФ",
        accentColor: accent,
        meta: { pickType: "unit", unit: u, spec, hex: [u.x, u.y] },
        baseSize: 7.2,
        stemHeight: 2.2,
      });
    }

    // Tactical Key Points
    for (const kp of world.fmap.scenario.keyPoints || []) {
      const centerM = world.hexCenterM(kp.x, kp.y);
      if (!centerM) continue;
      const isObj = kp.kind === "objective" || kp.kind === "bridge";
      addLandmarkLabel({
        mx: centerM[0],
        my: centerM[1],
        text: kp.label,
        dotColor: isObj ? "#ffd24c" : "#a8c7e8",
        border: isObj ? "rgba(255, 210, 76, 0.7)" : "rgba(255,255,255,0.22)",
        lift: 1.5,
        baseSize: isObj ? 12.5 : 10.0,
      });
    }
  } else if (world.isStrategic && world.fmap.campaign) {
    // --- STRATEGIC NORTHERN THEATER SECTORS (Nakaz 140) ---
    for (const s of world.fmap.campaign.sectors || []) {
      const spec = buildSectorSpec(s);
      const svg = renderOrder140Svg(spec, { size: 160, strokeWidth: 2.8 });
      const accent = s.owner === "zsu" ? "#4fc3ff" : s.owner === "rf" ? "#ff6b6b" : "#ffca3a";
      const badge = s.owner === "zsu" ? "ЗСУ" : s.owner === "rf" ? "РФ" : "БІЙ";
      addSymbolEntry({
        mx: s.centerM[0],
        my: s.centerM[1],
        svg,
        label: s.name.split("(")[0].trim(),
        badge,
        accentColor: accent,
        meta: { pickType: "sector", sector: s, spec },
        baseSize: 13.5,
        stemHeight: 4.5,
      });
    }

    // Strategic Cities & Landmarks
    for (const l of world.fmap.campaign.landmarks || []) {
      const isCapital = l.kind === "city" || l.kind === "airfield";
      addLandmarkLabel({
        mx: l.mx,
        my: l.my,
        text: l.name,
        dotColor: l.kind === "airfield" ? "#ffd24c" : l.kind === "city" ? "#ffffff" : "#89b4dc",
        border: l.kind === "airfield" ? "rgba(255,210,76,0.85)" : "rgba(255,255,255,0.25)",
        lift: 1.8,
        baseSize: isCapital ? 14.0 : 10.2,
      });
    }
  }

  function reposition(exag) {
    currentExag = exag;
    for (const it of items) {
      const [wx, wy, wz] = world.mToWorld(it.mx, it.my, 0, exag);
      if (it.stem) {
        it.stem.position.set(wx, wy, wz);
        it.stem.scale.set(1, it.stemHeight, 1);
      }
      it.sprite.position.set(wx, wy + it.stemHeight + (it.isLabel ? 0.6 : it.baseSize * 0.36), wz);
    }
    if (selectedItem) {
      const [wx, wy, wz] = world.mToWorld(selectedItem.mx, selectedItem.my, 0, exag);
      selRing.position.set(wx, wy + 0.35, wz);
    }
  }

  function updateScale(cameraDistance) {
    const zoomFactor = Math.max(0.52, Math.min(1.85, cameraDistance / (world.isStrategic ? 190 : 110)));
    for (const it of items) {
      if (it.isLabel) {
        const w = it.baseSize * zoomFactor;
        it.sprite.scale.set(w, w * (72 / 320), 1);
      } else {
        const sz = it.baseSize * zoomFactor;
        it.sprite.scale.set(sz * 1.5, sz, 1);
        const [wx, wy, wz] = world.mToWorld(it.mx, it.my, 0, currentExag);
        it.sprite.position.set(wx, wy + it.stemHeight + sz * 0.34, wz);
      }
    }
    const rScale = Math.max(0.8, zoomFactor * (world.isStrategic ? 2.4 : 1.4));
    selRing.scale.set(rScale, rScale, rScale);
  }

  function setSelected(meta) {
    selectedItem = items.find((it) => it.meta && it.meta === meta) || null;
    if (!selectedItem) {
      selRing.visible = false;
      return;
    }
    const [wx, wy, wz] = world.mToWorld(selectedItem.mx, selectedItem.my, 0, currentExag);
    selRing.position.set(wx, wy + 0.35, wz);
    selRing.visible = true;
  }

  reposition(world.defaultExag);

  return {
    group,
    pickables,
    count: items.filter((i) => !i.isLabel).length,
    reposition,
    updateExaggeration: reposition,
    updateScale,
    setSelected,
    dispose() {
      for (const d of disposables) d.dispose?.();
    },
  };
}
