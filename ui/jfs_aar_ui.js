// ui/jfs_aar_ui.js — Интерфейс ОВгП (JFS + FSCM), журнала причин боя и модального окна AAR.

import {
  buildCausalTimeline,
  filterCausalCards,
  groupCardsByTurn,
} from "../tools/aar/causal_log.js";
import {
  computeAarStats,
  toCampaignOutcome,
} from "../tools/aar/aar_stats.js";
import { hexGridDist } from "../engine/hex.js";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const LOG_FILTERS = [
  { id: "all", label: "Все" },
  { id: "fire", label: "Огонь" },
  { id: "movement", label: "Манёвр" },
  { id: "morale", label: "Мораль" },
  { id: "logistics", label: "Логистика" },
  { id: "command", label: "Штаб / ОВгП" },
];

const COND_RU = {
  fatigue: "Усталость",
  sleepDeprivation: "Нехватка сна",
  cold: "Холод",
  dehydration: "Обезвоживание",
  hunger: "Голод",
};

/**
 * Отрисовать панель выбора эффекта ОВгП.
 */
export function renderJfsPanel(panelEl, view, activeEffectId, effects, handlers = {}) {
  const activeFireMode = handlers.fireMode || "planned";
  if (!panelEl) return;
  const fs = view && view.fireSupport;
  if (!fs) {
    panelEl.innerHTML = "<div class='muted'>ОВгП недоступно до начала боя.</div>";
    return;
  }

  const rem = fs.remaining || 0;
  const quota = fs.quota || 0;
  const activeEff = effects.find((e) => e.id === activeEffectId) || null;
  const canPlan = view.phase === "plan";

  const effBtns = effects.map((e) => {
    const cost = e.cost || 1;
    const disabled = !canPlan || rem < cost;
    const active = activeEffectId === e.id;
    const tagCls = e.lethal ? (e.heavy ? "heavy" : "lethal") : "nonlethal";
    return `
      <button type="button" class="jfs-eff-btn ${active ? "active" : ""} ${tagCls}"
              data-jfs-eff="${esc(e.id)}" ${disabled ? "disabled" : ""}
              title="${esc(e.description)}">
        <span class="jfs-eff-name">${esc(e.nameRu)}</span>
        <span class="jfs-eff-cost">${cost} очк.</span>
      </button>
    `;
  }).join("");

  const cb = fs.counterBattery || null;
  const cbHtml = (cb && cb.consecutiveTurns > 2)
    ? `<div class="jfs-warn-badge" style="display:block;margin:4px 0">⚠ Риск контрбатарейки: позиция ${cb.consecutiveTurns} ход(а) подряд (${esc(cb.risk)})</div>`
    : "";

  const modeBar = `<div class="jfs-mode-bar" style="display:flex;gap:4px;margin:4px 0">
    <button type="button" class="jfs-mini-btn ${activeFireMode === "planned" ? "active" : ""}" data-jfs-mode="planned" title="Плановый огонь в текущем ходе (0 ходов задержки)">Плановый (0)</button>
    <button type="button" class="jfs-mini-btn ${activeFireMode === "adjusted" ? "active" : ""}" data-jfs-mode="adjusted" title="С пристрелкой (+1 ход, вилка 4→2, точность ×1.35)">Пристрелка (+1, ×1.35)</button>
  </div>`;

  const pendingHtml = (fs.pendingRequests && fs.pendingRequests.length)
    ? `<div class="jfs-pending"><b>В очереди старшего штаба:</b>${fs.pendingRequests.map((r) =>
        `<div class="jfs-pending-row">• «${esc(r.effectName)}» (${r.fireMode === "adjusted" ? "пристрелка" : "плановый"}) по (${r.x}, ${r.y}) · ход <b>${r.executeTurn}</b>${r.friendlyFireWarning ? ` <span class='jfs-warn-badge'>⚠ опасное удаление (${r.safeDistDugIn || 3}–${r.safeDistOpen || 5} гекс.)</span>` : ""}</div>`
      ).join("")}</div>`
    : "";

  const delayTxt = activeFireMode === "adjusted" ? "+1 ход (пристрелка, ×1.35)" : "в этом ходе (плановый)";
  const activeTip = activeEff
    ? `<div class="jfs-targeting-tip">
         <b>Цель для «${esc(activeEff.nameRu)}»:</b> щёлкните гекс на карте (${delayTxt}, стоимость ${activeEff.cost}). Безопасное удаление: 3 гекса (окоп/броня) / 5 гексов (открыто).
         <button type="button" id="jfsCancelTarget" class="jfs-mini-btn">Отмена</button>
       </div>`
    : `<div class="muted" style="font-size:11px;margin-top:4px">
         Безопасное удаление артиллерии: <b>3 гекса</b> (окоп/броня) / <b>5 гексов</b> (открыто). ЗНВ — только дым/свет; ЗОВ — без «Уничтожить».
       </div>`;

  panelEl.innerHTML = `
    <div class="jfs-head">
      <span><b>ОВгП · Поддержка штаба</b> (${rem}/${quota})</span>
      <button type="button" id="jfsCloseBtn" class="jfs-mini-btn" title="Скрыть панель ОВгП">✕</button>
    </div>
    ${modeBar}
    ${cbHtml}
    <div class="jfs-grid">${effBtns}</div>
    ${activeTip}
    ${pendingHtml}
  `;

  panelEl.querySelectorAll("[data-jfs-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.getAttribute("data-jfs-mode");
      if (handlers.onSelectFireMode) handlers.onSelectFireMode(m);
    });
  });
  panelEl.querySelectorAll("[data-jfs-eff]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-jfs-eff");
      if (handlers.onSelectEffect) handlers.onSelectEffect(activeEffectId === id ? null : id);
    });
  });
  panelEl.querySelector("#jfsCancelTarget")?.addEventListener("click", () => {
    if (handlers.onSelectEffect) handlers.onSelectEffect(null);
  });
  panelEl.querySelector("#jfsCloseBtn")?.addEventListener("click", () => {
    if (handlers.onClose) handlers.onClose();
  });
}

/**
 * Отрисовать на карте зоны FSCM, активные эффекты ОВгП (дым, освещение, воспрещение) и ожидающие цели.
 */
export function drawFireSupportOverlay(ctx, map, v, hover, activeJfsEffectId) {
  const fs = v && v.fireSupport;
  if (!fs || !map) return;

  // 1. Зоны координации огня FSCM (ЗНВ / NFA и ЗОВ / RFA)
  const zones = fs.fscmZones || [];
  for (const z of zones) {
    const [px, py] = map.center(z.cx, z.cy);
    const [px1, py1] = map.center(z.cx + 1, z.cy);
    const step = Math.max(8, Math.hypot(px1 - px, py1 - py));
    const rPx = ((z.radius || 2) + 0.55) * step;

    ctx.save();
    ctx.beginPath();
    ctx.arc(px, py, rPx, 0, Math.PI * 2);
    if (z.type === "NFA") {
      ctx.fillStyle = "rgba(220, 38, 38, 0.11)";
      ctx.strokeStyle = "rgba(220, 38, 38, 0.85)";
    } else {
      ctx.fillStyle = "rgba(234, 179, 8, 0.10)";
      ctx.strokeStyle = "rgba(217, 119, 6, 0.85)";
    }
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);

    // Подпись зоны
    const label = `${z.code || z.type} (${z.type})`;
    ctx.font = "700 11px system-ui, sans-serif";
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = z.type === "NFA" ? "rgba(153, 27, 27, 0.88)" : "rgba(146, 64, 14, 0.88)";
    ctx.fillRect(px - tw / 2 - 5, py - rPx - 16, tw + 10, 15);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, px, py - rPx - 8.5);
    ctx.restore();
  }

  // 2. Активные эффекты на гексах
  const ae = fs.activeEffects || {};

  // Освещение (тёплый ореол)
  for (const h of (ae.illuminate || [])) {
    ctx.save();
    ctx.fillStyle = "rgba(253, 224, 71, 0.24)";
    map.fillHex(ctx, h.x, h.y, 1.0);
    ctx.strokeStyle = "rgba(234, 179, 8, 0.65)";
    ctx.lineWidth = 1.2;
    map.strokeHex(ctx, h.x, h.y, 0.94);
    ctx.restore();
  }

  // Воспрещение (оранжевое кольцо)
  for (const h of (ae.interdict || [])) {
    ctx.save();
    ctx.fillStyle = "rgba(234, 88, 12, 0.20)";
    map.fillHex(ctx, h.x, h.y, 1.0);
    ctx.strokeStyle = "rgba(194, 65, 12, 0.85)";
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    map.strokeHex(ctx, h.x, h.y, 0.9);
    ctx.restore();
  }

  // Повреждённые укрытия
  for (const h of (ae.coverDegraded || [])) {
    const [px, py] = map.center(h.x, h.y);
    ctx.save();
    ctx.strokeStyle = "rgba(120, 53, 15, 0.8)";
    ctx.lineWidth = 1.6;
    map.strokeHex(ctx, h.x, h.y, 0.82);
    ctx.fillStyle = "rgba(120, 53, 15, 0.85)";
    ctx.font = "700 9px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("УКР −50%", px, py + 12);
    ctx.restore();
  }

  // Дымовая завеса (многослойные облака дыма)
  for (const h of (ae.smoke || [])) {
    const [px, py] = map.center(h.x, h.y);
    const [px1, py1] = map.center(h.x + 1, h.y);
    const r = Math.max(7, Math.hypot(px1 - px, py1 - py) * 0.44);
    ctx.save();
    ctx.fillStyle = "rgba(226, 232, 240, 0.62)";
    map.fillHex(ctx, h.x, h.y, 1.0);
    ctx.fillStyle = "rgba(241, 245, 249, 0.78)";
    ctx.beginPath();
    ctx.arc(px - r * 0.28, py - r * 0.1, r * 0.52, 0, Math.PI * 2);
    ctx.arc(px + r * 0.26, py - r * 0.08, r * 0.48, 0, Math.PI * 2);
    ctx.arc(px, py + r * 0.2, r * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#334155";
    ctx.font = "700 9px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ДЫМ", px, py);
    ctx.restore();
  }

  // 3. Ожидающие цели ОВгП (прицел + номер хода)
  for (const req of (fs.pendingRequests || [])) {
    const [px, py] = map.center(req.x, req.y);
    ctx.save();
    ctx.strokeStyle = "#dc2626";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(px, py, 13, 0, Math.PI * 2);
    ctx.moveTo(px - 18, py); ctx.lineTo(px - 7, py);
    ctx.moveTo(px + 7, py); ctx.lineTo(px + 18, py);
    ctx.moveTo(px, py - 18); ctx.lineTo(px, py - 7);
    ctx.moveTo(px, py + 7); ctx.lineTo(px, py + 18);
    ctx.stroke();

    const badge = `ОВгП Х${req.executeTurn}`;
    ctx.font = "700 10px system-ui, sans-serif";
    const bw = ctx.measureText(badge).width;
    ctx.fillStyle = "rgba(185, 28, 28, 0.92)";
    ctx.fillRect(px - bw / 2 - 4, py - 27, bw + 8, 13);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(badge, px, py - 20.5);
    ctx.restore();
  }

  // 4. Предпросмотр прицела при выборе гекса ОВгП
  if (activeJfsEffectId && hover) {
    const [hx, hy] = hover;
    const [px, py] = map.center(hx, hy);
    ctx.save();
    ctx.fillStyle = "rgba(220, 38, 38, 0.22)";
    map.fillHex(ctx, hx, hy, 1.0);
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 2.4;
    map.strokeHex(ctx, hx, hy, 1.02);
    ctx.beginPath();
    ctx.arc(px, py, 11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Отрисовать структурированный журнал причин боя с фильтрами.
 */
export function renderCausalLog(container, log, state, side, activeTag = "all", onTagChange = null) {
  if (!container) return;
  const timeline = buildCausalTimeline(log || [], state, side, { includeRoutine: false });
  const allCards = Array.isArray(timeline) ? timeline : (timeline.cards || []);
  const filtered = activeTag === "all"
    ? allCards
    : filterCausalCards(allCards, { tags: [activeTag] });
  const groups = groupCardsByTurn(filtered).slice().reverse();

  const pillsHtml = LOG_FILTERS.map((f) =>
    `<button type="button" class="clog-pill ${activeTag === f.id ? "active" : ""}" data-clog-tag="${f.id}">${esc(f.label)}</button>`
  ).join("");

  let bodyHtml = "";
  if (!groups.length) {
    bodyHtml = `<div class="muted" style="padding:6px 0">Пока нет событий по выбранному фильтру. Завершите ход или запросите ОВгП.</div>`;
  } else {
    bodyHtml = groups.map((g) => {
      const cardsHtml = g.cards.slice().reverse().map((c) => {
        const sevCls = c.severity === "critical" ? "sev-crit" : c.severity === "warn" ? "sev-warn" : "sev-info";
        const autoOpen = c.severity === "critical" || c.type.startsWith("jfs");
        const reasonsHtml = (c.reasons && c.reasons.length)
          ? `<details class="clog-why" ${autoOpen ? "open" : ""}>
               <summary>Почему так произошло</summary>
               <ul>${c.reasons.map((r) => `<li>${esc(r.text)}</li>`).join("")}</ul>
             </details>`
          : "";
        return `
          <div class="clog-card ${sevCls}">
            <div class="clog-title">${esc(c.title)}</div>
            <div class="clog-summary">${esc(c.summary)}</div>
            ${reasonsHtml}
          </div>
        `;
      }).join("");
      return `<div class="clog-turn-group"><div class="clog-turn-head">Ход ${g.turn}</div>${cardsHtml}</div>`;
    }).join("");
  }

  container.innerHTML = `
    <div class="clog-pills">${pillsHtml}</div>
    <div class="clog-list">${bodyHtml}</div>
  `;

  container.querySelectorAll("[data-clog-tag]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (onTagChange) onTagChange(btn.getAttribute("data-clog-tag"));
    });
  });
}

/**
 * Отрисовать модальное окно статистики после боя (AAR) на базе computeAarStats / toCampaignOutcome.
 */
export function renderAarModal(modalEl, state, initialSnapshot, mdmpContext, opts = {}) {
  if (!modalEl || !state) return null;
  const aar = computeAarStats(state, initialSnapshot, mdmpContext);
  const viewerSide = opts.viewerSide || "zsu";
  const enemyKey = viewerSide === "rf" ? "zsu" : "rf";
  const campOutcome = toCampaignOutcome(aar);

  const sideStats = (k) => ({
    loss: (aar.losses && aar.losses.bySide && aar.losses.bySide[k]) || {},
    fire: (aar.fire && aar.fire.bySide && aar.fire.bySide[k]) || {},
    sup: (aar.supply && aar.supply.bySide && aar.supply.bySide[k]) || {},
    cond: (aar.condition && aar.condition.bySide && aar.condition.bySide[k]) || {},
  });

  const ownS = sideStats(viewerSide);
  const enemyS = sideStats(enemyKey);

  const sideCard = (title, s, cls) => `
    <div class="aar-side-card ${cls}">
      <h4>${esc(title)}</h4>
      <div class="aar-stat-grid">
        <div><span class="aar-k">Потери л/с</span><b>${s.loss.personnelLost ?? 0} / ${s.loss.personnelInitial ?? 0} (${s.loss.casualtiesPct ?? 0}%)</b></div>
        <div><span class="aar-k">Техника (потери)</span><b>${s.loss.vehiclesLost ?? 0} / ${s.loss.vehiclesInitial ?? 0}</b></div>
        <div><span class="aar-k">Огонь (выст./попад.)</span><b>${s.fire.shots ?? 0} / ${s.fire.hits ?? 0} (${Math.round((s.fire.hitRate || 0) * 100)}%)</b></div>
        <div><span class="aar-k">Подавлений нанесено</span><b>${s.fire.suppressionsInflicted ?? 0}</b></div>
        <div><span class="aar-k">Расход БК</span><b>${s.sup.ammoSpentTotal ?? 0}</b></div>
        <div><span class="aar-k">Топливо / Вода / Еда</span><b>${s.sup.fuelSpentTotalL ?? 0}л · ${s.sup.waterSpentL ?? 0}л · ${s.sup.foodSpentKg ?? 0}кг</b></div>
      </div>
    </div>
  `;

  const ownDelta = (ownS.cond && ownS.cond.delta) || {};
  const condRows = Object.entries(ownDelta).map(([k, v]) => {
    const sign = v > 0 ? "+" : "";
    return `<span class="aar-chip">${esc(COND_RU[k] || k)}: <b>${sign}${v}</b></span>`;
  }).join("");
  const morDelta = ownS.cond && typeof ownS.cond.moraleDelta === "number"
    ? `<span class="aar-chip">Мораль: <b>${ownS.cond.moraleDelta > 0 ? "+" : ""}${ownS.cond.moraleDelta}</b></span>`
    : "";

  const tpHtml = (aar.turningPoints && aar.turningPoints.length)
    ? `<ul class="aar-tp-list">${aar.turningPoints.slice(0, 6).map((tp) =>
        `<li><b>Ход ${tp.turn}:</b> ${esc(tp.title)} <span class="muted">— ${esc(tp.why || tp.summary)}</span></li>`
      ).join("")}</ul>`
    : `<div class="muted">Переломных событий пока не зафиксировано.</div>`;

  const fireByUnitMap = new Map(((aar.fire && aar.fire.byUnit) || []).map((f) => [f.unitId, f]));
  const ownUnitsRows = ((aar.losses && aar.losses.byUnit) || []).filter((u) => u.side === viewerSide).map((u) => {
    const fu = fireByUnitMap.get(u.unitId) || { shots: 0, hits: 0 };
    const morEnd = u.morale && typeof u.morale.final === "number" ? u.morale.final : "—";
    const statusTxt = !u.alive ? "выбыл" : (u.incapable ? "небоеспособен" : (u.withdrawing ? "отходит" : "в строю"));
    return `
      <tr>
        <td>${esc(u.name)}</td>
        <td>${u.personnelCurrent}/${u.personnelInitial} (${u.personnelLost > 0 ? "−" + u.personnelLost : "0"})</td>
        <td>${fu.shots}/${fu.hits}</td>
        <td>${morEnd}</td>
        <td>${esc(statusTxt)}</td>
      </tr>
    `;
  }).join("");

  const campBtnHtml = mdmpContext
    ? `<button type="button" id="aarToCampaignBtn" class="stage-btn primary">Передать в доклад штаба (Кампания)</button>`
    : "";

  modalEl.classList.add("open");
  modalEl.setAttribute("aria-hidden", "false");
  modalEl.innerHTML = `
    <div class="modal-sheet" style="max-width:780px">
      <div class="modal-sheet-head">
        <h3>Разбор боя (AAR) · Ход ${aar.turn ?? state.turn ?? 1}${state && state.seed != null ? ` · Seed: ${state.seed}` : ""}</h3>
        <button id="aarCloseBtn" class="stage-btn dark" type="button">Закрыть</button>
      </div>
      <div class="modal-sheet-body">
        <div class="aar-sides-row">
          ${sideCard(viewerSide === "rf" ? "Ваши силы (РФ)" : "Ваши силы (ЗСУ)", ownS, "own")}
          ${sideCard(enemyKey === "rf" ? "Противник (РФ)" : "Противник (ЗСУ)", enemyS, "enemy")}
        </div>

        <div class="aar-section">
          <h5>Изменение состояния и морали ваших подразделений</h5>
          <div class="aar-chips">${condRows}${morDelta}</div>
        </div>

        <div class="aar-section">
          <h5>Ключевые и переломные моменты</h5>
          ${tpHtml}
        </div>

        <div class="aar-section">
          <h5>Сводка по вашим подразделениям</h5>
          <div style="overflow-x:auto">
            <table class="aar-table">
              <thead><tr><th>Подразделение</th><th>Л/с</th><th>Огонь</th><th>Мораль</th><th>Состояние</th></tr></thead>
              <tbody>${ownUnitsRows || "<tr><td colspan='5' class='muted'>Нет данных</td></tr>"}</tbody>
            </table>
          </div>
        </div>

        <div class="aar-foot">
          ${campBtnHtml}
          <button type="button" id="aarCloseBtn2" class="stage-btn" style="background:#1e293b;color:#fff;border-color:#1e293b">Вернуться</button>
        </div>
      </div>
    </div>
  `;

  const close = () => {
    modalEl.classList.remove("open");
    modalEl.setAttribute("aria-hidden", "true");
    if (opts.onClose) opts.onClose();
  };
  modalEl.querySelector("#aarCloseBtn")?.addEventListener("click", close);
  modalEl.querySelector("#aarCloseBtn2")?.addEventListener("click", close);
  modalEl.onclick = (e) => { if (e.target === modalEl) close(); };
  modalEl.querySelector("#aarToCampaignBtn")?.addEventListener("click", () => {
    close();
    if (opts.onSendToCampaign) opts.onSendToCampaign(aar, campOutcome);
  });

  return { aar, campOutcome };
}
