// engine/ai.js — Честный тактический ИИ для одиночного режима FragO.
// Использует ИСКЛЮЧИТЕЛЬНО viewFor(side) и публичную геометрию цели сценария (без подглядывания).
// Когда нет донесений ISTAR и обнаруженных целей, активно ведёт разведку и выдвигается к цели.

import { hexGridDist, hexAzimuth } from "./hex.js";

function centroid(pts) {
  if (!pts || !pts.length) return null;
  let sx = 0, sy = 0;
  for (const p of pts) { sx += p[0]; sy += p[1]; }
  return [sx / pts.length, sy / pts.length];
}

function keyOf(x, y) { return x + "," + y; }

function isManeuverType(type) {
  return type === "recon" || type === "infantry" || type === "airassault" || type === "mech" || type === "tank";
}

function isSupportFireType(type) {
  return type === "atgm" || type === "manpads" || type === "mortar" || type === "artillery";
}

/**
 * Собрать целевые гексы сценария (публичная информация: ВПП / objectiveCells / зоны захвата).
 */
function objectiveCellsOf(game, view) {
  const info = typeof game.getDataInfo === "function" ? game.getDataInfo() : null;
  if (view && view.victoryScore && view.victoryScore.mode === "capture" && Array.isArray(view.victoryScore.zones) && view.victoryScore.zones.length) {
    const out = [];
    for (const z of view.victoryScore.zones) {
      if (Array.isArray(z.cells)) for (const c of z.cells) if (Array.isArray(c) && c.length >= 2) out.push([c[0], c[1]]);
    }
    if (out.length) return out;
  }
  if (info && Array.isArray(info.objectiveCells) && info.objectiveCells.length) {
    return info.objectiveCells.map((c) => [c[0], c[1]]);
  }
  return [];
}

/**
 * Вычислить направление разведки за пределы цели (от центра своих сил через центр цели),
 * используя только собственные позиции из viewFor(side).
 */
function reconProbeTarget(ownUnits, objCenter, turn, slotIndex, mapW, mapH) {
  const hq = ownUnits.find((u) => u.type === "hq");
  const ownPts = ownUnits.map((u) => [u.x, u.y]);
  const ownCenter = hq ? [hq.x, hq.y] : centroid(ownPts);
  const cx = objCenter ? objCenter[0] : (ownCenter ? ownCenter[0] : Math.floor(mapW / 2));
  const cy = objCenter ? objCenter[1] : (ownCenter ? ownCenter[1] : Math.floor(mapH / 2));

  let dx = ownCenter ? (cx - ownCenter[0]) : 0;
  let dy = ownCenter ? (cy - ownCenter[1]) : 0;
  const len = Math.hypot(dx, dy);
  if (len >= 1.0) {
    dx /= len;
    dy /= len;
  } else {
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, -0.7]];
    const d = dirs[(turn + slotIndex) % dirs.length];
    dx = d[0]; dy = d[1];
  }

  const depth = 8 + Math.min(26, (turn - 1) * 3 + (slotIndex % 3) * 4);
  const lateral = (slotIndex % 2 === 0 ? 1 : -1) * Math.min(4, slotIndex * 2);
  const px = Math.round(cx + dx * depth - dy * lateral);
  const py = Math.round(cy + dy * depth + dx * lateral);
  return [
    Math.max(2, Math.min(mapW - 3, px)),
    Math.max(2, Math.min(mapH - 3, py)),
  ];
}

/**
 * Подобрать лучший достижимый гекс за 1 ход для приближения к (gx, gy).
 */
function pickBestMoveStep(game, u, gx, gy, reserved, opts = {}) {
  const reservedStep1 = opts.reservedStep1 || null;
  const minDistFromGoal = opts.minDistFromGoal || 0;
  const maxDistFromGoal = opts.maxDistFromGoal || Infinity;
  const orderType = opts.orderType || "move";
  const reach = game.reachable(u.id, orderType);
  if (!reach || !Array.isArray(reach.cells) || !reach.cells.length) return null;

  const curDist = hexGridDist(u.x, u.y, gx, gy);
  const candidates = [];

  for (const c of reach.cells) {
    if (c.x === u.x && c.y === u.y) continue;
    if (reserved.has(keyOf(c.x, c.y))) continue;
    const d = hexGridDist(c.x, c.y, gx, gy);
    let penalty = 0;
    if (d < minDistFromGoal) penalty += (minDistFromGoal - d) * 3;
    if (d > maxDistFromGoal) penalty += (d - maxDistFromGoal) * 1.5;
    candidates.push({ c, d, score: d + penalty + c.cost * 0.15 });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => a.score - b.score);

  for (let i = 0; i < Math.min(8, candidates.length); i++) {
    const { c: best, d: bestDist } = candidates[i];
    if (minDistFromGoal === 0 && bestDist >= curDist && curDist <= 1) continue;
    if (minDistFromGoal > 0 && curDist >= minDistFromGoal && curDist <= maxDistFromGoal && bestDist >= curDist) continue;
    const pr = game.previewPath(u.id, best.x, best.y, orderType);
    if (!pr || !pr.path || !pr.path.length) continue;
    if (reservedStep1 && reservedStep1.has(keyOf(pr.path[0][0], pr.path[0][1])) && i < Math.min(7, candidates.length - 1)) {
      continue;
    }
    return { x: best.x, y: best.y, path: pr.path, orderType };
  }
  return null;
}

/**
 * Расстояние от юнита до ближайшего гекса цели.
 */
function distToObjective(u, objCells) {
  if (!objCells.length) return Infinity;
  let best = Infinity;
  for (const [x, y] of objCells) {
    const d = hexGridDist(u.x, u.y, x, y);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Сформировать и выдать приказы ИИ для стороны side на текущий ход.
 * Строго использует только game.viewFor(side) — никакого доступа к скрытым юнитам.
 */
export function planAiTurn(game, side, opts = {}) {
  if (!game || (side !== "rf" && side !== "zsu")) return { ok: false, issued: 0 };
  const view = game.viewFor(side);
  if (!view || view.phase !== "plan") return { ok: false, issued: 0 };

  const ownUnits = (view.units || []).filter((u) => u.side === side && u.alive !== false);
  if (!ownUnits.length) return { ok: true, issued: 0 };

  // Только обнаруженные в viewFor(side) цели!
  const spottedEnemies = (view.units || []).filter((u) => u.side !== side && u.alive !== false && !u.lastKnown);
  const suspectedCoords = [];
  for (const c of (view.contacts || [])) {
    if (typeof c.x === "number" && typeof c.y === "number") suspectedCoords.push([c.x, c.y]);
  }
  for (const dc of (view.deliveredContacts || [])) {
    if (dc && typeof dc.x === "number" && typeof dc.y === "number") suspectedCoords.push([dc.x, dc.y]);
    else if (dc && Array.isArray(dc.cell) && dc.cell.length >= 2) suspectedCoords.push([dc.cell[0], dc.cell[1]]);
  }

  const objCells = objectiveCellsOf(game, view);
  const objSet = new Set(objCells.map(([x, y]) => keyOf(x, y)));
  const objCenter = centroid(objCells);
  const mapW = opts.mapW || 212;
  const mapH = opts.mapH || 108;

  // Зарезервированные гексы (текущие позиции своих + выбранные цели движения)
  const reserved = new Set(ownUnits.map((u) => keyOf(u.x, u.y)));
  const reservedStep1 = new Set();
  const existingOrders = view.orders || {};

  // Отсортируем: манёвр и разведка сначала, поддержка потом
  const sortedOwn = ownUnits.slice().sort((a, b) => {
    const rank = (t) => (isManeuverType(t) ? (t === "recon" ? 0 : 1) : isSupportFireType(t) ? 2 : 3);
    return rank(a.type) - rank(b.type) || a.id.localeCompare(b.id);
  });

  // Сколько своих боеспособных отрядов уже в зоне цели (или смежно с ней для ЗСУ)
  const ownInObjZone = ownUnits.filter((u) => {
    if (u.moraleStateCode === "withdrawing" || u.moraleStateCode === "incapable") return false;
    const d = distToObjective(u, objCells);
    return side === "zsu" ? d <= 1 : d === 0;
  }).length;

  let issued = 0;
  let objSlot = 0;
  let probeSlot = 0;
  let assaultCommitted = ownInObjZone;

  for (const u of sortedOwn) {
    if (existingOrders[u.id]) continue;
    if (u.moraleStateCode === "withdrawing" || u.moraleStateCode === "incapable") continue;

    const dObj = distToObjective(u, objCells);
    const inObjZone = side === "zsu" ? dObj <= 1 : dObj === 0;
    const onObjective = objSet.has(keyOf(u.x, u.y));

    // Оценим лучший возможный выстрел по обнаруженным целям
    let bestShot = null;
    if (spottedEnemies.length > 0 && typeof game.previewFire === "function") {
      for (const foe of spottedEnemies) {
        const pf = game.previewFire(u.id, { unitId: foe.id });
        if (!pf || !pf.ok) continue;
        const pHit = typeof pf.pHit === "number" ? pf.pHit : 0;
        const dist = hexGridDist(u.x, u.y, foe.x, foe.y);
        const minP = isSupportFireType(u.type) ? 0.04 : (dist <= 5 ? 0.05 : 0.12);
        if (pHit >= minP) {
          const foeOnObj = distToObjective(foe, objCells) <= 1 ? 25 : 0;
          const score = pHit * 100 + foeOnObj - dist * 1.5;
          if (!bestShot || score > bestShot.score) {
            bestShot = { foe, pHit, dist, score };
          }
        }
      }
    }

    // Ключевое тактическое правило:
    // Если цель ещё НЕ занята нужным числом наших отрядов (assaultCommitted < 3)
    // и данный манёвренный отряд ещё вне зоны цели — он СНАЧАЛА идёт на захват цели,
    // а не застревает в дальней перестрелке! Стреляет только если враг в упор (dist <= 3) или шанс высокий (>= 0.40) при dist <= 5.
    const mustPushObjective =
      objCells.length > 0
      && isManeuverType(u.type)
      && !inObjZone
      && assaultCommitted < Math.max(4, objCells.length);

    const shouldFireNow =
      bestShot && (
        !mustPushObjective
        || bestShot.dist <= 3
        || (bestShot.dist <= 5 && bestShot.pHit >= 0.35)
      );

    if (shouldFireNow) {
      const r = game.planOrder({ unitId: u.id, side, type: "fire", target: { unitId: bestShot.foe.id } });
      if (r && r.ok) {
        issued++;
        continue;
      }
    }

    // 2. Определяем цель манёвра / разведки
    let goal = null;
    let minDist = 0;
    let maxDist = Infinity;
    let onContact = "halt";

    if (u.type === "hq") {
      if (objCenter) {
        const d = hexGridDist(u.x, u.y, Math.round(objCenter[0]), Math.round(objCenter[1]));
        if (d > 10) {
          goal = [Math.round(objCenter[0]), Math.round(objCenter[1])];
          minDist = 5; maxDist = 9;
        }
      }
    } else if (u.type === "mortar" || u.type === "artillery") {
      const ref = spottedEnemies.length
        ? [spottedEnemies[0].x, spottedEnemies[0].y]
        : (suspectedCoords.length ? suspectedCoords[0] : (objCenter ? [Math.round(objCenter[0]), Math.round(objCenter[1])] : null));
      if (ref) {
        const d = hexGridDist(u.x, u.y, ref[0], ref[1]);
        if (d > 14 || d < 4) {
          goal = ref;
          minDist = 6; maxDist = 12;
        }
      }
    } else if (u.type === "atgm" || u.type === "manpads") {
      const ref = spottedEnemies.length
        ? [spottedEnemies[0].x, spottedEnemies[0].y]
        : (suspectedCoords.length ? suspectedCoords[0] : (objCenter ? [Math.round(objCenter[0]), Math.round(objCenter[1])] : null));
      if (ref) {
        goal = ref;
        minDist = 1; maxDist = 4;
      }
    } else {
      // Разведка, пехота, ДШВ, мех, танки
      if (mustPushObjective) {
        // Приоритет №1: занять свободные целевые гексы!
        const enemyKeys = new Set(spottedEnemies.map((e) => keyOf(e.x, e.y)));
        const freeObj = objCells.filter(([x, y]) => !reserved.has(keyOf(x, y)) && !enemyKeys.has(keyOf(x, y)));
        const pool = freeObj.length ? freeObj : objCells;
        goal = pool[objSlot % pool.length];
        objSlot++;
        assaultCommitted++;
        onContact = "continue";
      } else if (spottedEnemies.length > 0) {
        // Видим врага, но не смогли выстрелить (нет ЛОС / далеко) — сближаемся
        let nearest = spottedEnemies[0];
        let bestD = hexGridDist(u.x, u.y, nearest.x, nearest.y);
        for (const f of spottedEnemies) {
          const d = hexGridDist(u.x, u.y, f.x, f.y);
          if (d < bestD) { bestD = d; nearest = f; }
        }
        goal = [nearest.x, nearest.y];
        onContact = "continue";
      } else if (suspectedCoords.length > 0) {
        const sc = suspectedCoords[probeSlot % suspectedCoords.length];
        probeSlot++;
        goal = sc;
        onContact = "continue";
      } else {
        // НЕТ ни обнаруженных врагов, ни донесений ISTAR!
        // Если цель ещё не занята — идём на цель; иначе разведка и передовые отряды ищут врага за целью.
        const shouldProbeBeyond =
          (u.type === "recon" && (ownInObjZone >= 2 || inObjZone || dObj <= 4))
          || (ownInObjZone >= 4 && probeSlot < 3);

        if (shouldProbeBeyond) {
          goal = reconProbeTarget(ownUnits, objCenter, view.turn || 1, probeSlot, mapW, mapH);
          probeSlot++;
          onContact = "halt";
        } else if (objCells.length > 0 && !onObjective) {
          goal = objCells[objSlot % objCells.length];
          objSlot++;
          onContact = "continue";
        } else if (!objCells.length) {
          goal = reconProbeTarget(ownUnits, objCenter, view.turn || 1, probeSlot, mapW, mapH);
          probeSlot++;
        }
      }
    }

    if (goal) {
      const step = pickBestMoveStep(game, u, goal[0], goal[1], reserved, {
        minDistFromGoal: minDist,
        maxDistFromGoal: maxDist,
        orderType: "move",
        reservedStep1,
      });
      if (step) {
        const r = game.planOrder({
          unitId: u.id,
          side,
          type: "move",
          path: step.path,
          onContact: { action: onContact },
        });
        if (r && r.ok) {
          reserved.delete(keyOf(u.x, u.y));
          reserved.add(keyOf(step.x, step.y));
          if (step.path && step.path.length) reservedStep1.add(keyOf(step.path[0][0], step.path[0][1]));
          issued++;
          continue;
        }
      }
    }

    // Если движение не удалось, но есть доступный выстрел — стреляем!
    if (bestShot) {
      const r = game.planOrder({ unitId: u.id, side, type: "fire", target: { unitId: bestShot.foe.id } });
      if (r && r.ok) {
        issued++;
        continue;
      }
    }

    // 3. Иначе наблюдаем в сторону цели или вероятного противника
    const lookTarget = spottedEnemies.length
      ? [spottedEnemies[0].x, spottedEnemies[0].y]
      : (objCenter && !onObjective
        ? [Math.round(objCenter[0]), Math.round(objCenter[1])]
        : reconProbeTarget(ownUnits, objCenter, view.turn || 1, probeSlot, mapW, mapH));
    if (lookTarget && (lookTarget[0] !== u.x || lookTarget[1] !== u.y)) {
      const az = hexAzimuth(u.x, u.y, lookTarget[0], lookTarget[1]);
      const r = game.planOrder({ unitId: u.id, side, type: "observe", azimuth: az, width: 120 });
      if (r && r.ok) issued++;
    }
  }

  return { ok: true, issued };
}
