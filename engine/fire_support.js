// engine/fire_support.js — Объединённая огневая поддержка (ОВгП / JFS) и зоны координации огня (FSCM).
// Чистый headless ES-модуль без зависимости от DOM.
// Включает режимы огня (плановый / неплановый / с пристрелкой), безопасные удаления от своих,
// дымовые завесы с учётом ветра, риск контрбатарейного огня и разрушение укрытий крупным калибром.

import { hexGridDist, hexNeighbors } from "./hex.js";
import { degradeHexCover, getFortification } from "./engineering.js";
import { getTargetComponents } from "./combat.js";

function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

export const DEFAULT_FIRE_MODES = {
  planned: {
    id: "planned",
    nameRu: "Плановый огонь",
    delayTurns: 0,
    accuracyMult: 1.0,
    suppressionMult: 1.0,
  },
  unplanned: {
    id: "unplanned",
    nameRu: "Неплановый без пристрелки",
    delayTurns: 0,
    accuracyMult: 0.72,
    suppressionMult: 0.85,
  },
  adjusted: {
    id: "adjusted",
    nameRu: "С пристрелкой и корректировкой",
    delayTurns: 1,
    accuracyMult: 1.35,
    suppressionMult: 1.35,
    bracketingHexes: [4, 2],
    laserRangefinderThresholdHexes: 1,
  },
};

export const DEFAULT_SAFETY_DISTANCES = {
  artillery: {
    standardMaxRangeKm: 10,
    dugInOrArmoredHexes: 3,
    openHexes: 5,
    longRangeDugInOrArmoredHexes: 5,
    longRangeOpenHexes: 7,
  },
  air_bomb: {
    heliHexes: 15,
    planeHexes: 20,
  },
  air_rocket: {
    dugInOrArmoredHexes: 5,
    openHexes: 6,
  },
  air_cannon: {
    dugInOrArmoredHexes: 3,
    openHexes: 5,
  },
};

export const DEFAULT_SMOKE_WIND = {
  alongLineHexes: 2,
  crosswindHexes: 5,
  strongCrosswindHexes: 7,
  strongWindThresholdMs: 5,
};

export const DEFAULT_COUNTER_BATTERY = {
  safeTurnsOnPosition: 2,
  warningTurn: 3,
  criticalTurn: 4,
};

export const DEFAULT_JFS_RULES = {
  format: "frago-jfs-v2",
  requestChain: {
    defaultDelayTurns: 0,
    defaultStandaloneQuota: 2,
  },
  fireModes: DEFAULT_FIRE_MODES,
  friendlySafetyDistances: DEFAULT_SAFETY_DISTANCES,
  smokeWind: DEFAULT_SMOKE_WIND,
  counterBattery: DEFAULT_COUNTER_BATTERY,
  effects: [
    {
      id: "suppress",
      nameRu: "Подавить",
      codeEn: "Suppress",
      cost: 1,
      radius: 1,
      durationTurns: 1,
      lethal: true,
      heavy: false,
      caliberMm: 122,
      suppressionCenter: 55,
      suppressionAdj: 30,
      moraleDropCenter: 15,
      moraleDropAdj: 8,
      casualtyRateCenter: 0.08,
      casualtyRateAdj: 0.03,
      vehicleKillChance: 0.05,
      description: "Огневой налёт на подавление: срывает прицельный огонь и манёвр на 1 ход.",
    },
    {
      id: "neutralize",
      nameRu: "Разрушить",
      codeEn: "Neutralize",
      cost: 2,
      radius: 1,
      durationTurns: 2,
      lethal: true,
      heavy: false,
      caliberMm: 152,
      suppressionCenter: 70,
      suppressionAdj: 40,
      moraleDropCenter: 25,
      moraleDropAdj: 12,
      casualtyRateCenter: 0.22,
      casualtyRateAdj: 0.08,
      vehicleKillChance: 0.18,
      coverDegrade: 0.5,
      description: "Вывод позиции из строя: заметные потери, разрушение укрытий (152 мм) и срыв боеспособности.",
    },
    {
      id: "destroy",
      nameRu: "Уничтожить",
      codeEn: "Destroy",
      cost: 3,
      radius: 1,
      durationTurns: 2,
      lethal: true,
      heavy: true,
      caliberMm: 152,
      suppressionCenter: 90,
      suppressionAdj: 55,
      moraleDropCenter: 35,
      moraleDropAdj: 18,
      casualtyRateCenter: 0.42,
      casualtyRateAdj: 0.15,
      vehicleKillChance: 0.35,
      description: "Тяжёлый сосредоточенный удар на уничтожение (152 мм; запрещён в ЗНВ/NFA и ЗОВ/RFA).",
    },
    {
      id: "smoke",
      nameRu: "Задымить",
      codeEn: "Smoke",
      cost: 1,
      radius: 2,
      maxAffectedHexes: 5,
      durationTurns: 2,
      lethal: false,
      heavy: false,
      caliberMm: 122,
      blocksLos: true,
      description: "Дымовая завеса на 2 хода: 2 гекса при ветре вдоль линии огня, 5–7 гексов при боковом ветре.",
    },
    {
      id: "interdict",
      nameRu: "Задержать",
      codeEn: "Interdict",
      cost: 1,
      radius: 1,
      durationTurns: 2,
      lethal: true,
      heavy: false,
      caliberMm: 122,
      suppressionCenter: 35,
      suppressionAdj: 20,
      moraleDropCenter: 10,
      moraleDropAdj: 5,
      casualtyRateCenter: 0.06,
      casualtyRateAdj: 0.02,
      vehicleKillChance: 0.04,
      movePenaltyMult: 0.55,
      description: "Заградительный огонь по маршруту подхода: замедляет движение противника на 2 хода.",
    },
    {
      id: "illuminate",
      nameRu: "Осветить",
      codeEn: "Illuminate",
      cost: 1,
      radius: 2,
      durationTurns: 2,
      lethal: false,
      heavy: false,
      caliberMm: 122,
      visibilityBonusMult: 1.35,
      description: "Освещение сектора на 2 хода: улучшает видимость в сумерках, тумане и дымке.",
    },
  ],
  defaultFscmZones: [
    {
      id: "nfa_hostomel_civilian",
      type: "NFA",
      code: "ЗНВ-1",
      name: "Жилой квартал Гостомеля (гражданские)",
      cx: 74,
      cy: 29,
      radius: 3,
      tag: "допущение",
    },
    {
      id: "rfa_airfield_hangars",
      type: "RFA",
      code: "ЗОВ-1",
      name: "Инфраструктура аэродрома (ангарный сектор)",
      cx: 54,
      cy: 22,
      radius: 3,
      tag: "допущение",
    },
  ],
};

function effectsIndex(rules) {
  const list = (rules && Array.isArray(rules.effects) && rules.effects.length)
    ? rules.effects
    : DEFAULT_JFS_RULES.effects;
  const map = {};
  for (const e of list) map[e.id] = e;
  return map;
}

export function getJfsEffects(rules = DEFAULT_JFS_RULES) {
  return clone((rules && Array.isArray(rules.effects) && rules.effects.length) ? rules.effects : DEFAULT_JFS_RULES.effects);
}

export function getFireModeDef(fireMode, rules = DEFAULT_JFS_RULES) {
  const modes = (rules && rules.fireModes) || DEFAULT_FIRE_MODES;
  return modes[fireMode] || DEFAULT_FIRE_MODES[fireMode] || DEFAULT_FIRE_MODES.planned;
}

/**
 * Инициализация состояния ОВгП и зон FSCM в состоянии боя S.
 */
export function initFireSupport(state, opts = {}) {
  const rules = opts.rules || DEFAULT_JFS_RULES;
  const defQuota = (rules.requestChain && typeof rules.requestChain.defaultStandaloneQuota === "number")
    ? rules.requestChain.defaultStandaloneQuota : 2;
  const qRf = typeof opts.quota === "number" ? opts.quota
    : (opts.quota && typeof opts.quota.rf === "number" ? opts.quota.rf : defQuota);
  const qZsu = typeof opts.quota === "number" ? opts.quota
    : (opts.quota && typeof opts.quota.zsu === "number" ? opts.quota.zsu : defQuota);

  const zones = Array.isArray(opts.fscmZones)
    ? clone(opts.fscmZones)
    : clone(rules.defaultFscmZones || DEFAULT_JFS_RULES.defaultFscmZones);

  state.fireSupport = {
    rulesVersion: rules.format || "frago-jfs-v2",
    quota: { rf: qRf, zsu: qZsu },
    remaining: { rf: qRf, zsu: qZsu },
    used: { rf: 0, zsu: 0 },
    executedCount: { rf: 0, zsu: 0 },
    pendingRequests: [],
    fscmZones: zones,
    activeEffects: {
      smoke: [],
      interdict: [],
      illuminate: [],
      coverDegraded: [],
    },
    batteryStreaks: {},
    nextId: 1,
  };
  return state.fireSupport;
}

/**
 * Обновить квоту ОВгП для стороны (например, из доверия кампании / MDMP).
 */
export function setSideFireSupportQuota(state, side, quota) {
  if (!state.fireSupport) initFireSupport(state);
  const q = Math.max(0, Math.round(Number(quota) || 0));
  state.fireSupport.quota[side] = q;
  state.fireSupport.remaining[side] = Math.max(0, q - (state.fireSupport.used[side] || 0));
  return state.fireSupport.remaining[side];
}

/**
 * Смена огневой позиции батареи (сброс счётчика риска контрбатарейного огня).
 */
export function displaceArtillery(state, side, batteryId = null, newPositionKey = null) {
  if (!state || !state.fireSupport) return { ok: false };
  if (!state.fireSupport.batteryStreaks) state.fireSupport.batteryStreaks = {};
  const key = batteryId || `default_${side}`;
  state.fireSupport.batteryStreaks[key] = {
    side,
    positionKey: newPositionKey || `pos_${Date.now()}`,
    consecutiveTurns: 0,
    lastFireTurn: null,
    risk: "low",
  };
  return { ok: true, batteryId: key };
}

/**
 * Проверить ограничения FSCM (ЗНВ / NFA, ЗОВ / RFA) в точке (x, y) для эффекта.
 */
export function checkFscmAt(fscmZones, x, y, effect) {
  if (!Array.isArray(fscmZones) || !effect) return { allowed: true, zone: null, reason: null };
  for (const z of fscmZones) {
    const d = hexGridDist(x, y, z.cx, z.cy);
    if (d <= (z.radius || 0)) {
      if (z.type === "NFA" && effect.lethal) {
        return {
          allowed: false,
          zone: z,
          reason: `Запрещено FSCM: ${z.code} (${z.name}) — зона неведения огня (ЗНВ/NFA). Разрешены только «Задымить» и «Осветить».`,
        };
      }
      if (z.type === "RFA" && effect.heavy) {
        return {
          allowed: false,
          zone: z,
          reason: `Запрещено FSCM: ${z.code} (${z.name}) — зона ограничения огня (ЗОВ/RFA). Тяжёлый удар «Уничтожить» запрещён.`,
        };
      }
    }
  }
  return { allowed: true, zone: null, reason: null };
}

function isUnitProtectedForSafety(state, unit, gameRules) {
  if (!unit) return false;
  if (unit.dugIn) return true;
  const fort = getFortification(state, unit.x, unit.y);
  if (fort && fort.order >= 1) return true;
  const comp = getTargetComponents(unit, gameRules, { onMarch: false });
  if (comp && comp.vehiclesAlive > 0) return true;
  return false;
}

/**
 * Проверка безопасных удалений от своих подразделений:
 * - Артиллерия (<= 10 км): 3 гекса до окопанных/бронированных своих, 5 гексов до открытых.
 * - Артиллерия (> 10 км): 5 гексов до окопанных/бронированных, 7 гексов до открытых.
 * - Авиация: бомбы 15–20 гексов, НАР/УР 5–6 гексов, пушка 3–5 гексов.
 */
export function checkFriendlySafety(state, side, x, y, effect, opts = {}) {
  if (!effect || !effect.lethal) {
    return { dangerClose: false, warning: false, platform: opts.platform || "artillery", safeDistDugIn: 0, safeDistOpen: 0, units: [] };
  }
  const rules = (opts.rules && opts.rules.friendlySafetyDistances) || DEFAULT_SAFETY_DISTANCES;
  const platform = opts.platform || "artillery";
  const rangeKm = typeof opts.rangeKm === "number" ? opts.rangeKm : 8;
  const aircraftType = opts.aircraftType || (rangeKm > 10 ? "plane" : "heli");

  let safeDistDugIn = 3;
  let safeDistOpen = 5;

  if (platform === "air_bomb") {
    const cfg = rules.air_bomb || DEFAULT_SAFETY_DISTANCES.air_bomb;
    safeDistDugIn = aircraftType === "plane" ? cfg.planeHexes : cfg.heliHexes;
    safeDistOpen = cfg.planeHexes;
  } else if (platform === "air_rocket") {
    const cfg = rules.air_rocket || DEFAULT_SAFETY_DISTANCES.air_rocket;
    safeDistDugIn = cfg.dugInOrArmoredHexes;
    safeDistOpen = cfg.openHexes;
  } else if (platform === "air_cannon") {
    const cfg = rules.air_cannon || DEFAULT_SAFETY_DISTANCES.air_cannon;
    safeDistDugIn = cfg.dugInOrArmoredHexes;
    safeDistOpen = cfg.openHexes;
  } else {
    const cfg = rules.artillery || DEFAULT_SAFETY_DISTANCES.artillery;
    const longRange = rangeKm > (cfg.standardMaxRangeKm || 10);
    safeDistDugIn = longRange ? cfg.longRangeDugInOrArmoredHexes : cfg.dugInOrArmoredHexes;
    safeDistOpen = longRange ? cfg.longRangeOpenHexes : cfg.openHexes;
  }

  const near = [];
  for (const u of (state.units || [])) {
    if (!u.alive || u.side !== side) continue;
    const d = hexGridDist(x, y, u.x, u.y);
    const isProtected = isUnitProtectedForSafety(state, u, opts.gameRules);
    const reqDist = isProtected ? safeDistDugIn : safeDistOpen;
    if (d < reqDist) {
      near.push({
        id: u.id,
        name: u.name,
        x: u.x,
        y: u.y,
        dist: d,
        protected: isProtected,
        requiredDist: reqDist,
      });
    }
  }

  return {
    dangerClose: near.length > 0,
    warning: near.length > 0,
    platform,
    rangeKm,
    safeDistDugIn,
    safeDistOpen,
    units: near,
  };
}

/**
 * Обратно-совместимая обёртка проверки дружественного огня (использует реальные безопасные удаления при отсутствии radiusOverride).
 */
export function checkFriendlyFire(state, side, x, y, effect, radiusOverride = null, opts = {}) {
  if (!effect || !effect.lethal) return { warning: false, dangerClose: false, units: [] };
  if (radiusOverride !== null) {
    const near = [];
    for (const u of (state.units || [])) {
      if (!u.alive || u.side !== side) continue;
      const d = hexGridDist(x, y, u.x, u.y);
      if (d <= radiusOverride) near.push({ id: u.id, name: u.name, x: u.x, y: u.y, dist: d });
    }
    return { warning: near.length > 0, dangerClose: near.length > 0, units: near };
  }
  return checkFriendlySafety(state, side, x, y, effect, opts);
}

/**
 * Собрать гексы в радиусе от (x, y) в пределах карты.
 */
export function hexesInRadius(cx, cy, radius, W, H) {
  const out = [{ x: cx, y: cy, dist: 0 }];
  if (radius <= 0) return out;
  const seen = new Set([`${cx},${cy}`]);
  let frontier = [[cx, cy]];
  for (let r = 1; r <= radius; r++) {
    const next = [];
    for (const [fx, fy] of frontier) {
      for (const [nx, ny] of hexNeighbors(fx, fy)) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const k = `${nx},${ny}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ x: nx, y: ny, dist: r });
        next.push([nx, ny]);
      }
    }
    frontier = next;
  }
  return out;
}

/**
 * Построить полосу дымовой завесы с учётом направления ветра относительно линии огня:
 * - ветер вдоль линии огня: 2 гекса;
 * - боковой ветер: 5–7 гексов (5 при обычном ветре, 7 при сильном >= 5 м/с).
 */
export function buildSmokeScreenHexes(cx, cy, W, H, opts = {}) {
  const cfg = (opts.rules && opts.rules.smokeWind) || DEFAULT_SMOKE_WIND;
  let windRelation = opts.windRelation || null;
  const windSpeedMs = typeof opts.windSpeedMs === "number" ? opts.windSpeedMs : 3;

  if (!windRelation) {
    if (typeof opts.windDirDeg === "number" && typeof opts.fireAzimuthDeg === "number") {
      let diff = Math.abs(((opts.windDirDeg - opts.fireAzimuthDeg) % 180 + 180) % 180);
      if (diff > 90) diff = 180 - diff;
      windRelation = diff <= 35 ? "along" : "cross";
    } else {
      windRelation = "cross";
    }
  }

  let targetCount = cfg.crosswindHexes || 5;
  if (windRelation === "along") {
    targetCount = cfg.alongLineHexes || 2;
  } else if (windSpeedMs >= (cfg.strongWindThresholdMs || 5)) {
    targetCount = cfg.strongCrosswindHexes || 7;
  }

  // Строим линейную полосу гексов, центрированную на (cx, cy)
  const hexes = [{ x: cx, y: cy, dist: 0 }];
  const seen = new Set([`${cx},${cy}`]);
  const axisAngleRad = ((typeof opts.windDirDeg === "number" ? opts.windDirDeg : 90) * Math.PI) / 180;
  const dx = Math.sin(axisAngleRad);
  const dy = -Math.cos(axisAngleRad);

  const expandFrom = (startX, startY, dirSign) => {
    let curX = startX, curY = startY;
    for (let step = 1; step <= targetCount && hexes.length < targetCount; step++) {
      let best = null;
      let bestDot = -Infinity;
      for (const [nx, ny] of hexNeighbors(curX, curY)) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        if (seen.has(`${nx},${ny}`)) continue;
        const vx = nx - curX;
        const vy = ny - curY;
        const dot = (vx * dx + vy * dy) * dirSign;
        if (dot > bestDot) { bestDot = dot; best = [nx, ny]; }
      }
      if (!best) break;
      seen.add(`${best[0]},${best[1]}`);
      hexes.push({ x: best[0], y: best[1], dist: hexGridDist(cx, cy, best[0], best[1]) });
      curX = best[0];
      curY = best[1];
    }
  };

  if (windRelation === "along") {
    expandFrom(cx, cy, 1);
  } else {
    // Расширяем поперечно в обе стороны от центра
    let leftX = cx, leftY = cy, rightX = cx, rightY = cy;
    for (let i = 0; i < targetCount && hexes.length < targetCount; i++) {
      const sign = i % 2 === 0 ? 1 : -1;
      const baseX = sign === 1 ? rightX : leftX;
      const baseY = sign === 1 ? rightY : leftY;
      let best = null;
      let bestDot = -Infinity;
      for (const [nx, ny] of hexNeighbors(baseX, baseY)) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        if (seen.has(`${nx},${ny}`)) continue;
        const dot = ((nx - baseX) * dx + (ny - baseY) * dy) * sign;
        if (dot > bestDot) { bestDot = dot; best = [nx, ny]; }
      }
      if (!best) break;
      seen.add(`${best[0]},${best[1]}`);
      hexes.push({ x: best[0], y: best[1], dist: hexGridDist(cx, cy, best[0], best[1]) });
      if (sign === 1) { rightX = best[0]; rightY = best[1]; }
      else { leftX = best[0]; leftY = best[1]; }
    }
  }

  return { hexes, windRelation, smokeWidthHexes: hexes.length };
}

/**
 * Запросить удар/эффект ОВгП.
 */
export function requestFireSupport(state, side, req, ctx = {}) {
  if (!state.fireSupport) initFireSupport(state);
  const fs = state.fireSupport;
  const rules = ctx.rules || DEFAULT_JFS_RULES;
  const idx = effectsIndex(rules);
  const effect = idx[req && req.effectId];
  if (!effect) return { ok: false, reason: `Неизвестный эффект ОВгП: ${req && req.effectId}` };

  const x = Math.round(Number(req.x));
  const y = Math.round(Number(req.y));
  const W = ctx.W || 160;
  const H = ctx.H || 100;
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= W || y >= H) {
    return { ok: false, reason: "Целевой гекс вне пределов карты." };
  }

  const cost = effect.cost || 1;
  const rem = fs.remaining[side] || 0;
  if (rem < cost) {
    return {
      ok: false,
      reason: `Недостаточно запросов ОВгП: требуется ${cost}, доступно ${rem} из ${fs.quota[side] || 0}.`,
    };
  }

  const fscm = checkFscmAt(fs.fscmZones, x, y, effect);
  if (!fscm.allowed) {
    if (ctx.logEvent) {
      ctx.logEvent(state.turn, 0, "jfsBlocked", null, {
        side,
        effectId: effect.id,
        effectName: effect.nameRu,
        x, y,
        zoneId: fscm.zone.id,
        zoneCode: fscm.zone.code,
        zoneType: fscm.zone.type,
        zoneName: fscm.zone.name,
        reason: fscm.reason,
      }, [side]);
    }
    return { ok: false, blockedByFscm: true, zone: fscm.zone, reason: fscm.reason };
  }

  const fireMode = (req.fireMode === "unplanned" || req.fireMode === "adjusted" || req.fireMode === "planned")
    ? req.fireMode
    : "planned";
  const modeDef = getFireModeDef(fireMode, rules);
  const platform = req.platform || "artillery";
  const rangeKm = typeof req.rangeKm === "number" ? req.rangeKm : 8;

  const safety = checkFriendlySafety(state, side, x, y, effect, {
    platform,
    rangeKm,
    aircraftType: req.aircraftType,
    rules,
    gameRules: ctx.gameRules,
  });

  const delay = typeof req.delayTurns === "number"
    ? Math.max(0, Math.round(req.delayTurns))
    : modeDef.delayTurns;

  const requestObj = {
    id: `jfs_${fs.nextId++}`,
    side,
    effectId: effect.id,
    effectName: effect.nameRu,
    fireMode,
    fireModeName: modeDef.nameRu,
    platform,
    rangeKm,
    batteryId: req.batteryId || `default_${side}`,
    batteryPos: req.batteryPos || null,
    displaced: !!req.displaced,
    hasLaserRangefinder: !!req.hasLaserRangefinder,
    windRelation: req.windRelation || null,
    windDirDeg: typeof req.windDirDeg === "number" ? req.windDirDeg : null,
    windSpeedMs: typeof req.windSpeedMs === "number" ? req.windSpeedMs : null,
    fireAzimuthDeg: typeof req.fireAzimuthDeg === "number" ? req.fireAzimuthDeg : null,
    cost,
    x, y,
    spotterUnitId: req.spotterUnitId || null,
    requestedTurn: state.turn,
    executeTurn: state.turn + delay,
    delayTurns: delay,
    friendlyFireWarning: safety.dangerClose,
    dangerClose: safety.dangerClose,
    safeDistDugIn: safety.safeDistDugIn,
    safeDistOpen: safety.safeDistOpen,
    friendlyFireUnits: safety.units.map((u) => u.id),
  };

  fs.remaining[side] = rem - cost;
  fs.used[side] = (fs.used[side] || 0) + cost;
  fs.pendingRequests.push(requestObj);

  if (ctx.logEvent) {
    ctx.logEvent(state.turn, 0, "jfsRequested", null, {
      requestId: requestObj.id,
      side,
      effectId: effect.id,
      effectName: effect.nameRu,
      fireMode,
      fireModeName: modeDef.nameRu,
      platform,
      rangeKm,
      cost,
      remainingAfter: fs.remaining[side],
      quota: fs.quota[side],
      x, y,
      executeTurn: requestObj.executeTurn,
      delayTurns: delay,
      spotterUnitId: requestObj.spotterUnitId,
      friendlyFireWarning: safety.dangerClose,
      dangerClose: safety.dangerClose,
      safeDistDugIn: safety.safeDistDugIn,
      safeDistOpen: safety.safeDistOpen,
      friendlyFireUnits: safety.units.map((u) => u.id),
    }, [side]);
  }

  return { ok: true, request: clone(requestObj), friendlyFire: safety, safety };
}

function applyCasualtiesToUnit(u, rate, vehicleKillChance, rng) {
  const rand = rng ? () => rng.next() : () => Math.random();
  let lostPersonnel = 0;
  let lostVehicles = 0;

  if (u.composition && u.composition.personnel && typeof u.composition.personnel.current === "number") {
    const cur = u.composition.personnel.current;
    if (cur > 0 && rate > 0) {
      const expected = cur * rate;
      const base = Math.floor(expected);
      const frac = expected - base;
      lostPersonnel = Math.min(cur, base + (rand() < frac ? 1 : 0));
      if (lostPersonnel === 0 && rate >= 0.14 && cur > 0 && rand() < 0.65) lostPersonnel = 1;
      u.composition.personnel.current = Math.max(0, cur - lostPersonnel);
    }
  } else if (typeof u.health === "number" && u.health > 0 && rate > 0) {
    lostPersonnel = Math.min(u.health, Math.max(1, Math.round(u.health * rate)));
    u.health = Math.max(0, u.health - lostPersonnel);
  }

  if (u.composition && Array.isArray(u.composition.equipment) && vehicleKillChance > 0) {
    for (const eq of u.composition.equipment) {
      const n = typeof eq.present === "number" ? eq.present : 0;
      if (n <= 0) continue;
      let killed = 0;
      for (let i = 0; i < n; i++) {
        if (rand() < vehicleKillChance) killed++;
      }
      if (killed > 0) {
        eq.present = Math.max(0, n - killed);
        lostVehicles += killed;
      }
    }
  }

  return { lostPersonnel, lostVehicles };
}

function trackCounterBattery(fs, req, turn, rules, logEventFn) {
  if (req.platform && req.platform.startsWith("air_")) {
    return { risk: "none", consecutiveTurns: 0, warning: false };
  }
  // counterBatteryMode: "off" отключает контрбатарейный огонь для обеих сторон, "both" — для обеих.
  if (rules && rules.counterBatteryMode === "off") {
    return { risk: "none", consecutiveTurns: 0, warning: false, disabled: true };
  }
  if (!fs.batteryStreaks) fs.batteryStreaks = {};
  const cbCfg = (rules && rules.counterBattery) || DEFAULT_COUNTER_BATTERY;
  const key = req.batteryId || `default_${req.side}`;
  const posKey = req.batteryPos || "default";
  const prev = fs.batteryStreaks[key];

  let consecutive = 1;
  if (prev && !req.displaced && prev.positionKey === posKey) {
    if (prev.lastFireTurn === turn) {
      consecutive = prev.consecutiveTurns;
    } else if (prev.lastFireTurn === turn - 1 || prev.lastFireTurn === turn - 2) {
      consecutive = (prev.consecutiveTurns || 0) + 1;
    }
  }

  let risk = "low";
  if (consecutive >= (cbCfg.criticalTurn || 4)) risk = "critical";
  else if (consecutive >= (cbCfg.warningTurn || 3)) risk = "elevated";

  fs.batteryStreaks[key] = {
    side: req.side,
    positionKey: posKey,
    consecutiveTurns: consecutive,
    lastFireTurn: turn,
    risk,
  };

  const warning = consecutive > (cbCfg.safeTurnsOnPosition || 2);
  if (warning && logEventFn) {
    logEventFn(turn, 0, "jfsCounterBatteryWarning", null, {
      side: req.side,
      batteryId: key,
      consecutiveTurns: consecutive,
      risk,
      message: `Риск контрбатарейного огня (${risk}): батарея ведёт огонь с одной позиции ${consecutive} ход(а) подряд — требуется смена позиции.`,
    }, [req.side]);
  }
  return { risk, consecutiveTurns: consecutive, warning };
}

/**
 * Разрешение всех запланированных на ход turn ударов ОВгП и обновление активных эффектов на гексах.
 */
export function resolveFireSupportTurn(state, turn, logEventFn, rng, ctx = {}) {
  if (!state.fireSupport) return [];
  const fs = state.fireSupport;
  const rules = ctx.rules || DEFAULT_JFS_RULES;
  const idx = effectsIndex(rules);
  const W = ctx.W || 160;
  const H = ctx.H || 100;

  // 1. Снимаем истёкшие активные эффекты на гексах
  const ae = fs.activeEffects;
  ae.smoke = (ae.smoke || []).filter((e) => e.expiresTurn >= turn);
  ae.interdict = (ae.interdict || []).filter((e) => e.expiresTurn >= turn);
  ae.illuminate = (ae.illuminate || []).filter((e) => e.expiresTurn >= turn);
  ae.coverDegraded = (ae.coverDegraded || []).filter((e) => e.expiresTurn >= turn);

  // 2. Исполняем запросы, срок которых наступил
  const due = [];
  const keep = [];
  for (const r of fs.pendingRequests) {
    if (r.executeTurn <= turn) due.push(r);
    else keep.push(r);
  }
  fs.pendingRequests = keep;

  const weather = ctx.weather || null;
  const executed = [];
  for (const req of due) {
    const effect = idx[req.effectId];
    if (!effect) continue;
    const modeDef = getFireModeDef(req.fireMode || "planned", rules);
    const accMult = modeDef.accuracyMult || 1.0;
    const supMult = modeDef.suppressionMult || 1.0;

    let area = hexesInRadius(req.x, req.y, effect.radius || 0, W, H);
    let smokeMeta = null;
    if (effect.id === "smoke") {
      smokeMeta = buildSmokeScreenHexes(req.x, req.y, W, H, {
        rules,
        windRelation: req.windRelation || (weather && weather.windRelation) || null,
        windDirDeg: req.windDirDeg !== null ? req.windDirDeg : (weather && typeof weather.windDirectionDeg === "number" ? weather.windDirectionDeg : null),
        windSpeedMs: req.windSpeedMs !== null ? req.windSpeedMs : (weather && typeof weather.windSpeedMs === "number" ? weather.windSpeedMs : 3),
        fireAzimuthDeg: req.fireAzimuthDeg,
      });
      area = smokeMeta.hexes;
    }

    const areaMap = new Map(area.map((h) => [`${h.x},${h.y}`, h.dist]));
    const affectedUnits = [];
    let totalCasualties = 0;
    let totalVehiclesLost = 0;
    let totalSuppression = 0;
    let friendlyFireHit = false;
    let coverDegradation = null;

    if (effect.lethal) {
      for (const u of (state.units || [])) {
        if (!u.alive) continue;
        const dist = areaMap.get(`${u.x},${u.y}`);
        if (dist === undefined) continue;
        const isCenter = dist === 0;
        const supAdd = (isCenter ? (effect.suppressionCenter || 0) : (effect.suppressionAdj || 0)) * supMult;
        const morDrop = (isCenter ? (effect.moraleDropCenter || 0) : (effect.moraleDropAdj || 0)) * supMult;
        const casRate = clamp((isCenter ? (effect.casualtyRateCenter || 0) : (effect.casualtyRateAdj || 0)) * accMult, 0, 0.9);
        const vehCh = clamp((isCenter ? (effect.vehicleKillChance || 0) : (effect.vehicleKillChance || 0) * 0.35) * accMult, 0, 0.9);

        const prevSup = u.suppression || 0;
        u.suppression = clamp(prevSup + supAdd, 0, 100);
        u.morale = clamp((u.morale !== undefined ? u.morale : 100) - morDrop, 0, 100);
        u.underFireThisTurn = true;
        if (u.suppression >= 60 && u.moraleState === "steady") u.moraleState = "suppressed";

        const { lostPersonnel, lostVehicles } = applyCasualtiesToUnit(u, casRate, vehCh, rng);
        totalCasualties += lostPersonnel;
        totalVehiclesLost += lostVehicles;
        totalSuppression += (u.suppression - prevSup);
        if (u.side === req.side) friendlyFireHit = true;

        affectedUnits.push({
          id: u.id,
          side: u.side,
          dist,
          suppressionAdded: Math.round(u.suppression - prevSup),
          lostPersonnel,
          lostVehicles,
        });
      }

      // Разрушение укрытий крупным калибром (>= 122 мм каменные здания, >= 152 мм подвалы)
      const caliberMm = effect.caliberMm || (effect.heavy ? 152 : 122);
      coverDegradation = degradeHexCover(state, req.x, req.y, caliberMm, effect.heavy ? 2 : 1);
    }

    const cb = trackCounterBattery(fs, req, turn, rules, logEventFn);

    const dur = Math.max(1, effect.durationTurns || 1);
    const expiresTurn = turn + dur - 1;
    if (effect.id === "smoke") {
      for (const h of area) ae.smoke.push({ x: h.x, y: h.y, expiresTurn, side: req.side, requestId: req.id });
    } else if (effect.id === "interdict") {
      for (const h of area) ae.interdict.push({ x: h.x, y: h.y, expiresTurn, side: req.side, movePenaltyMult: effect.movePenaltyMult || 0.55 });
    } else if (effect.id === "illuminate") {
      for (const h of area) ae.illuminate.push({ x: h.x, y: h.y, expiresTurn, side: req.side, visibilityBonusMult: effect.visibilityBonusMult || 1.35 });
    } else if (effect.id === "neutralize") {
      ae.coverDegraded.push({ x: req.x, y: req.y, expiresTurn, coverDegrade: effect.coverDegrade || 0.5 });
    }

    fs.executedCount[req.side] = (fs.executedCount[req.side] || 0) + 1;

    const evData = {
      requestId: req.id,
      side: req.side,
      effectId: effect.id,
      effectName: effect.nameRu,
      fireMode: req.fireMode || "planned",
      accuracyMult: accMult,
      suppressionMult: supMult,
      platform: req.platform || "artillery",
      x: req.x,
      y: req.y,
      cost: req.cost,
      affectedHexes: area.map((h) => [h.x, h.y]),
      affectedUnits,
      totalCasualties,
      totalVehiclesLost,
      totalSuppression: Math.round(totalSuppression),
      friendlyFireHit,
      dangerClose: !!req.dangerClose,
      smokeWidthHexes: smokeMeta ? smokeMeta.smokeWidthHexes : null,
      windRelation: smokeMeta ? smokeMeta.windRelation : null,
      coverDegradation,
      counterBatteryRisk: cb.risk,
      batteryConsecutiveTurns: cb.consecutiveTurns,
      durationTurns: dur,
      expiresTurn,
    };

    if (logEventFn) {
      logEventFn(turn, 0, "jfsExecuted", null, evData, ["rf", "zsu"]);
    }
    executed.push(evData);
  }

  return executed;
}

export function isHexSmoked(state, x, y) {
  const list = state && state.fireSupport && state.fireSupport.activeEffects && state.fireSupport.activeEffects.smoke;
  if (!Array.isArray(list) || !list.length) return false;
  return list.some((e) => e.x === x && e.y === y);
}

export function isHexIlluminated(state, x, y) {
  const list = state && state.fireSupport && state.fireSupport.activeEffects && state.fireSupport.activeEffects.illuminate;
  if (!Array.isArray(list) || !list.length) return false;
  return list.some((e) => e.x === x && e.y === y);
}

export function isHexInterdicted(state, x, y) {
  const list = state && state.fireSupport && state.fireSupport.activeEffects && state.fireSupport.activeEffects.interdict;
  if (!Array.isArray(list) || !list.length) return false;
  return list.some((e) => e.x === x && e.y === y);
}

export function getFireSupportView(state, side) {
  if (!state || !state.fireSupport) return null;
  const fs = state.fireSupport;
  const streak = fs.batteryStreaks && fs.batteryStreaks[`default_${side}`]
    ? clone(fs.batteryStreaks[`default_${side}`])
    : { consecutiveTurns: 0, risk: "low" };
  return {
    quota: fs.quota[side] || 0,
    remaining: fs.remaining[side] || 0,
    used: fs.used[side] || 0,
    executedCount: fs.executedCount[side] || 0,
    pendingRequests: clone(fs.pendingRequests.filter((r) => r.side === side)),
    fscmZones: clone(fs.fscmZones),
    activeEffects: clone(fs.activeEffects),
    counterBattery: streak,
  };
}
