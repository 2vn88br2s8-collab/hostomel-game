// ui/radial_menu.js — Двухкольцевое ATAK-радиальное меню приказов (SVG, 2D + 2.5D, touch + mouse)

const SVG_NS = "http://www.w3.org/2000/svg";

const INNER_R0 = 34;
const INNER_R1 = 78;
const OUTER_R0 = 83;
const OUTER_R1 = 136;
const FULL_R = 142;

const ICONS = {
  maneuver: '<path d="M-6 5 L5 -6 M5 -6 L-1 -6 M5 -6 L5 0"/>',
  fire: '<circle cx="0" cy="0" r="6"/><path d="M0 -9 V-4 M0 4 V9 M-9 0 H-4 M4 0 H9"/>',
  defense: '<path d="M0 -7 L6 -4 V1 C6 5 3 7 0 8 C-3 7 -6 5 -6 1 V-4 Z"/>',
  unit: '<circle cx="0" cy="-3" r="3"/><path d="M-6 6 C-6 2 -3 1 0 1 C3 1 6 2 6 6"/>',

  fast: '<path d="M-6 -4 L1 0 L-6 4 M0 -4 L7 0 L0 4"/>',
  stealth: '<path d="M-7 0 C-4 -4 4 -4 7 0 C4 4 -4 4 -7 0 Z"/><circle cx="0" cy="0" r="2"/>',
  contact: '<path d="M0 -7 L6 5 H-6 Z"/><path d="M0 -2 V1 M0 3.5 V3.8"/>',
  assault: '<path d="M-6 5 L5 -6 M1 -6 H5 V-2 M-6 -1 L1 6"/>',
  withdraw: '<path d="M5 -4 H-2 C-5 -4 -6 -2 -6 0 C-6 2 -5 4 -2 4 H4 M-1 -7 L-5 -4 L-1 -1"/>',

  target: '<circle cx="0" cy="0" r="5"/><circle cx="0" cy="0" r="1.5"/><path d="M0 -8 V-5 M0 5 V8 M-8 0 H-5 M5 0 H8"/>',
  prep: '<path d="M-6 0 H6 M0 -6 V6 M-4 -4 L4 4"/>',
  jfs: '<path d="M-5 5 L5 -5 M2 -6 L6 -6 L6 -2 M-6 2 L-2 6"/>',
  smoke: '<path d="M-5 4 C-7 1 -5 -2 -2 -2 C-1 -5 3 -5 4 -2 C7 -2 7 2 5 4 Z"/>',

  dig: '<path d="M-6 5 H6 M-3 5 V1 L0 -4 L3 1 V5"/>',
  ambush: '<path d="M-6 2 Q0 -5 6 2"/><path d="M-4 5 H4"/>',
  holdFire: '<path d="M0 -6 L6 -3 V2 C6 5 3 7 0 8 C-3 7 -6 5 -6 2 V-3 Z M-2 1 L0 3 L3 -1"/>',
  mines: '<circle cx="0" cy="1" r="4"/><path d="M0 -3 V-6 M-3 -2 L-5 -4 M3 -2 L5 -4 M-4 1 H-7 M4 1 H7"/>',
  breach: '<path d="M-6 4 L6 -4 M-6 -4 L6 4 M-7 0 H-4 M4 0 H7"/>',

  front: '<path d="M0 6 V-6 M-4 -2 L0 -6 L4 -2"/>',
  split: '<path d="M0 5 V0 M0 0 L-5 -5 M0 0 L5 -5 M-5 -2 V-5 H-2 M5 -2 V-5 H2"/>',
  info: '<circle cx="0" cy="0" r="6"/><path d="M0 -2.5 V-2.8 M0 0 V3.5"/>',
  cancel: '<path d="M-5 -5 L5 5 M5 -5 L-5 5"/>',
};

export const RADIAL_SCHEMA = [
  {
    id: "maneuver",
    label: "Манёвр",
    icon: "maneuver",
    items: [
      { id: "maneuver_fast", label: "Быстро", icon: "fast", prompt: "Манёвр (Быстро / марш)" },
      { id: "maneuver_stealth", label: "Скрытно", icon: "stealth", prompt: "Манёвр (Скрытно)" },
      { id: "maneuver_contact", label: "Контакт", icon: "contact", prompt: "Манёвр (До контакта)" },
      { id: "maneuver_assault", label: "Штурм", icon: "assault", prompt: "Манёвр (Штурм)" },
      { id: "maneuver_withdraw", label: "Отход", icon: "withdraw", prompt: "Отход с прикрытием" },
    ],
  },
  {
    id: "fire",
    label: "Огонь",
    icon: "fire",
    items: [
      { id: "fire_target", label: "Огонь", icon: "target", prompt: "Выберите цель огня" },
      { id: "fire_prep", label: "Готовн.", icon: "prep", prompt: "Сектор готовности к огню" },
      { id: "fire_jfs", label: "ОВгП", icon: "jfs" },
      { id: "fire_smoke", label: "Дымы", icon: "smoke", prompt: "Гекс для дымовой завесы" },
    ],
  },
  {
    id: "defense",
    label: "Оборона",
    icon: "defense",
    items: [
      { id: "def_dig", label: "Окоп", icon: "dig" },
      { id: "def_stealth", label: "Скрытно", icon: "ambush" },
      { id: "def_combat", label: "Бой", icon: "holdFire" },
      { id: "def_mines", label: "Мины", icon: "mines" },
      { id: "def_breach", label: "Проход", icon: "breach" },
    ],
  },
  {
    id: "unit",
    label: "Отряд",
    icon: "unit",
    items: [
      { id: "unit_front", label: "Фронт", icon: "front", prompt: "Выберите направление фронта" },
      { id: "unit_split", label: "Делить", icon: "split" },
      { id: "unit_info", label: "Инфо", icon: "info" },
      { id: "unit_cancel", label: "Сброс", icon: "cancel" },
    ],
  },
];

function polar(r, deg) {
  const rad = (deg * Math.PI) / 180;
  return [r * Math.cos(rad), r * Math.sin(rad)];
}

function sectorPath(r0, r1, a0, a1) {
  const [x0, y0] = polar(r0, a0);
  const [x1, y1] = polar(r1, a0);
  const [x2, y2] = polar(r1, a1);
  const [x3, y3] = polar(r0, a1);
  const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
  return [
    `M ${x0.toFixed(2)} ${y0.toFixed(2)}`,
    `L ${x1.toFixed(2)} ${y1.toFixed(2)}`,
    `A ${r1} ${r1} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    `L ${x3.toFixed(2)} ${y3.toFixed(2)}`,
    `A ${r0} ${r0} 0 ${large} 0 ${x0.toFixed(2)} ${y0.toFixed(2)}`,
    "Z",
  ].join(" ");
}

function el(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

export function createRadialMenu({ onAction, onClose } = {}) {
  let backdrop = document.getElementById("radialMenuBackdrop");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "radialMenuBackdrop";
    document.body.appendChild(backdrop);
  }
  let host = document.getElementById("radialMenuHost");
  if (!host) {
    host = document.createElement("div");
    host.id = "radialMenuHost";
    document.body.appendChild(host);
  }

  let isOpen = false;
  let currentUnit = null;
  let activeInnerId = null;
  let anchorX = 0;
  let anchorY = 0;

  function clampAnchor(x, y) {
    const vw = window.innerWidth || 390;
    const vh = window.innerHeight || 844;
    const padX = FULL_R + 12;
    const padTop = FULL_R + 56;
    const padBot = FULL_R + 74;
    const cx = Math.max(padX, Math.min(vw - padX, x));
    const cy = Math.max(padTop, Math.min(vh - padBot, y));
    return [cx, cy];
  }

  function buildSector({ r0, r1, a0, a1, id, label, icon, isOuter, isActive, onClick }) {
    const g = el("g", {
      class: `radial-sector${isOuter ? " outer" : ""}${isActive ? " active" : ""}`,
      "data-radial-id": id,
    });
    const gap = isOuter ? 1.4 : 1.6;
    const path = el("path", {
      class: "sector-bg",
      d: sectorPath(r0, r1, a0 + gap * 0.5, a1 - gap * 0.5),
    });
    g.appendChild(path);

    const midA = (a0 + a1) / 2;
    const midR = (r0 + r1) / 2;
    const [mx, my] = polar(midR, midA);

    const iconG = el("g", {
      class: "radial-icon",
      transform: `translate(${mx.toFixed(1)}, ${(my - 6).toFixed(1)}) scale(${isOuter ? 0.88 : 1.0})`,
    });
    iconG.innerHTML = ICONS[icon] || ICONS.info;
    g.appendChild(iconG);

    const txt = el("text", {
      class: "radial-label",
      x: mx.toFixed(1),
      y: (my + 11).toFixed(1),
    });
    txt.textContent = label;
    g.appendChild(txt);

    const fire = (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      onClick();
    };
    g.addEventListener("click", fire);
    return g;
  }

  function render() {
    host.innerHTML = "";
    const dim = FULL_R * 2;
    const svg = el("svg", {
      class: "radial-svg",
      width: dim,
      height: dim,
      viewBox: `${-FULL_R} ${-FULL_R} ${dim} ${dim}`,
    });

    // Center hollow ring + tactical red reticle
    svg.appendChild(el("circle", { class: "radial-center-ring", cx: 0, cy: 0, r: INNER_R0 - 3 }));
    const ret = el("g", { class: "radial-reticle" });
    ret.innerHTML = '<circle cx="0" cy="0" r="8"/><path d="M0 -13 V-8 M0 8 V13 M-13 0 H-8 M8 0 H13"/>';
    svg.appendChild(ret);

    // Inner ring (4 equal 90° sectors, starting at -135° so top = Манёвр, right = Огонь, bottom = Оборона, left = Отряд)
    const step = 360 / RADIAL_SCHEMA.length;
    const startAngle = -135;

    RADIAL_SCHEMA.forEach((sec, idx) => {
      const a0 = startAngle + idx * step;
      const a1 = a0 + step;
      const isActive = activeInnerId === sec.id;
      svg.appendChild(buildSector({
        r0: INNER_R0,
        r1: INNER_R1,
        a0,
        a1,
        id: sec.id,
        label: sec.label,
        icon: sec.icon,
        isOuter: false,
        isActive,
        onClick: () => {
          activeInnerId = activeInnerId === sec.id ? null : sec.id;
          render();
        },
      }));

      // Outer sub-ring arc centered around the active inner sector
      if (isActive && sec.items && sec.items.length) {
        const count = sec.items.length;
        const arcPerItem = count >= 5 ? 40 : 44;
        const totalArc = count * arcPerItem;
        const midInner = (a0 + a1) / 2;
        const oStart = midInner - totalArc / 2;
        sec.items.forEach((item, j) => {
          const oa0 = oStart + j * arcPerItem;
          const oa1 = oa0 + arcPerItem;
          svg.appendChild(buildSector({
            r0: OUTER_R0,
            r1: OUTER_R1,
            a0: oa0,
            a1: oa1,
            id: item.id,
            label: item.label,
            icon: item.icon,
            isOuter: true,
            isActive: false,
            onClick: () => {
              const u = currentUnit;
              close(false);
              if (onAction) onAction(item, u);
            },
          }));
        });
      }
    });

    host.appendChild(svg);
  }

  function open(unit, screenX, screenY, initialInnerId = null) {
    currentUnit = unit;
    activeInnerId = initialInnerId;
    const [cx, cy] = clampAnchor(screenX, screenY);
    anchorX = cx;
    anchorY = cy;
    host.style.left = Math.round(anchorX) + "px";
    host.style.top = Math.round(anchorY) + "px";
    render();
    backdrop.classList.add("open");
    host.classList.add("open");
    isOpen = true;
  }

  function close(notify = true) {
    if (!isOpen) return;
    isOpen = false;
    activeInnerId = null;
    backdrop.classList.remove("open");
    host.classList.remove("open");
    host.innerHTML = "";
    if (notify && onClose) onClose();
  }

  backdrop.addEventListener("click", (ev) => {
    ev.stopPropagation();
    close(true);
  });

  window.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && isOpen) close(true);
  });

  return {
    open,
    close,
    isOpen: () => isOpen,
    getUnit: () => currentUnit,
  };
}
