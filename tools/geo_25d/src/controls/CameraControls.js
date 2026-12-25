/**
 * CameraControls.js — Smooth 2.5D tactical camera controls (mouse + multi-touch pan,
 * 2-finger pinch-to-zoom, tilt, rotate) + raycasting for hex hover/selection and symbols.
 */

import * as THREE from "../../vendor/three.module.min.js";

export function createCameraControls(domElement, camCtrl, callbacks = {}) {
  const { state, camera, apply } = camCtrl;
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  // Multi-touch pointer tracking: pointerId -> { x, y, startX, startY, button, shiftKey, pointerType }
  const pointers = new Map();
  let dragMode = "pan"; // "pan" | "orbit"
  let singleMoved = false;
  let gestureWasMultiTouch = false;
  let prevPinchDist = 0;
  let prevMidX = 0;
  let prevMidY = 0;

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

  function zoomIn() {
    zoomByFactor(0.8);
  }

  function zoomOut() {
    zoomByFactor(1.25);
  }

  function initPinchState() {
    const iter = pointers.values();
    const p1 = iter.next().value;
    const p2 = iter.next().value;
    if (!p1 || !p2) {
      prevPinchDist = 0;
      return;
    }
    prevPinchDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    prevMidX = (p1.x + p2.x) * 0.5;
    prevMidY = (p1.y + p2.y) * 0.5;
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
    try { domElement.setPointerCapture?.(ev.pointerId); } catch {}
    pointers.set(ev.pointerId, {
      x: ev.clientX,
      y: ev.clientY,
      startX: ev.clientX,
      startY: ev.clientY,
      button: ev.button,
      shiftKey: ev.shiftKey,
      pointerType: ev.pointerType,
    });

    if (pointers.size === 1) {
      singleMoved = false;
      gestureWasMultiTouch = false;
      dragMode = ev.button === 2 || ev.button === 1 || ev.shiftKey ? "orbit" : "pan";
    } else if (pointers.size === 2) {
      gestureWasMultiTouch = true;
      singleMoved = true;
      initPinchState();
    }
  }

  function onPointerMove(ev) {
    if (!pointers.has(ev.pointerId)) {
      if (ev.pointerType !== "touch") {
        const res = pickAt(ev);
        callbacks.onHover?.(res);
      }
      return;
    }

    const p = pointers.get(ev.pointerId);
    const dx = ev.clientX - p.x;
    const dy = ev.clientY - p.y;
    p.x = ev.clientX;
    p.y = ev.clientY;

    if (pointers.size === 1) {
      if (!gestureWasMultiTouch) {
        if (Math.hypot(p.x - p.startX, p.y - p.startY) >= 10) {
          singleMoved = true;
        }
        if (dragMode === "orbit") orbitByPixels(dx, dy);
        else panByPixels(dx, dy);
      } else {
        panByPixels(dx, dy);
      }
      return;
    }

    if (pointers.size >= 2) {
      const iter = pointers.values();
      const p1 = iter.next().value;
      const p2 = iter.next().value;
      const currDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const midX = (p1.x + p2.x) * 0.5;
      const midY = (p1.y + p2.y) * 0.5;

      if (prevPinchDist > 5 && currDist > 5) {
        const rawFactor = prevPinchDist / currDist;
        const clamped = Math.max(0.75, Math.min(1.33, rawFactor));
        zoomByFactor(clamped);
      }
      panByPixels(midX - prevMidX, midY - prevMidY);

      prevPinchDist = currDist;
      prevMidX = midX;
      prevMidY = midY;
    }
  }

  function endPointer(ev, allowTap) {
    const p = pointers.get(ev.pointerId);
    if (!p) return;

    const wasTap =
      allowTap &&
      pointers.size === 1 &&
      !gestureWasMultiTouch &&
      !singleMoved &&
      (p.pointerType === "touch" || p.button === 0);

    pointers.delete(ev.pointerId);
    try { domElement.releasePointerCapture?.(ev.pointerId); } catch {}

    if (pointers.size >= 2) {
      initPinchState();
    } else if (pointers.size === 0) {
      gestureWasMultiTouch = false;
      prevPinchDist = 0;
    }

    if (wasTap) {
      const res = pickAt(ev);
      callbacks.onSelect?.(res);
    }
  }

  function onPointerUp(ev) { endPointer(ev, true); }
  function onPointerCancel(ev) { endPointer(ev, false); }
  function onLostPointerCapture(ev) { if (pointers.has(ev.pointerId)) endPointer(ev, false); }
  function onDblClick(ev) { callbacks.onDoubleClick?.(pickAt(ev)); }
  function onWheel(ev) { ev.preventDefault(); zoomByFactor(ev.deltaY > 0 ? 1.1 : 0.91); }
  function onContextMenu(ev) { ev.preventDefault(); }
  function onKeyDown(ev) { if (ev.target?.tagName !== "INPUT" && ev.target?.tagName !== "SELECT") keys.add(ev.code); }
  function onKeyUp(ev) { keys.delete(ev.code); }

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
  domElement.addEventListener("pointercancel", onPointerCancel);
  domElement.addEventListener("lostpointercapture", onLostPointerCapture);
  domElement.addEventListener("dblclick", onDblClick);
  domElement.addEventListener("wheel", onWheel, { passive: false });
  domElement.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);

  return {
    setMapBounds,
    zoomByFactor,
    zoomIn,
    zoomOut,
    tick,
    dispose() {
      domElement.removeEventListener("pointerdown", onPointerDown);
      domElement.removeEventListener("pointermove", onPointerMove);
      domElement.removeEventListener("pointerup", onPointerUp);
      domElement.removeEventListener("pointercancel", onPointerCancel);
      domElement.removeEventListener("lostpointercapture", onLostPointerCapture);
      domElement.removeEventListener("dblclick", onDblClick);
      domElement.removeEventListener("wheel", onWheel);
      domElement.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    },
  };
}
