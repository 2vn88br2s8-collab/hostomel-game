import { drawOrder140Unit, drawOrder140Soldier, setSymbolReadyCallback } from "./order140_bridge.js";
import { initMainMenu } from "./main_menu.js";
import { loadCampaignState } from "../engine/campaign.js";
import { initCampaignScreen } from "./campaign_screen.js";
import { initMdmpScreen } from "./mdmp_screen.js";
import { createTutorialCoach } from "./tutorial_coach.js";
import { renderJfsPanel, drawFireSupportOverlay, renderCausalLog, renderAarModal } from "./jfs_aar_ui.js";
import { createRadialMenu } from "./radial_menu.js";
import { hexDistM } from "../engine/hex.js";
// ui/app.js — связывает карту OpenTopoMap, движок (engine/) и панели.
// Интерфейс не содержит игровых правил: приказы, достижимость, выполнение хода, столкновения и победа — в движке.

import { createGame } from "../engine/index.js";
import { createIstarLayer } from "./istar_layer.js";
import { createIstarEditor } from "./istar_editor.js";
import * as istarTasks from "../engine/istar_tasks.js";
import { createIstarMatrix, addZone, addTask } from "../engine/istar_tasks.js";
import { createMap, drawEngineeringOverlay, COLS, ROWS } from "./map.js";
import { createGeo25dView } from "./geo25d_view.js";
import { hexAzimuth, hexDistTiles, squareToHex } from "../engine/hex.js";
import { createOrders, ORDER_RU } from "./orders.js";
import { $, GROUND_RU, SIDE_RU, clockFor, showWeather, cellInfoHtml, unitCardHtml, drawCardSymbol, fireBreakdownHtml, stateRu, explainHtml, flash, detectionHtml } from "./panels.js";

const LS_KEY = "hostomel-save-v1";

const FIRE_REASON_RU = { outOfRange: "цель вне дальности оружия", losBlocked: "линия огня перекрыта", noWeapon: "нет подходящего оружия", notDetected: "цель не обнаружена", noTarget: "нет цели" };
const ui = {
  data: null, game: null, orders: null, map: null,
  selected: null,
  hover: null, hoverShift: false,
  showUnits: true,
  weatherTurn: 1,
  anim: null,          // { pos: Map(id -> [fx, fy]) }
  animating: false,
  lastTurnLog: [],
  causalLogTag: "all",
  jfsOpen: false,
  jfsEffectId: null,
  jfsFireMode: "planned",
  initialBattleSnapshot: null,
  viewSide: null,
  pausedViewSide: null,
  menuCtrl: null,
  detTarget: null,
  ground: "dry",
};

async function loadJson(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(path + ": HTTP " + r.status);
  return r.json();
}

async function loadCampaignAndPlanningData() {
  const fetchJson = async (p) => {
    try { const r = await fetch(p); return r.ok ? await r.json() : null; } catch (_) { return null; }
  };
  const [expandedCamp, fallbackCamp, scenariosIndex, mdmp, checklists, tlp] = await Promise.all([
    fetchJson("data/campaign/kyiv_2022_expanded.json"),
    fetchJson("data/campaign/kyiv_2022_test.json"),
    fetchJson("data/scenarios/index.json"),
    fetchJson("data/planning/mdmp_simplified.json"),
    fetchJson("data/planning/checklists.json"),
    fetchJson("data/planning/tlp_steps.json"),
  ]);
  const campaignData = expandedCamp || fallbackCamp;
  return { campaignData, scenariosIndex, planningData: { mdmp, checklists, tlp } };
}

function estimateBattleStatsForReport() {
  try {
    const s = ui.game ? ui.game.viewFor(ui.viewSide || "zsu") : null;
    if (!s || !s.units) return { casualtiesPct: 12, suggestedResult: "victory" };
    const own = s.units.filter((u) => u.side === (ui.viewSide || "zsu"));
    const totalMax = own.reduce((a, u) => a + (u.maxPersonnel || u.personnel || 10), 0) || 1;
    const totalCur = own.reduce((a, u) => a + (u.personnel || 0), 0);
    const casualtiesPct = Math.max(0, Math.min(100, Math.round((1 - totalCur / totalMax) * 100)));
    const suggestedResult = s.winner === (ui.viewSide || "zsu") ? "victory" : s.winner ? "defeat" : "victory";
    return { casualtiesPct, suggestedResult };
  } catch (_) {
    return { casualtiesPct: 12, suggestedResult: "victory" };
  }
}

function applyMdmpBattleContext(mdmpContext) {
  ui.mdmpContext = mdmpContext || null;
  const banner = $("mdmpBattleBanner");
  const repBtn = $("btnCampaignReport");
  if (!mdmpContext) {
    if (banner) { banner.classList.remove("show"); banner.textContent = ""; }
    if (repBtn) repBtn.style.display = "none";
    return;
  }
  if (banner) {
    const depthTxt = mdmpContext.planningDepth === "detailed"
      ? "Детальный план (+1 ход подготовки, +15% мораль/огонь)"
      : "Быстрый план (старт сразу)";
    const attTxt = mdmpContext.selectedAttachments?.length
      ? " · Придано: " + mdmpContext.selectedAttachments.map((a) => a.role).join(", ")
      : "";
    banner.innerHTML = `<b>MDMP · ${mdmpContext.sectorName}</b> (${mdmpContext.coaCode})<br>${depthTxt} · ОВгП: ${mdmpContext.fireSupportRequests}${attTxt}`;
    banner.classList.add("show");
  }
  if (repBtn) repBtn.style.display = "inline-block";

  // Квота ОВгП из доверия кампании / MDMP
  const jfsQuota = mdmpContext.trustTier && typeof mdmpContext.trustTier.fireRequests === "number"
    ? mdmpContext.trustTier.fireRequests
    : (typeof mdmpContext.fireSupportRequests === "number" ? mdmpContext.fireSupportRequests : null);
  if (jfsQuota !== null && ui.game && ui.game.setFireSupportQuota) {
    ui.game.setFireSupportQuota(ui.viewSide || "zsu", jfsQuota);
  }

  // Мягко применяем carryOver и бонус планирования к отрядам игрока в текущем состоянии движка
  try {
    const rawState = ui.game && ui.game._state ? ui.game._state : null;
    if (rawState && Array.isArray(rawState.units)) {
      const side = ui.viewSide || "zsu";
      const co = mdmpContext.carryOver || {};
      if (mdmpContext.startTurnDelay > 0 && rawState.turn === 1) {
        rawState.turn = 1 + mdmpContext.startTurnDelay;
      }
      for (const u of rawState.units) {
        if (u.side !== side) continue;
        if (u.condition && typeof co.fatigue === "number") {
          u.condition.fatigue = Math.max(u.condition.fatigue || 0, Math.round(co.fatigue * 0.6));
        }
        if (typeof u.morale === "number" && mdmpContext.moraleStabilityBonus > 0) {
          u.morale = Math.min(100, Math.round(u.morale * (1 + mdmpContext.moraleStabilityBonus)));
        }
      }
    }
  } catch (_) {}
}

async function loadData() {
  const scenario = await loadJson("data/scenario.json");
  const [map, terrain, rules, cells, unitTypes, weather, weapons, jfsRules] = await Promise.all([
    loadJson(scenario.map || "data/map.json"),
    loadJson(scenario.terrain || "data/terrain.json"),
    loadJson(scenario.rules || "data/rules.json"),
    loadJson(scenario.cells || "data/cells.json"),
    loadJson(scenario.unitTypes || "data/unit_types.json"),
    loadJson(scenario.weatherFile || "data/weather.json"),
    loadJson(scenario.weapons || "data/weapons.json"),
    loadJson("data/fire_support/jfs_rules.json").catch(() => null),
  ]);
  let economy = null;
  try { economy = await loadJson("data/economy.json"); } catch (_) { economy = null; }
  let istar = null;
  try { istar = await loadJson("data/istar.json"); } catch (_) { istar = null; }
  let istarTemplate = null;
  try { istarTemplate = await loadJson("data/planning/istar_tasks_template.json"); } catch (_) { istarTemplate = null; }
  return { map, terrain, rules, cells, unitTypes, scenario, weather, weapons, jfsRules, economy, istar, istarTemplate };
}

const VICTORY_MODE_LABELS = {
  historical: "Исторический (несимметричный)",
  annihilation: "Уничтожение",
  capture: "Захват",
};
function readVictoryModeFromUrl() {
  try {
    const m = new URLSearchParams(window.location.search).get("mode");
    if (m === "annihilation" || m === "capture" || m === "historical") return m;
  } catch (_) {}
  return null;
}
ui.victoryMode = readVictoryModeFromUrl() || "historical";

function readSeedFromUrl() {
  try {
    const raw = new URLSearchParams(window.location.search).get("seed");
    if (raw != null && /^\d+$/.test(raw.trim())) {
      const n = Number(raw.trim());
      if (Number.isSafeInteger(n) && n > 0) return n >>> 0;
    }
  } catch (_) {}
  return null;
}

function generateBattleSeed() {
  const urlSeed = readSeedFromUrl();
  if (urlSeed != null) return urlSeed;
  try {
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return (buf[0] % 999999999) + 1;
    }
  } catch (_) {}
  return Math.floor(Math.random() * 999999999) + 1;
}

function activeScenarioTitle() {
  const sc = ui.data && ui.data.scenario;
  return (sc && (sc.title || sc.name || sc.shortTitle)) || "Сценарий";
}

function activeScenarioShortTitle() {
  const sc = ui.data && ui.data.scenario;
  return (sc && (sc.shortTitle || sc.title || sc.name)) || "Сценарий";
}

function newGame(opts = {}) {
  const seed = (opts && typeof opts.seed === "number" && Number.isFinite(opts.seed))
    ? (Math.floor(opts.seed) >>> 0)
    : generateBattleSeed();
  ui.battleSeed = seed;
  ui.game = createGame(ui.data, { seed, victoryMode: ui.victoryMode || "historical" });
  ui.orders = createOrders(ui.game, () => V());
}

// Интерфейс читает только вид стороны viewFor(side): в полном состоянии движка есть
// необнаруженные противники. ui.viewSide — сторона, чей вид сейчас показывается.
const V = () => ui.game.viewFor(ui.viewSide || "rf");
const view = V;
function orderOf(v, id) {
  const vo = (v && v.orders) || {};
  const sideMap = vo[v.side];
  if (sideMap && typeof sideMap === "object" && !sideMap.type && !sideMap.unitId) return sideMap[id] || null;
  return vo[id] || null;
}
const isOwn = (v, u) => !!u && u.side === v.side;
const clock = (turn) => clockFor(turn, ui.data.scenario.startLocalTime || "11:00", ui.data.scenario.turnMinutes || 12);

// ---------------- отрисовка ----------------
function reachColor(cost, covert) {
  const c = Math.min(1, Math.max(0, cost));
  // ближние клетки насыщеннее, дальние бледнее; цвет отличается от жёлтого фона карты
  const a = 0.62 - 0.34 * c;
  if (covert) return "rgba(120,60,200," + a.toFixed(3) + ")";
  const r = Math.round(20 + 230 * c), g = Math.round(150 - 40 * c), b = Math.round(190 - 170 * c);
  return "rgba(" + r + "," + g + "," + b + "," + a.toFixed(3) + ")";
}

function drawPath(ctx, start, path, color, dashed, waypoints) {
  if (!path || !path.length) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = dashed ? 2 : 3.5;
  if (dashed) ctx.setLineDash([6, 4]);
  ctx.beginPath();
  let p = ui.map.center(start[0], start[1]);
  ctx.moveTo(p[0], p[1]);
  for (const [x, y] of path) { p = ui.map.center(x, y); ctx.lineTo(p[0], p[1]); }
  ctx.stroke();
  ctx.setLineDash([]);
  const last = ui.map.center(path[path.length - 1][0], path[path.length - 1][1]);
  ctx.fillStyle = color;
  ctx.fillRect(last[0] - 4, last[1] - 4, 8, 8);
  for (const [x, y] of waypoints || []) {
    const q = ui.map.center(x, y);
    ctx.beginPath(); ctx.arc(q[0], q[1], 5, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff"; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke();
  }
  ctx.restore();
}

const LIGHT_RU = { day: "день", twilight: "сумерки", night: "ночь" };

const MAP_CELLS = COLS * ROWS;

/**
 * Видимые клетки стороны из движка, как множество индексов y*160+x.
 * Поддерживаются: [[x, y], ...]; список индексов; типизированный массив индексов;
 * маска из 19200 значений 0/1; битовая маска (Uint8Array на 2400 байт или Uint32Array на 600 слов).
 * Источник: viewFor(side).visibleCells, иначе game.visibleCellsFor(side). null — движок их не отдаёт.
 */
function visibleCellSet(v) {
  let src = v ? v.visibleCells : null;
  if (src == null && ui.game && typeof ui.game.visibleCellsFor === "function" && v && v.fogOfWar !== false) {
    try { src = ui.game.visibleCellsFor(v.side); } catch (e) { src = null; }
  }
  if (src == null || typeof src === "function" || typeof src.length !== "number") return null;
  const set = new Set();
  const n = src.length;
  if (Array.isArray(src) && n && Array.isArray(src[0])) {
    for (const c of src) set.add(c[1] * COLS + c[0]);
    return set;
  }
  if (n === MAP_CELLS) {
    let ones = true;
    for (let i = 0; i < n; i++) if (src[i] > 1) { ones = false; break; }
    if (ones) { for (let i = 0; i < n; i++) if (src[i]) set.add(i); return set; }
  }
  if (src instanceof Uint32Array && n === MAP_CELLS / 32) {
    for (let i = 0; i < MAP_CELLS; i++) if ((src[i >> 5] >>> (i & 31)) & 1) set.add(i);
    return set;
  }
  if ((src instanceof Uint8Array || src instanceof Uint8ClampedArray) && n === MAP_CELLS / 8) {
    for (let i = 0; i < MAP_CELLS; i++) if ((src[i >> 3] >> (i & 7)) & 1) set.add(i);
    return set;
  }
  for (const i of src) {
    if (Array.isArray(i)) set.add(i[1] * COLS + i[0]);
    else if (typeof i === "number" && i >= 0 && i < MAP_CELLS) set.add(i);
  }
  return set;
}

function visibleMask(v) {
  const m = v.visibleMask;
  if (m && typeof m.length === "number" && m.length === MAP_CELLS) return m;
  if (ui.game && typeof ui.game.visibleCellsMaskFor === "function") {
    try {
      const m2 = ui.game.visibleCellsMaskFor(v.side);
      if (m2 && m2.length === MAP_CELLS) return m2;
    } catch (e) { /* нет функции */ }
  }
  return null;
}

function drawFogMask(ctx, mask) {
  ctx.save();
  ctx.fillStyle = "rgba(15, 20, 30, 0.42)";
  ctx.beginPath();
  ui.map.forEachVisible((c, r) => {
    if (mask[r * COLS + c]) return;
    ui.map.traceHex(ctx, c, r, 1.02);
  });
  ctx.fill();
  ctx.restore();
}

function drawFog(ctx, vis) {
  ctx.save();
  ctx.fillStyle = "rgba(15, 20, 30, 0.42)";
  ctx.beginPath();
  ui.map.forEachVisible((c, r) => {
    if (vis.has(r * COLS + c)) return;
    ui.map.traceHex(ctx, c, r, 1.02);
  });
  ctx.fill();
  ctx.restore();
}

function drawRunway(ctx) {
  const rw = ui.data && ui.data.map && ui.data.map.runwayCells;
  if (!rw || !rw.length) return;
  ctx.save();
  ctx.fillStyle = "rgba(255, 215, 60, 0.14)";
  ctx.strokeStyle = "rgba(220, 165, 20, 0.55)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < rw.length; i++) ui.map.traceHex(ctx, rw[i][0], rw[i][1], 1);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// азимут: 0° — север, по часовой; угол canvas: 0 — восток, по часовой
const canvasAngle = (azDeg) => (azDeg - 90) * Math.PI / 180;

function drawWedge(ctx, u, azimuth, width, radiusCells, fill, stroke) {
  const [cx, cy] = ui.map.center(u.x, u.y);
  const [cw] = ui.map.cellSize();
  const R = Math.max(1, radiusCells) * cw;
  ctx.save();
  ctx.beginPath();
  if (width >= 360) ctx.arc(cx, cy, R, 0, Math.PI * 2);
  else {
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, R, canvasAngle(azimuth - width / 2), canvasAngle(azimuth + width / 2));
    ctx.closePath();
  }
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  const a = canvasAngle(azimuth);
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
  ctx.setLineDash([4, 3]);
  ctx.stroke();
  ctx.restore();
}

// радиус показа сектора — обзор отряда (sight); фактическая дальность зависит от погоды, света и сектора
const sectorRadiusCells = (u) => u.sight || 10;

function drawSightCircles(ctx, v) {
  const [cw] = ui.map.cellSize();
  ctx.save();
  for (const u of v.units) {
    if (u.side !== v.side || u.alive === false) continue;
    const [cx, cy] = ui.map.center(u.x, u.y);
    if (u.sector) drawWedge(ctx, u, u.sector.azimuth, u.sector.width, sectorRadiusCells(u), "rgba(255,255,255,0.10)", "rgba(20,20,20,0.55)");
    ctx.beginPath();
    ctx.arc(cx, cy, sectorRadiusCells(u) * cw, 0, Math.PI * 2);
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = "rgba(20,20,20,0.6)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

function drawSector(ctx, u) {
  const sec = u.sector;
  drawWedge(ctx, u, sec.azimuth, sec.width, sectorRadiusCells(u), "rgba(255,255,255,0.16)", "rgba(20,20,20,0.75)");
}

function drawObserveOrder(ctx, u, o) {
  drawWedge(ctx, u, o.azimuth, o.width, sectorRadiusCells(u), "rgba(40,120,220,0.18)", "rgba(20,70,160,0.9)");
}

function drawObservePreview(ctx, u, hover) {
  if (hover[0] === u.x && hover[1] === u.y) return;
  const az = hexAzimuth(u.x, u.y, hover[0], hover[1]);
  const w = ui.orders.observeWidth || (ui.visParams && ui.visParams.observeWidthDeg) || 60;
  drawWedge(ctx, u, az, w, sectorRadiusCells(u), "rgba(40,120,220,0.10)", "rgba(20,70,160,0.6)");
}

function drawMarkers(ctx, markers) {
  if (!ui.showUnits) return;
  const size = window.VectorSymbols ? VectorSymbols.sizeForZoom(ui.map.zoom) : Math.max(24, Math.min(48, (ui.map.zoom - 11) * 9));
  for (const m of markers) {
    const [px, py] = ui.map.center(m.x, m.y);
    ctx.save();
    ctx.globalAlpha = 0.45;
    drawOrder140Unit(ctx, px, py, m, size);
    ctx.restore();
    const [, ch] = ui.map.cellSize();
    const p1 = [px, py + ch * 0.5];
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = "rgba(60,60,60,0.8)";
    ui.map.strokeHex(ctx, m.x, m.y, 1);
    ctx.setLineDash([]);
    ctx.font = "bold 11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    const label = "−" + m.contactAge + " ход";
    ctx.strokeText(label, px, p1[1] + 11);
    ctx.fillStyle = "#222";
    ctx.fillText(label, px, p1[1] + 11);
    ctx.restore();
  }
}

function drawWithdrawPoint(ctx, u, to) {
  const a = ui.map.center(u.x, u.y), b = ui.map.center(to[0], to[1]);
  ctx.save();
  ctx.strokeStyle = "rgba(60,60,160,0.8)"; ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
  ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath(); ctx.arc(b[0], b[1], 6, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

function drawFireLine(ctx, u, target, v, pending) {
  let tx, ty;
  if (target.unitId) {
    const t = v.units.find((q) => q.id === target.unitId && q.contact === "detected");
    if (!t) return; // цель больше не видна стороне — линию не рисуем
    tx = t.x; ty = t.y;
  } else { tx = target.x; ty = target.y; }
  if (tx === undefined) return;
  const a = ui.map.center(u.x, u.y), b = ui.map.center(tx, ty);
  ctx.save();
  ctx.strokeStyle = pending ? "rgba(200,40,30,0.7)" : "rgba(200,40,30,0.95)";
  ctx.lineWidth = 2;
  if (pending) ctx.setLineDash([6, 4]);
  ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath(); ctx.arc(b[0], b[1], 9, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

/** Сдержанные отметки состояния на своих отрядах: подавлен, отходит, небоеспособен. */
function drawStateMark(ctx, u, px, py, size) {
  const code = u.moraleStateCode || null;
  if (!code || code === "steady") return;
  const r = Math.max(4, size * 0.16);
  const x = px + size * 0.55, y = py - size * 0.42;
  ctx.save();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = "#333";
  ctx.fillStyle = "#f4f4ee";
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = "#222"; ctx.lineWidth = 1.6;
  ctx.beginPath();
  if (code === "suppressed") { ctx.moveTo(x - r * 0.55, y); ctx.lineTo(x + r * 0.55, y); }
  else if (code === "withdrawing") { ctx.moveTo(x + r * 0.5, y - r * 0.5); ctx.lineTo(x - r * 0.4, y); ctx.lineTo(x + r * 0.5, y + r * 0.5); }
  else if (code === "incapable") { ctx.moveTo(x - r * 0.5, y - r * 0.5); ctx.lineTo(x + r * 0.5, y + r * 0.5); ctx.moveTo(x + r * 0.5, y - r * 0.5); ctx.lineTo(x - r * 0.5, y + r * 0.5); }
  ctx.stroke();
  ctx.restore();
}

function drawOverlay(ctx) {
  if (!ui.game) return;
  const v = V();
  // S2-1: в hotseat движок после выполнения ставит фазу handover, но пока идёт анимация,
  // рисуется вид стороны, планировавшей последней; экран передачи — только после анимации
  if (!ui.viewSide || v.phase === "menu" || (v.phase === "handover" && !ui.animating)) {
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#12150e"; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
    return;
  }
  const s = v;
  const plan = s.phase === "plan" && !ui.animating;
  const sel = ui.orders.selectedId ? v.units.find((u) => u.id === ui.orders.selectedId) : null;
  const own = sel && ui.orders.canCommand(sel);

  // туман войны: затемнить клетки, которые сторона не видит. Основной источник —
  // viewFor(side).visibleMask (Uint8Array 160×120, индекс y*160+x, 1 — видна).
  // Запасные: visibleCellsMaskFor(side), visibleCells. Если движок их не отдаёт, линию видимости в интерфейсе не считаем: рисуем только секторы
  // и круги обзора своих отрядов.
  drawRunway(ctx);
  const mask = v.fogOfWar ? visibleMask(v) : null;
  const visSet = v.fogOfWar && !mask ? visibleCellSet(v) : null;
  if (mask) drawFogMask(ctx, mask);
  else if (visSet) drawFog(ctx, visSet);
  else if (v.fogOfWar) drawSightCircles(ctx, v);

  // сектор наблюдения выбранного своего отряда
  if (sel && isOwn(v, sel) && sel.sector) drawSector(ctx, sel);

  // достижимая область, оттенок по расходу хода
  if (plan && own && ["move", "covertMove"].includes(ui.orders.orderType) && !ui.orders.pickingWithdraw) {
    const r = ui.orders.reachableForSelection(ui.hoverShift);
    if (r) {
      const covert = ui.orders.orderType === "covertMove";
      for (const c of r.cells) {
        ctx.fillStyle = reachColor(c.cost, covert);
        ui.map.fillHex(ctx, c.x, c.y, 1.02);
      }
    }
  }

  // подтверждённые приказы планирующей стороны
  if (plan && s.planningSide) {
    for (const u of v.units) {
      if (u.side !== s.planningSide || !u.alive) continue;
      // viewFor этапа 2 отдаёт только приказы своей стороны: orders[unitId]; прежний вид — orders[side][unitId]
      const o = orderOf(v, u.id);
      if (o && o.type === "observe") { drawObserveOrder(ctx, u, o); continue; }
      if (!o || !o.path || !o.path.length) continue;
      if (ui.orders.pending && ui.orders.pending.unitId === u.id) continue;
      drawPath(ctx, [u.x, u.y], o.path, o.type === "covertMove" ? "#8a4fd0" : "#e0a800", false, ui.orders.waypointsOf(u.id));
    }
  }

  // этап 3: секторы «Огонь по условию» своих отрядов и точки отхода при контакте
  if (plan && s.planningSide) {
    for (const u of v.units) {
      if (u.side !== s.planningSide || !u.alive) continue;
      const fp = ui.orders.standingOf(u.id);
      if (fp && fp.sector) drawWedge(ctx, u, fp.sector.azimuth, fp.sector.width, fp.rangeTiles, "rgba(210,60,40,0.13)", "rgba(170,40,30,0.85)");
      const o = orderOf(v, u.id);
      if (o && o.onContact && o.onContact.action === "withdraw" && o.onContact.to) drawWithdrawPoint(ctx, u, o.onContact.to);
      if (o && o.type === "fire" && o.target) drawFireLine(ctx, u, o.target, v);
    }
  }

  drawEngineeringOverlay(ctx, ui.map, v);
  drawFireSupportOverlay(ctx, ui.map, v, ui.hover, ui.jfsEffectId);
  drawUnits(ctx, v.units, sel);
  drawMarkers(ctx, v.contacts || []);

  // неподтверждённый предпросмотр
  if (plan && own && ui.orders.pending && ui.orders.pending.unitId === sel.id) {
    const p = ui.orders.pending;
    drawPath(ctx, [sel.x, sel.y], p.path, "#ffffff", true, p.waypoints);
  } else if (plan && own && ui.hover && ui.orders.orderType === "observe") {
    drawObservePreview(ctx, sel, ui.hover);
  } else if (plan && own && ui.hover && ui.orders.orderType !== "hold" && !ui.orders.pending) {
    const pv = ui.orders.preview(ui.hover[0], ui.hover[1], ui.hoverShift);
    if (pv && pv.ok) drawPath(ctx, [sel.x, sel.y], pv.path, "rgba(255,255,255,.9)", true, pv.waypoints);
  }

  // этап 3: предпросмотр сектора «Огонь по условию»
  if (plan && own && ui.hover && ui.orders.orderType === "firePrep" && !(ui.hover[0] === sel.x && ui.hover[1] === sel.y)) {
    const az = hexAzimuth(sel.x, sel.y, ui.hover[0], ui.hover[1]);
    const rng = ui.orders.prepRange || Math.max(1, Math.round(hexDistTiles(sel.x, sel.y, ui.hover[0], ui.hover[1])));
    drawWedge(ctx, sel, az, ui.orders.prepWidth, rng, "rgba(210,60,40,0.08)", "rgba(170,40,30,0.6)");
  }
  // этап 3: неподтверждённая цель огня
  if (plan && own && ui.orders.pendingFire && ui.orders.pendingFire.unitId === sel.id) drawFireLine(ctx, sel, ui.orders.pendingFire.target, v, true);

  // Этап 1 ISTAR: доставленные контакты своей стороны (форма значка = уровень), круги ошибки, зоны NAI/TAI.
  if (ui.istarLayer && ui.istarVisible !== false) {
    const dc = Array.isArray(s.deliveredContacts) ? s.deliveredContacts : [];
    const side = s.side || ui.viewSide;
    ui.istarLayer.setContacts(dc);
    ui.istarLayer.setZones(istarZonesForSide(side, s));
    ui.istarLayer.render(ctx, { map: ui.map });
  }

  // курсор
  if (ui.hover) {
    ctx.strokeStyle = "rgba(0,0,0,.75)"; ctx.lineWidth = 1.8;
    ui.map.strokeHex(ctx, ui.hover[0], ui.hover[1], 1);
  }
}

function drawUnits(ctx, units, sel) {
  if (!ui.showUnits) return;
  const size = window.VectorSymbols ? VectorSymbols.sizeForZoom(ui.map.zoom) : Math.max(24, Math.min(48, (ui.map.zoom - 11) * 9));
  const vs = V();
  const stacks = new Map();
  for (const u of units) {
    const pos = (ui.anim && ui.anim.get(u.id)) || [u.x, u.y];
    const k = Math.round(pos[0]) + "," + Math.round(pos[1]);
    if (!stacks.has(k)) stacks.set(k, []);
    stacks.get(k).push(u);
  }
  for (const u of units) {
    const pos = (ui.anim && ui.anim.get(u.id)) || [u.x, u.y];
    const k = Math.round(pos[0]) + "," + Math.round(pos[1]);
    const grp = stacks.get(k) || [u];
    const gi = grp.indexOf(u);
    let [px, py] = ui.map.centerF(pos[0], pos[1]);
    if (grp.length > 1) {
      const ang = (gi / grp.length) * Math.PI * 2 - Math.PI / 2;
      const rad = Math.max(8, size * 0.24);
      px += Math.cos(ang) * rad;
      py += Math.sin(ang) * rad;
    }
    if (px < -80 || py < -80 || px > ctx.canvas.width + 80 || py > ctx.canvas.height + 80) continue;
    if (sel && u.id === sel.id) {
      ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 3;
      ui.map.strokeHex(ctx, u.x, u.y, 1.04);
      ctx.strokeStyle = "#000000"; ctx.lineWidth = 1.2;
      ui.map.strokeHex(ctx, u.x, u.y, 1.10);
    }
    const out = u.alive === false;
    if (out) ctx.save(), ctx.globalAlpha = 0.4;
    const isSingle = u.splitRole === "single" || (u.composition && u.composition.personnel && u.composition.personnel.current === 1);
    if (isSingle && u.weaponIcon) {
      drawOrder140Soldier(ctx, px, py, u.weaponIcon, u.side, size);
    } else {
      drawOrder140Unit(ctx, px, py, u, grp.length > 1 ? size * 0.8 : size);
    }
    if (out) ctx.restore();
    if (u.side === vs.side) drawStateMark(ctx, u, px, py, size);
    if (grp.length > 1 && gi === grp.length - 1) {
      const [cx, cy] = ui.map.centerF(pos[0], pos[1]);
      ctx.save();
      ctx.fillStyle = "rgba(15,23,42,0.88)";
      ctx.beginPath();
      ctx.arc(cx + size * 0.42, cy - size * 0.34, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 10px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("×" + grp.length, cx + size * 0.42, cy - size * 0.34);
      ctx.restore();
    }
  }
}


// ---------------- 2-кольцевое радиальное меню и тактический HUD ----------------
function getUnitScreenPos(u) {
  if (!u) return [window.innerWidth / 2, window.innerHeight / 2];
  if (ui.viewMode === "25d" && ui.geo25d && typeof ui.geo25d.hexToScreen === "function") {
    const pt = ui.geo25d.hexToScreen(u.x, u.y);
    if (pt && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) return pt;
  }
  if (ui.map) {
    const pt = ui.map.center(u.x, u.y);
    const rect = $("map") ? $("map").getBoundingClientRect() : { left: 0, top: 0 };
    return [rect.left + pt[0], rect.top + pt[1]];
  }
  return [window.innerWidth / 2, window.innerHeight / 2];
}

function setRadialPrompt(text) {
  ui.radialPrompt = text || null;
  const pill = $("radialPromptPill");
  const txt = $("radialPromptText");
  if (!pill || !txt) return;
  if (ui.radialPrompt) {
    txt.textContent = ui.radialPrompt;
    pill.classList.add("open");
  } else {
    pill.classList.remove("open");
  }
}

function closeTacPopovers() {
  if ($("tacLayersRail")) $("tacLayersRail").classList.remove("open");
  if ($("tacDockLayers")) $("tacDockLayers").classList.remove("active");
  if ($("tacUnitDrawer")) {
    $("tacUnitDrawer").classList.remove("open");
    $("tacUnitDrawer").setAttribute("aria-hidden", "true");
  }
  if ($("tacDockUnits")) $("tacDockUnits").classList.remove("active");
}

function openUnitInfoDrawer(u) {
  const dr = $("tacUnitDrawer");
  if (!dr || !u) return;
  closeTacPopovers();
  const pers = u.composition?.personnel?.current ?? u.health ?? 0;
  const maxP = u.composition?.personnel?.authorized ?? u.maxHealth ?? pers;
  const vehs = (u.composition?.equipment || []).filter((e) => (e.present || 0) > 0).map((e) => `${e.name || e.id}: ${e.present}`).join(", ") || "нет";
  const ord = ui.orders.currentOrder(u.id);
  const ordTxt = ord ? (ORDER_RU[ord.type] || ord.type) : "нет приказа";
  const fuel = u.supply && u.supply.fuelPct != null ? Math.round(u.supply.fuelPct) + "%" : "—";
  const lw = u.lightWounded ? ` (легкоран.: ${u.lightWounded})` : "";
  dr.innerHTML = `
    <div class="tac-drawer-head">
      <span>${u.name || u.id}</span>
      <button class="tac-drawer-close" type="button" id="tacDrawerClose">✕</button>
    </div>
    <div class="tac-info-grid">
      <div><span class="tac-info-k">Личный состав</span><b>${pers}/${maxP}${lw}</b></div>
      <div><span class="tac-info-k">Техника</span><b>${vehs}</b></div>
      <div><span class="tac-info-k">Мораль / Подавление</span><b>${Math.round(u.morale ?? 100)}% / ${Math.round(u.suppression ?? 0)}%</b></div>
      <div><span class="tac-info-k">Топливо / Позиция</span><b>${fuel} · [${u.x},${u.y}]</b></div>
      <div style="grid-column:1/-1"><span class="tac-info-k">Текущий приказ</span><b>${ordTxt}</b></div>
    </div>
  `;
  dr.classList.add("open");
  dr.setAttribute("aria-hidden", "false");
  const cl = $("tacDrawerClose");
  if (cl) cl.onclick = () => closeTacPopovers();
}

function openUnitListDrawer() {
  const dr = $("tacUnitDrawer");
  if (!dr) return;
  const already = dr.classList.contains("open") && dr.dataset.mode === "list";
  closeTacPopovers();
  if (already) return;
  const s = V();
  const side = s.planningSide || ui.viewSide;
  const ownUnits = (s.units || []).filter((u) => u.alive !== false && u.side === side);
  dr.dataset.mode = "list";
  dr.innerHTML = `
    <div class="tac-drawer-head">
      <span>Свои отряды (${ownUnits.length})</span>
      <button class="tac-drawer-close" type="button" id="tacDrawerClose">✕</button>
    </div>
    ${ownUnits.map((u) => {
      const p = u.composition?.personnel?.current ?? u.health ?? 0;
      const ord = ui.orders.currentOrder(u.id);
      const oTxt = ord ? (ORDER_RU[ord.type] || ord.type) : "—";
      const isSel = ui.orders.selectedId === u.id;
      return `<div class="tac-u-row${isSel ? " sel" : ""}" data-uid="${u.id}">
        <div><b>${u.name || u.id}</b><div class="tac-u-meta">[${u.x},${u.y}] · ${p} чел. · мораль ${Math.round(u.morale ?? 100)}%</div></div>
        <span class="tac-u-meta">${oTxt}</span>
      </div>`;
    }).join("")}
  `;
  dr.classList.add("open");
  dr.setAttribute("aria-hidden", "false");
  if ($("tacDockUnits")) $("tacDockUnits").classList.add("active");
  const cl = $("tacDrawerClose");
  if (cl) cl.onclick = () => closeTacPopovers();
  dr.querySelectorAll(".tac-u-row").forEach((row) => {
    row.addEventListener("click", () => {
      const uid = row.getAttribute("data-uid");
      const u = ownUnits.find((x) => x.id === uid);
      if (!u) return;
      ui.orders.select(u.id);
      closeTacPopovers();
      if (ui.viewMode === "25d" && ui.geo25d) ui.geo25d.centerOnHex(u.x, u.y, 105);
      else if (ui.map) ui.map.centerOn(u.x, u.y);
      refresh();
      setTimeout(() => {
        const [sx, sy] = getUnitScreenPos(u);
        if (ui.radial) ui.radial.open(u, sx, sy);
      }, 40);
    });
  });
}

function handleRadialAction(item, u) {
  if (ui.tutorialCoach && item && item.id) {
    if (item.id.startsWith("maneuver_")) ui.tutorialCoach.recordEvent("order_move");
    else if (item.id === "def_dig") ui.tutorialCoach.recordEvent("order_dig");
    else if (item.id === "def_mines") ui.tutorialCoach.recordEvent("order_mine");
    else if (item.id === "def_breach") ui.tutorialCoach.recordEvent("order_breach");
    else if (item.id === "fire_target" || item.id === "fire_prep") ui.tutorialCoach.recordEvent("order_fire");
  }
  if (!item || !u) return;
  ui.orders.select(u.id);
  ui.jfsEffectId = null;
  setRadialPrompt(null);

  switch (item.id) {
    case "maneuver_fast":
      ui.orders.setOrderType("move");
      ui.orders.setCombatOnRoad(false);
      ui.orders.setOnContact("continue");
      setRadialPrompt("Выберите гекс: Манёвр (Быстро / марш)");
      break;
    case "maneuver_stealth":
      ui.orders.setOrderType("covertMove");
      ui.orders.setOnContact("halt");
      setRadialPrompt("Выберите гекс: Манёвр (Скрытно)");
      break;
    case "maneuver_contact":
      ui.orders.setOrderType("move");
      ui.orders.setCombatOnRoad(true);
      ui.orders.setOnContact("halt");
      setRadialPrompt("Выберите гекс: Манёвр (До контакта)");
      break;
    case "maneuver_assault":
      ui.orders.setOrderType("move");
      ui.orders.setCombatOnRoad(true);
      ui.orders.setOnContact("continue");
      setRadialPrompt("Выберите гекс: Манёвр (Штурм)");
      break;
    case "maneuver_withdraw":
      ui.orders.setOrderType("breakContact");
      setRadialPrompt("Выберите гекс: Отход с прикрытием");
      break;
    case "fire_target":
      ui.orders.setOrderType("fire");
      ui.radialAutoFire = true;
      setRadialPrompt("Выберите цель огня на карте");
      break;
    case "fire_prep":
      ui.orders.setOrderType("firePrep");
      setRadialPrompt("Выберите направление сектора готовности");
      break;
    case "fire_jfs":
      ui.jfsOpen = true;
      if ($("tools")) $("tools").classList.add("tac-open");
      break;
    case "fire_smoke":
      ui.jfsEffectId = "smoke";
      ui.jfsFireMode = "planned";
      setRadialPrompt("Выберите гекс для дымовой завесы");
      break;
    case "def_dig": {
      const r = ui.orders.dig();
      flash(r && r.ok ? "Приказ: окапывание позиции" : (r?.reason || "Нельзя окопаться"));
      break;
    }
    case "def_stealth": {
      ui.orders.cancelFirePrep();
      const r = ui.orders.hold();
      flash(r && r.ok ? "Приказ: держать скрытно (засада)" : (r?.reason || "Нельзя выполнить"));
      break;
    }
    case "def_combat": {
      const r = ui.orders.hold();
      ui.orders.setOrderType("firePrep");
      setRadialPrompt("Укажите направление огня при контакте (или Отмена)");
      if (!r || !r.ok) flash(r?.reason || "Нельзя выполнить");
      break;
    }
    case "def_mines": {
      const eng = ui.game.getEngineeringView ? ui.game.getEngineeringView(u.side) : null;
      const ownMine = eng && (eng.minefields || []).find((m) => m.q === u.x && m.r === u.y && m.side === u.side && m.type === "controllable");
      const r = ownMine ? ui.orders.toggleMines() : ui.orders.layMines("controllable");
      flash(r && r.ok ? (ownMine ? "Управляемое минное поле переключено" : "Приказ: установка управляемых мин") : (r?.reason || "Нельзя выполнить"));
      break;
    }
    case "def_breach": {
      const r = ui.orders.breach("manual");
      flash(r && r.ok ? "Приказ: разминирование / проход" : (r?.reason || "Нельзя выполнить"));
      break;
    }
    case "unit_front":
      ui.orders.setOrderType("observe");
      setRadialPrompt("Выберите гекс направления фронта");
      break;
    case "unit_split": {
      const res = ui.game.splitUnit ? ui.game.splitUnit(u.id, { mode: "half" }) : { ok: false, reason: "Деление недоступно" };
      if (!res.ok && ui.game.mergeUnits) {
        const mRes = ui.game.mergeUnits(u.id);
        if (mRes.ok) markImmediateAction();
        flash(mRes.ok ? "Отряд объединён" : (res.reason || "Нельзя разделить отряд"));
      } else {
        if (res.ok) markImmediateAction();
        flash(res.ok ? "Отряд разделён на 2 подгруппы" : (res.reason || "Нельзя разделить"));
      }
      break;
    }
    case "unit_info":
      openUnitInfoDrawer(u);
      break;
    case "unit_cancel":
      ui.orders.cancel();
      ui.orders.cancelFirePrep();
      flash("Приказ отряда отменён");
      break;
  }
  refresh();
}

function updateTacHud() {
  const s = V();
  const menu = !ui.viewSide || s.phase === "menu" || ($("menu") && $("menu").style.display !== "none");
  document.body.classList.toggle("in-battle", !menu);
  if (menu) {
    if (ui.radial) ui.radial.close(false);
    setRadialPrompt(null);
    return;
  }
  const turnShown = ui.animating && ui.animTurn ? ui.animTurn : Math.min(s.turn, s.maxTurns);
  if ($("tacTurnText")) $("tacTurnText").textContent = `Ход ${turnShown}/${s.maxTurns}`;
  if ($("tacTurnSub")) $("tacTurnSub").textContent = `${clock(turnShown)} · ${SIDE_RU[s.planningSide || ui.viewSide] || ""}`;
  if ($("tacTurnDot")) $("tacTurnDot").classList.toggle("rf", (s.planningSide || ui.viewSide) === "rf");
  if ($("tacDockEndTurn")) $("tacDockEndTurn").disabled = s.phase !== "plan" || ui.animating;
  if ($("tacZoomVal")) $("tacZoomVal").textContent = ui.viewMode === "25d" ? "2.5D" : `z${ui.map ? ui.map.zoom : 15}`;
  if ($("tacBtn25d")) $("tacBtn25d").classList.toggle("active", ui.viewMode === "25d");
  const topoOn = ui.viewMode === "25d"
    ? !!(ui.geo25d && ui.geo25d.getTopoUnderlay())
    : !!(ui.map && ui.map.showTopoUnderlay);
  if ($("tacBtnTopo")) $("tacBtnTopo").classList.toggle("active", topoOn);

  // Sync layers rail active dots
  const rail = $("tacLayersRail");
  if (rail) {
    const states = {
      units: !!ui.showUnits,
      grid: !!(ui.map && ui.map.showGrid),
      passability: !!(ui.map && ui.map.showDebug),
      topo: topoOn,
      mode25d: ui.viewMode === "25d",
      weather: !!($("weather") && $("weather").classList.contains("mobile-open")),
    };
    rail.querySelectorAll(".tac-layer-item").forEach((btn) => {
      const k = btn.getAttribute("data-layer");
      btn.classList.toggle("active", !!states[k]);
    });
  }

  // Update slim bottom-left status pill
  const pill = $("tacStatusPill");
  if (pill) {
    const sel = ui.orders && ui.orders.selectedId ? s.units.find((u) => u.id === ui.orders.selectedId) : null;
    if (sel) {
      const pers = sel.composition?.personnel?.current ?? sel.health ?? 0;
      const veh = (sel.composition?.equipment || []).reduce((a, e) => a + (e.present || 0), 0);
      const ord = ui.orders.currentOrder(sel.id);
      const ordRu = ord ? (ORDER_RU[ord.type] || ord.type) : "без приказа";
      const vehPart = veh > 0 ? ` · ${veh} т.` : "";
      pill.innerHTML = `<span class="pill-strong">${sel.name || sel.id}</span><span class="pill-sep">·</span><span>${pers} ч.${vehPart} · м.${Math.round(sel.morale ?? 100)}%</span><span class="pill-sep">·</span><span class="pill-order">${ordRu}</span>`;
    } else if (ui.hover) {
      const c = ui.map && ui.map.cell(ui.hover[0], ui.hover[1]);
      const tName = c ? (c.roadClass === "runway" ? "ВПП" : c.terrain || c.legacy || "местность") : "";
      pill.innerHTML = `<span class="pill-strong">[${ui.hover[0]}, ${ui.hover[1]}]</span><span class="pill-sep">·</span><span>${tName}</span>`;
    } else {
      pill.innerHTML = `<span class="pill-strong">${escHtml(activeScenarioShortTitle())}</span><span class="pill-sep">·</span><span>Нажмите на отряд для приказов</span>`;
    }
  }
}

// ---------------- панели ----------------
function updateHud() {
  const s = V();
  if (ui.viewSide && s.phase === "handover" && !ui.animating) {
    // экран передачи хода: в панелях не остаётся ни отрядов, ни приказов, ни журнала
    for (const id of ["unitList", "unitCard", "explainBody", "detectBody", "turnLog"]) $(id).innerHTML = "";
    $("turnLabel").textContent = "Ход " + Math.min(s.turn, s.maxTurns) + " / " + s.maxTurns + " · " + clock(Math.min(s.turn, s.maxTurns));
    $("phaseLabel").textContent = "Передача хода";
    $("endTurn").disabled = true;
    for (const id of ["btnMove", "btnCovert", "btnHold", "btnObserve", "btnCancel", "btnFire", "btnFirePrep", "btnBreakContact", "btnRest", "btnSleep", "btnSplit", "btnMerge", "btnDig", "btnLayMines", "btnToggleMines", "btnBreach"]) if ($(id)) $(id).disabled = true;
    for (const id of ["observeRow", "combatRow", "contactRow", "fireRow", "prepRow", "breakContactRow", "splitRow"]) $(id).style.display = "none";
    $("fireBreakdown").innerHTML = "";
    return;
  }
  const menu = !ui.viewSide || s.phase === "menu";
  const turnShown = ui.animating && ui.animTurn ? ui.animTurn : Math.min(s.turn, s.maxTurns);
  $("turnLabel").textContent = menu ? "Ход —" : "Ход " + turnShown + " / " + s.maxTurns + " · " + clock(turnShown);
  let phase = "";
  if (ui.animating || s.phase === "execute") phase = "Выполнение приказов…";
  else if (s.phase === "plan") phase = "Планирование: " + SIDE_RU[s.planningSide];
  else if (s.phase === "handover") phase = "Передача хода";
  else if (s.phase === "end") phase = "Бой окончен";
  else phase = "Выбор стороны";
  if (menu) phase = "Выбор стороны";
  $("phaseLabel").textContent = phase;
  updateConditions(menu ? null : s);
  $("modeLabel").textContent = s.mode === "hotseat" ? "Вдвоём на одном устройстве" : (s.mode ? "Игра за " + SIDE_RU[s.mode] + " (противник — ИИ)" : "");
  $("endTurn").disabled = s.phase !== "plan" || ui.animating;
  if ($("mTurnLabel")) $("mTurnLabel").textContent = menu ? ("FragO — " + activeScenarioShortTitle()) : "Ход " + turnShown + "/" + s.maxTurns + " · " + clock(turnShown);
  if ($("mSideLabel")) $("mSideLabel").textContent = phase;
  updateTacHud();
  if ($("mEndTurn")) $("mEndTurn").disabled = s.phase !== "plan" || ui.animating;

  const sel = ui.orders.selectedId ? s.units.find((u) => u.id === ui.orders.selectedId) : null;
  let order = sel && isOwn(s, sel) ? orderOf(s, sel.id) : null;
  const held = sel && ui.orders.isHold(sel.id);
  if (!order && held) order = { type: "hold", path: [] };
  const cardExtra = {};
  if (sel && isOwn(s, sel)) {
    cardExtra.firePrep = ui.orders.standingOf(sel.id);
    cardExtra.onContact = ui.orders.onContactOf(sel.id);
  }
  if (order && order.type === "fire" && order.target && order.target.unitId) {
    const t = s.units.find((q) => q.id === order.target.unitId);
    cardExtra.targetName = t ? t.name : null;
  }
  $("unitCard").innerHTML = unitCardHtml(sel, order, sel ? ui.map.cell(sel.x, sel.y) : null, sel && isOwn(s, sel) ? sel : null, cardExtra);
  drawCardSymbol(sel);
  if ($("sheetUnitTitle")) {
    $("sheetUnitTitle").textContent = sel ? sel.name + (sel.side ? " (" + SIDE_RU[sel.side] + ")" : "") : "Отряд не выбран · коснитесь знака";
  }
  const own = sel && ui.orders.canCommand(sel) && !ui.animating;
  for (const id of ["btnMove", "btnCovert", "btnHold", "btnObserve", "btnFire", "btnFirePrep", "btnBreakContact", "btnRest", "btnSleep", "btnDig", "btnLayMines", "btnToggleMines", "btnBreach"]) if ($(id)) $(id).disabled = !own;
  const curPers = sel && sel.composition && sel.composition.personnel ? sel.composition.personnel.current : 0;
  $("btnSplit").disabled = !own || curPers < 2;
  const sameHexParts = sel && isOwn(s, sel) ? s.units.filter((u) => u.alive && u.side === sel.side && u.x === sel.x && u.y === sel.y && (u.rootUnitId || u.id) === (sel.rootUnitId || sel.id)) : [];
  $("btnMerge").disabled = !own || sameHexParts.length < 2;
  const dropBtn = $("btnDropCargo");
  if (dropBtn && sel) dropBtn.onclick = () => { const r = ui.game.dropUnitCargo(sel.id, { auto: true }); if (r.ok) { markImmediateAction(); flash("Сброшено " + r.droppedKg + " кг"); } refresh(); };
  const selPrep = sel && isOwn(s, sel) ? ui.orders.standingOf(sel.id) : null;
  $("btnCancel").disabled = !own || (!order && !selPrep);
  const ot = ui.orders.orderType;
  $("btnFire").classList.toggle("active", ot === "fire");
  $("btnFirePrep").classList.toggle("active", ot === "firePrep" || !!selPrep);
  const moving = own && (ot === "move" || ot === "covertMove");
  $("contactRow").style.display = moving ? "block" : "none";
  if (moving && ui.orders.orderType === "covertMove") $("combatRow").style.display = "none";
  if (moving) {
    const oc = ui.orders.onContactOf(sel.id) || { action: "continue" };
    for (const r of document.querySelectorAll('input[name="onContact"]')) r.checked = r.value === oc.action;
    $("withdrawToLabel").textContent = oc.action === "withdraw" ? (oc.to ? "точка отхода " + oc.to[0] + ":" + oc.to[1] : (ui.orders.pickingWithdraw ? "щёлкните точку отхода на карте" : "")) : "";
  }
  $("fireRow").style.display = own && ot === "fire" ? "block" : "none";
  if (own && ot === "fire") {
    const pf = ui.orders.pendingFire && ui.orders.pendingFire.unitId === sel.id ? ui.orders.pendingFire : null;
    $("fireBreakdown").innerHTML = fireBreakdownHtml(pf, sel);
    $("btnFireConfirm").disabled = !(pf && pf.bd && pf.bd.ok);
    const fw = $("fireWeapon");
    if (fw) fw.onchange = (e) => { ui.orders.setFireWeapon(e.target.value); refresh(); };
  }
  $("prepRow").style.display = own && ot === "firePrep" ? "block" : "none";
  if (own && ot === "firePrep") {
    $("prepStatus").textContent = selPrep ? "Действует: сектор " + Math.round(selPrep.sector.azimuth) + "°, ширина " + Math.round(selPrep.sector.width) + "°, дальность " + selPrep.rangeTiles + " кл. Действует до отмены." : "Приказ не задан.";
    $("btnPrepCancel").disabled = !selPrep;
  }
  $("btnMove").classList.toggle("active", ui.orders.orderType === "move");
  $("btnCovert").classList.toggle("active", ui.orders.orderType === "covertMove");
  $("btnHold").classList.toggle("active", ui.orders.orderType === "hold" || !!held);
  $("btnObserve").classList.toggle("active", ui.orders.orderType === "observe");
  $("btnBreakContact").classList.toggle("active", ot === "breakContact");
  $("btnRest").classList.toggle("active", ot === "rest" || (order && order.type === "rest"));
  $("btnSleep").classList.toggle("active", ot === "sleep" || (order && order.type === "sleep"));
  $("breakContactRow").style.display = own && ot === "breakContact" ? "block" : "none";
  if (own && ot === "breakContact" && sel) {
    const selBox = $("bcCoverSelect");
    const prevVal = selBox.value;
    const allies = s.units.filter((u) => u.alive && u.side === sel.side && u.id !== sel.id && u.moraleStateCode !== "withdrawing" && u.moraleStateCode !== "incapable" && hexDistM(sel.x, sel.y, u.x, u.y) <= 300.1);
    selBox.innerHTML = "<option value=''>своим огнём</option>" + allies.map((a) => "<option value='" + a.id + "'>" + a.name + "</option>").join("");
    if (allies.some((a) => a.id === prevVal)) selBox.value = prevVal;
  }
  if (!own) $("splitRow").style.display = "none";
  $("observeRow").style.display = own && ui.orders.orderType === "observe" ? "block" : "none";
  $("combatRow").style.display = own && ui.orders.orderType === "move" ? "inline" : "none";
  $("combatRoad").checked = ui.orders.combatOnRoad;


  // список своих отрядов
  const list = $("unitList");
  if (!menu && s.phase === "plan" && s.planningSide) {
    list.innerHTML = s.units.filter((u) => u.side === s.planningSide && u.alive).map((u) => {
      const o = orderOf(s, u.id);
      const mark = o ? (o.type === "covertMove" ? "скрытно" : o.type === "observe" ? "наблюдение" : o.type === "fire" ? "огонь" : o.type === "breakContact" ? "разрыв конт." : o.type === "rest" ? "отдых" : o.type === "sleep" ? "сон" : o.type === "hold" ? "удерживать" : "движение") : (ui.orders.isHold(u.id) ? "удерживать" : "—");
      const fpMark = ui.orders.standingOf(u.id) ? " + огонь по условию" : "";
      const stMark = u.moraleStateCode && u.moraleStateCode !== "steady" ? " · " + (stateRu(u) || "") : "";
      return "<div class='uRow" + (sel && sel.id === u.id ? " sel" : "") + "' data-id='" + u.id + "'>" + u.name + " <span class='muted'>" + u.x + ":" + u.y + " · " + mark + fpMark + stMark + "</span></div>";
    }).join("");
  } else list.innerHTML = "";

  // ОВгП (JFS) кнопка и панель
  const fs = s.fireSupport;
  const jfsBtn = $("btnJfs");
  if (jfsBtn) {
    if (fs) {
      jfsBtn.textContent = "ОВгП: " + fs.remaining + "/" + fs.quota;
      jfsBtn.disabled = menu || s.phase === "end";
    } else {
      jfsBtn.textContent = "ОВгП";
      jfsBtn.disabled = true;
    }
    jfsBtn.classList.toggle("active", ui.jfsOpen || !!ui.jfsEffectId);
  }
  const jfsPanel = $("jfsPanel");
  if (jfsPanel) {
    if (ui.jfsOpen && !menu && fs) {
      jfsPanel.style.display = "block";
      const effects = ui.game.getJfsEffects ? ui.game.getJfsEffects() : [];
      renderJfsPanel(jfsPanel, s, ui.jfsEffectId, effects, {
        fireMode: ui.jfsFireMode,
        onSelectFireMode: (m) => {
          ui.jfsFireMode = m || "planned";
          refresh();
        },
        onSelectEffect: (effId) => {
          ui.jfsEffectId = effId;
          refresh();
        },
        onClose: () => {
          ui.jfsOpen = false;
          ui.jfsEffectId = null;
          refresh();
        },
      });
    } else {
      jfsPanel.style.display = "none";
    }
  }

  // Структурированный журнал причин боя
  const logEvents = ui.game.getEventLog ? ui.game.getEventLog() : [];
  renderCausalLog($("turnLog"), logEvents, ui.game.getState(), ui.viewSide, ui.causalLogTag, (tag) => {
    ui.causalLogTag = tag;
    refresh();
  });
}

function updateExplain() {
  const s = V();
  const sel = ui.orders.selectedId ? s.units.find((u) => u.id === ui.orders.selectedId) : null;
  const body = $("explainBody");
  if (!ui.hover || !sel || s.phase !== "plan" || ui.animating || sel.side !== s.planningSide) {
    body.innerHTML = "<span class='muted'>Выберите свой отряд и наведите курсор на клетку.</span>";
    return;
  }
  if (ui.orders.orderType === "hold") {
    body.innerHTML = "<span class='muted'>Выбран приказ «Удерживать»: отряд остаётся на месте. Для движения выберите «Движение» или «Скрытное движение».</span>";
    return;
  }
  const [x, y] = ui.hover;
  const ex = ui.game.explainMove(sel.id, x, y, ui.orders.engineType());
  let pv = null;
  const pend = ui.orders.pending;
  if (pend && pend.unitId === sel.id) {
    const idx = pend.path.findIndex((p) => p[0] === x && p[1] === y);
    if (idx >= 0) {
      // расход до этой клетки маршрута — берём из previewPath по точкам, если клетка конечная
      const last = pend.path[pend.path.length - 1];
      if (last[0] === x && last[1] === y) pv = { path: pend.path, cost: pend.cost, distanceM: pend.distanceM };
    }
  }
  if (!pv && !(sel.x === x && sel.y === y)) {
    const r = ui.game.previewPath(sel.id, x, y, ui.orders.engineType());
    if (r) pv = r;
  }
  const ru = ui.orders.orderType === "covertMove" ? "скрытное движение" : (ui.orders.combatOnRoad ? "движение (боевой режим)" : "движение");
  body.innerHTML = explainHtml(sel, x, y, ex, pv, ui.map.cell(x, y), ru);
}

function setExplainCollapsed(c) {
  $("explain").classList.toggle("collapsed", c);
  $("explainToggle").textContent = c ? "▸" : "▾";
  $("explainToggle").title = c ? "Развернуть" : "Свернуть";
}

function setDetectCollapsed(c) {
  $("detect").classList.toggle("collapsed", c);
  $("detectToggle").textContent = c ? "▸" : "▾";
  $("detectToggle").title = c ? "Развернуть" : "Свернуть";
}

function syncGeo25d() {
  if (!ui.geo25d || ui.viewMode !== "25d" || !ui.game) return;
  const v = V();
  const hideForHandover = !ui.viewSide || v.phase === "menu" || (v.phase === "handover" && !ui.animating);
  const fowActive = !hideForHandover && !!v.fogOfWar;
  const mask = fowActive ? visibleMask(v) : null;
  const visSet = fowActive && !mask ? visibleCellSet(v) : null;
  ui.geo25d.syncState({
    view: hideForHandover ? null : v,
    selectedId: ui.orders ? ui.orders.selectedId : null,
    pendingOrder: ui.orders ? ui.orders.pending : null,
    showUnits: ui.showUnits,
    showGrid: ui.map ? ui.map.showGrid : true,
    showPassability: ui.map ? ui.map.showDebug : false,
    cells: ui.data?.cells || null,
    groundState: (v && v.groundState) || ui.data?.scenario?.groundState || "dry",
    fogOfWar: fowActive,
    visibleMask: mask,
    visibleSet: visSet,
  });
}

async function setViewMode(mode) {
  if (ui.tutorialCoach) ui.tutorialCoach.recordEvent("ui_view_toggle");
  const next = mode === "25d" ? "25d" : "2d";
  if (ui.viewMode === next && (next === "2d" || (ui.geo25d && ui.geo25d.isActive()))) return;
  ui.viewMode = next;
  const is25d = next === "25d";
  const mapCanvas = $("map");
  const hud = $("geo25dHud");
  if (mapCanvas) mapCanvas.style.display = is25d ? "none" : "block";
  if (hud) hud.style.display = is25d ? "flex" : "none";
  if ($("btnToggle25d")) $("btnToggle25d").classList.toggle("active", is25d);
  if ($("mToggle25d")) $("mToggle25d").classList.toggle("active", is25d);

  if (is25d) {
    if (!ui.geo25d && $("geo25dWrap")) {
      ui.geo25d = createGeo25dView($("geo25dWrap"), {
        onHexClick: (hex, button, shift) => {
          if (hex) handleClick(hex, button, shift);
        },
        onHexHover: (hex) => {
          const changed = JSON.stringify(hex) !== JSON.stringify(ui.hover);
          ui.hover = hex;
          if (changed) updateExplain();
        },
      });
    }
    if (ui.geo25d) {
      window.__geo25d = ui.geo25d;
      ui.geo25d.setGrid(ui.map ? ui.map.showGrid : true);
      ui.geo25d.setPassability(ui.map ? ui.map.showDebug : false);
      ui.geo25d.setUnits(ui.showUnits);
      await ui.geo25d.show();
      syncGeo25d();
      syncTopoUnderlayUi();
      if ($("g25PassBtn")) $("g25PassBtn").classList.toggle("active", !!(ui.map && ui.map.showDebug));
    }
  } else {
    if (ui.geo25d) ui.geo25d.hide();
    if (ui.map) {
      ui.map.resize();
      ui.map.draw();
    }
    syncTopoUnderlayUi();
  }
}

function syncTopoUnderlayUi() {
  const is25d = ui.viewMode === "25d";
  const on = is25d
    ? (ui.geo25d ? ui.geo25d.getTopoUnderlay() : false)
    : (ui.map ? ui.map.showTopoUnderlay : true);
  if ($("topoUnderlay")) $("topoUnderlay").checked = !!on;
  if ($("g25TopoBtn")) $("g25TopoBtn").classList.toggle("active", !!(ui.geo25d && ui.geo25d.getTopoUnderlay()));
}

function setTopoUnderlay(enabled) {
  const on = !!enabled;
  if (ui.viewMode === "25d" && ui.geo25d) {
    ui.geo25d.setTopoUnderlay(on);
  } else if (ui.map) {
    ui.map.setTopoUnderlay(on);
  }
  syncTopoUnderlayUi();
}

function refresh() {
  if (ui.game) snapshotStandingForPlanning();
  updateVictoryPill();
  updateHud(); updateExplain(); updateDetection();
  if (ui.viewSide && V().phase === "handover" && !ui.animating) for (const id of ["unitList", "unitCard", "explainBody", "detectBody", "turnLog"]) $(id).innerHTML = "";
  try { syncIstarEditor(); } catch (e) { console.warn("ISTAR editor sync", e); }
  ui.map.draw();
  if (ui.viewMode === "25d" && ui.geo25d) syncGeo25d();
}

/** Погода VWTF и свет текущего хода — в заголовке левой панели. */
function updateConditions(v) {
  const el = $("condLabel");
  if (!v) { el.textContent = ""; return; }
  const w = v.weather || {};
  const turn = ui.animating && ui.animTurn ? ui.animTurn : v.turn;
  const wt = (ui.data.weather.turns || []).find((t) => t.turn === turn);
  const light = (wt && wt.light) || w.light || ui.data.weather.light || "day";
  const fog = w.fog ? ({ none: "без тумана", haze: "дымка", mist: "туманная дымка", fog: "туман" }[w.fog.kind] || w.fog.kind) : "";
  const parts = [];
  if (w.visibilityM != null) parts.push("видимость " + (w.visibilityM >= 10000 ? "≥ 10 км" : w.visibilityM + " м"));
  if (w.wind) parts.push("ветер " + w.wind.speedMps + " м/с");
  if (w.temperatureC != null) parts.push((w.temperatureC > 0 ? "+" : "") + w.temperatureC + " °C");
  if (fog) parts.push(fog);
  el.textContent = "Погода: " + parts.join(", ") + " · свет: " + (LIGHT_RU[light] || light) + (v.fogOfWar ? "" : " · туман войны выкл.");
}

const SECTOR_MODE_RU = { stationary: "стоит / скрытно", movedCovert: "скрытное движение", movedOpen: "открытое движение", observe: "наблюдение" };
const MOVE_RU = { stationary: "стоит", movedOpen: "двигался открыто", movedCovert: "двигался скрытно", moving: "двигается", open: "открыто", covert: "скрытно" };

/** Разбор обнаружения (2-U2): только explainDetection, для необнаруженного противника ничего не показывается. */
function updateDetection() {
  const body = $("detectBody");
  const v = V();
  const sel = ui.orders.selectedId ? v.units.find((u) => u.id === ui.orders.selectedId) : null;
  const tgt = ui.detTarget ? v.units.find((u) => u.id === ui.detTarget && u.contact === "detected") : null;
  if (!ui.viewSide || !sel || !isOwn(v, sel) || !tgt || v.phase !== "plan" || ui.animating) {
    body.innerHTML = "<span class='muted'>Выберите свой отряд и щёлкните по обнаруженному противнику.</span>";
    return;
  }
  const d = ui.game.explainDetection(sel.id, tgt.id);
  if (!d) {
    body.innerHTML = "<span class='muted'>Нет данных об обнаружении.</span>";
    return;
  }
  body.innerHTML = detectionHtml(sel, tgt, d);
}

function updateStatus(st) {
  const t = st ? st.tiles : ui.map.tileStats();
  $("status").textContent = "Масштаб z" + ui.map.zoom + " · тайлов на экране " + (t.have || 0) + "/" + (t.want || 0) +
    (t.failed ? " · не загружено " + t.failed : "");
}

// ---------------- ход партии ----------------
ui.scenariosCache = {};
ui.activeScenarioId = "hostomel_2022_02_24";

async function loadScenarioById(scenarioId) {
  const id = scenarioId || "hostomel_2022_02_24";
  if (id === "hostomel_2022_02_24" && ui.defaultScenario) {
    ui.data.scenario = ui.defaultScenario;
    ui.activeScenarioId = id;
    return ui.defaultScenario;
  }
  if (ui.scenariosCache[id]) {
    ui.data.scenario = ui.scenariosCache[id];
    ui.activeScenarioId = id;
    return ui.scenariosCache[id];
  }
  const entry = (ui.scenariosIndex && ui.scenariosIndex.missions || []).find((m) => m.id === id);
  if (!entry || !entry.file) {
    if (ui.defaultScenario) ui.data.scenario = ui.defaultScenario;
    ui.activeScenarioId = "hostomel_2022_02_24";
    return ui.data.scenario;
  }
  const sc = await loadJson(entry.file);
  ui.scenariosCache[id] = sc;
  ui.data.scenario = sc;
  ui.activeScenarioId = id;
  return sc;
}

async function startScenarioMatch(scenarioId, mode = "zsu", mdmpContext = null) {
  try {
    await loadScenarioById(scenarioId);
  } catch (e) {
    flash("Не удалось загрузить миссию: " + e.message);
  }
  startMatch(mode, mdmpContext);
}

function startMatch(mode, mdmpContext = null) {
  newGame();
  ui.game.startMatch(mode);
  ui.viewSide = mode === "zsu" ? "zsu" : "rf";
  ui.pausedViewSide = null;
  ui.detTarget = null;
  ui.visParams = ui.game.getVisibilityParams ? ui.game.getVisibilityParams() : null;
  ui.orders.reset();
  ui.lastTurnLog = [];
  ui.causalLogTag = "all";
  ui.jfsOpen = false;
  ui.jfsEffectId = null;
  ui.anim = null;
  $("menu").style.display = "none";
  $("result").style.display = "none";
  $("handover").style.display = "none";
  applyMdmpBattleContext(mdmpContext);
  ui.initialBattleSnapshot = ui.game.getState();
  try {
    const t = activeScenarioTitle();
    document.title = "FragO — " + t;
    const h1 = document.querySelector("header h1");
    if (h1) h1.textContent = "FragO — " + t;
  } catch (_) {}
  syncWeather();
  const dc = ui.data.scenario && ui.data.scenario.defaultCamera;
  if (dc && typeof dc.x === "number" && typeof dc.y === "number") {
    ui.map.centerOn(dc.x, dc.y, dc.zoom || 15);
    if (ui.viewMode === "25d" && ui.geo25d) ui.geo25d.centerOnHex(dc.x, dc.y, 110);
  } else {
    const _c = mode === "zsu" ? squareToHex(96, 40) : squareToHex(66, 26);
    ui.map.centerOn(_c[0], _c[1], 15);
    if (ui.viewMode === "25d" && ui.geo25d) ui.geo25d.centerOnHex(_c[0], _c[1], 110);
  }
  if (ui.tutorialCoach) {
    if (ui.data.scenario && Array.isArray(ui.data.scenario.tutorialSteps) && ui.data.scenario.tutorialSteps.length) {
      ui.tutorialCoach.start(ui.data.scenario.tutorialSteps);
    } else {
      ui.tutorialCoach.stop();
    }
  }
  refresh();
}

function syncWeather() {
  const s = V();
  ui.weatherTurn = Math.max(1, Math.min(s.turn, s.maxTurns));
  showWeather(ui.data.weather, ui.weatherTurn);
}

function hasActiveBattle() {
  if (!ui.game) return false;
  const s = ui.game.viewFor(ui.pausedViewSide || ui.viewSide || "rf");
  return !!(s && s.phase && s.phase !== "menu" && s.phase !== "end");
}

function showMenu(preserveBattle = false) {
  if (preserveBattle && ui.viewSide && hasActiveBattle()) {
    ui.pausedViewSide = ui.viewSide;
  } else {
    ui.orders.reset();
    ui.viewSide = null;
    ui.pausedViewSide = null;
    ui.detTarget = null;
  }
  $("result").style.display = "none";
  $("handover").style.display = "none";
  $("menu").style.display = "flex";
  if (ui.menuCtrl) ui.menuCtrl.syncMenuButtons();
  refresh();
}

function resumeBattle() {
  if (!hasActiveBattle()) return;
  if (ui.pausedViewSide) {
    ui.viewSide = ui.pausedViewSide;
    ui.pausedViewSide = null;
  }
  $("menu").style.display = "none";
  refresh();
}

function showHandover() {
  const s = V();
  const next = s.handoverNext;
  let text;
  if (s.turn > 1 && next === "rf" && !ui.handoverMidTurn) {
    text = "Ход " + (s.turn - 1) + " выполнен. Передайте устройство игроку " + SIDE_RU[next] + ".";
  } else {
    const prev = next === "rf" ? "zsu" : "rf";
    text = "Передайте устройство второму игроку. Приказы " + SIDE_RU[prev] + " скрыты.";
  }
  $("handoverText").textContent = text;
  $("handoverNext").textContent = "Я — " + SIDE_RU[next] + ", начать планирование";
  $("handover").style.display = "flex";
  ui.orders.select(null);
  ui.detTarget = null;
  // на экране передачи не остаётся ни карты, ни приказов, ни данных вида стороны
  ui.map.ctx.clearRect(0, 0, ui.map.ctx.canvas.width, ui.map.ctx.canvas.height);
  $("unitList").innerHTML = "";
  $("unitCard").innerHTML = "";
  $("explainBody").innerHTML = "";
  $("detectBody").innerHTML = "";
  $("turnLog").innerHTML = "";
  $("info").style.display = "none";
}


// ---- Подтверждение конца хода без приказов ----
function planningKey(s) {
  return String(s.turn) + ":" + String(s.planningSide || ui.viewSide || "");
}

function snapshotStandingForPlanning() {
  try {
    const s = V();
    if (!s || s.phase !== "plan") return;
    const key = planningKey(s);
    if (!ui.standingBaseline || ui.standingBaseline.key !== key) {
      ui.standingBaseline = { key, json: JSON.stringify(s.standingOrders || {}) };
      ui.immediateActionsInPlanning = 0;
    }
  } catch (_) {}
}

function markImmediateAction() {
  ui.immediateActionsInPlanning = (ui.immediateActionsInPlanning || 0) + 1;
}

function activeSideHasOrders() {
  const s = V();
  if (!s) return true;
  snapshotStandingForPlanning();
  if (ui.orders && (ui.orders.pending || ui.orders.pendingFire)) return true;
  if (Object.keys(s.orders || {}).length > 0) return true;
  if (s.fireSupport && Array.isArray(s.fireSupport.pendingRequests) && s.fireSupport.pendingRequests.length > 0) return true;
  if (ui.immediateActionsInPlanning > 0) return true;
  if (ui.standingBaseline && ui.standingBaseline.key === planningKey(s) &&
      JSON.stringify(s.standingOrders || {}) !== ui.standingBaseline.json) return true;
  return false;
}

function ensureEndTurnConfirm() {
  let modal = $("endTurnConfirm");
  if (modal) return modal;
  modal = document.createElement("div");
  modal.id = "endTurnConfirm";
  modal.className = "endturn-confirm";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "endTurnConfirmText");
  modal.setAttribute("aria-hidden", "true");
  modal.innerHTML = [
    '<div class="endturn-confirm-card">',
    '<h3>Конец хода</h3>',
    '<p id="endTurnConfirmText">Ни одному подразделению не отдано приказов в этом ходе. Завершить ход без приказов?</p>',
    '<div class="endturn-confirm-actions">',
    '<button id="endTurnConfirmCancel" type="button">Отмена</button>',
    '<button id="endTurnConfirmOk" type="button" class="primary">Завершить ход</button>',
    '</div></div>'].join("");
  document.body.appendChild(modal);
  const close = () => {
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
  };
  modal.querySelector("#endTurnConfirmCancel").addEventListener("click", close);
  modal.addEventListener("click", (e) => { if (e.target === modal) close(); });
  modal.querySelector("#endTurnConfirmOk").addEventListener("click", () => {
    close();
    endPlanning(true);
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal.classList.contains("open")) {
      e.stopPropagation();
      close();
    }
  }, true);
  return modal;
}

function requestEndPlanning() {
  const s = V();
  if (!s || s.phase !== "plan" || ui.animating) return;
  if (!activeSideHasOrders()) {
    const modal = ensureEndTurnConfirm();
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    const cancel = modal.querySelector("#endTurnConfirmCancel");
    if (cancel) cancel.focus({ preventScroll: true });
    return;
  }
  endPlanning(true);
}

function endPlanning(confirmed = false) {
  const s = V();
  if (s.phase !== "plan" || ui.animating) return;
  if (confirmed !== true && !activeSideHasOrders()) { requestEndPlanning(); return; }
  if (ui.orders.pending) ui.orders.confirm();
  if (ui.orders.pendingFire) { ui.orders.discardFire(); flash("Неподтверждённый приказ «Огонь» не отдан"); }
  const before = new Map(s.units.map((u) => [u.id, [u.x, u.y]]));
  ui.knownNames = new Map([...s.units, ...(s.contacts || [])].map((u) => [u.id, u.name]));
  for (const u of s.units) ui.knownNames.set("side:" + u.id, u.side);
  const turnNo = s.turn;
  const actingSide = s.planningSide;
  const r = ui.game.endPlanning();
  if (r.ok && ui.tutorialCoach) ui.tutorialCoach.recordEvent("turn_advanced");
  if (!r.ok) { flash(r.reason); return; }
  ui.orders.select(null);
  if (r.events) {
    // во время выполнения у устройства сторона, закончившая планирование последней
    ui.viewSide = actingSide || ui.viewSide;
    // журнал стороны, планировавшей последней: только события, видимые ей (getEventLogFor)
    const sideEvents = typeof ui.game.getEventLogFor === "function"
      ? ui.game.getEventLogFor(ui.viewSide).filter((e) => e.turn === turnNo)
      : r.events.filter((e) => visibleToSide(e, ui.viewSide));
    playTurn(sideEvents, before, turnNo, ui.viewSide);
  }
  else if (r.phase === "handover") { ui.handoverMidTurn = true; showHandover(); refresh(); }
  else refresh();
}

function continueHandover() {
  const next = V().handoverNext;
  const r = ui.game.continueHandover();
  if (r.ok && next) ui.viewSide = next;
  if (!r.ok) return;
  ui.handoverMidTurn = false;
  $("handover").style.display = "none";
  ui.orders.select(null);
  ui.detTarget = null;
  const v = V();
  if (v.planningSide) ui.viewSide = v.planningSide;
  syncWeather();
  refresh();
}

const visibleToSide = (e, side) => !e.visibleTo || e.visibleTo.includes(side);

function describeEvents(events, turnNo, side, known) {
  const name = (id) => known.get(id) || null;
  const who = (id) => name(id) || "противник";
  const out = ["<b>Ход " + turnNo + "</b>"];
  const REASON = { sameTile: "две стороны вошли в одну клетку", occupied: "клетка занята", swap: "встречное движение" };
  const SKIP_RU = { notDetected: "цель не обнаружена", outOfRange: "цель вне дальности", morale: "состояние отряда не позволяет вести огонь", noWeapon: "нет подходящего оружия", losBlocked: "линия огня перекрыта" };
  const OC_RU = { continue: "продолжать движение", halt: "встать", withdraw: "отойти" };
  const STATE_RU = { steady: "устойчив", suppressed: "подавлен", withdrawing: "отходит", incapable: "небоеспособен" };
  const tgtName = (t) => {
    if (!t) return "цель";
    if (typeof t === "string") return who(t);
    if (t.unitId) return who(t.unitId);
    if (typeof t.x === "number") return "клетка " + t.x + ":" + t.y;
    return "цель";
  };
  const pct = (v) => (typeof v === "number" ? Math.round(v * 100) + " %" : "—");
  let moved = 0;
  for (const e of events) {
    if (!visibleToSide(e, side)) continue;
    const d = e.data || {};
    if (e.type === "moveStep" && e.side === side) moved++;
    if (e.type === "moveHalted" && name(e.unitId)) out.push(name(e.unitId) + " остановлен: " + (REASON[d.reason] || d.reason));
    if (e.type === "detected") out.push("Обнаружен противник" + (name(e.unitId) ? ": " + name(e.unitId) : ""));
    if (e.type === "contactLost") out.push("Контакт потерян" + (name(e.unitId) ? ": " + name(e.unitId) : ""));
    // этап 3: события сценария, огонь, потери, мораль — формулировки сдержанные
    if (e.type === "scenarioEvent") out.push("Событие" + (d.localTime ? " " + d.localTime : "") + ": " + (d.text || d.eventId) +
      (Array.isArray(d.affected) ? ". Затронуто своих отрядов: " + d.affected.filter((id) => { const n = name(id); return n && known.get("side:" + id) === side; }).length : ""));
    if (e.type === "fire") out.push((d.prep ? "Огонь по условию: " : "Огонь: ") + who(d.shooter || e.unitId) + " → " + tgtName(d.target) + (d.weapon ? ", " + d.weapon : "") + ", шанс попадания " + pct(d.pHit));
    if (e.type === "hit") out.push("Попадание: " + who(d.shooter || e.unitId) + " → " + tgtName(d.target) + (d.effect === false ? ", укрытие выдержало" : ""));
    if (e.type === "miss") out.push("Промах: " + who(d.shooter || e.unitId) + " → " + tgtName(d.target));
    if (e.type === "fireSkipped") out.push(who(e.unitId) + ": огонь не велся — " + (SKIP_RU[d.reason] || d.reason || ""));
    if (e.type === "losses") {
      const parts = [];
      if (d.personnel) parts.push("личный состав −" + d.personnel);
      for (const q of d.equipment || []) parts.push("техника −" + (q.lost || 1));
      out.push(who(e.unitId) + ": потери, " + (parts.join(", ") || "без изменений"));
    }
    if (e.type === "suppressed") out.push(who(e.unitId) + ": подавлен");
    if (e.type === "moraleChanged") out.push(who(e.unitId) + ": состояние — " + (d.stateAfterRu || STATE_RU[d.stateAfter] || d.stateAfter) + " (было: " + (d.stateBeforeRu || STATE_RU[d.stateBefore] || d.stateBefore) + ")" + (d.recovered ? ", восстановился" : ""));
    if (e.type === "moveRefused") out.push(who(e.unitId) + ": приказ на движение не выполнен (подавлен)");
    if (e.type === "contactReaction") out.push(who(e.unitId) + ": контакт с противником, действие — " + (OC_RU[d.action] || d.action));
    if (e.type === "withdrawMove") out.push(who(e.unitId) + ": отходит" + (d.to ? " к " + d.to[0] + ":" + d.to[1] : ""));
    if (e.type === "destroyed") out.push(who(e.unitId) + ": " + (d.text || "Отряд выбыл из боя"));
  }
  out.push("Шагов движения своих отрядов: " + moved);
  return out;
}

function playTurn(events, before, turnNo, side) {
  // шаги по журналу событий: группируем moveStep по номеру шага.
  // Анимируются только отряды, известные стороне до выполнения (свои и обнаруженные).
  const stepsMap = new Map();
  const afterIds = new Set(V().units.map((u) => u.id));
  for (const e of events) {
    if (e.type !== "moveStep" || !visibleToSide(e, side)) continue;
    // только отряды, известные стороне: свои и обнаруженные до или после хода
    if (!before.has(e.unitId) && !afterIds.has(e.unitId)) continue;
    if (!stepsMap.has(e.step)) stepsMap.set(e.step, []);
    stepsMap.get(e.step).push(e);
  }
  const steps = [...stepsMap.keys()].sort((a, b) => a - b).map((k) => stepsMap.get(k));
  const pos = new Map(before);
  ui.anim = pos;
  ui.animating = true;
  ui.animTurn = turnNo;
  const after = V();
  const known = new Map(ui.knownNames || []);
  for (const u of [...after.units, ...(after.contacts || [])]) { known.set(u.id, u.name); known.set("side:" + u.id, u.side); }
  ui.lastTurnLog = describeEvents(events, turnNo, side, known);
  refresh();
  const total = steps.length;
  const stepDur = total ? Math.max(60, Math.min(240, 4000 / total)) : 0;
  let i = 0;
  function next() {
    if (i >= total) {
      ui.anim = null;
      ui.animating = false;
      finishTurn();
      return;
    }
    const frame = steps[i++];
    const from = new Map(frame.map((e) => [e.unitId, pos.get(e.unitId) || e.data.from]));
    const t0 = performance.now();
    function tick(now) {
      const t = Math.min(1, (now - t0) / stepDur);
      for (const e of frame) {
        const f = from.get(e.unitId), to = e.data.to;
        pos.set(e.unitId, [f[0] + (to[0] - f[0]) * t, f[1] + (to[1] - f[1]) * t]);
      }
      ui.map.draw();
      if (t < 1) requestAnimationFrame(tick);
      else { for (const e of frame) pos.set(e.unitId, e.data.to.slice()); next(); }
    }
    requestAnimationFrame(tick);
  }
  next();
}

function escHtml(x) {
  return String(x == null ? "" : x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function breakdownHtml(res) {
  const d = res && res.details;
  if (!d || !d.mode || d.mode === "historical" || !d.losses) return "";
  const sideRu = (w) => (w === "zsu" ? "ЗСУ" : w === "rf" ? "РФ" : "Ничья");
  const L = d.losses;
  let html = '<div class="battle-breakdown"><h3>Разбор боя</h3>';
  html += '<div class="bb-row"><span>Режим</span><b>' + escHtml(d.modeNameRu) + (d.asymmetric ? ' <i class="asym-badge">несимметричный</i>' : "") + "</b></div>";
  html += '<div class="bb-row"><span>Победитель</span><b>' + sideRu(d.winner) + "</b></div>";
  html += '<div class="bb-score"><div><span>ЗСУ</span><b>' + d.score.zsu + '</b></div><div class="bb-limit">лимит ' + d.pointLimit + '</div><div><span>РФ</span><b>' + d.score.rf + "</b></div></div>";
  html += '<table class="bb-table"><thead><tr><th>Потери</th><th>ЗСУ</th><th>РФ</th></tr></thead><tbody>';
  html += "<tr><td>Бойцов выбыло</td><td>" + L.zsu.soldiersLost + "</td><td>" + L.rf.soldiersLost + "</td></tr>";
  html += "<tr><td>ОП за бойцов</td><td>" + L.zsu.soldierPoints + "</td><td>" + L.rf.soldierPoints + "</td></tr>";
  html += "<tr><td>Техники потеряно</td><td>" + L.zsu.vehiclesLost + "</td><td>" + L.rf.vehiclesLost + "</td></tr>";
  html += "<tr><td>ОП за технику</td><td>" + L.zsu.vehiclePoints + "</td><td>" + L.rf.vehiclePoints + "</td></tr>";
  html += "<tr><td>Стоимость сил в начале</td><td>" + d.forceValue.zsu + "</td><td>" + d.forceValue.rf + "</td></tr>";
  html += "</tbody></table>";
  html += '<p class="bb-note">Цена бойца и машины — по общей формуле из data/economy.json.</p>';
  if (d.mode === "capture" && Array.isArray(d.zones)) {
    html += '<table class="bb-table"><thead><tr><th>Зона</th><th>Ходов ЗСУ</th><th>Ходов РФ</th><th>Итог</th></tr></thead><tbody>';
    for (const z of d.zones) {
      const c = z.controller === "zsu" ? "ЗСУ" : z.controller === "rf" ? "РФ" : z.controller === "contested" ? "спорная" : "нейтральная";
      html += "<tr><td>" + escHtml(z.name) + " (+" + z.pointsPerTurn + "/ход)</td><td>" + z.heldTurns.zsu + "</td><td>" + z.heldTurns.rf + "</td><td>" + c + "</td></tr>";
    }
    html += "</tbody></table>";
  }
  html += '<div class="bb-row"><span>Контрбатарейный огонь</span><b>' + (d.counterBatteryMode === "both" ? "доступен обеим сторонам" : "отключён для обеих сторон") + "</b></div>";
  html += '<div class="bb-row"><span>Скриптовые события</span><b>' + (d.scriptedEvents ? "есть" : "нет") + "</b></div>";
  const bSeed = res.seed ?? d.seed ?? ui.battleSeed;
  if (bSeed != null) html += '<div class="bb-row"><span>Seed боя</span><b>' + escHtml(bSeed) + "</b></div>";
  html += '<p class="bb-note">Подробный журнал — кнопка «Итоги / AAR».</p></div>';
  return html;
}

function updateVictoryPill() {
  const pill = $("victoryScorePill");
  if (!pill || !ui.game) return;
  const inBattle = $("menu") && $("menu").style.display === "none";
  let v = null;
  try { v = V().victoryScore || null; } catch (_) { v = null; }
  if (!v || !inBattle) { pill.style.display = "none"; return; }
  pill.style.display = "flex";
  let extra = "";
  if (v.mode === "capture") {
    const held = { zsu: 0, rf: 0 };
    for (const z of v.zones || []) if (held[z.controller] !== undefined) held[z.controller]++;
    extra = '<span class="vsp-extra">зоны ' + held.zsu + ":" + held.rf + "</span>";
  }
  pill.innerHTML = '<span class="vsp-mode">' + escHtml(v.modeNameRu) + (v.badge ? ' <i class="asym-badge">' + escHtml(v.badge) + "</i>" : "") + "</span>"
    + (v.mode === "historical" ? '<span class="vsp-extra">' + escHtml(v.objectiveLabel || "контроль цели") + '</span>'
      : '<span class="vsp-score"><b class="zsu">ЗСУ ' + v.score.zsu + '</b><span>:</span><b class="rf">' + v.score.rf + "</b></span>"
        + '<span class="vsp-extra">до ' + v.pointLimit + "</span>" + extra);
}

function resultHtml(res) {
  if (!res) return "";
  const bSeed = res.seed ?? (res.details && res.details.seed) ?? ui.battleSeed;
  const seedLine = bSeed != null ? '<div class="muted" style="margin-top:6px;font-size:12px">Seed боя: <b>' + escHtml(bSeed) + "</b></div>" : "";
  if (res.victoryMode && res.victoryMode !== "historical") {
    const head = res.winner === "draw" ? "Ничья" : res.winner === "rf" ? "Победа РФ" : "Победа ЗСУ";
    return "<b>" + head + "</b><br>" + escHtml(res.reason || "") + breakdownHtml(res);
  }
  const head = res.winner === "draw" ? "Ничья" : (res.winner === "rf" ? "Победа РФ (атакующие)" : "Победа ЗСУ (оборона)");
  const scenLine = '<div class="muted" style="font-size:12px;margin-bottom:4px">' + escHtml((res.details && res.details.scenarioTitle) || activeScenarioTitle()) + "</div>";
  return scenLine + "<b>" + head + "</b><br>" + escHtml(res.reason || "") + seedLine;
}

function finishTurn() {
  ui.animTurn = null;
  let s = V();
  if (s.phase === "plan" && s.planningSide) ui.viewSide = s.planningSide;
  s = V();
  syncWeather();
  if (s.phase === "end") {
    const res = s.result || ui.game.checkVictory();
    $("resultText").innerHTML = resultHtml(res);
    $("result").style.display = "flex";
  } else if (s.phase === "handover") {
    ui.handoverMidTurn = false;
    showHandover();
  }
  refresh();
}

// ---------------- сохранение ----------------
function exportSave() {
  const save = ui.game.save();
  const blob = new Blob([JSON.stringify(save, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "hostomel-save-hod" + save.state.turn + ".json";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function saveLocal() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(ui.game.save())); if (ui.menuCtrl) ui.menuCtrl.syncMenuButtons(); flash("Партия сохранена в браузере"); }
  catch (e) { flash("Не удалось сохранить: " + e.message); }
}
function applySave(obj) {
  if (ui.animating) return { ok: false, reason: "идёт выполнение хода" };
  newGame();
  const r = ui.game.load(obj);
  if (!r.ok) { flash("Загрузка не удалась: " + r.reason); showMenu(); return r; }
  ui.orders.reset();
  ui.anim = null;
  ui.lastTurnLog = [];
  $("menu").style.display = "none"; $("result").style.display = "none"; $("handover").style.display = "none";
  const mode = obj.mode || "hotseat";
  ui.viewSide = mode === "zsu" ? "zsu" : "rf";
  let s = V();
  if (s.phase === "plan" && s.planningSide) { ui.viewSide = s.planningSide; s = V(); }
  if (s.phase === "handover") { ui.handoverMidTurn = s.handoverNext !== "rf"; showHandover(); }
  if (s.phase === "end") {
    const res = s.result;
    $("resultText").innerHTML = resultHtml(res);
    $("result").style.display = "flex";
  }
  if (s.phase === "menu") $("menu").style.display = "flex";
  syncWeather();
  refresh();
  if (r.migrated && r.message) flash(r.message, 8000);
  else flash("Партия загружена");
  return r;
}
function loadLocal() {
  const txt = localStorage.getItem(LS_KEY);
  if (!txt) { flash("В браузере нет сохранения"); return; }
  try {
    const r = applySave(JSON.parse(txt));
    if (r && r.ok && r.migrated) { try { localStorage.setItem(LS_KEY, JSON.stringify(ui.game.save())); } catch (_) {} }
  } catch (e) { flash("Повреждённое сохранение"); }
}
function importFile(file) {
  const rd = new FileReader();
  rd.onload = () => { try { applySave(JSON.parse(rd.result)); } catch (e) { flash("Файл не является сохранением JSON"); } };
  rd.readAsText(file);
}

// ---------------- ввод ----------------
function unitAt(x, y) {
  const s = V();
  // только отряды из вида стороны: свои и обнаруженные противники
  return s.units.find((u) => u.alive !== false && u.x === x && u.y === y) || null;
}

function handleClick(cell, button, shift) {
  const s = V();
  if (ui.animating) return;
  const [x, y] = cell;
  // Этап 2 ISTAR: в режиме постановки/переноса зоны NAI/TAI тап забирает редактор.
  if (ui.istarEditor && button !== 2 && ui.istarEditor.isPlacing()) {
    const r = ui.istarEditor.handleMapTap(cell);
    if (r && r.handled) return;
  }
  // Тап по значку доставленного контакта ISTAR открывает карточку контакта.
  if (ui.istarLayer && ui.istarVisible !== false && button !== 2 && !ui.jfsEffectId) {
    const own = s.units.find((u) => u.x === x && u.y === y && u.side === s.side && !u.contact);
    const hit = !own && (s.deliveredContacts || []).find((c) => Array.isArray(c.hex) && c.hex[0] === x && c.hex[1] === y);
    if (hit) { ui.istarLayer.openContactCard(hit); return; }
  }
  if (s.phase !== "plan") { showCellInfo(x, y); return; }
  // Режим выбора цели ОВгП (JFS)
  if (ui.jfsEffectId) {
    if (button === 2) {
      ui.jfsEffectId = null;
      refresh();
      return;
    }
    const side = s.planningSide || ui.viewSide;
    if (ui.tutorialCoach) ui.tutorialCoach.recordEvent("jfs_request");
    const res = ui.game.requestFireSupport(side, {
      effectId: ui.jfsEffectId,
      fireMode: ui.jfsFireMode || "planned",
      x, y,
      spotterUnitId: ui.orders.selectedId || null,
    });
    if (!res.ok) {
      flash(res.reason || "Запрос ОВгП отклонён.", 4500);
    } else {
      setRadialPrompt(null);
      const ffNote = res.friendlyFire && res.friendlyFire.warning
        ? ` ⚠ Опасное удаление: свои ближе ${res.request.safeDistDugIn || 3}–${res.request.safeDistOpen || 5} гексов!`
        : "";
      flash(`ОВгП «${res.request.effectName}» запрошено по (${x}, ${y}) — удар на ходу ${res.request.executeTurn}.${ffNote}`, 4500);
      ui.jfsEffectId = null;
    }
    refresh();
    return;
  }
  if (button === 2) {
    if (ui.orders.selectedId) {
      if (ui.orders.orderType === "firePrep") ui.orders.cancelFirePrep();
      else if (ui.orders.orderType === "fire" && ui.orders.pendingFire) ui.orders.discardFire();
      else ui.orders.cancel();
    }
    refresh();
    return;
  }
  const clicked = unitAt(x, y);
  const sel0 = ui.orders.selectedId ? s.units.find((u) => u.id === ui.orders.selectedId) : null;
  const cmd0 = sel0 && isOwn(s, sel0) && ui.orders.canCommand(sel0);
  // этап 3: выбор точки отхода при контакте
  if (cmd0 && ui.orders.pickingWithdraw && button !== 2) {
    const r = ui.orders.setWithdrawPoint(x, y);
    if (!r.ok) flash(r.reason);
    refresh();
    return;
  }
  // этап 3: «Огонь» — щелчок выбирает цель, приказ отдаётся кнопкой «Подтвердить огонь» после показа расчёта
  if (cmd0 && ui.orders.orderType === "fire" && button !== 2) {
    if (clicked && isOwn(s, clicked) && clicked.id !== sel0.id && !shift) { ui.orders.select(clicked.id); refresh(); return; }
    const r = ui.orders.proposeFire(x, y);
    if (!r.ok && r.reason) flash(FIRE_REASON_RU[r.reason] || r.reason);
    else if (ui.radialAutoFire) {
      const cf = ui.orders.confirmFire();
      if (cf && !cf.ok && cf.reason) flash(FIRE_REASON_RU[cf.reason] || cf.reason);
      else flash("Приказ огня назначен");
      ui.radialAutoFire = false;
      setRadialPrompt(null);
    }
    refresh();
    return;
  }
  // этап 3: «Огонь по условию» — щелчок задаёт направление сектора
  if (cmd0 && ui.orders.orderType === "firePrep" && button !== 2) {
    if (clicked && isOwn(s, clicked) && clicked.id !== sel0.id && !shift) { ui.orders.select(clicked.id); refresh(); return; }
    const r = ui.orders.setFirePrep(x, y);
    if (!r.ok) flash(r.reason);
    else { setRadialPrompt(null); flash("Сектор готовности к огню задан"); }
    refresh();
    return;
  }
  // 2-U2: щелчок по обнаруженному противнику при выбранном своём наблюдателе — разбор обнаружения
  if (clicked && !shift && !isOwn(s, clicked) && sel0 && isOwn(s, sel0) && ui.orders.canCommand(sel0)) {
    ui.detTarget = clicked.contact === "detected" ? clicked.id : null;
    setDetectCollapsed(false);
    setExplainCollapsed(true);
    refresh();
    return;
  }
  if (clicked && !shift) {
    ui.orders.select(clicked.id);
    ui.detTarget = null;
    ui.radialAutoFire = false;
    setRadialPrompt(null);
    closeTacPopovers();
    refresh();
    if (isOwn(s, clicked) && ui.orders.canCommand(clicked) && ui.radial) {
      const [sx, sy] = getUnitScreenPos(clicked);
      ui.radial.open(clicked, sx, sy);
    }
    return;
  }
  const sel = sel0;
  if (sel && ui.orders.canCommand(sel)) {
    if (ui.orders.orderType === "observe") {
      const r = ui.orders.observe(x, y);
      if (!r.ok) flash(r.reason);
      else { setRadialPrompt(null); flash("Направление фронта задано"); }
      refresh();
      return;
    }
    if (ui.orders.orderType === "breakContact") {
      const cov = $("bcCoverSelect") && $("bcCoverSelect").value ? [$("bcCoverSelect").value] : [];
      const r = ui.orders.breakContact(x, y, cov);
      if (!r.ok) flash(r.reason);
      else { setRadialPrompt(null); flash("Приказ: отход с прикрытием"); }
      refresh();
      return;
    }
    if (ui.orders.orderType === "hold") { flash("Выбран приказ «Удерживать». Для движения выберите «Движение» или «Скрытное движение»."); return; }
    // S2.0-5: щелчок сразу отдаёт приказ, как на этапе 1; подтверждение остаётся только у конца хода
    const p = ui.orders.propose(x, y, shift);
    if (p && !p.ok) flash(p.reason);
    else if (p && p.ok) {
      const r = ui.orders.confirm();
      if (!r.ok) flash(r.reason);
      else setRadialPrompt(null);
    }
  } else {
    showCellInfo(x, y);
  }
  refresh();
}

function showCellInfo(x, y) {
  const c = ui.map.cell(x, y);
  if (!c) return;
  const el = $("info");
  el.innerHTML = cellInfoHtml(x, y, c, ui.ground);
  el.style.display = "block";
  $("infoClose").onclick = () => { el.style.display = "none"; };
}

function bindInput() {
  const canvas = $("map");
  let drag = null, moved = false, button = 0;
  canvas.addEventListener("mousedown", (e) => {
    drag = { x: e.clientX, y: e.clientY, c: ui.map.getCenterPx() };
    moved = false; button = e.button;
    canvas.classList.add("drag");
  });
  window.addEventListener("mousemove", (e) => {
    if (drag) {
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 3) moved = true;
      if (moved) ui.map.setCenterPx(drag.c[0] - (e.clientX - drag.x), drag.c[1] - (e.clientY - drag.y));
    }
    if (e.target === canvas) {
      const c = ui.map.cellAtScreen(e.clientX, e.clientY);
      const changed = JSON.stringify(c) !== JSON.stringify(ui.hover) || ui.hoverShift !== e.shiftKey;
      ui.hover = c; ui.hoverShift = e.shiftKey;
      if (changed) { updateExplain(); ui.map.draw(); }
    }
  });
  window.addEventListener("mouseup", (e) => {
    canvas.classList.remove("drag");
    if (drag && !moved && e.target === canvas) {
      const c = ui.map.cellAtScreen(e.clientX, e.clientY);
      if (c) handleClick(c, button, e.shiftKey);
    }
    drag = null;
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("mouseleave", () => { ui.hover = null; updateExplain(); ui.map.draw(); });
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); setZoom(ui.map.zoom + (e.deltaY < 0 ? 1 : -1), e.clientX, e.clientY); }, { passive: false });

  // Сенсорное управление картой: 1 палец — панорамирование, 2 пальца — зум щипком вокруг центра, короткий тап (<10px) — выбор/приказ
  let touchState = null;
  const touchDist = (t0, t1) => Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
  const touchMid = (t0, t1) => [(t0.clientX + t1.clientX) / 2, (t0.clientY + t1.clientY) / 2];
  canvas.addEventListener("touchstart", (e) => {
    if (e.touches.length === 1) {
      const t = e.touches[0];
      touchState = {
        mode: "pan",
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        lastY: t.clientY,
        center: ui.map.getCenterPx(),
        moved: false,
        hadPinch: false,
      };
    } else if (e.touches.length === 2) {
      e.preventDefault();
      const [t0, t1] = [e.touches[0], e.touches[1]];
      const mid = touchMid(t0, t1);
      touchState = {
        mode: "pinch",
        startDist: Math.max(10, touchDist(t0, t1)),
        startZoom: ui.map.zoom,
        lastMid: mid,
        moved: true,
        hadPinch: true,
      };
    }
  }, { passive: false });

  canvas.addEventListener("touchmove", (e) => {
    if (!touchState) return;
    if (e.touches.length === 2) {
      e.preventDefault();
      const [t0, t1] = [e.touches[0], e.touches[1]];
      const dist = Math.max(10, touchDist(t0, t1));
      const mid = touchMid(t0, t1);
      if (touchState.mode !== "pinch") {
        touchState = { mode: "pinch", startDist: dist, startZoom: ui.map.zoom, lastMid: mid, moved: true, hadPinch: true };
        return;
      }
      const dx = mid[0] - touchState.lastMid[0];
      const dy = mid[1] - touchState.lastMid[1];
      if (Math.abs(dx) + Math.abs(dy) > 0.5) ui.map.panBy(-dx, -dy);
      touchState.lastMid = mid;
      const targetZ = Math.max(12, Math.min(17, Math.round(touchState.startZoom + Math.log2(dist / touchState.startDist))));
      if (targetZ !== ui.map.zoom) setZoom(targetZ, mid[0], mid[1]);
    } else if (e.touches.length === 1 && touchState.mode === "pan") {
      e.preventDefault();
      const t = e.touches[0];
      const dx = t.clientX - touchState.startX;
      const dy = t.clientY - touchState.startY;
      touchState.lastX = t.clientX;
      touchState.lastY = t.clientY;
      if (Math.hypot(dx, dy) >= 10) touchState.moved = true;
      if (touchState.moved) ui.map.setCenterPx(touchState.center[0] - dx, touchState.center[1] - dy);
    }
  }, { passive: false });

  canvas.addEventListener("touchend", (e) => {
    if (!touchState) return;
    if (e.touches.length === 0) {
      if (!touchState.moved && !touchState.hadPinch) {
        e.preventDefault();
        const c = ui.map.cellAtScreen(touchState.lastX, touchState.lastY);
        if (c) handleClick(c, 0, false);
      }
      touchState = null;
    } else if (e.touches.length === 1 && touchState.mode === "pinch") {
      const t = e.touches[0];
      touchState = {
        mode: "pan",
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        lastY: t.clientY,
        center: ui.map.getCenterPx(),
        moved: true,
        hadPinch: true,
      };
    }
  }, { passive: false });

  canvas.addEventListener("touchcancel", () => { touchState = null; });
  window.addEventListener("resize", () => { ui.map.resize(); if (ui.geo25d && ui.viewMode === "25d") ui.geo25d.resize(); updateStatus(); });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && ui.orders.selectedId && V().phase === "plan") { ui.orders.select(null); refresh(); }
    if (e.key === "Shift") { ui.hoverShift = true; ui.map.draw(); }
  });
  window.addEventListener("keyup", (e) => { if (e.key === "Shift") { ui.hoverShift = false; ui.map.draw(); } });

  const setZoom = (z, sx, sy) => { ui.map.setZoom(z, sx, sy); updateStatus(); };
  const doZoomIn = () => { if (ui.viewMode === "25d" && ui.geo25d) ui.geo25d.zoomBy(0.76); else setZoom(ui.map.zoom + 1); };
  const doZoomOut = () => { if (ui.viewMode === "25d" && ui.geo25d) ui.geo25d.zoomBy(1.32); else setZoom(ui.map.zoom - 1); };
  const centerMapOn = (col, row, z) => {
    ui.map.centerOn(col, row, z);
    if (ui.viewMode === "25d" && ui.geo25d) ui.geo25d.centerOnHex(col, row, 105);
  };
  $("zin").onclick = doZoomIn;
  $("zout").onclick = doZoomOut;
  if ($("topoUnderlay")) $("topoUnderlay").onchange = (e) => setTopoUnderlay(e.target.checked);
  $("grid").onchange = (e) => { ui.map.setGrid(e.target.checked); if (ui.geo25d) ui.geo25d.setGrid(e.target.checked); };
  const setPassability = (enabled) => {
    const on = !!enabled;
    if (ui.map) ui.map.setDebug(on);
    if ($("debug")) $("debug").checked = on;
    if ($("legend")) $("legend").style.display = on ? "block" : "none";
    if (ui.geo25d) ui.geo25d.setPassability(on);
    if ($("g25PassBtn")) $("g25PassBtn").classList.toggle("active", on);
  };
  $("debug").onchange = (e) => setPassability(e.target.checked);
  $("units").onchange = (e) => { ui.showUnits = e.target.checked; ui.map.draw(); if (ui.geo25d) ui.geo25d.setUnits(e.target.checked); };
  $("airport").onclick = () => { const c = squareToHex(63, 25); centerMapOn(c[0], c[1], 15); };
  $("hostomel").onclick = () => { const c = squareToHex(111, 42); centerMapOn(c[0], c[1], 15); };
  $("bucha").onclick = () => { const c = squareToHex(77, 84); centerMapOn(c[0], c[1], 15); };
  $("all").onclick = () => { ui.map.fitAll(); if (ui.viewMode === "25d" && ui.geo25d) ui.geo25d.fitAll(); updateStatus(); };

  if ($("btnToggle25d")) $("btnToggle25d").onclick = () => setViewMode(ui.viewMode === "25d" ? "2d" : "25d");
  if ($("mToggle25d")) $("mToggle25d").onclick = () => setViewMode(ui.viewMode === "25d" ? "2d" : "25d");
  if ($("g25TopoBtn")) $("g25TopoBtn").onclick = () => { if (ui.geo25d) setTopoUnderlay(!ui.geo25d.getTopoUnderlay()); };
  if ($("g25PassBtn")) $("g25PassBtn").onclick = () => setPassability(!(ui.map ? ui.map.showDebug : false));
  if ($("g25Cam25d")) $("g25Cam25d").onclick = () => {
    if (!ui.geo25d) return;
    ui.geo25d.setPreset("25d");
    $("g25Cam25d").classList.add("active");
    if ($("g25CamTop")) $("g25CamTop").classList.remove("active");
  };
  if ($("g25CamTop")) $("g25CamTop").onclick = () => {
    if (!ui.geo25d) return;
    ui.geo25d.setPreset("top");
    $("g25CamTop").classList.add("active");
    if ($("g25Cam25d")) $("g25Cam25d").classList.remove("active");
  };
  if ($("g25LightBtn")) $("g25LightBtn").onclick = () => {
    if (!ui.geo25d) return;
    const mode = ui.geo25d.cycleLighting();
    const labels = { day: "День", dusk: "Сумерки", thermal: "ТПВ" };
    $("g25LightBtn").textContent = labels[mode] || mode;
  };
  if ($("g25DemSlider")) $("g25DemSlider").oninput = (e) => {
    if (ui.geo25d) ui.geo25d.setExaggeration(parseFloat(e.target.value));
  };
  if ($("g25ZoomIn")) $("g25ZoomIn").onclick = doZoomIn;
  if ($("g25ZoomOut")) $("g25ZoomOut").onclick = doZoomOut;
  $("wprev").onclick = () => { ui.weatherTurn = Math.max(1, ui.weatherTurn - 1); showWeather(ui.data.weather, ui.weatherTurn); };
  $("wnext").onclick = () => { ui.weatherTurn = Math.min(ui.data.scenario.turns || ui.data.weather.turns.length, ui.weatherTurn + 1); showWeather(ui.data.weather, ui.weatherTurn); };

  $("endTurn").onclick = () => requestEndPlanning();
  $("explainToggle").onclick = () => {
    const box = $("explain");
    const collapsed = box.classList.toggle("collapsed");
    // на 1280×800 два открытых разбора не помещаются: открыт только один
    if (!collapsed) setDetectCollapsed(true);
    $("explainToggle").textContent = collapsed ? "▸" : "▾";
    $("explainToggle").title = collapsed ? "Развернуть" : "Свернуть";
  };
  $("btnMove").onclick = () => { ui.orders.setOrderType("move"); refresh(); };
  $("btnCovert").onclick = () => { ui.orders.setOrderType("covertMove"); refresh(); };
  $("btnHold").onclick = () => { ui.orders.hold(); refresh(); };
  $("btnObserve").onclick = () => { ui.orders.setOrderType("observe"); refresh(); };
  $("observeWidth").onchange = (e) => {
    const w = Number(e.target.value);
    ui.orders.setObserveWidth(w);
    e.target.value = ui.orders.observeWidth || "";
    refresh();
  };
  $("detectToggle").onclick = () => {
    const open = $("detect").classList.contains("collapsed");
    setDetectCollapsed(!open);
    if (open) setExplainCollapsed(true);
  };
  $("btnCancel").onclick = () => {
    const sel = ui.orders.selectedId;
    ui.orders.cancel();
    if (sel && ui.orders.standingOf(sel)) ui.orders.cancelFirePrep();
    refresh();
  };
  $("btnFire").onclick = () => { ui.orders.setOrderType("fire"); refresh(); };
  $("btnFirePrep").onclick = () => { ui.orders.setOrderType("firePrep"); refresh(); };
  $("btnBreakContact").onclick = () => { ui.orders.setOrderType("breakContact"); refresh(); };
  $("btnRest").onclick = () => { const r = ui.orders.rest(); if (!r.ok) flash(r.reason); refresh(); };
  $("btnSleep").onclick = () => { const r = ui.orders.sleep(); if (!r.ok) flash(r.reason); refresh(); };
  if ($("btnDig")) $("btnDig").onclick = () => { const r = ui.orders.dig(); if (!r.ok) flash(r.reason); else flash("Приказ: окапывание позиции"); refresh(); };
  if ($("btnLayMines")) $("btnLayMines").onclick = () => { const r = ui.orders.layMines("controllable"); if (!r.ok) flash(r.reason); else flash("Приказ: установка управляемого минного поля"); refresh(); };
  if ($("btnToggleMines")) $("btnToggleMines").onclick = () => { const r = ui.orders.toggleMines(); if (!r.ok) flash(r.reason); else flash("Приказ: переключение управляемого минного поля"); refresh(); };
  if ($("btnBreach")) $("btnBreach").onclick = () => { const r = ui.orders.breach("manual"); if (!r.ok) flash(r.reason); else flash("Приказ: проделывание прохода в минном поле"); refresh(); };
  $("btnSplit").onclick = () => {
    const row = $("splitRow");
    row.style.display = row.style.display === "block" ? "none" : "block";
  };
  $("btnSplitHalf").onclick = () => {
    const s = V();
    const sel = ui.orders.selectedId ? s.units.find((u) => u.id === ui.orders.selectedId) : null;
    if (!sel) return;
    const n = sel.composition && sel.composition.personnel ? sel.composition.personnel.current : 0;
    if (n < 2) return;
    const a = Math.floor(n / 2), b = n - a;
    const r = ui.game.splitUnit({ unitId: sel.id, parts: [{ personnel: a, splitRole: "maneuver", keepVehicles: true }, { personnel: b, splitRole: "fire" }] });
    if (!r.ok) flash(r.reason);
    else { markImmediateAction(); $("splitRow").style.display = "none"; ui.orders.select(r.units[0].id); }
    refresh();
  };
  $("btnSplitSingle").onclick = () => {
    const s = V();
    const sel = ui.orders.selectedId ? s.units.find((u) => u.id === ui.orders.selectedId) : null;
    if (!sel) return;
    const n = sel.composition && sel.composition.personnel ? sel.composition.personnel.current : 0;
    if (n < 2) return;
    const icon = $("splitIconSelect") ? $("splitIconSelect").value : "rifle";
    const r = ui.game.splitUnit({ unitId: sel.id, parts: [{ personnel: n - 1, splitRole: "maneuver", keepVehicles: true }, { personnel: 1, splitRole: "single", weaponIcon: icon }] });
    if (!r.ok) flash(r.reason);
    else { markImmediateAction(); $("splitRow").style.display = "none"; ui.orders.select(r.units[1].id); }
    refresh();
  };
  $("btnMerge").onclick = () => {
    const s = V();
    const sel = ui.orders.selectedId ? s.units.find((u) => u.id === ui.orders.selectedId) : null;
    if (!sel) return;
    const parts = s.units.filter((u) => u.alive && u.side === sel.side && u.x === sel.x && u.y === sel.y && (u.rootUnitId || u.id) === (sel.rootUnitId || sel.id));
    if (parts.length < 2) return;
    const r = ui.game.mergeUnits({ unitIds: parts.map((p) => p.id) });
    if (!r.ok) flash(r.reason);
    else { markImmediateAction(); ui.orders.select(r.unit.id); }
    refresh();
  };
  $("btnFireConfirm").onclick = () => { const r = ui.orders.confirmFire(); if (!r.ok) flash(r.reason); refresh(); };
  $("btnFireDiscard").onclick = () => { ui.orders.discardFire(); refresh(); };
  $("btnPrepCancel").onclick = () => { const r = ui.orders.cancelFirePrep(); if (!r.ok) flash(r.reason); refresh(); };
  $("prepWidth").onchange = (e) => { ui.orders.setPrepWidth(Number(e.target.value)); e.target.value = ui.orders.prepWidth; refresh(); };
  $("prepRange").onchange = (e) => { ui.orders.setPrepRange(Number(e.target.value)); e.target.value = ui.orders.prepRange || ""; refresh(); };
  document.querySelectorAll('input[name="onContact"]').forEach((r) => r.addEventListener("change", (e) => {
    if (!e.target.checked) return;
    const res = ui.orders.setOnContact(e.target.value);
    if (!res.ok) flash(res.reason);
    refresh();
  }));
  $("combatRoad").onchange = (e) => { ui.orders.setCombatOnRoad(e.target.checked); refresh(); };
  $("handoverNext").onclick = continueHandover;
  $("again").onclick = () => showMenu(false);
  $("toMenu").onclick = () => showMenu(true);
  if ($("mToMenu")) $("mToMenu").onclick = () => showMenu(true);
  if ($("mEndTurn")) $("mEndTurn").onclick = () => requestEndPlanning();
  if ($("mZoomIn")) $("mZoomIn").onclick = doZoomIn;
  if ($("mZoomOut")) $("mZoomOut").onclick = doZoomOut;
  if ($("mCenter")) $("mCenter").onclick = () => {
    const sel = ui.orders.selectedId ? V().units.find((u) => u.id === ui.orders.selectedId) : null;
    if (sel) centerMapOn(sel.x, sel.y, Math.max(ui.map.zoom, 15));
    else { const c = squareToHex(66, 26); centerMapOn(c[0], c[1], 14); }
  };
  if ($("mWeatherToggle")) $("mWeatherToggle").onclick = () => {
    $("weather").classList.toggle("mobile-open");
  };
  $("unitList").addEventListener("click", (e) => {
    const row = e.target.closest(".uRow");
    if (!row) return;
    const u = V().units.find((q) => q.id === row.dataset.id);
    if (!u) return;
    ui.orders.select(u.id);
    ui.detTarget = null;
    ui.map.centerOn(u.x, u.y);
    if (ui.viewMode === "25d" && ui.geo25d) ui.geo25d.centerOnHex(u.x, u.y, 95);
    refresh();
  });
  $("saveExport").onclick = exportSave;
  $("saveLocal").onclick = saveLocal;
  $("loadLocal").onclick = loadLocal;
  $("loadImport").onclick = () => $("importFile").click();
  // menuLoad подключён через initMainMenu
  $("importFile").onchange = (e) => { if (e.target.files[0]) importFile(e.target.files[0]); e.target.value = ""; };
}

// ---------------- Этап 1 ISTAR (слой карты, карточка контакта, матрица задач) ----------------
ui.istarVisible = true;
const istarMatrixCache = {};
function istarMatrixForSide(side) {
  if (ui.game && typeof ui.game.viewFor === "function") {
    try { const ev = ui.game.viewFor(side); if (ev && ev.istarMatrix && Array.isArray(ev.istarMatrix.zones)) { istarMatrixCache[side] = ev.istarMatrix; return ev.istarMatrix; } } catch (_) {}
  }
  if (istarMatrixCache[side]) return istarMatrixCache[side];
  const tpl = ui.data && ui.data.istarTemplate;
  let m = createIstarMatrix({ side });
  const zones = (tpl && Array.isArray(tpl.zones)) ? tpl.zones.slice(0, 3) : [];
  for (const z of zones) { try { const r = addZone(m, z); if (r && r.matrix) m = r.matrix; else if (r && r.zones) m = r; } catch (_) {} }
  const tasks = (tpl && Array.isArray(tpl.tasks)) ? tpl.tasks.slice(0, 3) : [];
  for (const t of tasks) { try { const r = addTask(m, t); if (r && r.matrix) m = r.matrix; else if (r && r.tasks) m = r; } catch (_) {} }
  istarMatrixCache[side] = m;
  if (ui.game && typeof ui.game.setIstarMatrix === "function") ui.game.setIstarMatrix(side, m);
  return m;
}
function istarZonesForSide(side, view) {
  if (view && view.istarMatrix && Array.isArray(view.istarMatrix.zones) && view.istarMatrix.zones.length) return view.istarMatrix.zones;
  const m = istarMatrixCache[side];
  return m && Array.isArray(m.zones) ? m.zones : [];
}
function initIstarUi(canvas) {
  ui.istarLayer = createIstarLayer({ canvas, view: { map: ui.map }, container: document.body, bindPointer: false });
  // Этап 2 ISTAR: мобильный редактор зон NAI/TAI и матрицы задач.
  try {
    ui.istarEditor = createIstarEditor({
      engine: istarTasks,
      layer: ui.istarLayer,
      map: ui.map,
      canvas,
      container: document.body,
      bindPointer: false,
      showLauncher: false,
      side: ui.viewSide || "zsu",
      getMatrix: () => { const v = ui.game ? V() : null; const side = (v && v.side) || ui.viewSide || "zsu"; return istarMatrixForSide(side); },
      getUnits: () => { try { const v = V(); return (v.units || []).filter((u) => u.side === v.side && !u.contact); } catch (_) { return []; } },
      getTurn: () => { try { return V().turn; } catch (_) { return 0; } },
      onChange: (matrix) => {
        if (!matrix) return;
        const side = matrix.side || ui.viewSide || "zsu";
        istarMatrixCache[side] = matrix;
        if (ui.game && typeof ui.game.setIstarMatrix === "function") ui.game.setIstarMatrix(side, matrix);
        if (ui.istarLayer) ui.istarLayer.setZones(matrix.zones || []);
        refresh();
      },
      onRequestRedraw: () => { if (ui.map) ui.map.draw(); },
    });
  } catch (e) { console.warn("ISTAR editor", e); ui.istarEditor = null; }
}

// Синхронизация редактора с состоянием игры: матрица стороны и уведомления командиру.
const istarNotifiedSeen = new Set();
function syncIstarEditor() {
  if (!ui.istarEditor || !ui.game) return;
  let v;
  try { v = V(); } catch (_) { return; }
  if (!v) return;
  const side = v.side || ui.viewSide || "zsu";
  if (v.istarMatrix && Array.isArray(v.istarMatrix.zones)) {
    istarMatrixCache[side] = v.istarMatrix;
    if (!ui.istarEditor.isPlacing()) {
      const cur = ui.istarEditor.matrix;
      if (JSON.stringify(cur && { z: cur.zones, t: cur.tasks, s: cur.side }) !== JSON.stringify({ z: v.istarMatrix.zones, t: v.istarMatrix.tasks, s: v.istarMatrix.side })) {
        ui.istarEditor.setState(v.istarMatrix);
      }
    }
  }
  ui.istarEditor.setTurn(v.turn);
  const notes = Array.isArray(v.istarNotifications) ? v.istarNotifications.filter((n) => n && (!n.side || n.side === side)) : [];
  const fresh = notes.filter((n) => { const k = side + "|" + (n.id || [n.type, n.taskId, n.turn].join("|")); if (istarNotifiedSeen.has(k)) return false; istarNotifiedSeen.add(k); return true; });
  if (fresh.length) ui.istarEditor.notify(fresh);
}

// ---------------- старт ----------------
async function main() {
  const canvas = $("map");
  ui.map = createMap(canvas, { drawOverlay, onStatus: updateStatus });
  try { initIstarUi(canvas); } catch (e) { console.warn("ISTAR layer", e); }
  ui.map.resize();
  try {
    ui.data = await loadData();
  } catch (e) {
    $("status").textContent = "Ошибка загрузки данных: " + e.message;
    return;
  }
  newGame();
  ui.ground = ui.game.getDataInfo().ground || (ui.data.weather.ground && ui.data.weather.ground.state) || "dry";
  ui.map.setCells(ui.data.cells.cells, ui.ground);
  $("legendGround").textContent = "Состояние грунта: " + (GROUND_RU[ui.ground] || ui.ground) + ". Цвета и множители — для этого состояния.";
  showWeather(ui.data.weather, 1);
  setSymbolReadyCallback(() => {
    if (ui.map) ui.map.draw();
    const s = V();
    const sel = ui.orders && ui.orders.selectedId ? s.units.find((u) => u.id === ui.orders.selectedId) : null;
    if (sel) drawCardSymbol(sel);
  });
  ui.defaultScenario = ui.data.scenario;
  const { campaignData, scenariosIndex, planningData } = await loadCampaignAndPlanningData();
  ui.campaignData = campaignData;
  ui.scenariosIndex = scenariosIndex;
  ui.planningData = planningData;
  ui.campaignState = campaignData ? loadCampaignState(campaignData) : null;

  ui.tutorialCoach = createTutorialCoach({
    onFocusHex: (x, y) => {
      if (ui.map) ui.map.centerOn(x, y, 15);
      if (ui.viewMode === "25d" && ui.geo25d) ui.geo25d.centerOnHex(x, y, 95);
    },
    onOpenRef: () => { if (ui.mdmpCtrl) ui.mdmpCtrl.openPlanningRef("mdmp"); },
  });

  // Встроенное планирование ТВД: подгружаем сценарий выбранной миссии/сектора, чтобы показать реальные подразделения.
  async function openTvdPlanning(sectorId, missionType = "attack", opts = {}) {
    let scenarioId = opts.scenarioId || null;
    if (!scenarioId) {
      const sec = (ui.campaignData && ui.campaignData.sectors || []).find((x) => x.id === sectorId);
      scenarioId = (sec && sec.scenarioId) || "hostomel_2022_02_24";
    }
    let scenario = null;
    try { scenario = await loadScenarioById(scenarioId); } catch (_) { scenario = null; }
    const missions = (ui.scenariosIndex && ui.scenariosIndex.missions) || [];
    const mission = opts.mission || missions.find((m) => m.id === scenarioId) || null;
    if (ui.campaignCtrl) ui.campaignCtrl.close();
    if (ui.mdmpCtrl) ui.mdmpCtrl.open(sectorId, missionType, { ...opts, scenarioId, scenario, mission });
  }

  ui.mdmpCtrl = initMdmpScreen({
    container: $("mdmpScreen"),
    refModal: $("planningRefModal"),
    reportModal: $("campaignReportModal"),
    planningData,
    getCampaignState: () => ui.campaignState,
    onBackToCampaign: () => { if (ui.campaignCtrl) ui.campaignCtrl.open(); },
    onBackToMenu: () => showMenu(hasActiveBattle()),
    onLaunchBattle: (mdmpContext) => {
      const sec = (ui.campaignData && ui.campaignData.sectors || []).find((s) => s.id === mdmpContext?.sectorId);
      const scenId = mdmpContext?.scenarioId || (sec && sec.scenarioId) || "hostomel_2022_02_24";
      startScenarioMatch(scenId, "zsu", mdmpContext);
    },
  });

  ui.campaignCtrl = campaignData ? initCampaignScreen({
    container: $("campaignScreen"),
    campaignData,
    getState: () => ui.campaignState,
    setState: (next) => { ui.campaignState = next; },
    onBackToMenu: () => showMenu(hasActiveBattle()),
    onOpenMdmp: (sectorId, missionType, opts = {}) => {
      openTvdPlanning(sectorId, missionType, { ...opts, fromSector: true });
    },
    onOpenReference: () => {
      if (ui.mdmpCtrl) ui.mdmpCtrl.openPlanningRef("mdmp");
    },
    missions: (scenariosIndex && scenariosIndex.missions) || [],
    onPlanMission: (mission, extra = null) => {
      const sectorId = (extra && extra.sectorId) || (mission && mission.sectorId) || "hostomel_bucha_irpin";
      const scenarioId = (extra && extra.scenarioId) || (mission && mission.id) || null;
      const missionType = (extra && extra.missionType) || "defend";
      openTvdPlanning(sectorId, missionType, { scenarioId, mission, fromSector: !!extra });
    },
    onStartTutorial: () => startScenarioMatch("tutorial_full_mechanics", "zsu"),
    onLaunchDirectScenario: (scenId, mode) => startScenarioMatch(scenId, mode || "zsu"),
  }) : null;

  function syncVictoryModeButtons() {
    document.querySelectorAll("[data-victory-mode]").forEach((b) => {
      const on = b.getAttribute("data-victory-mode") === ui.victoryMode;
      b.classList.toggle("active", on);
      b.setAttribute("aria-checked", on ? "true" : "false");
    });
  }
  document.querySelectorAll("[data-victory-mode]").forEach((b) => {
    b.addEventListener("click", () => { ui.victoryMode = b.getAttribute("data-victory-mode"); syncVictoryModeButtons(); });
  });
  syncVictoryModeButtons();
  if ($("victoryModeStart")) $("victoryModeStart").onclick = () => startScenarioMatch("hostomel_2022_02_24", "hotseat");

  function openAarModal() {
    if (ui.tutorialCoach) ui.tutorialCoach.recordEvent("ui_ref_or_aar");
    if (!ui.game || !$("aarModal")) return null;
    return renderAarModal($("aarModal"), ui.game.getState(), ui.initialBattleSnapshot, ui.mdmpContext, {
      viewerSide: ui.viewSide || "zsu",
      onSendToCampaign: (aar, campOutcome) => {
        if (!ui.mdmpCtrl || !ui.mdmpContext) return;
        const stats = {
          casualtiesPct: campOutcome && typeof campOutcome.casualtiesPct === "number"
            ? campOutcome.casualtiesPct
            : estimateBattleStatsForReport().casualtiesPct,
          suggestedResult: (campOutcome && campOutcome.result) || estimateBattleStatsForReport().suggestedResult,
          aarOutcome: campOutcome,
        };
        ui.mdmpCtrl.openReportModal(ui.mdmpContext, stats, () => {
          ui.mdmpContext = null;
          applyMdmpBattleContext(null);
          $("menu").style.display = "none";
          if (ui.campaignCtrl) ui.campaignCtrl.open();
        });
      },
    });
  }

  if ($("btnJfs")) {
    $("btnJfs").addEventListener("click", () => {
      ui.jfsOpen = !ui.jfsOpen;
      if (!ui.jfsOpen) ui.jfsEffectId = null;
      refresh();
    });
  }
  if ($("btnCausalLog")) {
    $("btnCausalLog").addEventListener("click", () => {
      const det = $("logDetails");
      if (det) {
        det.open = !det.open;
        if (det.open) det.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      refresh();
    });
  }
  if ($("btnAar")) {
    $("btnAar").addEventListener("click", () => { openAarModal(); });
  }
  if ($("btnResultAar")) {
    $("btnResultAar").addEventListener("click", () => {
      $("result").style.display = "none";
      openAarModal();
    });
  }

  const repBtn = $("btnCampaignReport");
  if (repBtn) {
    repBtn.addEventListener("click", () => {
      if (!ui.mdmpCtrl || !ui.mdmpContext) return;
      openAarModal();
    });
  }

  ui.menuCtrl = initMainMenu({
    hasActiveBattle,
    hasSavedGame: () => { try { return !!localStorage.getItem(LS_KEY); } catch (_) { return false; } },
    onResumeBattle: resumeBattle,
    onLoadSaved: () => { loadLocal(); if (ui.menuCtrl) ui.menuCtrl.syncMenuButtons(); },
    onOpenCampaign: () => { $("menu").style.display = "none"; if (ui.campaignCtrl) ui.campaignCtrl.open(); },
  });

  ui.radial = createRadialMenu({
    onAction: handleRadialAction,
    onClose: () => {},
  });
  if ($("radialPromptCancel")) {
    $("radialPromptCancel").addEventListener("click", () => {
      setRadialPrompt(null);
      ui.jfsEffectId = null;
      ui.radialAutoFire = false;
      if (ui.orders) ui.orders.setOrderType("move");
      refresh();
    });
  }
  if ($("tacBtnMenu")) {
    $("tacBtnMenu").addEventListener("click", () => {
      closeTacPopovers();
      if (ui.radial) ui.radial.close(false);
      if ($("tools")) $("tools").classList.toggle("tac-open");
      $("tacBtnMenu").classList.toggle("active", !!($("tools") && $("tools").classList.contains("tac-open")));
    });
  }
  if ($("tacBtn25d")) {
    $("tacBtn25d").addEventListener("click", () => {
      if (ui.radial) ui.radial.close(false);
      setViewMode(ui.viewMode === "25d" ? "2d" : "25d");
    });
  }
  if ($("tacBtnTopo")) {
    $("tacBtnTopo").addEventListener("click", () => {
      const on = ui.viewMode === "25d"
        ? !(ui.geo25d && ui.geo25d.getTopoUnderlay())
        : !(ui.map && ui.map.showTopoUnderlay);
      setTopoUnderlay(on);
      updateTacHud();
    });
  }
  if ($("tacZoomIn")) {
    $("tacZoomIn").addEventListener("click", () => {
      if (ui.viewMode === "25d" && ui.geo25d) ui.geo25d.zoomBy(0.8);
      else if (ui.map) ui.map.setZoom(ui.map.zoom + 1);
      updateTacHud();
    });
  }
  if ($("tacZoomOut")) {
    $("tacZoomOut").addEventListener("click", () => {
      if (ui.viewMode === "25d" && ui.geo25d) ui.geo25d.zoomBy(1.25);
      else if (ui.map) ui.map.setZoom(ui.map.zoom - 1);
      updateTacHud();
    });
  }
  if ($("tacBtnCenter")) {
    $("tacBtnCenter").addEventListener("click", () => {
      const s = V();
      const sel = ui.orders && ui.orders.selectedId ? s.units.find((u) => u.id === ui.orders.selectedId) : null;
      const target = sel ? [sel.x, sel.y] : squareToHex(63, 25);
      if (ui.viewMode === "25d" && ui.geo25d) ui.geo25d.centerOnHex(target[0], target[1], 105);
      else if (ui.map) ui.map.centerOn(target[0], target[1], 15);
    });
  }
  if ($("tacDockLayers")) {
    $("tacDockLayers").addEventListener("click", () => {
      const rail = $("tacLayersRail");
      if (!rail) return;
      const wasOpen = rail.classList.contains("open");
      closeTacPopovers();
      if (!wasOpen) {
        rail.classList.add("open");
        $("tacDockLayers").classList.add("active");
        updateTacHud();
      }
    });
  }
  if ($("tacLayersRail")) {
    $("tacLayersRail").querySelectorAll(".tac-layer-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const layer = btn.getAttribute("data-layer");
        if (layer === "units") {
          ui.showUnits = !ui.showUnits;
          if ($("units")) $("units").checked = ui.showUnits;
          if (ui.geo25d) ui.geo25d.setUnits(ui.showUnits);
        } else if (layer === "grid" && ui.map) {
          ui.map.showGrid = !ui.map.showGrid;
          if ($("grid")) $("grid").checked = ui.map.showGrid;
          if (ui.geo25d) ui.geo25d.setGrid(ui.map.showGrid);
        } else if (layer === "passability" && ui.map) {
          ui.map.showDebug = !ui.map.showDebug;
          if ($("debug")) $("debug").checked = ui.map.showDebug;
          if (ui.geo25d) ui.geo25d.setPassability(ui.map.showDebug);
        } else if (layer === "topo") {
          const on = ui.viewMode === "25d"
            ? !(ui.geo25d && ui.geo25d.getTopoUnderlay())
            : !(ui.map && ui.map.showTopoUnderlay);
          setTopoUnderlay(on);
        } else if (layer === "mode25d") {
          setViewMode(ui.viewMode === "25d" ? "2d" : "25d");
        } else if (layer === "weather" && $("weather")) {
          $("weather").classList.toggle("mobile-open");
        } else if (layer === "istar") {
          ui.istarVisible = ui.istarVisible === false;
          btn.classList.toggle("active", ui.istarVisible);
          btn.setAttribute("aria-pressed", String(ui.istarVisible));
          if (ui.istarLayer) ui.istarLayer.setVisible(ui.istarVisible);
        } else if (layer === "istarEditor") {
          if (ui.istarEditor) {
            const v = ui.game ? V() : null;
            const side = (v && v.side) || ui.viewSide || "zsu";
            ui.istarEditor.setState(istarMatrixForSide(side));
            ui.istarEditor.open("zones");
          }
        } else if (layer === "istarMatrix") {
          if (ui.istarLayer && ui.game) {
            const v = V();
            const side = v.side || ui.viewSide || "zsu";
            ui.istarLayer.setMatrix(istarMatrixForSide(side));
            ui.istarLayer.openTaskMatrix();
          }
        }
        refresh();
      });
    });
  }
  if ($("tacDockJfs")) {
    $("tacDockJfs").addEventListener("click", () => {
      closeTacPopovers();
      ui.jfsOpen = !ui.jfsOpen;
      if (ui.jfsOpen && $("tools")) $("tools").classList.add("tac-open");
      else if (!ui.jfsOpen) ui.jfsEffectId = null;
      refresh();
    });
  }
  if ($("tacDockLog")) {
    $("tacDockLog").addEventListener("click", () => {
      closeTacPopovers();
      if ($("tools")) $("tools").classList.add("tac-open");
      const det = $("logDetails");
      if (det) {
        det.open = true;
        det.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      refresh();
    });
  }
  if ($("tacDockUnits")) {
    $("tacDockUnits").addEventListener("click", () => {
      openUnitListDrawer();
    });
  }
  if ($("tacDockEndTurn")) {
    $("tacDockEndTurn").addEventListener("click", () => {
      closeTacPopovers();
      if (ui.radial) ui.radial.close(false);
      setRadialPrompt(null);
      requestEndPlanning();
    });
  }

  bindInput();
  { const c = squareToHex(63, 25); ui.map.centerOn(c[0], c[1], 15); }
  $("menu").style.display = "flex";
  ui.menuCtrl.syncMenuButtons();
  refresh();
  updateStatus();

  window.HostomelUI = {
    ui,
    game: () => ui.game,
    state: () => V(),
    view: (side) => ui.game.viewFor(side),
    start: startMatch,
    startScenario: startScenarioMatch,
    openCampaign: () => { $("menu").style.display = "none"; if (ui.campaignCtrl) ui.campaignCtrl.open(); },
    openMdmp: (sectorId = "hostomel_bucha_irpin", missionType = "counterattack") => { $("menu").style.display = "none"; openTvdPlanning(sectorId, missionType, { fromSector: true }); },
    openPlanningRef: (tab = "mdmp") => { if (ui.mdmpCtrl) ui.mdmpCtrl.openPlanningRef(tab); },
    select(id) { ui.orders.select(id); refresh(); },
    setOrderType(t) { ui.orders.setOrderType(t); refresh(); },
    propose(x, y, append) { const p = ui.orders.propose(x, y, !!append); refresh(); return p; },
    confirm() { const r = ui.orders.confirm(); refresh(); return r; },
    hold() { const r = ui.orders.hold(); refresh(); return r; },
    endPlanning, continueHandover,
    centerOn: (c, r, z) => { ui.map.centerOn(c, r, z); if (ui.viewMode === "25d" && ui.geo25d) ui.geo25d.centerOnHex(c, r, 105); },
    setViewMode,
    getViewMode: () => ui.viewMode || "2d",
    setTopoUnderlay,
    geo25d: () => ui.geo25d,
    radial: () => ui.radial,
    screenOf(x, y) { return ui.map.center(x, y); },
    save: () => ui.game.save(),
    load: applySave,
    saveLocal, loadLocal,
    mapState: () => ({ zoom: ui.map.zoom, tiles: ui.map.tileStats() }),
    fire: {
      propose(x, y, weapon) { const r = ui.orders.proposeFire(x, y, weapon); refresh(); return r; },
      confirm() { const r = ui.orders.confirmFire(); refresh(); return r; },
      pending: () => ui.orders.pendingFire,
    },
    jfs: {
      request(effectId, x, y) {
        const side = V().planningSide || ui.viewSide || "zsu";
        const r = ui.game.requestFireSupport(side, { effectId, x, y, spotterUnitId: ui.orders.selectedId || null });
        refresh();
        return r;
      },
      toggle() { ui.jfsOpen = !ui.jfsOpen; refresh(); },
    },
    openAar: openAarModal,
  };
  window.HostomelProto = window.HostomelUI;

  try {
    const qp = new URLSearchParams(window.location.search);
    const battle = qp.get("battle");
    if (qp.get("mode") && !qp.get("play") && !battle) {
      startMatch("hotseat");
    } else if (qp.get("play") === "1" || battle === "hostomel") {
      startMatch("zsu");
    } else if (battle === "tutorial") {
      startScenarioMatch("tutorial_full_mechanics", "zsu");
    } else if (battle === "irpin") {
      startScenarioMatch("irpin_m07_bridge_2022", "zsu");
    } else if (battle === "moshchun") {
      startScenarioMatch("moshchun_2022", "zsu");
    } else if (qp.get("tvd") === "1") {
      $("menu").style.display = "none";
      if (ui.campaignCtrl) ui.campaignCtrl.open();
    }
  } catch (_) {}
}

window.addEventListener("DOMContentLoaded", main);
