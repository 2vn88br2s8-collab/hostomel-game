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
    const taxiOnly = diagLinks.length === 0 && orthLinks.length > 0;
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
    const half = 7;
    for (let i = -half - 1; i <= T + half + 1; i++) {
      const x = i, y = axis === "NWSE" ? i : T - 1 - i;
      for (let w = -half; w <= half; w++) {
        const xx = x + w;
        const yy = axis === "NWSE" ? y - w : y + w;
        if (xx < 0 || yy < 0 || xx >= T || yy >= T) continue;
        px(ctx, ox + xx, oy + yy, Math.abs(w) >= half ? edge : pave);
      }
    }
    for (const k of orthLinks.concat(roadLinks)) strokeTo(ctx, ox, oy, k, 3, pave);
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
    const endA = axis === "NWSE" ? !isP(n.NW) : !isP(n.NE);
    const endB = axis === "NWSE" ? !isP(n.SE) : !isP(n.SW);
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

