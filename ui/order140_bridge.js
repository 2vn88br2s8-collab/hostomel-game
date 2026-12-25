// ui/order140_bridge.js — мост между FragO UI и рендерером Наказа № 140 (tools/symbol_builder/order140_svg.js).
// Кэширует SVG-строки и декодированные Image для быстрой отрисовки на Canvas (в том числе на мобильных),
// с мгновенным фолбэком на window.VectorSymbols / drawWeaponBadge до декодирования или для немаппированных ключей.

import renderOrder140Svg, {
  GAME_SYMBOL_MAP,
  SOLDIER_ICON_MAP,
  renderGameSymbol,
  renderSoldierIcon,
} from "../tools/symbol_builder/order140_svg.js";
import { drawWeaponBadge } from "./weapon_icons.js";

const svgCache = new Map();
const imgCache = new Map();
let onReadyCb = null;
let rafPending = false;

export function setSymbolReadyCallback(fn) {
  onReadyCb = typeof fn === "function" ? fn : null;
}

function notifyReady() {
  if (!onReadyCb || rafPending) return;
  rafPending = true;
  const run = () => {
    rafPending = false;
    try { onReadyCb(); } catch (_) {}
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
  else setTimeout(run, 16);
}

function unitCacheKey(u) {
  if (u && u.symbolSpec) {
    return "spec:" + JSON.stringify(u.symbolSpec);
  }
  const sym = (u && (u.symbol || u.fn)) || "infantry";
  const side = (u && (u.side || u.affiliation)) || "zsu";
  const ech = (u && u.echelon) || "";
  return "u:" + sym + "|" + side + "|" + ech;
}

function soldierCacheKey(iconCode, side) {
  return "s:" + (iconCode || "rifle") + "|" + (side || "zsu");
}

export function getOrder140UnitSvg(u, pxSize = 96) {
  const key = unitCacheKey(u) + "@" + pxSize;
  if (svgCache.has(key)) return svgCache.get(key);
  let svg = null;
  try {
    if (u && u.symbolSpec) {
      svg = renderOrder140Svg(u.symbolSpec, { size: pxSize });
    } else {
      const sym = (u && (u.symbol || u.fn)) || "infantry";
      if (GAME_SYMBOL_MAP[sym]) {
        svg = renderGameSymbol(sym, {
          affiliation: (u && (u.side || u.affiliation)) || "zsu",
          echelon: u && u.echelon,
        }, { size: pxSize });
      }
    }
  } catch (_) {
    svg = null;
  }
  svgCache.set(key, svg);
  return svg;
}

export function getOrder140SoldierSvg(iconCode, side, pxSize = 64) {
  const key = soldierCacheKey(iconCode, side) + "@" + pxSize;
  if (svgCache.has(key)) return svgCache.get(key);
  let svg = null;
  try {
    if (iconCode && SOLDIER_ICON_MAP[iconCode]) {
      svg = renderSoldierIcon(iconCode, {
        affiliation: side || "zsu",
        framed: true,
      }, { size: pxSize });
    }
  } catch (_) {
    svg = null;
  }
  svgCache.set(key, svg);
  return svg;
}

function getCachedImage(cacheKey, svgString) {
  if (!svgString) return null;
  let entry = imgCache.get(cacheKey);
  if (entry) return entry.ready ? entry.img : null;

  const img = new Image();
  entry = { img, ready: false, failed: false };
  imgCache.set(cacheKey, entry);
  img.onload = () => {
    entry.ready = true;
    notifyReady();
  };
  img.onerror = () => {
    entry.failed = true;
  };
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
  return img.complete && img.naturalWidth > 0 ? (entry.ready = true, img) : null;
}

/**
 * Отрисовка знака подразделения на Canvas через рендерер Наказа № 140
 * (поддерживает u.symbolSpec из редактора батальона и стандартные ключи игры).
 */
export function drawOrder140Unit(ctx, px, py, u, size) {
  const renderPx = 96;
  const key = unitCacheKey(u) + "@" + renderPx;
  const svg = getOrder140UnitSvg(u, renderPx);
  const img = getCachedImage(key, svg);
  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    // Масштабируем так, чтобы визуальный размер совпадал с VectorSymbols (где size ≈ высота рамки с эшелоном)
    const targetH = size * 1.18;
    const aspect = img.naturalWidth / img.naturalHeight;
    const drawH = targetH;
    const drawW = targetH * aspect;
    ctx.drawImage(img, Math.round(px - drawW / 2), Math.round(py - drawH / 2), Math.round(drawW), Math.round(drawH));
    return true;
  }
  // Безопасный фолбэк (первый кадр до декодирования SVG или немаппированный ключ)
  if (typeof window !== "undefined" && window.VectorSymbols) {
    window.VectorSymbols.drawSymbol(ctx, px, py, {
      affiliation: (u && (u.side || u.affiliation)) || "zsu",
      symbol: (u && (u.symbol || u.fn)) || "infantry",
      echelon: u && u.echelon,
      size,
    });
    return true;
  }
  return false;
}

/**
 * Отрисовка знака отдельного бойца v4 на Canvas через renderSoldierIcon (Наказ № 140)
 * с фолбэком на drawWeaponBadge.
 */
export function drawOrder140Soldier(ctx, px, py, iconCode, side, size) {
  const renderPx = 64;
  const key = soldierCacheKey(iconCode, side) + "@" + renderPx;
  const svg = getOrder140SoldierSvg(iconCode, side, renderPx);
  const img = getCachedImage(key, svg);
  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    const targetH = Math.max(22, size * 0.92);
    const aspect = img.naturalWidth / img.naturalHeight;
    const drawH = targetH;
    const drawW = targetH * aspect;
    ctx.drawImage(img, Math.round(px - drawW / 2), Math.round(py - drawH / 2), Math.round(drawW), Math.round(drawH));
    return true;
  }
  drawWeaponBadge(ctx, px, py, iconCode, side, size);
  return true;
}
