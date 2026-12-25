/**
 * CameraControls.js — Smooth 2.5D tactical camera controls (pan, zoom, tilt, rotate)
 * + raycasting for hex hover/selection, unit selection, and sector click/double-click.
 */

import * as THREE from "../../vendor/three.module.min.js";

export function createCameraControls(domElement, camCtrl, callbacks = {}) {
  const { state, camera, apply } = camCtrl;
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  let dragging = false;
  let dragMode = "pan"; // "pan" | "orbit"
  let moved = false;
  let lastX = 0;
  let lastY = 0;
  let activeBounds = { halfW: 120, halfD: 90 };

  const keys = new Set();

  function setMapBounds(worldWidth, worldDepth) {
    activeBounds = { halfW: worldWidth * 0.55, halfD: worldDepth * 0.55 };
  }

  function clampTarget() {
    state.target.x = Math.max(-activeBounds.halfW, Math.min(activeBounds.halfW, state.target.x));
    state.target.z = Math.max(-activeBounds.halfD, Math.min(activeBounds.halfD, state.target.z));
  }

  function panByPixels(dx, dy) {
    const panSpeed = state.distance * 0.00145;
    const cosY = Math.cos(state.yaw);
    const sinY = Math.sin(state.yaw);
    // Screen right = (cosY, 0, -sinY), Screen forward (up) = (-sinY, 0, -cosY)
    state.target.x += (-dx * cosY - dy * sinY) * panSpeed;
    state.target.z += (dx * sinY - dy * cosY) * panSpeed;
    clampTarget();
    apply();
  }

  function orbitByPixels(dx, dy) {
    state.yaw -= dx * 0.0065;
    state.pitch = Math.max(state.minPitch, Math.min(state.maxPitch, state.pitch + dy * 0.0055));
    apply();
  }

  function zoomByFactor(factor) {
    state.distance = Math.max(state.minDist, Math.min(state.maxDist, state.distance * factor));
    apply();
  }

  function updateNdc(ev) {
    const rect = domElement.getBoundingClientRect();
    ndc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  }

  function pickAt(ev) {
    updateNdc(ev);
    raycaster.setFromCamera(ndc, camera);

    const pickables = callbacks.getPickables?.() || [];
    if (pickables.length) {
      const symHits = raycaster.intersectObjects(pickables, false);
      if (symHits.length > 0) {
        return { kind: "symbol", hit: symHits[0], meta: symHits[0].object.userData?.data };
      }
    }

    const terrainMesh = callbacks.getTerrainMesh?.();
    if (terrainMesh) {
      const hits = raycaster.intersectObject(terrainMesh, false);
      if (hits.length > 0) {
        return { kind: "terrain", point: hits[0].point };
      }
    }
    return null;
  }

  function onPointerDown(ev) {
    domElement.setPointerCapture?.(ev.pointerId);
    dragging = true;
    moved = false;
    lastX = ev.clientX;
    lastY = ev.clientY;
    dragMode = ev.button === 2 || ev.button === 1 || ev.shiftKey ? "orbit" : "pan";
  }

  function onPointerMove(ev) {
    if (dragging) {
      const dx = ev.clientX - lastX;
      const dy = ev.clientY - lastY;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (dragMode === "orbit") orbitByPixels(dx, dy);
      else panByPixels(dx, dy);
      return;
    }
    const res = pickAt(ev);
    callbacks.onHover?.(res);
  }

  function onPointerUp(ev) {
    if (!dragging) return;
    dragging = false;
    domElement.releasePointerCapture?.(ev.pointerId);
    if (!moved && ev.button === 0) {
      const res = pickAt(ev);
      callbacks.onSelect?.(res);
    }
  }

  function onDblClick(ev) {
    const res = pickAt(ev);
    callbacks.onDoubleClick?.(res);
  }

  function onWheel(ev) {
    ev.preventDefault();
    const factor = ev.deltaY > 0 ? 1.1 : 0.91;
    zoomByFactor(factor);
  }

  function onContextMenu(ev) {
    ev.preventDefault();
  }

  function onKeyDown(ev) {
    if (ev.target?.tagName === "INPUT" || ev.target?.tagName === "SELECT") return;
    keys.add(ev.code);
  }

  function onKeyUp(ev) {
    keys.delete(ev.code);
  }

  function tick(dt) {
    if (!keys.size) return;
    const speed = state.distance * 0.75 * dt;
    let changed = false;
    if (keys.has("KeyW") || keys.has("ArrowUp")) { panByPixels(0, speed * 4.5); changed = true; }
    if (keys.has("KeyS") || keys.has("ArrowDown")) { panByPixels(0, -speed * 4.5); changed = true; }
    if (keys.has("KeyA") || keys.has("ArrowLeft")) { panByPixels(speed * 4.5, 0); changed = true; }
    if (keys.has("KeyD") || keys.has("ArrowRight")) { panByPixels(-speed * 4.5, 0); changed = true; }
    if (keys.has("KeyQ")) { state.yaw += 1.2 * dt; changed = true; }
    if (keys.has("KeyE")) { state.yaw -= 1.2 * dt; changed = true; }
    if (keys.has("KeyR")) { state.pitch = Math.min(state.maxPitch, state.pitch + 0.9 * dt); changed = true; }
    if (keys.has("KeyF")) { state.pitch = Math.max(state.minPitch, state.pitch - 0.9 * dt); changed = true; }
    if (changed) apply();
  }

  domElement.addEventListener("pointerdown", onPointerDown);
  domElement.addEventListener("pointermove", onPointerMove);
  domElement.addEventListener("pointerup", onPointerUp);
  domElement.addEventListener("dblclick", onDblClick);
  domElement.addEventListener("wheel", onWheel, { passive: false });
  domElement.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);

  return {
    setMapBounds,
    zoomByFactor,
    tick,
    dispose() {
      domElement.removeEventListener("pointerdown", onPointerDown);
      domElement.removeEventListener("pointermove", onPointerMove);
      domElement.removeEventListener("pointerup", onPointerUp);
      domElement.removeEventListener("dblclick", onDblClick);
      domElement.removeEventListener("wheel", onWheel);
      domElement.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    },
  };
}
