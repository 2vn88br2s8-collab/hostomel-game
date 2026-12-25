/**
 * Vegetation.js — 2.5D woodland canopy volumes placed strictly inside real OSM forest polygons.
 * Uses THREE.InstancedMesh for crisp 60 FPS rendering on tactical maps.
 */

import * as THREE from "../../vendor/three.module.min.js";

function pointInPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1];
    const xj = pts[j][0], yj = pts[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function createVegetation(world) {
  const forests = world.fmap.vectors?.forests || [];
  const group = new THREE.Group();
  group.name = "vegetationGroup";

  if (!forests.length || world.isStrategic) {
    return {
      group,
      count: 0,
      updateExaggeration() {},
      dispose() {},
    };
  }

  // Deterministically sample tree clusters inside real OSM forest polygons
  const trees = [];
  const stepM = 72; // ~72m spacing between stylized tactical tree clusters
  const maxTrees = 12000;

  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (const f of forests) {
    const pts = f.pts;
    if (!pts || pts.length < 3) continue;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (maxX - minX < 25 || maxY - minY < 25) continue;

    for (let y = minY + stepM * 0.4; y < maxY && trees.length < maxTrees; y += stepM) {
      for (let x = minX + stepM * 0.4; x < maxX && trees.length < maxTrees; x += stepM) {
        const jx = x + (rand() - 0.5) * stepM * 0.55;
        const jy = y + (rand() - 0.5) * stepM * 0.55;
        if (jx < 0 || jx > world.widthM || jy < 0 || jy > world.heightM) continue;
        if (pointInPoly(jx, jy, pts)) {
          trees.push([jx, jy, 14 + rand() * 11, 14 + rand() * 12, rand()]);
        }
      }
    }
  }

  if (!trees.length) {
    return { group, count: 0, updateExaggeration() {}, dispose() {} };
  }

  const geo = new THREE.ConeGeometry(1, 1.55, 6);
  geo.translate(0, 0.72, 0);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
    flatShading: true,
  });

  const mesh = new THREE.InstancedMesh(geo, mat, trees.length);
  mesh.receiveShadow = true;

  const palette = [
    new THREE.Color(0x284e2e),
    new THREE.Color(0x325d36),
    new THREE.Color(0x224328),
    new THREE.Color(0x3a6739),
  ];
  for (let i = 0; i < trees.length; i++) {
    mesh.setColorAt(i, palette[i % palette.length]);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  const dummy = new THREE.Object3D();
  const s = world.worldScale;

  function updateExaggeration(exag) {
    for (let i = 0; i < trees.length; i++) {
      const [mx, my, radM, hM, r] = trees[i];
      const [wx, wy, wz] = world.mToWorld(mx, my, -0.3, exag);
      dummy.position.set(wx, wy, wz);
      dummy.rotation.set(0, r * Math.PI * 2, 0);
      dummy.scale.set(radM * s, hM * s * 1.45, radM * s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  updateExaggeration(world.defaultExag);
  group.add(mesh);

  return {
    group,
    mesh,
    count: trees.length,
    updateExaggeration,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
