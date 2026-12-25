/* Процедурные пиксельные тайлы 32x32 для карты Гостомеля. Без внешних изображений.
   Каждый тайл рисуется детерминированно по координатам (gx, gy), поэтому карта
   выглядит одинаково при каждом запуске. Дороги, ж/д, реки и полоса соединяются
   с соседними тайлами через края. */
(function (global) {
  const T = 32;

  function hash(x, y, s) {
    let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    n ^= n >>> 16;
    return (n >>> 0) / 4294967296;
  }
  function px(ctx, x, y, c) { ctx.fillStyle = c; ctx.fillRect(x, y, 1, 1); }
  function rect(ctx, x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); }

  const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];

  function dither(ctx, ox, oy, gx, gy, light, dark, density, seed) {
    for (let y = 0; y < T; y++) {
      for (let x = 0; x < T; x++) {
        const b = BAYER[(y + gy) & 3][(x + gx) & 3] / 16;
        const n = hash(gx * T + x, gy * T + y, seed || 7);
        const v = n * 0.6 + b * 0.4;
        if (v < density) px(ctx, ox + x, oy + y, dark);
        else if (v > 0.94) px(ctx, ox + x, oy + y, light);
      }
    }
  }

  const FIELD = { base: "#b3ab6c", dark: "#9a9356", light: "#c8c083", accent: "#87824a", tuft: "#7f8f4a" };

  function field(ctx, ox, oy, gx, gy, pal) {
    pal = pal || FIELD;
    rect(ctx, ox, oy, T, T, pal.base);
    dither(ctx, ox, oy, gx, gy, pal.light, pal.dark, 0.2, 7);
    const meadow = hash(gx, gy, 3);
    if (meadow > 0.78) {
      // пашня: редкие борозды
      for (let y = 2 + Math.floor(hash(gx, gy, 4) * 3); y < T; y += 6) {
        for (let x = 0; x < T; x++) if (((x + y) & 3) !== 0) px(ctx, ox + x, oy + y, pal.dark);
      }
    }
    for (let i = 0; i < 6; i++) {
      const x = Math.floor(hash(gx, gy, 20 + i) * 31);
      const y = Math.floor(hash(gx, gy, 40 + i) * 30);
      px(ctx, ox + x, oy + y, pal.tuft);
      px(ctx, ox + x, oy + y + 1, pal.accent);
    }
  }

  function tree(ctx, ox, oy, cx, cy, pal, s) {
    const r = 3 + (hash(cx + s, cy, 77) > 0.55 ? 1 : 0);
    for (let y = -r - 1; y <= r + 1; y++) {
      for (let x = -r - 1; x <= r + 1; x++) {
        const dd = x * x + y * y;
        if (dd > r * r + 1) continue;
        const X = cx + x, Y = cy + y;
        if (X < 0 || Y < 0 || X >= T || Y >= T) continue;
        let c = pal.mid;
        if (dd >= r * r - 1) c = pal.outline;
        else if (x <= 0 && y <= 0 && dd < r * r - 2) c = pal.light;
        else if (x > 0 && y > 0) c = pal.dark;
        px(ctx, ox + X, oy + Y, c);
      }
    }
  }

  const FOREST = { base: "#34592c", mid: "#3f6b34", dark: "#2b4a24", light: "#5b8a43", outline: "#1d3318" };

  function forest(ctx, ox, oy, gx, gy, pal) {
    pal = Object.assign({}, FOREST, pal && pal.mid ? {} : {});
    rect(ctx, ox, oy, T, T, FOREST.base);
    dither(ctx, ox, oy, gx, gy, FOREST.mid, FOREST.dark, 0.3, 8);
    const spots = [[5, 6], [15, 4], [25, 7], [10, 14], [20, 13], [29, 16], [4, 22], [14, 23], [24, 22], [30, 27], [8, 30], [19, 30]];
    spots.forEach((p, i) => {
      const jx = Math.round((hash(gx, gy, 100 + i) - 0.5) * 4);
      const jy = Math.round((hash(gx, gy, 140 + i) - 0.5) * 4);
      tree(ctx, ox, oy, p[0] + jx, p[1] + jy, FOREST, i);
    });
  }

  const BUILT = { ground: "#8f8a7c", dark: "#76715f", light: "#a39e8e" };
  const ROOFS = [
    ["#a34b38", "#7a3426", "#c4684f"],
    ["#8c4a3c", "#663226", "#ad6653"],
    ["#6f7480", "#4f535c", "#8d929d"],
    ["#b5763f", "#85532a", "#d09258"],
    ["#5f6f7a", "#424f58", "#7f8f99"],
  ];

  function house(ctx, ox, oy, x, y, w, h, roof) {
    // тень
    rect(ctx, ox + x + 1, oy + y + h, w, 1, "#5e594c");
    rect(ctx, ox + x + w, oy + y + 1, 1, h, "#5e594c");
    rect(ctx, ox + x, oy + y, w, h, roof[0]);
    rect(ctx, ox + x, oy + y, w, 1, roof[2]);
    rect(ctx, ox + x, oy + y, 1, h, roof[2]);
    rect(ctx, ox + x, oy + y + h - 1, w, 1, roof[1]);
    rect(ctx, ox + x + w - 1, oy + y, 1, h, roof[1]);
    if (w >= 6) rect(ctx, ox + x + 2, oy + y + Math.floor(h / 2), w - 4, 1, roof[1]); // конёк
  }

  function buildings(ctx, ox, oy, gx, gy) {
    rect(ctx, ox, oy, T, T, BUILT.ground);
    dither(ctx, ox, oy, gx, gy, BUILT.light, BUILT.dark, 0.18, 9);
    const variant = Math.floor(hash(gx, gy, 12) * 3);
    let lots;
    if (variant === 0) lots = [[2, 2, 11, 8], [18, 3, 11, 7], [3, 18, 9, 10], [17, 17, 12, 11]];
    else if (variant === 1) lots = [[3, 2, 8, 12], [15, 2, 14, 8], [2, 18, 13, 10], [19, 15, 10, 13]];
    else lots = [[2, 3, 13, 7], [19, 2, 10, 11], [4, 15, 8, 13], [15, 17, 14, 10]];
    lots.forEach((b, i) => {
      if (hash(gx, gy, 50 + i) < 0.12) { // дворик с деревьями вместо дома
        tree(ctx, ox, oy, b[0] + 3, b[1] + 3, FOREST, i);
        return;
      }
      const roof = ROOFS[Math.floor(hash(gx, gy, 30 + i) * ROOFS.length)];
      house(ctx, ox, oy, b[0], b[1], b[2], b[3], roof);
    });
  }

  // --- линейные объекты ---
  const DIRS = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0], NE: [1, -1], SE: [1, 1], SW: [-1, 1], NW: [-1, -1] };

  function links(neigh, accept) {
    const out = [];
    if (!neigh) return out;
    for (const k of ["N", "E", "S", "W"]) if (accept(neigh[k])) out.push(k);
    for (const k of ["NE", "SE", "SW", "NW"]) {
      if (!accept(neigh[k])) continue;
      // диагональ только если нет ортогонального соседа, который уже ведёт туда
      const a = k[0], b = k[1];
      if (accept(neigh[a]) || accept(neigh[b])) continue;
      out.push(k);
    }
    return out;
  }

  function strokeTo(ctx, ox, oy, dir, halfW, color) {
    const [dx, dy] = DIRS[dir];
    const cx = 15.5, cy = 15.5;
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = cx + dx * 16.5 * t, y = cy + dy * 16.5 * t;
      rect(ctx, ox + Math.round(x - halfW), oy + Math.round(y - halfW), halfW * 2, halfW * 2, color);
    }
  }

  function road(ctx, ox, oy, gx, gy, neigh, self) {
    field(ctx, ox, oy, gx, gy, FIELD);
    const accept = (c) => c === "R" || c === "D" || c === "P";
    let L = links(neigh, accept);
    if (L.length === 0) L = ["E", "W"];
    const edge = "#5b564d", body = "#8a857b", light = "#a39e93";
    for (const k of L) strokeTo(ctx, ox, oy, k, 5, edge);
    rect(ctx, ox + 11, oy + 11, 10, 10, edge);
    for (const k of L) strokeTo(ctx, ox, oy, k, 4, body);
    rect(ctx, ox + 12, oy + 12, 8, 8, body);
    // осевая разметка для прямых участков
    const straight = (L.includes("E") && L.includes("W") && L.length === 2) || (L.includes("N") && L.includes("S") && L.length === 2);
    if (straight && L.includes("E")) for (let x = 1; x < 32; x += 7) rect(ctx, ox + x, oy + 15, 3, 1, "#e2dcc0");
    if (straight && L.includes("N")) for (let y = 1; y < 32; y += 7) rect(ctx, ox + 15, oy + y, 1, 3, "#e2dcc0");
    // лёгкая фактура
    for (let i = 0; i < 4; i++) {
      const x = 12 + Math.floor(hash(gx, gy, 300 + i) * 8), y = 12 + Math.floor(hash(gx, gy, 310 + i) * 8);
      px(ctx, ox + x, oy + y, light);
    }
  }

  function railway(ctx, ox, oy, gx, gy, neigh) {
    field(ctx, ox, oy, gx, gy, FIELD);
    const accept = (c) => c === "L" || c === "D";
    let L = links(neigh, accept);
    if (L.length === 0) L = ["E", "W"];
    // насыпь
    for (const k of L) strokeTo(ctx, ox, oy, k, 5, "#8a8068");
    rect(ctx, ox + 11, oy + 11, 10, 10, "#8a8068");
    for (const k of L) strokeTo(ctx, ox, oy, k, 4, "#a39a80");
    rect(ctx, ox + 12, oy + 12, 8, 8, "#a39a80");
    // шпалы и рельсы
    for (const k of L) {
      const [dx, dy] = DIRS[k];
      for (let i = 0; i <= 16; i++) {
        const x = Math.round(15.5 + dx * i), y = Math.round(15.5 + dy * i);
        if (i % 3 === 0) {
          if (dx === 0) rect(ctx, ox + x - 3, oy + y, 7, 1, "#5a4632");
          else if (dy === 0) rect(ctx, ox + x, oy + y - 3, 1, 7, "#5a4632");
          else { px(ctx, ox + x - dy * 2, oy + y - dx * 2, "#5a4632"); px(ctx, ox + x + dy * 2, oy + y + dx * 2, "#5a4632"); rect(ctx, ox + x - 1, oy + y - 1, 3, 3, "#5a4632"); }
        }
      }
      for (let i = 0; i <= 17; i++) {
        const x = 15.5 + dx * i, y = 15.5 + dy * i;
        // два рельса поперёк направления
        const nx = dy === 0 ? 0 : 1, ny = dx === 0 ? 0 : 1;
        if (dx !== 0 && dy !== 0) {
          px(ctx, ox + Math.round(x + 1), oy + Math.round(y - 1), "#2c2c30");
          px(ctx, ox + Math.round(x - 1), oy + Math.round(y + 1), "#2c2c30");
        } else {
          px(ctx, ox + Math.round(x + nx * 2), oy + Math.round(y + ny * 2), "#2c2c30");
          px(ctx, ox + Math.round(x - nx * 2), oy + Math.round(y - ny * 2), "#2c2c30");
        }
      }
    }
    rect(ctx, ox + 14, oy + 14, 4, 4, "#3a3a3e");
  }

  const WATER = { base: "#3b6d9c", dark: "#2c547c", light: "#5d8fbd", sparkle: "#8fb6d6" };

  function water(ctx, ox, oy, gx, gy, neigh) {
    rect(ctx, ox, oy, T, T, WATER.base);
    dither(ctx, ox, oy, gx, gy, WATER.light, WATER.dark, 0.22, 10);
    for (let i = 0; i < 4; i++) {
      const x = Math.floor(hash(gx, gy, 300 + i) * 24);
      const y = 2 + Math.floor(hash(gx, gy, 320 + i) * 28);
      rect(ctx, ox + x, oy + y, 4 + (i & 1), 1, WATER.sparkle);
    }
    // берег: тёмная кромка там, где сосед — суша
    if (neigh) {
      const land = (c) => c && c !== "V" && c !== "D";
      const shore = "#24486a", bank = "#7f8f55";
      if (land(neigh.N)) { rect(ctx, ox, oy, T, 1, shore); for (let x = 0; x < T; x += 2) px(ctx, ox + x, oy + 1, bank); }
      if (land(neigh.S)) { rect(ctx, ox, oy + T - 1, T, 1, shore); }
      if (land(neigh.W)) { rect(ctx, ox, oy, 1, T, shore); }
      if (land(neigh.E)) { rect(ctx, ox + T - 1, oy, 1, T, shore); }
    }
  }

  function marsh(ctx, ox, oy, gx, gy) {
    rect(ctx, ox, oy, T, T, "#93a36c");
    dither(ctx, ox, oy, gx, gy, "#a8b67e", "#768a58", 0.26, 11);
    // осушительные канавы поймы Ирпеня
    const horiz = hash(gx, gy, 5) > 0.35;
    for (let k = 5; k < T; k += 9) {
      for (let i = 0; i < T; i++) {
        if (hash(gx * T + i, gy * T + k, 13) < 0.12) continue;
        if (horiz) { px(ctx, ox + i, oy + k, "#5b86a6"); if (k + 1 < T) px(ctx, ox + i, oy + k + 1, "#6f9ab4"); }
        else { px(ctx, ox + k, oy + i, "#5b86a6"); }
      }
    }
    for (let i = 0; i < 7; i++) {
      const x = Math.floor(hash(gx, gy, 400 + i) * 31);
      const y = 1 + Math.floor(hash(gx, gy, 420 + i) * 29);
      px(ctx, ox + x, oy + y, "#c4b768");
      px(ctx, ox + x, oy + y - 1, "#6d7f45");
    }
  }

  function bridge(ctx, ox, oy, gx, gy, neigh) {
    water(ctx, ox, oy, gx, gy, null);
    const n = neigh || {};
    const roadish = (c) => c === "R" || c === "D" || c === "L";
    const ew = (roadish(n.E) ? 1 : 0) + (roadish(n.W) ? 1 : 0);
    const ns = (roadish(n.N) ? 1 : 0) + (roadish(n.S) ? 1 : 0);
    const horiz = ew >= ns;
    const deck = "#a39e93", rail = "#4e3c2c", edge = "#6a655c";
    if (horiz) {
      rect(ctx, ox, oy + 10, T, 12, edge);
      rect(ctx, ox, oy + 11, T, 10, deck);
      rect(ctx, ox, oy + 10, T, 1, rail);
      rect(ctx, ox, oy + 21, T, 1, rail);
      for (let x = 2; x < T; x += 5) { px(ctx, ox + x, oy + 11, rail); px(ctx, ox + x, oy + 20, rail); }
      for (let x = 1; x < 30; x += 7) rect(ctx, ox + x, oy + 15, 3, 1, "#e2dcc0");
      // опоры
      rect(ctx, ox + 8, oy + 22, 2, 2, "#5a554c"); rect(ctx, ox + 22, oy + 22, 2, 2, "#5a554c");
    } else {
      rect(ctx, ox + 10, oy, 12, T, edge);
      rect(ctx, ox + 11, oy, 10, T, deck);
      rect(ctx, ox + 10, oy, 1, T, rail);
      rect(ctx, ox + 21, oy, 1, T, rail);
      for (let y = 2; y < T; y += 5) { px(ctx, ox + 11, oy + y, rail); px(ctx, ox + 20, oy + y, rail); }
      for (let y = 1; y < 30; y += 7) rect(ctx, ox + 15, oy + y, 1, 3, "#e2dcc0");
      rect(ctx, ox + 22, oy + 8, 2, 2, "#5a554c"); rect(ctx, ox + 22, oy + 22, 2, 2, "#5a554c");
    }
  }

  // Полоса: направление СЗ–ЮВ. Ось проходит через центр тайла по диагонали.
  function runway(ctx, ox, oy, gx, gy, neigh) {
    rect(ctx, ox, oy, T, T, "#8e9658");
    dither(ctx, ox, oy, gx, gy, "#a0a868", "#7a824a", 0.22, 14);
    const n = neigh || {};
    const isP = (c) => c === "P";
    const pave = "#4a4d55", edge = "#2f3238", mark = "#f0ecd8";
    const diagDirs = ["NW", "NE", "SE", "SW"];
    const orthDirs = ["N", "E", "S", "W"];
    const diagLinks = diagDirs.filter((k) => isP(n[k]));
    const orthLinks = orthDirs.filter((k) => isP(n[k]));
    const roadLinks = orthDirs.filter((k) => n[k] === "R" || n[k] === "D");

    // Рулёжная дорожка: нет диагональных связей, но есть ортогональные связи
    // Лестничный шаг по диагонали: соседи по горизонтали и вертикали (например E и S) без диагонального соседа
    const stairNWSE = (isP(n.E) && isP(n.S)) || (isP(n.W) && isP(n.N));
    const stairNESW = (isP(n.E) && isP(n.N)) || (isP(n.W) && isP(n.S));
    const taxiOnly = diagLinks.length === 0 && !stairNWSE && !stairNESW && orthLinks.length > 0;
    if (taxiOnly) {
      const L = orthLinks.concat(roadLinks);
      for (const k of L) strokeTo(ctx, ox, oy, k, 4, edge);
      rect(ctx, ox + 12, oy + 12, 8, 8, edge);
      for (const k of L) strokeTo(ctx, ox, oy, k, 3, pave);
      rect(ctx, ox + 13, oy + 13, 6, 6, pave);
      for (const k of L) {
        const [dx, dy] = DIRS[k];
        for (let i = 2; i <= 16; i += 5) px(ctx, ox + Math.round(15.5 + dx * i), oy + Math.round(15.5 + dy * i), "#c9b85a");
      }
      return;
    }

    let axis = "NWSE";
    const nwse = (isP(n.NW) ? 1 : 0) + (isP(n.SE) ? 1 : 0);
    const nesw = (isP(n.NE) ? 1 : 0) + (isP(n.SW) ? 1 : 0);
    if (nesw > nwse) axis = "NESW";
    if (diagLinks.length === 0 && stairNESW && !stairNWSE) axis = "NESW";
    // Полотно во всю клетку: растеризованная ВПП шириной ~2 тайла и перрон иначе распадаются на пунктир.
    rect(ctx, ox, oy, T, T, pave);
    // кромка там, где сосед — не покрытие
    const paved = (c) => c === "P";
    if (!paved(n.N)) rect(ctx, ox, oy, T, 1, edge);
    if (!paved(n.S)) rect(ctx, ox, oy + T - 1, T, 1, edge);
    if (!paved(n.W)) rect(ctx, ox, oy, 1, T, edge);
    if (!paved(n.E)) rect(ctx, ox + T - 1, oy, 1, T, edge);
    // осевая разметка вдоль СЗ–ЮВ, только если тайл лежит на оси полосы (есть продолжение по диагонали)
    const onAxis = diagLinks.length > 0 || stairNWSE || stairNESW || orthLinks.length === 0;
    if (onAxis) {
      for (let i = 0; i < T; i++) {
        const x = i, y = axis === "NWSE" ? i : T - 1 - i;
        if ((i % 8) < 4) px(ctx, ox + x, oy + y, mark);
      }
    }
    for (const k of roadLinks) strokeTo(ctx, ox, oy, k, 3, pave);
    for (let i = 0; i < T; i++) {
      const x = i, y = axis === "NWSE" ? i : T - 1 - i;
      if ((i % 8) < 4) px(ctx, ox + x, oy + y, mark);
    }
    for (let i = 0; i < T; i++) {
      const x = i, y = axis === "NWSE" ? i : T - 1 - i;
      for (const w of [-5, 5]) {
        const yy = axis === "NWSE" ? y - w : y + w;
        const xx = x + w;
        if (xx >= 0 && yy >= 0 && xx < T && yy < T && (i % 2 === 0)) px(ctx, ox + xx, oy + yy, "#8d9099");
      }
    }
    const contA = axis === "NWSE" ? (isP(n.NW) || (isP(n.W) && isP(n.N))) : (isP(n.NE) || (isP(n.E) && isP(n.N)));
    const contB = axis === "NWSE" ? (isP(n.SE) || (isP(n.E) && isP(n.S))) : (isP(n.SW) || (isP(n.W) && isP(n.S)));
    const endA = !contA;
    const endB = !contB;
    function threshold(atStart) {
      const i = atStart ? 4 : T - 5;
      for (let w = -4; w <= 4; w++) {
        if (w === 0) continue;
        const x = i + w;
        const y = axis === "NWSE" ? i - w : T - 1 - i + w;
        if (x >= 0 && y >= 0 && x < T && y < T) px(ctx, ox + x, oy + y, mark);
      }
    }
    if (endA && diagLinks.length) threshold(true);
    if (endB && diagLinks.length) threshold(false);
  }

  function neighbors(grid, x, y) {
    const h = grid.length, w = grid[0].length;
    const at = (xx, yy) => (yy < 0 || xx < 0 || yy >= h || xx >= w) ? null : grid[yy][xx];
    return {
      N: at(x, y - 1), E: at(x + 1, y), S: at(x, y + 1), W: at(x - 1, y),
      NW: at(x - 1, y - 1), NE: at(x + 1, y - 1), SW: at(x - 1, y + 1), SE: at(x + 1, y + 1),
    };
  }

  function drawTile(ctx, code, ox, oy, gx, gy, terrain, neigh) {
    switch (code) {
      case "W": forest(ctx, ox, oy, gx, gy); break;
      case "B": buildings(ctx, ox, oy, gx, gy); break;
      case "R": road(ctx, ox, oy, gx, gy, neigh); break;
      case "L": railway(ctx, ox, oy, gx, gy, neigh); break;
      case "P": runway(ctx, ox, oy, gx, gy, neigh); break;
      case "V": water(ctx, ox, oy, gx, gy, neigh); break;
      case "M": marsh(ctx, ox, oy, gx, gy); break;
      case "D": bridge(ctx, ox, oy, gx, gy, neigh); break;
      default: field(ctx, ox, oy, gx, gy); break;
    }
  }

  function drawMap(ctx, map, terrain, opts) {
    opts = opts || {};
    const grid = map.grid;
    const ts = (terrain && terrain.tileSize) || 32;
    for (let y = 0; y < grid.length; y++) {
      const row = grid[y];
      for (let x = 0; x < row.length; x++) {
        drawTile(ctx, row[x], x * ts, y * ts, x, y, terrain, neighbors(grid, x, y));
      }
    }
    if (opts.labels && map.keyPoints) {
      ctx.save();
      ctx.font = "bold 11px 'DejaVu Sans', sans-serif";
      ctx.textAlign = "center";
      ctx.lineWidth = 3;
      for (const kp of map.keyPoints) {
        if (!kp.label) continue;
        const cx = (kp.x + 0.5) * ts + (kp.labelDx || 0) * ts;
        const cy = (kp.y + 0.5) * ts + (kp.labelDy || 0) * ts;
        ctx.strokeStyle = "rgba(0,0,0,0.8)";
        ctx.strokeText(kp.label, cx, cy + 4);
        ctx.fillStyle = kp.labelColor || "#fff4cc";
        ctx.fillText(kp.label, cx, cy + 4);
      }
      ctx.restore();
    }
    if (opts.grid) {
      ctx.save();
      ctx.strokeStyle = "rgba(16, 20, 12, 0.28)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= map.width; x++) { ctx.moveTo(x * ts + 0.5, 0); ctx.lineTo(x * ts + 0.5, map.height * ts); }
      for (let y = 0; y <= map.height; y++) { ctx.moveTo(0, y * ts + 0.5); ctx.lineTo(map.width * ts, y * ts + 0.5); }
      ctx.stroke();
      ctx.restore();
    }
  }

  // Разворачивает компактное хранение rows (строки кодов) в массив строк.
  function expandMap(map) {
    if (!map.grid && map.rows) map.grid = map.rows.slice();
    return map;
  }

  global.HostomelTiles = { drawTile, drawMap, neighbors, expandMap, TILE: T };
})(typeof window !== "undefined" ? window : globalThis);
