// engine/fire_support.js — Объединённая огневая поддержка (ОВгП / JFS) и меры координации огня (FSCM).
// Чистый ES-модуль без зависимостей от DOM.
// Основано на доктринальным нормам:
// - запрос эффекта вместо конкретной системы,
// - 4-уровневая цепочка запроса с задержкой 1 ход и квотой от доверия,
// - меры координации огня FSCM: ЗНВ / NFA и ЗОВ / RFA + проверка дружественного огня.

import { hexNeighbors, hexGridDist } from "./hex.js";

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }

export const DEFAULT_JFS_RULES = {
  "format": "frago-jfs-v1",
  "title": "Объединённая огневая поддержка (ОВгП / Joint Fire Support) и меры координации огня (FSCM)",
 "source": "доктринальные нормы",
  "doctrinePrinciple": {
    "text": "Командир запрашивает желаемый тактический эффект на цели, а не конкретную артиллерийскую или авиационную систему.",
    "tag": "подтверждено",
  },
  "requestChain": {
    "description": "Запрос проходит 4-уровневую цепочку ОВгП (взвод/рота → группа ОВгП батальона → старший штаб бригады → исполнитель).",
    "defaultDelayTurns": 1,
    "defaultStandaloneQuota": 2,
    "friendlyFireRadiusHexes": 1,
    "tag": "подтверждено",
    "tuningTag": "допущение",
  },
  "effects": [
    {
      "id": "suppress",
      "nameRu": "Подавить",
      "shortRu": "Подавление",
      "category": "physical",
      "cost": 1,
      "radius": 1,
      "lethal": true,
      "heavy": false,
      "suppressionCenter": 55,
      "suppressionAdj": 25,
      "moraleDropCenter": 12,
      "moraleDropAdj": 5,
      "casualtyRateCenter": 0.14,
      "casualtyRateAdj": 0.05,
      "vehicleKillChance": 0.08,
      "durationTurns": 1,
      "description": "Временное лишение противника возможности вести прицельный огонь и маневрировать (+55 подавления в центре, +25 по смежным гексам).",
      "tag": "подтверждено",
      "tuningTag": "допущение",
    },
    {
      "id": "destroy",
      "nameRu": "Уничтожить",
      "shortRu": "Уничтожение",
      "category": "physical",
      "cost": 2,
      "radius": 1,
      "lethal": true,
      "heavy": true,
      "suppressionCenter": 75,
      "suppressionAdj": 35,
      "moraleDropCenter": 22,
      "moraleDropAdj": 10,
      "casualtyRateCenter": 0.55,
      "casualtyRateAdj": 0.18,
      "vehicleKillChance": 0.55,
      "durationTurns": 1,
      "description": "Массированный удар (целевой ущерб 50–60% групповой цели / высокий урон технике). Расходует 2 очка ОВгП; запрещён в ЗОВ и ЗНВ.",
      "tag": "подтверждено",
      "tuningTag": "допущение",
    },
    {
      "id": "neutralize",
      "nameRu": "Разрушить / Повредить",
      "shortRu": "Разрушение",
      "category": "physical",
      "cost": 1,
      "radius": 0,
      "lethal": true,
      "heavy": false,
      "suppressionCenter": 45,
      "suppressionAdj": 0,
      "moraleDropCenter": 10,
      "moraleDropAdj": 0,
      "casualtyRateCenter": 0.22,
      "casualtyRateAdj": 0,
      "vehicleKillChance": 0.18,
      "coverDegrade": 0.5,
      "durationTurns": 4,
      "description": "Разрушение укрытий и фортификаций на целевом гексе (−50% защиты укрытия на 4 хода) плюс подавление и потери.",
      "tag": "подтверждено",
      "tuningTag": "допущение",
    },
    {
      "id": "smoke",
      "nameRu": "Задымить",
      "shortRu": "Дым. завеса",
      "category": "operational",
      "cost": 1,
      "radius": 1,
      "lethal": false,
      "heavy": false,
      "maxAffectedHexes": 3,
      "losOpacityAdd": 1.2,
      "durationTurns": 2,
      "description": "Постановка дымовой завесы на целевом и 2 смежных гексах на 2 хода — перекрывает/резко ухудшает линию видимости (LOS). Разрешено в ЗНВ.",
      "tag": "подтверждено",
      "tuningTag": "допущение",
    },
    {
      "id": "interdict",
      "nameRu": "Запретить действие / Задержать",
      "shortRu": "Воспрещение",
      "category": "operational",
      "cost": 1,
      "radius": 1,
      "lethal": true,
      "heavy": false,
      "suppressionCenter": 30,
      "suppressionAdj": 15,
      "moraleDropCenter": 8,
      "moraleDropAdj": 4,
      "casualtyRateCenter": 0.08,
      "casualtyRateAdj": 0.03,
      "vehicleKillChance": 0.05,
      "movePenaltyMult": 0.55,
      "durationTurns": 2,
      "description": "Заградительный огонь и дистанционное сдерживание: замедляет движение через зону (×0,55) и подавляет отряды на 2 хода.",
      "tag": "подтверждено",
      "tuningTag": "допущение",
    },
    {
      "id": "illuminate",
      "nameRu": "Осветить",
      "shortRu": "Освещение",
      "category": "operational",
      "cost": 1,
      "radius": 2,
      "lethal": false,
      "heavy": false,
      "visibilityBonusMult": 1.35,
      "stealthReduction": 0.35,
      "durationTurns": 2,
      "description": "Освещение целевого района на 2 хода — усиливает обнаружение и снижает штраф плохой видимости/скрытности. Разрешено в ЗНВ.",
      "tag": "подтверждено",
      "tuningTag": "допущение",
    }
  ],
  "fscmTypes": {
    "NFA": {
      "codeUk": "ЗНВ",
      "nameRu": "Зона неведения огня (NFA)",
      "rule": "Запрещены любые летальные удары (Подавить, Уничтожить, Разрушить, Задержать). Допускаются только нелетальные эффекты: Задымить, Осветить.",
      "tag": "подтверждено",
    },
    "RFA": {
      "codeUk": "ЗОВ",
      "nameRu": "Зона ограничения огня (RFA)",
      "rule": "Запрещены тяжёлые удары на уничтожение (Уничтожить). Разрешены точечное подавление, разрушение, воспрещение, дым и освещение.",
      "tag": "подтверждено",
    }
  },
  "defaultFscmZones": [
    {
      "id": "nfa_hostomel_civilian",
      "type": "NFA",
      "code": "ЗНВ-1",
      "name": "Жилой квартал Гостомеля (гражданские)",
      "cx": 74,
      "cy": 29,
      "radius": 3,
      "tag": "допущение",
      "note": "Учебная зона неведения огня (NFA) для отработки FSCM в тактическом бою."
    },
    {
      "id": "rfa_airfield_hangars",
      "type": "RFA",
      "code": "ЗОВ-1",
      "name": "Инфраструктура аэродрома (ангарный сектор)",
      "cx": 54,
      "cy": 22,
      "radius": 3,
      "tag": "допущение",
      "note": "Учебная зона ограничения огня (RFA): запрет тяжёлого удара на уничтожение."
    }
  ]
};

export function effectsIndex(rules = DEFAULT_JFS_RULES) {
  const map = {};
  const list = (rules && Array.isArray(rules.effects)) ? rules.effects : DEFAULT_JFS_RULES.effects;
  for (const e of list) map[e.id] = e;
  return map;
}

export function getJfsEffects(rules = DEFAULT_JFS_RULES) {
  return clone((rules && Array.isArray(rules.effects)) ? rules.effects : DEFAULT_JFS_RULES.effects);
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
    rulesVersion: rules.format || "frago-jfs-v1",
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

/**
 * Проверить риск дружественного огня: свои отряды в радиусе 1 гекса от цели.
 */
export function checkFriendlyFire(state, side, x, y, effect, radiusOverride = null) {
  if (!effect || !effect.lethal) return { warning: false, units: [] };
  const rad = radiusOverride !== null ? radiusOverride : Math.max(1, effect.radius || 0);
  const near = [];
  for (const u of (state.units || [])) {
    if (!u.alive || u.side !== side) continue;
    const d = hexGridDist(x, y, u.x, u.y);
    if (d <= rad) near.push({ id: u.id, name: u.name, x: u.x, y: u.y, dist: d });
  }
  return { warning: near.length > 0, units: near };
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

  const ff = checkFriendlyFire(state, side, x, y, effect);
  const delay = typeof req.delayTurns === "number"
    ? Math.max(0, Math.round(req.delayTurns))
    : ((rules.requestChain && typeof rules.requestChain.defaultDelayTurns === "number")
      ? rules.requestChain.defaultDelayTurns : 1);

  const requestObj = {
    id: `jfs_${fs.nextId++}`,
    side,
    effectId: effect.id,
    effectName: effect.nameRu,
    cost,
    x, y,
    spotterUnitId: req.spotterUnitId || null,
    requestedTurn: state.turn,
    executeTurn: state.turn + delay,
    delayTurns: delay,
    friendlyFireWarning: ff.warning,
    friendlyFireUnits: ff.units.map((u) => u.id),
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
      cost,
      remainingAfter: fs.remaining[side],
      quota: fs.quota[side],
      x, y,
      executeTurn: requestObj.executeTurn,
      delayTurns: delay,
      spotterUnitId: requestObj.spotterUnitId,
      friendlyFireWarning: ff.warning,
      friendlyFireUnits: ff.units.map((u) => u.id),
    }, [side]);
  }

  return { ok: true, request: clone(requestObj), friendlyFire: ff };
}

function applyCasualtiesToUnit(u, rate, vehicleKillChance, rng) {
  const rand = rng ? () => rng.next() : () => Math.random();
  let lostPersonnel = 0;
  let lostVehicles = 0;

  if (u.composition && u.composition.personnel && typeof u.composition.personnel.current === "number") {
    const cur = u.composition.personnel.current;
    if (cur > 0 && rate > 0) {
      // Детерминированно-вероятностный расчёт потерь вокруг целевой доли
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

  const executed = [];
  for (const req of due) {
    const effect = idx[req.effectId];
    if (!effect) continue;
    let area = hexesInRadius(req.x, req.y, effect.radius || 0, W, H);
    if (effect.id === "smoke" && effect.maxAffectedHexes && area.length > effect.maxAffectedHexes) {
      // Центр + 2 смежных гекса (дымовая завеса поперечно)
      area = area.slice(0, effect.maxAffectedHexes);
    }

    const areaMap = new Map(area.map((h) => [`${h.x},${h.y}`, h.dist]));
    const affectedUnits = [];
    let totalCasualties = 0;
    let totalVehiclesLost = 0;
    let totalSuppression = 0;
    let friendlyFireHit = false;

    if (effect.lethal) {
      for (const u of (state.units || [])) {
        if (!u.alive) continue;
        const dist = areaMap.get(`${u.x},${u.y}`);
        if (dist === undefined) continue;
        const isCenter = dist === 0;
        const supAdd = isCenter ? (effect.suppressionCenter || 0) : (effect.suppressionAdj || 0);
        const morDrop = isCenter ? (effect.moraleDropCenter || 0) : (effect.moraleDropAdj || 0);
        const casRate = isCenter ? (effect.casualtyRateCenter || 0) : (effect.casualtyRateAdj || 0);
        const vehCh = isCenter ? (effect.vehicleKillChance || 0) : (effect.vehicleKillChance || 0) * 0.35;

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
    }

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
      x: req.x,
      y: req.y,
      cost: req.cost,
      affectedHexes: area.map((h) => [h.x, h.y]),
      affectedUnits,
      totalCasualties,
      totalVehiclesLost,
      totalSuppression: Math.round(totalSuppression),
      friendlyFireHit,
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
  return {
    quota: fs.quota[side] || 0,
    remaining: fs.remaining[side] || 0,
    used: fs.used[side] || 0,
    executedCount: fs.executedCount[side] || 0,
    pendingRequests: clone(fs.pendingRequests.filter((r) => r.side === side)),
    fscmZones: clone(fs.fscmZones),
    activeEffects: clone(fs.activeEffects),
  };
}
