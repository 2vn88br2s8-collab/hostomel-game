/* Векторные условные знаки подразделений по ВКДП 5(3)-00(01).02 (приказ ГК ВСУ № 140 от 11.09.2020).
   Замена пиксельных знаков js/symbols.js для карты OpenTopoMap: те же формы, цвета и значки,
   но рисуются векторно (Path2D на canvas или строка SVG), поэтому чёткие при любом масштабе.
   ЗСУ (свои) — прямоугольник, заливка #80e0ff. РФ (противник) — ромб, заливка #ff8080. Обводка чёрная.
   Логическая сетка знака 44×40 (как в пиксельной версии), масштаб = size / 40. */
(function (global) {
  "use strict";

  const AFF = {
    zsu: { frame: "rect", fill: "#80e0ff", stroke: "#000000", name: "ЗСУ", affiliation: "friendly" },
    rf: { frame: "diamond", fill: "#ff8080", stroke: "#000000", name: "РФ", affiliation: "hostile" },
    friendly: { frame: "rect", fill: "#80e0ff", stroke: "#000000", name: "ЗСУ", affiliation: "friendly" },
    hostile: { frame: "diamond", fill: "#ff8080", stroke: "#000000", name: "РФ", affiliation: "hostile" },
  };

  // Эшелон (табл. 8): отделение ●, секция ●●, взвод ●●●, рота І, батальон ІІ, полк ІІІ, бригада Х
  const ECHELON = {
    squad: { kind: "dots", n: 1, label: "отделение" },
    section: { kind: "dots", n: 2, label: "секция" },
    platoon: { kind: "dots", n: 3, label: "взвод" },
    company: { kind: "bars", n: 1, label: "рота" },
    battalion: { kind: "bars", n: 2, label: "батальон" },
    regiment: { kind: "bars", n: 3, label: "полк" },
    brigade: { kind: "x", n: 1, label: "бригада" },
  };

  const SYMBOLS = {
    infantry: "пехота",
    airassault: "десантно-штурмовая пехота",
    airborne: "парашютно-десантная пехота",
    antitank: "противотанковый",
    airdefence: "ПВО / ПЗРК",
    mortar: "миномёт",
    recon: "разведка",
    recon_airassault: "разведка десантно-штурмовая",
    armour: "бронетехника",
    mech: "механизированная пехота (БМД/БТР)",
    helicopter: "вертолёт",
    hq: "штаб (крест пехоты в рамке)",
    command_post: "пункт управления",
  };

  const LW = 44, LH = 40;
  const K = "#000000";

  const f = (v) => (Math.round(v * 100) / 100).toString();

  /* Список примитивов в логических координатах.
     {t:"path", d, fill?, stroke?, w?}  w — множитель толщины линии
     {t:"circle", cx, cy, r, fill?, stroke?}
     {t:"ellipse", cx, cy, rx, ry, fill?, stroke?} */
  function line(x0, y0, x1, y1, w) { return { t: "path", d: "M" + f(x0) + " " + f(y0) + "L" + f(x1) + " " + f(y1), stroke: K, w }; }
  function poly(pts, close, stroke, fill, w) {
    let d = pts.map((p, i) => (i ? "L" : "M") + f(p[0]) + " " + f(p[1])).join("");
    if (close) d += "Z";
    return { t: "path", d, stroke, fill, w };
  }

  function build(opts) {
    const aff = AFF[opts.affiliation] || AFF.zsu;
    const fn = opts.symbol || opts.fn || "infantry";
    const ech = ECHELON[opts.echelon];
    const P = [];

    if (fn === "command_post") {
      // Пункт управления: прямоугольник-флаг на древке слева; сторона показана цветом заливки
      const x0 = 12, y0 = 8, x1 = 36, y1 = 24;
      P.push({ t: "path", d: "M" + x0 + " " + y0 + "H" + x1 + "V" + y1 + "H" + x0 + "Z", fill: aff.fill, stroke: aff.stroke });
      P.push(line(x0, y0, x0, 38.5, 1.3));
      P.push(line(x0 + 2, y0 + 2, x1 - 2, y1 - 2));
      P.push(line(x0 + 2, y1 - 2, x1 - 2, y0 + 2));
      if (ech) echelonMarks(P, ech, y0, 24);
      return P;
    }

    let top;
    if (aff.frame === "rect") {
      P.push({ t: "path", d: "M7 9H36V28H7Z", fill: aff.fill, stroke: aff.stroke });
      top = 9;
    } else {
      P.push(poly([[21.5, 5.5], [40.5, 20.5], [21.5, 35.5], [2.5, 20.5]], true, aff.stroke, aff.fill));
      top = 5.5;
    }

    let ix0, iy0, ix1, iy1;
    if (aff.frame === "rect") { ix0 = 9; iy0 = 11; ix1 = 34; iy1 = 26; }
    else { ix0 = 14; iy0 = 14; ix1 = 29; iy1 = 27; }
    const cx = (ix0 + ix1) / 2, cy = (iy0 + iy1) / 2;
    const X = () => { P.push(line(ix0, iy0, ix1, iy1)); P.push(line(ix0, iy1, ix1, iy0)); };
    const chevron = () => P.push(poly([[cx - 3.2, iy0], [cx, iy0 + 3.2], [cx + 3.2, iy0]], false, K));

    switch (fn) {
      case "infantry":
      case "hq":
        X(); break;
      case "airassault":
        X(); chevron(); break;
      case "airborne": // две дуги парашюта у нижней кромки
        X();
        P.push({ t: "path", d: "M" + f(cx - 6.2) + " " + f(iy1) + "A3.1 2.6 0 0 1 " + f(cx - 0.6) + " " + f(iy1), stroke: K });
        P.push({ t: "path", d: "M" + f(cx + 0.6) + " " + f(iy1) + "A3.1 2.6 0 0 1 " + f(cx + 6.2) + " " + f(iy1), stroke: K });
        break;
      case "antitank": // треугольник вершиной вверх, основание на нижней кромке
        P.push(poly([[ix0 + 2, iy1], [cx, iy0 + 1], [ix1 - 2, iy1]], false, K));
        break;
      case "airdefence": { // купол над основанием
        const b = iy1 - 1, l = ix0 + 4, r = ix1 - 4, t = iy0 + 1;
        P.push(line(ix0 + 3, b, ix1 - 3, b));
        const k = (b - t) * 0.55;
        P.push({ t: "path", d: "M" + f(l) + " " + f(b) + "L" + f(l) + " " + f(cy + 0.5) +
          "C" + f(l) + " " + f(cy + 0.5 - k) + " " + f(cx - 3) + " " + f(t) + " " + f(cx) + " " + f(t) +
          "C" + f(cx + 3) + " " + f(t) + " " + f(r) + " " + f(cy + 0.5 - k) + " " + f(r) + " " + f(cy + 0.5) +
          "L" + f(r) + " " + f(b), stroke: K });
        break;
      }
      case "mortar": { // стрелка вверх, кружок у основания
        const r = 1.9, ccy = iy1 - 1.6;
        P.push(line(cx, iy0 + 1, cx, ccy - r));
        P.push(poly([[cx - 2.4, iy0 + 3.4], [cx, iy0 + 1], [cx + 2.4, iy0 + 3.4]], false, K));
        P.push({ t: "circle", cx, cy: ccy, r, stroke: K });
        break;
      }
      case "recon":
        P.push(line(ix0, iy1, ix1, iy0)); break;
      case "recon_airassault":
        P.push(line(ix0, iy1, ix1, iy0)); chevron(); break;
      case "armour":
      case "mech": {
        const rx = (ix1 - ix0) / 2 - (fn === "mech" ? 2 : 0.5);
        const ry = fn === "mech" ? 4.2 : 4.4;
        P.push({ t: "ellipse", cx, cy, rx, ry, stroke: K });
        if (fn === "mech") X();
        break;
      }
      case "helicopter": { // «бабочка»: вид сверху на несущий винт
        const hw = Math.min(6.2, (ix1 - ix0) / 2 - 0.5), hh = (iy1 - iy0) / 2 - 0.3;
        P.push(poly([[cx - hw, cy - hh], [cx + hw, cy - hh], [cx + 1.1, cy], [cx + hw, cy + hh], [cx - hw, cy + hh], [cx - 1.1, cy]], true, K, K));
        break;
      }
      default:
        X();
    }

    if (ech) echelonMarks(P, ech, top, 22);
    return P;
  }

  function echelonMarks(P, ech, top, cx) {
    if (ech.kind === "dots") {
      const r = 1.25, step = 4;
      const start = cx - ((ech.n - 1) * step) / 2;
      for (let i = 0; i < ech.n; i++) P.push({ t: "circle", cx: start + i * step, cy: top - 3.2, r, fill: K });
    } else if (ech.kind === "x") {
      // бригада: две перекрещенные черты «Х»
      P.push(line(cx - 2.3, top - 5.2, cx + 2.3, top - 0.8, 1.3));
      P.push(line(cx + 2.3, top - 5.2, cx - 2.3, top - 0.8, 1.3));
    } else {
      // вертикальные черты, по центру над рамкой
      const step = 2.4;
      const start = cx - ((ech.n - 1) * step) / 2;
      for (let i = 0; i < ech.n; i++) P.push(line(start + i * step, top - 5.2, start + i * step, top - 0.8, 1.3));
    }
  }

  function normSize(opts) {
    const s = Number(opts.size) || (opts.scale ? LH * Number(opts.scale) : LH);
    return Math.max(4, s);
  }

  /* Размер знака (высота логической сетки, px) для масштаба карты.
     На z15 — 40 px (как пиксельный знак 1×), дальше пропорционально 2^(z-15), в пределах [min, max]. */
  function sizeForZoom(zoom, o) {
    o = o || {};
    const base = o.base || 40, ref = o.refZoom || 15, min = o.min || 24, max = o.max || 72;
    return Math.max(min, Math.min(max, base * Math.pow(2, zoom - ref)));
  }

  const pathCache = new Map();
  function path2d(d) {
    let p = pathCache.get(d);
    if (!p) { p = new Path2D(d); pathCache.set(d, p); }
    return p;
  }

  /* Нарисовать знак с центром в (cx, cy).
     opts: {affiliation: "zsu"|"rf"|"friendly"|"hostile", symbol (или fn), echelon, size,
            selected, dim, alpha} */
  function drawSymbol(ctx, cx, cy, opts) {
    opts = opts || {};
    const size = normSize(opts);
    const s = size / LH;
    const w = LW * s, h = LH * s;
    const prims = build(opts);
    ctx.save();
    if (opts.dim) ctx.globalAlpha = (opts.alpha != null ? opts.alpha : 0.45);
    else if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
    ctx.translate(cx - w / 2, cy - h / 2);
    ctx.scale(s, s);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // базовая толщина ~1.1 логической единицы, на экране не тоньше 1 px
    const baseW = Math.max(1.1, 1 / s);
    if (opts.selected) {
      ctx.save();
      ctx.strokeStyle = "#ffe000";
      ctx.lineWidth = baseW + 3 / s;
      ctx.lineJoin = "round";
      for (const p of prims) if (p.fill && p.fill !== K && p.t === "path") ctx.stroke(path2d(p.d));
      ctx.restore();
    }
    for (const p of prims) {
      ctx.lineWidth = baseW * (p.w || 1);
      if (p.t === "path") {
        const path = path2d(p.d);
        if (p.fill) { ctx.fillStyle = p.fill; ctx.fill(path); }
        if (p.stroke) { ctx.strokeStyle = p.stroke; ctx.stroke(path); }
      } else if (p.t === "circle" || p.t === "ellipse") {
        ctx.beginPath();
        ctx.ellipse(p.cx, p.cy, p.t === "circle" ? p.r : p.rx, p.t === "circle" ? p.r : p.ry, 0, 0, Math.PI * 2);
        if (p.fill) { ctx.fillStyle = p.fill; ctx.fill(); }
        if (p.stroke) { ctx.strokeStyle = p.stroke; ctx.stroke(); }
      }
    }
    ctx.restore();
    return { x: cx - w / 2, y: cy - h / 2, w, h };
  }

  /* Строка SVG того же знака. opts.size — высота в px (по умолчанию 40). */
  function toSVG(opts) {
    opts = opts || {};
    const size = normSize(opts);
    const s = size / LH;
    const baseW = Math.max(1.1, 1 / s);
    const prims = build(opts);
    const out = [];
    out.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + LW + " " + LH + '" width="' + f(LW * s) + '" height="' + f(size) +
      '" shape-rendering="geometricPrecision"' + (opts.dim ? ' opacity="0.45"' : "") + ">");
    out.push('<g stroke-linecap="round" stroke-linejoin="round" fill="none">');
    if (opts.selected) {
      for (const p of prims) if (p.fill && p.fill !== K && p.t === "path")
        out.push('<path d="' + p.d + '" stroke="#ffe000" stroke-width="' + f(baseW + 3 / s) + '"/>');
    }
    for (const p of prims) {
      const st = p.stroke ? ' stroke="' + p.stroke + '" stroke-width="' + f(baseW * (p.w || 1)) + '"' : "";
      const fl = ' fill="' + (p.fill || "none") + '"';
      if (p.t === "path") out.push('<path d="' + p.d + '"' + fl + st + "/>");
      else if (p.t === "circle") out.push('<circle cx="' + f(p.cx) + '" cy="' + f(p.cy) + '" r="' + f(p.r) + '"' + fl + st + "/>");
      else if (p.t === "ellipse") out.push('<ellipse cx="' + f(p.cx) + '" cy="' + f(p.cy) + '" rx="' + f(p.rx) + '" ry="' + f(p.ry) + '"' + fl + st + "/>");
    }
    out.push("</g></svg>");
    return out.join("");
  }

  /* Отдельный canvas со знаком (для <img>, легенды и т.п.), с учётом плотности пикселей. */
  function renderToCanvas(opts) {
    opts = opts || {};
    const size = normSize(opts);
    const dpr = opts.dpr || (global.devicePixelRatio || 1);
    const c = document.createElement("canvas");
    c.width = Math.ceil(LW * size / LH * dpr); c.height = Math.ceil(size * dpr);
    c.style.width = (LW * size / LH) + "px"; c.style.height = size + "px";
    const ctx = c.getContext("2d");
    ctx.scale(dpr, dpr);
    drawSymbol(ctx, LW * size / LH / 2, size / 2, opts);
    return c;
  }

  global.VectorSymbols = {
    drawSymbol, toSVG, renderToCanvas, sizeForZoom, build,
    AFF, ECHELON, SYMBOLS, LW, LH,
  };
})(typeof window !== "undefined" ? window : globalThis);
