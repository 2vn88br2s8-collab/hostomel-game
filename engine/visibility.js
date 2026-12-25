import { hexAzimuth, hexSupercover, hexGridDist, offsetToAxial, axialToOffset, cubeRound } from "./hex.js";
// Видимость и обнаружение (этап 2). Модель: docs/visibility.md.
// Параметры берутся из rules.visibility; если ключа нет — значение из visibility.md, раздел 4 (допущение).

export const VIS_DEFAULTS = {
  fogK: {
    none: 1.0,
    haze: { 1: 0.8, 2: 0.7, 3: 0.6 },
    mist: { 1: 0.7, 2: 0.6, 3: 0.5 },
    fog: { 1: 0.3, 2: 0.3, 3: 0.15 },
  },
  precipitationK: 1.0,
  lightK: { day: 1.0, twilight: 0.6, night: 0.3 },
  suppressedObserverK: 0.5,
  sectorStationaryDeg: 120,
  sectorMovedOpenDeg: 90,
  outsideStationaryK: 0.5,
  outsideMovedOpenK: 0.35,
  observeWidthDeg: 60,
  observeInsideK: 1.25,
  losBlock: 2,
  forestWeight: 1,
  buildingWeight: 1,
  embankmentWeight: 1,
  forestFullPct: 60,     // посадки ≥ 60 % — «лес» целиком (порог непроходимости для техники)
  buildingFullPct: 40,   // застройка ≥ 40 % — «здания» целиком
  conspBase: 1.0,
  terrainK: { F: 1.0, R: 1.0, P: 1.0, D: 1.0, W: 0.6, B: 0.6, M: 0.9, L: 0.85, V: 1.0 },
  moveOpenK: 1.2,
  moveCovertK: 0.6,
  fireK: 1.5,
  dugInK: 0.7,
  distanceFalloff: 0.7,
  threshold: 0.5,
  closeRange: 2,
  closeRangeMinS: 0.6,
  markerTurns: 3,
  defaultFacing: "lastMove",
};

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);

// Поиск ключа: сначала по пути "a.b", затем по любому из имён-кандидатов на любом уровне вложенности visibility.
function lookup(vis, paths) {
  for (const p of paths) {
    const parts = p.split(".");
    let cur = vis, ok = true;
    for (const k of parts) { if (isObj(cur) && k in cur) cur = cur[k]; else { ok = false; break; } }
    if (ok && cur !== undefined && cur !== null) return cur;
  }
  return undefined;
}
function deepFind(obj, names, depth = 0) {
  if (!isObj(obj) || depth > 4) return undefined;
  for (const n of names) if (n in obj && obj[n] !== undefined && obj[n] !== null) return obj[n];
  for (const v of Object.values(obj)) { const r = deepFind(v, names, depth + 1); if (r !== undefined) return r; }
  return undefined;
}
function num(v) {
  if (typeof v === "number") return v;
  if (isObj(v) && typeof v.value === "number") return v.value; // { value, tag, source }
  return undefined;
}
function pick(vis, names, def, used, label) {
  let v = lookup(vis, names);
  if (v === undefined) v = deepFind(vis, names.filter((n) => !n.includes(".")));
  const n = num(v);
  if (n === undefined) { used.fallback.push(label); return def; }
  used.fromRules.push(label);
  return n;
}

/** Собрать параметры видимости из rules.visibility с запасными значениями. */
export function buildVisibilityParams(rules, overrides) {
  const vis = (rules && isObj(rules.visibility)) ? rules.visibility : {};
  const D = VIS_DEFAULTS;
  const used = { fromRules: [], fallback: [] };
  const p = {
    precipitationK: pick(vis, ["precipitationK", "kPrecipitation", "weather.precipitationK"], D.precipitationK, used, "precipitationK"),
    lightK: {
      day: pick(vis, ["lightFactor.day", "light.day", "lightK.day", "lightDay"], D.lightK.day, used, "light.day"),
      twilight: pick(vis, ["lightFactor.twilight", "light.twilight", "lightK.twilight", "lightTwilight"], D.lightK.twilight, used, "light.twilight"),
      night: pick(vis, ["lightFactor.night", "light.night", "lightK.night", "lightNight"], D.lightK.night, used, "light.night"),
    },
    suppressedObserverK: pick(vis, ["observerSuppressedFactor", "suppressedObserverK", "observerSuppressedK"], D.suppressedObserverK, used, "suppressedObserverK"),
    sectorStationaryDeg: pick(vis, ["sector.widthStationaryDeg", "sector.stationaryDeg", "sectorStationaryDeg", "sectors.stationary", "sectorWidthStationary"], D.sectorStationaryDeg, used, "sectorStationaryDeg"),
    sectorMovedOpenDeg: pick(vis, ["sector.widthMovedOpenDeg", "sector.movedOpenDeg", "sectorMovedOpenDeg", "sectors.movedOpen", "sectorWidthMovedOpen"], D.sectorMovedOpenDeg, used, "sectorMovedOpenDeg"),
    outsideStationaryK: pick(vis, ["sector.outsideFactorStationary", "sector.outsideStationaryK", "outsideStationaryK", "sectorOutsideStationary"], D.outsideStationaryK, used, "outsideStationaryK"),
    outsideMovedOpenK: pick(vis, ["sector.outsideFactorMovedOpen", "sector.outsideMovedOpenK", "outsideMovedOpenK", "sectorOutsideMovedOpen"], D.outsideMovedOpenK, used, "outsideMovedOpenK"),
    observeWidthDeg: pick(vis, ["sector.observeWidthDeg", "observe.widthDeg", "observeWidthDeg", "observe.defaultWidth", "observeWidth"], D.observeWidthDeg, used, "observeWidthDeg"),
    observeInsideK: pick(vis, ["sector.observeInsideFactor", "observe.insideK", "observeInsideK", "observe.bonus"], D.observeInsideK, used, "observeInsideK"),
    losBlock: pick(vis, ["obstacles.losBlock", "losBlock", "los.block", "los.blockThreshold"], D.losBlock, used, "losBlock"),
    forestWeight: pick(vis, ["obstacles.weights.W", "obstacles.forest", "obstacles.forestWeight", "forestWeight", "los.forestWeight", "obstacleWeights.forest"], D.forestWeight, used, "forestWeight"),
    buildingWeight: pick(vis, ["obstacles.weights.B", "obstacles.buildings", "obstacles.buildingWeight", "buildingWeight", "los.buildingWeight", "obstacleWeights.buildings"], D.buildingWeight, used, "buildingWeight"),
    embankmentWeight: pick(vis, ["obstacles.weights.L", "obstacles.embankment", "obstacles.embankmentWeight", "embankmentWeight", "los.embankmentWeight", "obstacleWeights.embankment", "obstacles.railway"], D.embankmentWeight, used, "embankmentWeight"),
    forestFullPct: pick(vis, ["obstacles.forestFullPct", "forestFullPct"], D.forestFullPct, used, "forestFullPct"),
    buildingFullPct: pick(vis, ["obstacles.buildingFullPct", "buildingFullPct"], D.buildingFullPct, used, "buildingFullPct"),
    conspBase: pick(vis, ["conspicuity.base", "conspicuityBase"], D.conspBase, used, "conspBase"),
    moveOpenK: pick(vis, ["conspicuity.movement.open", "conspicuity.movedOpen", "movement.open", "movedOpenK", "conspicuity.movement.open"], D.moveOpenK, used, "moveOpenK"),
    moveCovertK: pick(vis, ["conspicuity.movement.covert", "conspicuity.movedCovert", "movement.covert", "movedCovertK", "conspicuity.movement.covert"], D.moveCovertK, used, "moveCovertK"),
    fireK: pick(vis, ["conspicuity.fire", "conspicuity.fired", "fireK", "conspicuity.fire"], D.fireK, used, "fireK"),
    dugInK: pick(vis, ["conspicuity.dugIn", "dugInK"], D.dugInK, used, "dugInK"),
    distanceFalloff: pick(vis, ["detection.distanceFalloff", "distanceFalloff", "falloff"], D.distanceFalloff, used, "distanceFalloff"),
    threshold: pick(vis, ["detection.threshold", "threshold", "detectionThreshold"], D.threshold, used, "threshold"),
    closeRange: pick(vis, ["detection.closeRange.maxTiles", "closeRange.distance", "closeRange", "closeRangeCells"], D.closeRange, used, "closeRange"),
    closeRangeMinS: pick(vis, ["detection.closeRange.minConspicuity", "closeRange.minS", "closeRangeMinS"], D.closeRangeMinS, used, "closeRangeMinS"),
    markerTurns: pick(vis, ["contactMarkerTurns", "markerTurns", "markerLifetime"], D.markerTurns, used, "markerTurns"),
    terrainK: {},
    fogK: {},
    defaultFacing: (typeof vis.defaultFacing === "string" ? vis.defaultFacing : (isObj(vis.defaultFacing) && vis.defaultFacing.value)) || D.defaultFacing,
  };
  // заметность местности по коду прежней карты
  const terr = lookup(vis, ["conspicuity.terrain", "terrainConspicuity", "terrainK"]) ;
  const terrNames = { F: ["F", "field"], R: ["R", "road"], P: ["P", "runway"], D: ["D", "bridge"], W: ["W", "forest"], B: ["B", "buildings"], M: ["M", "marsh"], L: ["L", "railway", "embankment"], V: ["V", "water"] };
  for (const code of Object.keys(D.terrainK)) {
    let v;
    if (isObj(terr)) for (const n of terrNames[code]) if (n in terr) { v = num(terr[n]); break; }
    if (v === undefined) { p.terrainK[code] = D.terrainK[code]; used.fallback.push("terrainK." + code); }
    else { p.terrainK[code] = v; used.fromRules.push("terrainK." + code); }
  }
  // туман: по виду и интенсивности
  const fogSrc = lookup(vis, ["weather.fogFactor", "fog", "fogK", "weather.fog", "phenomenaK", "phenomena"]);
  for (const kind of ["none", "haze", "mist", "fog"]) {
    if (kind === "none") { p.fogK.none = 1.0; continue; }
    p.fogK[kind] = {};
    for (const i of [1, 2, 3]) {
      let v;
      if (isObj(fogSrc)) {
        const k = fogSrc[kind];
        if (typeof k === "number" && i < 3) v = k;
        else if (isObj(k)) v = num(k[i] !== undefined ? k[i] : k[String(i)]);
        if (v === undefined && kind === "fog" && i === 3) v = num(fogSrc.fogIntensity3);
      }
      if (v === undefined) { p.fogK[kind][i] = D.fogK[kind][i]; used.fallback.push("fogK." + kind + "." + i); }
      else { p.fogK[kind][i] = v; used.fromRules.push("fogK." + kind + "." + i); }
    }
  }
  if (overrides) {
    for (const [k, v] of Object.entries(overrides)) {
      if (isObj(v) && isObj(p[k])) Object.assign(p[k], v); else p[k] = v;
    }
  }
  p.used = used;
  return p;
}

export function fogFactor(p, fog) {
  if (!fog || !fog.kind || fog.kind === "none") return 1;
  const t = p.fogK[fog.kind];
  if (!t) return 1;
  const i = Math.max(1, Math.min(3, fog.intensity || 1));
  return t[i] !== undefined ? t[i] : 1;
}

/** Азимут от a к b: 0 — север, по часовой стрелке. */
export function azimuth(ax, ay, bx, by) {
  if (ax === bx && ay === by) return 0;
  return hexAzimuth(ax, ay, bx, by);
}
export function angleDiff(a, b) {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

/** Клетки суперпокрытия отрезка между центрами (включая концы). */
export function supercoverLine(x0, y0, x1, y1) {
  const cells = [[x0, y0]];
  let x = x0, y = y0;
  const dx = x1 - x0, dy = y1 - y0;
  const nx = Math.abs(dx), ny = Math.abs(dy);
  const sx = Math.sign(dx), sy = Math.sign(dy);
  let ix = 0, iy = 0;
  while (ix < nx || iy < ny) {
    const lhs = (1 + 2 * ix) * ny, rhs = (1 + 2 * iy) * nx;
    if (lhs === rhs) { x += sx; y += sy; ix++; iy++; }
    else if (lhs < rhs) { x += sx; ix++; }
    else { y += sy; iy++; }
    cells.push([x, y]);
  }
  return cells;
}

export function createVisibility(nd, params) {
  const W = nd.map.width, H = nd.map.height;
  const p = params;
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

  function cellAt(x, y) {
    if (nd.cells) return nd.cells.cells[y][x];
    const code = (nd.map.legacyRows || nd.map.rows)[y][x];
    return { legacy: code, treeCover: code === "W" ? 100 : 0, buildingDensity: code === "B" ? 100 : 0 };
  }
  const legacyAt = (x, y) => cellAt(x, y).legacy;

  /** Непрозрачность клетки: доли леса и застройки × веса + насыпь. */
  function cellOpacity(x, y, embankmentCounts) {
    const c = cellAt(x, y);
    let forest = (c.treeCover || 0) / 100;
    if (c.legacy === "W") forest = Math.max(forest, 1);
    forest = Math.min(1, forest / (p.forestFullPct / 100));
    let bld = (c.buildingDensity || 0) / 100;
    if (c.legacy === "B") bld = Math.max(bld, 1);
    bld = Math.min(1, bld / (p.buildingFullPct / 100));
    const emb = c.legacy === "L" && embankmentCounts ? 1 : 0;
    return {
      forest: forest * p.forestWeight,
      buildings: bld * p.buildingWeight,
      embankment: emb * p.embankmentWeight,
      total: forest * p.forestWeight + bld * p.buildingWeight + emb * p.embankmentWeight,
    };
  }

  /** Линия видимости между гексами (formats.md 11.4). Гексы наблюдателя и цели не считаются. */
  function lineOfSight(ox, oy, tx, ty) {
    const line = hexSupercover(ox, oy, tx, ty);
    const obsOnEmb = legacyAt(ox, oy) === "L", tgtOnEmb = legacyAt(tx, ty) === "L";
    const embCounts = !(obsOnEmb || tgtOnEmb);
    let opacity = 0;
    const obstacles = [];
    for (let i = 0; i < line.length; i++) {
      const [x, y] = line[i];
      if (!inBounds(x, y)) continue;
      const o = cellOpacity(x, y, embCounts);
      if (o.total > 0) obstacles.push({ x, y, forest: round(o.forest), buildings: round(o.buildings), embankment: round(o.embankment), opacity: round(o.total) });
      opacity += o.total;
    }
    return { blocked: opacity >= p.losBlock - 1e-9, opacity: round(opacity), threshold: p.losBlock, cells: obstacles };
  }

  // Предрасчёт непрозрачности для быстрой проверки линии (видимые клетки стороны).
  // opEmb[k] — с насыпью, opNoEmb[k] — без насыпи; формулы те же, что в cellOpacity.
  let opEmb = null, opNoEmb = null, isL = null;
  function buildOpacity() {
    opEmb = new Float64Array(W * H); opNoEmb = new Float64Array(W * H); isL = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = y * W + x;
      opEmb[k] = cellOpacity(x, y, true).total;
      opNoEmb[k] = cellOpacity(x, y, false).total;
      isL[k] = legacyAt(x, y) === "L" ? 1 : 0;
    }
  }
  const losStamp = new Int32Array(W * H);
  let losStampId = 0;

  /**
   * Только признак «линия перекрыта», без списка преград. Повторяет lineOfSight:
   * суперпокрытие, клетки наблюдателя и цели не считаются, повторные клетки один раз,
   * насыпь не считается, если наблюдатель или цель стоит на насыпи.
   */
  function losBlocked(ox, oy, tx, ty) {
    const N = hexGridDist(ox, oy, tx, ty);
    if (N <= 1) return false;
    if (!opEmb) buildOpacity();
    const op = (isL[oy * W + ox] || isL[ty * W + tx]) ? opNoEmb : opEmb;
    const id = ++losStampId;
    const [aq, ar] = offsetToAxial(ox, oy);
    const [bq, br] = offsetToAxial(tx, ty);
    const dq = bq - aq, dr = br - ar;
    let opacity = 0;
    const epsQ = 1e-6, epsR = 2e-6;
    for (let i = 1; i < N; i++) {
      const t = i / N;
      const qf = aq + dq * t;
      const rf = ar + dr * t;
      for (let s = -1; s <= 1; s += 2) {
        const [rq, rr] = cubeRound(qf + s * epsQ, rf + s * epsR);
        const [cx, cy] = axialToOffset(rq, rr);
        if ((cx === ox && cy === oy) || (cx === tx && cy === ty)) continue;
        if (cx < 0 || cy < 0 || cx >= W || cy >= H) continue;
        const k = cy * W + cx;
        if (losStamp[k] !== id) {
          losStamp[k] = id;
          opacity += op[k];
          if (opacity >= p.losBlock - 1e-9) return true;
        }
      }
    }
    return false;
  }

  function terrainConspicuity(x, y) {
    const code = legacyAt(x, y);
    const k = p.terrainK[code];
    return { code, k: k === undefined ? 1 : k };
  }

  return { params: p, cellAt, legacyAt, cellOpacity, lineOfSight, losBlocked, terrainConspicuity, inBounds, W, H };
}

function round(v) { return Math.round(v * 1000) / 1000; }
