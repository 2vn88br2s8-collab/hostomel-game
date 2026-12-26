// engine/economy.js — Экономика кампании FragO: очки снабжения (ОС) отдельно от очков победы (ОП),
// цена по боевым возможностям (эталон: стрелок с АК-74 = 1,0 БВ = 10 ОС), боеприпасы, топливо,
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
    commander: !!src.commander,
  };
}

// ---------- цена по боевым возможностям (БВ), эталон: стрелок с АК-74 = 1,0 БВ = 10 ОС ----------

const val = (x) => (x == null ? null : (typeof x === "object" && "value" in x ? x.value : x));

export const DEFAULT_COMBAT_POTENTIAL = {
  tag: "допущение",
  referenceUnitOS: 10,
  refRifleman: { id: "ref_rifleman", name: "Стрелок с АК-74", personnel: 1, weapons: { ak74: 1 }, equipment: {}, sight: 18 },
  blockWeights: { firepower: 0.5, protection: 0.2, mobility: 0.15, reconC2: 0.15 },
  firepower: {
    antiInfantryShare: 0.65,
    antiArmorShare: 0.35,
    rangeExpAntiInfantry: 0.5,
    rangeExpAntiArmor: 0.35,
    intensityExp: 0.5,
    sustainExp: 0.25,
    penExp: 0.45,
    antiInfantryFactor: {
      small_arms: 1, sniper: 1.1, hmg: 1.2, agl: 2.2, thermobaric: 2.2, mortar: 2.4, artillery: 3,
      autocannon: 1.6, tank_gun: 1.8, at_unguided: 1.1, atgm: 0.9, manpads: 0.25,
    },
    defaultAntiInfantryFactor: 1,
    defaultPenMm: { small_arms: 5, sniper: 6, hmg: 20, agl: 5, mortar: 10, artillery: 15, thermobaric: 30, autocannon: 30, at_unguided: 300, atgm: 500, tank_gun: 450, manpads: 5 },
    fallbackPenMm: 5,
    manpadsAntiAirFactor: 1.5,
  },
  protection: {
    soldierProtection: 1,
    vehicleBase: 0.5,
    armorDivisorMm: 10,
    eraMultiplier: 1.3,
    occupantProtectionPerPerson: 0.08,
  },
  mobility: {
    foot: { roadSpeedKmh: 4, offRoadSpeedKmh: 2.4, rangeKm: 30 },
    speedExp: 0.5,
    rangeExp: 0.3,
    roadShare: 0.5,
    chassisTerrain: { foot: 1, wheeled: 1, tracked: 1.15 },
    passengerBonus: 0.05,
    cargoBonusPerTonne: 0.08,
  },
  reconC2: {
    refSight: 18,
    opticsFactor: { none: 1, day: 1.05, night: 1.2, thermal: 1.45 },
    vehicleRadioBonus: 0.25,
    commandBonus: 0.5,
    reconRoleBonus: 0.3,
  },
  synergy: {
    gain: 0.6,
    protectionRefMm: 30,
    mobilityRef: 3,
    weights: { protection: 0.4, mobility: 0.3, fcs: 0.3 },
    max: 3.5,
  },
  vehicles: {
    bmd2: { name: "БМД-2", chassis: "tracked", roadSpeedKmh: 60, offRoadSpeedKmh: 35, fuelTankL: 280, fuelRangeKm: 450, armorFrontMm: 15, armorSideMm: 10, era: false, crew: 2, passengers: 5, cargoKg: 0, optics: "night", radio: true },
    bmp2: { name: "БМП-2", chassis: "tracked", roadSpeedKmh: 65, offRoadSpeedKmh: 40, fuelTankL: 460, fuelRangeKm: 550, armorFrontMm: 23, armorSideMm: 16, era: false, crew: 3, passengers: 7, cargoKg: 0, optics: "night", radio: true },
    brm1k: { name: "БРМ-1К", chassis: "tracked", roadSpeedKmh: 65, offRoadSpeedKmh: 40, fuelTankL: 460, fuelRangeKm: 550, armorFrontMm: 19, armorSideMm: 16, era: false, crew: 3, passengers: 3, cargoKg: 0, optics: "night", radio: true, recon: true },
    btr80: { name: "БТР-80", chassis: "wheeled", roadSpeedKmh: 80, offRoadSpeedKmh: 40, fuelTankL: 300, fuelRangeKm: 600, armorFrontMm: 9, armorSideMm: 7, era: false, crew: 3, passengers: 7, cargoKg: 0, optics: "day", radio: true },
    btr4: { name: "БТР-4", chassis: "wheeled", roadSpeedKmh: 110, offRoadSpeedKmh: 55, fuelRangeKm: 690, armorFrontMm: 20, armorSideMm: 10, era: false, crew: 3, passengers: 7, cargoKg: 0, optics: "night", radio: true },
    t64bv: { name: "Т-64БВ", chassis: "tracked", roadSpeedKmh: 60, offRoadSpeedKmh: 35, fuelRangeKm: 500, armorFrontMm: 450, armorSideMm: 80, era: true, crew: 3, passengers: 0, cargoKg: 0, optics: "night", radio: true },
    t72b3: { name: "Т-72Б3", chassis: "tracked", roadSpeedKmh: 60, offRoadSpeedKmh: 40, fuelRangeKm: 550, armorFrontMm: 550, armorSideMm: 80, era: true, crew: 3, passengers: 0, cargoKg: 0, optics: "thermal", radio: true },
    truck: { name: "Грузовик (Урал-4320 / КамАЗ)", chassis: "wheeled", roadSpeedKmh: 75, offRoadSpeedKmh: 35, fuelRangeKm: 800, armorFrontMm: 0, armorSideMm: 0, era: false, crew: 2, passengers: 0, cargoKg: 5000, optics: "none", radio: false },
  },
  vehicleAliases: { bmd: "bmd2", bmp: "bmp2", brm: "brm1k", btr: "btr80", tank: "t64bv", t64: "t64bv", t72: "t72b3", ural: "truck", kamaz: "truck" },
  vehicleIds: ["bmd", "bmp", "btr", "brm", "tank", "t64", "t72", "t80", "truck", "ural", "bmd2", "bmp2", "brm1k", "btr80", "btr4", "t64bv", "t72b3", "kamaz"],
};

function cpOf(cfg) {
  const P = (cfg && cfg.pricing) || {};
  const src = P.combatPotential || {};
  const D = DEFAULT_COMBAT_POTENTIAL;
  const merge = (a, b) => Object.assign({}, a, b || {});
  return {
    referenceUnitOS: num(src.referenceUnitOS, D.referenceUnitOS),
    refRifleman: src.refRifleman || D.refRifleman,
    blockWeights: merge(D.blockWeights, src.blockWeights),
    firepower: Object.assign(merge(D.firepower, src.firepower), {
      antiInfantryFactor: merge(D.firepower.antiInfantryFactor, src.firepower && src.firepower.antiInfantryFactor),
      defaultPenMm: merge(D.firepower.defaultPenMm, src.firepower && src.firepower.defaultPenMm),
    }),
    protection: merge(D.protection, src.protection),
    mobility: Object.assign(merge(D.mobility, src.mobility), {
      foot: merge(D.mobility.foot, src.mobility && src.mobility.foot),
      chassisTerrain: merge(D.mobility.chassisTerrain, src.mobility && src.mobility.chassisTerrain),
    }),
    reconC2: Object.assign(merge(D.reconC2, src.reconC2), { opticsFactor: merge(D.reconC2.opticsFactor, src.reconC2 && src.reconC2.opticsFactor) }),
    synergy: Object.assign(merge(D.synergy, src.synergy), { weights: merge(D.synergy.weights, src.synergy && src.synergy.weights) }),
    vehicles: merge(D.vehicles, src.vehicles),
    vehicleAliases: merge(D.vehicleAliases, src.vehicleAliases),
    vehicleIds: src.vehicleIds || (P.vehicleIds ? Array.from(new Set([...(P.vehicleIds || []), ...D.vehicleIds])) : D.vehicleIds),
  };
}

function penMm(w, F) {
  const p = w && w.penetration;
  const cands = [];
  if (p && typeof p === "object") {
    for (const [k, v] of Object.entries(p)) {
      if (/brick|earth|wood|concrete/i.test(k)) continue;
      const raw = val(v);
      if (raw && typeof raw === "object") {
        const n = raw["500"] ?? raw["100"];
        if (typeof n === "number") cands.push(n);
        continue;
      }
      if (typeof raw === "number") { cands.push(raw); continue; }
      if (typeof raw === "string") {
        const re = /(\d+(?:[.,]\d+)?)(?:\s*[–-]\s*(\d+(?:[.,]\d+)?))?\s*мм/g;
        let m, found = false;
        while ((m = re.exec(raw))) { found = true; cands.push(parseFloat((m[2] || m[1]).replace(",", "."))); }
        if (!found && /mm/i.test(k)) {
          const m2 = raw.match(/(\d+(?:[.,]\d+)?)(?:\s*[–-]\s*(\d+(?:[.,]\d+)?))?/);
          if (m2) cands.push(parseFloat((m2[2] || m2[1]).replace(",", ".")));
        }
      }
    }
  }
  if (cands.length) return Math.max(...cands);
  const cat = w && w.category;
  return num(F.defaultPenMm && F.defaultPenMm[cat], num(F.fallbackPenMm, 5));
}

function weaponRangeM(w) {
  if (w && w.hitModelRef && typeof w.hitModelRef.rEffM === "number") return w.hitModelRef.rEffM;
  const g = val(w && w.gameMaxRangeM);
  if (typeof g === "number") return g;
  const er = w && w.effectiveRangeM;
  if (er && typeof er === "object") {
    const ns = [];
    for (const v of Object.values(er)) { const x = val(v); if (typeof x === "number") ns.push(x); }
    if (ns.length) return Math.max(...ns);
  }
  return 800;
}

function weaponHitP0(w, hitClasses) {
  const c = w && w.hitModelRef && hitClasses && hitClasses[w.hitModelRef.class];
  return c && typeof c.P0 === "number" ? c.P0 : 0.5;
}

/** Сырые противопехотный и противоброневой показатели одного образца оружия по его ТТХ. */
export function weaponCombatStats(weaponId, weapons, economyCfg) {
  const CP = cpOf(cfgOf(economyCfg));
  const F = CP.firepower;
  const WI = weaponsIndex(weapons);
  const hitClasses = (weapons && weapons.hitModel && weapons.hitModel.classes) || {};
  const w = WI[weaponId] || { id: weaponId, category: null };
  const cat = w.category || "small_arms";
  const range = weaponRangeM(w);
  const p0 = weaponHitP0(w, hitClasses);
  const al = w.ammoLoad || null;
  const intensity = Math.max(1, al ? num(al.spendPerFireTurn, 1) : 1);
  const rounds = al ? num(al.bkRounds, 0) * num(al.carriedBk, 1) : 0;
  const sustainTurns = rounds > 0 ? rounds / intensity : 10;
  const pen = penMm(w, F);
  let aiFactor = num(F.antiInfantryFactor && F.antiInfantryFactor[cat], num(F.defaultAntiInfantryFactor, 1));
  if (cat === "at_unguided" && /og7|tbg/i.test(weaponId)) aiFactor *= 1.4; // осколочные/термобарические выстрелы РПГ — против пехоты
  const sustainF = Math.pow(Math.max(0.25, Math.min(sustainTurns, 40)) / 10, num(F.sustainExp, 0.25));
  const antiInfantry = Math.pow(range / 800, num(F.rangeExpAntiInfantry, 0.5)) * (p0 / 0.6)
    * Math.pow(intensity / 30, num(F.intensityExp, 0.5)) * sustainF * aiFactor;
  let antiArmor = Math.pow(Math.max(1, pen) / 5, num(F.penExp, 0.45)) * Math.pow(range / 800, num(F.rangeExpAntiArmor, 0.35))
    * (p0 / 0.6) * sustainF;
  if (cat === "manpads") antiArmor *= 0.3;
  return {
    id: weaponId, category: cat, rangeM: range, hitP0: p0, intensity, sustainTurns: round2(sustainTurns), penMm: pen,
    mounted: !!(al && al.storedOn === "vehicle") || cat === "autocannon" || cat === "tank_gun",
    antiInfantryRaw: antiInfantry, antiArmorRaw: antiArmor,
    antiAir: cat === "manpads",
  };
}

function vehicleDef(id, CP) {
  const key = CP.vehicles[id] ? id : (CP.vehicleAliases[id] || id);
  return CP.vehicles[key] || null;
}

function vehicleRangeKm(v) {
  if (typeof v.fuelRangeKm === "number") return v.fuelRangeKm;
  if (typeof v.fuelTankL === "number" && typeof v.fuelLPerKmRoad === "number" && v.fuelLPerKmRoad > 0) return v.fuelTankL / v.fuelLPerKmRoad;
  if (typeof v.fuelTankL === "number" && typeof v.consumptionRoadLPer100Km === "number" && v.consumptionRoadLPer100Km > 0) return v.fuelTankL / v.consumptionRoadLPer100Km * 100;
  return 400;
}

function mobilityIndex(road, off, rangeKm, chassis, M) {
  const foot = M.foot;
  const rs = Math.pow(Math.max(0.5, road) / foot.roadSpeedKmh, num(M.speedExp, 0.5));
  const os = Math.pow(Math.max(0.5, off) / foot.offRoadSpeedKmh, num(M.speedExp, 0.5));
  const share = num(M.roadShare, 0.5);
  const terrain = num(M.chassisTerrain && M.chassisTerrain[chassis || "foot"], 1);
  const rangeF = Math.pow(Math.max(5, rangeKm) / foot.rangeKm, num(M.rangeExp, 0.3));
  return (share * rs + (1 - share) * os) * terrain * rangeF;
}

function armorEquivMm(v, Pr) {
  const a = 0.6 * num(v.armorFrontMm, 0) + 0.4 * num(v.armorSideMm, 0);
  return a * (v.era ? num(Pr.eraMultiplier, 1.3) : 1);
}

/** Разбор боевых возможностей отряда (сырые блоки до нормировки на эталонного стрелка). */
function rawPotential(d, WI, weaponsData, CP) {
  const F = CP.firepower, Pr = CP.protection, M = CP.mobility, Rc = CP.reconC2, Sy = CP.synergy;
  const personnel = Math.max(0, d.personnel);
  const vehicles = [];
  for (const [id, cnt] of Object.entries(d.equipment)) {
    const def = vehicleDef(id, CP);
    if (!def || cnt <= 0) continue;
    for (let i = 0; i < cnt; i++) vehicles.push({ id, def });
  }
  const hasVehicles = vehicles.length > 0;

  // Огневые возможности
  const refStats = weaponCombatStats("ak74", weaponsData, { pricing: { combatPotential: CP } });
  let ai = 0, aa = 0, mountedFP = 0, dismountedFP = 0;
  const weaponRows = [];
  for (const [id, cnt] of Object.entries(d.weapons)) {
    if (!(cnt > 0)) continue;
    const s = weaponCombatStats(id, weaponsData, { pricing: { combatPotential: CP } });
    const aiN = s.antiInfantryRaw / refStats.antiInfantryRaw;
    const aaN = s.antiArmorRaw / refStats.antiArmorRaw;
    let fp = num(F.antiInfantryShare, 0.65) * aiN + num(F.antiArmorShare, 0.35) * aaN;
    if (s.antiAir) fp += num(F.manpadsAntiAirFactor, 1.5) * Math.pow(s.rangeM / 800, 0.3) * 0.3;
    ai += aiN * cnt; aa += aaN * cnt;
    // Спаренный/башенный пулемёт: на машине до одного ПКМ на машину считается установленным вооружением.
    const coax = hasVehicles && id === "pkm" ? Math.min(cnt, vehicles.length) : 0;
    const mountedCnt = hasVehicles && s.mounted ? cnt : coax;
    mountedFP += fp * mountedCnt;
    dismountedFP += fp * (cnt - mountedCnt);
    weaponRows.push({ id, count: cnt, antiInfantry: round2(aiN), antiArmor: round2(aaN), firepower: round2(fp), mounted: mountedCnt > 0 });
  }

  // Защищённость
  let protVehicles = 0, armorSum = 0;
  for (const v of vehicles) {
    const eq = armorEquivMm(v.def, Pr);
    armorSum += eq;
    const occupants = num(v.def.crew, 0) + num(v.def.passengers, 0);
    protVehicles += (num(Pr.vehicleBase, 0.5) + eq / num(Pr.armorDivisorMm, 10)) * (1 + num(Pr.occupantProtectionPerPerson, 0.08) * occupants);
  }
  const protection = personnel * num(Pr.soldierProtection, 1) + protVehicles;

  // Подвижность и автономность
  let mobility = 0;
  const footIdx = mobilityIndex(M.foot.roadSpeedKmh, M.foot.offRoadSpeedKmh, M.foot.rangeKm, "foot", M);
  let bestVehIdx = 0, mobSum = 0, opticsBest = 0, fcsSum = 0, radioAny = false;
  for (const v of vehicles) {
    const idx = mobilityIndex(num(v.def.roadSpeedKmh, 40), num(v.def.offRoadSpeedKmh, num(v.def.roadSpeedKmh, 40) * 0.5), vehicleRangeKm(v.def), v.def.chassis, M);
    const cap = 1 + num(M.passengerBonus, 0.05) * num(v.def.passengers, 0) + num(M.cargoBonusPerTonne, 0.08) * num(v.def.cargoKg, 0) / 1000;
    mobSum += idx * cap;
    bestVehIdx = Math.max(bestVehIdx, idx);
    const of = num(Rc.opticsFactor && Rc.opticsFactor[v.def.optics || "none"], 1);
    opticsBest = Math.max(opticsBest, of);
    fcsSum += of;
    if (v.def.radio) radioAny = true;
  }
  if (hasVehicles) {
    // Люди едут на машинах: подвижность платформы, плюс спешенная часть не хуже пешей.
    const carried = vehicles.reduce((s, v) => s + num(v.def.crew, 0) + num(v.def.passengers, 0), 0);
    const mountedPeople = Math.min(personnel, carried);
    mobility = mobSum + mountedPeople * bestVehIdx * 0.15 + Math.max(0, personnel - mountedPeople) * footIdx;
  } else {
    mobility = personnel * footIdx;
  }

  // Разведка и управление
  const sight = num(d.sight, Rc.refSight) / num(Rc.refSight, 18);
  const optics = hasVehicles ? Math.max(1, opticsBest) : 1;
  let c2 = 1 + (radioAny ? num(Rc.vehicleRadioBonus, 0.25) : 0);
  const role = String(d.role || d.type || "");
  if (d.commander || role === "hq" || role === "command") c2 += num(Rc.commandBonus, 0.5);
  if (role === "recon" || vehicles.some((v) => v.def.recon)) c2 += num(Rc.reconRoleBonus, 0.3);
  const reconC2 = Math.max(1, personnel) * sight * optics * c2 * (personnel > 0 ? 1 : 0.5);

  // Синергия платформы: броня + подвижность + СУО усиливают установленное вооружение
  let synergy = 1;
  if (hasVehicles && mountedFP > 0) {
    const n = vehicles.length;
    const protQ = Math.log2(1 + (armorSum / n) / num(Sy.protectionRefMm, 30));
    const mobQ = (mobSum / n) / num(Sy.mobilityRef, 3);
    const fcsQ = (fcsSum / n) - 1 + 0.5;
    const wts = Sy.weights;
    const q = num(wts.protection, 0.4) * protQ + num(wts.mobility, 0.3) * mobQ + num(wts.fcs, 0.3) * fcsQ;
    synergy = Math.min(num(Sy.max, 3.5), 1 + num(Sy.gain, 0.6) * Math.max(0, q));
  }
  const firepower = dismountedFP + mountedFP * synergy;
  return {
    personnel, vehicles: vehicles.length, ai, aa, dismountedFP, mountedFP, synergy,
    firepower, protection, mobility, reconC2, weaponRows,
    vehicleProtection: protVehicles, vehicleMobility: mobSum,
  };
}

/**
 * Цена по боевым возможностям (БВ). Эталон — стрелок с АК-74 = 1,0 БВ = referenceUnitOS (10) ОС.
 * Четыре блока из ТТХ: огневые возможности (против пехоты / против брони), защищённость,
 * подвижность и автономность (включая запас хода), разведка и управление; синергия платформы
 * усиливает установленное вооружение бронированных машин.
 * Возвращает unitPrice (= priceOS), soldierPrice, vehiclePrice, combatPotential, refRiflemanRatio,
 * breakdown { firepower, protection, mobility, reconC2, synergy } и components (совместимость).
 */
export function calculateUnitPrice(unitOrType, weapons, economyCfg) {
  const cfg = cfgOf(economyCfg);
  const CP = cpOf(cfg);
  const WI = weaponsIndex(weapons);
  const d = describeForPricing(unitOrType, cfg);
  const ref = describeForPricing(CP.refRifleman, cfg);
  const raw = rawPotential(d, WI, weapons, CP);
  const refRaw = rawPotential(ref, WI, weapons, CP);
  const Wt = CP.blockWeights;

  const nF = refRaw.firepower > 0 ? raw.firepower / refRaw.firepower : 0;
  const nP = refRaw.protection > 0 ? raw.protection / refRaw.protection : 0;
  const nM = refRaw.mobility > 0 ? raw.mobility / refRaw.mobility : 0;
  const nR = refRaw.reconC2 > 0 ? raw.reconC2 / refRaw.reconC2 : 0;
  const bF = num(Wt.firepower, 0.5) * nF;
  const bP = num(Wt.protection, 0.2) * nP;
  const bM = num(Wt.mobility, 0.15) * nM;
  const bR = num(Wt.reconC2, 0.15) * nR;
  const combatPotential = bF + bP + bM + bR;
  const refBP = num(Wt.firepower, 0.5) + num(Wt.protection, 0.2) + num(Wt.mobility, 0.15) + num(Wt.reconC2, 0.15);
  const ratio = refBP > 0 ? combatPotential / refBP : 0;
  const refOS = num(CP.referenceUnitOS, 10);
  const priceOS = Math.max(0, Math.round(refOS * ratio));

  // Доля БВ, приходящаяся на технику: её защита, подвижность, разведка машин и установленное вооружение с синергией.
  let vehicleBP = 0;
  if (raw.vehicles > 0 && combatPotential > 0) {
    const protShare = raw.protection > 0 ? raw.vehicleProtection / raw.protection : 0;
    const mobShare = raw.mobility > 0 ? Math.min(1, raw.vehicleMobility / raw.mobility) : 0;
    const fpShare = raw.firepower > 0 ? (raw.mountedFP * raw.synergy) / raw.firepower : 0;
    vehicleBP = bF * fpShare + bP * protShare + bM * mobShare + bR * 0.3;
    vehicleBP = Math.min(vehicleBP, combatPotential);
  }
  const vehiclePrice = raw.vehicles > 0 ? round2((priceOS * vehicleBP) / combatPotential / raw.vehicles) : 0;
  const soldierPrice = raw.personnel > 0 ? round2((priceOS * (combatPotential - vehicleBP)) / combatPotential / raw.personnel) : 0;

  // Прирост от синергии в БВ (сверх суммы частей)
  const synergyGainBP = refRaw.firepower > 0 ? num(Wt.firepower, 0.5) * (raw.mountedFP * (raw.synergy - 1)) / refRaw.firepower / refBP : 0;
  const r3 = (v) => Math.round(v * 1000) / 1000;

  return {
    id: d.id,
    unitPrice: priceOS,
    priceOS,
    combatPotential: r3(ratio),
    refRiflemanRatio: r3(ratio),
    riflemanEquivalent: r3(ratio),
    soldierPrice,
    vehiclePrice,
    personnel: raw.personnel,
    vehicles: raw.vehicles,
    breakdown: {
      firepower: r3(bF / refBP),
      antiInfantry: r3(raw.ai),
      antiArmor: r3(raw.aa),
      protection: r3(bP / refBP),
      mobility: r3(bM / refBP),
      reconC2: r3(bR / refBP),
      synergy: r3(raw.synergy),
      synergyGain: r3(synergyGainBP),
      weapons: raw.weaponRows,
    },
    components: {
      personnel: round2(raw.personnel),
      firepower: round2(bF / refBP * refOS),
      protection: round2(bP / refBP * refOS),
      mobility: round2(bM / refBP * refOS),
      vision: round2(bR / refBP * refOS),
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
