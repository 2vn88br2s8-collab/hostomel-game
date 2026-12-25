// Адаптер данных: приводит текущие файлы (units.json, cells.json, weather.json, rules.json)
// и новые файлы (unit_types.json, scenario.json, weapons.json) к единому внутреннему виду.
// Движок не читает файлы сам: объекты JSON передаются в createGame.

export const DEFAULT_SPEEDS = {
  foot: { march: 4.0, combat: 1.6, covert: 1.2 },
  vehicle: { march: 20, combat: 10, covert: 6 },
};

export const DEFAULT_MOVEMENT = {
  model: "speed",
  diagonal: false,
  diagonalCostMultiplier: 1.0,
  stacking: false,
  contactRule: "contactZone",
  contactRadiusCells: 5,
  contactRadiusTag: "assumption",
  offroadUsesCombatSpeed: true,
};

function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }

function mobilityOf(u) {
  if (u.mobility === "vehicle" || u.mobility === "air") return u.mobility;
  return "foot";
}

/**
 * Объединение composition типа (unit_types.json) и переопределения отряда (scenario.json) по formats.md 3.6.
 * Значения по умолчанию: personnel.current = authorized, equipment[].present = count.
 */
export function mergeComposition(typeComp, instComp) {
  if (!typeComp && !instComp) return null;
  const tc = typeComp ? clone(typeComp) : {};
  const ic = instComp ? clone(instComp) : {};
  const out = Object.assign({}, tc, ic);

  if (tc.personnel || ic.personnel) {
    const p = Object.assign({}, tc.personnel || {}, ic.personnel || {});
    if (typeof p.current !== "number") {
      p.current = typeof p.authorized === "number" ? p.authorized : null;
    }
    out.personnel = p;
  }

  const eqList = Array.isArray(tc.equipment) ? clone(tc.equipment) : [];
  if (Array.isArray(ic.equipment)) {
    for (const ie of ic.equipment) {
      const ex = eqList.find((e) => e.id === ie.id);
      if (ex) Object.assign(ex, ie);
      else eqList.push(clone(ie));
    }
  }
  for (const e of eqList) {
    if (typeof e.present !== "number") {
      e.present = typeof e.count === "number" ? e.count : null;
    }
  }
  out.equipment = eqList;
  return out;
}

/**
 * Нормализация входных данных.
 * data: {
 *   map, terrain, rules,
 *   cells?,                      // data/cells.json (hostomel-cells-v1)
 *   units?,                      // data/units.json (устаревший формат)
 *   unitTypes?, scenario?,       // новые форматы
 *   weather?,                    // data/weather.json или блок weather сценария
 *   weapons?,                    // data/weapons.json (этап 3)
 * }
 */
export function normalizeData(data) {
  if (!data || !data.map) throw new Error("Нет данных карты (map)");
  const map = data.map;
  const rules = data.rules || {};
  const warnings = [];

  // --- отряды и стороны ---
  let sides, rawUnits, types = null;
  if (data.scenario && data.unitTypes) {
    sides = clone(data.scenario.sides);
    types = data.unitTypes.types || {};
    rawUnits = data.scenario.units.map((inst) => {
      const t = types[inst.type];
      if (!t) throw new Error("Неизвестный тип отряда: " + inst.type + " (" + inst.id + ")");
      const merged = Object.assign({}, clone(t), clone(inst));
      if (!merged.name) merged.name = t.name;
      merged.typeId = inst.type;
      merged.composition = mergeComposition(t.composition, inst.composition);
      merged.weapons = clone(inst.weapons || t.weapons || []);
      return merged;
    });
  } else if (data.units) {
    sides = clone(data.units.sides);
    rawUnits = clone(data.units.units);
  } else {
    throw new Error("Нет данных отрядов: нужен units или пара unitTypes + scenario");
  }

  const units = rawUnits.map((u) => {
    const mobility = mobilityOf(u);
    const speedKmh = Object.assign({}, DEFAULT_SPEEDS[mobility] || DEFAULT_SPEEDS.foot, u.speedKmh || {});
    const maxHealth = typeof u.maxHealth === "number" ? u.maxHealth : (typeof u.health === "number" ? u.health : 10);
    return Object.assign({}, u, {
      mobility,
      speedKmh,
      maxHealth,
      alive: u.alive !== false,
      weapons: Array.isArray(u.weapons) ? u.weapons : [],
    });
  });

  // --- погода и грунт ---
  const sw = data.scenario && data.scenario.weather;
  const weather = (sw && typeof sw === "object" ? sw : null) || data.weather || null;
  let ground = "dry";
  if (weather && weather.ground && weather.ground.state) ground = weather.ground.state;
  else if (data.cells && data.cells.rules && data.cells.rules.ground) ground = data.cells.rules.ground;
  else warnings.push("Состояние грунта не задано, принято dry");

  // --- клетки ---
  const cells = data.cells || null;
  if (!cells) warnings.push("cells.json не передан: движение считается по terrain.json (множители местности этапа 1)");

  const movement = Object.assign({}, DEFAULT_MOVEMENT, rules.movement || {});
  const cz = rules.movement && rules.movement.contactZone;
  if (cz && typeof cz === "object") {
    if (cz.radiusCells !== undefined && !(rules.movement.contactRadiusCells !== undefined)) movement.contactRadiusCells = cz.radiusCells;
    if (cz.offroadUsesCombatSpeed !== undefined) movement.offroadUsesCombatSpeed = cz.offroadUsesCombatSpeed;
  }
  if (rules.movement && rules.movement.marchOnlyOnRoads === true) movement.offroadUsesCombatSpeed = true;

  const turnMinutes = rules.turnMinutes || (data.scenario && data.scenario.turnMinutes) || 12;
  const turns = (data.scenario && data.scenario.turns) || rules.turns || 8;
  const metersPerTile = rules.metersPerTile || map.metersPerTile || 100;
  const weapons = data.weapons || null;
  const events = (data.scenario && Array.isArray(data.scenario.events)) ? clone(data.scenario.events) : [];

  const grid = (cells && cells.grid) || map.grid || (data.scenario && data.scenario.grid) || (rules && rules.grid) || null;
  const isHex = !!(grid && grid.type === "hex");
  return {
    map, terrain: data.terrain || null, rules, cells, weather, weapons, events, sides, units, types,
    ground, movement, turnMinutes, turns, metersPerTile, warnings, grid, isHex,
    versions: {
      map: map.schema || null,
      terrain: data.terrain ? data.terrain.schema : null,
      rules: rules.schema || null,
      cells: cells ? cells.schema : null,
      units: data.units ? data.units.schema : null,
      unitTypes: data.unitTypes ? data.unitTypes.schema : null,
      scenario: data.scenario ? data.scenario.schema : null,
      weather: weather ? weather.schema || null : null,
      weapons: weapons ? weapons.schema || null : null,
    },
  };
}
