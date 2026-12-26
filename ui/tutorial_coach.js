// ui/tutorial_coach.js — Интерактивный пошаговый наставник для обучающей миссии (все механики FragO).
// Работает на десктопе и мобильных, не блокирует карту и радиальное меню.

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const STYLE_ID = "fragoTutorialCoachStyle";

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const st = document.createElement("style");
  st.id = STYLE_ID;
  st.textContent = `
    #tutorialCoach {
      position: fixed;
      left: 12px;
      bottom: 64px;
      z-index: 45;
      width: 340px;
      max-width: calc(100vw - 24px);
      background: rgba(15, 23, 42, 0.94);
      color: #f8fafc;
      border: 1px solid rgba(56, 189, 248, 0.45);
      border-radius: 10px;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
      font-family: system-ui, -apple-system, Segoe UI, sans-serif;
      font-size: 12.5px;
      line-height: 1.38;
      display: none;
      overflow: hidden;
      backdrop-filter: blur(6px);
    }
    #tutorialCoach.open { display: block; }
    #tutorialCoach .tc-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 10px;
      background: linear-gradient(90deg, rgba(14, 116, 144, 0.55), rgba(30, 41, 59, 0.9));
      border-bottom: 1px solid rgba(148, 163, 184, 0.25);
      cursor: pointer;
    }
    #tutorialCoach .tc-title {
      font-weight: 700;
      font-size: 12.5px;
      color: #e0f2fe;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    #tutorialCoach .tc-badge {
      background: #0284c7;
      color: #fff;
      font-weight: 700;
      font-size: 11px;
      padding: 2px 7px;
      border-radius: 999px;
      flex-shrink: 0;
    }
    #tutorialCoach .tc-body {
      padding: 10px;
      max-height: 50vh;
      overflow-y: auto;
    }
    #tutorialCoach.collapsed .tc-body { display: none; }
    #tutorialCoach .tc-active {
      background: rgba(30, 41, 59, 0.85);
      border: 1px solid rgba(56, 189, 248, 0.35);
      border-radius: 8px;
      padding: 8px 9px;
      margin-bottom: 8px;
    }
    #tutorialCoach .tc-step-name {
      font-weight: 700;
      color: #7dd3fc;
      margin-bottom: 3px;
    }
    #tutorialCoach .tc-mech {
      font-size: 11px;
      color: #94a3b8;
      margin-bottom: 5px;
    }
    #tutorialCoach .tc-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 7px;
    }
    #tutorialCoach button.tc-btn {
      background: #1e293b;
      color: #e2e8f0;
      border: 1px solid rgba(148, 163, 184, 0.4);
      border-radius: 6px;
      padding: 4px 8px;
      font-size: 11.5px;
      cursor: pointer;
    }
    #tutorialCoach button.tc-btn.primary {
      background: #0284c7;
      border-color: #38bdf8;
      color: #fff;
      font-weight: 600;
    }
    #tutorialCoach button.tc-btn:hover { filter: brightness(1.12); }
    #tutorialCoach .tc-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    #tutorialCoach .tc-item {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 6px;
      border-radius: 6px;
      background: rgba(15, 23, 42, 0.55);
      cursor: pointer;
      font-size: 11.5px;
    }
    #tutorialCoach .tc-item.done { color: #86efac; opacity: 0.85; }
    #tutorialCoach .tc-item.cur { background: rgba(2, 132, 199, 0.25); border: 1px solid rgba(56, 189, 248, 0.4); }
    @media (max-width: 900px) {
      #tutorialCoach {
        left: 8px;
        bottom: 68px;
        width: calc(100vw - 16px);
      }
      #tutorialCoach .tc-body { max-height: 36vh; }
    }
  `;
  document.head.appendChild(st);
}

export function createTutorialCoach({ onFocusHex, onOpenRef } = {}) {
  ensureStyles();
  let el = document.getElementById("tutorialCoach");
  if (!el) {
    el = document.createElement("aside");
    el.id = "tutorialCoach";
    el.setAttribute("aria-label", "Обучение механикам FragO");
    document.body.appendChild(el);
  }

  let steps = [];
  let doneIds = new Set();
  let activeIdx = 0;
  let collapsed = false;
  let active = false;

  function selectNextUndone() {
    const idx = steps.findIndex((s) => !doneIds.has(s.id));
    activeIdx = idx >= 0 ? idx : Math.max(0, steps.length - 1);
  }

  function render() {
    if (!active || !steps.length) {
      el.classList.remove("open");
      return;
    }
    el.classList.add("open");
    el.classList.toggle("collapsed", collapsed);
    const doneCount = doneIds.size;
    const total = steps.length;
    const cur = steps[activeIdx] || steps[0];
    const allDone = doneCount >= total;

    const listHtml = steps
      .map((s, i) => {
        const done = doneIds.has(s.id);
        const isCur = i === activeIdx;
        return `<div class="tc-item ${done ? "done" : ""} ${isCur ? "cur" : ""}" data-idx="${i}">
          <span>${done ? "✅" : "⬜"}</span>
          <span>${s.order}. ${esc(s.title)}</span>
        </div>`;
      })
      .join("");

    el.innerHTML = `
      <div class="tc-head" id="tcHeadToggle">
        <span class="tc-title">🎓 Курс командира FragO</span>
        <span class="tc-badge">${doneCount} / ${total} ${collapsed ? "▸" : "▾"}</span>
      </div>
      <div class="tc-body">
        ${allDone ? `
          <div class="tc-active">
            <div class="tc-step-name">🏆 Все механики освоены!</div>
            <div>Вы проверили все 10 ключевых систем FragO. Завершите захват учебного опорного пункта или переходите к историческим миссиям кампании ТВД.</div>
          </div>
        ` : `
          <div class="tc-active">
            <div class="tc-step-name">Шаг ${cur.order} из ${total}: ${esc(cur.title)}</div>
            <div class="tc-mech">Механика: ${esc(cur.mechanic)}</div>
            <div>${esc(cur.hint)}</div>
            <div class="tc-actions">
              ${cur.focusHex ? `<button class="tc-btn primary" type="button" id="tcFocusBtn">🎯 Показать на карте</button>` : ""}
              ${cur.checkKind === "ui_ref_or_aar" ? `<button class="tc-btn primary" type="button" id="tcRefBtn">📘 Справочник</button>` : ""}
              <button class="tc-btn" type="button" id="tcMarkDoneBtn">✓ Отметить шаг</button>
            </div>
          </div>
        `}
        <div class="tc-list">${listHtml}</div>
      </div>
    `;

    const head = el.querySelector("#tcHeadToggle");
    if (head) head.onclick = () => { collapsed = !collapsed; render(); };

    const focusBtn = el.querySelector("#tcFocusBtn");
    if (focusBtn && cur && cur.focusHex && onFocusHex) {
      focusBtn.onclick = () => onFocusHex(cur.focusHex[0], cur.focusHex[1]);
    }
    const refBtn = el.querySelector("#tcRefBtn");
    if (refBtn && onOpenRef) {
      refBtn.onclick = () => { onOpenRef(); recordEvent("ui_ref_or_aar"); };
    }
    const markBtn = el.querySelector("#tcMarkDoneBtn");
    if (markBtn && cur) {
      markBtn.onclick = () => {
        doneIds.add(cur.id);
        selectNextUndone();
        render();
      };
    }
    el.querySelectorAll(".tc-item").forEach((node) => {
      node.addEventListener("click", () => {
        const idx = Number(node.dataset.idx);
        if (Number.isFinite(idx) && steps[idx]) {
          activeIdx = idx;
          render();
          if (steps[idx].focusHex && onFocusHex) {
            onFocusHex(steps[idx].focusHex[0], steps[idx].focusHex[1]);
          }
        }
      });
    });
  }

  function start(tutorialSteps) {
    steps = Array.isArray(tutorialSteps) ? tutorialSteps.slice() : [];
    doneIds = new Set();
    activeIdx = 0;
    collapsed = !!(window.matchMedia && window.matchMedia("(max-width: 900px)").matches);
    active = steps.length > 0;
    render();
  }

  function stop() {
    active = false;
    steps = [];
    doneIds = new Set();
    render();
  }

  function recordEvent(kind) {
    if (!active || !steps.length) return;
    let changed = false;
    for (const s of steps) {
      if (s.checkKind === kind && !doneIds.has(s.id)) {
        doneIds.add(s.id);
        changed = true;
      }
    }
    if (changed) {
      selectNextUndone();
      render();
    }
  }

  function syncFromState(v) {
    if (!active || !v || !steps.length) return;
    if (v.turn >= 2) {
      recordEvent("turn_advanced");
      recordEvent("contact_or_turn");
    }
    if (Array.isArray(v.contacts) && v.contacts.length > 0) {
      recordEvent("contact_or_turn");
    }
  }

  return { start, stop, recordEvent, syncFromState, isActive: () => active };
}
