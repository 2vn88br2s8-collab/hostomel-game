/**
 * Terrain.js — Real DEM displaced 3D mesh + crisp procedural tactical topographic texture
 * (hypsometric tint, analytical DEM hillshade, contour lines, hydrography, roads, forests,
 * runway, and strategic campaign sectors/FLOT).
 */

import * as THREE from "../../vendor/three.module.min.js";

function hypsometricRgb(t, isStrategic) {
  // Subtle military topographic palette: cool sage lowland -> warm olive -> sandy ochre highland
  const stops = isStrategic
    ? [
        [0.00, 120, 148, 118],
        [0.22, 138, 160, 122],
        [0.48, 162, 170, 128],
        [0.75, 180, 168, 130],
        [1.00, 188, 158, 126],
      ]
    : [
        [0.00, 114, 142, 110],
        [0.28, 138, 158, 118],
        [0.58, 160, 168, 126],
        [0.82, 176, 168, 130],
        [1.00, 186, 166, 132],
      ];
  const c = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i], b = stops[i + 1];
    if (c >= a[0] && c <= b[0]) {
      const f = (c - a[0]) / (b[0] - a[0] || 1);
      return [
        a[1] + (b[1] - a[1]) * f,
        a[2] + (b[2] - a[2]) * f,
        a[3] + (b[3] - a[3]) * f,
      ];
    }
  }
  const last = stops[stops.length - 1];
  return [last[1], last[2], last[3]];
}

function buildTacticalTexture(world, options = {}) {
  const { fmap, widthM, heightM, isStrategic } = world;
  const { cols, rows, heights, minM, maxM } = fmap.dem;
  const texW = 2048;
  const texH = Math.round((texW * heightM) / widthM);

  const canvas = document.createElement("canvas");
  canvas.width = texW;
  canvas.height = texH;
  const ctx = canvas.getContext("2d");

  // 1. Render DEM hypsometric tint + analytical hillshade + topographic contours
  const img = ctx.createImageData(texW, texH);
  const px = img.data;
  const elevSpan = Math.max(1, maxM - minM);
  const contourStep = isStrategic ? 25 : 10;
  const indexStep = isStrategic ? 100 : 50;
  const cellMx = widthM / (cols - 1);
  const cellMy = heightM / (rows - 1);
  const shadeZ = isStrategic ? 28.0 : 4.2;

  // Sun vector from NW
  const lx = -0.58, ly = -0.58, lz = 0.57;

  for (let py = 0; py < texH; py++) {
    const fy = (py / (texH - 1)) * (rows - 1);
    const r0 = Math.floor(fy);
    const r1 = Math.min(rows - 1, r0 + 1);
    const vr = fy - r0;
    const rm = Math.max(0, r0 - 1);
    const rp = Math.min(rows - 1, r0 + 1);

    for (let pxX = 0; pxX < texW; pxX++) {
      const fx = (pxX / (texW - 1)) * (cols - 1);
      const c0 = Math.floor(fx);
      const c1 = Math.min(cols - 1, c0 + 1);
      const ur = fx - c0;

      const h00 = heights[r0 * cols + c0];
      const h10 = heights[r0 * cols + c1];
      const h01 = heights[r1 * cols + c0];
      const h11 = heights[r1 * cols + c1];
      const h = (h00 * (1 - ur) + h10 * ur) * (1 - vr) + (h01 * (1 - ur) + h11 * ur) * vr;

      // Hillshade gradient
      const cm = Math.max(0, c0 - 1);
      const cp = Math.min(cols - 1, c0 + 1);
      const dzdx = ((heights[r0 * cols + cp] - heights[r0 * cols + cm]) / (2 * cellMx)) * shadeZ;
      const dzdy = ((heights[rp * cols + c0] - heights[rm * cols + c0]) / (2 * cellMy)) * shadeZ;
      const invLen = 1 / Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
      const nx = -dzdx * invLen, ny = -dzdy * invLen, nz = invLen;
      const dot = Math.max(0, nx * lx + ny * ly + nz * lz);
      const shade = 0.72 + dot * 0.42;

      const t = (h - minM) / elevSpan;
      let [r, g, b] = hypsometricRgb(t, isStrategic);
      r *= shade; g *= shade; b *= shade;

      // Crisp contour lines
      const mod = ((h % contourStep) + contourStep) % contourStep;
      const distContour = Math.min(mod, contourStep - mod);
      const modIdx = ((h % indexStep) + indexStep) % indexStep;
      const distIdx = Math.min(modIdx, indexStep - modIdx);
      if (distIdx < (isStrategic ? 0.95 : 0.35)) {
        r *= 0.76; g *= 0.74; b *= 0.70;
      } else if (distContour < (isStrategic ? 0.45 : 0.18)) {
        r *= 0.88; g *= 0.87; b *= 0.84;
      }

      const idx = (py * texW + pxX) * 4;
      px[idx] = Math.max(0, Math.min(255, r));
      px[idx + 1] = Math.max(0, Math.min(255, g));
      px[idx + 2] = Math.max(0, Math.min(255, b));
      px[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const toPxX = (mx) => (mx / widthM) * texW;
  const toPxY = (my) => (my / heightM) * texH;

  const drawPoly = (pts, fill, stroke = null, lw = 1) => {
    if (!pts || pts.length < 3) return;
    ctx.beginPath();
    ctx.moveTo(toPxX(pts[0][0]), toPxY(pts[0][1]));
    for (let i = 1; i < pts.length; i++) ctx.lineTo(toPxX(pts[i][0]), toPxY(pts[i][1]));
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
  };

  const drawLine = (pts, stroke, lw, dash = null) => {
    if (!pts || pts.length < 2) return;
    ctx.save();
    ctx.beginPath();
    if (dash) ctx.setLineDash(dash);
    ctx.moveTo(toPxX(pts[0][0]), toPxY(pts[0][1]));
    for (let i = 1; i < pts.length; i++) ctx.lineTo(toPxX(pts[i][0]), toPxY(pts[i][1]));
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.restore();
  };

  const vec = fmap.vectors || {};

  if (!isStrategic) {
    // --- TACTICAL HOSTOMEL TEXTURE ---
    // Forests from OSM
    for (const f of vec.forests || []) {
      drawPoly(f.pts, "rgba(49, 86, 52, 0.72)", "rgba(33, 62, 36, 0.55)", 1);
    }

    // Floodplain / marsh cells from hexGrid legacyGrid ('M')
    if (fmap.hexGrid?.legacyGrid) {
      const hg = fmap.hexGrid;
      ctx.fillStyle = "rgba(74, 114, 102, 0.42)";
      const rPx = (hg.hexS / widthM) * texW;
      for (let r = 0; r < hg.rows; r++) {
        for (let c = 0; c < hg.cols; c++) {
          if (hg.legacyGrid[r * hg.cols + c] === "M") {
            const [mx, my] = world.hexCenterM(c, r);
            ctx.beginPath();
            ctx.arc(toPxX(mx), toPxY(my), rPx * 0.92, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    // Water bodies & Irpin river
    for (const w of vec.waterPolys || []) {
      drawPoly(w.pts, "rgba(44, 104, 152, 0.88)", "rgba(116, 174, 212, 0.55)", 1.2);
    }
    for (const w of vec.waterways || []) {
      const lw = w.kind === "river" ? 5.5 : w.kind === "canal" ? 3.2 : 1.8;
      drawLine(w.pts, "rgba(42, 106, 158, 0.92)", lw);
    }

    // Antonov Airfield runway / taxiways / apron
    for (const a of vec.aeroways || []) {
      if (a.kind === "apron" && a.pts.length >= 3) {
        drawPoly(a.pts, "rgba(148, 154, 160, 0.92)", "rgba(95, 102, 108, 0.9)", 1.5);
      } else if (a.kind === "runway") {
        drawLine(a.pts, "rgba(72, 78, 84, 0.95)", 10);
        drawLine(a.pts, "rgba(182, 188, 192, 0.95)", 7);
        drawLine(a.pts, "rgba(245, 248, 250, 0.85)", 1.2, [10, 8]);
      } else {
        drawLine(a.pts, "rgba(145, 150, 156, 0.88)", 3.5);
      }
    }

    // Roads by class (1=residential, 2=secondary/tertiary, 3=trunk/primary)
    for (const rd of vec.roads || []) {
      if (rd.cls === 1) drawLine(rd.pts, "rgba(220, 214, 198, 0.58)", 1.1);
    }
    for (const rd of vec.roads || []) {
      if (rd.cls === 2) {
        drawLine(rd.pts, "rgba(62, 54, 44, 0.65)", 3.2);
        drawLine(rd.pts, "rgba(235, 215, 168, 0.88)", 1.9);
      }
    }
    for (const rd of vec.roads || []) {
      if (rd.cls === 3) {
        drawLine(rd.pts, "rgba(58, 38, 24, 0.85)", 5.0);
        drawLine(rd.pts, "rgba(232, 156, 78, 0.95)", 3.1);
      }
    }
  } else {
    // --- STRATEGIC NORTHERN THEATER TEXTURE ---
    // Strategic 5 km hex grid translucent side tint (replaces old rectangular sector boxes).
    // The campaign 2.5D view draws its own live, more transparent control tint and frontline,
    // so it asks for a clean base (options.cleanStrategicBase) with no baked tint / baked FLOT.
    const cleanBase = !!options.cleanStrategicBase;
    if (fmap.hexGrid?.owners && !cleanBase) {
      const hg = fmap.hexGrid;
      const ownerFill = {
        Z: "rgba(42, 126, 206, 0.24)",
        R: "rgba(196, 58, 58, 0.24)",
        C: "rgba(224, 158, 42, 0.32)",
        N: "rgba(92, 106, 122, 0.08)",
      };
      const cosA = [], sinA = [];
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        cosA.push(hg.hexS * Math.cos(a));
        sinA.push(hg.hexS * Math.sin(a));
      }
      const hostomelSet = new Set((hg.hostomelHexes || []).map(([c, r]) => `${c},${r}`));
      for (let r = 0; r < hg.rows; r++) {
        for (let c = 0; c < hg.cols; c++) {
          const ch = hg.owners[r * hg.cols + c];
          const fill = ownerFill[ch];
          if (!fill) continue;
          const [cx, cy] = world.hexCenterM(c, r);
          ctx.beginPath();
          for (let i = 0; i < 6; i++) {
            const pxX = toPxX(cx + cosA[i]);
            const pxY = toPxY(cy + sinA[i]);
            if (i === 0) ctx.moveTo(pxX, pxY);
            else ctx.lineTo(pxX, pxY);
          }
          ctx.closePath();
          ctx.fillStyle = fill;
          ctx.fill();
          if (hostomelSet.has(`${c},${r}`)) {
            ctx.strokeStyle = "rgba(255, 224, 92, 0.72)";
            ctx.lineWidth = 1.6;
            ctx.stroke();
          }
        }
      }
    }

    // Natural Earth Lakes (Kyiv Reservoir etc.)
    for (const l of vec.lakes || []) {
      drawPoly(l.pts, "rgba(38, 98, 154, 0.92)", "rgba(125, 186, 228, 0.75)", 1.8);
    }

    // Natural Earth Rivers + Campaign named rivers
    for (const r of vec.rivers || []) {
      const lw = r.scalerank <= 3 ? 5.2 : r.scalerank <= 5 ? 3.4 : 2.2;
      drawLine(r.pts, "rgba(46, 114, 172, 0.92)", lw);
    }
    for (const r of vec.campaignRivers || []) {
      drawLine(r.pts, "rgba(72, 146, 206, 0.72)", 2.6);
    }

    // Natural Earth Roads / Highways
    for (const rd of vec.roads || []) {
      const isMajor = /Major|Express|Highway/i.test(rd.cls);
      drawLine(rd.pts, "rgba(48, 36, 26, 0.55)", isMajor ? 3.6 : 2.0);
      drawLine(rd.pts, isMajor ? "rgba(236, 168, 86, 0.88)" : "rgba(218, 204, 172, 0.65)", isMajor ? 2.1 : 1.1);
    }

    // DeepStateMap FLOT frontline
    for (const seg of cleanBase ? [] : vec.flotSegments || []) {
      drawLine(seg, "rgba(20, 10, 10, 0.78)", 7.0);
      drawLine(seg, "rgba(255, 86, 68, 0.95)", 3.8, [14, 8]);
    }

    // Hostomel tactical inset box highlight
    const inset = fmap.campaign?.tacticalInset;
    if (inset?.pts) {
      drawPoly(inset.pts, "rgba(255, 224, 92, 0.22)", "rgba(255, 232, 110, 0.98)", 3.2);
    }
  }

  // Subtle lat/lon or km grid frame border
  ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, texW - 4, texH - 4);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}


function classicTopoRgb(t) {
  // Classic OpenTopoMap-inspired paper topographic palette (100% offline)
  const stops = [
    [0.00, 224, 238, 210],
    [0.25, 240, 242, 224],
    [0.55, 244, 239, 220],
    [0.80, 236, 224, 198],
    [1.00, 224, 208, 178],
  ];
  const c = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i], b = stops[i + 1];
    if (c >= a[0] && c <= b[0]) {
      const f = (c - a[0]) / (b[0] - a[0] || 1);
      return [
        a[1] + (b[1] - a[1]) * f,
        a[2] + (b[2] - a[2]) * f,
        a[3] + (b[3] - a[3]) * f,
      ];
    }
  }
  const last = stops[stops.length - 1];
  return [last[1], last[2], last[3]];
}

function buildClassicTopoTexture(world) {
  const { fmap, widthM, heightM, isStrategic } = world;
  const { cols, rows, heights, minM, maxM } = fmap.dem;
  const texW = 2048;
  const texH = Math.round((texW * heightM) / widthM);

  const canvas = document.createElement("canvas");
  canvas.width = texW;
  canvas.height = texH;
  const ctx = canvas.getContext("2d");

  // 1. Classic paper topo hypsometric tint + gentle hillshade + brown contour lines
  const img = ctx.createImageData(texW, texH);
  const px = img.data;
  const elevSpan = Math.max(1, maxM - minM);
  const contourStep = isStrategic ? 25 : 10;
  const indexStep = isStrategic ? 100 : 50;
  const cellMx = widthM / (cols - 1);
  const cellMy = heightM / (rows - 1);
  const shadeZ = isStrategic ? 22.0 : 3.2;
  const lx = -0.58, ly = -0.58, lz = 0.57;

  for (let py = 0; py < texH; py++) {
    const fy = (py / (texH - 1)) * (rows - 1);
    const r0 = Math.floor(fy);
    const r1 = Math.min(rows - 1, r0 + 1);
    const vr = fy - r0;
    const rm = Math.max(0, r0 - 1);
    const rp = Math.min(rows - 1, r0 + 1);

    for (let pxX = 0; pxX < texW; pxX++) {
      const fx = (pxX / (texW - 1)) * (cols - 1);
      const c0 = Math.floor(fx);
      const c1 = Math.min(cols - 1, c0 + 1);
      const ur = fx - c0;

      const h00 = heights[r0 * cols + c0];
      const h10 = heights[r0 * cols + c1];
      const h01 = heights[r1 * cols + c0];
      const h11 = heights[r1 * cols + c1];
      const h = (h00 * (1 - ur) + h10 * ur) * (1 - vr) + (h01 * (1 - ur) + h11 * ur) * vr;

      const cm = Math.max(0, c0 - 1);
      const cp = Math.min(cols - 1, c0 + 1);
      const dzdx = ((heights[r0 * cols + cp] - heights[r0 * cols + cm]) / (2 * cellMx)) * shadeZ;
      const dzdy = ((heights[rp * cols + c0] - heights[rm * cols + c0]) / (2 * cellMy)) * shadeZ;
      const invLen = 1 / Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
      const nx = -dzdx * invLen, ny = -dzdy * invLen, nz = invLen;
      const dot = Math.max(0, nx * lx + ny * ly + nz * lz);
      const shade = 0.84 + dot * 0.22;

      const t = (h - minM) / elevSpan;
      let [r, g, b] = classicTopoRgb(t);
      r *= shade; g *= shade; b *= shade;

      // Classic topographic brown contour lines
      const mod = ((h % contourStep) + contourStep) % contourStep;
      const distContour = Math.min(mod, contourStep - mod);
      const modIdx = ((h % indexStep) + indexStep) % indexStep;
      const distIdx = Math.min(modIdx, indexStep - modIdx);
      if (distIdx < (isStrategic ? 0.95 : 0.42)) {
        r = r * 0.56 + 138 * 0.44;
        g = g * 0.56 + 86 * 0.44;
        b = b * 0.56 + 44 * 0.44;
      } else if (distContour < (isStrategic ? 0.45 : 0.22)) {
        r = r * 0.74 + 168 * 0.26;
        g = g * 0.74 + 122 * 0.26;
        b = b * 0.74 + 74 * 0.26;
      }

      const idx = (py * texW + pxX) * 4;
      px[idx] = Math.max(0, Math.min(255, r));
      px[idx + 1] = Math.max(0, Math.min(255, g));
      px[idx + 2] = Math.max(0, Math.min(255, b));
      px[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const toPxX = (mx) => (mx / widthM) * texW;
  const toPxY = (my) => (my / heightM) * texH;

  const drawPoly = (pts, fill, stroke = null, lw = 1) => {
    if (!pts || pts.length < 3) return;
    ctx.beginPath();
    ctx.moveTo(toPxX(pts[0][0]), toPxY(pts[0][1]));
    for (let i = 1; i < pts.length; i++) ctx.lineTo(toPxX(pts[i][0]), toPxY(pts[i][1]));
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
  };

  const drawLine = (pts, stroke, lw, dash = null) => {
    if (!pts || pts.length < 2) return;
    ctx.save();
    ctx.beginPath();
    if (dash) ctx.setLineDash(dash);
    ctx.moveTo(toPxX(pts[0][0]), toPxY(pts[0][1]));
    for (let i = 1; i < pts.length; i++) ctx.lineTo(toPxX(pts[i][0]), toPxY(pts[i][1]));
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.restore();
  };

  const vec = fmap.vectors || {};

  if (!isStrategic) {
    // Classic OpenTopoMap light-green forests
    for (const f of vec.forests || []) {
      drawPoly(f.pts, "rgba(182, 224, 152, 0.80)", "rgba(126, 178, 96, 0.65)", 1.1);
    }

    // Floodplain / marsh cells with horizontal blue-green hachure marks
    if (fmap.hexGrid?.legacyGrid) {
      const hg = fmap.hexGrid;
      const rPx = (hg.hexS / widthM) * texW;
      for (let r = 0; r < hg.rows; r++) {
        for (let c = 0; c < hg.cols; c++) {
          if (hg.legacyGrid[r * hg.cols + c] === "M") {
            const [mx, my] = world.hexCenterM(c, r);
            const cx = toPxX(mx), cy = toPxY(my);
            ctx.fillStyle = "rgba(190, 224, 214, 0.52)";
            ctx.beginPath();
            ctx.arc(cx, cy, rPx * 0.92, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = "rgba(74, 146, 168, 0.45)";
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            ctx.moveTo(cx - rPx * 0.5, cy - 2);
            ctx.lineTo(cx + rPx * 0.5, cy - 2);
            ctx.moveTo(cx - rPx * 0.35, cy + 2.5);
            ctx.lineTo(cx + rPx * 0.35, cy + 2.5);
            ctx.stroke();
          }
        }
      }
    }

    // Classic cyan-blue water bodies & Irpin river
    for (const w of vec.waterPolys || []) {
      drawPoly(w.pts, "rgba(130, 192, 236, 0.92)", "rgba(62, 132, 196, 0.85)", 1.3);
    }
    for (const w of vec.waterways || []) {
      const lw = w.kind === "river" ? 5.6 : w.kind === "canal" ? 3.2 : 1.9;
      drawLine(w.pts, "rgba(60, 132, 198, 0.94)", lw);
    }

    // OSM Building footprints in classic topo grey-terracotta
    for (const b of vec.buildings || []) {
      drawPoly(b.pts, "rgba(202, 186, 180, 0.86)", "rgba(132, 114, 108, 0.72)", 0.8);
    }

    // Antonov Airfield runway / taxiways / apron
    for (const a of vec.aeroways || []) {
      if (a.kind === "apron" && a.pts.length >= 3) {
        drawPoly(a.pts, "rgba(212, 216, 220, 0.94)", "rgba(110, 116, 122, 0.9)", 1.5);
      } else if (a.kind === "runway") {
        drawLine(a.pts, "rgba(74, 80, 86, 0.96)", 10.5);
        drawLine(a.pts, "rgba(164, 170, 176, 0.96)", 7.2);
        drawLine(a.pts, "rgba(255, 255, 255, 0.9)", 1.3, [10, 8]);
      } else {
        drawLine(a.pts, "rgba(176, 180, 186, 0.92)", 3.5);
      }
    }

    // Classic OpenTopoMap cased roads
    for (const rd of vec.roads || []) {
      if (rd.cls === 1) {
        drawLine(rd.pts, "rgba(162, 154, 140, 0.72)", 2.2);
        drawLine(rd.pts, "rgba(255, 255, 255, 0.90)", 1.2);
      }
    }
    for (const rd of vec.roads || []) {
      if (rd.cls === 2) {
        drawLine(rd.pts, "rgba(156, 134, 48, 0.85)", 3.8);
        drawLine(rd.pts, "rgba(252, 228, 120, 0.95)", 2.2);
      }
    }
    for (const rd of vec.roads || []) {
      if (rd.cls === 3) {
        drawLine(rd.pts, "rgba(156, 82, 20, 0.92)", 5.6);
        drawLine(rd.pts, "rgba(248, 168, 76, 0.98)", 3.4);
      }
    }

    // Subtle 1 km topographic coordinate grid lines
    ctx.strokeStyle = "rgba(74, 108, 142, 0.22)";
    ctx.lineWidth = 1;
    for (let mx = 1000; mx < widthM; mx += 1000) {
      const x = toPxX(mx);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, texH); ctx.stroke();
    }
    for (let my = 1000; my < heightM; my += 1000) {
      const y = toPxY(my);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(texW, y); ctx.stroke();
    }
  } else {
    // Strategic classic paper topo underlay: lakes, rivers, cased highways, 25 km grid, FLOT
    for (const l of vec.lakes || []) {
      drawPoly(l.pts, "rgba(130, 192, 236, 0.92)", "rgba(56, 124, 188, 0.85)", 1.8);
    }
    for (const r of vec.rivers || []) {
      const lw = r.scalerank <= 3 ? 5.2 : r.scalerank <= 5 ? 3.4 : 2.2;
      drawLine(r.pts, "rgba(52, 124, 190, 0.92)", lw);
    }
    for (const r of vec.campaignRivers || []) {
      drawLine(r.pts, "rgba(74, 146, 206, 0.78)", 2.6);
    }
    for (const rd of vec.roads || []) {
      const isMajor = /Major|Express|Highway/i.test(rd.cls);
      drawLine(rd.pts, "rgba(148, 86, 28, 0.72)", isMajor ? 4.4 : 2.4);
      drawLine(rd.pts, isMajor ? "rgba(250, 178, 84, 0.95)" : "rgba(255, 240, 168, 0.88)", isMajor ? 2.6 : 1.3);
    }
    // 25 km topographic coordinate grid
    ctx.strokeStyle = "rgba(74, 108, 142, 0.20)";
    ctx.lineWidth = 1;
    for (let mx = 25000; mx < widthM; mx += 25000) {
      const x = toPxX(mx);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, texH); ctx.stroke();
    }
    for (let my = 25000; my < heightM; my += 25000) {
      const y = toPxY(my);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(texW, y); ctx.stroke();
    }
    // DeepStateMap FLOT frontline
    for (const seg of vec.flotSegments || []) {
      drawLine(seg, "rgba(70, 12, 12, 0.75)", 6.4);
      drawLine(seg, "rgba(218, 42, 36, 0.95)", 3.4, [14, 8]);
    }
    const inset = fmap.campaign?.tacticalInset;
    if (inset?.pts) {
      drawPoly(inset.pts, "rgba(245, 185, 24, 0.16)", "rgba(180, 96, 12, 0.95)", 3.0);
    }
  }

  ctx.strokeStyle = "rgba(90, 74, 52, 0.35)";
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, texW - 4, texH - 4);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

export function createTerrain(world, options = {}) {
  const { fmap, worldWidth, worldDepth, worldScale, baseElevM, defaultExag } = world;
  const { cols, rows, heights } = fmap.dem;

  const geometry = new THREE.PlaneGeometry(worldWidth, worldDepth, cols - 1, rows - 1);
  geometry.rotateX(-Math.PI / 2);

  function applyExaggeration(exag) {
    const pos = geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const h = heights[i];
      pos.setY(i, (h - baseElevM) * worldScale * exag);
    }
    pos.needsUpdate = true;
    geometry.computeVertexNormals();
  }

  applyExaggeration(defaultExag);

  const tacticalTexture = buildTacticalTexture(world, options);
  let topoTexture = null;
  let textureMode = "tactical";

  const material = new THREE.MeshStandardMaterial({
    map: tacticalTexture,
    roughness: 0.88,
    metalness: 0.04,
  });

  function setTextureMode(mode) {
    const next = mode === "topo" ? "topo" : "tactical";
    if (next === textureMode) return textureMode;
    textureMode = next;
    if (next === "topo") {
      if (!topoTexture) topoTexture = buildClassicTopoTexture(world);
      material.map = topoTexture;
    } else {
      material.map = tacticalTexture;
    }
    material.needsUpdate = true;
    return textureMode;
  }

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "terrainMesh";
  mesh.receiveShadow = true;

  // Solid dark base pedestal skirt so the 2.5D map looks like a crisp command-table terrain slab
  const slabH = 3.2;
  const slabGeo = new THREE.BoxGeometry(worldWidth + 0.4, slabH, worldDepth + 0.4);
  const slabMat = new THREE.MeshStandardMaterial({ color: 0x161d24, roughness: 0.95 });
  const slab = new THREE.Mesh(slabGeo, slabMat);
  slab.position.y = -slabH / 2 - 0.15;

  const group = new THREE.Group();
  group.name = "terrainGroup";
  group.add(mesh);
  group.add(slab);

  return {
    group,
    mesh,
    material,
    applyExaggeration,
    setTextureMode,
    getTextureMode: () => textureMode,
    dispose() {
      geometry.dispose();
      tacticalTexture.dispose();
      if (topoTexture) topoTexture.dispose();
      material.dispose();
      slabGeo.dispose();
      slabMat.dispose();
    },
  };
}
