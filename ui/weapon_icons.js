// ui/symbols.js — векторные SVG/Canvas значки вооружения для отдельных бойцов и подгрупп (formats.md 12.D).
// Не пересекается с каталогом Наказа № 140 (data/symbols/).

export const WEAPON_ICON_RU = {
  rifle: "стрелок (АК)",
  mg: "пулемётчик (ПКМ)",
  rpg: "гранатомётчик (РПГ)",
  sniper: "снайпер (СВД)",
  atgm: "ПТРК",
  manpads: "ПЗРК",
  gl: "гранатомёт (АГС/ГП)",
  medic: "медик",
  cmd: "командир",
};

const SVG_PATHS = {
  rifle: "<path d='M3 13h13l2-2h3v2h-2l-1 2h-4l-1 2h-2l1-2H6l-2 2H2z'/>",
  mg: "<path d='M2 12h15l2-1h3v2h-3l-1 1h-3l2 4h-2l-2-4h-3l-2 4H6l2-4H3z'/>",
  rpg: "<path d='M2 12h14l4-2 2 2-2 2-4-2H2zm8 0v4h2v-4z'/>",
  sniper: "<path d='M2 13h17l3-1v2l-3-1H2zm7-4h5v2H9z'/>",
  atgm: "<path d='M3 10h14l4 2-4 2H3zm4 4l-2 4h2l2-4zm6 0l2 4h2l-2-4z'/>",
  manpads: "<path d='M2 14l16-8 3 1-2 3-15 7zm8-1v5h2v-6z'/>",
  gl: "<path d='M3 11h12l4-1v4l-4-1H3zm9 2l3 5h-2l-2-4-2 4H7l3-5z'/>",
  medic: "<path d='M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z'/>",
  cmd: "<path d='M12 3l2.5 5.5L20 9.5l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-1z'/>",
};

export function weaponIconSvg(code, size = 14) {
  const path = SVG_PATHS[code] || SVG_PATHS.rifle;
  return "<svg class='wIcon' width='" + size + "' height='" + size + "' viewBox='0 0 24 24' fill='currentColor' aria-hidden='true'>" + path + "</svg>";
}

/** Отрисовка компактного значка отдельного бойца на карте (Canvas). */
export function drawWeaponBadge(ctx, px, py, iconCode, side, size) {
  const r = Math.max(9, Math.min(18, size * 0.34));
  const fill = side === "zsu" ? "#2d6cb4" : "#b93a32";
  const border = "#ffffff";
  ctx.save();
  ctx.beginPath();
  ctx.arc(px, py, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = border;
  ctx.stroke();

  // Векторный символ внутри круга
  ctx.strokeStyle = "#ffffff";
  ctx.fillStyle = "#ffffff";
  ctx.lineWidth = Math.max(1.4, r * 0.14);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const s = r * 0.58;
  ctx.beginPath();
  if (iconCode === "medic") {
    ctx.moveTo(px - s, py); ctx.lineTo(px + s, py);
    ctx.moveTo(px, py - s); ctx.lineTo(px, py + s);
    ctx.stroke();
  } else if (iconCode === "cmd") {
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + i * Math.PI * 2 / 5;
      const b = a + Math.PI / 5;
      if (i === 0) ctx.moveTo(px + Math.cos(a) * s, py + Math.sin(a) * s);
      else ctx.lineTo(px + Math.cos(a) * s, py + Math.sin(a) * s);
      ctx.lineTo(px + Math.cos(b) * s * 0.45, py + Math.sin(b) * s * 0.45);
    }
    ctx.closePath();
    ctx.fill();
  } else if (iconCode === "mg") {
    ctx.moveTo(px - s, py - s * 0.15); ctx.lineTo(px + s, py - s * 0.15);
    ctx.moveTo(px + s * 0.2, py - s * 0.15); ctx.lineTo(px + s * 0.65, py + s * 0.7);
    ctx.moveTo(px + s * 0.2, py - s * 0.15); ctx.lineTo(px - s * 0.25, py + s * 0.7);
    ctx.stroke();
  } else if (iconCode === "rpg" || iconCode === "atgm") {
    ctx.moveTo(px - s, py); ctx.lineTo(px + s * 0.6, py);
    ctx.moveTo(px + s * 0.3, py - s * 0.4); ctx.lineTo(px + s, py); ctx.lineTo(px + s * 0.3, py + s * 0.4);
    if (iconCode === "atgm") {
      ctx.moveTo(px - s * 0.2, py); ctx.lineTo(px - s * 0.6, py + s * 0.7);
      ctx.moveTo(px + s * 0.1, py); ctx.lineTo(px + s * 0.4, py + s * 0.7);
    }
    ctx.stroke();
  } else if (iconCode === "manpads") {
    ctx.moveTo(px - s * 0.8, py + s * 0.5); ctx.lineTo(px + s * 0.8, py - s * 0.5);
    ctx.moveTo(px + s * 0.3, py - s * 0.6); ctx.lineTo(px + s * 0.85, py - s * 0.5); ctx.lineTo(px + s * 0.6, py);
    ctx.stroke();
  } else if (iconCode === "sniper") {
    ctx.moveTo(px - s, py + s * 0.15); ctx.lineTo(px + s, py + s * 0.15);
    ctx.moveTo(px - s * 0.3, py - s * 0.35); ctx.lineTo(px + s * 0.35, py - s * 0.35);
    ctx.stroke();
  } else if (iconCode === "gl") {
    ctx.moveTo(px - s * 0.8, py - s * 0.1); ctx.lineTo(px + s * 0.8, py - s * 0.1);
    ctx.arc(px + s * 0.5, py - s * 0.1, s * 0.25, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    // rifle
    ctx.moveTo(px - s, py + s * 0.15); ctx.lineTo(px + s, py - s * 0.15);
    ctx.moveTo(px - s * 0.2, py + s * 0.05); ctx.lineTo(px - s * 0.1, py + s * 0.55);
    ctx.stroke();
  }
  ctx.restore();
}
