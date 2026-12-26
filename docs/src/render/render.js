// docs/src/render/render.js
//
// Canvas renderer for Milestone 3.4.
// Expects a model object from docs/src/model/generate.js.
//
// Draw order (important for visibility):
// 1) background + biomes + farmland + water + footprint + outer boundary
// 2) New Town polygon + streets
// 3) glacis + ditch rings + ravelins
// 4) walls + rings
// 5) road graph
// 6) gates + primary gate
// 7) citadel
// 8) landmarks (square + market + docks) LAST so they are always visible
// 9) centre marker (reference)

import { drawPoly } from "./helpers/draw.js";
import { drawBackground } from "./stages/background.js";
import { drawBiomes } from "./stages/biomes.js";
import { buildLandscape } from "./stages/landscape.js";
import { drawAgriculture } from "./stages/agriculture.js";
import { drawWater } from "./stages/water.js";
import { drawFootprintAndDebugOverlays } from "./stages/footprint_debug.js";
import { drawBoundaryAndNewTown } from "./stages/boundary_newtown.js";
import { drawMoatworksAndRavelins } from "./stages/moatworks_ravelins.js";
import { drawWallsAndRingsAndWarp } from "./stages/walls_rings_warp.js";
import { drawBridges } from "./stages/bridges.js";
import { drawRoadGraph } from "./stages/roads.js";
import { drawGatesAndPrimaryGate } from "./stages/gates.js";
import { drawCitadel } from "./stages/citadel.js";
import { drawLandmarksAndCentre } from "./stages/landmarks.js";
import {
  drawWardsDebug,
  drawWardLandmarks,
} from "./stages/wards_debug.js";
import { mapProjection } from "../model/map_curves.js";
import { renderNaturalMap } from "./stages/natural_map.js";

function drawPolyline(ctx, poly, opts = {}) {
  if (!ctx || !Array.isArray(poly) || poly.length < 2) return;

  const {
    stroke = "rgba(255,255,255,0.50)",
    width = 2,
    closed = true,
  } = opts;

  ctx.save();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;

  ctx.beginPath();
  ctx.moveTo(poly[0].x, poly[0].y);
  for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);

  if (closed) ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

function drawPrimaryRoadsMetaDebug(ctx, model) {
  const enabled =
    Boolean(model?.debug?.showPrimaryRoadsMeta) ||
    Boolean(globalThis.__EMCG_DEBUG_PRIMARY_META__);
  if (!enabled) return;

  const meta = model?.primaryRoadsMeta;
  const vorGraph = model?.mesh?.vorGraph;

  if (!Array.isArray(meta) || meta.length === 0) return;
  const nodes =
    model?.mesh?.cityMesh?.vertices;

  if (
    !Array.isArray(meta) ||
    !Array.isArray(nodes)
  ) {
    return;
  }

  ctx.save();
  ctx.globalAlpha = 0.95;
  ctx.font = "10px sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.10)";
  ctx.strokeStyle = "rgba(255,255,0,0.60)";
  ctx.lineWidth = 1.0;

  for (const r of meta) {
    const nodePath = r?.nodePath;
    if (!Array.isArray(nodePath) || nodePath.length < 2) continue;

    // Draw node markers along the routed path.
    for (const nid of nodePath) {
      const n = nodes[nid];
      if (!n) continue;
      ctx.beginPath();
      ctx.arc(n.x, n.y, 2.0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Label the intent id near the start node.
    const n0 = nodes[nodePath[0]];
    if (n0 && typeof r?.intentId === "string") {
      ctx.fillText(r.intentId, n0.x + 4, n0.y - 4);
    }
  }

  ctx.restore();
}

// ---------- Public render ----------
export function render(ctx, model) {
  if (model.activeMap?.kind === "natural") return renderNaturalMap(ctx,model);
  const projection = mapProjection(model);
  const curveRing = projection.ring;
  const line = projection.line;
  const geometry = model.mapGeometry;
  const {wards,outerBoundary,newTown} = geometry;
  const {
    footprint,
    site,
    water,

    wall,
    wallBase,
    wallCurtain,
    bastionPolys,
    bastionHull, // ---- Debug: convex envelope of all bastions (post-warp, post-clamp) ----
    ring,
    ring2,

    ditchOuter,
    ditchInner,
    glacisOuter,

    ravelins,

    cx,
    cy,
    squareR,
    citadel,
    anchors,

    blocks,
    warp,
    mesh,
    primaryRoadsMeta,
  } = model || {};

  const A = anchors || {};

  const gates = A.gates || null;
  const primaryGate = A.primaryGate || null;

  drawBackground(ctx);
  const view = buildLandscape(model, ctx, projection);
  ctx.save();
  if (view.coast) {
    drawPoly(ctx, curveRing(view.coast.land));
    ctx.clip();
  }
  const ground = { ...water, coast: null, outerBanks: model.countryside.banks };
  drawBiomes(ctx, {
    ...view.biomes,
    regions:view.biomes.regions.map(r => ({...r,poly:curveRing(r.poly)}))
  }, ground, projection);
  drawAgriculture(ctx, {
    ...model.agriculture, corridors:geometry.channels, envelope:curveRing(model.agriculture.envelope),
    fields:model.agriculture.fields.map(f => ({...f,poly:curveRing(f.poly),centre:projection.project(f.centre)}))
  }, ground, projection);  
  drawRoadGraph(ctx, { roadGraph: view.roads });
  ctx.restore();
  if (view.coast) {
    drawWater(ctx, { water, layer: "shoreline", shore: line(view.coast.line), projection });
  }
  drawFootprintAndDebugOverlays(ctx, {
    footprint,
    outerBoundary,
    districts: model?.districts,
    blocks: null,
  });

  drawWardsDebug(ctx, {
    wards,
    fortHulls: model.fortHulls,
    suppressRing1WardPolys: false,
    hideWardIds:
      globalThis.__EMCG_DEBUG_WARDS__ !== true,
  });

  // ---- Debug: highlight core wards and ring1 wards (no window coupling) ----
  if (globalThis.__EMCG_DEBUG_WARDS__ === true) {
    const fh = model?.fortHulls ?? null;

    // Core = plaza + inner + citadel
    const coreIds = new Set(fh?.coreIds || []);

    // Ring1 = wards that sit between innerHull and outerHull.
    // Prefer the geometry-valid set when present, so we do not silently skip bad polys.
    const ring1Raw =
      (Array.isArray(fh?.ring1IdsForHull) && fh.ring1IdsForHull.length > 0)
        ? fh.ring1IdsForHull
        : (fh?.ring1Ids || []);
    const ring1Ids = new Set(ring1Raw);

    const wards = model?.wards || [];

    for (const w of wards) {
      const poly =
        (Array.isArray(w?.poly) && w.poly.length >= 3) ? w.poly :
        (Array.isArray(w?.polygon) && w.polygon.length >= 3) ? w.polygon :
        null;

      if (!poly) continue;

      const isCore = coreIds.has(w.id);
      const isRing1 = ring1Ids.has(w.id);

      // Only highlight core + ring1. Everything else is left untouched.
      if (!isCore && !isRing1) continue;

      ctx.save();

      if (isCore) {
        ctx.strokeStyle = "rgba(255,0,255,0.50)";
        ctx.lineWidth = 2.0;
      } else if (isRing1) {
        ctx.strokeStyle = "rgba(0,0,0,0.00)"; // Debug: Hide them
        ctx.lineWidth = 2.5;
      }

      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
      ctx.closePath();

      // ctx.fill();
      ctx.stroke();

      ctx.restore();
    }
  }  
  if (water?.riverOnMesh) {
    drawWater(ctx, { water, layer: "river", geometry });
  }
  
  drawBoundaryAndNewTown(ctx, { outerBoundary, newTown });

  drawMoatworksAndRavelins(ctx, { glacisOuter, ditchOuter, ditchInner, ravelins });

  drawWallsAndRingsAndWarp(ctx, {
    wall,
    wallBase,
    wallCurtain,
    bastionPolys,
    ring,
    ring2,
    warp,
    fortHulls: model?.fortHulls ?? null,
  });


  // Roads
  drawRoadGraph(ctx, {
    roadGraph: geometry.roadGraph,
  });

  drawBridges(ctx, model.bridges);
  
  // Optional debug: mesh-referenced primary routing (Stage 140 enriched output).
  // This is gated behind model.debug.showPrimaryRoadsMeta or globalThis.__EMCG_DEBUG_PRIMARY_META__.
  drawPrimaryRoadsMetaDebug(ctx, {
    ...model,
    mesh: mesh ?? model?.mesh,
    primaryRoadsMeta: primaryRoadsMeta ?? model?.primaryRoadsMeta,
  });

  drawGatesAndPrimaryGate(ctx, { gates, primaryGate, cx, cy, squareR });

  drawCitadel(ctx, { citadel, anchors: A });

  drawLandmarksAndCentre(ctx, {
    wallBase,
    outerBoundary,
    squareR,
    anchors: A,
    site,
  });

  // ---- Debug: draw wards overlay LAST so ids/edges are on top ----
  drawWardLandmarks(ctx, {
    wards,
    wardRoleIndices: model.wardRoleIndices,
    anchors: A,
  });
}
