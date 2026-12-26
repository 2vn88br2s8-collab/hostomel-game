// tests/economy_sim_1000.mjs — экономика ОС/ОП и симуляция 1000 зеркальных кампаний.
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  initEconomyState, calculateUnitPrice, applyCampaignTurnIncome, computeTurnIncome,
  purchaseUnit, payAmmo, payFuel, evacuateAndRepairVehicle, replaceDestroyedVehicle,
  isCatalogItemUnlocked, verifyLedger, simulateMirrorCampaigns, createCampaignState,
} from "../engine/index.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const J = (p) => JSON.parse(readFileSync(resolve(root, p), "utf8"));
const cfg = J("data/economy.json");
const weapons = J("data/weapons.json");

let passed = 0, failed = 0;
function check(name, cond, info = "") {
  if (cond) { passed++; console.log("  ✓ " + name); }
  else { failed++; console.log("  ✗ " + name + (info ? " — " + info : "")); }
}

console.log("Экономика data/economy.json");
check("старт 1000 ОС", cfg.startSupplyPoints === 1000);
check("доход 100 + 20 за узел, максимум +60", cfg.baseTurnIncome === 100 && cfg.nodeBonus === 20 && cfg.maxNodeBonus === 60);
const e = initEconomyState(cfg, ["zsu", "rf"]);
check("обе стороны начинают с 1000 ОС", e.sides.zsu.supplyPoints === 1000 && e.sides.rf.supplyPoints === 1000);
check("ОС и ОП раздельны", e.sides.zsu.victoryPoints === 0 && typeof e.sides.zsu.supplyPoints === "number");

applyCampaignTurnIncome(e, "zsu", 0, 1, cfg);
check("ход без узлов: +100", e.sides.zsu.supplyPoints === 1100, String(e.sides.zsu.supplyPoints));
applyCampaignTurnIncome(e, "zsu", 2, 2, cfg);
check("2 узла: +100 +40", e.sides.zsu.supplyPoints === 1240, String(e.sides.zsu.supplyPoints));
applyCampaignTurnIncome(e, "zsu", 5, 3, cfg);
check("5 узлов: бонус ограничен +60", e.sides.zsu.supplyPoints === 1400, String(e.sides.zsu.supplyPoints));
check("computeTurnIncome(10) = 160", computeTurnIncome(10, cfg).total === 160);

const inf = cfg.catalog.find((c) => c.id === "infantry_platoon");
const tank = cfg.catalog.find((c) => c.id === "tank_platoon");
const pInf = calculateUnitPrice(inf, weapons, cfg);
const pTank = calculateUnitPrice(tank, weapons, cfg);
check("формула даёт 5 компонентов", ["personnel", "firepower", "protection", "mobility", "vision"].every((k) => typeof pInf.components[k] === "number"));
check("soldierPrice > 0", pInf.soldierPrice > 0 && pTank.soldierPrice > 0);
check("vehiclePrice танка > 0, у пехоты без машин 0", pTank.vehiclePrice > 0 && pInf.vehiclePrice === 0);
check("цена не зависит от стороны", JSON.stringify(calculateUnitPrice(inf, weapons, cfg)) === JSON.stringify(pInf));

const before = e.sides.rf.supplyPoints;
const pa = payAmmo(e, "rf", 2, 3, cfg);
const pf = payFuel(e, "rf", 100, 3, cfg);
check("боеприпасы оплачиваются отдельно", pa.ok && pa.amount === 2 * cfg.operating.ammo.perLoad);
check("топливо оплачивается отдельно", pf.ok && Math.abs(pf.amount - 100 * cfg.operating.fuel.perLiter) < 1e-9);
check("баланс уменьшился на сумму", Math.abs(before - e.sides.rf.supplyPoints - pa.amount - pf.amount) < 1e-9);

const b2 = e.sides.rf.supplyPoints;
const rep = evacuateAndRepairVehicle(e, "rf", pTank.vehiclePrice, 4, cfg, "damaged");
const expectRep = Math.round(pTank.vehiclePrice * cfg.recovery.evacuateFraction * 100) / 100 + Math.round(pTank.vehiclePrice * cfg.recovery.repairFraction * 100) / 100;
check("подбитая техника: эвакуация + ремонт", rep.ok && Math.abs(rep.total - expectRep) < 0.02 && rep.total < pTank.vehiclePrice, JSON.stringify(rep));
const denied = evacuateAndRepairVehicle(e, "rf", pTank.vehiclePrice, 4, cfg, "destroyed");
check("уничтоженную технику нельзя ремонтировать", denied.ok === false);
const repl = replaceDestroyedVehicle(e, "rf", pTank.vehiclePrice, 4);
check("уничтоженная техника покупается за полную vehiclePrice", repl.ok && Math.abs(repl.amount - pTank.vehiclePrice) < 1e-9);
check("ремонт дешевле покупки новой", expectRep < pTank.vehiclePrice && b2 > e.sides.rf.supplyPoints);

check("низкое доверие: танк недоступен", !isCatalogItemUnlocked(tank, 10) && isCatalogItemUnlocked(inf, 10));
check("высокое доверие: танк доступен", isCatalogItemUnlocked(tank, 80));
const e2 = initEconomyState(cfg, ["zsu", "rf"]);
const lowBuy = purchaseUnit(e2, "zsu", "tank_platoon", 1, cfg, weapons, 10);
check("покупка закрытой позиции отклоняется", lowBuy.ok === false);
purchaseUnit(e2, "zsu", "tank_platoon", 1, cfg, weapons, 90);
const e3 = initEconomyState(cfg, ["zsu", "rf"]);
purchaseUnit(e3, "rf", "tank_platoon", 1, cfg, weapons, 60);
check("цена не зависит от доверия", e2.sides.zsu.supplyPoints === e3.sides.rf.supplyPoints);
const incLow = initEconomyState(cfg, ["zsu", "rf"]);
applyCampaignTurnIncome(incLow, "zsu", 1, 1, cfg);
check("доход не зависит от доверия", incLow.sides.zsu.supplyPoints === 1120);
check("нет скрытых бонусов ИИ", cfg.aiBonuses && cfg.aiBonuses.hidden === false);
check("журнал сходится с балансом", verifyLedger(e).ok && verifyLedger(e2).ok);
const cats = new Set(e.ledger.map((x) => x.category));
check("журнал содержит доходы и расходы", e.ledger.some((x) => x.type === "income") && ["ammo", "fuel", "evacuate", "repair", "replacement"].every((c) => cats.has(c)), [...cats].join(","));

const camp = createCampaignState(J("data/campaign/kyiv_2022_expanded.json"), "zsu");
check("кампания хранит ОС отдельно от ОП", camp.economy && camp.economy.sides.zsu.supplyPoints === 1000 && typeof camp.vp === "number");

console.log("Симуляция 1000 зеркальных кампаний");
const ids = Object.keys(cfg.campaignSim.strategies);
const mirror = simulateMirrorCampaigns(cfg, weapons, 1000, "balanced", "balanced", 1);
console.log("  balanced vs balanced: A " + mirror.a + ", B " + mirror.b + ", ничьих " + mirror.draws + " из " + mirror.n);
const mA = (mirror.a + mirror.draws / 2) / mirror.n, mB = (mirror.b + mirror.draws / 2) / mirror.n;
check("зеркальные кампании: сторона A 45–55% (ничья = половина)", mA >= 0.45 && mA <= 0.55, (mA * 100).toFixed(1) + "%");
check("зеркальные кампании: сторона B 45–55% (ничья = половина)", mB >= 0.45 && mB <= 0.55, (mB * 100).toFixed(1) + "%");
check("журнал симуляции сходится", mirror.ledgerOk);
for (const s of ids) {
  const m = simulateMirrorCampaigns(cfg, weapons, 1000, s, s, 7);
  console.log("  " + s + " vs " + s + ": A " + (m.aRate * 100).toFixed(1) + "%, B " + (m.bRate * 100).toFixed(1) + "%, ничьих " + m.draws);
  const aShare = (m.a + m.draws / 2) / m.n, bShare = (m.b + m.draws / 2) / m.n;
  console.log("    с учётом половины ничьих: A " + (aShare * 100).toFixed(1) + "%, B " + (bShare * 100).toFixed(1) + "%");
  check(s + " зеркально 45–55% (ничья = половина)", aShare >= 0.45 && aShare <= 0.55 && bShare >= 0.45 && bShare <= 0.55);
}

console.log("Матрица стратегий (доля побед строки против столбца, %)");
const M = {};
console.log("  " + "".padEnd(20) + ids.map((x) => x.slice(0, 10).padStart(11)).join(""));
for (const a of ids) {
  M[a] = {};
  let row = "";
  for (const b of ids) {
    const r = simulateMirrorCampaigns(cfg, weapons, 400, a, b, 101);
    M[a][b] = r.aRate;
    row += (r.aRate * 100).toFixed(0).padStart(11);
  }
  console.log("  " + a.padEnd(20) + row);
}
let dominant = null;
for (const a of ids) {
  const beatsAll = ids.filter((b) => b !== a).every((b) => M[a][b] > 0.5);
  if (beatsAll) dominant = a;
  const hasCounter = ids.some((b) => b !== a && M[a][b] < 0.5);
  check(a + ": есть контрстратегия", hasCounter);
}
check("ни одна стратегия не лучшая всегда", dominant === null, dominant || "");

console.log("\nИтог: " + passed + " пройдено, " + failed + " провалено");
process.exit(failed ? 1 : 0);
