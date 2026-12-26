// ui/mdmp_screen.js — Уровень 2: батальонное планирование (упрощённый MDMP),
// справочник планирования (MDMP / TLP / METT-TC) и доклад в штаб после боя.

import {
  ENEMY_COA_OPTIONS,
  createMdmpSession,
  runWargame,
  finalizeOrder,
} from "../engine/mdmp.js";
import { applyReportAndOutcome } from "../engine/campaign.js";


// ---- Распределение задач подразделениям и ресурсов (встроенное планирование ТВД) ----
export const UNIT_TASK_OPTIONS = [
  { id: "main_effort", label: "Главный удар / Штурм" },
  { id: "defend", label: "Оборона рубежа" },
  { id: "recon", label: "Разведка" },
  { id: "fire_support", label: "Огневая поддержка" },
  { id: "flank", label: "Прикрытие фланга" },
  { id: "reserve", label: "Резерв" },
];

const UNIT_TYPE_RU = {
  hq: "КСП / управление",
  infantry: "пехота",
  mech: "механизированное",
  airassault: "десантно-штурмовое",
  recon: "разведка",
  atgm: "ПТРК",
  manpads: "ПЗРК",
  mortar: "миномёты",
  artillery: "артиллерия",
  tank: "танки",
  engineer: "инженеры",
};

export function defaultTaskForUnit(unit, missionType = "attack") {
  const t = String(unit?.type || "").toLowerCase();
  const role = String(unit?.role || "").toLowerCase();
  if (t === "hq") return "reserve";
  if (t === "recon") return "recon";
  if (t === "mortar" || t === "artillery") return "fire_support";
  if (t === "atgm" || t === "manpads" || role === "engineer") return "flank";
  if (missionType === "defend") return "defend";
  if (missionType === "counterattack" && (t === "mech" || t === "tank")) return "main_effort";
  return "main_effort";
}

export function playerUnitsFromScenario(scenario, side = "zsu") {
  const units = Array.isArray(scenario?.units) ? scenario.units : [];
  return units
    .filter((u) => u && u.side === side)
    .map((u) => ({ id: u.id, name: u.name || u.id, type: u.type || "", role: u.role || "" }));
}

export function normalizeSplit(split, keys) {
  const vals = keys.map((k) => Math.max(0, Math.round(Number(split?.[k]) || 0)));
  const sum = vals.reduce((a, b) => a + b, 0);
  const out = {};
  if (sum <= 0) {
    const base = Math.floor(100 / keys.length);
    keys.forEach((k, i) => { out[k] = i === keys.length - 1 ? 100 - base * (keys.length - 1) : base; });
    return out;
  }
  let acc = 0;
  keys.forEach((k, i) => {
    if (i === keys.length - 1) out[k] = 100 - acc;
    else { out[k] = Math.round((vals[i] * 100) / sum); acc += out[k]; }
  });
  return out;
}

export function ammoSplitFromCoa(logisticsSplit) {
  const front = Number(logisticsSplit?.frontAmmoPct ?? 60);
  const reserve = Number(logisticsSplit?.reserveAmmoPct ?? 40);
  const support = 20;
  const rest = 100 - support;
  const base = front + reserve || 1;
  const f = Math.round((rest * front) / base);
  return {
    frontAmmoPct: f,
    reserveAmmoPct: rest - f,
    fireSupportAmmoPct: support,
    fuelReservePct: Number(logisticsSplit?.fuelReservePct ?? 40),
  };
}

export function distributeQuota(quota, weights) {
  const q = Math.max(0, Math.round(Number(quota) || 0));
  const keys = Object.keys(weights);
  const total = keys.reduce((a, k) => a + weights[k], 0) || 1;
  const out = {};
  let used = 0;
  const fracs = keys.map((k) => {
    const exact = (q * weights[k]) / total;
    out[k] = Math.floor(exact);
    used += out[k];
    return { k, frac: exact - Math.floor(exact) };
  });
  fracs.sort((a, b) => b.frac - a.frac);
  let i = 0;
  while (used < q && fracs.length) {
    out[fracs[i % fracs.length].k] += 1;
    used += 1;
    i += 1;
  }
  return out;
}

export function missionFireQuota(scenario, trustTier, side = "zsu") {
  const q = scenario?.jfsQuota?.[side];
  if (typeof q === "number") return q;
  if (trustTier && typeof trustTier.fireRequests === "number") return trustTier.fireRequests;
  if (trustTier && typeof trustTier.fireSupportRequests === "number") return trustTier.fireSupportRequests;
  return 2;
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const STEP_LABELS = [
  "1. Задача и анализ",
  "2. Варианты (COA 1–3)",
  "3. Военная игра («що, якщо»)",
  "4. Сравнение и глубина",
  "5. Приказ (OPORD) → Бой",
];
const STEP_SHORT = ["Задача", "COA", "Военная игра", "Сравнение", "OPORD"];

export function initMdmpScreen({
  container,
  refModal,
  reportModal,
  planningData,
  getCampaignState,
  onBackToCampaign,
  onBackToMenu,
  onLaunchBattle,
}) {
  let session = null;
  let step = 0;
  let selectedCoaId = "coa_2";
  let enemyCoaId = "defense_in_depth";
  let planningDepth = "detailed";
  let selectedAttachments = [];
  let finalized = null;


  // ---- Состояние встроенного планирования: миссия, задачи подразделениям, ресурсы ----
  let planInfo = { scenarioId: null, scenario: null, mission: null, sectorId: null, fromSector: false };
  let planUnits = [];
  let unitTasks = {};
  let ammoSplit = ammoSplitFromCoa(null);
  let fireQuota = 0;
  let jfsSplit = { suppress: 0, barrage: 0, smoke: 0 };
  let engSplit = { minesPct: 34, fortificationPct: 33, breachPct: 33 };

  const JFS_KEYS = [
    ["suppress", "Подавление"],
    ["barrage", "Заградительный огонь"],
    ["smoke", "Дымовая завеса"],
  ];
  const AMMO_KEYS = [
    ["frontAmmoPct", "Первый эшелон"],
    ["reserveAmmoPct", "Резерв"],
    ["fireSupportAmmoPct", "Огневая поддержка"],
  ];
  const ENG_KEYS = [
    ["minesPct", "Минные заграждения"],
    ["fortificationPct", "Фортификация"],
    ["breachPct", "Разграждение"],
  ];

  function taskLabel(id) {
    return (UNIT_TASK_OPTIONS.find((o) => o.id === id) || {}).label || id;
  }

  function resetAssignments() {
    planUnits = playerUnitsFromScenario(planInfo.scenario, "zsu");
    unitTasks = {};
    for (const u of planUnits) unitTasks[u.id] = defaultTaskForUnit(u, session?.missionType);
    const coa = session?.coas?.find((c) => c.id === selectedCoaId) || session?.coas?.[0];
    ammoSplit = ammoSplitFromCoa(coa?.logisticsSplit);
    fireQuota = missionFireQuota(planInfo.scenario, session?.trustTier, "zsu");
    jfsSplit = distributeQuota(fireQuota, session?.missionType === "defend"
      ? { suppress: 2, barrage: 3, smoke: 1 }
      : { suppress: 3, barrage: 1, smoke: 2 });
    const readiness = String(session?.engineeringReadiness || "");
    engSplit = readiness === "prepared"
      ? { minesPct: 30, fortificationPct: 50, breachPct: 20 }
      : { minesPct: 35, fortificationPct: 35, breachPct: 30 };
  }

  function unitTasksList() {
    return planUnits.map((u) => ({
      unitId: u.id,
      name: u.name,
      type: u.type,
      task: unitTasks[u.id] || defaultTaskForUnit(u, session?.missionType),
      taskLabel: taskLabel(unitTasks[u.id] || defaultTaskForUnit(u, session?.missionType)),
    }));
  }

  function buildResourceAllocation(attachments) {
    return {
      ammo: { ...ammoSplit },
      logisticsSplit: {
        frontAmmoPct: ammoSplit.frontAmmoPct,
        reserveAmmoPct: ammoSplit.reserveAmmoPct,
        fuelReservePct: ammoSplit.fuelReservePct,
      },
      fireSupport: { quota: fireQuota, ...jfsSplit },
      engineering: { ...engSplit },
      attachments: (attachments || []).map((a) => ({ id: a.id, name: a.name, role: a.role })),
    };
  }

  function finalizeWithAssignments() {
    const res = finalizeOrder(session, {
      approvedCoaId: selectedCoaId,
      planningDepth,
      selectedAttachments,
      logisticsSplit: {
        frontAmmoPct: ammoSplit.frontAmmoPct,
        reserveAmmoPct: ammoSplit.reserveAmmoPct,
        fuelReservePct: ammoSplit.fuelReservePct,
      },
    });
    const tasks = unitTasksList();
    const ra = buildResourceAllocation(res.mdmpContext.selectedAttachments || []);
    const opord = { ...res.opord };
    if (tasks.length) {
      opord.p3_execution += " Задачи подразделениям: " + tasks.map((t) => t.name + " — " + t.taskLabel).join("; ") + ".";
    }
    opord.p4_sustainment +=
      " Распределение БК с учётом огневой поддержки: первый эшелон " + ammoSplit.frontAmmoPct +
      "%, резерв " + ammoSplit.reserveAmmoPct + "%, огневая поддержка " + ammoSplit.fireSupportAmmoPct + "%." +
      " ОВгП (квота " + fireQuota + "): подавление " + jfsSplit.suppress + ", заградительный огонь " + jfsSplit.barrage +
      ", дымовая завеса " + jfsSplit.smoke + "." +
      " Инженерное обеспечение: минные заграждения " + engSplit.minesPct + "%, фортификация " + engSplit.fortificationPct +
      "%, разграждение " + engSplit.breachPct + "%.";
    const mdmpContext = {
      ...res.mdmpContext,
      opord,
      scenarioId: planInfo.scenarioId || null,
      missionTitle: planInfo.mission?.title || planInfo.scenario?.name || null,
      unitTasks: tasks,
      resourceAllocation: ra,
      logisticsSplit: ra.logisticsSplit,
    };
    return { opord, mdmpContext };
  }

  function renderAssignmentsPanel() {
    const tier = session.trustTier;
    const unitsHtml = planUnits.length
      ? planUnits.map((u) => `<label class="assign-row">
          <span class="assign-unit"><b>${esc(u.name)}</b><small>${esc(UNIT_TYPE_RU[u.type] || u.type)}</small></span>
          <select class="assign-select" data-unit-task="${esc(u.id)}" aria-label="Задача: ${esc(u.name)}">
            ${UNIT_TASK_OPTIONS.map((o) => `<option value="${o.id}" ${unitTasks[u.id] === o.id ? "selected" : ""}>${esc(o.label)}</option>`).join("")}
          </select>
        </label>`).join("")
      : `<p class="assign-empty">Состав миссии загружается вместе со сценарием. Задачи будут назначены подразделениям батальона.</p>`;

    const ammoHtml = AMMO_KEYS.map(([k, lbl]) => `<label class="alloc-row">
        <span>${lbl}</span>
        <input type="range" min="0" max="100" step="5" value="${ammoSplit[k]}" data-ammo="${k}" aria-label="БК: ${lbl}">
        <output data-ammo-out="${k}">${ammoSplit[k]}%</output>
      </label>`).join("");

    const jfsHtml = JFS_KEYS.map(([k, lbl]) => `<div class="alloc-row stepper-row">
        <span>${lbl}</span>
        <div class="stepper">
          <button type="button" class="stepper-btn" data-jfs-dec="${k}" aria-label="Меньше: ${lbl}">−</button>
          <output data-jfs-out="${k}">${jfsSplit[k]}</output>
          <button type="button" class="stepper-btn" data-jfs-inc="${k}" aria-label="Больше: ${lbl}">+</button>
        </div>
      </div>`).join("");

    const engHtml = ENG_KEYS.map(([k, lbl]) => `<label class="alloc-row">
        <span>${lbl}</span>
        <input type="range" min="0" max="100" step="5" value="${engSplit[k]}" data-eng="${k}" aria-label="Инженерка: ${lbl}">
        <output data-eng-out="${k}">${engSplit[k]}%</output>
      </label>`).join("");

    const attHtml = (tier.attachments || []).map((att) => {
      const checked = selectedAttachments.includes(att.id);
      const disabled = !checked && selectedAttachments.length >= tier.maxAttachments;
      return `<label class="att-row ${disabled ? "disabled" : ""}">
        <input type="checkbox" class="att-check-res" value="${esc(att.id)}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""}>
        <span><b>${esc(att.name)}</b> <small>(${esc(att.role)})</small></span>
      </label>`;
    }).join("");

    return `
      <section class="assign-panel" id="mdmpAssignments" aria-label="Распределение задач и ресурсов">
        <div class="assign-block" id="mdmpUnitTasks">
          <h3>Распределение задач подразделениям батальона</h3>
          <p class="assign-hint">${esc(planInfo.mission?.shortTitle || planInfo.scenario?.shortName || planInfo.scenario?.name || session.sectorName)} · подразделений: ${planUnits.length}</p>
          <div class="assign-list">${unitsHtml}</div>
        </div>
        <div class="assign-block" id="mdmpResources">
          <h3>Распределение доступных ресурсов</h3>
          <div class="alloc-group" id="mdmpAllocAmmo">
            <h4>Боеприпасы <small>сумма 100%</small></h4>
            ${ammoHtml}
          </div>
          <div class="alloc-group" id="mdmpAllocJfs">
            <h4>ОВгП (огневая поддержка) <small>квота: ${fireQuota} залп.</small></h4>
            ${jfsHtml}
            <div class="alloc-total">Распределено: <b data-jfs-total>${jfsSplit.suppress + jfsSplit.barrage + jfsSplit.smoke}</b> / ${fireQuota}</div>
          </div>
          <div class="alloc-group" id="mdmpAllocEng">
            <h4>Инженерка <small>сумма 100%</small></h4>
            ${engHtml}
            <h4 class="att-head">Приданные силы <small>выбрано ${selectedAttachments.length}/${tier.maxAttachments} · доверие ${session.trust}/100</small></h4>
            <div class="att-list">${attHtml || "<small>Приданные силы недоступны при текущем доверии.</small>"}</div>
          </div>
        </div>
      </section>`;
  }

  function syncAllocOutputs() {
    for (const [k] of AMMO_KEYS) {
      const o = container.querySelector(`[data-ammo-out="${k}"]`);
      if (o) o.textContent = ammoSplit[k] + "%";
      const inp = container.querySelector(`[data-ammo="${k}"]`);
      if (inp && Number(inp.value) !== ammoSplit[k]) inp.value = String(ammoSplit[k]);
    }
    for (const [k] of ENG_KEYS) {
      const o = container.querySelector(`[data-eng-out="${k}"]`);
      if (o) o.textContent = engSplit[k] + "%";
      const inp = container.querySelector(`[data-eng="${k}"]`);
      if (inp && Number(inp.value) !== engSplit[k]) inp.value = String(engSplit[k]);
    }
    for (const [k] of JFS_KEYS) {
      const o = container.querySelector(`[data-jfs-out="${k}"]`);
      if (o) o.textContent = String(jfsSplit[k]);
    }
    const tot = container.querySelector("[data-jfs-total]");
    if (tot) tot.textContent = String(jfsSplit.suppress + jfsSplit.barrage + jfsSplit.smoke);
  }

  // Перераспределяет остаток между другими долями пропорционально, сохраняя сумму 100.
  function rebalanceSplit(split, keys, changedKey, newVal) {
    const v = Math.max(0, Math.min(100, Math.round(Number(newVal) || 0)));
    const others = keys.filter((k) => k !== changedKey);
    const rest = 100 - v;
    const otherSum = others.reduce((a, k) => a + split[k], 0);
    const next = { ...split, [changedKey]: v };
    let acc = 0;
    others.forEach((k, i) => {
      if (i === others.length - 1) next[k] = rest - acc;
      else {
        next[k] = otherSum > 0 ? Math.round((rest * split[k]) / otherSum) : Math.round(rest / others.length);
        acc += next[k];
      }
    });
    return next;
  }

  function bindAssignmentsPanel() {
    container.querySelectorAll("[data-unit-task]").forEach((sel) => {
      sel.addEventListener("change", () => {
        unitTasks[sel.getAttribute("data-unit-task")] = sel.value;
        if (step === STEP_LABELS.length - 1) refreshOpordPreview();
      });
    });
    container.querySelectorAll("[data-ammo]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const k = inp.getAttribute("data-ammo");
        const fuel = ammoSplit.fuelReservePct;
        ammoSplit = { ...rebalanceSplit(ammoSplit, AMMO_KEYS.map((x) => x[0]), k, inp.value), fuelReservePct: fuel };
        syncAllocOutputs();
        if (step === STEP_LABELS.length - 1) refreshOpordPreview();
      });
    });
    container.querySelectorAll("[data-eng]").forEach((inp) => {
      inp.addEventListener("input", () => {
        engSplit = rebalanceSplit(engSplit, ENG_KEYS.map((x) => x[0]), inp.getAttribute("data-eng"), inp.value);
        syncAllocOutputs();
        if (step === STEP_LABELS.length - 1) refreshOpordPreview();
      });
    });
    const jfsTotal = () => jfsSplit.suppress + jfsSplit.barrage + jfsSplit.smoke;
    container.querySelectorAll("[data-jfs-inc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const k = btn.getAttribute("data-jfs-inc");
        if (jfsTotal() >= fireQuota) {
          // Переносим один залп из самой большой другой доли
          const donor = JFS_KEYS.map((x) => x[0]).filter((x) => x !== k).sort((a, b) => jfsSplit[b] - jfsSplit[a])[0];
          if (!donor || jfsSplit[donor] <= 0) return;
          jfsSplit[donor] -= 1;
        }
        jfsSplit[k] += 1;
        syncAllocOutputs();
        if (step === STEP_LABELS.length - 1) refreshOpordPreview();
      });
    });
    container.querySelectorAll("[data-jfs-dec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const k = btn.getAttribute("data-jfs-dec");
        if (jfsSplit[k] <= 0) return;
        jfsSplit[k] -= 1;
        syncAllocOutputs();
        if (step === STEP_LABELS.length - 1) refreshOpordPreview();
      });
    });
    container.querySelectorAll(".att-check-res").forEach((cb) => {
      cb.addEventListener("change", () => {
        const id = cb.value;
        if (cb.checked) {
          if (!selectedAttachments.includes(id) && selectedAttachments.length < session.trustTier.maxAttachments) selectedAttachments.push(id);
        } else {
          selectedAttachments = selectedAttachments.filter((x) => x !== id);
        }
        render();
      });
    });
  }

  function refreshOpordPreview() {
    const body = container.querySelector("#mdmpStepBody");
    if (!body || step !== STEP_LABELS.length - 1) return;
    body.innerHTML = renderStepBody();
    bindLaunchButtons();
  }

  function open(sectorId, missionType = "attack", opts = {}) {
    const camp = getCampaignState();
    session = createMdmpSession(camp, sectorId, missionType);
    step = 0;
    selectedCoaId = session.coas[1]?.id || session.coas[0].id;
    enemyCoaId = "defense_in_depth";
    planningDepth = "detailed";
    selectedAttachments = (session.trustTier.attachments || [])
      .slice(0, Math.min(1, session.trustTier.maxAttachments))
      .map((a) => a.id);
    finalized = null;
    planInfo = {
      scenarioId: opts.scenarioId || null,
      scenario: opts.scenario || null,
      mission: opts.mission || null,
      sectorId,
      fromSector: !!opts.fromSector,
    };
    resetAssignments();
    // Запускаем базовую военную игру для всех 3 COA, чтобы матрица сравнения сразу имела данные
    for (const c of session.coas) runWargame(session, c.id, enemyCoaId);

    container.classList.add("open");
    container.setAttribute("aria-hidden", "false");
    render();
  }

  function close() {
    container.classList.remove("open");
    container.setAttribute("aria-hidden", "true");
  }

  function renderStepBody() {
    if (!session) return "";
    const co = session.carryOver;
    const tier = session.trustTier;

    if (step === 0) {
      const attHtml = (tier.attachments || [])
        .map((att) => {
          const checked = selectedAttachments.includes(att.id);
          const disabled = !checked && selectedAttachments.length >= tier.maxAttachments;
          return `<label style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.12);border-radius:6px;margin-bottom:5px;cursor:pointer">
            <input type="checkbox" class="att-check" value="${esc(att.id)}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""}>
            <span><b>${esc(att.name)}</b> <small style="color:rgba(203,213,225,0.78)">(${esc(att.role)})</small></span>
          </label>`;
        })
        .join("");

      return `
        <h3 style="margin:0 0 8px">Шаг 1. Получение и анализ задачи (METT-TC)</h3>
        <div class="mett-grid">
          <div class="mett-box"><b>M — Задача (Mission)</b>${esc(session.mettTc.mission)}</div>
          <div class="mett-box"><b>E — Противник (Enemy)</b>${esc(session.mettTc.enemy)}</div>
          <div class="mett-box"><b>T — Местность и погода (OAKOC)</b>${esc(session.mettTc.terrainWeather)}</div>
          <div class="mett-box"><b>T — Свои войска и поддержка</b>${esc(session.mettTc.troopsSupport)}</div>
          <div class="mett-box"><b>T — Время (1/3–2/3)</b>${esc(session.mettTc.timeAvailable)}</div>
          <div class="mett-box"><b>C — Гражданская среда</b>${esc(session.mettTc.civil)}</div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px">
          <div class="mett-box" >
            <b>Приданные силы по уровню доверия (${session.trust}/100 · выбрано ${selectedAttachments.length}/${tier.maxAttachments})</b>
            <div style="margin-top:6px">${attHtml}</div>
          </div>
          <div class="mett-box" >
            <b>Состояние батальона перед боем (Carry-Over)</b>
            <div class="carryover-grid">
              <div class="co-cell">Л/с<b>${co.personnelPct}%</b></div>
              <div class="co-cell">Усталость<b>${co.fatigue}/100</b></div>
              <div class="co-cell">БК<b>${co.ammoPct}%</b></div>
              <div class="co-cell">Топливо<b>${co.fuelPct}%</b></div>
              <div class="co-cell">Техника<b>${co.vehiclesPct}%</b></div>
              <div class="co-cell">Запросы ОВгП<b>${tier.fireSupportRequests}</b></div>
            </div>
          </div>
        </div>
      `;
    }

    if (step === 1) {
      return `
        <h3 style="margin:0 0 8px">Шаг 2. Разработка и выбор вариантов действий (COA 1–3)</h3>
        <p style="margin:0 0 10px;font-size:12px;color:rgba(203,213,225,0.78)">Выберите вариант действий батальона (система боя, боевой порядок, распределение БК/топлива). Уровень свободы: <b>${esc(tier.commandFreedomLabel)}</b>.</p>
        <div class="coa-grid">
          ${session.coas
            .map(
              (c) => `<div class="coa-card ${c.id === selectedCoaId ? "selected" : ""}" data-coa="${esc(c.id)}">
                <h4>${esc(c.code)}: ${esc(c.title)}</h4>
                <div><b>Система боя:</b> ${esc(c.battleSystemFocus)}</div>
                <div><b>Боевой порядок:</b> ${esc(c.formation)}</div>
                <div><b>Главное усилие:</b> ${esc(c.mainEffort)}</div>
                <div><b>Логистика:</b> 1-й эш. БК ${c.logisticsSplit.frontAmmoPct}% / резерв ${c.logisticsSplit.reserveAmmoPct}% · топливо ${c.logisticsSplit.fuelReservePct}%</div>
                <div style="margin-top:auto;padding-top:6px;border-top:1px dashed rgba(255,255,255,0.16);color:rgba(226,232,240,0.84)">
                  Оценка: потери ~${c.estLossesPct}% · расход БК ~${c.estAmmoDrawPct}% · темп ${c.estTimeTurns} фаз
                </div>
              </div>`
            )
            .join("")}
        </div>
      `;
    }

    if (step === 2) {
      const wg = session.wargameResults[selectedCoaId] || runWargame(session, selectedCoaId, enemyCoaId);
      return `
        <h3 style="margin:0 0 8px">Шаг 3. Военная игра («що, якщо»: Действие → Противодействие → Контрдействие)</h3>
        <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:10px">
          <label style="font-size:12px"><b>Наш COA:</b>
            <select id="wgCoaSel" style="margin-left:4px;padding:4px 6px">
              ${session.coas.map((c) => `<option value="${esc(c.id)}" ${c.id === selectedCoaId ? "selected" : ""}>${esc(c.code)} — ${esc(c.title)}</option>`).join("")}
            </select>
          </label>
          <label style="font-size:12px"><b>Вероятный COA противника:</b>
            <select id="wgEnemySel" style="margin-left:4px;padding:4px 6px">
              ${ENEMY_COA_OPTIONS.map((e) => `<option value="${esc(e.id)}" ${e.id === enemyCoaId ? "selected" : ""}>${esc(e.label)}</option>`).join("")}
            </select>
          </label>
          <button id="wgRunBtn" class="stage-btn primary" type="button">Проиграть «що, якщо»</button>
        </div>

        <div class="paper-meta">
          <span class="meta-tag zsu">Прогноз успеха: ${wg.winChancePct}%</span>
          <span class="meta-tag rf">Ожидаемые потери: ~${wg.expectedLossesPct}%</span>
          <span class="meta-tag contested">Расход БК: ~${wg.expectedAmmoPct}%</span>
        </div>

        <table class="wargame-table">
          <thead>
            <tr>
              <th>Этап</th>
              <th>Наше действие (Дія)</th>
              <th>Реакция противника (Протидія)</th>
              <th>Наше контрдействие (Наслідок)</th>
            </tr>
          </thead>
          <tbody>
            ${wg.matrix
              .map(
                (row) => `<tr>
                  <td><b>${esc(row.phase)}</b></td>
                  <td>${esc(row.action)}</td>
                  <td>${esc(row.reaction)}</td>
                  <td>${esc(row.counteraction)}</td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>
        <div style="margin-top:8px;font-size:12px;color:rgba(226,232,240,0.84)">
          <div><b>${esc(wg.branchTrigger)}</b></div>
          <div>${esc(wg.sequelNote)}</div>
        </div>
      `;
    }

    if (step === 3) {
      const rows = session.coas.map((c) => {
        const wg = session.wargameResults[c.id] || runWargame(session, c.id, enemyCoaId);
        return { c, wg };
      });
      return `
        <h3 style="margin:0 0 8px">Шаг 4. Сравнение вариантов и выбор глубины планирования</h3>
        <table class="wargame-table">
          <thead>
            <tr>
              <th>Вариант</th>
              <th>Шанс успеха</th>
              <th>Ожид. потери</th>
              <th>Расход БК</th>
              <th>Выбор</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                ({ c, wg }) => `<tr style="${c.id === selectedCoaId ? "background:rgba(59,130,246,0.22);font-weight:600" : ""}">
                  <td><b>${esc(c.code)}</b>: ${esc(c.title)}</td>
                  <td>${wg.winChancePct}%</td>
                  <td>~${wg.expectedLossesPct}%</td>
                  <td>~${wg.expectedAmmoPct}%</td>
                  <td><button class="stage-btn ${c.id === selectedCoaId ? "primary" : ""}" data-pick-coa="${esc(c.id)}" type="button">${c.id === selectedCoaId ? "Выбран ✓" : "Выбрать"}</button></td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>

        <h4 style="margin:12px 0 6px;font-size:13px;color:#93c5fd">Глубина планирования (время vs качество подготовки):</h4>
        <div class="coa-grid">
          <div class="coa-card ${planningDepth === "hasty" ? "selected" : ""}" data-depth="hasty">
            <h4>⚡ Быстрый план (Hasty)</h4>
            <div><b>Цена по времени:</b> старт немедленно (с хода 1, задержка 0).</div>
            <div><b>Эффект:</b> без дополнительного бонуса координации. Подходит, когда нельзя терять темп.</div>
          </div>
          <div class="coa-card ${planningDepth === "detailed" ? "selected" : ""}" data-depth="detailed">
            <h4>📋 Детальный план (Detailed MDMP)</h4>
            <div><b>Цена по времени:</b> подготовка занимает <b>+1 ход</b> (старт боя на 1 ход позже).</div>
            <div><b>Эффект:</b> <b>+15%</b> к устойчивости морали и эффективности подготовки огня при первом контакте.</div>
          </div>
        </div>
      `;
    }

    // Step 4: Final OPORD -> Battle
    finalized = finalizeWithAssignments();
    const op = finalized.opord;
    const ctx = finalized.mdmpContext;

    return `
      <h3 style="margin:0 0 8px">Шаг 5. Утверждение боевого приказа (OPORD, 5 параграфов) → Уровень 3</h3>
      <div class="opord-box">
        <h4>${esc(op.header)}</h4>
        <div class="opord-para"><b>1. Обстановка (Situation):</b> ${esc(op.p1_situation)}</div>
        <div class="opord-para"><b>2. Задача (Mission):</b> ${esc(op.p2_mission)}</div>
        <div class="opord-para"><b>3. Выполнение (Execution):</b> ${esc(op.p3_execution)}</div>
        <div class="opord-para"><b>4. Всестороннее обеспечение (Sustainment):</b> ${esc(op.p4_sustainment)}</div>
        <div class="opord-para"><b>5. Управление и связь (Command & Signal):</b> ${esc(op.p5_command_signal)}</div>
      </div>
      <div class="paper-meta" style="margin-top:10px">
        <span class="meta-tag zsu">Глубина: ${ctx.planningDepth === "detailed" ? "Детальный (+1 ход, +15% бонус)" : "Быстрый (с хода 1)"}</span>
        <span class="meta-tag">Приданных: ${ctx.selectedAttachments.length}</span>
        <span class="meta-tag">Запросов ОВгП: ${ctx.fireSupportRequests}</span>
      </div>
      <div style="margin-top:10px">
        <button class="stage-btn primary mdmp-launch" type="button" style="font-size:14px;padding:10px 18px">
          ▶ Перейти к бою
        </button>
      </div>
    `;
  }

  function render() {
    if (!session) return;
    container.innerHTML = `
      <header class="stage-topbar">
        <button id="mdmpBackCamp" class="stage-btn dark" type="button" aria-label="Вернуться на ТВД"><span class="lbl-full">← Вернуться на ТВД</span><span class="lbl-short" aria-hidden="true">← ТВД</span></button>
        <div class="title-block">
          <h2>Планирование (MDMP) · ТВД</h2>
          <small>${esc(planInfo.mission?.shortTitle || planInfo.scenario?.shortName || session.sectorName)} · ${esc(session.sectorName)} · ${esc(session.missionLabel)}</small>
        </div>
        <div class="stage-stat-strip">
          <span class="stat-pill">Доверие: <b>${session.trust}/100</b></span>
          <button id="mdmpOpenRef" class="stage-btn dark mdmp-ref-btn" type="button" aria-haspopup="dialog">📘 Справочник</button>
        </div>
      </header>

      <div class="mdmp-shell">
        <nav class="mdmp-steps" aria-label="Этапы MDMP">
          ${STEP_LABELS.map(
            (lbl, idx) => `<button class="mdmp-step-btn ${idx === step ? "active" : ""}" data-step="${idx}" type="button" title="${esc(lbl)}" aria-label="${esc(lbl)}"><span class="mdmp-step-num" aria-hidden="true">${idx + 1}</span><span class="mdmp-step-short" aria-hidden="true">${esc(STEP_SHORT[idx])}</span><span class="mdmp-step-full">${esc(lbl)}</span></button>`
          ).join("")}
        </nav>

        <div class="mdmp-content" id="mdmpContent">
          <div id="mdmpStepBody">
            ${renderStepBody()}
          </div>
          ${renderAssignmentsPanel()}
        </div>

        <footer class="mdmp-footer">
          <button id="mdmpPrev" class="stage-btn" type="button" ${step === 0 ? "disabled" : ""}>← Назад</button>
          <button id="mdmpNext" class="stage-btn" type="button" ${step === STEP_LABELS.length - 1 ? "style='display:none'" : ""}>Далее →</button>
          <button id="mdmpBackTvdFooter" class="stage-btn" type="button">← Вернуться на ТВД</button>
          <button id="mdmpLaunchBattle" class="stage-btn primary mdmp-launch" type="button" aria-label="Перейти к бою"><span class="lbl-full">▶ Перейти к бою</span><span class="lbl-short" aria-hidden="true">▶ В бой</span></button>
        </footer>
      </div>
    `;

    const backToTvd = () => {
      close();
      if (onBackToCampaign) onBackToCampaign();
    };
    container.querySelector("#mdmpBackCamp")?.addEventListener("click", backToTvd);
    container.querySelector("#mdmpBackTvdFooter")?.addEventListener("click", backToTvd);
    container.querySelector("#mdmpBackMenu")?.addEventListener("click", () => {
      close();
      if (onBackToMenu) onBackToMenu();
    });
    container.querySelector("#mdmpOpenRef")?.addEventListener("click", () => openPlanningRef());

    container.querySelectorAll("[data-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        step = Number(btn.getAttribute("data-step"));
        render();
      });
    });
    container.querySelector("#mdmpPrev")?.addEventListener("click", () => {
      if (step > 0) { step -= 1; render(); }
    });
    container.querySelector("#mdmpNext")?.addEventListener("click", () => {
      if (step < STEP_LABELS.length - 1) { step += 1; render(); }
    });

    // Step-specific bindings
    container.querySelectorAll(".att-check").forEach((cb) => {
      cb.addEventListener("change", () => {
        const id = cb.value;
        if (cb.checked) {
          if (!selectedAttachments.includes(id) && selectedAttachments.length < session.trustTier.maxAttachments) {
            selectedAttachments.push(id);
          }
        } else {
          selectedAttachments = selectedAttachments.filter((x) => x !== id);
        }
        render();
      });
    });

    container.querySelectorAll("[data-coa]").forEach((card) => {
      card.addEventListener("click", () => {
        selectedCoaId = card.getAttribute("data-coa");
        const coa = session.coas.find((c) => c.id === selectedCoaId);
        if (coa) ammoSplit = ammoSplitFromCoa(coa.logisticsSplit);
        render();
      });
    });

    container.querySelector("#wgCoaSel")?.addEventListener("change", (e) => {
      selectedCoaId = e.target.value;
      runWargame(session, selectedCoaId, enemyCoaId);
      render();
    });
    container.querySelector("#wgEnemySel")?.addEventListener("change", (e) => {
      enemyCoaId = e.target.value;
      runWargame(session, selectedCoaId, enemyCoaId);
      render();
    });
    container.querySelector("#wgRunBtn")?.addEventListener("click", () => {
      runWargame(session, selectedCoaId, enemyCoaId);
      render();
    });

    container.querySelectorAll("[data-pick-coa]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedCoaId = btn.getAttribute("data-pick-coa");
        render();
      });
    });

    container.querySelectorAll("[data-depth]").forEach((card) => {
      card.addEventListener("click", () => {
        planningDepth = card.getAttribute("data-depth");
        render();
      });
    });

    bindLaunchButtons();
    bindAssignmentsPanel();
  }

  function bindLaunchButtons() {
    container.querySelectorAll(".mdmp-launch").forEach((btn) => {
      btn.addEventListener("click", () => {
        const { mdmpContext } = finalizeWithAssignments();
        close();
        if (onLaunchBattle) onLaunchBattle(mdmpContext);
      });
    });
  }

  // ---------------- Справочник планирования (MDMP / TLP / METT-TC) ----------------
  let activeRefTab = "mdmp";

  function openPlanningRef(initialTab = "mdmp") {
    if (!refModal) return;
    activeRefTab = initialTab;
    refModal.classList.add("open");
    refModal.setAttribute("aria-hidden", "false");
    renderRefModal();
  }

  function closePlanningRef() {
    if (!refModal) return;
    refModal.classList.remove("open");
    refModal.setAttribute("aria-hidden", "true");
  }

  function renderRefModal() {
    const mdmpStages = planningData?.mdmp?.stages || [];
    const tlpSteps = planningData?.tlp?.steps || [];
    const cards = planningData?.checklists?.cards || [];

    let bodyHtml = "";
    if (activeRefTab === "mdmp") {
      bodyHtml = `<p class="ref-intro"><b>Упрощённый MDMP батальона (7 этапов).</b> Правило 1/3–2/3: штаб тратит не более трети времени, 2/3 отдаётся подчинённым (TLP).</p>` +
        mdmpStages
          .map(
            (st) => `<div class="mett-box" style="margin-bottom:7px;">
              <b>${st.order}. ${esc(st.nameRu)} (${esc(st.nameEn || "")})</b>
              <div class="ref-lines">${(st.steps || st.keyActions || []).slice(0, 4).map((x) => "• " + esc(x)).join("<br>")}</div>
            </div>`
          )
          .join("");
    } else if (activeRefTab === "tlp") {
      bodyHtml = `<p class="ref-intro"><b>TLP (8 этапов управления войсками)</b> для ротной тактической группы, взвода и отделения (Уровень 3).</p>` +
        tlpSteps
          .map(
            (st) => `<div class="mett-box" style="margin-bottom:7px;">
              <b>${st.order}. ${esc(st.nameRu)} (${st.recommendedTimeSharePct ?? "—"}% времени)</b>
              <div class="ref-lines">${(st.keyActions || []).slice(0, 3).map((x) => "• " + esc(x)).join("<br>")}</div>
            </div>`
          )
          .join("");
    } else {
      bodyHtml = cards
        .map(
          (card) => `<div class="mett-box" style="margin-bottom:8px;">
            <b>${esc(card.titleRu || card.id)}</b>
            <div class="ref-summary">${esc(card.summary || "")}</div>
            <div class="ref-lines">
              ${(card.items || card.elements || [])
                .slice(0, 6)
                .map((it) => `• <b>${esc(it.code || it.letter || it.nameRu || "")}</b> ${esc(it.titleRu || it.meaningRu || it.description || "")}`)
                .join("<br>")}
            </div>
          </div>`
        )
        .join("");
    }

    refModal.innerHTML = `
      <div class="modal-sheet ref-sheet">
        <div class="modal-sheet-head ref-head">
          <h3>Справочник <small>планирования FragO</small></h3>
          <button id="refCloseBtn" class="ref-close" type="button" aria-label="Закрыть справочник">✕</button>
        </div>
        <div class="ref-layout">
          <nav class="ref-tabs" aria-label="Разделы справочника">
            <button class="ref-tab ${activeRefTab === "mdmp" ? "active" : ""}" data-rtab="mdmp" type="button" aria-pressed="${activeRefTab === "mdmp"}">
              <span class="ref-tab-ico" aria-hidden="true">7</span>
              <span class="ref-tab-txt"><b>MDMP</b><small>7 этапов</small></span>
            </button>
            <button class="ref-tab ${activeRefTab === "tlp" ? "active" : ""}" data-rtab="tlp" type="button" aria-pressed="${activeRefTab === "tlp"}">
              <span class="ref-tab-ico" aria-hidden="true">8</span>
              <span class="ref-tab-txt"><b>TLP</b><small>8 этапов</small></span>
            </button>
            <button class="ref-tab ${activeRefTab === "checklists" ? "active" : ""}" data-rtab="checklists" type="button" aria-pressed="${activeRefTab === "checklists"}">
              <span class="ref-tab-ico" aria-hidden="true">☑</span>
              <span class="ref-tab-txt"><b>Чек-листы</b><small>METT-TC / OAKOC</small></span>
            </button>
          </nav>
          <div class="modal-sheet-body ref-read">
            ${bodyHtml}
          </div>
        </div>
      </div>
    `;

    refModal.querySelector("#refCloseBtn")?.addEventListener("click", closePlanningRef);
    refModal.onclick = (e) => { if (e.target === refModal) closePlanningRef(); };
    refModal.querySelectorAll("[data-rtab]").forEach((b) => {
      b.addEventListener("click", () => {
        activeRefTab = b.getAttribute("data-rtab");
        renderRefModal();
      });
    });
  }

  // ---------------- Доклад в штаб после боя (Уровень 3 → Уровень 1) ----------------
  function openReportModal(mdmpContext, battleStats, onSubmitted) {
    if (!reportModal || !mdmpContext) return;
    const estLoss = battleStats?.casualtiesPct ?? 12;
    const suggestedResult = battleStats?.suggestedResult || "victory";

    reportModal.classList.add("open");
    reportModal.setAttribute("aria-hidden", "false");
    reportModal.innerHTML = `
      <div class="modal-sheet" style="max-width:560px">
        <div class="modal-sheet-head">
          <h3>Доклад в старший штаб · ${esc(mdmpContext.sectorName)}</h3>
          <button id="repCloseBtn" class="stage-btn dark" type="button">Отмена</button>
        </div>
        <div class="modal-sheet-body">
          <p style="margin-top:0">Вариант <b>${esc(mdmpContext.coaCode)}</b> (${esc(mdmpContext.coaTitle)}). Оценка потерь в бою: <b>~${estLoss}%</b>.</p>
          <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px">
            <label><b>Итог выполнения задачи:</b><br>
              <select id="repResult" style="width:100%;padding:6px;margin-top:3px">
                <option value="victory" ${suggestedResult === "victory" ? "selected" : ""}>Задача выполнена (успех / захват или удержание рубежа)</option>
                <option value="draw" ${suggestedResult === "draw" ? "selected" : ""}>Позиционный бой (линия не сдвинулась)</option>
                <option value="justified_withdrawal" ${suggestedResult === "justified_withdrawal" ? "selected" : ""}>Обоснованный отход (сберегли людей — без штрафа доверия)</option>
                <option value="defeat" ${suggestedResult === "defeat" ? "selected" : ""}>Задача не выполнена (отступление / прорыв)</option>
              </select>
            </label>
            <label><b>Характер доклада в штаб:</b><br>
              <select id="repHonesty" style="width:100%;padding:6px;margin-top:3px">
                <option value="honest" selected>Честный доклад по факту (+2 к доверию)</option>
                <option value="embellished">Приукрасить потери / доложить «всё хорошо» (риск −10 при проверке)</option>
              </select>
            </label>
          </div>
          <button id="repSubmitBtn" class="stage-btn primary" type="button" style="width:100%;padding:9px">Отправить доклад и вернуться на карту ЛБЗ</button>
        </div>
      </div>
    `;

    const closeRep = () => {
      reportModal.classList.remove("open");
      reportModal.setAttribute("aria-hidden", "true");
    };
    reportModal.querySelector("#repCloseBtn")?.addEventListener("click", closeRep);
    reportModal.querySelector("#repSubmitBtn")?.addEventListener("click", () => {
      const result = reportModal.querySelector("#repResult").value;
      const reportHonesty = reportModal.querySelector("#repHonesty").value;
      const camp = getCampaignState();
      const summary = applyReportAndOutcome(camp, {
        sectorId: mdmpContext.sectorId,
        missionType: mdmpContext.missionType,
        result,
        casualtiesPct: estLoss,
        reportHonesty,
      });
      closeRep();
      if (onSubmitted) onSubmitted(summary);
    });
  }

  return {
    open,
    close,
    openPlanningRef,
    closePlanningRef,
    openReportModal,
  };
}
