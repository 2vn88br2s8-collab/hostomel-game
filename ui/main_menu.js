// ui/main_menu.js — диегетическое главное меню (штабная доска), оверлеи инструментов и мобильная шторка.
// Новые бои запускаются только через ТВД: секция «ТВД» → Кампания «Битва за Киев» или ЛБС.

const $ = (id) => document.getElementById(id);

export function initMainMenu({
  hasActiveBattle,
  hasSavedGame,
  onResumeBattle,
  onLoadSaved,
  onOpenCampaign,
  onOpenLbs,
}) {
  const menuEl = $("menu");
  const resumeBtn = $("menuResume");
  const loadBtn = $("menuLoad");

  const toolModal = $("toolModal");
  const toolFrame = $("toolModalFrame");
  const toolTitle = $("toolModalTitle");
  const toolExt = $("toolModalExt");
  const toolBack = $("toolModalBack");

  const rulesModal = $("rulesModal");
  const rulesClose = $("rulesModalClose");
  const lbsScreen = $("lbsScreen");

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

  if (resumeBtn) {
    resumeBtn.addEventListener("click", () => onResumeBattle());
  }
  if (loadBtn) {
    loadBtn.addEventListener("click", () => onLoadSaved());
  }

  // Инструменты штаба: Редактор батальона (ОШС). Конструктор значков открывается из редактора.
  const btnUnitEd = $("openUnitEditor");
  if (btnUnitEd) {
    btnUnitEd.addEventListener("click", () =>
      openToolModal("Редактор батальона (ОШС)", "tools/unit_editor/index.html")
    );
  }
  if (toolBack) toolBack.addEventListener("click", closeToolModal);

  // ТВД: Кампания «Битва за Киев»
  const openCampaign = () => { if (onOpenCampaign) onOpenCampaign(); };
  const btnCamp = $("openCampaignBtn");
  if (btnCamp) btnCamp.addEventListener("click", openCampaign);
  const btnGoTvd = $("menuGoTvd");
  if (btnGoTvd) btnGoTvd.addEventListener("click", openCampaign);

  // ТВД: ЛБС (каркас режима «в разработке»)
  function openLbs() {
    if (!lbsScreen) return;
    if (menuEl) menuEl.style.display = "none";
    lbsScreen.classList.add("open");
    lbsScreen.setAttribute("aria-hidden", "false");
    if (onOpenLbs) onOpenLbs();
  }
  function closeLbs() {
    if (!lbsScreen) return;
    lbsScreen.classList.remove("open");
    lbsScreen.setAttribute("aria-hidden", "true");
    if (menuEl) menuEl.style.display = "flex";
    syncMenuButtons();
  }
  const btnLbs = $("openLbsBtn");
  if (btnLbs) btnLbs.addEventListener("click", openLbs);
  for (const id of ["lbsBackMenu", "lbsBackMenuBottom"]) {
    const b = $(id);
    if (b) b.addEventListener("click", closeLbs);
  }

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
    if (lbsScreen && lbsScreen.classList.contains("open")) {
      closeLbs();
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

  syncMenuButtons();

  return {
    syncMenuButtons,
    openToolModal,
    closeToolModal,
    openRulesModal,
    closeRulesModal,
    openLbs,
    closeLbs,
    setSheetCollapsed,
  };
}
