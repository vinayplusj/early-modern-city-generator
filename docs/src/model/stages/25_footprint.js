// docs/src/model/stages/25_footprint.js
//
// Stage 25: canonical corridor intent + stretched footprint.
//
// Milestone 4.8 contract:
// - Build corridor intent only after Stage 20 has published new-town direction.
// - Build the canonical footprint using the shared helper from Stage 10.
// - Publish canonical footprint fields back into ctx.state.fortifications.
//
// Ordering assumptions:
// - Stage 05 has published ctx.state.waterIntent.
// - Stage 10 has published ctx.state.fortifications with at least gates.
// - Stage 20 has published ctx.state.newTown and preferably ctx.state.newTownIntent.
//
// Hidden coupling preserved intentionally:
// - Stage 30 reads ctx.state.fortifications.footprint.
// - Later assembly/render code reads fortifications.centre.
// - Debug and later stages may read both ctx.state.corridorIntent and fortifications.corridorIntent.

import {
  isFiniteDir,
  unitOrNull,
  add,
  sub,
  mul,
  perp,
  dist,
} from "../../geom/primitives.js";

import {
  areaAbs,
  pointInPoly,
  pointInPolyOrOn,
  pointSegmentDistance,
} from "../../geom/poly.js";

import {
  loopSelfIntersectionCount,
} from "../../geom/loop_metrics.js";
import { buildCorridorIntent } from "../features.js";
import { rngFork } from "../rng/rng_fork.js";
import { buildFootprintFromIntent } from "./10_fortifications.js";

function resolveNewTownDir(ctx, cx, cy) {
  const explicit = unitOrNull(ctx?.state?.newTownIntent?.dir);
  if (explicit) return explicit;

  const out = unitOrNull(ctx?.state?.newTown?.newTown?.orientation?.out);
  if (out) return out;

  const g = ctx?.state?.newTown?.primaryGate || ctx?.state?.primaryGate || null;
  if (g && Number.isFinite(g.x) && Number.isFinite(g.y) && Number.isFinite(cx) && Number.isFinite(cy)) {
    return unitOrNull({ x: g.x - cx, y: g.y - cy });
  }

  return null;
}

function applyWaterCorridorModes(corridorIntent, waterIntent) {
  if (!corridorIntent || !Array.isArray(corridorIntent.corridors)) return corridorIntent;

  const kind = waterIntent && typeof waterIntent.kind === "string" ? waterIntent.kind : "none";

  if (kind === "coast") {
    for (const c of corridorIntent.corridors) {
      if (!c || c.kind !== "water") continue;
      c.mode = "halfplane";
      c.weight = Math.max(c.weight ?? 0, 1.9);
    }
  } else if (kind === "river") {
    for (const c of corridorIntent.corridors) {
      if (!c || c.kind !== "water") continue;
      c.mode = "axis";
      c.weight = Math.max(c.weight ?? 0, 1.6);
    }
  }

  return corridorIntent;
}

function getStretchParams(ctx) {
  ctx.params = ctx.params || {};

  if (ctx.params.footprintStretchStrength == null) ctx.params.footprintStretchStrength = 0.35;
  if (ctx.params.footprintStretchWidthRad == null) ctx.params.footprintStretchWidthRad = Math.PI / 10;
  if (ctx.params.footprintStretchClampMin == null) ctx.params.footprintStretchClampMin = 0.90;
  if (ctx.params.footprintStretchClampMax == null) ctx.params.footprintStretchClampMax = 1.55;

  return {
    stretchStrength: ctx.params.footprintStretchStrength,
    stretchWidthRad: ctx.params.footprintStretchWidthRad,
    stretchClamp: {
      min: ctx.params.footprintStretchClampMin,
      max: ctx.params.footprintStretchClampMax,
    },
  };
}

function expandFootprint(ctx, ring, origin) {
  const {
    plan,
    seeds,
    addWards,
  } = ctx.params.growth;

  const roads = plan.roadCorridors;

  // Keep separate paths separate. A line from a river outlet to the
  // first point of a tributary would create an artificial growth barrier.
  const gap = p => {
    let nearest = Infinity;
    for (const { points } of plan.waterCorridors) {
      for (let i = 1; i < points.length; i++) {
        nearest = Math.min(nearest, pointSegmentDistance(p, points[i - 1], points[i]));
      }
    }
    return nearest;
  };

  // Smooth, bounded expansion.
  const falloff = x =>
    Math.max(0, 1 - x * x) ** 2;

  const frozen = new Set();
  
  for (const w of ctx.params.growth.protectedCells) {
    for (const v of w.poly) {
  
      ring.forEach((p, i) => {
        const j = (i + 1) % ring.length;
  
        if (
          pointSegmentDistance(
            v,
            p,
            ring[j]
          ) < 0.001
        ) {
          frozen.add(i);
          frozen.add(j);
        }
      });
    }
  }
  const next = ring.map((p, i) => {
  
    if (frozen.has(i)) {
      return { ...p };
    }
  
    const v = sub(p, origin);

    const w = sub(
      ring[(i + 1) % ring.length],
      origin
    );

    // Preserve the original angular ordering.
    if (!(v.x * w.y - v.y * w.x > 0)) {
      throw Error("Invalid radial order");
    }

    const d = gap(p);

    const h = Math.max(
      32 * falloff((d - 50) / 50),

      ...roads.map(c =>
        (c.primary ? 56 : 44) *
        falloff(dist(p, c.point) / 120)
      )
    );

    return add(
      p,
      mul(
        unitOrNull(v),
        h * Math.min(1, d / 30)
      )
    );
  });

  if (
    loopSelfIntersectionCount(next) ||
    !(areaAbs(next) > areaAbs(ring))
  ) {
    throw Error("Invalid growth boundary");
  }

  // Preserve the original seeds and their order.
  const fixed = ctx.state.growthSeeds =
    seeds.map(p => ({ ...p }));

  // Milestone 5.3B can stop here.
  if (!addWards) return next;

  // Additional seeds must occupy newly created land.
  const allowed = p =>
    ctx.params.growth.protectedCells.every(
      w => w.poly.every(
        v =>
          dist(p, v) >
          dist(w.seed, v) + 1e-5
      )
    ) &&
    !pointInPolyOrOn(p, ring) &&

    pointInPoly(p, next) &&

    gap(p) >= 14 &&

    fixed.every(
      q => dist(p, q) >= 24
    ) &&

    next.every((a, i) =>
      pointSegmentDistance(
        p,
        a,
        next[(i + 1) % next.length]
      ) >= 8
    );

  // Add paired seeds on opposite sides of roads.
  for (const c of [...roads].sort(
    (a, b) => b.primary - a.primary
  )) {
    const axis = unitOrNull(
      add(
        c.outward,
        mul(c.approachDirection, 0.4)
      )
    );

    const centre = add(
      c.point,
      mul(axis, 16)
    );

    const pair = [-18, 18].map(t =>
      add(
        centre,
        mul(perp(axis), t)
      )
    );

    if (pair.every(allowed)) {
      fixed.push(...pair);
    }
  }

  // Additional waterfront wards.
  for (const [i, p] of ring.entries()) {
    const q = mul(
      add(p, next[i]),
      0.5
    );

    if (
      gap(p) <= 85 &&

      dist(p, q) >= 8 &&

      allowed(q) &&

      fixed.every(
        s => dist(q, s) >= 44
      )
    ) {
      fixed.push(q);
    }
  }

  if (fixed.length === seeds.length) {
    throw Error("No new dry sites");
  }

  return next;
}

export function runFootprintStage({ ctx, cx, cy, baseR, seed = null, includeGateCorridors = true } = {}) {
  if (!ctx) throw new Error("[EMCG] Stage 25 requires ctx.");
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(baseR)) {
    throw new Error("[EMCG] Stage 25 requires finite cx, cy, and baseR.");
  }

  ctx.state = ctx.state || {};

  const fort = ctx.state.fortifications;
  if (!fort) {
    throw new Error("[EMCG] Stage 25 requires ctx.state.fortifications (Stage 10 output).");
  }
  if (!Array.isArray(fort.gates)) {
    throw new Error("[EMCG] Stage 25 requires ctx.state.fortifications.gates.");
  }

  const rootSeed = Number.isFinite(seed) ? seed : ctx.seed;
  if (!Number.isFinite(rootSeed)) {
    throw new Error("[EMCG] Stage 25 requires a finite seed.");
  }

  const corridorCentre = { x: cx, y: cy };
  const waterDir = unitOrNull(ctx.state.waterIntent && ctx.state.waterIntent.dir);
  const newTownDir = resolveNewTownDir(ctx, cx, cy);

  const corridorIntent = buildCorridorIntent(corridorCentre, includeGateCorridors ? fort.gates : [], waterDir, newTownDir);
  applyWaterCorridorModes(corridorIntent, ctx.state.waterIntent || null);

  const stretch = getStretchParams(ctx);
  const rng = rngFork(rootSeed, "stage:footprint");

  const {
          footprint: original,
          centre,
        } = buildFootprintFromIntent(
    rng,
    cx,
    cy,
    baseR * (ctx.params.compact?.radius ?? 0.86),
    corridorIntent,
    {
      stretchStrength: stretch.stretchStrength,
      stretchWidthRad: stretch.stretchWidthRad,
      stretchClamp: stretch.stretchClamp,
    }
  );

  const footprint = ctx.params.growth
  ? expandFootprint(
      ctx,
      original,
      corridorCentre
    )
  : original;
fort.footprint = footprint;
  fort.centre = centre;
  fort.corridorIntent = corridorIntent;
  fort.corridorCentre = corridorCentre;

  // Canonical top-level aliases for diagnostics and later stages.
  ctx.state.corridorIntent = corridorIntent;
  ctx.state.footprint = footprint;

  if (!ctx.state.newTownIntent) {
    ctx.state.newTownIntent = newTownDir
      ? { dir: newTownDir, source: "stage:25:resolved-new-town" }
      : null;
  }

  return {
    footprint,
    centre,
    corridorIntent,
    corridorCentre,
  };
}

export default runFootprintStage;
