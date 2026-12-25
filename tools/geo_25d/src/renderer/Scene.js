/**
 * Scene.js — Three.js WebGL renderer, lighting presets (Day / Dusk / Night-Thermal),
 * atmospheric fog, and resize handling.
 */

import * as THREE from "../../vendor/three.module.min.js";

export const LIGHTING_MODES = {
  day: {
    label: "День",
    bg: 0x1a2634,
    fogColor: 0x26384b,
    fogDensity: 0.0022,
    sunColor: 0xfff5e4,
    sunIntensity: 1.45,
    sunPos: [-110, 140, -90],
    hemiSky: 0xaad0f5,
    hemiGround: 0x3b4236,
    hemiIntensity: 0.72,
    exposure: 1.08,
    terrainTint: 0xffffff,
  },
  dusk: {
    label: "Сумерки",
    bg: 0x161623,
    fogColor: 0x2a2335,
    fogDensity: 0.0028,
    sunColor: 0xffa66b,
    sunIntensity: 1.25,
    sunPos: [-150, 58, 70],
    hemiSky: 0x7369a8,
    hemiGround: 0x241d22,
    hemiIntensity: 0.58,
    exposure: 0.98,
    terrainTint: 0xefd8c8,
  },
  thermal: {
    label: "Ночь / ТПВ",
    bg: 0x060b0f,
    fogColor: 0x081318,
    fogDensity: 0.0032,
    sunColor: 0x67e8c3,
    sunIntensity: 0.95,
    sunPos: [-80, 130, -60],
    hemiSky: 0x1c5c52,
    hemiGround: 0x071519,
    hemiIntensity: 0.65,
    exposure: 1.05,
    terrainTint: 0x56b8a0,
  },
};

export function createScene(container) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(LIGHTING_MODES.day.bg);
  scene.fog = new THREE.FogExp2(LIGHTING_MODES.day.fogColor, LIGHTING_MODES.day.fogDensity);

  const isMobile = window.innerWidth <= 760;
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
  renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = LIGHTING_MODES.day.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const hemi = new THREE.HemisphereLight(
    LIGHTING_MODES.day.hemiSky,
    LIGHTING_MODES.day.hemiGround,
    LIGHTING_MODES.day.hemiIntensity
  );
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(LIGHTING_MODES.day.sunColor, LIGHTING_MODES.day.sunIntensity);
  sun.position.set(...LIGHTING_MODES.day.sunPos);
  sun.castShadow = true;
  const shadowRes = isMobile ? 1024 : 2048;
  sun.shadow.mapSize.set(shadowRes, shadowRes);
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 520;
  const d = 150;
  sun.shadow.camera.left = -d;
  sun.shadow.camera.right = d;
  sun.shadow.camera.top = d;
  sun.shadow.camera.bottom = -d;
  sun.shadow.bias = -0.0006;
  scene.add(sun);

  const fill = new THREE.DirectionalLight(0x88b4e6, 0.3);
  fill.position.set(100, 70, 110);
  scene.add(fill);

  // Subtle dark tactical skirt/base plane beneath the map
  const worldRoot = new THREE.Group();
  worldRoot.name = "worldRoot";
  scene.add(worldRoot);

  let currentMode = "day";
  function setLightingMode(mode, terrainMaterial = null) {
    const cfg = LIGHTING_MODES[mode] || LIGHTING_MODES.day;
    currentMode = mode;
    scene.background.setHex(cfg.bg);
    scene.fog.color.setHex(cfg.fogColor);
    scene.fog.density = cfg.fogDensity;
    sun.color.setHex(cfg.sunColor);
    sun.intensity = cfg.sunIntensity;
    sun.position.set(...cfg.sunPos);
    hemi.color.setHex(cfg.hemiSky);
    hemi.groundColor.setHex(cfg.hemiGround);
    hemi.intensity = cfg.hemiIntensity;
    renderer.toneMappingExposure = cfg.exposure;
    if (terrainMaterial) {
      terrainMaterial.color.setHex(cfg.terrainTint);
    }
  }

  function resize(camera) {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  return {
    scene,
    renderer,
    worldRoot,
    lights: { sun, hemi, fill },
    getLightingMode: () => currentMode,
    setLightingMode,
    resize,
  };
}
