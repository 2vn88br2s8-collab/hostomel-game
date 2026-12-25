// Геометрия гексовой сетки (docs/formats.md, раздел 11):
// плоский верх (flat-top), смещение odd-q, 100 м между центрами соседей, 185 × 120.
// Чистые функции без DOM.

export const HEX_D = 100;
export const HEX_S = HEX_D / Math.sqrt(3); // ≈ 57.7350269 м
export const HEX_COLS = 185;
export const HEX_ROWS = 120;

export const GEO_NORTH = 50.6260;
export const GEO_WEST = 30.1020;
export const GEO_LAT0 = 50.5717;
export const GEO_KY = 110574.0;
export const GEO_KX = 111320.0 * Math.cos(GEO_LAT0 * Math.PI / 180);

const SQRT3_OVER_3 = Math.sqrt(3) / 3;

export const AX_DIRS = [
  [1, 0], [1, -1], [0, -1],
  [-1, 0], [-1, 1], [0, 1],
];

export function offsetToAxial(col, row) {
  return [col, row - ((col - (col & 1)) / 2)];
}

export function axialToOffset(q, r) {
  return [q, r + ((q - (q & 1)) / 2)];
}

export function cubeRound(qf, rf) {
  const x = qf, z = rf, y = -x - z;
  let rx = Math.round(x), ry = Math.round(y), rz = Math.round(z);
  const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dy > dz) ry = -rx - rz;
  else rz = -rx - ry;
  return [rx, rz];
}

/** Центр гекса (col, row) в метрах от северо-западного угла границ: [mx (восток), my (юг)]. */
export function hexCenterM(col, row) {
  const mx = HEX_S + col * 1.5 * HEX_S;
  const my = HEX_D / 2 + row * HEX_D + ((col & 1) ? HEX_D / 2 : 0);
  return [mx, my];
}

/** Вершины гекса в метрах от СЗ угла: массив из 6 пар [mx, my]. */
export function hexVerticesM(col, row) {
  const [mx, my] = hexCenterM(col, row);
  const out = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    out.push([mx + HEX_S * Math.cos(a), my + HEX_S * Math.sin(a)]);
  }
  return out;
}

/** Метры [mx, my] от СЗ угла -> гекс [col, row] (odd-q). */
export function metersToHex(mx, my) {
  const px = mx - HEX_S;
  const py = my - HEX_D / 2;
  const q = ((2 / 3) * px) / HEX_S;
  const r = ((-1 / 3) * px + SQRT3_OVER_3 * py) / HEX_S;
  const [aq, ar] = cubeRound(q, r);
  return axialToOffset(aq, ar);
}

/** Центр гекса в географических координатах [lat, lon]. */
export function hexCenterLatLng(col, row) {
  const [mx, my] = hexCenterM(col, row);
  return [GEO_NORTH - my / GEO_KY, GEO_WEST + mx / GEO_KX];
}

/** Географические координаты (lat, lon) -> гекс [col, row] (odd-q). */
export function latLngToHex(lat, lon) {
  const mx = (lon - GEO_WEST) * GEO_KX;
  const my = (GEO_NORTH - lat) * GEO_KY;
  return metersToHex(mx, my);
}

/** Правило переноса (formats.md 11.5): квадратная клетка (sx, sy) -> гекс её центра. */
export function squareToHex(sx, sy) {
  return metersToHex((sx + 0.5) * 100, (sy + 0.5) * 100);
}

/** 6 соседей гекса (col, row) в odd-q. */
export function hexNeighbors(col, row) {
  const [q, r] = offsetToAxial(col, row);
  const out = new Array(6);
  for (let i = 0; i < 6; i++) {
    out[i] = axialToOffset(q + AX_DIRS[i][0], r + AX_DIRS[i][1]);
  }
  return out;
}

/** Расстояние в шагах по гекс-сетке (целое число). */
export function hexGridDist(c1, r1, c2, r2) {
  const [aq, ar] = offsetToAxial(c1, r1);
  const [bq, br] = offsetToAxial(c2, r2);
  return (Math.abs(aq - bq) + Math.abs(ar - br) + Math.abs(aq + ar - bq - br)) / 2;
}

export function isHexAdjacent(c1, r1, c2, r2) {
  return hexGridDist(c1, r1, c2, r2) === 1;
}

/** Расстояние по прямой в метрах между центрами гексов (вариант А, formats.md 11.4). */
export function hexDistM(c1, r1, c2, r2) {
  if (c1 === c2 && r1 === r2) return 0;
  const [mx1, my1] = hexCenterM(c1, r1);
  const [mx2, my2] = hexCenterM(c2, r2);
  return Math.hypot(mx2 - mx1, my2 - my1);
}

/** Расстояние по прямой в единицах 100 м (тайлах/гексах, вариант А). */
export function hexDistTiles(c1, r1, c2, r2) {
  return hexDistM(c1, r1, c2, r2) / HEX_D;
}

/** Азимут в градусах [0, 360) от центра (c1, r1) на центр (c2, r2): 0 — север, 90 — восток. */
export function hexAzimuth(c1, r1, c2, r2) {
  const [mx1, my1] = hexCenterM(c1, r1);
  const [mx2, my2] = hexCenterM(c2, r2);
  const a = Math.atan2(mx2 - mx1, -(my2 - my1)) * 180 / Math.PI;
  return (a + 360) % 360;
}

/** Азимут от центра гекса (c1, r1) на произвольную точку в метрах (mx2, my2). */
export function hexAzimuthToMeters(c1, r1, mx2, my2) {
  const [mx1, my1] = hexCenterM(c1, r1);
  const a = Math.atan2(mx2 - mx1, -(my2 - my1)) * 180 / Math.PI;
  return (a + 360) % 360;
}

/**
 * Гексовое суперпокрытие отрезка между центрами (c1, r1) и (c2, r2) (formats.md 11.4):
 * два прохода со сдвигом ±1e-6 (чтобы граничные и вершинные касания учитывали все соседние гексы),
 * без конечных гексов (c1, r1) и (c2, r2), без повторов.
 */
export function hexSupercover(c1, r1, c2, r2) {
  const N = hexGridDist(c1, r1, c2, r2);
  if (N <= 1) return [];
  const [aq, ar] = offsetToAxial(c1, r1);
  const [bq, br] = offsetToAxial(c2, r2);
  const dq = bq - aq, dr = br - ar;
  const seen = new Set();
  const out = [];
  const epsQ = 1e-6, epsR = 2e-6;
  for (let i = 1; i < N; i++) {
    const t = i / N;
    const qf = aq + dq * t;
    const rf = ar + dr * t;
    for (let s = -1; s <= 1; s += 2) {
      const [rq, rr] = cubeRound(qf + s * epsQ, rf + s * epsR);
      const [cx, cy] = axialToOffset(rq, rr);
      if ((cx === c1 && cy === r1) || (cx === c2 && cy === r2)) continue;
      const k = cy * 1024 + cx;
      if (!seen.has(k)) {
        seen.add(k);
        out.push([cx, cy]);
      }
    }
  }
  return out;
}
