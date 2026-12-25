/**
 * Camera.js — Oblique 2.5D perspective camera with smooth spherical orbit state.
 */

import * as THREE from "../../vendor/three.module.min.js";

export function createCamera(aspect = 16 / 9, onChange = null) {
  const camera = new THREE.PerspectiveCamera(42, aspect, 0.25, 1800);
  const state = {
    target: new THREE.Vector3(0, 0, 0),
    distance: 160,
    pitch: 0.82, // radians from horizontal (~47 deg oblique 2.5D)
    yaw: 0.0,    // 0 = north-up
    minDist: 14,
    maxDist: 380,
    minPitch: 0.28,
    maxPitch: 1.48,
  };

  function apply() {
    const horiz = state.distance * Math.cos(state.pitch);
    const vert = state.distance * Math.sin(state.pitch);
    camera.position.set(
      state.target.x + horiz * Math.sin(state.yaw),
      state.target.y + vert,
      state.target.z + horiz * Math.cos(state.yaw)
    );
    camera.lookAt(state.target);
    if (onChange) onChange();
  }

  function setPreset({ target = [0, 0, 0], distance = 160, pitch = 0.82, yaw = 0 } = {}) {
    state.target.set(target[0], target[1], target[2]);
    state.distance = Math.max(state.minDist, Math.min(state.maxDist, distance));
    state.pitch = Math.max(state.minPitch, Math.min(state.maxPitch, pitch));
    state.yaw = yaw;
    apply();
  }

  apply();
  return { camera, state, apply, setPreset };
}
