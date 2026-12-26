// ui/main_menu.js — диегетическое главное меню (штабная доска), оверлеи инструментов и мобильная шторка.

const $ = (id) => document.getElementById(id);

export function initMainMenu({
  hasActiveBattle,
  hasSavedGame,
  missions = [],
  onStartMatch,
  onStartScenario,
  onResumeBattle,
  onLoadSaved,
  onOpenCampaign,
  onOpenMdmp,
  onOpenPlanningRef,
}) {
  const menuEl = $("menu");
  const resumeBtn = $("menuResume");
  const loadBtn = $("menuLoad");
  const quickStartBtn = $("menuQuickStart");

  const toolModal = $("toolModal");
  const toolFrame = $("toolModalFrame");
  const toolTitle = $("toolModalTitle");
  const toolExt = $("toolModalExt");
  const toolBack = $("toolModalBack");

  const rulesModal = $("rulesModal");
  const rulesClose = $("rulesModalClose");

  let selectedMode = "rf";

  function syncMenuButtons() {
    const active = !!hasActiveBattle();
    const saved = !!hasSavedGame();
    if (resumeBtn) resumeBtn.style.display = active ? "flex" : "none";
    if (loadBtn) {
      loadBtn.style.display = saved ? "flex" : "none";
      loadBtn.disabled = !saved;
    }
  }

  function openToolModal(title, url) {
    if (!toolModal || !toolFrame) return;
    if (toolTitle) toolTitle.textContent = title;
    if (toolExt) toolExt.href = url;
    if (toolFrame.getAttribute("src") !== url) {
      toolFrame.setAttribute("src", url);
    }
    toolModal.classList.add("open");
    toolModal.setAttribute("aria-hidden", "false");
  }

  function closeToolModal() {
    if (!toolModal) return;
    toolModal.classList.remove("open");
    toolModal.setAttribute("aria-hidden", "true");
  }

  function openRulesModal() {
    if (!rulesModal) return;
    rulesModal.classList.add("open");
    rulesModal.setAttribute("aria-hidden", "false");
  }

  function closeRulesModal() {
    if (!rulesModal) return;
    rulesModal.classList.remove("open");
    rulesModal.setAttribute("aria-hidden", "true");
  }

  // Кнопки запуска сценария
  if (quickStartBtn) {
    quickStartBtn.addEventListener("click", () => onStartMatch(selectedMode));
  }
  if (resumeBtn) {
    resumeBtn.addEventListener("click", () => onResumeBattle());
  }
  if (loadBtn) {
    loadBtn.addEventListener("click", () => onLoadSaved());
  }

  // Кнопки выбора стороны на планшете сразу запускают бой (сохраняя совместимость с [data-mode])
  document.querySelectorAll("#menu [data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedMode = btn.dataset.mode || "rf";
      onStartMatch(selectedMode);
    });
  });

  // Инструменты (Редактор батальона ОШС и Конструктор значков Наказа № 140)
  const btnUnitEd = $("openUnitEditor");
  if (btnUnitEd) {
    btnUnitEd.addEventListener("click", () =>
      openToolModal("Редактор батальона (ОШС)", "tools/unit_editor/index.html")
    );
  }
  const btnSym = $("openSymbolBuilder");
  if (btnSym) {
    btnSym.addEventListener("click", () =>
      openToolModal("Конструктор значков (Наказ № 140)", "tools/symbol_builder/index.html")
    );
  }
  if (toolBack) toolBack.addEventListener("click", closeToolModal);

  // Уровень 1 (Кампания / ЛБЗ), Уровень 2 (MDMP) и Справочник планирования
  const btnCamp = $("openCampaignBtn");
  if (btnCamp) btnCamp.addEventListener("click", () => { if (onOpenCampaign) onOpenCampaign(); });
  const btnMdmp = $("openMdmpBtn");
  if (btnMdmp) btnMdmp.addEventListener("click", () => { if (onOpenMdmp) onOpenMdmp(); });
  const btnPlanRef = $("openPlanningRefBtn");
  if (btnPlanRef) btnPlanRef.addEventListener("click", () => { if (onOpenPlanningRef) onOpenPlanningRef(); });

  // Памятка правил
  const btnRules = $("openRulesModal");
  if (btnRules) btnRules.addEventListener("click", openRulesModal);
  if (rulesClose) rulesClose.addEventListener("click", closeRulesModal);
  if (rulesModal) {
    rulesModal.addEventListener("click", (e) => {
      if (e.target === rulesModal) closeRulesModal();
    });
  }

  // Закрытие оверлеев по Escape
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (toolModal && toolModal.classList.contains("open")) {
      closeToolModal();
      return;
    }
    if (rulesModal && rulesModal.classList.contains("open")) {
      closeRulesModal();
      return;
    }
    if (menuEl && menuEl.style.display !== "none" && hasActiveBattle()) {
      onResumeBattle();
    }
  });

  // Мобильная сворачиваемая шторка (#tools + #sheetHandle)
  const toolsEl = $("tools");
  const handleEl = $("sheetHandle");
  const toggleBtn = $("sheetToggleBtn");

  function setSheetCollapsed(collapsed) {
    if (!toolsEl) return;
    toolsEl.classList.toggle("sheet-collapsed", !!collapsed);
    if (toggleBtn) {
      toggleBtn.textContent = collapsed ? "▲ Приказы" : "▼ Свернуть";
    }
  }

  function isMobileViewport() {
    return window.matchMedia && window.matchMedia("(max-width: 900px)").matches;
  }

  if (toolsEl && isMobileViewport()) {
    setSheetCollapsed(true);
  }

  if (handleEl) {
    let startY = null;
    handleEl.addEventListener("touchstart", (e) => {
      if (e.touches.length === 1) startY = e.touches[0].clientY;
    }, { passive: true });
    handleEl.addEventListener("touchend", (e) => {
      if (startY === null) return;
      const dy = (e.changedTouches[0] ? e.changedTouches[0].clientY : startY) - startY;
      startY = null;
      if (dy < -24) setSheetCollapsed(false);
      else if (dy > 24) setSheetCollapsed(true);
    }, { passive: true });
    handleEl.addEventListener("click", () => {
      if (!toolsEl) return;
      setSheetCollapsed(!toolsEl.classList.contains("sheet-collapsed"));
    });
  }

  // Карточки миссий расширенной кампании и обучения
  const missionBox = $("missionSelector");
  if (missionBox && Array.isArray(missions) && missions.length) {
    const esc = (s) => String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    missionBox.innerHTML = missions.map((m) => {
      const isTut = m.category === "tutorial";
      const diffCls = isTut ? "tutorial" : (m.difficulty === "hard" ? "hard" : "medium");
      const btns = isTut
        ? `<button type="button" class="btn-tut" data-scen="${esc(m.id)}" data-scen-mode="zsu">🎓 Начать обучение</button>`
        : `<button type="button" class="btn-zsu" data-scen="${esc(m.id)}" data-scen-mode="zsu">ЗСУ</button><button type="button" class="btn-rf" data-scen="${esc(m.id)}" data-scen-mode="rf">РФ</button>`;
      return `<article class="mission-card ${isTut ? "tutorial" : ""}">` +
        `<h4>${esc(m.shortTitle || m.title)}</h4>` +
        `<div class="mission-badges"><span class="mission-badge ${diffCls}">${esc(m.difficultyLabel)}</span><span class="mission-badge">${esc(m.scaleLabel)}</span></div>` +
        `<p class="mission-desc">${esc(m.summary)}</p>` +
        `<div class="mission-actions">${btns}</div></article>`;
    }).join("");
    missionBox.querySelectorAll("[data-scen]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sid = btn.getAttribute("data-scen");
        const mode = btn.getAttribute("data-scen-mode") || "zsu";
        if (onStartScenario) onStartScenario(sid, mode);
        else if (onStartMatch) onStartMatch(mode);
      });
    });
  }

  syncMenuButtons();

  return {
    syncMenuButtons,
    openToolModal,
    closeToolModal,
    openRulesModal,
    closeRulesModal,
    setSheetCollapsed,
  };
}
