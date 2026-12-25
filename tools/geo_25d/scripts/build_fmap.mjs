#!/usr/bin/env node
/**
 * build_fmap.mjs — Reproducible offline FMAP v0.1 builder for FragO Geo 2.5D.
 *
 * Builds two self-contained offline map packages using ONLY real data sources:
 *   1. tools/geo_25d/data/north_theater.fmap
 *      - Real DEM: AWS Mapzen Terrarium elevation tiles (z=8, 28.0..33.2E x 50.0..52.15N)
 *      - Real Vectors: Natural Earth 10m rivers, lakes, and roads clipped to theater bounds
 *      - Campaign Data: data/campaign/kyiv_2022_test.json (sectors, lanes, FLOT, landmarks)
 *   2. tools/geo_25d/data/hostomel.fmap
 *      - Real DEM: AWS Mapzen Terrarium elevation tiles (z=12, Hostomel tactical bounds)
 *      - Real OSM Vectors: tools/osm_cells/osm_buildings.json + tools/osm_cells/osm_cover.json
 *      - Exact Hex Grid: data/map_hex.json + data/cells_hex.json + engine/hex.js projection
 *      - Real Units & Key Points: data/scenario_hex.json
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const OUT_DIR = path.resolve(__dirname, "../data");
const CACHE_DIR = path.resolve("/tmp/frago_geo_25d_cache");

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(CACHE_DIR, { recursive: true });

/* ------------------------------------------------------------------ */
/* Pure-Node PNG decoder (8-bit RGB / RGBA / Grayscale, non-interlaced) */
/* ------------------------------------------------------------------ */
function decodePng(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) throw new Error("Not a PNG file");
  }
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idatChunks = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
  }
  if (bitDepth !== 8) throw new Error("Unsupported PNG bitDepth: " + bitDepth);
  const bpp = colorType === 2 ? 3 : colorType === 6 ? 4 : colorType === 0 ? 1 : 0;
  if (!bpp) throw new Error("Unsupported PNG colorType: " + colorType);

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const out = new Uint8Array(width * height * bpp);

  function paeth(a, b, c) {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  }

  let src = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[src++];
    const rowStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[src++];
      const a = x >= bpp ? out[rowStart + x - bpp] : 0;
      const b = y > 0 ? out[rowStart - stride + x] : 0;
      const c = x >= bpp && y > 0 ? out[rowStart - stride + x - bpp] : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paeth(a, b, c)) & 0xff;
      out[rowStart + x] = recon;
    }
  }
  return { width, height, bpp, data: out };
}

/* ------------------------------------------------------------------ */
/* Web Mercator Slippy Tile math + AWS Mapzen Terrarium DEM fetcher   */
/* ------------------------------------------------------------------ */
function lonLatToTileF(lon, lat, z) {
  const n = 2 ** z;
  const x = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

async function fetchCached(url, cacheName) {
  const p = path.join(CACHE_DIR, cacheName);
  if (fs.existsSync(p)) return fs.readFileSync(p);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Fetch failed ${res.status} for ${url}`);
  const arr = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(p, arr);
  return arr;
}

async function sampleTerrariumDem({ west, east, south, north }, cols, rows, zoom) {
  const tl = lonLatToTileF(west, north, zoom);
  const br = lonLatToTileF(east, south, zoom);
  const minTx = Math.floor(tl.x), maxTx = Math.floor(br.x);
  const minTy = Math.floor(tl.y), maxTy = Math.floor(br.y);

  const tiles = new Map();
  const tasks = [];
  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      const key = `${zoom}_${tx}_${ty}`;
      const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${tx}/${ty}.png`;
      tasks.push(
        fetchCached(url, `terrarium_${key}.png`).then((buf) => {
          tiles.set(key, decodePng(buf));
        })
      );
    }
  }
  await Promise.all(tasks);
  console.log(`  Fetched ${tiles.size} Terrarium z=${zoom} tiles (${minTx}..${maxTx}, ${minTy}..${maxTy})`);

  function sampleElev(lon, lat) {
    const tf = lonLatToTileF(lon, lat, zoom);
    const tx = Math.floor(tf.x);
    const ty = Math.floor(tf.y);
    const tile = tiles.get(`${zoom}_${tx}_${ty}`);
    if (!tile) return 0;
    const px = Math.max(0, Math.min(tile.width - 1, (tf.x - tx) * tile.width));
    const py = Math.max(0, Math.min(tile.height - 1, (tf.y - ty) * tile.height));
    const x0 = Math.floor(px), y0 = Math.floor(py);
    const x1 = Math.min(tile.width - 1, x0 + 1), y1 = Math.min(tile.height - 1, y0 + 1);
    const fx = px - x0, fy = py - y0;
    const valAt = (x, y) => {
      const idx = (y * tile.width + x) * tile.bpp;
      const r = tile.data[idx], g = tile.data[idx + 1], b = tile.data[idx + 2];
      return (r * 256 + g + b / 256) - 32768;
    };
    const v00 = valAt(x0, y0), v10 = valAt(x1, y0), v01 = valAt(x0, y1), v11 = valAt(x1, y1);
    return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
  }

  const heights = new Float32Array(cols * rows);
  let minM = Infinity, maxM = -Infinity;
  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    const lat = north - v * (north - south);
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      const lon = west + u * (east - west);
      const h = sampleElev(lon, lat);
      heights[r * cols + c] = h;
      if (h < minM) minM = h;
      if (h > maxM) maxM = h;
    }
  }
  return { heights, cols, rows, minM, maxM, zoom, tileCount: tiles.size };
}

function encodeDemInt16(heights, scale = 4) {
  const arr = new Int16Array(heights.length);
  for (let i = 0; i < heights.length; i++) {
    arr[i] = Math.max(-32767, Math.min(32767, Math.round(heights[i] * scale)));
  }
  return {
    encoding: "int16_le_base64",
    scale,
    data: Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString("base64"),
  };
}

/* ------------------------------------------------------------------ */
/* Geometry helpers (projection, clipping, Douglas-Peucker)           */
/* ------------------------------------------------------------------ */
function douglasPeucker(pts, eps) {
  if (pts.length <= 2) return pts;
  let maxDist = 0, idx = 0;
  const [x1, y1] = pts[0], [x2, y2] = pts[pts.length - 1];
  const dx = x2 - x1, dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i];
    let d;
    if (lenSq < 1e-12) {
      d = Math.hypot(px - x1, py - y1);
    } else {
      const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
      d = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    }
    if (d > maxDist) { maxDist = d; idx = i; }
  }
  if (maxDist > eps) {
    const left = douglasPeucker(pts.slice(0, idx + 1), eps);
    const right = douglasPeucker(pts.slice(idx), eps);
    return left.slice(0, -1).concat(right);
  }
  return [pts[0], pts[pts.length - 1]];
}

function bboxIntersects(coords, bounds, pad = 0.05) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [lon, lat] of coords) {
    if (lon < minX) minX = lon;
    if (lon > maxX) maxX = lon;
    if (lat < minY) minY = lat;
    if (lat > maxY) maxY = lat;
  }
  return !(maxX < bounds.west - pad || minX > bounds.east + pad || maxY < bounds.south - pad || minY > bounds.north + pad);
}

function clipPolylineToBounds(pts, bounds) {
  // Keep segments where at least one endpoint is inside bounds (with small margin)
  const padLon = (bounds.east - bounds.west) * 0.03;
  const padLat = (bounds.north - bounds.south) * 0.03;
  const inside = ([lon, lat]) =>
    lon >= bounds.west - padLon && lon <= bounds.east + padLon &&
    lat >= bounds.south - padLat && lat <= bounds.north + padLat;
  const out = [];
  let cur = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (inside(p) || (i > 0 && inside(pts[i - 1])) || (i + 1 < pts.length && inside(pts[i + 1]))) {
      cur.push(p);
    } else if (cur.length >= 2) {
      out.push(cur);
      cur = [];
    } else {
      cur = [];
    }
  }
  if (cur.length >= 2) out.push(cur);
  return out;
}

function writeFmap(outPath, payload) {
  const canonical = JSON.stringify(payload);
  const sha = crypto.createHash("sha256").update(canonical).digest("hex");
  const envelope = {
    format: "FMAP",
    version: "0.1",
    checksum: "sha256:" + sha,
    ...payload,
  };
  const json = JSON.stringify(envelope);
  fs.writeFileSync(outPath, json, "utf8");
  const mb = (Buffer.byteLength(json) / (1024 * 1024)).toFixed(2);
  console.log(`Wrote ${outPath} (${mb} MB, sha256:${sha.slice(0, 12)}...)`);
  return { bytes: Buffer.byteLength(json), sha };
}

/* ------------------------------------------------------------------ */
/* 1. Build NORTH THEATER FMAP (Strategic Campaign Territory)         */
/* ------------------------------------------------------------------ */
async function buildNorthTheater() {
  console.log("\n=== Building north_theater.fmap ===");
  const kyiv = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "data/campaign/kyiv_2022_test.json"), "utf8"));
  const bounds = {
    west: kyiv.bounds.minLon,
    east: kyiv.bounds.maxLon,
    south: kyiv.bounds.minLat,
    north: kyiv.bounds.maxLat,
  };
  const lat0 = (bounds.north + bounds.south) / 2;
  const ky = 110574.0;
  const kx = 111320.0 * Math.cos((lat0 * Math.PI) / 180);
  const widthM = (bounds.east - bounds.west) * kx;
  const heightM = (bounds.north - bounds.south) * ky;
  const project = (lon, lat) => [
    Math.round((lon - bounds.west) * kx),
    Math.round((bounds.north - lat) * ky),
  ];

  // Fetch REAL AWS Terrarium DEM z=8
  const dem = await sampleTerrariumDem(bounds, 280, 180, 8);
  console.log(`  DEM elevation: min=${dem.minM.toFixed(1)}m, max=${dem.maxM.toFixed(1)}m, size=${dem.cols}x${dem.rows}`);

  // Fetch REAL Natural Earth 10m rivers, lakes, roads
  const neBase = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson";
  const [riversBuf, lakesBuf, roadsBuf] = await Promise.all([
    fetchCached(`${neBase}/ne_10m_rivers_lake_centerlines.geojson`, "ne_10m_rivers.geojson"),
    fetchCached(`${neBase}/ne_10m_lakes.geojson`, "ne_10m_lakes.geojson"),
    fetchCached(`${neBase}/ne_10m_roads.geojson`, "ne_10m_roads.geojson"),
  ]);

  const rivers = [];
  const neRivers = JSON.parse(riversBuf.toString("utf8"));
  for (const f of neRivers.features || []) {
    const geom = f.geometry;
    if (!geom) continue;
    const lines = geom.type === "LineString" ? [geom.coordinates] : geom.type === "MultiLineString" ? geom.coordinates : [];
    for (const line of lines) {
      if (!bboxIntersects(line, bounds)) continue;
      for (const seg of clipPolylineToBounds(line, bounds)) {
        const pts = douglasPeucker(seg.map(([lon, lat]) => project(lon, lat)), 200);
        if (pts.length >= 2) {
          rivers.push({
            name: f.properties?.name || f.properties?.name_uk || "",
            scalerank: f.properties?.scalerank ?? 6,
            pts,
          });
        }
      }
    }
  }
  // Also include campaign's named rivers (converted from SVG viewBox to geo) if not duplicated
  const vb = kyiv.viewBox || { width: 960, height: 560 };
  const svgToGeo = ([sx, sy]) => [
    bounds.west + (sx / vb.width) * (bounds.east - bounds.west),
    bounds.north - (sy / vb.height) * (bounds.north - bounds.south),
  ];
  const campaignRivers = (kyiv.rivers || []).map((r) => ({
    id: r.id,
    name: r.name,
    pts: (r.svg || []).map((p) => project(...svgToGeo(p))),
  }));

  const lakes = [];
  const neLakes = JSON.parse(lakesBuf.toString("utf8"));
  for (const f of neLakes.features || []) {
    const geom = f.geometry;
    if (!geom) continue;
    const polys = geom.type === "Polygon" ? [geom.coordinates[0]] : geom.type === "MultiPolygon" ? geom.coordinates.map((p) => p[0]) : [];
    for (const ring of polys) {
      if (!ring || !bboxIntersects(ring, bounds)) continue;
      const pts = douglasPeucker(ring.map(([lon, lat]) => project(lon, lat)), 200);
      if (pts.length >= 3) {
        lakes.push({ name: f.properties?.name || "", pts });
      }
    }
  }

  const roads = [];
  const neRoads = JSON.parse(roadsBuf.toString("utf8"));
  for (const f of neRoads.features || []) {
    const geom = f.geometry;
    if (!geom) continue;
    const lines = geom.type === "LineString" ? [geom.coordinates] : geom.type === "MultiLineString" ? geom.coordinates : [];
    for (const line of lines) {
      if (!bboxIntersects(line, bounds)) continue;
      for (const seg of clipPolylineToBounds(line, bounds)) {
        const pts = douglasPeucker(seg.map(([lon, lat]) => project(lon, lat)), 250);
        if (pts.length >= 2) {
          roads.push({
            cls: f.properties?.type || f.properties?.featurecla || "Road",
            label: f.properties?.name || "",
            pts,
          });
        }
      }
    }
  }

  // Campaign sectors, lanes, FLOT, landmarks
  const sectors = (kyiv.sectors || []).map((s) => {
    const geoPoly = s.geoPolygon || (s.polygon || []).map(svgToGeo);
    const pts = geoPoly.map(([lon, lat]) => project(lon, lat));
    const cx = Math.round(pts.reduce((a, p) => a + p[0], 0) / pts.length);
    const cy = Math.round(pts.reduce((a, p) => a + p[1], 0) / pts.length);
    return {
      id: s.id,
      name: s.name,
      oblast: s.oblast,
      lane: s.lane,
      tier: s.tier,
      owner: s.owner,
      importance: s.importance,
      neighbors: s.neighbors,
      terrainTag: s.terrainTag,
      enemyStrengthEst: s.enemyStrengthEst,
      linkedScenario: s.linkedScenario,
      pts,
      centerM: [cx, cy],
    };
  });

  const flotSegments = (kyiv.flot?.geoSegments || (kyiv.flot?.geo ? [kyiv.flot.geo] : [])).map((seg) =>
    seg.map(([lon, lat]) => project(lon, lat))
  );

  const landmarks = (kyiv.landmarks || []).map((l) => {
    const [mx, my] = project(l.lon, l.lat);
    return { name: l.name, kind: l.kind, lon: l.lon, lat: l.lat, mx, my };
  });

  // Hostomel tactical inset bounds in theater coordinates
  const mapHex = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "data/map_hex.json"), "utf8"));
  const insetBox = [
    project(mapHex.bounds.west, mapHex.bounds.north),
    project(mapHex.bounds.east, mapHex.bounds.north),
    project(mapHex.bounds.east, mapHex.bounds.south),
    project(mapHex.bounds.west, mapHex.bounds.south),
  ];

  console.log(`  Vectors: ${rivers.length} NE rivers, ${lakes.length} NE lakes, ${roads.length} NE roads, ${sectors.length} sectors, ${landmarks.length} landmarks`);

  // Build 5 km flat-top odd-q strategic hex grid covering the Northern Theater
  const hexD = 5000;
  const hexS = hexD / Math.sqrt(3);
  const hexCols = Math.floor((widthM - 2 * hexS) / (1.5 * hexS)) + 1;
  const hexRows = Math.floor((heightM - 1.5 * hexD) / hexD) + 1;

  const pointInPoly = (px, py, pts) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i][0], yi = pts[i][1];
      const xj = pts[j][0], yj = pts[j][1];
      if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi)) {
        inside = !inside;
      }
    }
    return inside;
  };

  const distToSegM = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-6) return Math.hypot(px - ax, py - ay);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };

  const allFlotGeo = (kyiv.flot?.geoSegments || (kyiv.flot?.geo ? [kyiv.flot.geo] : [])).flat();
  const flotLatAtLon = (lon) => {
    if (lon < 29.34) return 51.12;
    if (lon > 30.53 && lon < 30.89) return 50.62;
    let bestDist = Infinity;
    let bestLat = 50.85;
    for (const [flon, flat] of allFlotGeo) {
      const dl = Math.abs(flon - lon);
      if (dl < bestDist) {
        bestDist = dl;
        bestLat = flat;
      }
    }
    return bestLat;
  };

  const insetMinX = Math.min(...insetBox.map((p) => p[0]));
  const insetMaxX = Math.max(...insetBox.map((p) => p[0]));
  const insetMinY = Math.min(...insetBox.map((p) => p[1]));
  const insetMaxY = Math.max(...insetBox.map((p) => p[1]));

  const ownerChars = new Array(hexCols * hexRows);
  const sectorIdxChars = new Array(hexCols * hexRows);
  const hostomelHexes = [];
  const ownerCounts = { Z: 0, R: 0, C: 0, N: 0 };

  for (let r = 0; r < hexRows; r++) {
    for (let c = 0; c < hexCols; c++) {
      const mx = hexS + c * 1.5 * hexS;
      const my = hexD / 2 + r * hexD + ((c & 1) ? hexD / 2 : 0);
      const lat = bounds.north - my / ky;
      const lon = bounds.west + mx / kx;

      // Distance to March 2022 DeepStateMap FLOT
      let minFlotDist = Infinity;
      for (const seg of flotSegments) {
        for (let i = 0; i < seg.length - 1; i++) {
          const d = distToSegM(mx, my, seg[i][0], seg[i][1], seg[i + 1][0], seg[i + 1][1]);
          if (d < minFlotDist) minFlotDist = d;
        }
      }

      // Containing sector or nearest sector
      let sIdx = sectors.findIndex((s) => pointInPoly(mx, my, s.pts));
      let nearestIdx = sIdx;
      if (nearestIdx === -1) {
        let bestD = Infinity;
        for (let i = 0; i < sectors.length; i++) {
          const d = Math.hypot(mx - sectors[i].centerM[0], my - sectors[i].centerM[1]);
          if (d < bestD) { bestD = d; nearestIdx = i; }
        }
        if (bestD > 65000) nearestIdx = -1;
      }

      let owner = "N";
      if (lat > 51.82 && sIdx === -1) {
        owner = "N";
      } else if (minFlotDist <= 4500) {
        owner = "C";
      } else {
        const fLat = flotLatAtLon(lon);
        if (lat > fLat) {
          owner = (lon < 28.45 && lat < 51.30 && sIdx === -1) ? "Z" : "R";
        } else {
          owner = "Z";
        }
      }

      const idx = r * hexCols + c;
      ownerChars[idx] = owner;
      ownerCounts[owner]++;
      sectorIdxChars[idx] = nearestIdx >= 0 && nearestIdx < 10 ? String(nearestIdx) : ".";

      const inHostomelSector = sIdx >= 0 && sectors[sIdx].id === "hostomel_bucha_irpin";
      const inInset = mx >= insetMinX - hexS && mx <= insetMaxX + hexS && my >= insetMinY - hexD / 2 && my <= insetMaxY + hexD / 2;
      if (inHostomelSector || inInset) {
        hostomelHexes.push([c, r]);
      }
    }
  }

  console.log(`  Strategic 5 km hexGrid: ${hexCols}x${hexRows} (${hexCols * hexRows} hexes) — ZSU=${ownerCounts.Z}, RF=${ownerCounts.R}, Contested=${ownerCounts.C}, Neutral=${ownerCounts.N}, Hostomel=${hostomelHexes.length}`);


  const payload = {
    meta: {
      id: "north_theater",
      name: kyiv.title,
      level: "strategic",
      historicalDate: kyiv.historicalDate,
      createdAt: new Date().toISOString(),
      sources: [
        "AWS Mapzen Terrarium DEM (z=8, real SRTM/ASTER elevation)",
        "Natural Earth 10m Rivers, Lakes, and Roads (public domain)",
        "data/campaign/kyiv_2022_test.json (DeepStateMap archive FLOT, sectors, landmarks)",
      ],
    },
    bounds,
    projection: {
      type: "local_equirectangular_m",
      geoNorth: bounds.north,
      geoWest: bounds.west,
      geoLat0: lat0,
      geoKx: kx,
      geoKy: ky,
      widthM: Math.round(widthM),
      heightM: Math.round(heightM),
    },
    dem: {
      cols: dem.cols,
      rows: dem.rows,
      minM: Number(dem.minM.toFixed(2)),
      maxM: Number(dem.maxM.toFixed(2)),
      zoom: dem.zoom,
      ...encodeDemInt16(dem.heights, 4),
    },
    hexGrid: {
      type: "hex",
      orientation: "flat",
      offset: "odd-q",
      flatTop: true,
      oddQ: true,
      spacingM: hexD,
      cols: hexCols,
      rows: hexRows,
      hexD,
      hexS,
      owners: ownerChars.join(""),
      sectorIdx: sectorIdxChars.join(""),
      hostomelHexes,
    },
    vectors: {
      rivers,
      campaignRivers,
      lakes,
      roads,
      flotSegments,
    },
    campaign: {
      lanes: kyiv.lanes,
      sectors,
      landmarks,
      tacticalInset: {
        id: "hostomel",
        label: "Тактический сектор: Гостомель",
        bounds: mapHex.bounds,
        pts: insetBox,
      },
    },
  };

  writeFmap(path.join(OUT_DIR, "north_theater.fmap"), payload);
}

/* ------------------------------------------------------------------ */
/* 2. Build HOSTOMEL FMAP (High-Res Tactical Sector)                  */
/* ------------------------------------------------------------------ */
function buildingToObb(pts, tags) {
  // Compute centroid, principal axis from longest edge, and oriented bounding box
  let cx = 0, cy = 0;
  const n = pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]
    ? pts.length - 1 : pts.length;
  if (n < 3) return null;
  for (let i = 0; i < n; i++) { cx += pts[i][0]; cy += pts[i][1]; }
  cx /= n; cy /= n;

  // Find longest edge for orientation
  let bestLen = 0, angle = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l = dx * dx + dy * dy;
    if (l > bestLen) { bestLen = l; angle = Math.atan2(dy, dx); }
  }
  const cos = Math.cos(-angle), sin = Math.sin(-angle);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const rx = (pts[i][0] - cx) * cos - (pts[i][1] - cy) * sin;
    const ry = (pts[i][0] - cx) * sin + (pts[i][1] - cy) * cos;
    if (rx < minX) minX = rx; if (rx > maxX) maxX = rx;
    if (ry < minY) minY = ry; if (ry > maxY) maxY = ry;
  }
  const w = Math.max(4, Math.min(240, maxX - minX));
  const d = Math.max(4, Math.min(240, maxY - minY));

  const bType = tags?.building || "yes";
  const levels = parseFloat(tags?.["building:levels"]);
  const rawH = parseFloat(tags?.height);
  let h = 6.5;
  let kind = 0; // 0=house/yes, 1=apartments, 2=industrial/hangar, 3=commercial/public
  if (!Number.isNaN(rawH) && rawH > 2 && rawH < 120) {
    h = rawH;
  } else if (!Number.isNaN(levels) && levels > 0 && levels < 40) {
    h = levels * 3.1;
  } else if (bType === "apartments") {
    h = 16; kind = 1;
  } else if (bType === "industrial" || bType === "warehouse" || bType === "hangar") {
    h = 11; kind = 2;
  } else if (bType === "commercial" || bType === "retail" || bType === "school" || bType === "hospital" || bType === "public") {
    h = 10; kind = 3;
  } else if (bType === "house" || bType === "detached" || bType === "residential") {
    h = 6; kind = 0;
  } else if (bType === "garage" || bType === "shed" || bType === "service") {
    h = 3.5; kind = 0;
  }
  if (bType === "apartments") kind = 1;
  else if (bType === "industrial" || bType === "warehouse" || bType === "hangar") kind = 2;
  else if (bType === "commercial" || bType === "retail" || bType === "school") kind = 3;

  return [
    Math.round(cx * 10) / 10,
    Math.round(cy * 10) / 10,
    Math.round(w * 10) / 10,
    Math.round(d * 10) / 10,
    Math.round(angle * 100) / 100,
    Math.round(h * 10) / 10,
    kind,
  ];
}

async function buildHostomel() {
  console.log("\n=== Building hostomel.fmap ===");
  const mapHex = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "data/map_hex.json"), "utf8"));
  const cellsHex = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "data/cells_hex.json"), "utf8"));
  const scenHex = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "data/scenario_hex.json"), "utf8"));

  // Exact constants from engine/hex.js
  const GEO_NORTH = 50.6260;
  const GEO_WEST = 30.1020;
  const GEO_LAT0 = 50.5717;
  const GEO_KY = 110574.0;
  const GEO_KX = 111320.0 * Math.cos((GEO_LAT0 * Math.PI) / 180);
  const HEX_D = 100;
  const HEX_S = HEX_D / Math.sqrt(3);
  const HEX_COLS = 185;
  const HEX_ROWS = 120;

  const bounds = mapHex.bounds; // { north: 50.626, south: 50.517475, west: 30.102, east: 30.328306 }
  const widthM = (bounds.east - bounds.west) * GEO_KX;
  const heightM = (bounds.north - bounds.south) * GEO_KY;

  const project = (lon, lat) => [
    (lon - GEO_WEST) * GEO_KX,
    (GEO_NORTH - lat) * GEO_KY,
  ];

  // Fetch REAL AWS Terrarium DEM z=12
  const dem = await sampleTerrariumDem(bounds, 240, 160, 12);
  console.log(`  DEM elevation: min=${dem.minM.toFixed(1)}m, max=${dem.maxM.toFixed(1)}m, size=${dem.cols}x${dem.rows}`);

  // Parse real OSM buildings
  const osmBld = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "tools/osm_cells/osm_buildings.json"), "utf8"));
  const buildings = [];
  for (const el of osmBld.elements || []) {
    if (el.type !== "way" || !el.geometry || el.geometry.length < 3) continue;
    const pts = el.geometry.map((g) => project(g.lon, g.lat));
    const obb = buildingToObb(pts, el.tags);
    if (!obb) continue;
    if (obb[0] < -50 || obb[0] > widthM + 50 || obb[1] < -50 || obb[1] > heightM + 50) continue;
    buildings.push(obb);
  }

  // Parse real OSM cover (roads, forests, water, rivers, runway/aeroway)
  const osmCov = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "tools/osm_cells/osm_cover.json"), "utf8"));
  const roads = [];
  const forests = [];
  const waterPolys = [];
  const waterways = [];
  const aeroways = [];

  const roundPts = (pts) => pts.map(([x, y]) => [Math.round(x), Math.round(y)]);

  for (const el of osmCov.elements || []) {
    if (el.type !== "way" || !el.geometry || el.geometry.length < 2) continue;
    const t = el.tags || {};
    const pts = el.geometry.map((g) => project(g.lon, g.lat));
    const simp = roundPts(douglasPeucker(pts, 4));
    if (simp.length < 2) continue;

    if (t.aeroway === "runway" || t.aeroway === "taxiway" || t.aeroway === "apron") {
      aeroways.push({ kind: t.aeroway, name: t.ref || t.name || "", pts: simp });
    } else if (t.natural === "wood" || t.landuse === "forest") {
      if (simp.length >= 3) forests.push({ pts: simp });
    } else if (t.natural === "water" || t.waterway === "riverbank") {
      if (simp.length >= 3) waterPolys.push({ name: t.name || "", pts: simp });
    } else if (t.waterway === "river" || t.waterway === "stream" || t.waterway === "canal") {
      waterways.push({ kind: t.waterway, name: t.name || "", pts: simp });
    } else if (t.highway) {
      const h = t.highway;
      let cls = 0;
      if (h === "trunk" || h === "primary" || h === "motorway" || h === "trunk_link" || h === "primary_link") cls = 3;
      else if (h === "secondary" || h === "tertiary" || h === "secondary_link" || h === "tertiary_link") cls = 2;
      else if (h === "residential" || h === "unclassified") cls = 1;
      else continue; // skip tiny footways/paths to keep map clean and readable
      roads.push({ cls, name: t.ref || t.name || "", pts: simp });
    }
  }

  // Compact per-hex legacy terrain string (185 * 120 = 22,200 chars) + marsh/water/treeCover summary
  let legacyGrid = "";
  for (let r = 0; r < HEX_ROWS; r++) {
    const row = cellsHex.cells[r];
    for (let c = 0; c < HEX_COLS; c++) {
      legacyGrid += (row[c]?.legacy || "F")[0];
    }
  }

  console.log(`  OSM Hostomel: ${buildings.length} buildings, ${roads.length} roads, ${forests.length} forests, ${waterPolys.length} water polys, ${waterways.length} waterways, ${aeroways.length} aeroways`);

  const payload = {
    meta: {
      id: "hostomel",
      name: mapHex.name,
      level: "tactical",
      historicalDate: "2022-02-24",
      createdAt: new Date().toISOString(),
      sources: [
        "AWS Mapzen Terrarium DEM (z=12, real SRTM/ASTER elevation)",
        "OpenStreetMap Overpass API (tools/osm_cells/osm_buildings.json & osm_cover.json)",
        "data/map_hex.json & data/cells_hex.json (185x120 flat-top odd-q 100m hex grid)",
        "data/scenario_hex.json (units & key points)",
      ],
    },
    bounds,
    projection: {
      type: "hostomel_hex_m",
      geoNorth: GEO_NORTH,
      geoWest: GEO_WEST,
      geoLat0: GEO_LAT0,
      geoKx: GEO_KX,
      geoKy: GEO_KY,
      widthM: Math.round(widthM),
      heightM: Math.round(heightM),
    },
    dem: {
      cols: dem.cols,
      rows: dem.rows,
      minM: Number(dem.minM.toFixed(2)),
      maxM: Number(dem.maxM.toFixed(2)),
      zoom: dem.zoom,
      ...encodeDemInt16(dem.heights, 10),
    },
    hexGrid: {
      type: "hex",
      orientation: "flat",
      offset: "odd-q",
      cols: HEX_COLS,
      rows: HEX_ROWS,
      hexD: HEX_D,
      hexS: HEX_S,
      legend: mapHex.legend,
      legacyGrid,
    },
    vectors: {
      buildings, // [mx, my, w, d, angle, height, kind]
      roads,
      forests,
      waterPolys,
      waterways,
      aeroways,
    },
    scenario: {
      id: scenHex.id,
      name: scenHex.name,
      units: scenHex.units,
      keyPoints: scenHex.keyPoints,
    },
  };

  writeFmap(path.join(OUT_DIR, "hostomel.fmap"), payload);
}

const northOnly = process.argv.includes("--north-only");
await buildNorthTheater();
if (!northOnly) await buildHostomel();
console.log("\nDone building FMAP v0.1 packages.");
