// engine/mdmp.js — Уровень 2: упрощённый батальонный MDMP (ВППР), 3 варианта COA,
// военная игра «що, якщо», выбор глубины планирования (время vs бонус) и приказ OPORD.
// Чистый headless ES-модуль без зависимости от DOM.

import {
  computeTrustTier, COMBAT_POTENTIALS, SECTOR_ENGINEERING_MULT, CRITICAL_LOSS_THRESHOLDS,
  calcForceCombatPotential, evaluateForceRatio, evaluateCriticalLossStatus,
} from "./campaign.js";

export {
  COMBAT_POTENTIALS, SECTOR_ENGINEERING_MULT, CRITICAL_LOSS_THRESHOLDS,
  calcForceCombatPotential, evaluateForceRatio, evaluateCriticalLossStatus,
};

const MISSION_LABELS = {
  attack: "Наступление / овладение сектором",
  counterattack: "Контратака и восстановление положения",
  defend: "Оборона рубежа и срыв штурма противника",
};

export const ENEMY_COA_OPTIONS = [
  {
    id: "defense_in_depth",
    label: "Оборона в глубину с опорными пунктами и ПТРК",
    riskNote: "Высокая плотность огня на подступах, заминированные дороги.",
  },
  {
    id: "mobile_counterattack",
    label: "Подвижная оборона с бронегруппой контратаки",
    riskNote: "Риск флангового удара при растягивании боевых порядков.",
  },
  {
    id: "artillery_attrition",
    label: "Огневое сдерживание миномётами/артиллерией + БпЛА",
    riskNote: "Повышенный риск потерь при скоплении на открытой местности.",
  },
];

export function createMdmpSession(campaignState, sectorId, missionType = "attack") {
  const sector = (campaignState.sectors || []).find((s) => s.id === sectorId) || campaignState.sectors?.[0];
  const tier = computeTrustTier(campaignState.trust ?? 50);
  const co = campaignState.carryOver || {
    personnelPct: 90,
    fatigue: 20,
    ammoPct: 85,
    fuelPct: 85,
    vehiclesPct: 90,
    experience: 35,
  };

  const isDefense = missionType === "defend";
  const missionLabel = MISSION_LABELS[missionType] || MISSION_LABELS.attack;

  const coas = isDefense
    ? [
        {
          id: "coa_1",
          code: "COA-1",
          title: "Плотная позиционная оборона опорных пунктов",
          battleSystemFocus: "Огневое поражение + фортификация (упор на ПТО и миномёты)",
          formation: "2 роты в первом эшелоне, 1 рота в резерве, миномёты за складками местности",
          mainEffort: "Удержание ключевых перекрёстков и подходов к рубежу",
          logisticsSplit: { frontAmmoPct: 70, reserveAmmoPct: 30, fuelReservePct: 35 },
          estLossesPct: 14,
          estAmmoDrawPct: 26,
          estTimeTurns: 2,
          baseOdds: 68,
        },
        {
          id: "coa_2",
          code: "COA-2",
          title: "Мобильная оборона с засадами и контратакой",
          battleSystemFocus: "Манёвр + разведка (кочующие расчёты ПТРК и бронерезерв)",
          formation: "Выдвинутое боевое охранение, главные силы в глубине, подвижный резерв на фланге",
          mainEffort: "Затягивание колонн в огневой мешок и фланговый удар",
          logisticsSplit: { frontAmmoPct: 55, reserveAmmoPct: 45, fuelReservePct: 60 },
          estLossesPct: 11,
          estAmmoDrawPct: 20,
          estTimeTurns: 3,
          baseOdds: 72,
        },
        {
          id: "coa_3",
          code: "COA-3",
          title: "Огневое истощение и разведка переднего края",
          battleSystemFocus: "Разведка БпЛА + запросы ОВгП старшего штаба",
          formation: "Рассредоточенные наблюдательные посты + укрытая пехота",
          mainEffort: "Срыв выдвижения противника до ближнего боя сберегая людей",
          logisticsSplit: { frontAmmoPct: 60, reserveAmmoPct: 40, fuelReservePct: 40 },
          estLossesPct: 8,
          estAmmoDrawPct: 28,
          estTimeTurns: 2,
          baseOdds: 64,
        },
      ]
    : [
        {
          id: "coa_1",
          code: "COA-1",
          title: "Сосредоточенный удар по главному направлению",
          battleSystemFocus: "Огневое поражение + штурмовой прорыв",
          formation: "Две штурмовые роты в первом эшелоне, резерв и КСП позади",
          mainEffort: "Быстрый захват ключевого объекта до подхода резервов противника",
          logisticsSplit: { frontAmmoPct: 75, reserveAmmoPct: 25, fuelReservePct: 55 },
          estLossesPct: 19,
          estAmmoDrawPct: 30,
          estTimeTurns: 2,
          baseOdds: 66,
        },
        {
          id: "coa_2",
          code: "COA-2",
          title: "Фланговый охват с сковыванием с фронта",
          battleSystemFocus: "Манёвр + скрытное выдвижение + подавление",
          formation: "Сковывающая группа с фронта (1 рота), обходящая ударная группа во фланг (2 роты)",
          mainEffort: "Выход во фланг и перерезание маршрута подвоза противника",
          logisticsSplit: { frontAmmoPct: 60, reserveAmmoPct: 40, fuelReservePct: 65 },
          estLossesPct: 13,
          estAmmoDrawPct: 24,
          estTimeTurns: 3,
          baseOdds: 74,
        },
        {
          id: "coa_3",
          code: "COA-3",
          title: "Пошаговое огневое вытеснение (разведка-удар)",
          battleSystemFocus: "Разведка БпЛА + ОВгП + сбережение личного состава",
          formation: "Малые штурмовые подгруппы за огневым валом миномётов и ПТРК",
          mainEffort: "Подавление огневых точек до сближения пехоты",
          logisticsSplit: { frontAmmoPct: 65, reserveAmmoPct: 35, fuelReservePct: 45 },
          estLossesPct: 10,
          estAmmoDrawPct: 32,
          estTimeTurns: 4,
          baseOdds: 70,
        },
      ];

  return {
    schema: "frago-mdmp-session-v1",
    sectorId: sector?.id || "hostomel_airfield",
    sectorName: sector?.name || "Аеродром Гостомель (Антонов)",
    lane: sector?.lane || "center",
    terrainTag: sector?.terrainTag || "бетонна ВПП · забудова · ліс",
    enemyStrengthEst: sector?.enemyStrengthEst || "десантно-штурмова група",
    intelLevel: sector?.intelLevel ?? 1,
    engineeringReadiness: sector?.engineeringReadiness || (isDefense ? "hasty" : "prepared"),
    engineeringMult: SECTOR_ENGINEERING_MULT[sector?.engineeringReadiness || (isDefense ? "hasty" : "prepared")] || 1.0,
    forceRatio: evaluateForceRatio(
      sector?.friendlyForces || { tank: 3, ifv: 9, apc: 3, atgm: 6, rpg: 18, infantrySquad: 18, mortar: 4 },
      sector?.enemyForces || { tank: 2, ifv: 6, apc: 4, atgm: 4, rpg: 12, infantrySquad: 12, mortar: 2 },
      { defenderFortification: sector?.engineeringReadiness || (isDefense ? "hasty" : "prepared"), missionType }
    ),
    currentLossStatus: evaluateCriticalLossStatus(Math.max(0, 100 - (co.personnelPct ?? 90)), missionType),
    enemyCoaHint: sector?.enemyCoaHint || null,
    salientVulnerable: !!sector?.salientVulnerable,
    missionType,
    missionLabel,
    trust: campaignState.trust ?? 50,
    trustTier: tier,
    carryOver: { ...co },
    mettTc: {
      mission: `${missionLabel} в секторе «${sector?.name || "Гостомель"}»`,
      enemy: sector?.enemyStrengthEst || "Силы противника уточняются разведкой",
      terrainWeather: `${sector?.terrainTag || "Смешанная местность"}; грунт размокший, видимость переменная (VWTF)`,
      troopsSupport: `Боеспособность л/с ${co.personnelPct}%, БК ${co.ammoPct}%, усталость ${co.fatigue}/100; доступно приданных: до ${tier.maxAttachments}, запросов ОВгП: ${tier.fireSupportRequests}`,
      timeAvailable: "Правило 1/3–2/3: штабу батальона — не более 1/3 времени, ротам/взводам (TLP) — 2/3",
      civil: "Пригородная застройка: избегать неизбирательного огня, учитывать укрытия гражданских",
    },
    coas,
    wargameResults: {},
  };
}

export function runWargame(session, coaId, enemyLikelyCoa = "defense_in_depth") {
  const coa = session.coas.find((c) => c.id === coaId) || session.coas[0];
  const enemy = ENEMY_COA_OPTIONS.find((e) => e.id === enemyLikelyCoa) || ENEMY_COA_OPTIONS[0];

  // Матрица взаимодействия COA игрока и вероятного COA противника
  const matchupBonus = {
    coa_1: { defense_in_depth: -4, mobile_counterattack: 2, artillery_attrition: -6 },
    coa_2: { defense_in_depth: 6, mobile_counterattack: 0, artillery_attrition: 4 },
    coa_3: { defense_in_depth: 4, mobile_counterattack: -2, artillery_attrition: 5 },
  };

  const co = session.carryOver;
  const intelBonus = (session.intelLevel || 0) * 5;
  const fatiguePenalty = co.fatigue >= 60 ? -8 : co.fatigue >= 40 ? -4 : 0;
  const ammoPenalty = co.ammoPct < 45 ? -7 : 0;
  const salientPenalty = session.salientVulnerable ? -6 : 0;
  const match = matchupBonus[coa.id]?.[enemy.id] ?? 0;

  const winChancePct = Math.max(25, Math.min(92, coa.baseOdds + intelBonus + fatiguePenalty + ammoPenalty + salientPenalty + match));
  const expectedLossesPct = Math.max(5, Math.min(40, Math.round(coa.estLossesPct - match * 0.5 + (co.fatigue >= 60 ? 4 : 0))));
  const expectedAmmoPct = Math.max(12, Math.min(45, coa.estAmmoDrawPct + (enemy.id === "defense_in_depth" ? 4 : 0)));

  const matrix = [
    {
      phase: "1. Выдвижение и контакт",
      action: `Батальон действует по «${coa.title}» (${coa.formation}).`,
      reaction: `Противник применяет «${enemy.label}»: открывает заградительный огонь и вскрывает наши порядки.`,
      counteraction:
        coa.id === "coa_2"
          ? "Сковывающая группа ставит дымы и подавляет передний край, обходящая группа использует складки местности."
          : coa.id === "coa_3"
          ? "БпЛА доразведует цели, запрос ОВгП и миномёты подавляют расчёты противника до сближения."
          : "Штурмовые группы рассредоточиваются по подгруппам и ведут огонь на подавление.",
    },
    {
      phase: "2. Решающий бой за рубеж",
      action: `Главное усилие: ${coa.mainEffort}.`,
      reaction: "Противник вводит резервную бронегруппу или переносит огонь миномётов на фланг.",
      counteraction:
        session.trustTier.fireSupportRequests > 0
          ? "Используем запрос ОВгП старшего штаба + ПТРК на танкоопасном направлении, вводим резерв."
          : "Переключаем огонь органических средств ПТО и миномётов на бронегруппу, маневрируем резервом.",
    },
    {
      phase: "3. Закрепление / ветка «що, якщо»",
      action: "Овладение рубежом, пополнение БК из второго эшелона, организация круговой обороны.",
      reaction: "Попытка контратаки противника в ослабленный фланг или обстрел занятых позиций.",
      counteraction:
        "При потерях >25% или исчерпании БК <20% — управляемый разрыв контакта на запасной рубеж (обоснованный отход без штрафа доверия).",
    },
  ];

  const fortLevel = session.engineeringReadiness || "unprepared";
  const fortMult = SECTOR_ENGINEERING_MULT[fortLevel] || 1.0;
  const engAdj = session.missionType === "defend"
    ? Math.round((fortMult - 1) * 10)
    : -Math.round((fortMult - 1) * 6);
  const adjWinChancePct = Math.max(20, Math.min(95, winChancePct + engAdj));
  const cumulativeLossesPct = Math.min(100, Math.max(0, 100 - (co.personnelPct ?? 90)) + expectedLossesPct);
  const criticalLossStatus = evaluateCriticalLossStatus(cumulativeLossesPct, session.missionType || "attack");

  const result = {
    coaId: coa.id,
    coaTitle: coa.title,
    enemyCoaId: enemy.id,
    enemyCoaLabel: enemy.label,
    winChancePct: adjWinChancePct,
    expectedLossesPct,
    expectedAmmoPct,
    engineeringReadiness: fortLevel,
    engineeringMult: fortMult,
    forceRatio: session.forceRatio || null,
    criticalLossStatus,
    branchTrigger: "Ветка (Branch): при появлении бронерезерва на фланге — перенести огонь ПТРК/ОВгП и остановить продвижение.",
    sequelNote: "Продолжение (Sequel): при успехе — закрепиться, выровнять фланги с соседними полосами, доложить в штаб.",
    matrix,
  };

  session.wargameResults[coa.id] = result;
  return result;
}

export function finalizeOrder(session, options = {}) {
  const {
    approvedCoaId = session.coas[0].id,
    planningDepth = "detailed", // 'detailed' | 'hasty'
    selectedAttachments = [],
    logisticsSplit = null,
  } = options;

  const coa = session.coas.find((c) => c.id === approvedCoaId) || session.coas[0];
  const allowedIds = new Set((session.trustTier.attachments || []).map((a) => a.id));
  const validAttachments = selectedAttachments
    .filter((id) => allowedIds.has(id))
    .slice(0, session.trustTier.maxAttachments)
    .map((id) => session.trustTier.attachments.find((a) => a.id === id));

  const isDetailed = planningDepth === "detailed";
  const logi = logisticsSplit || coa.logisticsSplit;

  const opord = {
    header: `БОЙОВИЙ НАКАЗ (OPORD) · Сектор «${session.sectorName}» · ${coa.code}`,
    p1_situation: `Противник: ${session.enemyStrengthEst}. Местность: ${session.terrainTag}. Уровень разведки: ${session.intelLevel}/2. Свои силы: батальон (л/с ${session.carryOver.personnelPct}%, БК ${session.carryOver.ammoPct}%, усталость ${session.carryOver.fatigue}/100).`,
    p2_mission: `Батальону выполнить задачу «${session.missionLabel}» в секторе «${session.sectorName}» с целью удержания/освобождения операционной полосы и сбережения личного состава.`,
    p3_execution: `Замысел (${coa.title}): ${coa.formation}. Главное усилие: ${coa.mainEffort}. Глубина планирования: ${isDetailed ? "Детальный план (+1 ход подготовки, +15% устойчивость морали и готовность огня)" : "Быстрый план (старт с хода 1 без задержки, без бонуса координации)"}. Приданные силы: ${validAttachments.length ? validAttachments.map((a) => a.name).join("; ") : "без дополнительных приданных"}.`,
    p4_sustainment: `Распределение БК: первый эшелон ${logi.frontAmmoPct}%, резерв ${logi.reserveAmmoPct}%. Резерв топлива: ${logi.fuelReservePct}%. Запросов ОВгП старшего штаба: ${session.trustTier.fireSupportRequests}.`,
    p5_command_signal: `КСП батальона за вторым эшелоном. Доклад по завершении боя — строго по факту (обоснованный отход для сбережения людей не наказывается). Правило времени 1/3–2/3.`,
  };

  const mdmpContext = {
    schema: "frago-mdmp-context-v1",
    sectorId: session.sectorId,
    sectorName: session.sectorName,
    missionType: session.missionType,
    missionLabel: session.missionLabel,
    coaId: coa.id,
    coaCode: coa.code,
    coaTitle: coa.title,
    planningDepth,
    startTurnDelay: isDetailed ? 1 : 0,
    moraleStabilityBonus: isDetailed ? 0.15 : 0,
    firePrepEfficiencyBonus: isDetailed ? 0.15 : 0,
    selectedAttachments: validAttachments,
    fireSupportRequests: session.trustTier.fireSupportRequests,
    carryOver: { ...session.carryOver },
    opord,
  };

  return { opord, mdmpContext };
}
