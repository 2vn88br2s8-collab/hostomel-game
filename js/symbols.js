/* Условные знаки подразделений по ВКДП 5(3)-00(01).02 (наказ ГК ЗСУ №140 от 11.09.2020),
   система на основе NATO APP-6. Рисуются кодом, без картинок.
   Дружественные (ЗСУ) — прямоугольник, голубая заливка. Враждебные (РФ) — ромб, красная заливка.
   Знак рисуется в пиксельной сетке: линии толщиной 1 px, без сглаживания. */
(function (global) {
  const AFF = {
    zsu: { frame: "rect", fill: "#80e0ff", stroke: "#000000", name: "ЗСУ" },
    rf: { frame: "diamond", fill: "#ff8080", stroke: "#000000", name: "РФ" },
  };

  // Эшелон (табл. 8 наказа 140): отделение ●, секция ●●, взвод ●●●, рота І
  const ECHELON = {
    squad: { kind: "dots", n: 1, label: "отделение" },
    section: { kind: "dots", n: 2, label: "секция" },
    platoon: { kind: "dots", n: 3, label: "взвод" },
    company: { kind: "bars", n: 1, label: "рота" },
  };

  function makeCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    return [c, ctx];
  }

  function plot(ctx, x, y, color) { ctx.fillStyle = color; ctx.fillRect(x, y, 1, 1); }

  // Брезенхэм
  function line(ctx, x0, y0, x1, y1, color) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      plot(ctx, x0, y0, color);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  function polyline(ctx, pts, color) {
    for (let i = 0; i + 1 < pts.length; i++) line(ctx, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], color);
  }

  // Заполнение многоугольника по центрам пикселей (чётно-нечётное правило)
  function fillPoly(ctx, pts, color) {
    let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
    for (const [x, y] of pts) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); minX = Math.min(minX, x); maxX = Math.max(maxX, x); }
    for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
      for (let x = Math.floor(minX); x <= Math.ceil(maxX); x++) {
        const px = x + 0.5, py = y + 0.5;
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const [xi, yi] = pts[i], [xj, yj] = pts[j];
          if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
        }
        if (inside) plot(ctx, x, y, color);
      }
    }
  }

  /* Знак рисуется в логической сетке 1x. Для масштаба scale каждый логический пиксель
     увеличивается в scale раз, поэтому линии остаются ровными. */
  const LW = 44, LH = 40; // логический размер спрайта

  function drawSymbolLogical(ctx, opts) {
    const aff = AFF[opts.affiliation] || AFF.zsu;
    const fn = opts.fn || "infantry";
    const K = "#000000";
    // Область эшелона: y 0..5, рамка ниже
    const ech = ECHELON[opts.echelon];
    let frame;
    if (aff.frame === "rect") {
      // прямоугольник 30x20
      frame = { x0: 7, y0: 9, x1: 36, y1: 28 };
      for (let y = frame.y0; y <= frame.y1; y++) for (let x = frame.x0; x <= frame.x1; x++) {
        const edge = x === frame.x0 || x === frame.x1 || y === frame.y0 || y === frame.y1;
        plot(ctx, x, y, edge ? aff.stroke : aff.fill);
      }
    } else {
      // ромб: вершины сверху, снизу, слева, справа
      const cx = 21.5, cy = 20.5, hw = 19, hh = 15;
      const pts = [[cx, cy - hh], [cx + hw, cy], [cx, cy + hh], [cx - hw, cy]];
      fillPoly(ctx, pts, aff.fill);
      polyline(ctx, pts.concat([pts[0]]), aff.stroke);
      frame = { x0: 7, y0: 9, x1: 36, y1: 32, diamond: true, cx, cy, hw, hh };
    }

    // Внутренняя область для значка функции
    let ix0, iy0, ix1, iy1;
    if (!frame.diamond) { ix0 = frame.x0 + 2; iy0 = frame.y0 + 2; ix1 = frame.x1 - 2; iy1 = frame.y1 - 2; }
    else { ix0 = 14; iy0 = 14; ix1 = 29; iy1 = 27; }
    const cx = Math.round((ix0 + ix1) / 2), cy = Math.round((iy0 + iy1) / 2);

    const infantryX = (a0, b0, a1, b1) => { line(ctx, a0, b0, a1, b1, K); line(ctx, a0, b1, a1, b0, K); };

    switch (fn) {
      case "infantry": // пехота: две диагонали крест-накрест
        infantryX(ix0, iy0, ix1, iy1);
        break;
      case "airassault": // десантно-штурмовая пехота: крест пехоты + «крылья» (галочка вершиной вниз у верхней кромки)
        infantryX(ix0, iy0, ix1, iy1);
        polyline(ctx, [[cx - 3, iy0], [cx, iy0 + 3], [cx + 3, iy0]], K);
        break;
      case "airborne": // парашютно-десантная пехота: крест + дуги парашюта у нижней кромки
        infantryX(ix0, iy0, ix1, iy1);
        polyline(ctx, [[cx - 6, iy1], [cx - 5, iy1 - 2], [cx - 3, iy1 - 2], [cx - 2, iy1]], K);
        polyline(ctx, [[cx + 2, iy1], [cx + 3, iy1 - 2], [cx + 5, iy1 - 2], [cx + 6, iy1]], K);
        break;
      case "antitank": // противотанковый: треугольник вершиной вверх, основание на нижней кромке
        polyline(ctx, [[ix0 + 2, iy1], [cx, iy0 + 1], [ix1 - 2, iy1]], K);
        break;
      case "airdefence": // ПВО/ПЗРК: дуга («купол») над основанием
        line(ctx, ix0 + 3, iy1 - 1, ix1 - 3, iy1 - 1, K);
        polyline(ctx, [[ix0 + 4, iy1 - 1], [ix0 + 4, cy], [cx - 2, iy0 + 1], [cx + 2, iy0 + 1], [ix1 - 4, cy], [ix1 - 4, iy1 - 1]], K);
        break;
      case "mortar": // миномёт: стрелка вверх, кружок у основания (знак миномётного взвода)
        line(ctx, cx, iy0 + 1, cx, iy1 - 4, K);
        polyline(ctx, [[cx - 2, iy0 + 3], [cx, iy0 + 1], [cx + 2, iy0 + 3]], K);
        for (const [dx, dy] of [[-1, -3], [0, -3], [1, -3], [-2, -2], [2, -2], [-2, -1], [2, -1], [-1, 0], [0, 0], [1, 0]]) {
          plot(ctx, cx + dx, iy1 + dy, K);
        }
        break;
      case "recon": // разведка: одна диагональ из нижнего левого в верхний правый угол
        line(ctx, ix0, iy1, ix1, iy0, K);
        break;
      case "recon_airassault":
        line(ctx, ix0, iy1, ix1, iy0, K);
        polyline(ctx, [[cx - 3, iy0], [cx, iy0 + 3], [cx + 3, iy0]], K);
        break;
      case "armour": // бронетехника: овал (гусеничная)
      case "mech": { // механизированная пехота: крест + овал
        const rx = Math.floor((ix1 - ix0) / 2) - (fn === "mech" ? 2 : 0);
        const ry = fn === "mech" ? 4 : 4;
        for (let y = cy - ry; y <= cy + ry; y++) {
          for (let x = cx - rx; x <= cx + rx; x++) {
            const v = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
            const vin = ((x - cx) / (rx - 1)) ** 2 + ((y - cy) / (ry - 1)) ** 2;
            if (v <= 1.05 && vin > 1.0) plot(ctx, x, y, K);
          }
        }
        if (fn === "mech") infantryX(ix0, iy0, ix1, iy1);
        break;
      }
      case "helicopter": // вертолёт: «бабочка» (вид сверху на несущий винт)
        for (let y = iy0; y <= iy1; y++) {
          const t = Math.abs(y - cy) / Math.max(1, (iy1 - iy0) / 2);
          const w = Math.round(1 + t * 5);
          for (let x = cx - w; x <= cx + w; x++) {
            if (Math.abs(x - cx) >= w - 1 || y === iy0 || y === iy1) plot(ctx, x, y, K);
          }
        }
        // заполнение
        for (let y = iy0 + 1; y < iy1; y++) {
          const t = Math.abs(y - cy) / Math.max(1, (iy1 - iy0) / 2);
          const w = Math.round(1 + t * 5);
          for (let x = cx - w + 1; x <= cx + w - 1; x++) plot(ctx, x, y, K);
        }
        break;
      case "hq": // пункт управления: крест пехоты (штаб общевойсковой) — знак КП рисуется флагом отдельно
        infantryX(ix0, iy0, ix1, iy1);
        break;
      case "command_post": { // пункт управления: прямоугольник-флаг на древке слева
        break;
      }
      default:
        infantryX(ix0, iy0, ix1, iy1);
    }

    // Эшелон над рамкой, по центру
    if (ech) {
      const top = aff.frame === "rect" ? frame.y0 : Math.round(frame.cy - frame.hh);
      if (ech.kind === "dots") {
        const n = ech.n;
        const start = 22 - (n * 4 - 2) / 2 - 1;
        for (let i = 0; i < n; i++) {
          const x = Math.round(start + i * 4), y = top - 4;
          plot(ctx, x, y, K); plot(ctx, x + 1, y, K); plot(ctx, x, y + 1, K); plot(ctx, x + 1, y + 1, K);
        }
      } else {
        for (let i = 0; i < ech.n; i++) {
          const x = 21 + i * 2;
          for (let y = top - 5; y <= top - 1; y++) plot(ctx, x, y, K);
        }
      }
    }
  }

  // Командный пункт — отдельная форма: флаг на древке (не рамка подразделения)
  function drawCommandPost(ctx, opts) {
    const aff = AFF[opts.affiliation] || AFF.zsu;
    const K = "#000000";
    const x0 = 12, y0 = 8, x1 = 36, y1 = 24;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const edge = x === x0 || x === x1 || y === y0 || y === y1;
      plot(ctx, x, y, edge ? aff.stroke : aff.fill);
    }
    for (let y = y0; y <= 38; y++) plot(ctx, x0, y, K);
    // значок внутри: крест пехоты
    line(ctx, x0 + 2, y0 + 2, x1 - 2, y1 - 2, K);
    line(ctx, x0 + 2, y1 - 2, x1 - 2, y0 + 2, K);
    if (opts.affiliation === "rf") {
      // враждебный КП: по стандарту идентификация сохраняется; добавим красный ромб-маркер не будем — см. docs
    }
    const ech = ECHELON[opts.echelon];
    if (ech && ech.kind === "bars") {
      for (let i = 0; i < ech.n; i++) for (let y = y0 - 5; y <= y0 - 1; y++) plot(ctx, 23 + i * 2, y, K);
    }
  }

  const cache = new Map();

  /* Возвращает canvas со знаком. scale — целое увеличение. */
  function getSymbol(opts) {
    const scale = opts.scale || 1;
    const key = [opts.affiliation, opts.fn, opts.echelon || "", scale, opts.selected ? 1 : 0, opts.dim ? 1 : 0].join("|");
    if (cache.has(key)) return cache.get(key);
    const [lc, lctx] = makeCanvas(LW, LH);
    if (opts.fn === "command_post") drawCommandPost(lctx, opts);
    else drawSymbolLogical(lctx, opts);
    const [c, ctx] = makeCanvas(LW * scale, LH * scale);
    ctx.drawImage(lc, 0, 0, LW * scale, LH * scale);
    cache.set(key, c);
    return c;
  }

  /* Нарисовать знак с центром в (cx, cy). */
  function drawSymbol(ctx, cx, cy, opts) {
    const s = getSymbol(opts);
    const x = Math.round(cx - s.width / 2), y = Math.round(cy - s.height / 2);
    ctx.drawImage(s, x, y);
    return { x, y, w: s.width, h: s.height };
  }

  global.UnitSymbols = { getSymbol, drawSymbol, AFF, ECHELON, LW, LH };
})(typeof window !== "undefined" ? window : globalThis);
