// FragO Flexible Battalion ORBAT Model (Pure ES Module — zero DOM, works in Browser & Node)
// Compatible with docs/formats.md (§§ 3, 5, 10) and docs/formats_proposal_v4.md (§ 12).
// CRITICAL DESIGN PRINCIPLE: Presets are strictly OPTIONAL starting templates.
// Any battalion structure, depth, custom echelon, ad-hoc attachment, or equipment loadout is valid.

export const SCHEMA_VERSION = "frago-orbat-v1";

export const STANDARD_ECHELONS = [
  "individual",
  "fireteam",
  "squad",
  "section",
  "platoon",
  "company",
  "battalion",
  "regiment",
  "brigade",
  "task_force",
  "custom",
];

export const ATTACHMENT_STATUSES = [
  "organic",
  "attached",
  "detached",
  "opcon",
  "tacon",
  "ad_hoc",
];

export const MOBILITY_MODES = [
  "foot",
  "wheeled",
  "tracked",
  "mixed",
  "air",
  "ugv",
  "static",
];

// Default ammo/weight specs aligned with docs/formats_proposal_v4.md § 12.A.1
export const DEFAULT_WEAPON_LOGISTICS = {
  ak74: { bkRounds: 450, roundKg: 0.0105, carryBk: 1.0, spendPerFireTurn: 30, weaponKg: 3.6, points: 2, weaponIcon: "rifle" },
  rpk74: { bkRounds: 1500, roundKg: 0.0105, carryBk: 0.3, spendPerFireTurn: 60, weaponKg: 5.0, points: 4, weaponIcon: "mg" },
  pkm: { bkRounds: 1500, roundKg: 0.0218, carryBk: 0.3, spendPerFireTurn: 100, weaponKg: 7.5, points: 8, weaponIcon: "mg" },
  svd: { bkRounds: 100, roundKg: 0.0218, carryBk: 1.0, spendPerFireTurn: 10, weaponKg: 4.3, points: 6, weaponIcon: "sniper" },
  nsv: { bkRounds: 300, roundKg: 0.135, carryBk: 0.5, spendPerFireTurn: 50, weaponKg: 25.0, points: 14, weaponIcon: "mg" },
  browning_m2: { bkRounds: 300, roundKg: 0.115, carryBk: 0.5, spendPerFireTurn: 40, weaponKg: 38.0, points: 15, weaponIcon: "mg" },
  ags17: { bkRounds: 300, roundKg: 0.35, carryBk: 0.25, spendPerFireTurn: 30, weaponKg: 31.0, points: 16, weaponIcon: "gl" },
  mk19: { bkRounds: 96, roundKg: 0.34, carryBk: 0.5, spendPerFireTurn: 16, weaponKg: 35.0, points: 18, weaponIcon: "gl" },
  gp25: { bkRounds: 10, roundKg: 0.25, carryBk: 1.0, spendPerFireTurn: 2, weaponKg: 1.5, points: 3, weaponIcon: "gl" },
  rpg7_pg7vl: { bkRounds: 20, roundKg: 2.05, carryBk: 0.2, spendPerFireTurn: 1, weaponKg: 6.3, points: 10, weaponIcon: "rpg" },
  rpg7_pg7vr: { bkRounds: 20, roundKg: 2.05, carryBk: 0.2, spendPerFireTurn: 1, weaponKg: 6.3, points: 12, weaponIcon: "rpg" },
  rpg7_tbg7v: { bkRounds: 20, roundKg: 2.05, carryBk: 0.2, spendPerFireTurn: 1, weaponKg: 6.3, points: 11, weaponIcon: "rpg" },
  rpg7_og7v: { bkRounds: 20, roundKg: 2.05, carryBk: 0.2, spendPerFireTurn: 1, weaponKg: 6.3, points: 10, weaponIcon: "rpg" },
  rpg26: { bkRounds: 1, roundKg: 2.6, carryBk: 1.0, spendPerFireTurn: 1, weaponKg: 2.6, points: 5, weaponIcon: "rpg" },
  rpo_a: { bkRounds: 1, roundKg: 11.0, carryBk: 1.0, spendPerFireTurn: 1, weaponKg: 11.0, points: 9, weaponIcon: "rpg" },
  spg9: { bkRounds: 12, roundKg: 4.4, carryBk: 0.5, spendPerFireTurn: 1, weaponKg: 47.5, points: 18, weaponIcon: "rpg" },
  fagot: { bkRounds: 8, roundKg: 13.42, carryBk: 0.5, spendPerFireTurn: 1, weaponKg: 22.5, points: 24, weaponIcon: "atgm" },
  konkurs: { bkRounds: 15, roundKg: 14.6, carryBk: 0.25, spendPerFireTurn: 1, weaponKg: 22.5, points: 28, weaponIcon: "atgm" },
  metis: { bkRounds: 4, roundKg: 6.3, carryBk: 1.0, spendPerFireTurn: 1, weaponKg: 10.0, points: 22, weaponIcon: "atgm" },
  stugna: { bkRounds: 4, roundKg: 15.0, carryBk: 0.5, spendPerFireTurn: 1, weaponKg: 32.0, points: 32, weaponIcon: "atgm" },
  korsar: { bkRounds: 4, roundKg: 14.6, carryBk: 0.5, spendPerFireTurn: 1, weaponKg: 15.5, points: 28, weaponIcon: "atgm" },
  nlaw: { bkRounds: 1, roundKg: 12.5, carryBk: 1.0, spendPerFireTurn: 1, weaponKg: 12.5, points: 18, weaponIcon: "atgm" },
  javelin: { bkRounds: 4, roundKg: 15.9, carryBk: 0.5, spendPerFireTurn: 1, weaponKg: 22.3, points: 36, weaponIcon: "atgm" },
  kornet: { bkRounds: 4, roundKg: 26.0, carryBk: 0.5, spendPerFireTurn: 1, weaponKg: 29.0, points: 34, weaponIcon: "atgm" },
  igla: { bkRounds: 2, roundKg: 10.6, carryBk: 1.0, spendPerFireTurn: 1, weaponKg: 17.0, points: 26, weaponIcon: "manpads" },
  strela2m: { bkRounds: 2, roundKg: 9.8, carryBk: 1.0, spendPerFireTurn: 1, weaponKg: 15.0, points: 20, weaponIcon: "manpads" },
  stinger: { bkRounds: 2, roundKg: 10.1, carryBk: 1.0, spendPerFireTurn: 1, weaponKg: 15.2, points: 30, weaponIcon: "manpads" },
  kpvt_145: { bkRounds: 500, roundKg: 0.2, carryBk: 1.0, spendPerFireTurn: 40, weaponKg: 0, points: 15, weaponIcon: "mg" },
  zsu_btr4_30mm: { bkRounds: 350, roundKg: 0.858, carryBk: 1.0, spendPerFireTurn: 20, weaponKg: 0, points: 26, weaponIcon: "mg" },
  "2a42": { bkRounds: 300, roundKg: 0.858, carryBk: 1.0, spendPerFireTurn: 20, weaponKg: 0, points: 25, weaponIcon: "mg" },
  "2a28": { bkRounds: 40, roundKg: 4.0, carryBk: 1.0, spendPerFireTurn: 2, weaponKg: 0, points: 20, weaponIcon: "rpg" },
  mortar60: { bkRounds: 24, roundKg: 1.5, carryBk: 0.5, spendPerFireTurn: 4, weaponKg: 18.0, points: 22, weaponIcon: "mortar" },
  mortar82: { bkRounds: 40, roundKg: 3.1, carryBk: 0.25, spendPerFireTurn: 4, weaponKg: 42.0, points: 30, weaponIcon: "mortar" },
  mortar120: { bkRounds: 48, roundKg: 16.0, carryBk: 0.25, spendPerFireTurn: 4, weaponKg: 210.0, points: 45, weaponIcon: "mortar" },
  tank125: { bkRounds: 40, roundKg: 20.0, carryBk: 1.0, spendPerFireTurn: 2, weaponKg: 0, points: 65, weaponIcon: "custom" },
  fpv_strike: { bkRounds: 8, roundKg: 2.2, carryBk: 0.5, spendPerFireTurn: 1, weaponKg: 2.2, points: 28, weaponIcon: "uav" },
  uav_recon: { bkRounds: 6, roundKg: 1.2, carryBk: 1.0, spendPerFireTurn: 1, weaponKg: 2.0, points: 24, weaponIcon: "uav" },
  ugv_combat: { bkRounds: 4, roundKg: 10.0, carryBk: 1.0, spendPerFireTurn: 1, weaponKg: 0, points: 35, weaponIcon: "ugv" },
  pm_pistol: { bkRounds: 16, roundKg: 0.01, carryBk: 1.0, spendPerFireTurn: 4, weaponKg: 0.8, points: 1, weaponIcon: "cmd" },
};

// Default vehicle points & logistics aligned with docs/formats_proposal_v4.md § 12.A.2
export const DEFAULT_EQUIPMENT_POINTS = {
  tank: 120,
  ifv: 75,
  apc: 55,
  recon_vehicle: 50,
  mortar_carrier: 45,
  engineering: 40,
  truck: 18,
  pickup: 15,
  medical_vehicle: 20,
  uav_system: 30,
  ugv: 35,
  trailer: 8,
  custom: 25,
};

let _idCounter = 1;
export function generateId(prefix = "node") {
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${_idCounter++}_${rand}`;
}

export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function defaultCondition() {
  return { fatigue: 0, sleepDeprivation: 0, cold: 0, dehydration: 0, hunger: 0 };
}

export function defaultSupply() {
  return {
    baseKitKg: 17,
    waterLPerSoldier: 1.5,
    foodKgPerSoldier: 2.0,
    extraCargoKg: 0,
    ammo: {},
    fuelL: {},
    resupplyPoints: [],
  };
}

export function defaultCarryOver() {
  return {
    personnelLosses: 0,
    equipmentLost: {},
    fatigue: 0,
    sleepDeprivation: 0,
    cold: 0,
    dehydration: 0,
    hunger: 0,
    ammo: {},
    fuelL: {},
    waterL: 0,
    foodKg: 0,
    xp: 0,
  };
}

export function createNode(partial = {}) {
  const auth = Number.isFinite(partial.personnel?.authorized) ? partial.personnel.authorized : 0;
  const curr = Number.isFinite(partial.personnel?.current) ? partial.personnel.current : auth;
  const echelon = partial.echelon ?? "squad";

  return {
    id: partial.id || generateId("u"),
    name: partial.name || "Новое подразделение",
    shortName: partial.shortName || "",
    role: partial.role || "custom",
    echelon,
    attachmentStatus: partial.attachmentStatus || "organic",
    deployable: partial.deployable ?? undefined,
    unitTypeRef: partial.unitTypeRef ?? null,
    mobility: partial.mobility || "foot",
    symbolSpec: {
      affiliation: "friendly",
      frame: "land_unit",
      status: "present",
      icon: "infantry",
      modifier1: null,
      modifier2: null,
      echelon,
      hq: false,
      taskForce: false,
      feintDummy: false,
      label: partial.shortName || "",
      fallbackSymbol: "infantry",
      ...(partial.symbolSpec || {}),
    },
    personnel: {
      authorized: auth,
      current: curr,
      roles: partial.personnel?.roles ? deepClone(partial.personnel.roles) : [],
      ...(partial.personnel?.tag ? { tag: partial.personnel.tag } : {}),
      ...(partial.personnel?.source ? { source: [...partial.personnel.source] } : {}),
      ...(partial.personnel?.note ? { note: partial.personnel.note } : {}),
    },
    equipment: Array.isArray(partial.equipment) ? deepClone(partial.equipment) : [],
    weapons: Array.isArray(partial.weapons) ? deepClone(partial.weapons) : [],
    supply: { ...defaultSupply(), ...(partial.supply ? deepClone(partial.supply) : {}) },
    condition: { ...defaultCondition(), ...(partial.condition ? deepClone(partial.condition) : {}) },
    carryOver: { ...defaultCarryOver(), ...(partial.carryOver ? deepClone(partial.carryOver) : {}) },
    splitConfig: {
      splittable: true,
      minSubgroupSize: 1,
      parentUnitId: null,
      splitRole: null,
      ...(partial.splitConfig || {}),
    },
    costPoints: partial.costPoints ?? null,
    tags: partial.tags ? deepClone(partial.tags) : { status: "custom", source: [], note: "" },
    notes: partial.notes || "",
    children: Array.isArray(partial.children) ? partial.children.map((c) => createNode(c)) : [],
  };
}

export function createBlankOrbat({
  name = "Свободный батальон (с нуля)",
  side = "zsu",
  rootName = "Батальон (произвольная структура)",
  echelon = "battalion",
} = {}) {
  const affiliation = side === "rf" ? "hostile" : "friendly";
  return {
    schema: SCHEMA_VERSION,
    id: generateId("orbat"),
    name,
    side,
    isPreset: false,
    presetMeta: {
      presetId: null,
      variantLabel: "Свободная сборка",
      sourceDocuments: [],
      disclaimer: "Произвольная пользовательская структура без привязки к типовым ОШС.",
      clonedFrom: null,
    },
    tags: { status: "custom", source: [], note: "Создано с нуля" },
    notes: "",
    root: createNode({
      id: generateId("bn"),
      name: rootName,
      shortName: "Б-Н",
      role: "hq",
      echelon,
      deployable: false,
      unitTypeRef: "hq",
      symbolSpec: {
        affiliation,
        icon: "infantry",
        echelon,
        hq: true,
        fallbackSymbol: "hq",
      },
      personnel: { authorized: 0, current: 0 },
      children: [],
    }),
  };
}

function reseedSubtreeIds(node) {
  const copy = deepClone(node);
  copy.id = generateId(copy.echelon || "u");
  copy.children = (copy.children || []).map(reseedSubtreeIds);
  return copy;
}

export function clonePresetAsCustom(preset, { newName, side, reseedIds = true } = {}) {
  const copy = deepClone(preset);
  copy.schema = SCHEMA_VERSION;
  copy.id = generateId("orbat");
  copy.isPreset = false;
  copy.name = newName || `${preset.name} (копия)`;
  if (side) copy.side = side;
  copy.presetMeta = {
    ...(copy.presetMeta || {}),
    clonedFrom: preset.id || preset.presetMeta?.presetId || null,
  };
  if (reseedIds && copy.root) {
    copy.root = reseedSubtreeIds(copy.root);
  }
  return copy;
}

// --- Tree utilities ---

export function walkTree(node, visitor, parent = null, depth = 0, path = []) {
  if (!node) return;
  const currentPath = [...path, node];
  visitor(node, { parent, depth, path: currentPath });
  for (const child of node.children || []) {
    walkTree(child, visitor, node, depth + 1, currentPath);
  }
}

export function findNode(root, nodeId) {
  if (!root) return null;
  if (root.id === nodeId) return root;
  for (const child of root.children || []) {
    const found = findNode(child, nodeId);
    if (found) return found;
  }
  return null;
}

export function findParent(root, nodeId) {
  if (!root || root.id === nodeId) return null;
  for (const child of root.children || []) {
    if (child.id === nodeId) return root;
    const found = findParent(child, nodeId);
    if (found) return found;
  }
  return null;
}

export function addChildNode(root, parentId, childPartial = {}) {
  const parent = findNode(root, parentId);
  if (!parent) throw new Error(`Parent node not found: ${parentId}`);
  const child = createNode(childPartial);
  parent.children = parent.children || [];
  parent.children.push(child);
  return child;
}

export function updateNode(root, nodeId, patch) {
  const node = findNode(root, nodeId);
  if (!node) throw new Error(`Node not found: ${nodeId}`);
  for (const [key, value] of Object.entries(patch)) {
    if (key === "id" || key === "children") continue;
    if (value && typeof value === "object" && !Array.isArray(value) && node[key] && typeof node[key] === "object" && !Array.isArray(node[key])) {
      node[key] = { ...node[key], ...deepClone(value) };
    } else {
      node[key] = deepClone(value);
    }
  }
  return node;
}

export function removeNode(root, nodeId) {
  if (!root) return false;
  if (root.id === nodeId) {
    throw new Error("Cannot remove root node directly; create a new blank ORBAT instead.");
  }
  const parent = findParent(root, nodeId);
  if (!parent) return false;
  parent.children = (parent.children || []).filter((c) => c.id !== nodeId);
  return true;
}

export function duplicateNode(root, nodeId) {
  const target = findNode(root, nodeId);
  if (!target) throw new Error(`Node not found: ${nodeId}`);
  const parent = findParent(root, nodeId);
  if (!parent) throw new Error("Cannot duplicate root node inside itself.");
  const copy = reseedSubtreeIds(target);
  copy.name = `${target.name} (копия)`;
  const idx = parent.children.findIndex((c) => c.id === nodeId);
  parent.children.splice(idx + 1, 0, copy);
  return copy;
}

export function reparentNode(root, nodeId, newParentId, insertIndex = null) {
  if (nodeId === newParentId) throw new Error("Cannot reparent a node into itself.");
  const target = findNode(root, nodeId);
  if (!target) throw new Error(`Node not found: ${nodeId}`);
  if (findNode(target, newParentId)) {
    throw new Error("Cannot reparent a node into one of its own descendants.");
  }
  const oldParent = findParent(root, nodeId);
  if (!oldParent) throw new Error("Cannot reparent root node.");
  const newParent = findNode(root, newParentId);
  if (!newParent) throw new Error(`New parent not found: ${newParentId}`);

  oldParent.children = oldParent.children.filter((c) => c.id !== nodeId);
  newParent.children = newParent.children || [];
  if (insertIndex !== null && insertIndex >= 0 && insertIndex <= newParent.children.length) {
    newParent.children.splice(insertIndex, 0, target);
  } else {
    newParent.children.push(target);
  }
  return target;
}

// --- Weapon Catalog & Infantry Load (docs/formats_proposal_v4.md § 12.A.4) ---

export function buildWeaponCatalog(mainWeaponsJson = null, extraWeaponsJson = null) {
  const map = {};
  for (const [id, spec] of Object.entries(DEFAULT_WEAPON_LOGISTICS)) {
    map[id] = { id, name: id, ...spec, sourceCatalog: "default" };
  }
  const ingest = (json, sourceCatalog) => {
    if (!json) return;
    const list = Array.isArray(json.weapons)
      ? json.weapons
      : Array.isArray(json)
        ? json
        : Object.entries(json.weapons || json).map(([k, v]) => ({ id: k, ...v }));
    for (const w of list) {
      if (!w || !w.id) continue;
      const base = map[w.id] || { bkRounds: 100, roundKg: 0.02, carryBk: 1.0, spendPerFireTurn: 10, weaponKg: 4.0, points: 5, weaponIcon: "custom" };
      map[w.id] = {
        ...base,
        ...w,
        ...(w.ammoLoad || {}),
        sourceCatalog,
      };
    }
  };
  ingest(mainWeaponsJson, "data/weapons.json");
  ingest(extraWeaponsJson, "data/orbat/extra_weapons.json");
  return map;
}

export function computeInfantryLoad(node, weaponCatalog = null) {
  const catalog = weaponCatalog || buildWeaponCatalog();
  const soldiers = Math.max(0, Number(node.personnel?.current || 0));
  const supply = { ...defaultSupply(), ...(node.supply || {}) };
  if (soldiers === 0) {
    return { kgPerSoldier: 0, status: "normal", speedMultiplier: 1.0, fatigueMultiplier: 1.0 };
  }

  let totalWeaponAndAmmoKg = 0;
  for (const w of node.weapons || []) {
    if (w.requiresEquipment) continue; // vehicle-mounted weapons do not count toward soldier carry load
    const count = Math.max(0, Number(w.count || 0));
    const spec = catalog[w.id] || {};
    const weaponKg = Number(spec.weaponKg ?? 3.5);
    const bkRounds = Number(w.bkRounds ?? spec.bkRounds ?? 0);
    const roundKg = Number(w.roundKg ?? spec.roundKg ?? 0);
    const carryBk = Number(w.carryBk ?? spec.carryBk ?? 1.0);
    totalWeaponAndAmmoKg += count * (weaponKg + bkRounds * carryBk * roundKg);
  }

  const baseKitKg = Number(supply.baseKitKg ?? 17);
  const waterKg = Number(supply.waterLPerSoldier ?? 1.5); // 1 L water = 1 kg
  const foodKg = Number(supply.foodKgPerSoldier ?? 2.0);
  const extraPerSoldier = Number(supply.extraCargoKg ?? 0) / soldiers;

  const kgPerSoldier = Number((baseKitKg + waterKg + foodKg + extraPerSoldier + totalWeaponAndAmmoKg / soldiers).toFixed(2));

  let status = "normal";
  let speedMultiplier = 1.0;
  let fatigueMultiplier = 1.0;
  if (kgPerSoldier > 50) {
    status = "overloaded";
    speedMultiplier = 0.0;
    fatigueMultiplier = 2.5;
  } else if (kgPerSoldier > 20) {
    status = "encumbered";
    const t = (kgPerSoldier - 20) / 30; // 0..1 linear between 20 and 50 kg
    speedMultiplier = Number((1.0 - 0.4 * t).toFixed(3)); // 1.0 -> 0.6
    fatigueMultiplier = Number((1.0 + 1.0 * t).toFixed(3)); // 1.0 -> 2.0
  }

  return { kgPerSoldier, status, speedMultiplier, fatigueMultiplier };
}

// --- Rollup & Points Calculator ---

export function computeNodeOwnPoints(node, weaponCatalog = null) {
  if (typeof node.costPoints === "number" && Number.isFinite(node.costPoints)) {
    return node.costPoints;
  }
  const catalog = weaponCatalog || buildWeaponCatalog();
  const personnelPts = Math.max(0, Number(node.personnel?.current || 0)) * 3;
  let weaponPts = 0;
  for (const w of node.weapons || []) {
    const spec = catalog[w.id] || {};
    weaponPts += Math.max(0, Number(w.count || 0)) * Number(spec.points ?? 5);
  }
  let equipPts = 0;
  for (const eq of node.equipment || []) {
    const unitPts = DEFAULT_EQUIPMENT_POINTS[eq.category] ?? DEFAULT_EQUIPMENT_POINTS.custom;
    equipPts += Math.max(0, Number(eq.current || 0)) * unitPts;
  }
  return Math.round(personnelPts + weaponPts + equipPts);
}

export function isNodeDeployable(node) {
  if (typeof node.deployable === "boolean") return node.deployable;
  return !node.children || node.children.length === 0;
}

export function computeRollup(node, weaponCatalog = null) {
  const catalog = weaponCatalog || buildWeaponCatalog();
  const totals = {
    nodeCount: 0,
    deployableCount: 0,
    personnelAuthorized: 0,
    personnelCurrent: 0,
    manningPct: 0,
    vehiclesAuthorized: 0,
    vehiclesCurrent: 0,
    equipmentById: {},
    weaponsById: {},
    totalFuelTankL: 0,
    totalCargoKg: 0,
    costPoints: 0,
    byAttachmentStatus: {},
  };

  walkTree(node, (n) => {
    totals.nodeCount += 1;
    if (isNodeDeployable(n)) totals.deployableCount += 1;
    const pAuth = Math.max(0, Number(n.personnel?.authorized || 0));
    const pCurr = Math.max(0, Number(n.personnel?.current || 0));
    totals.personnelAuthorized += pAuth;
    totals.personnelCurrent += pCurr;
    totals.costPoints += computeNodeOwnPoints(n, catalog);

    const att = n.attachmentStatus || "organic";
    totals.byAttachmentStatus[att] = (totals.byAttachmentStatus[att] || 0) + 1;

    for (const eq of n.equipment || []) {
      const eAuth = Math.max(0, Number(eq.authorized || 0));
      const eCurr = Math.max(0, Number(eq.current || 0));
      totals.vehiclesAuthorized += eAuth;
      totals.vehiclesCurrent += eCurr;
      if (!totals.equipmentById[eq.id]) {
        totals.equipmentById[eq.id] = { id: eq.id, name: eq.name || eq.id, category: eq.category || "custom", authorized: 0, current: 0 };
      }
      totals.equipmentById[eq.id].authorized += eAuth;
      totals.equipmentById[eq.id].current += eCurr;
      totals.totalFuelTankL += eCurr * Number(eq.fuelTankL || 0);
      totals.totalCargoKg += eCurr * Number(eq.maxCargoKg || 0);
    }

    for (const w of n.weapons || []) {
      const cnt = Math.max(0, Number(w.count || 0));
      if (!totals.weaponsById[w.id]) {
        totals.weaponsById[w.id] = { id: w.id, name: w.name || catalog[w.id]?.name || w.id, count: 0 };
      }
      totals.weaponsById[w.id].count += cnt;
    }
  });

  totals.manningPct = totals.personnelAuthorized > 0
    ? Number(((totals.personnelCurrent / totals.personnelAuthorized) * 100).toFixed(1))
    : 0;

  return totals;
}

// --- Validator (Soft Warnings Only — NO Hard Structural Locks!) ---

export function validateOrbat(orbat, weaponCatalog = null) {
  const catalog = weaponCatalog || buildWeaponCatalog();
  const errors = [];
  const warnings = [];

  if (!orbat || typeof orbat !== "object") {
    return { valid: false, errors: [{ code: "INVALID_ROOT", message: "Объект ОШС отсутствует." }], warnings: [] };
  }
  if (!orbat.root || typeof orbat.root !== "object") {
    return { valid: false, errors: [{ code: "MISSING_ROOT_NODE", message: "Отсутствует корневой узел root." }], warnings: [] };
  }

  const seenIds = new Set();
  let deployableCount = 0;

  walkTree(orbat.root, (node) => {
    if (!node.id || typeof node.id !== "string") {
      errors.push({ code: "MISSING_ID", nodeId: node.id, message: `Узел "${node.name || "?"}" не имеет id.` });
    } else if (seenIds.has(node.id)) {
      errors.push({ code: "DUPLICATE_ID", nodeId: node.id, message: `Повторяющийся id узла: ${node.id}` });
    } else {
      seenIds.add(node.id);
    }

    const pAuth = Number(node.personnel?.authorized ?? 0);
    const pCurr = Number(node.personnel?.current ?? 0);
    if (pAuth < 0 || pCurr < 0) {
      errors.push({ code: "NEGATIVE_PERSONNEL", nodeId: node.id, message: `Отрицательная численность в "${node.name}".` });
    }
    if (pCurr > pAuth && pAuth > 0) {
      warnings.push({
        code: "OVERSTRENGTH",
        nodeId: node.id,
        message: `"${node.name}": текущий состав (${pCurr}) превышает штат (${pAuth}) — допустимо для усиленных подразделений.`,
      });
    }

    // Condition scales 0..100
    for (const scale of ["fatigue", "sleepDeprivation", "cold", "dehydration", "hunger"]) {
      const val = Number(node.condition?.[scale] ?? 0);
      if (val < 0 || val > 100) {
        errors.push({ code: "INVALID_CONDITION", nodeId: node.id, message: `Шкала "${scale}" в "${node.name}" вне диапазона 0–100 (${val}).` });
      }
    }

    // Equipment & vehicle capacity checks (soft warnings)
    let totalSeats = 0;
    let totalCrewNeeded = 0;
    for (const eq of node.equipment || []) {
      if ((eq.authorized ?? 0) < 0 || (eq.current ?? 0) < 0) {
        errors.push({ code: "NEGATIVE_EQUIPMENT", nodeId: node.id, message: `Отрицательное количество техники "${eq.name}" в "${node.name}".` });
      }
      if ((eq.current ?? 0) > 0) {
        totalCrewNeeded += eq.current * Number(eq.crew || 0);
        totalSeats += eq.current * (Number(eq.crew || 0) + Number(eq.maxPassengers || 0));
      }
    }
    if (totalCrewNeeded > 0 && pCurr > 0 && pCurr < totalCrewNeeded) {
      warnings.push({
        code: "UNDERCREWED",
        nodeId: node.id,
        message: `"${node.name}": личного состава (${pCurr}) меньше, чем требуется на экипажи техники (${totalCrewNeeded}).`,
      });
    }
    if (totalSeats > 0 && pCurr > totalSeats && node.mobility !== "foot" && node.mobility !== "mixed") {
      warnings.push({
        code: "OVER_VEHICLE_CAPACITY",
        nodeId: node.id,
        message: `"${node.name}": людей (${pCurr}) больше мест в технике (${totalSeats}); часть бойцов будет действовать пешком.`,
      });
    }

    // Weapons check (unknown weapons are allowed with soft warning!)
    for (const w of node.weapons || []) {
      if ((w.count ?? 0) < 0) {
        errors.push({ code: "NEGATIVE_WEAPON", nodeId: node.id, message: `Отрицательное число оружия "${w.id}" в "${node.name}".` });
      }
      if (!catalog[w.id]) {
        warnings.push({
          code: "CUSTOM_WEAPON_ID",
          nodeId: node.id,
          message: `"${node.name}": оружие "${w.id}" не найдено в data/weapons.json и extra_weapons.json (будет использовано как пользовательское).`,
        });
      }
    }

    // Infantry carry load check (20-50 kg rule from v4)
    if (isNodeDeployable(node)) {
      deployableCount += 1;
      const load = computeInfantryLoad(node, catalog);
      if (load.status === "overloaded") {
        warnings.push({
          code: "INFANTRY_OVERLOADED",
          nodeId: node.id,
          message: `"${node.name}": нагрузка ${load.kgPerSoldier} кг/бойца (> 50 кг) — в движке движение заблокировано до сброса груза (dropCargo).`,
        });
      } else if (load.status === "encumbered") {
        warnings.push({
          code: "INFANTRY_ENCUMBERED",
          nodeId: node.id,
          message: `"${node.name}": нагрузка ${load.kgPerSoldier} кг/бойца (20–50 кг) — скорость ×${load.speedMultiplier}, усталость ×${load.fatigueMultiplier}.`,
        });
      }
    }
  });

  if (deployableCount === 0) {
    warnings.push({ code: "NO_DEPLOYABLE_UNITS", message: "В структуре нет ни одного развёртываемого подразделения (deployable)." });
  }

  return { valid: errors.length === 0, errors, warnings };
}

// --- Flat Export to FragO Engine Format (docs/formats.md §§ 3, 5, 10 + formats_proposal_v4.md § 12) ---

function inferUnitTypeRef(node) {
  if (node.unitTypeRef) return node.unitTypeRef;
  const r = (node.role || "").toLowerCase();
  if (r.includes("hq") || r.includes("command") || r.includes("staff")) return "hq";
  if (r.includes("mortar")) return "mortar";
  if (r.includes("at") || r.includes("antitank") || r.includes("pt")) return "atgm";
  if (r.includes("aa") || r.includes("air_def") || r.includes("manpads") || r.includes("zrv")) return "manpads";
  if (r.includes("recon") || r.includes("uav")) return "recon";
  if (node.mobility === "wheeled" || node.mobility === "tracked" || r.includes("mech") || r.includes("tank")) return "mech";
  return "infantry";
}

function inferFallbackSymbol(node) {
  if (node.symbolSpec?.fallbackSymbol) return node.symbolSpec.fallbackSymbol;
  const icon = (node.symbolSpec?.icon || "").toLowerCase();
  if (icon.includes("mech")) return "mech";
  if (icon.includes("armor") || icon.includes("tank")) return "armour";
  if (icon.includes("mortar")) return "mortar";
  if (icon.includes("anti") || icon.includes("atgm")) return "antitank";
  if (icon.includes("air_def") || icon.includes("manpads")) return "airdefence";
  if (icon.includes("recon") || icon.includes("uav")) return "recon";
  if (icon.includes("hq") || node.symbolSpec?.hq) return "hq";
  return "infantry";
}

export function exportToFragoUnits(orbat, { weaponCatalog = null, startX = 10, startY = 10, spacingX = 2, includeEmpty = false } = {}) {
  const catalog = weaponCatalog || buildWeaponCatalog();
  const units = [];
  let idx = 0;

  walkTree(orbat.root, (node, { parent, path }) => {
    if (!isNodeDeployable(node)) return;
    const pCurr = Math.max(0, Number(node.personnel?.current || 0));
    const hasEquip = (node.equipment || []).some((e) => (e.current || 0) > 0);
    if (!includeEmpty && pCurr === 0 && !hasEquip) return;

    const load = computeInfantryLoad(node, catalog);
    const supplyCfg = { ...defaultSupply(), ...(node.supply || {}) };

    // Compute initial ammo pool by weapon id (v4 §12.A.1)
    const ammo = { ...(supplyCfg.ammo || {}) };
    for (const w of node.weapons || []) {
      if (ammo[w.id] !== undefined) continue;
      const spec = catalog[w.id] || {};
      const bkRounds = Number(w.bkRounds ?? spec.bkRounds ?? 0);
      const carryBk = Number(w.carryBk ?? spec.carryBk ?? 1.0);
      ammo[w.id] = Math.round(Math.max(0, Number(w.count || 0)) * bkRounds * carryBk);
    }

    // Compute initial fuel pool by equipment id (v4 §12.A.2)
    const fuelL = { ...(supplyCfg.fuelL || {}) };
    for (const eq of node.equipment || []) {
      if (fuelL[eq.id] !== undefined) continue;
      if ((eq.current || 0) > 0 && (eq.fuelTankL || 0) > 0) {
        fuelL[eq.id] = Math.round(eq.current * eq.fuelTankL);
      }
    }

    const totalWaterL = Number((pCurr * Number(supplyCfg.waterLPerSoldier ?? 1.5)).toFixed(2));
    const totalFoodKg = Number((pCurr * Number(supplyCfg.foodKgPerSoldier ?? 2.0)).toFixed(2));

    const unit = {
      id: node.id,
      side: orbat.side || "zsu",
      type: inferUnitTypeRef(node),
      name: node.name,
      shortName: node.shortName || node.name.slice(0, 12),
      echelon: node.echelon,
      mobility: node.mobility || "foot",
      attachmentStatus: node.attachmentStatus || "organic",
      parentOrbatId: parent ? parent.id : null,
      orbatPath: path.map((p) => p.name),
      symbol: inferFallbackSymbol(node),
      symbolSpec: deepClone(node.symbolSpec || {}),
      x: startX + (idx % 10) * spacingX,
      y: startY + Math.floor(idx / 10) * 2,
      composition: {
        personnel: {
          authorized: Number(node.personnel?.authorized ?? pCurr),
          current: pCurr,
        },
        equipment: (node.equipment || []).map((eq) => ({
          id: eq.id,
          name: eq.name,
          category: eq.category || "custom",
          authorized: Number(eq.authorized ?? eq.current ?? 0),
          present: Number(eq.current ?? 0),
        })),
        weapons: (node.weapons || []).map((w) => ({
          id: w.id,
          count: Number(w.count ?? 0),
          role: w.role || "primary",
          requiresEquipment: w.requiresEquipment ?? null,
          weaponIcon: w.weaponIcon || catalog[w.id]?.weaponIcon || "custom",
        })),
      },
      supply: {
        baseKitKg: Number(supplyCfg.baseKitKg ?? 17),
        waterL: totalWaterL,
        foodKg: totalFoodKg,
        extraCargoKg: Number(supplyCfg.extraCargoKg ?? 0),
        loadPerSoldierKg: load.kgPerSoldier,
        loadStatus: load.status,
        speedMultiplierFromLoad: load.speedMultiplier,
        fatigueMultiplierFromLoad: load.fatigueMultiplier,
        ammo,
        fuelL,
        resupplyPoints: [...(supplyCfg.resupplyPoints || [])],
      },
      condition: { ...defaultCondition(), ...(node.condition || {}) },
      carryOver: {
        ...defaultCarryOver(),
        ...(node.carryOver || {}),
        ammo: deepClone(ammo),
        fuelL: deepClone(fuelL),
        waterL: totalWaterL,
        foodKg: totalFoodKg,
      },
      parentUnitId: node.splitConfig?.parentUnitId ?? null,
      splitRole: node.splitConfig?.splitRole ?? null,
      splittable: node.splitConfig?.splittable ?? true,
      minSubgroupSize: node.splitConfig?.minSubgroupSize ?? 1,
      costPoints: computeNodeOwnPoints(node, catalog),
    };

    units.push(unit);
    idx += 1;
  });

  return {
    schema: "hostomel-scenario-units-export-v1",
    sourceOrbatId: orbat.id,
    sourceOrbatName: orbat.name,
    side: orbat.side || "zsu",
    exportedAt: new Date().toISOString(),
    totals: computeRollup(orbat.root, catalog),
    units,
  };
}

// Helper for docs/formats_proposal_v4.md § 12.D squad splitting
export function splitExportedUnit(unit, parts) {
  const totalCurr = Number(unit.composition?.personnel?.current || 0);
  if (!Array.isArray(parts) || parts.length < 2) {
    throw new Error("splitExportedUnit requires at least 2 parts.");
  }
  const sumParts = parts.reduce((acc, p) => acc + Number(p.personnel || 0), 0);
  if (sumParts !== totalCurr) {
    throw new Error(`Split personnel sum (${sumParts}) must equal parent current personnel (${totalCurr}).`);
  }
  for (const p of parts) {
    if ((p.personnel || 0) < (unit.minSubgroupSize || 1)) {
      throw new Error(`Subgroup personnel (${p.personnel}) below minimum (${unit.minSubgroupSize || 1}).`);
    }
  }

  return parts.map((p, i) => {
    const share = totalCurr > 0 ? p.personnel / totalCurr : 0;
    const sub = deepClone(unit);
    sub.id = `${unit.id}_sub${i + 1}`;
    sub.name = p.name || `${unit.name} — подгруппа ${i + 1}`;
    sub.parentUnitId = unit.parentUnitId || unit.id;
    sub.splitRole = p.splitRole || `subgroup_${i + 1}`;
    sub.echelon = p.personnel === 1 ? "individual" : p.personnel <= 4 ? "fireteam" : "squad";
    sub.composition.personnel.current = p.personnel;
    sub.composition.personnel.authorized = p.personnel;
    if (Array.isArray(p.weapons)) {
      sub.composition.weapons = deepClone(p.weapons);
    }
    if (!p.keepEquipment) {
      sub.composition.equipment = sub.composition.equipment.map((e) => ({ ...e, present: 0 }));
      sub.supply.fuelL = {};
    }
    sub.supply.waterL = Number((unit.supply.waterL * share).toFixed(2));
    sub.supply.foodKg = Number((unit.supply.foodKg * share).toFixed(2));
    return sub;
  });
}

// --- Echelon ranks for the editor UI (экипаж/подгруппа → батальон) ---
// Stored ORBAT codes stay backwards compatible: the crew/subgroup rank is stored as "fireteam"
// (as in existing presets), while the Order 140 renderer (tools/symbol_builder/order140_svg.js)
// knows this rank as "team".
export const RANK_ECHELONS = [
  { code: "fireteam", symbolCode: "team", label: "Экипаж / подгруппа", short: "Эк." },
  { code: "squad", symbolCode: "squad", label: "Отделение", short: "Отд." },
  { code: "section", symbolCode: "section", label: "Секция", short: "Секц." },
  { code: "platoon", symbolCode: "platoon", label: "Взвод", short: "Взв." },
  { code: "company", symbolCode: "company", label: "Рота", short: "Рота" },
  { code: "battalion", symbolCode: "battalion", label: "Батальон", short: "Бат." },
];

const ECHELON_ALIASES = { team: "fireteam", crew: "fireteam", subgroup: "fireteam" };

const OTHER_ECHELON_LABELS = {
  individual: "Отдельный боец",
  regiment: "Полк",
  brigade: "Бригада",
  division: "Дивизия",
  task_force: "Тактическая группа",
  custom: "Особый",
};

export function normalizeEchelonCode(code) {
  if (code === undefined || code === null) return "";
  const c = String(code).trim();
  return ECHELON_ALIASES[c] || c;
}

export function rankIndexOf(code) {
  const c = normalizeEchelonCode(code);
  return RANK_ECHELONS.findIndex((r) => r.code === c);
}

export function echelonLabelRu(code) {
  const c = normalizeEchelonCode(code);
  if (!c) return "Без эшелона";
  const r = RANK_ECHELONS.find((x) => x.code === c);
  if (r) return r.label;
  return OTHER_ECHELON_LABELS[c] || c;
}

// Code understood by the Order 140 renderer.
export function symbolEchelonCode(code) {
  const c = normalizeEchelonCode(code);
  return c === "fireteam" ? "team" : c;
}

// Sets echelon on the node and keeps symbolSpec.echelon in sync.
export function setNodeEchelon(node, code) {
  const c = normalizeEchelonCode(code);
  node.echelon = c;
  node.symbolSpec = { ...(node.symbolSpec || {}), echelon: c };
  return node;
}

// Default echelon for a newly added subordinate: one rank below its parent.
export function childEchelonFor(parentEchelon) {
  const i = rankIndexOf(parentEchelon);
  if (i < 0) return "squad";
  return RANK_ECHELONS[Math.max(0, i - 1)].code;
}

// Icon keys used by older ORBAT presets → keys known by order140_svg.js (display only).
export const SYMBOL_ICON_ALIASES = {
  air_defense: "air_defence",
  hq: "headquarters",
  machine_gun: "infantry",
  grenade_launcher: "infantry",
};

// Builds a spec for the Order 140 renderer / symbol builder without mutating the stored spec.
export function symbolSpecForRender(node) {
  const src = (node && node.symbolSpec) || {};
  const spec = { ...src };
  const ech = src.echelon || (node && node.echelon) || "";
  if (ech) spec.echelon = symbolEchelonCode(ech);
  if (spec.icon && SYMBOL_ICON_ALIASES[spec.icon]) spec.icon = SYMBOL_ICON_ALIASES[spec.icon];
  if (spec.hq && spec.hqStaff === undefined) spec.hqStaff = true;
  if (!spec.affiliation) spec.affiliation = "friendly";
  return spec;
}

// Stores a symbolSpec received from the symbol builder on the node.
// Keeps editor-only keys (fallbackSymbol) and syncs node.echelon with the symbol echelon.
export function applySymbolSpecToNode(node, symbol) {
  if (!node || !symbol || typeof symbol !== "object" || Array.isArray(symbol)) return node;
  const prev = node.symbolSpec || {};
  const next = { ...symbol };
  if (prev.fallbackSymbol !== undefined && next.fallbackSymbol === undefined) next.fallbackSymbol = prev.fallbackSymbol;
  if (next.echelon) {
    next.echelon = normalizeEchelonCode(next.echelon);
    node.echelon = next.echelon;
  } else if (next.echelon === "" || next.echelon === null) {
    delete next.echelon;
  }
  if (typeof next.hqStaff === "boolean") next.hq = next.hqStaff;
  else if (prev.hq !== undefined && next.hq === undefined && next.hqStaff === undefined) next.hq = prev.hq;
  node.symbolSpec = next;
  return node;
}
