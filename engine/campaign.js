// engine/campaign.js — Уровень 1: кампания ЛБЗ, полосы, выступы, доверие (0–100), очки победы и перенос состояния.
// Чистый headless ES-модуль без зависимости от DOM.

import { initEconomyState, applyCampaignTurnIncome, DEFAULT_ECONOMY } from "./economy.js";

export const CAMPAIGN_STORAGE_KEY = "frago_campaign_v1";

const LANE_ORDER = ["left", "center", "right"];

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export function computeTrustTier(trust) {
  const t = clamp(Math.round(Number(trust) || 0), 0, 100);
  if (t < 30) {
    return {
      tier: 1,
      id: "low",
      label: "Низкое доверие",
      range: "0–29",
      attachments: [
        { id: "uav_recon", name: "Расчёт БпЛА разведки (Mavic/Лелека)", role: "разведка" },
      ],
      maxAttachments: 1,
      resupplyMultiplier: 0.7,
      fireSupportRequests: 0,
      commandFreedom: "restricted",
      commandFreedomLabel: "Жёсткий контроль штаба (только утверждённый COA)",
    };
  }
  if (t < 55) {
    return {
      tier: 2,
      id: "base",
      label: "Базовое доверие",
      range: "30–54",
      attachments: [
        { id: "uav_recon", name: "Расчёт БпЛА разведки (Mavic/Лелека)", role: "разведка" },
        { id: "atgm_squad", name: "Отделение ПТРК (Стугна-П / Javelin)", role: "ПТО" },
      ],
      maxAttachments: 1,
      resupplyMultiplier: 1.0,
      fireSupportRequests: 1,
      commandFreedom: "standard",
      commandFreedomLabel: "Стандартное согласование (выбор из 3 COA)",
    };
  }
  if (t < 80) {
    return {
      tier: 3,
      id: "high",
      label: "Высокое доверие",
      range: "55–79",
      attachments: [
        { id: "uav_recon", name: "Расчёт БпЛА разведки (Mavic/Лелека)", role: "разведка" },
        { id: "atgm_squad", name: "Отделение ПТРК (Стугна-П / Javelin)", role: "ПТО" },
        { id: "mortar_battery", name: "Миномётная батарея 120 мм (ОВгП)", role: "огневая поддержка" },
      ],
      maxAttachments: 2,
      resupplyMultiplier: 1.25,
      fireSupportRequests: 2,
      commandFreedom: "free",
      commandFreedomLabel: "Свобода манёвра и выбора варианта действий",
    };
  }
  return {
    tier: 4,
    id: "full",
    label: "Полное доверие",
    range: "80–100",
    attachments: [
      { id: "uav_recon", name: "Расчёт БпЛА разведки (Mavic/Лелека)", role: "разведка" },
      { id: "atgm_squad", name: "Отделение ПТРК (Стугна-П / Javelin)", role: "ПТО" },
      { id: "mortar_battery", name: "Миномётная батарея 120 мм (ОВгП)", role: "огневая поддержка" },
      { id: "tank_platoon", name: "Приданный танковый взвод (3 танка)", role: "бронегруппа" },
    ],
    maxAttachments: 3,
    resupplyMultiplier: 1.5,
    fireSupportRequests: 3,
    commandFreedom: "initiative",
    commandFreedomLabel: "Полная инициатива командира + приоритет ОВгП и снабжения",
  };
}

/** Узлы снабжения стороны: сектора под её контролем, помеченные supplyNode (если пометок нет — все её сектора). */
export function countSupplyNodes(state, side) {
  const secs = (state && state.sectors) || [];
  const marked = secs.some((s) => s.supplyNode === true);
  return secs.filter((s) => s.owner === side && (!marked || s.supplyNode === true)).length;
}

/** Подключить экономику ОС к состоянию кампании (ОС отдельно от ОП state.vp). */
export function ensureCampaignEconomy(state, economyCfg = null) {
  if (!state) return state;
  if (!state.economy || !state.economy.sides) {
    state.economy = initEconomyState(economyCfg || DEFAULT_ECONOMY, ["zsu", "rf"]);
  }
  return state;
}

/** Доход ОС обеим сторонам по одинаковым правилам в начале хода кампании. */
export function applyCampaignEconomyIncome(state, economyCfg = null) {
  ensureCampaignEconomy(state, economyCfg);
  const cfg = economyCfg || DEFAULT_ECONOMY;
  const out = {};
  for (const side of ["zsu", "rf"]) {
    out[side] = applyCampaignTurnIncome(state.economy, side, countSupplyNodes(state, side), state.turn, cfg);
  }
  return out;
}

export function createCampaignState(campaignData, playerSide = "zsu", economyCfg = null) {
  const sectors = (campaignData.sectors || []).map((s) => ({
    ...s,
    owner: s.owner,
    vpClaimed: s.owner === playerSide ? true : !!s.vpClaimed,
    intelLevel: clamp(Number(s.intelLevel ?? 0), 0, 2),
    engineeringReadiness: s.engineeringReadiness || (s.owner === playerSide ? "hasty" : "prepared"),
    engineeringMult: SECTOR_ENGINEERING_MULT[s.engineeringReadiness || (s.owner === playerSide ? "hasty" : "prepared")] || 1.0,
    salientVulnerable: false,
    enemyCoaHint: s.intelLevel >= 2 ? "Удержание ключевых перекрёстков и фланговое прикрытие" : null,
  }));

  const state = {
    schema: "frago-campaign-state-v1",
    campaignId: campaignData.id || "kyiv_2022_test",
    title: campaignData.title || "Кампания FragO",
    playerSide,
    turn: 1,
    vp: sectors.filter((s) => s.owner === playerSide).reduce((sum, s) => sum + (s.importance || 0), 0),
    trust: 50,
    trustLog: [
      { turn: 1, delta: 0, trustAfter: 50, reason: "Начало кампании: штаб оценивает батальон на базовом уровне." },
    ],
    carryOver: {
      personnelPct: 92,
      fatigue: 18,
      ammoPct: 88,
      fuelPct: 85,
      vehiclesPct: 90,
      experience: 35,
    },
    sectors,
    history: [],
  };

  detectSalients(state);
  ensureCampaignEconomy(state, economyCfg || (campaignData && campaignData.economy) || null);
  return state;
}

export function detectSalients(state) {
  const side = state.playerSide || "zsu";
  const maxTierByLane = { left: 0, center: 0, right: 0 };
  for (const s of state.sectors) {
    if (s.owner === side && (s.tier || 0) > (maxTierByLane[s.lane] || 0)) {
      maxTierByLane[s.lane] = s.tier || 0;
    }
  }

  const salients = [];
  for (const s of state.sectors) {
    let vulnerable = false;
    if (s.owner === side && (s.tier || 0) >= 2) {
      if (s.lane === "center") {
        // Центральная полоса выдвинута вперёд без прикрытия обоих флангов
        vulnerable = s.tier > maxTierByLane.left && s.tier > maxTierByLane.right;
      } else if (s.lane === "left") {
        vulnerable = s.tier > maxTierByLane.center;
      } else if (s.lane === "right") {
        vulnerable = s.tier > maxTierByLane.center;
      }
    }
    s.salientVulnerable = vulnerable;
    if (vulnerable) salients.push(s.id);
  }
  return salients;
}

function getSector(state, sectorId) {
  return state.sectors.find((s) => s.id === sectorId) || null;
}

export function hasAdjacentFriendlyInOwnLane(state, sector) {
  const side = state.playerSide || "zsu";
  return state.sectors.some(
    (other) =>
      other.lane === sector.lane &&
      other.owner === side &&
      Math.abs((other.tier || 0) - (sector.tier || 0)) === 1
  );
}

export function getAllowedActions(state, sectorId) {
  detectSalients(state);
  const sector = getSector(state, sectorId);
  if (!sector) return { sectorId, salientVulnerable: false, flankWarning: null, actions: [] };

  const side = state.playerSide || "zsu";
  const isOwned = sector.owner === side;
  const isContested = sector.owner === "contested";
  const isEnemy = !isOwned && !isContested;
  const adjOwnLane = hasAdjacentFriendlyInOwnLane(state, sector);

  // Предупреждение о возможном выступе при захвате или удержании
  let flankWarning = null;
  if (sector.salientVulnerable) {
    flankWarning = "Опасный выступ! Сектор выдвинут вперёд без прикрытия соседней полосы — высок риск вражеской контратаки во фланг.";
  } else if (!isOwned && adjOwnLane && (sector.tier || 0) >= 2) {
    const neighborLanes = sector.lane === "center" ? ["left", "right"] : ["center"];
    const maxN = Math.min(
      ...neighborLanes.map((ln) =>
        Math.max(0, ...state.sectors.filter((x) => x.lane === ln && x.owner === side).map((x) => x.tier || 0))
      )
    );
    if (sector.tier > maxN) {
      flankWarning = "Внимание: продвижение в этот сектор создаст незащищённый выступ без фланговой поддержки соседней полосы.";
    }
  }

  const actions = [];

  if (isEnemy || isContested) {
    actions.push({
      id: isContested ? "counterattack" : "attack",
      label: isContested ? "Контратака (MDMP → бой)" : "Атака сектора (MDMP → бой)",
      enabled: adjOwnLane,
      reason: adjOwnLane
        ? "Смежный сектор в своей полосе ответственности"
        : "Атака разрешена только на смежный сектор в своей полосе ответственности",
      isCombat: true,
    });
  }

  if (isOwned || isContested) {
    actions.push({
      id: "defend",
      label: "Оборона рубежа (MDMP → бой)",
      enabled: isOwned || adjOwnLane,
      reason: isOwned || adjOwnLane
        ? "Удержание сектора и отражение штурма"
        : "Нет выхода к сектору в своей полосе",
      isCombat: true,
    });
  }

  actions.push({
    id: "recon",
    label: "Разведка сектора (БпЛА / РГ)",
    enabled: (isOwned || adjOwnLane) && sector.intelLevel < 2,
    reason:
      sector.intelLevel >= 2
        ? "Разведданные уже полные (уровень 2/2)"
        : isOwned || adjOwnLane
        ? "Повысит уровень разведки (+1) и вскроет замысел противника"
        : "Слишком глубоко за ЛБЗ — нет смежного рубежа в своей полосе",
    isCombat: false,
  });

  if (isOwned) {
    actions.push({
      id: "rest_resupply",
      label: "Отдых и доукомплектование",
      enabled: true,
      reason: "Снижает усталость и пополняет БК/топливо с учётом приоритета доверия",
      isCombat: false,
    });
  }

  return {
    sectorId: sector.id,
    salientVulnerable: !!sector.salientVulnerable,
    flankWarning,
    actions,
  };
}

export function resolveNonCombatAction(state, sectorId, action) {
  const sector = getSector(state, sectorId);
  if (!sector) return { ok: false, message: "Сектор не найден." };

  const tier = computeTrustTier(state.trust);
  const co = state.carryOver;

  if (action === "recon") {
    if (sector.intelLevel >= 2) {
      return { ok: false, message: "Разведданные по сектору уже максимальны (2/2)." };
    }
    sector.intelLevel = clamp(sector.intelLevel + 1, 0, 2);
    const hints = [
      "Вскрыты позиции передового охранения и маршруты подвоза БК.",
      "Подтверждён основной узел обороны противника и сектор огня ПТРК/миномётов.",
    ];
    sector.enemyCoaHint = hints[sector.intelLevel - 1] || hints[1];
    co.fatigue = clamp(co.fatigue + 3, 0, 100);
    co.experience = clamp(co.experience + 2, 0, 100);
    state.turn += 1;
    const msg = `Разведка сектора «${sector.name}»: уровень разведданных ${sector.intelLevel}/2. ${sector.enemyCoaHint}`;
    state.history.push({ turn: state.turn - 1, sectorId, action: "recon", summary: msg });
    saveCampaignState(state);
    return { ok: true, message: msg, state };
  }

  if (action === "rest_resupply") {
    const mult = tier.resupplyMultiplier;
    const fatigueDrop = Math.round(22 * mult);
    const ammoGain = Math.round(24 * mult);
    const fuelGain = Math.round(22 * mult);
    const persGain = Math.round(6 * mult);

    co.fatigue = clamp(co.fatigue - fatigueDrop, 0, 100);
    co.ammoPct = clamp(co.ammoPct + ammoGain, 0, 100);
    co.fuelPct = clamp(co.fuelPct + fuelGain, 0, 100);
    co.personnelPct = clamp(co.personnelPct + persGain, 0, 100);
    co.vehiclesPct = clamp(co.vehiclesPct + Math.round(5 * mult), 0, 100);
    state.turn += 1;
    const msg = `Отдых и снабжение («${sector.name}», множитель доверия ×${mult}): усталость −${fatigueDrop}, БК +${ammoGain}%, топливо +${fuelGain}%.`;
    state.history.push({ turn: state.turn - 1, sectorId, action: "rest_resupply", summary: msg });
    saveCampaignState(state);
    return { ok: true, message: msg, state };
  }

  return { ok: false, message: "Неизвестное небоевое действие." };
}

export function applyReportAndOutcome(state, outcome) {
  const {
    sectorId,
    missionType = "attack",
    result = "victory", // 'victory' | 'draw' | 'defeat' | 'justified_withdrawal'
    casualtiesPct = 12,
    reportHonesty = "honest", // 'honest' | 'embellished' | 'insubordination'
    carryOverDelta = {},
  } = outcome || {};

  const sector = getSector(state, sectorId);
  const side = state.playerSide || "zsu";
  const enemySide = side === "zsu" ? "rf" : "zsu";

  let vpDelta = 0;
  let trustDelta = 0;
  const reasons = [];

  if (result === "victory") {
    trustDelta += 8;
    reasons.push("задача выполнена (+8)");
    if (casualtiesPct <= 15) {
      trustDelta += 3;
      reasons.push("сберегли людей (+3)");
    } else if (casualtiesPct >= 35) {
      trustDelta -= 4;
      reasons.push("высокие потери (−4)");
    }
    if (sector && sector.owner !== side) {
      sector.owner = side;
      if (!sector.vpClaimed) {
        vpDelta = sector.importance || 0;
        state.vp += vpDelta;
        sector.vpClaimed = true;
      }
    }
  } else if (result === "justified_withdrawal") {
    // Обоснованный отход НЕ наказывается!
    reasons.push("обоснованный отход (0 штрафа)");
    if (casualtiesPct <= 15) {
      trustDelta += 2;
      reasons.push("сохранена боеспособность и л/с (+2)");
    }
  } else if (result === "draw") {
    trustDelta += 1;
    reasons.push("позиционный бой (+1)");
    if (sector && sector.owner === enemySide && missionType !== "defend") {
      sector.owner = "contested";
    }
  } else if (result === "defeat") {
    trustDelta -= 7;
    reasons.push("задача не выполнена (−7)");
    if (casualtiesPct >= 35) {
      trustDelta -= 5;
      reasons.push("тяжёлые потери (−5)");
    }
    if (sector && sector.owner === side && missionType === "defend") {
      sector.owner = "contested";
    }
  }

  if (reportHonesty === "honest") {
    trustDelta += 2;
    reasons.push("честный доклад (+2)");
  } else if (reportHonesty === "embellished") {
    trustDelta -= 10;
    reasons.push("приукрашенный/ложный доклад вскрыт штабом (−10)");
  } else if (reportHonesty === "insubordination") {
    trustDelta -= 12;
    reasons.push("нарушение приказа старшего штаба (−12)");
  }

  state.trust = clamp(state.trust + trustDelta, 0, 100);

  // Обновляем перенос состояния батальона
  const co = state.carryOver;
  const loss = Math.max(0, Number(casualtiesPct) || 0);
  co.personnelPct = clamp(Math.round(co.personnelPct - loss * 0.65 + (carryOverDelta.personnelPct || 0)), 15, 100);
  co.fatigue = clamp(Math.round(co.fatigue + (carryOverDelta.fatigue ?? 16)), 0, 100);
  co.ammoPct = clamp(Math.round(co.ammoPct - (carryOverDelta.ammoSpent ?? 22)), 5, 100);
  co.fuelPct = clamp(Math.round(co.fuelPct - (carryOverDelta.fuelSpent ?? 14)), 5, 100);
  co.vehiclesPct = clamp(Math.round(co.vehiclesPct - loss * 0.4 + (carryOverDelta.vehiclesPct || 0)), 15, 100);
  co.experience = clamp(Math.round(co.experience + (result === "victory" ? 6 : 3)), 0, 100);

  const reasonText = reasons.join(", ");
  state.trustLog.unshift({
    turn: state.turn,
    delta: trustDelta,
    trustAfter: state.trust,
    reason: `${sector ? sector.name : sectorId}: ${reasonText}`,
  });
  if (state.trustLog.length > 20) state.trustLog.length = 20;

  state.history.push({
    turn: state.turn,
    sectorId,
    action: missionType,
    result,
    vpDelta,
    trustDelta,
    summary: `${sector ? sector.name : sectorId} (${missionType}): ${result}, ОП +${vpDelta}, доверие ${trustDelta >= 0 ? "+" : ""}${trustDelta}`,
  });

  state.turn += 1;
  ensureCampaignEconomy(state);
  applyCampaignEconomyIncome(state);
  detectSalients(state);
  saveCampaignState(state);

  return {
    vpDelta,
    trustDelta,
    trustAfter: state.trust,
    tier: computeTrustTier(state.trust),
    reasonText,
    state,
  };
}

export function saveCampaignState(state) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(CAMPAIGN_STORAGE_KEY, JSON.stringify(state));
    }
  } catch (_) {}
}

export function loadCampaignState(campaignData) {
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(CAMPAIGN_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.schema === "frago-campaign-state-v1" && parsed.campaignId === campaignData.id) {
          detectSalients(parsed);
          ensureCampaignEconomy(parsed);
          return parsed;
        }
      }
    }
  } catch (_) {}
  return createCampaignState(campaignData);
}

export function resetCampaignState(campaignData) {
  const fresh = createCampaignState(campaignData);
  saveCampaignState(fresh);
  return fresh;
}


// ---------- Боевые потенциалы, инженерная готовность и пороги критических потерь ----------
export const COMBAT_POTENTIALS = {
  tank: 3.1,
  ifv: 0.92,
  apc: 0.55,
  atgm: 0.35,
  rpg: 0.06,
  infantrySquad: 0.25,
  artillery: 1.8,
  mortar: 0.45,
  manpads: 0.20,
};

export const SECTOR_ENGINEERING_MULT = {
  unprepared: 1.0,
  hasty: 1.3,
  prepared: 1.7,
  fortified: 2.5,
};

export const CRITICAL_LOSS_THRESHOLDS = {
  attackerMinPct: 30,
  attackerMaxPct: 40,
  defenderMinPct: 50,
  defenderMaxPct: 60,
};

export function calcForceCombatPotential(forces = {}) {
  if (!forces || typeof forces !== "object") return 0;
  let sum = 0;
  for (const [k, count] of Object.entries(forces)) {
    const w = COMBAT_POTENTIALS[k];
    if (typeof w === "number" && typeof count === "number" && count > 0) {
      sum += w * count;
    }
  }
  return Math.round(sum * 100) / 100;
}

export function evaluateForceRatio(friendlyForces, enemyForces, opts = {}) {
  const friendlyBase = typeof friendlyForces === "number" ? friendlyForces : calcForceCombatPotential(friendlyForces);
  const enemyBase = typeof enemyForces === "number" ? enemyForces : calcForceCombatPotential(enemyForces);
  const fortLevel = opts.defenderFortification || "unprepared";
  const defenderMult = SECTOR_ENGINEERING_MULT[fortLevel] || 1.0;
  const missionType = opts.missionType || "attack";

  const friendlyEff = missionType === "defend" ? friendlyBase * defenderMult : friendlyBase;
  const enemyEff = missionType === "defend" ? enemyBase : enemyBase * defenderMult;
  const ratio = enemyEff > 0 ? Math.round((friendlyEff / enemyEff) * 100) / 100 : (friendlyEff > 0 ? 99 : 1);

  let assessmentRu = "Соотношение сил недостаточное для решительного прорыва";
  if (missionType === "defend") {
    assessmentRu = ratio >= 0.5 ? "Оборона устойчива с учётом инженерного оборудования" : "Высокий риск прорыва противника — требуется усиление";
  } else if (ratio >= 5.0) {
    assessmentRu = "Решающее превосходство на участке прорыва (≥ 5:1)";
  } else if (ratio >= 3.0) {
    assessmentRu = "Достаточное превосходство в полосе наступления (≥ 3:1)";
  } else if (ratio >= 1.5) {
    assessmentRu = "Ограниченное превосходство: требуется огневое подавление до сближения";
  }

  return {
    friendlyPotential: Math.round(friendlyEff * 100) / 100,
    enemyPotential: Math.round(enemyEff * 100) / 100,
    defenderFortification: fortLevel,
    defenderMult,
    ratio,
    meetsBreakthroughRatio: ratio >= 3.0,
    meetsMainEffortRatio: ratio >= 5.0,
    assessmentRu,
  };
}

export function evaluateCriticalLossStatus(lossesPct, role = "attack") {
  const pct = Math.max(0, Math.min(100, Number(lossesPct) || 0));
  const isDef = role === "defend";
  const warn = isDef ? CRITICAL_LOSS_THRESHOLDS.defenderMinPct : CRITICAL_LOSS_THRESHOLDS.attackerMinPct;
  const crit = isDef ? CRITICAL_LOSS_THRESHOLDS.defenderMaxPct : CRITICAL_LOSS_THRESHOLDS.attackerMaxPct;

  let status = "operational";
  let labelRu = "Боеспособен";
  if (pct >= crit) {
    status = "combat_ineffective";
    labelRu = isDef ? "Утрата устойчивости обороны (≥60%)" : "Утрата наступательной боеспособности (≥40%)";
  } else if (pct >= warn) {
    status = "critical_warning";
    labelRu = isDef ? "Критический порог потерь в обороне (50–60%)" : "Критический порог потерь в наступлении (30–40%)";
  }
  return { lossesPct: Math.round(pct * 10) / 10, role: isDef ? "defend" : "attack", warnThresholdPct: warn, criticalThresholdPct: crit, status, labelRu };
}

export function getSectorReadinessSummary(sector, carryOver = null) {
  const fort = (sector && sector.engineeringReadiness) || "unprepared";
  const mult = SECTOR_ENGINEERING_MULT[fort] || 1.0;
  const lossesPct = carryOver && typeof carryOver.personnelPct === "number" ? Math.max(0, 100 - carryOver.personnelPct) : 0;
  const attackLoss = evaluateCriticalLossStatus(lossesPct, "attack");
  const defendLoss = evaluateCriticalLossStatus(lossesPct, "defend");
  return {
    sectorId: sector ? sector.id : null,
    engineeringReadiness: fort,
    engineeringMult: mult,
    attackLossStatus: attackLoss,
    defendLossStatus: defendLoss,
  };
}
