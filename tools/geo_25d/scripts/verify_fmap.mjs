#!/usr/bin/env node
/**
 * verify_fmap.mjs — Automated verification of FMAP v0.1 packages, hex alignment with engine/hex.js,
 * and 100% offline guarantee across all runtime files in tools/geo_25d/.
 */

import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { parseFmap } from "../src/map/FmapReader.js";
import { buildWorldModel } from "../src/map/MapLoader.js";
import * as engineHex from "../../../engine/hex.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GEO_DIR = path.resolve(__dirname, "..");

async function main() {
  console.log("=== 1. Verifying FMAP v0.1 packages ===");
  const northRaw = fs.readFileSync(path.join(GEO_DIR, "data/north_theater.fmap"), "utf8");
  const northFmap = await parseFmap(northRaw, { verifyHash: true });
  assert.equal(northFmap.format, "FMAP");
  assert.equal(northFmap.version, "0.1");
  assert.equal(northFmap.checksumResult.valid, true, "north_theater checksum valid");
  assert.ok(northFmap.dem.maxM - northFmap.dem.minM > 150, "north_theater DEM has real relief");
  assert.equal(northFmap.campaign.sectors.length, 9);
  assert.equal(northFmap.campaign.lanes.length, 3);
  assert.equal(northFmap.campaign.landmarks.length, 14);
  assert.ok(northFmap.hexGrid, "north_theater has 5 km hexGrid");
  assert.equal(northFmap.hexGrid.spacingM, 5000, "north_theater hex spacing is 5000 m");
  assert.equal(northFmap.hexGrid.flatTop, true, "north_theater hexGrid is flatTop");
  assert.equal(northFmap.hexGrid.oddQ, true, "north_theater hexGrid is odd-q");
  assert.equal(northFmap.hexGrid.owners.length, northFmap.hexGrid.cols * northFmap.hexGrid.rows, "north_theater owners length matches cols*rows");
  const northWorld = buildWorldModel(northFmap);
  for (const [sc, sr] of [[0, 0], [northFmap.hexGrid.cols - 1, northFmap.hexGrid.rows - 1], [Math.floor(northFmap.hexGrid.cols / 2), Math.floor(northFmap.hexGrid.rows / 2)]]) {
    const [smx, smy] = northWorld.hexCenterM(sc, sr);
    const [bc, br] = northWorld.mToHex(smx, smy);
    assert.equal(bc, sc, `strategic mToHex col mismatch at (${sc},${sr})`);
    assert.equal(br, sr, `strategic mToHex row mismatch at (${sc},${sr})`);
  }
  console.log(
    `  [OK] north_theater.fmap: DEM ${northFmap.dem.cols}x${northFmap.dem.rows} (${northFmap.dem.minM}..${northFmap.dem.maxM}m), 5km hexGrid ${northFmap.hexGrid.cols}x${northFmap.hexGrid.rows} (${northFmap.hexGrid.cols * northFmap.hexGrid.rows} hexes), ` +
    `${northFmap.campaign.sectors.length} sectors, ${northFmap.vectors.rivers.length} NE rivers, ${northFmap.vectors.roads.length} NE roads`
  );

  const hostRaw = fs.readFileSync(path.join(GEO_DIR, "data/hostomel.fmap"), "utf8");
  const hostFmap = await parseFmap(hostRaw, { verifyHash: true });
  assert.equal(hostFmap.format, "FMAP");
  assert.equal(hostFmap.version, "0.1");
  assert.equal(hostFmap.checksumResult.valid, true, "hostomel checksum valid");
  assert.ok(hostFmap.dem.maxM - hostFmap.dem.minM > 50, "hostomel DEM has real relief");
  assert.ok(hostFmap.vectors.buildings.length > 15000, "real OSM buildings present");
  assert.equal(hostFmap.hexGrid.cols, engineHex.HEX_COLS);
  assert.equal(hostFmap.hexGrid.rows, engineHex.HEX_ROWS);
  console.log(
    `  [OK] hostomel.fmap: DEM ${hostFmap.dem.cols}x${hostFmap.dem.rows} (${hostFmap.dem.minM}..${hostFmap.dem.maxM}m), ` +
    `${hostFmap.vectors.buildings.length} buildings, ${hostFmap.vectors.roads.length} roads, ${hostFmap.vectors.forests.length} forests`
  );

  console.log("\n=== 2. Verifying exact hex coordinate alignment with engine/hex.js ===");
  const hostWorld = buildWorldModel(hostFmap);
  const testCoords = [
    [0, 0], [184, 119], [72, 25], [128, 42], [149, 79],
    ...hostFmap.scenario.units.map((u) => [u.x, u.y]),
  ];
  for (const [col, row] of testCoords) {
    const [emx, emy] = engineHex.hexCenterM(col, row);
    const [wmx, wmy] = hostWorld.hexCenterM(col, row);
    assert.ok(Math.abs(emx - wmx) < 1e-6 && Math.abs(emy - wmy) < 1e-6, `hexCenterM mismatch at (${col},${row})`);

    const [backCol, backRow] = hostWorld.mToHex(wmx, wmy);
    assert.equal(backCol, col, `mToHex col mismatch at (${col},${row})`);
    assert.equal(backRow, row, `mToHex row mismatch at (${col},${row})`);

    const [elat, elon] = engineHex.hexCenterLatLng(col, row);
    const [wlat, wlon] = hostWorld.mToLatLng(wmx, wmy);
    assert.ok(Math.abs(elat - wlat) < 1e-7 && Math.abs(elon - wlon) < 1e-7, `latLng mismatch at (${col},${row})`);
  }
  console.log(`  [OK] Verified ${testCoords.length} hex coordinates match engine/hex.js to < 1e-6 m`);

  console.log("\n=== 3. Verifying zero external URLs in runtime code ===");
  const runtimeFiles = [path.join(GEO_DIR, "index.html")];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name.endsWith(".js")) runtimeFiles.push(p);
    }
  }
  walk(path.join(GEO_DIR, "src"));
  const urlRe = /https?:\/\/|\/\/cdn\./i;
  for (const f of runtimeFiles) {
    const txt = fs.readFileSync(f, "utf8");
    // Strip XML namespace URLs like http://www.w3.org/2000/svg
    const cleaned = txt.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, "");
    assert.ok(!urlRe.test(cleaned), `External URL found in runtime file: ${f}`);
  }
  console.log(`  [OK] Checked ${runtimeFiles.length} runtime files — 0 external URLs`);
  console.log("\nALL FMAP & OFFLINE CHECKS PASSED.");
}

main().catch((err) => {
  console.error("VERIFICATION FAILED:", err);
  process.exit(1);
});
