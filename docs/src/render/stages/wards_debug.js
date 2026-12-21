// docs/src/render/stages/wards_debug.js
// Debug renderer for Voronoi wards.

import { drawCircle, drawPoly } from "../helpers/draw.js";

// Palette chosen to remain readable over the footprint fill.
const ROLE_STYLES = {
  plaza: {
    fill: "#E9BD65",
    alphaFill: 0.91,
  },
  citadel: { fill: "#b5aea1", stroke: "#ffdd55", alphaFill: 0.10, alphaStroke: 0.45 },
  inner: { fill: "#7dffb2", stroke: "#7dffb2", alphaFill: 0.06, alphaStroke: 0.30 },
  new_town: { fill: "#5ddcff", stroke: "#5ddcff", alphaFill: 0.06, alphaStroke: 0.30 },
  slums: { fill: "#ff7d7d", stroke: "#ff7d7d", alphaFill: 0.06, alphaStroke: 0.30 },
  farms: { fill: "#ffd36b", stroke: "#ffd36b", alphaFill: 0.06, alphaStroke: 0.30 },
  plains: { fill: "#d7d7d7", stroke: "#d7d7d7", alphaFill: 0.05, alphaStroke: 0.25 },
  woods: { fill: "#6f9150", stroke: "#c08bff", alphaFill: 0.05, alphaStroke: 0.25 },
  default: { fill: "#ffffff", stroke: "#ffffff", alphaFill: 0.04, alphaStroke: 0.18 },
};

function styleForRole(role) {
  if (role && ROLE_STYLES[role]) return ROLE_STYLES[role];
  return ROLE_STYLES.default;
}

function computeBboxFromWards(wards) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const w of wards) {
    const poly = w?.poly;
    if (!Array.isArray(poly) || poly.length < 2) continue;
    for (const p of poly) {
      if (!p) continue;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

function buildWardEdgeMap(wards, hideSet) {
  const bbox = computeBboxFromWards(wards);
  if (!bbox) return { edges: [], boundaryEdges: [] };

  const dx = bbox.maxX - bbox.minX;
  const dy = bbox.maxY - bbox.minY;
  const diag = Math.sqrt(dx * dx + dy * dy);

  // Deterministic quantisation epsilon based on scene size.
  const eps = Math.max(1e-6, Math.min(1e-2, diag * 2e-6));
  const inv = 1 / eps;

  const keyOf = (p) => `${Math.round(p.x * inv)},${Math.round(p.y * inv)}`;
  const edgeKey = (aKey, bKey) => (aKey < bKey ? `${aKey}|${bKey}` : `${bKey}|${aKey}`);

  // edgeKey -> { a:{x,y}, b:{x,y}, owners:number }
  const map = new Map();

  for (const w of wards) {
    const id = w?.id;
    if (Number.isFinite(id) && hideSet && hideSet.has(id)) continue;

    const poly = w?.poly;
    if (!Array.isArray(poly) || poly.length < 3) continue;

    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if (!a || !b) continue;

      const aKey = keyOf(a);
      const bKey = keyOf(b);
      if (aKey === bKey) continue;

      const k = edgeKey(aKey, bKey);
      const entry = map.get(k);

      if (!entry) {
        map.set(k, { a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, owners: 1 });
      } else {
        entry.owners += 1;
      }
    }
  }

  const edges = [];
  const boundaryEdges = [];

  for (const e of map.values()) {
    if (e.owners <= 1) boundaryEdges.push(e);
    else edges.push(e);
  }

  return { edges, boundaryEdges };
}

function drawWardEdgesOverlay(ctx, wards, hideSet) {
  const { edges, boundaryEdges } = buildWardEdgeMap(wards, hideSet);

  ctx.save();

  // Interior shared edges (draw once, high contrast).
  ctx.globalAlpha = 0.60;
  ctx.strokeStyle = "#927D61";
  ctx.lineWidth = 0.9;

  ctx.beginPath();
  for (const e of edges) {
    ctx.moveTo(e.a.x, e.a.y);
    ctx.lineTo(e.b.x, e.b.y);
  }
  ctx.stroke();

  // Boundary edges (slightly thicker, slightly brighter).
  ctx.globalAlpha = 1;
  ctx.strokeStyle = "#DEC9A6";
  ctx.lineWidth = 1.75;

  ctx.beginPath();
  for (const e of boundaryEdges) {
    ctx.moveTo(e.a.x, e.a.y);
    ctx.lineTo(e.b.x, e.b.y);
  }
  ctx.stroke();

  ctx.restore();
}

function pointAtId(wards, id) {
  if (!wards || id == null) return null;
  const w = wards.find((x) => x && x.id === id);
  return w?.seed || w?.centroid || null;
}

function drawLabel(ctx, text, x, y) {
  ctx.save();

  ctx.font = "11px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  ctx.fillStyle = "#352819";
  ctx.font = "bold 10px sans-serif";
  ctx.fillText(text, x, y, 40);

  ctx.restore();
}

export function drawWardsDebug(ctx, {
  wards,
  fortHulls,                 // NEW (optional): used to suppress Ring1 ward geometry
  hideWardIds,
  drawWardFills = false,     // existing
  suppressRing1WardPolys = true, // NEW (default true): no stroke/fill/edges for Ring1 wards
}) {
  const hideIdsFlag = (hideWardIds === true);

  const hideSet = (hideWardIds instanceof Set)
    ? hideWardIds
    : new Set(Array.isArray(hideWardIds) ? hideWardIds : []);
  // Ring1 wards suppression: no ward fill/stroke/edge overlay for Ring1 wards.
  // Roads are rendered in a separate stage, so this only affects ward geometry.
  const ring1Arr =
    Array.isArray(fortHulls?.ring1IdsForHull) && fortHulls.ring1IdsForHull.length > 0
      ? fortHulls.ring1IdsForHull
      : (Array.isArray(fortHulls?.ring1Ids) ? fortHulls.ring1Ids : []);

  const ring1Set = new Set(ring1Arr);

  // Skip set for ward polygon strokes/fills and edge overlay.
  const skipWardGeomSet = (suppressRing1WardPolys && ring1Set.size > 0)
    ? new Set([...hideSet, ...ring1Set])
    : hideSet;
  
  const hasWards = Array.isArray(wards) && wards.length > 0;
  if (!hasWards) return;

  // 1) Ward polygons (fill + outline), skipping hidden wards
  ctx.save();
  ctx.lineWidth = 1;

  for (const w of wards) {
    if (!w || !w.poly || w.poly.length < 3) continue;
    if (Number.isFinite(w.id) && skipWardGeomSet.has(w.id)) continue;

    const st = styleForRole(w.role);
    ctx.globalAlpha = st.alphaFill;
    ctx.fillStyle = st.fill;
    drawPoly(ctx, w.poly, true);
    ctx.fill();
  }
  ctx.restore();

  // 1b) Ward edges overlay (draw every unique edge once)
  // This makes shared borders visible even when role strokes blend into fills.
  drawWardEdgesOverlay(ctx, wards, skipWardGeomSet);
  if (hideIdsFlag) return;  
  // 2) Ward seeds (draw from wards so we can skip hidden wards)
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = "#ffffff";

  for (const w of wards) {
    if (!w?.seed || w.role === "plaza") continue;
    if (Number.isFinite(w.id) && skipWardGeomSet.has(w.id)) continue;

    drawCircle(ctx, w.seed, 2);
    ctx.fill();
  }
  ctx.restore();
  drawWardIds(ctx, wards, hideSet);
}

export function drawWardLandmarks(ctx, {
  wards,
  anchors,
  wardRoleIndices,
}) {
  const plazaP =
    anchors?.plaza ||
    pointAtId(wards, wardRoleIndices?.plaza);

  const citadelP =
    anchors?.citadel ||
    pointAtId(wards, wardRoleIndices?.citadel);

  if (plazaP) {
    drawLabel(
      ctx,
      "PLAZA",
      plazaP.x,
      plazaP.y
    );
  }

  if (citadelP) {
    drawLabel(
      ctx,
      "CITADEL",
      citadelP.x,
      citadelP.y
    );
  }
}

function drawWardIds(ctx, wards, hideSet) {
  if (!Array.isArray(wards) || wards.length === 0) return;

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "12px monospace";
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.strokeStyle = "rgba(0,0,0,0.7)";
  ctx.lineWidth = 3;

  for (const w of wards) {
    const id = w?.id;
    if (!Number.isFinite(id)) continue;
    if (hideSet && hideSet.has(id)) continue;

    const p =
      (w?.centroid && Number.isFinite(w.centroid.x) && Number.isFinite(w.centroid.y))
        ? w.centroid
        : (w?.seed && Number.isFinite(w.seed.x) && Number.isFinite(w.seed.y))
        ? w.seed
        : null;

    if (!p) continue;

    const s = String(id);
    ctx.strokeText(s, p.x, p.y);
    ctx.fillText(s, p.x, p.y);
  }

  ctx.restore();
}
