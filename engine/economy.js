// engine/economy.js — Экономика кампании FragO: очки снабжения (ОС) отдельно от очков победы (ОП),
// общая формула цены (люди, огневая мощь, защита, подвижность, обзор), боеприпасы, топливо,
// эвакуация и ремонт подбитой техники, доверие как допуск к выбору, журнал доходов и расходов.
// Чистый ES-модуль без DOM. Все параметры берутся из data/economy.json (DEFAULT_ECONOMY — запасная копия).

const SIDES = ["zsu", "rf"];

export const DEFAULT_ECONOMY = {
  schema: "frago-economy-v1",
  startSupplyPoints: 1000,
  baseTurnIncome: 100,
  nodeBonus: 20,
  maxNodeBonus: 60,
  pricing: {
    personnel: { perSoldier: 6 },
    firepower: { perPoint: 4, categoryScore: { small_arms: 1, hmg: 2.5, agl: 3, at_unguided: 3, thermobaric: 3, atgm: 8, manpads: 3, autocannon: 6, mortar: 5, tank_gun: 12, artillery: 10 }, defaultScore: 1 },
    protection: { perPoint: 5, personnelArmor: 0.2, equipmentArmor: { bmd: 4, bmp: 4, btr: 3, brm: 3, tank: 10, truck: 1, ural: 1 }, defaultEquipmentArmor: 0 },
    mobility: { perPoint: 3, speedDivisorKmh: 10, transportBonusPerVehicle: 1, footSpeedKmh: 4 },
    vision: { perPoint: 2, sightDivisor: 10, reconBonus: 1 },
    vehicleIds: ["bmd", "bmp", "btr", "brm", "tank", "t64", "t72", "t80", "truck", "ural"],
    roundTo: 1,
  },
  operating: { ammo: { perLoad: 10 }, fuel: { perLiter: 0.05, perRefill: 15 } },
  recovery: { evacuateFraction: 0.15, repairFraction: 0.35 },
  trust: { affectsPrice: false, affectsIncome: false },
  catalog: [],
};

const clone = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const num = (v, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const round2 = (v) => Math.round(v * 100) / 100;

function cfgOf(cfg) { return cfg && typeof cfg === "object" ? cfg : DEFAULT_ECONOMY; }

function weaponsIndex(weapons) {
  const idx = {};
  const list = Array.isArray(weapons) ? weapons : (weapons && Array.isArray(weapons.weapons) ? weapons.weapons : []);
  for (const w of list) if (w && w.id) idx[w.id] = w;
  return idx;
}

/** Приводит отряд, тип отряда или запись каталога к единому описанию для формулы цены. */
export function describeForPricing(unitOrType, economyCfg) {
  const cfg = cfgOf(economyCfg);
  let src = unitOrType;
  if (typeof src === "string") {
    src = (cfg.catalog || []).find((c) => c.id === src) || { id: src };
  }
  src = src || {};
  const comp = src.composition || {};
  let personnel = 0;
  if (typeof src.personnel === "number") personnel = src.personnel;
  else if (comp.personnel) personnel = num(comp.personnel.authorized, num(comp.personnel.current, 0));

  const weapons = {};
  if (src.weapons && !Array.isArray(src.weapons) && typeof src.weapons === "object") {
    for (const [k, v] of Object.entries(src.weapons)) weapons[k] = num(v, 0);
  } else {
    const wc = (src.supply && src.supply.weaponCounts) || src.weaponCounts || null;
    if (wc) for (const [k, v] of Object.entries(wc)) weapons[k] = num(v, 0);
    else if (Array.isArray(src.weapons)) for (const w of src.weapons) { const id = typeof w === "string" ? w : w && w.id; if (id) weapons[id] = (weapons[id] || 0) + 1; }
  }

  const equipment = {};
  if (src.equipment && !Array.isArray(src.equipment) && typeof src.equipment === "object") {
    for (const [k, v] of Object.entries(src.equipment)) equipment[k] = num(v, 0);
  } else {
    const eq = Array.isArray(src.equipment) ? src.equipment : (Array.isArray(comp.equipment) ? comp.equipment : []);
    for (const e of eq) {
      if (!e || !e.id) continue;
      const n = typeof e.present === "number" ? e.present : (typeof e.count === "number" ? e.count : 0);
      equipment[e.id] = (equipment[e.id] || 0) + n;
    }
  }

  let speed = null;
  if (typeof src.speedKmh === "number") speed = src.speedKmh;
  else if (src.speedKmh && typeof src.speedKmh === "object") speed = num(src.speedKmh.marchRoad, num(src.speedKmh.march, null));
  if (speed === null) speed = num(cfg.pricing && cfg.pricing.mobility && cfg.pricing.mobility.footSpeedKmh, 4);

  return {
    id: src.id || src.type || null,
    type: src.type || src.role || null,
    role: src.role || null,
    personnel,
    weapons,
    equipment,
    speedKmh: speed,
    sight: num(src.sight, 18),
  };
}

/**
 * Общая формула цены. Возвращает unitPrice, soldierPrice (за одного выбывшего бойца)
 * и vehiclePrice (за одну потерянную машину) — режим боя «Уничтожение» использует эти же значения.
 */
export function calculateUnitPrice(unitOrType, weapons, economyCfg) {
  const cfg = cfgOf(economyCfg);
  const P = Object.assign({}, DEFAULT_ECONOMY.pricing, cfg.pricing || {});
  const d = describeForPricing(unitOrType, cfg);
  const WI = weaponsIndex(weapons);
  const vehicleIds = new Set(P.vehicleIds || DEFAULT_ECONOMY.pricing.vehicleIds);

  const personnel = Math.max(0, d.personnel);
  const cPersonnel = personnel * num(P.personnel && P.personnel.perSoldier, 6);

  const fp = P.firepower || {};
  let fpPoints = 0;
  for (const [id, cnt] of Object.entries(d.weapons)) {
    const cat = WI[id] ? WI[id].category : null;
    const score = cat && fp.categoryScore && typeof fp.categoryScore[cat] === "number" ? fp.categoryScore[cat] : num(fp.defaultScore, 1);
    fpPoints += score * cnt;
  }
  const cFirepower = fpPoints * num(fp.perPoint, 4);

  const pr = P.protection || {};
  let vehicles = 0;
  let armorPoints = personnel * num(pr.personnelArmor, 0.2);
  for (const [id, cnt] of Object.entries(d.equipment)) {
    if (vehicleIds.has(id)) vehicles += cnt;
    const a = pr.equipmentArmor && typeof pr.equipmentArmor[id] === "number" ? pr.equipmentArmor[id] : num(pr.defaultEquipmentArmor, 0);
    armorPoints += a * cnt;
  }
  const cProtection = armorPoints * num(pr.perPoint, 5);

  const mb = P.mobility || {};
  const mobilityPoints = personnel * (d.speedKmh / num(mb.speedDivisorKmh, 10)) + vehicles * num(mb.transportBonusPerVehicle, 1) * Math.max(1, personnel / 10);
  const cMobility = mobilityPoints * num(mb.perPoint, 3);

  const vs = P.vision || {};
  const visionPoints = personnel * (d.sight / num(vs.sightDivisor, 10)) + (d.type === "recon" || d.role === "recon" ? num(vs.reconBonus, 1) * personnel / 4 : 0);
  const cVision = visionPoints * num(vs.perPoint, 2);

  const total = cPersonnel + cFirepower + cProtection + cMobility + cVision;
  const step = num(P.roundTo, 1) || 1;
  const unitPrice = Math.round(total / step) * step;

  // Доля стоимости, приходящаяся на технику: её броня, вооружение машин и бонус перевозки.
  let vehicleValue = 0;
  if (vehicles > 0) {
    let vehArmor = 0;
    for (const [id, cnt] of Object.entries(d.equipment)) {
      if (!vehicleIds.has(id)) continue;
      const a = pr.equipmentArmor && typeof pr.equipmentArmor[id] === "number" ? pr.equipmentArmor[id] : num(pr.defaultEquipmentArmor, 0);
      vehArmor += a * cnt;
    }
    const vehMobility = vehicles * num(mb.transportBonusPerVehicle, 1) * Math.max(1, personnel / 10) * num(mb.perPoint, 3);
    vehicleValue = vehArmor * num(pr.perPoint, 5) + vehMobility;
    // Вооружение, установленное на машинах (автопушки, танковые пушки), относим к технике.
    for (const [id, cnt] of Object.entries(d.weapons)) {
      const cat = WI[id] ? WI[id].category : null;
      if (cat === "autocannon" || cat === "tank_gun") {
        const score = fp.categoryScore && typeof fp.categoryScore[cat] === "number" ? fp.categoryScore[cat] : num(fp.defaultScore, 1);
        vehicleValue += score * cnt * num(fp.perPoint, 4);
      }
    }
    vehicleValue = Math.min(vehicleValue, total);
  }
  const vehiclePrice = vehicles > 0 ? round2(vehicleValue / vehicles) : 0;
  const soldierPrice = personnel > 0 ? round2((total - vehicleValue) / personnel) : 0;

  return {
    id: d.id,
    unitPrice,
    soldierPrice,
    vehiclePrice,
    personnel,
    vehicles,
    components: {
      personnel: round2(cPersonnel),
      firepower: round2(cFirepower),
      protection: round2(cProtection),
      mobility: round2(cMobility),
      vision: round2(cVision),
    },
  };
}

export function calculateSoldierPrice(unitOrType, weapons, economyCfg) {
  return calculateUnitPrice(unitOrType, weapons, economyCfg).soldierPrice;
}

export function calculateVehiclePrice(unitOrType, weapons, economyCfg) {
  return calculateUnitPrice(unitOrType, weapons, economyCfg).vehiclePrice;
}

/** Доверие открывает выбор, но не меняет цену. */
export function isCatalogItemUnlocked(item, trust) {
  const min = num(item && item.minTrust, 0);
  return num(trust, 0) >= min;
}

export function listAvailableCatalog(economyCfg, trust) {
  return (cfgOf(economyCfg).catalog || []).filter((it) => isCatalogItemUnlocked(it, trust)).map(clone);
}

// ---------- состояние экономики и журнал ----------

function pushLedger(econ, entry) {
  econ.ledger.push(entry);
  return entry;
}

export function initEconomyState(economyCfg, sides = SIDES) {
  const cfg = cfgOf(economyCfg);
  const start = num(cfg.startSupplyPoints, 1000);
  const econ = { schema: "frago-economy-state-v1", sides: {}, ledger: [], seq: 0 };
  for (const side of sides) {
    econ.sides[side] = { supplyPoints: start, victoryPoints: 0, nodesControlled: 0, lastIncome: null, roster: [] };
    pushLedger(econ, {
      seq: ++econ.seq, turn: 0, side, type: "income", category: "turn_income", amount: start,
      balanceAfter: start, label: "Стартовый запас ОС",
    });
  }
  return econ;
}

function sideOf(econ, side) {
  if (!econ.sides[side]) throw new Error("Неизвестная сторона экономики: " + side);
  return econ.sides[side];
}

export function computeTurnIncome(controlledNodesCount, economyCfg) {
  const cfg = cfgOf(economyCfg);
  const base = num(cfg.baseTurnIncome, 100);
  const nodes = Math.max(0, Math.floor(num(controlledNodesCount, 0)));
  const nodeBonus = Math.min(nodes * num(cfg.nodeBonus, 20), num(cfg.maxNodeBonus, 60));
  return { base, nodeBonus, nodes, total: base + nodeBonus };
}

export function applyCampaignTurnIncome(econState, side, controlledNodesCount, turn, economyCfg) {
  const s = sideOf(econState, side);
  const inc = computeTurnIncome(controlledNodesCount, economyCfg);
  s.nodesControlled = inc.nodes;
  s.supplyPoints = round2(s.supplyPoints + inc.base);
  pushLedger(econState, { seq: ++econState.seq, turn, side, type: "income", category: "turn_income", amount: inc.base, balanceAfter: s.supplyPoints, label: "Доход за ход кампании" });
  if (inc.nodeBonus > 0) {
    s.supplyPoints = round2(s.supplyPoints + inc.nodeBonus);
    pushLedger(econState, { seq: ++econState.seq, turn, side, type: "income", category: "node_bonus", amount: inc.nodeBonus, balanceAfter: s.supplyPoints, label: "Узлы снабжения: " + inc.nodes + " × " + num(cfgOf(economyCfg).nodeBonus, 20) + " (не более " + num(cfgOf(economyCfg).maxNodeBonus, 60) + ")" });
  }
  s.lastIncome = { turn, base: inc.base, nodeBonus: inc.nodeBonus, total: inc.total, nodes: inc.nodes };
  return { ok: true, ...inc, balance: s.supplyPoints };
}

function spend(econState, side, amount, turn, category, label) {
  const s = sideOf(econState, side);
  const amt = round2(Math.max(0, num(amount, 0)));
  if (s.supplyPoints + 1e-9 < amt) return { ok: false, reason: "недостаточно ОС", need: amt, balance: s.supplyPoints };
  s.supplyPoints = round2(s.supplyPoints - amt);
  pushLedger(econState, { seq: ++econState.seq, turn, side, type: "expense", category, amount: amt, balanceAfter: s.supplyPoints, label });
  return { ok: true, amount: amt, balance: s.supplyPoints };
}

export function purchaseUnit(econState, side, item, turn, economyCfg, weapons, trust = 100) {
  const cfg = cfgOf(economyCfg);
  const def = typeof item === "string" ? (cfg.catalog || []).find((c) => c.id === item) : item;
  if (!def) return { ok: false, reason: "нет такой позиции каталога" };
  if (!isCatalogItemUnlocked(def, trust)) return { ok: false, reason: "недоступно при текущем доверии", minTrust: def.minTrust };
  const price = calculateUnitPrice(def, weapons, cfg);
  const r = spend(econState, side, price.unitPrice, turn, "purchase", "Покупка: " + (def.name || def.id));
  if (!r.ok) return r;
  const s = sideOf(econState, side);
  s.roster.push({ uid: side + "_" + def.id + "_" + (s.roster.length + 1), itemId: def.id, role: def.role || null, status: "active", price: price.unitPrice, vehiclePrice: price.vehiclePrice, vehicles: price.vehicles });
  return { ok: true, price: price.unitPrice, breakdown: price, balance: r.balance };
}

export function payAmmo(econState, side, loads, turn, economyCfg) {
  const per = num(cfgOf(economyCfg).operating && cfgOf(economyCfg).operating.ammo && cfgOf(economyCfg).operating.ammo.perLoad, 10);
  return spend(econState, side, per * Math.max(0, num(loads, 0)), turn, "ammo", "Боеприпасы: " + loads + " БК");
}

export function payFuel(econState, side, liters, turn, economyCfg) {
  const per = num(cfgOf(economyCfg).operating && cfgOf(economyCfg).operating.fuel && cfgOf(economyCfg).operating.fuel.perLiter, 0.05);
  return spend(econState, side, per * Math.max(0, num(liters, 0)), turn, "fuel", "Топливо: " + liters + " л");
}

/** Подбитая техника: эвакуация + ремонт. Уничтоженную так восстановить нельзя. */
export function evacuateAndRepairVehicle(econState, side, vehiclePrice, turn, economyCfg, status = "damaged") {
  if (status === "destroyed") return { ok: false, reason: "уничтоженную технику нельзя отремонтировать — только купить заново" };
  const rc = cfgOf(economyCfg).recovery || {};
  const vp = Math.max(0, num(vehiclePrice, 0));
  const evac = round2(vp * num(rc.evacuateFraction, 0.15));
  const rep = round2(vp * num(rc.repairFraction, 0.35));
  const s = sideOf(econState, side);
  if (s.supplyPoints + 1e-9 < evac + rep) return { ok: false, reason: "недостаточно ОС", need: evac + rep, balance: s.supplyPoints };
  spend(econState, side, evac, turn, "evacuate", "Эвакуация подбитой техники");
  spend(econState, side, rep, turn, "repair", "Ремонт подбитой техники");
  return { ok: true, evacuate: evac, repair: rep, total: round2(evac + rep), balance: s.supplyPoints };
}

/** Уничтоженная техника: только покупка за полную цену. */
export function replaceDestroyedVehicle(econState, side, vehiclePrice, turn) {
  return spend(econState, side, Math.max(0, num(vehiclePrice, 0)), turn, "replacement", "Покупка новой техники взамен уничтоженной");
}

export function addVictoryPoints(econState, side, amount) {
  const s = sideOf(econState, side);
  s.victoryPoints = round2(s.victoryPoints + num(amount, 0));
  return s.victoryPoints;
}

export function getLedger(econState, side = null) {
  return clone(side ? econState.ledger.filter((e) => e.side === side) : econState.ledger);
}

/** Сверка журнала: баланс каждой стороны равен сумме доходов минус расходы. */
export function verifyLedger(econState) {
  const bal = {};
  for (const e of econState.ledger) {
    bal[e.side] = round2((bal[e.side] || 0) + (e.type === "income" ? e.amount : -e.amount));
    if (Math.abs(bal[e.side] - e.balanceAfter) > 0.011) return { ok: false, at: e.seq };
  }
  for (const [side, s] of Object.entries(econState.sides)) {
    if (Math.abs((bal[side] || 0) - s.supplyPoints) > 0.011) return { ok: false, side };
  }
  return { ok: true };
}

// ---------- симуляция зеркальных кампаний (для теста баланса) ----------

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buyStrategy(econ, side, strat, cfg, weapons, trust, turn) {
  const cat = cfg.catalog || [];
  const list = strat.buy.map((id) => cat.find((c) => c.id === id)).filter((d) => d && isCatalogItemUnlocked(d, trust));
  if (!list.length) return 0;
  let bought = 0;
  const reserve = turn === 0 ? num(cfg.startSupplyPoints, 1000) * 0.1 : 0;
  const priceOf = (d) => calculateUnitPrice(d, weapons, cfg).unitPrice;
  const bundle = list.reduce((s, d) => s + priceOf(d), 0);
  let guard = 0;
  // 1) Полные комплекты стратегии — пропорции состава сохраняются.
  while (guard++ < 100 && econ.sides[side].supplyPoints - bundle >= reserve) {
    for (const d of list) if (purchaseUnit(econ, side, d, turn, cfg, weapons, trust).ok) bought++;
  }
  return bought;
}

function forceProfile(econ, side, cfg, weapons) {
  const cat = cfg.catalog || [];
  const sim = cfg.campaignSim || {};
  const byRole = {};
  let value = 0;
  for (const r of econ.sides[side].roster) {
    if (r.status !== "active") continue;
    const def = cat.find((c) => c.id === r.itemId);
    if (!def) continue;
    const p = calculateUnitPrice(def, weapons, cfg).unitPrice;
    const role = def.role || "infantry";
    byRole[role] = (byRole[role] || 0) + p;
    value += p;
  }
  return { byRole, value };
}

function effectivePower(me, foe, cfg) {
  const sim = cfg.campaignSim || {};
  const M = sim.counterMatrix || {};
  const rp = sim.rolePower || {};
  let power = 0;
  for (const [role, v] of Object.entries(me.byRole)) {
    let mult = 0;
    if (foe.value > 0) {
      for (const [frole, fv] of Object.entries(foe.byRole)) {
        const m = M[role] && typeof M[role][frole] === "number" ? M[role][frole] : 1;
        mult += m * fv;
      }
      mult /= foe.value;
    } else mult = 1;
    power += v * num(rp[role], 1) * mult;
  }
  return power;
}

/**
 * Одна кампания: две стороны с одинаковыми правилами. swap меняет стороны местами
 * (стратегия A играет за rf), чтобы исключить позиционное смещение.
 */
export function simulateCampaign(cfg, weapons, stratA, stratB, seed, swap = false, opts = {}) {
  cfg = cfgOf(cfg);
  const sim = cfg.campaignSim || {};
  const turns = num(opts.turns, num(sim.turns, 10));
  const noise = num(sim.battleNoise, 0.35);
  const rng = mulberry32(seed);
  const strategies = (cfg.campaignSim && cfg.campaignSim.strategies) || {};
  const A = typeof stratA === "string" ? strategies[stratA] : stratA;
  const B = typeof stratB === "string" ? strategies[stratB] : stratB;
  const sideA = swap ? "rf" : "zsu";
  const sideB = swap ? "zsu" : "rf";
  const stratOf = { [sideA]: A, [sideB]: B };
  const trust = { zsu: num(opts.trust, 100), rf: num(opts.trust, 100) };
  const econ = initEconomyState(cfg, SIDES);
  for (const s of SIDES) buyStrategy(econ, s, stratOf[s], cfg, weapons, trust[s], 0);
  let nodes = opts.nodes ? { ...opts.nodes } : { zsu: 1, rf: 1 };

  for (let t = 1; t <= turns; t++) {
    for (const s of SIDES) {
      applyCampaignTurnIncome(econ, s, nodes[s] || 0, t, cfg);
      const active = econ.sides[s].roster.filter((r) => r.status === "active").length;
      payAmmo(econ, s, active, t, cfg);
      payFuel(econ, s, active * 100, t, cfg);
      buyStrategy(econ, s, stratOf[s], cfg, weapons, trust[s], t);
    }
    const pa = forceProfile(econ, "zsu", cfg, weapons);
    const pb = forceProfile(econ, "rf", cfg, weapons);
    const powA = effectivePower(pa, pb, cfg) * (1 + noise * (rng() * 2 - 1));
    const powB = effectivePower(pb, pa, cfg) * (1 + noise * (rng() * 2 - 1));
    const winner = powA === powB ? (rng() < 0.5 ? "zsu" : "rf") : (powA > powB ? "zsu" : "rf");
    const loser = winner === "zsu" ? "rf" : "zsu";
    addVictoryPoints(econ, winner, 10);
    // Потери проигравшего: часть отрядов подбита (ремонт) или уничтожена (покупка заново).
    const roster = econ.sides[loser].roster.filter((r) => r.status === "active");
    if (roster.length) {
      const victim = roster[Math.floor(rng() * roster.length)];
      if (victim.vehicles > 0 && rng() < 0.5) {
        victim.status = "damaged";
        const r = evacuateAndRepairVehicle(econ, loser, victim.vehiclePrice, t, cfg, "damaged");
        if (r.ok) victim.status = "active";
      } else if (victim.vehicles > 0) {
        victim.status = "destroyed";
        const r = replaceDestroyedVehicle(econ, loser, victim.vehiclePrice * victim.vehicles, t);
        if (r.ok) victim.status = "active";
      } else {
        victim.status = "destroyed";
      }
    }
    // Контроль узлов переходит к победителю боя с некоторой вероятностью.
    if (rng() < 0.5) {
      nodes = { ...nodes };
      nodes[winner] = Math.min(4, (nodes[winner] || 0) + 1);
      nodes[loser] = Math.max(0, (nodes[loser] || 0) - 1);
    }
  }
  const vpA = econ.sides[sideA].victoryPoints;
  const vpB = econ.sides[sideB].victoryPoints;
  return { winner: vpA === vpB ? "draw" : (vpA > vpB ? "A" : "B"), vpA, vpB, sideA, sideB, ledgerOk: verifyLedger(econ).ok, econ };
}

export function simulateMirrorCampaigns(cfg, weapons, n = 1000, stratA = "balanced", stratB = "balanced", seed0 = 1) {
  let a = 0, b = 0, draws = 0, ledgerOk = true;
  for (let i = 0; i < n; i++) {
    const swap = i % 2 === 1;
    const r = simulateCampaign(cfg, weapons, stratA, stratB, seed0 + i * 7919, swap);
    if (!r.ledgerOk) ledgerOk = false;
    if (r.winner === "A") a++; else if (r.winner === "B") b++; else draws++;
  }
  return { n, a, b, draws, aRate: a / n, bRate: b / n, ledgerOk };
}
