// engine/victory.js — Режимы победы боя FragO.
// "annihilation" («Уничтожение») и "capture" («Захват») — одинаковые правила для обеих сторон;
// "historical" («Исторический») — текущий сценарий Гостомеля с обстрелом, помечен «несимметричный».
// Чистый ES-модуль без DOM.

import { calculateUnitPrice, DEFAULT_ECONOMY } from "./economy.js";

export const VICTORY_MODES = {
  historical: { id: "historical", nameRu: "Исторический", asymmetric: true, badge: "несимметричный" },
  annihilation: { id: "annihilation", nameRu: "Уничтожение", asymmetric: false, badge: null },
  capture: { id: "capture", nameRu: "Захват", asymmetric: false, badge: null },
};

export function normalizeVictoryMode(mode) {
  return mode === "annihilation" || mode === "capture" || mode === "historical" ? mode : "historical";
}

export function isSymmetricVictoryMode(mode) {
  const m = normalizeVictoryMode(mode);
  return m === "annihilation" || m === "capture";
}

const VEHICLE_IDS = () => new Set((DEFAULT_ECONOMY.pricing && DEFAULT_ECONOMY.pricing.vehicleIds) || []);

export function unitPersonnel(u) {
  const p = u && u.composition && u.composition.personnel;
  if (!p) return 0;
  if (typeof p.current === "number") return Math.max(0, p.current);
  return typeof p.authorized === "number" ? p.authorized : 0;
}

export function unitVehicles(u, ids = VEHICLE_IDS()) {
  const eq = (u && u.composition && Array.isArray(u.composition.equipment)) ? u.composition.equipment : [];
  let n = 0;
  for (const e of eq) {
    if (!e || !ids.has(e.id)) continue;
    n += typeof e.present === "number" ? e.present : (typeof e.count === "number" ? e.count : 0);
  }
  return n;
}

/** Полная стоимость сил стороны по формуле data/economy.json (по штатной численности и технике). */
export function computeForceValue(units, side, economyCfg, weapons) {
  let total = 0;
  for (const u of units || []) {
    if (u.side !== side) continue;
    const full = JSON.parse(JSON.stringify(u));
    if (full.composition && full.composition.personnel && typeof full.composition.personnel.authorized === "number") {
      full.composition.personnel.current = full.composition.personnel.authorized;
    }
    if (full.composition && Array.isArray(full.composition.equipment)) {
      for (const e of full.composition.equipment) if (e && typeof e.count === "number") e.present = e.count;
    }
    total += calculateUnitPrice(full, weapons, economyCfg).unitPrice;
  }
  return Math.round(total);
}

/**
 * Проверка равного бюджета сторон. units — список отрядов (обе стороны).
 * maxDiffPct — допустимая разница в процентах от большего бюджета (по умолчанию 5%).
 */
export function validateSymmetricBudget(units, economyCfg, weapons, maxDiffPct = 5) {
  const zsu = computeForceValue(units, "zsu", economyCfg, weapons);
  const rf = computeForceValue(units, "rf", economyCfg, weapons);
  const max = Math.max(zsu, rf, 1);
  const diffPct = Math.round((Math.abs(zsu - rf) / max) * 1000) / 10;
  return { ok: diffPct <= maxDiffPct, zsu, rf, diffPct, maxDiffPct };
}
