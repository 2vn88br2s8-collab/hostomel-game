// ui/mdmp_screen.js — Уровень 2: батальонное планирование (упрощённый MDMP),
// справочник планирования (MDMP / TLP / METT-TC) и доклад в штаб после боя.

import {
  ENEMY_COA_OPTIONS,
  createMdmpSession,
  runWargame,
  finalizeOrder,
} from "../engine/mdmp.js";
import { applyReportAndOutcome } from "../engine/campaign.js";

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

  function open(sectorId, missionType = "attack") {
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
          return `<label style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:#fff;border:1px solid #cbd5e1;border-radius:6px;margin-bottom:5px;cursor:pointer">
            <input type="checkbox" class="att-check" value="${esc(att.id)}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""}>
            <span><b>${esc(att.name)}</b> <small style="color:#475569">(${esc(att.role)})</small></span>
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
          <div class="mett-box" style="background:#fff">
            <b>Приданные силы по уровню доверия (${session.trust}/100 · выбрано ${selectedAttachments.length}/${tier.maxAttachments})</b>
            <div style="margin-top:6px">${attHtml}</div>
          </div>
          <div class="mett-box" style="background:#fff">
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
        <p style="margin:0 0 10px;font-size:12px;color:#475569">Выберите вариант действий батальона (система боя, боевой порядок, распределение БК/топлива). Уровень свободы: <b>${esc(tier.commandFreedomLabel)}</b>.</p>
        <div class="coa-grid">
          ${session.coas
            .map(
              (c) => `<div class="coa-card ${c.id === selectedCoaId ? "selected" : ""}" data-coa="${esc(c.id)}">
                <h4>${esc(c.code)}: ${esc(c.title)}</h4>
                <div><b>Система боя:</b> ${esc(c.battleSystemFocus)}</div>
                <div><b>Боевой порядок:</b> ${esc(c.formation)}</div>
                <div><b>Главное усилие:</b> ${esc(c.mainEffort)}</div>
                <div><b>Логистика:</b> 1-й эш. БК ${c.logisticsSplit.frontAmmoPct}% / резерв ${c.logisticsSplit.reserveAmmoPct}% · топливо ${c.logisticsSplit.fuelReservePct}%</div>
                <div style="margin-top:auto;padding-top:6px;border-top:1px dashed #cbd5e1;color:#334155">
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
        <div style="margin-top:8px;font-size:12px;color:#334155">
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
                ({ c, wg }) => `<tr style="${c.id === selectedCoaId ? "background:#eff6ff;font-weight:600" : ""}">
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

        <h4 style="margin:12px 0 6px;font-size:13px;color:#102a43">Глубина планирования (время vs качество подготовки):</h4>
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
    finalized = finalizeOrder(session, {
      approvedCoaId: selectedCoaId,
      planningDepth,
      selectedAttachments,
    });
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
        <button id="mdmpLaunchBattle" class="stage-btn primary" type="button" style="font-size:14px;padding:10px 18px">
          ▶ Начать тактический бой (Уровень 3)
        </button>
      </div>
    `;
  }

  function render() {
    if (!session) return;
    container.innerHTML = `
      <header class="stage-topbar">
        <button id="mdmpBackCamp" class="stage-btn dark" type="button">← К карте ЛБЗ</button>
        <div class="title-block">
          <h2>Уровень 2 · Планирование батальона (MDMP)</h2>
          <small>${esc(session.sectorName)} · ${esc(session.missionLabel)}</small>
        </div>
        <div class="stage-stat-strip">
          <span class="stat-pill">Доверие: <b>${session.trust}/100</b></span>
          <button id="mdmpOpenRef" class="stage-btn dark" type="button">Справочник MDMP / TLP / METT-TC</button>
          <button id="mdmpBackMenu" class="stage-btn dark" type="button">На доску</button>
        </div>
      </header>

      <div class="mdmp-shell">
        <nav class="mdmp-steps" aria-label="Этапы MDMP">
          ${STEP_LABELS.map(
            (lbl, idx) => `<button class="mdmp-step-btn ${idx === step ? "active" : ""}" data-step="${idx}" type="button">${esc(lbl)}</button>`
          ).join("")}
        </nav>

        <div class="mdmp-content" id="mdmpStepBody">
          ${renderStepBody()}
        </div>

        <footer class="mdmp-footer">
          <button id="mdmpPrev" class="stage-btn" type="button" ${step === 0 ? "disabled" : ""}>← Назад</button>
          <button id="mdmpNext" class="stage-btn primary" type="button" ${step === STEP_LABELS.length - 1 ? "style='display:none'" : ""}>Далее →</button>
        </footer>
      </div>
    `;

    container.querySelector("#mdmpBackCamp")?.addEventListener("click", () => {
      close();
      if (onBackToCampaign) onBackToCampaign();
    });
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

    container.querySelector("#mdmpLaunchBattle")?.addEventListener("click", () => {
      const { mdmpContext } = finalizeOrder(session, {
        approvedCoaId: selectedCoaId,
        planningDepth,
        selectedAttachments,
      });
      close();
      if (onLaunchBattle) onLaunchBattle(mdmpContext);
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
      bodyHtml = `<p style="margin-top:0;color:#475569"><b>Упрощённый MDMP батальона (7 этапов).</b> Правило 1/3–2/3: штаб тратит не более трети времени, 2/3 отдаётся подчинённым (TLP).</p>` +
        mdmpStages
          .map(
            (st) => `<div class="mett-box" style="margin-bottom:7px;background:#fff">
              <b>${st.order}. ${esc(st.nameRu)} (${esc(st.nameEn || "")})</b>
              <div style="font-size:11.5px;color:#334155">${(st.steps || st.keyActions || []).slice(0, 4).map((x) => "• " + esc(x)).join("<br>")}</div>
            </div>`
          )
          .join("");
    } else if (activeRefTab === "tlp") {
      bodyHtml = `<p style="margin-top:0;color:#475569"><b>TLP (8 этапов управления войсками)</b> для ротной тактической группы, взвода и отделения (Уровень 3).</p>` +
        tlpSteps
          .map(
            (st) => `<div class="mett-box" style="margin-bottom:7px;background:#fff">
              <b>${st.order}. ${esc(st.nameRu)} (${st.recommendedTimeSharePct ?? "—"}% времени)</b>
              <div style="font-size:11.5px;color:#334155">${(st.keyActions || []).slice(0, 3).map((x) => "• " + esc(x)).join("<br>")}</div>
            </div>`
          )
          .join("");
    } else {
      bodyHtml = cards
        .map(
          (card) => `<div class="mett-box" style="margin-bottom:8px;background:#fff">
            <b>${esc(card.titleRu || card.id)}</b>
            <div style="font-size:11.5px;color:#475569;margin-bottom:4px">${esc(card.summary || "")}</div>
            <div style="font-size:11.5px;color:#1e293b">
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
      <div class="modal-sheet">
        <div class="modal-sheet-head">
          <h3>Справочник планирования FragO (MDMP / TLP / METT-TC)</h3>
          <button id="refCloseBtn" class="stage-btn dark" type="button">Закрыть ✕</button>
        </div>
        <div class="modal-sheet-body">
          <div class="ref-tabs">
            <button class="ref-tab ${activeRefTab === "mdmp" ? "active" : ""}" data-rtab="mdmp" type="button">MDMP батальона (7 этапов)</button>
            <button class="ref-tab ${activeRefTab === "tlp" ? "active" : ""}" data-rtab="tlp" type="button">TLP рота/взвод (8 этапов)</button>
            <button class="ref-tab ${activeRefTab === "checklists" ? "active" : ""}" data-rtab="checklists" type="button">Чек-листы (METT-TC, OAKOC, SALUTE, «що, якщо»)</button>
          </div>
          ${bodyHtml}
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
