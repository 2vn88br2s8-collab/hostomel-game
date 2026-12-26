/**
 * HexGrid.js — Exact 185x120 flat-top odd-q tactical hex grid draped over the real DEM,
 * matching data/map_hex.json & engine/hex.js coordinates, with hover and selection highlights.
 */

import * as THREE from "../../vendor/three.module.min.js";

export function createHexGrid(world) {
  const hg = world.fmap.hexGrid;
  const group = new THREE.Group();
  group.name = "hexGridGroup";

  if (!hg) {
    return {
      group,
      hasGrid: false,
      setHoveredHex() {},
      setSelectedHex() {},
      updateExaggeration() {},
      dispose() {},
    };
  }

  const { cols, rows, hexS } = hg;
  const liftM = world.isStrategic ? 260.0 : 4.0; // scale-aware lift above DEM to eliminate z-fighting
  const ringExtraLiftM = world.isStrategic ? 140.0 : 2.5;

  // Build deduplicated edge list (each hex draws edges 0,1,2 + boundary edges on col=0 / row=0)
  const edgePairsM = [];
  const cosA = [], sinA = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    cosA.push(hexS * Math.cos(a));
    sinA.push(hexS * Math.sin(a));
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const [cx, cy] = world.hexCenterM(c, r);
      // Edges 0..2 cover internal shared edges cleanly; add 3..5 only on outer borders
      for (let e = 0; e < 6; e++) {
        if (e >= 3 && c > 0 && r > 0) continue;
        const i0 = e;
        const i1 = (e + 1) % 6;
        edgePairsM.push(cx + cosA[i0], cy + sinA[i0], cx + cosA[i1], cy + sinA[i1]);
      }
    }
  }

  const segVerts = new Float32Array((edgePairsM.length / 2) * 3);
  const gridGeo = new THREE.BufferGeometry();
  gridGeo.setAttribute("position", new THREE.BufferAttribute(segVerts, 3));

  const gridMat = new THREE.LineDashedMaterial({
    color: 0xe6f2ff,
    transparent: true,
    opacity: world.isStrategic ? 0.46 : 0.15,
    // Strategic 5 km edges are ~1.9 world units long: short dashes give ~4 thin dashes per edge.
    dashSize: world.isStrategic ? 0.26 : 0.42,
    gapSize: world.isStrategic ? 0.2 : 0.36,
    depthWrite: false,
  });
  const gridLines = new THREE.LineSegments(gridGeo, gridMat);
  gridLines.renderOrder = 2;
  group.add(gridLines);

  // Hover & selection hex rings
  function makeHexRing(color, opacity) {
    const arr = new Float32Array(7 * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: false });
    const line = new THREE.Line(geo, mat);
    line.visible = false;
    line.renderOrder = 20;
    return { line, geo, mat, hex: null };
  }

  const hoverRing = makeHexRing(0x60d5ff, 0.9);
  const selectRing = makeHexRing(0xffd24c, 1.0);
  group.add(hoverRing.line);
  group.add(selectRing.line);

  let currentExag = world.defaultExag;

  function updateRing(ring, col, row) {
    if (col == null || row == null) {
      ring.hex = null;
      ring.line.visible = false;
      return;
    }
    ring.hex = [col, row];
    const [cx, cy] = world.hexCenterM(col, row);
    const pos = ring.geo.attributes.position;
    for (let i = 0; i <= 6; i++) {
      const k = i % 6;
      const [wx, wy, wz] = world.mToWorld(cx + cosA[k], cy + sinA[k], liftM + ringExtraLiftM, currentExag);
      pos.setXYZ(i, wx, wy, wz);
    }
    pos.needsUpdate = true;
    ring.line.visible = true;
  }

  function updateExaggeration(exag) {
    currentExag = exag;
    const pos = gridGeo.attributes.position.array;
    let p = 0;
    for (let i = 0; i < edgePairsM.length; i += 4) {
      const [x0, y0, z0] = world.mToWorld(edgePairsM[i], edgePairsM[i + 1], liftM, exag);
      const [x1, y1, z1] = world.mToWorld(edgePairsM[i + 2], edgePairsM[i + 3], liftM, exag);
      pos[p++] = x0; pos[p++] = y0; pos[p++] = z0;
      pos[p++] = x1; pos[p++] = y1; pos[p++] = z1;
    }
    gridGeo.attributes.position.needsUpdate = true;
    gridLines.computeLineDistances();
    if (hoverRing.hex) updateRing(hoverRing, hoverRing.hex[0], hoverRing.hex[1]);
    if (selectRing.hex) updateRing(selectRing, selectRing.hex[0], selectRing.hex[1]);
  }

  updateExaggeration(world.defaultExag);

  return {
    group,
    hasGrid: true,
    setHoveredHex(hex) {
      updateRing(hoverRing, hex?.[0], hex?.[1]);
    },
    setSelectedHex(hex) {
      updateRing(selectRing, hex?.[0], hex?.[1]);
    },
    updateExaggeration,
    dispose() {
      gridGeo.dispose();
      gridMat.dispose();
      hoverRing.geo.dispose();
      hoverRing.mat.dispose();
      selectRing.geo.dispose();
      selectRing.mat.dispose();
    },
  };
}
