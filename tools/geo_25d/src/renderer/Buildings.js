/**
 * Buildings.js — High-performance 2.5D extruded OSM buildings via THREE.InstancedMesh.
 * Renders all real OSM building footprints with true position, orientation, size, and type height.
 */

import * as THREE from "../../vendor/three.module.min.js";

const KIND_COLORS = [
  new THREE.Color(0xc8a586), // 0: house / residential (warm stucco/terracotta)
  new THREE.Color(0x9ca8b8), // 1: apartments (concrete slate)
  new THREE.Color(0x7c8d9e), // 2: industrial / Antonov hangars (steel grey)
  new THREE.Color(0xd2bc92), // 3: commercial / public (sandstone ochre)
];

export function createBuildings(world) {
  const list = world.fmap.vectors?.buildings || [];
  const group = new THREE.Group();
  group.name = "buildingsGroup";

  if (!list.length) {
    return {
      group,
      count: 0,
      updateExaggeration() {},
      dispose() {},
    };
  }

  const geo = new THREE.BoxGeometry(1, 1, 1);
  // Shift geometry so y=0 is ground base
  geo.translate(0, 0.5, 0);

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.08,
  });

  const mesh = new THREE.InstancedMesh(geo, mat, list.length);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  const dummy = new THREE.Object3D();
  const s = world.worldScale;
  const hBoost = 1.9; // gentle 2.5D architectural legibility boost

  // Pre-set instance colors
  for (let i = 0; i < list.length; i++) {
    const kind = list[i][6] || 0;
    const base = KIND_COLORS[kind] || KIND_COLORS[0];
    // Deterministic slight shade variation per building
    const jitter = 0.92 + ((i * 37) % 17) * 0.01;
    const col = base.clone().multiplyScalar(jitter);
    mesh.setColorAt(i, col);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  function updateExaggeration(exag) {
    for (let i = 0; i < list.length; i++) {
      const [mx, my, w, d, angle, h] = list[i];
      const [wx, wy, wz] = world.mToWorld(mx, my, -0.4, exag);
      dummy.position.set(wx, wy, wz);
      dummy.rotation.set(0, -angle, 0);
      dummy.scale.set(Math.max(0.06, w * s), Math.max(0.08, h * s * hBoost), Math.max(0.06, d * s));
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
    count: list.length,
    updateExaggeration,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
