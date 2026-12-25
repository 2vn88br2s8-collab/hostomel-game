/**
 * MapLoader.js — Loads offline FMAP v0.1 packages and builds a normalized 2.5D world model
 * with exact coordinate transforms, DEM elevation sampling, and FragO hex alignment.
 */

import { parseFmap } from "./FmapReader.js";

const SQRT3_OVER_3 = Math.sqrt(3) / 3;

function axialToOffset(q, r) {
  return [q, r + ((q - (q & 1)) / 2)];
}

function cubeRound(qf, rf) {
  const x = qf, z = rf, y = -x - z;
  let rx = Math.round(x), ry = Math.round(y), rz = Math.round(z);
  const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dy > dz) ry = -rx - rz;
  else rz = -rx - ry;
  return [rx, rz];
}

/**
 * Create a normalized world model from a parsed FMAP object.
 */
export function buildWorldModel(fmap) {
  const { widthM, heightM, geoNorth, geoWest, geoKx, geoKy } = fmap.projection;
  const isStrategic = fmap.meta.level === "strategic";
  const targetSpan = isStrategic ? 240 : 200;
  const worldScale = targetSpan / Math.max(widthM, heightM);
  const worldWidth = widthM * worldScale;
  const worldDepth = heightM * worldScale;
  const baseElevM = fmap.dem.minM;
  const defaultExag = isStrategic ? 38.0 : 3.8;

  const { cols, rows, heights } = fmap.dem;

  /** Bilinear DEM elevation sample in meters at local meters (mx, my). */
  function sampleElevationM(mx, my) {
    const u = Math.max(0, Math.min(1, mx / widthM)) * (cols - 1);
    const v = Math.max(0, Math.min(1, my / heightM)) * (rows - 1);
    const c0 = Math.floor(u), r0 = Math.floor(v);
    const c1 = Math.min(cols - 1, c0 + 1), r1 = Math.min(rows - 1, r0 + 1);
    const fu = u - c0, fv = v - r0;
    const h00 = heights[r0 * cols + c0];
    const h10 = heights[r0 * cols + c1];
    const h01 = heights[r1 * cols + c0];
    const h11 = heights[r1 * cols + c1];
    return (h00 * (1 - fu) + h10 * fu) * (1 - fv) + (h01 * (1 - fu) + h11 * fu) * fv;
  }

  /** Local meters (mx East, my South) -> Three.js world [x, y, z]. */
  function mToWorld(mx, my, elevOffsetM = 0, exag = defaultExag) {
    const elev = sampleElevationM(mx, my);
    const wx = (mx - widthM / 2) * worldScale;
    const wz = (my - heightM / 2) * worldScale;
    const wy = (elev - baseElevM) * worldScale * exag + elevOffsetM * worldScale;
    return [wx, wy, wz];
  }

  /** Three.js world (wx, wz) -> local meters [mx, my]. */
  function worldToM(wx, wz) {
    return [wx / worldScale + widthM / 2, wz / worldScale + heightM / 2];
  }

  /** Local meters (mx, my) -> [lat, lon]. */
  function mToLatLng(mx, my) {
    return [geoNorth - my / geoKy, geoWest + mx / geoKx];
  }

  /** Exact engine/hex.js flat-top odd-q hex math (when hexGrid is present). */
  const hg = fmap.hexGrid;
  function hexCenterM(col, row) {
    if (!hg) return null;
    const mx = hg.hexS + col * 1.5 * hg.hexS;
    const my = hg.hexD / 2 + row * hg.hexD + ((col & 1) ? hg.hexD / 2 : 0);
    return [mx, my];
  }

  function mToHex(mx, my) {
    if (!hg) return null;
    const px = mx - hg.hexS;
    const py = my - hg.hexD / 2;
    const q = ((2 / 3) * px) / hg.hexS;
    const r = ((-1 / 3) * px + SQRT3_OVER_3 * py) / hg.hexS;
    const [aq, ar] = cubeRound(q, r);
    const [col, row] = axialToOffset(aq, ar);
    if (col < 0 || col >= hg.cols || row < 0 || row >= hg.rows) return null;
    return [col, row];
  }

  function getHexTerrainCode(col, row) {
    if (!hg?.legacyGrid) return null;
    if (col < 0 || col >= hg.cols || row < 0 || row >= hg.rows) return null;
    return hg.legacyGrid[row * hg.cols + col];
  }

  const hostomelHexSet = new Set((hg?.hostomelHexes || []).map(([c, r]) => `${c},${r}`));

  function getStrategicHexInfo(col, row) {
    if (!hg || !isStrategic) return null;
    if (col < 0 || col >= hg.cols || row < 0 || row >= hg.rows) return null;
    const idx = row * hg.cols + col;
    const ch = hg.owners?.[idx] || "N";
    const owner = ch === "Z" ? "zsu" : ch === "R" ? "rf" : ch === "C" ? "contested" : "neutral";
    const sCh = hg.sectorIdx?.[idx];
    const sIdx = sCh && sCh !== "." ? Number(sCh) : -1;
    const sector = sIdx >= 0 ? (fmap.campaign?.sectors?.[sIdx] || null) : null;
    const [mx, my] = hexCenterM(col, row);
    const [lat, lon] = mToLatLng(mx, my);
    const oblast = sector?.oblast || (lon < 29.55 ? "Житомирська обл." : lon < 30.85 ? "Київська обл." : "Чернігівська обл.");
    const isHostomel = hostomelHexSet.has(`${col},${row}`) || sector?.id === "hostomel_bucha_irpin";
    let nearestCity = null;
    let bestCityDist = Infinity;
    for (const lm of fmap.campaign?.landmarks || []) {
      const lx = lm.mx ?? lm.m?.[0] ?? lm.x;
      const ly = lm.my ?? lm.m?.[1] ?? lm.y;
      if (lx == null || ly == null) continue;
      const d = Math.hypot(mx - lx, my - ly);
      if (d < bestCityDist) {
        bestCityDist = d;
        nearestCity = { name: lm.name, distKm: d / 1000 };
      }
    }
    return { col, row, owner, sector, oblast, nearestCity, isHostomel, lat, lon, mx, my };
  }

  function getHexTerrainName(code) {
    const names = {
      F: "Поле / відкрита місцевість",
      W: "Ліс / лісосмуга",
      B: "Забудова",
      R: "Дорога",
      A: "ЗПС / аеродром (бетон)",
      V: "Вода / річка",
      M: "Пойма / болото",
      H: "Міст",
    };
    return names[code] || hg?.legend?.[code] || code || "—";
  }

  return {
    fmap,
    id: fmap.meta.id,
    name: fmap.meta.name,
    level: fmap.meta.level,
    isStrategic,
    widthM,
    heightM,
    worldScale,
    worldWidth,
    worldDepth,
    baseElevM,
    defaultExag,
    sampleElevationM,
    mToWorld,
    worldToM,
    mToLatLng,
    hexCenterM,
    mToHex,
    getHexTerrainCode,
    getHexTerrainName,
    getStrategicHexInfo,
  };
}

/**
 * Load an .fmap package from a local relative URL (100% offline).
 */
export async function loadFmapUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load FMAP "${url}": HTTP ${res.status}`);
  const text = await res.text();
  const fmap = await parseFmap(text, { verifyHash: true });
  return buildWorldModel(fmap);
}

/**
 * Load an .fmap package from a local File object (drag-and-drop / file picker).
 */
export async function loadFmapFile(file) {
  const text = await file.text();
  const fmap = await parseFmap(text, { verifyHash: true });
  return buildWorldModel(fmap);
}
