// docs/src/model/generate_helpers/warpfield_pipeline.js

import {
  buildFortWarp,
  resampleClosedPolyline,
  sampleClosedPolylineByArcLength,
  computeCurtainClearanceProfile,
  pickClearanceMaximaWithSpacing,
  clampPolylineRadial,
} from "./warp_stage.js";
import { buildPentBastionAtSampleIndex } from "./bastion_builder.js";
import { computeLocalSpacingByMaxima, selectTopMaxima } from "./warpfield_slots.js";
import { warpPolylineRadial } from "../warp.js";
import { clampPolylineInsidePolyAlongRays } from "../../geom/radial_ray_clamp.js";
import {
  planBastionLayout,
} from "./composite_wall_builder.js";
import { debugCompositeWallSplices } from "../debug/composite_wall_splice_debug.js";
import { assert } from "../util/assert.js";
import { median } from "../util/stats.js";
import {
  loopPerimeter,
} from "../../geom/loop_metrics.js";

import {
  ensureWinding,
} from "../../geom/poly.js";

import {
  repairBastionStrictConvex,
} from "./bastion_convexity.js";

import {
  shrinkOutworksToFit,
} from "./outworks_shrink_fit.js";

import {
  runStrictConvexRepairPass,
} from "./bastion_convex_repair.js";

import {
  runSlideRepairPass,
} from "./bastion_slide_repair.js";

export function buildFortWarpFields({
  cx,
  cy,
  wallBase,
  wallFinal,
  innerHull,
  outerHullLoop,
  districts,
  bastions,
  params,
}) {
  const minVertices =
    Number.isFinite(params?.curtainVertexMin)
      ? params.curtainVertexMin
      : 60;

  const edgeLength =
    Number.isFinite(params?.curtainTargetEdgeLen)
      ? Math.max(1, params.curtainTargetEdgeLen)
      : 5;

  const curtainVertexN = Math.max(
    minVertices,
    Math.round(
      loopPerimeter(wallBase) / edgeLength
    )
  );

  const wallBaseDense =
    resampleClosedPolyline(
      wallBase,
      curtainVertexN
    );

  const shared = {
    enabled: true,
    bastions,
    clampMinMargin: 2,
    clampMaxMargin: 2,
  };

  // Construct the curtain warp field.

  const warpWall = buildFortWarp({
    ...shared,

    centre: {
      x: cx,
      y: cy,
    },

    wallPoly: wallBaseDense,

    targetPoly: innerHull,
    tuningPoly: innerHull,

    clampMinPoly: innerHull,
    clampMaxPoly: null,

    districts: null,

    params: {
      ...params,

      maxIn: Math.max(
        params?.maxIn ?? 0,
        200
      ),

      maxStep: Math.max(
        params?.maxStep ?? 0,
        5
      ),

      smoothRadius: Math.min(
        params?.smoothRadius ?? 10,
        6
      ),
    },
  });

  // Construct the outworks warp field.

  const warpOutworks = buildFortWarp({
    ...shared,

    centre: {
      x: cx,
      y: cy,
    },

    wallPoly: wallFinal,

    targetPoly: outerHullLoop,
    tuningPoly: outerHullLoop,

    clampMinPoly: null,
    clampMaxPoly: outerHullLoop,

    districts,
    params,
  });

  return {
    warpWall,
    warpOutworks,
    wallBaseDense,
    curtainVertexN,
  };
}

export function deriveBastionPlacementFromCurtain({
  ctx,
  wallCurtainForDraw,
  outerHullLoop,
  centrePt,
  cx,
  cy,
  warpFortParams,
  warpOutworks,
  targetN,
  bastionNDesired,
  wantCCW,
  bastionPolysUsed,
  buildPentBastion = buildPentBastionAtSampleIndex,
  warpDebugEnabled,
}) {
  let bastionPlacement = null;
  let bastionsBuiltFromMaxima = false;

  if (!(outerHullLoop && Array.isArray(wallCurtainForDraw) && wallCurtainForDraw.length >= 8)) {
    return { bastionPlacement, bastionsBuiltFromMaxima, bastionPolysUsed };
  }

  const sampleStep =
    Number.isFinite(ctx?.params?.warpFort?.placementSampleStep)
      ? Math.max(2, ctx.params.warpFort.placementSampleStep)
      : 10;

  const { pts: curtainPtsS, s: sArr, totalLen } =
    sampleClosedPolylineByArcLength(wallCurtainForDraw, sampleStep);

  const outwardMode = ctx?.params?.warpFort?.placementOutwardMode || "normal";
  const { clearance } = computeCurtainClearanceProfile({
    curtainPts: curtainPtsS,
    centre: centrePt,
    outerHullLoop,
    outwardMode,
  });

  const soft = ctx?.params?.bastionSoft || null;
  const budget = Number.isFinite(soft?.reinsertBudget) ? Math.max(0, soft.reinsertBudget | 0) : 0;

  const fortRParam =
    (Number.isFinite(ctx?.params?.warpFort?.bandOuter) && ctx.params.warpFort.bandOuter > 0)
      ? ctx.params.warpFort.bandOuter
      : (Number.isFinite(warpFortParams?.bandOuter) ? warpFortParams.bandOuter : null);

  let fortRGeom = null;
  if (Array.isArray(wallCurtainForDraw) && wallCurtainForDraw.length >= 8) {
    const rs = [];
    for (let i = 0; i < wallCurtainForDraw.length; i++) {
      const p = wallCurtainForDraw[i];
      if (!p) continue;
      rs.push(Math.hypot(p.x - cx, p.y - cy));
    }
    fortRGeom = median(rs);
  }

  const fortR = (Number.isFinite(fortRParam) && fortRParam > 0) ? fortRParam : fortRGeom;

  assert(
    Number.isFinite(fortR) && fortR > 0,
    `warpFort.bandOuter invalid; fortRParam=${fortRParam}, fortRGeom=${fortRGeom}`
  );

  if (warpOutworks) {
    warpOutworks._fortR = { param: fortRParam, geom: fortRGeom, used: fortR };
  }

  const ditchWidthEst = Number.isFinite(fortR) ? fortR * 0.030 : 0;
  const glacisWidthEst = Number.isFinite(fortR) ? fortR * 0.070 : 0;

  const bastionOuterClearance =
    Number.isFinite(ctx?.params?.warpFort?.bastionOuterClearance)
      ? Math.max(0, ctx.params.warpFort.bastionOuterClearance)
      : (ditchWidthEst + glacisWidthEst) * 1.20;

  assert(Number.isFinite(bastionOuterClearance), `bastionOuterClearance non-finite: ${bastionOuterClearance}`);
  assert(bastionOuterClearance > 0, `bastionOuterClearance is zero; fortR=${fortR}, ditchWidthEst=${ditchWidthEst}, glacisWidthEst=${glacisWidthEst}`);

  if (warpDebugEnabled) {
    console.log("[bastionOuterClearance]", {
      fortRParam,
      fortRGeom,
      fortR,
      ditchWidthEst,
      glacisWidthEst,
      bastionOuterClearance,
    });
  }

  const minSpacing =
    Number.isFinite(ctx?.params?.warpFort?.placementMinSpacing)
      ? Math.max(0, ctx.params.warpFort.placementMinSpacing)
      : (targetN > 0 ? Math.max(20, 0.65 * (totalLen / targetN)) : 0);

  const want = Math.max(0, targetN + budget + 3);

  const maxima = pickClearanceMaximaWithSpacing({
    s: sArr,
    clearance,
    targetN: want,
    minSpacing,
    neighbourhood: 2,
    totalLen,
  });

  const localSpacingByK = computeLocalSpacingByMaxima(maxima, totalLen);

  bastionPlacement = {
    curtainPtsS,
    sArr,
    clearance,
    sampleStep,
    totalLen,
    outwardMode,
    bastionOuterClearance,
    localSpacingByK,
    minSpacing,
    want,
    maxima,
  };

  if (warpOutworks) warpOutworks.bastionPlacement = bastionPlacement;
  if (warpOutworks) warpOutworks.bastionsBuiltFromMaxima = bastionsBuiltFromMaxima;

  if (bastionPlacement?.maxima?.length && bastionNDesired > 0) {
    const maximaTop = selectTopMaxima(bastionPlacement.maxima, bastionNDesired);

    const built = maximaTop
      .map(m => m.i)
      .filter(k => Number.isFinite(k) && k >= 0 && k < bastionPlacement.curtainPtsS.length)
      .map(k => buildPentBastion({
        k,
        placement: bastionPlacement,
        cx,
        cy,
        wantCCW,
        shoulderSpanToTip: ctx?.params?.warpFort?.bastionShoulderSpanToTip,
        outerHullLoop,
      }));

    if (built.length > 0) {
      bastionPolysUsed.length = 0;
      for (const poly of built) bastionPolysUsed.push(poly);

      bastionsBuiltFromMaxima = true;
      if (warpOutworks) warpOutworks.bastionsBuiltFromMaxima = true;
      if (warpOutworks) warpOutworks.bastionsBuiltCount = built.length;
    }
  }

  return { bastionPlacement, bastionsBuiltFromMaxima, bastionPolysUsed };
}

export function warpBastionPolysThroughFields({
  warpOutworks,
  warpWall,
  bastionPolysUsed,
  centrePt,
  curtainMinField,
  outerHullLoop,
  bastionOuterInset,
  bastionsBuiltFromMaxima,
}) {
  let bastionPolysWarpedSafe = bastionPolysUsed;

  if (!(warpOutworks?.field && Array.isArray(bastionPolysUsed))) {
    return bastionPolysWarpedSafe;
  }

  const hasCurtainWarp = Boolean(warpWall?.field && warpWall?.params) && !bastionsBuiltFromMaxima;

  bastionPolysWarpedSafe = bastionPolysUsed.map((poly) => {
    if (!Array.isArray(poly) || poly.length < 3) return poly;

    const warpedByCurtain = hasCurtainWarp
      ? warpPolylineRadial(poly, centrePt, warpWall.field, warpWall.params)
      : poly;

    const warpedByOutworks = bastionsBuiltFromMaxima
      ? warpedByCurtain
      : warpPolylineRadial(warpedByCurtain, centrePt, warpOutworks.field, warpOutworks.params);

    const clamped = clampPolylineRadial(
      warpedByOutworks,
      centrePt,
      curtainMinField,
      null,
      2,
      warpOutworks.clampMaxMargin
    );

    let clampedSafe = clamped;

    if (outerHullLoop) {
      const baseM = Number.isFinite(warpOutworks?.clampMaxMargin) ? warpOutworks.clampMaxMargin : 10;
      const m = baseM + bastionOuterInset;
      clampedSafe = clampPolylineInsidePolyAlongRays(clampedSafe, centrePt, outerHullLoop, m);
    }

    return clampedSafe;
  });

  return bastionPolysWarpedSafe;
}

export function prepareBastionCandidates({
  ctx,
  warpWall,
  warpOutworks,
  centrePt,
  wallCurtainForDraw,
  curtainMinField,
  outerHullLoop,
  bastionPolysUsed,
  bastionOuterInset,
  bastionsBuiltFromMaxima,
  wantCCW,
  warpDebugEnabled,
}) {
  let bastionPolysWarpedSafe =
    warpBastionPolysThroughFields({
      warpOutworks,
      warpWall,
      bastionPolysUsed,
      centrePt,
      curtainMinField,
      outerHullLoop,
      bastionOuterInset,
      bastionsBuiltFromMaxima,
    });

  const warpOutworksForBastions =
    warpOutworks
      ? {
          ...warpOutworks,

          clampMaxMargin:
            (
              Number.isFinite(
                warpOutworks.clampMaxMargin
              )
                ? warpOutworks.clampMaxMargin
                : 0
            ) + bastionOuterInset,
        }
      : warpOutworks;

  if (!bastionsBuiltFromMaxima) {
    bastionPolysWarpedSafe =
      shrinkOutworksToFit({
        bastionPolysWarpedSafe,
        centre: centrePt,
        wallCurtainForDraw,
        curtainMinField,
        outerHullLoop,

        warpOutworks:
          warpOutworksForBastions,
      });
  }

  const margin =
    Number.isFinite(
      warpOutworks?.clampMaxMargin
    )
      ? warpOutworks.clampMaxMargin
      : 10;

  const K =
    Number.isFinite(
      ctx?.params?.warpFort?.bastionConvexIters
    )
      ? ctx.params.warpFort.bastionConvexIters
      : 121;

  const common = {
    ctx,
    wantCCW,
    centrePt,
    outerHullLoop,
    margin,
    K,
    ensureWinding,
    repairBastionStrictConvex,
  };

  const strict =
    runStrictConvexRepairPass({
      ...common,
      bastionPolysWarpedSafe,
    });

  const slid = runSlideRepairPass({
    ...common,

    bastionPolysWarpedSafe:
      strict.bastionPolysOut,

    warpDebugEnabled,
    warpOutworks,
    warpWall,

    wallCurtainForDraw,
    curtainMinField,

    bastionOuterInset,
    bastionsBuiltFromMaxima,

    warpPolylineRadial,
    clampPolylineRadial,
    clampPolylineInsidePolyAlongRays,
  });

  return {
    candidates: slid.bastionPolysOut,
    margin,
  };
}

export function resolveCompositeWallForDraw({
  ctx,
  warpDebugEnabled,
  wallCurtainForDraw,
  bastionPolysWarpedSafe,
  cx,
  densityOptions,
  compositeDebugOnlyEast = true,
}) {
  const {
    wall,
    bastions,
    audit,
  } = planBastionLayout(
    wallCurtainForDraw,
    bastionPolysWarpedSafe,
    ctx?.params?.warpFort?.bastionCompositeGapSamples,
    densityOptions
  );

  const compositeWall =
    bastions.length ? wall : null;

  if (ctx?.params?.warpFort?.debug) {
    console.info(
      "[Warp110] composite",
      audit
    );

    debugCompositeWallSplices({
      wallCurtainForDraw,
      bastionPolys: bastions,
      compositeWall,
      cx,
      onlyEast: compositeDebugOnlyEast,
      enabled: Boolean(warpDebugEnabled),
    });
  }

  return {
    compositeWall,

    wallForDraw: wall,

    bastionPolysForComposite: bastions,

    drawPlainCurtain: !compositeWall,

    audit,
  };
}

export function buildStage110Return({
  warpWall,
  warpOutworks,
  wallForDraw,
  wallCurtainForDraw,
  compositeWall,
  bastionPolysWarpedSafe,
  bastionHullWarpedSafe,
}) {
  return {
    warpWall: warpWall ?? null,
    warpOutworks: warpOutworks ?? null,
    wallForDraw:
      (Array.isArray(wallForDraw) && wallForDraw.length >= 3) ? wallForDraw : null,
    wallCurtainForDraw:
      (Array.isArray(wallCurtainForDraw) && wallCurtainForDraw.length >= 3)
        ? wallCurtainForDraw
        : null,
    drawPlainCurtain:
      !(Array.isArray(compositeWall) && compositeWall.length >= 3),
    bastionPolysWarpedSafe:
      Array.isArray(bastionPolysWarpedSafe) ? bastionPolysWarpedSafe : null,
    bastionHullWarpedSafe:
      (Array.isArray(bastionHullWarpedSafe) && bastionHullWarpedSafe.length >= 3)
        ? bastionHullWarpedSafe
        : null,
  };
}
