// Движение, режимы скорости, стоимость шага и поиск пути (Дейкстра) на гексовой сетке odd-q (formats.md 11, 12).
// Чистые функции без DOM.

import { hexNeighbors, hexDistTiles, isHexAdjacent } from "./hex.js";

const EPS = 1e-9;

export function createMovement(nd, opts = {}) {
  const W = nd.map.width, H = nd.map.height;
  const cells = nd.cells;
  const terrain = nd.terrain;
  const ground = nd.ground;
  const mov = nd.movement;
  const tilesPerKmh = nd.turnMinutes / 60 * 1000 / nd.metersPerTile;
  const speedMultiplierFor = typeof opts.speedMultiplierFor === "function" ? opts.speedMultiplierFor : (() => 1);
  const breakContactSpeedMult = (nd.rules && nd.rules.breakContact && nd.rules.breakContact.speedMultOfCombat) || 0.75;

  const inBounds = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
  const key = (x, y) => y * W + x;

  function legacyCode(x, y) {
    if (cells) return cells.cells[y][x].legacy;
    if (nd.map.legacyRows) return nd.map.legacyRows[y][x];
    if (nd.map.rows) return nd.map.rows[y][x];
    return "O";
  }

  /** Свойства гекса для движения (принимает unit или строку mobility). */
  function cellProps(unitOrMob, x, y) {
    const mob = typeof unitOrMob === "string" ? unitOrMob : unitOrMob.mobility;
    if (cells) {
      const c = cells.cells[y][x];
      if (mob === "air") return { passable: true, multiplier: 1, mult: 1, road: false, cell: c, legacy: c.legacy };
      const block = mob === "vehicle" ? c.vehicle : c.infantry;
      const passable = block.passableByGround ? !!block.passableByGround[ground] : !!block.passable;
      const mult = (block.multiplierByGround && block.multiplierByGround[ground] != null)
        ? block.multiplierByGround[ground] : block.multiplier;
      const road = !!(c.roadClass || c.bridge);
      return { passable: passable && mult > 0, multiplier: mult || 0, mult: mult || 0, road, cell: c, legacy: c.legacy };
    }
    const code = legacyCode(x, y);
    const t = terrain && terrain.types && terrain.types[code];
    if (!t) return { passable: false, multiplier: 0, mult: 0, road: false, cell: null, legacy: code };
    if (mob === "air") return { passable: true, multiplier: 1, mult: 1, road: false, cell: null, legacy: code };
    const mult = mob === "vehicle" ? t.speedMultiplierVehicle : t.speedMultiplierFoot;
    const road = code === "R" || code === "D" || code === "P";
    return { passable: mult !== null && mult > 0, multiplier: mult || 0, mult: mult || 0, road, cell: null, legacy: code };
  }

  /** В зоне контакта ли гекс (x, y) с учётом списка известных позиций противника (вариант А: прямая в метрах). */
  function inContact(x, y, enemyPositions) {
    if (Array.isArray(x)) { const ep = x; x = y; y = enemyPositions; enemyPositions = ep; }
    if (!enemyPositions || !enemyPositions.length) return false;
    const r = mov.contactRadiusCells;
    for (const ep of enemyPositions) {
      if (hexDistTiles(x, y, ep[0], ep[1]) <= r + EPS) return true;
    }
    return false;
  }

  function speedFor(unit, x, y, orderKind, requestedMode, contact) {
    const p = cellProps(unit, x, y);
    const isContact = Array.isArray(contact) ? inContact(x, y, contact) : !!contact;
    let regime;
    let orderMult = 1;
    if (orderKind === "breakContact") {
      regime = "combat";
      orderMult = breakContactSpeedMult;
    } else if (orderKind === "covertMove" || requestedMode === "covert") {
      regime = "covert";
    } else if (!p.road && mov.offroadUsesCombatSpeed !== false) {
      regime = "combat";
    } else if (requestedMode === "combat") {
      regime = "combat";
    } else if (isContact) {
      regime = "combat";
    } else {
      regime = "march";
    }
    const base = unit.speedKmh[regime] !== undefined ? unit.speedKmh[regime] : (unit.speedKmh.combat ?? 1);
    const unitMult = typeof unit === "object" ? speedMultiplierFor(unit) : 1;
    const speedKmh = (p.passable && unitMult > 0) ? base * p.multiplier * orderMult * unitMult : 0;
    return {
      passable: p.passable && speedKmh > 0,
      regime,
      baseSpeedKmh: base,
      multiplier: p.multiplier,
      mult: p.multiplier,
      unitSpeedMult: unitMult,
      orderSpeedMult: orderMult,
      speedKmh,
      tilesPerTurn: speedKmh * tilesPerKmh,
      road: p.road,
      props: p,
    };
  }

  function stepCost(unit, x1, y1, x2, y2, orderKind, requestedMode, enemyPositions) {
    const contact = inContact(x1, y1, enemyPositions) || inContact(x2, y2, enemyPositions);
    const info = speedFor(unit, x2, y2, orderKind, requestedMode, contact);
    if (!info.passable || info.tilesPerTurn <= 0) return null;
    const dist = 1;
    return { cost: dist / info.tilesPerTurn, dist, info, contact };
  }

  function dijkstra(unit, sx, sy, budget, orderKind, requestedMode, enemyPositions) {
    const dist = new Map();
    const prev = new Map();
    const plen = new Map();
    const sk = key(sx, sy);
    dist.set(sk, 0);
    plen.set(sk, 0);
    const open = [[0, sx, sy]];
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
      const [d, x, y] = open.splice(bi, 1)[0];
      if (d > dist.get(key(x, y)) + EPS) continue;
      const nbs = hexNeighbors(x, y);
      for (let i = 0; i < 6; i++) {
        const nx = nbs[i][0], ny = nbs[i][1];
        if (!inBounds(nx, ny)) continue;
        const sc = stepCost(unit, x, y, nx, ny, orderKind, requestedMode, enemyPositions);
        if (!sc) continue;
        const nd2 = d + sc.cost;
        if (nd2 > budget + EPS) continue;
        const k = key(nx, ny);
        if (!dist.has(k) || nd2 < dist.get(k) - EPS) {
          dist.set(k, nd2);
          prev.set(k, [x, y]);
          plen.set(k, plen.get(key(x, y)) + sc.dist);
          open.push([nd2, nx, ny]);
        }
      }
    }
    return { dist, prev, plen };
  }

  function pathCost(unit, sx, sy, path, orderKind, requestedMode, contact) {
    let cost = 0, len = 0, px = sx, py = sy;
    const steps = [];
    for (const [x, y] of path) {
      if (!inBounds(x, y)) return { ok: false, reason: "outOfBounds" };
      if (!isHexAdjacent(px, py, x, y)) return { ok: false, reason: "notAdjacent" };
      const sc = stepCost(unit, px, py, x, y, orderKind, requestedMode, contact);
      if (!sc) return { ok: false, reason: "impassable" };
      cost += sc.cost; len += sc.dist;
      steps.push({ x, y, regime: sc.info.regime, road: sc.info.road, speedKmh: sc.info.speedKmh, cost: sc.cost });
      px = x; py = y;
    }
    return { ok: true, cost, distanceTiles: len, steps };
  }

  return { W, H, inBounds, key, cellProps, inContact, speedFor, stepCost, dijkstra, pathCost, tilesPerKmh, ground };
}
