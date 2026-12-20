// docs/src/model/generate_helpers/curtain_post_clamp.js
//
// Curtain post-condition clamps (deterministic; no field sampling).
// Extracted from: docs/src/model/stages/110_warp_field.js
//
// Behaviour: identical to the inlined post-clamp block in Stage 110.
//
// AUDIT (sha256 of extracted helper block, LF newlines):
// TODO_REPLACE_WITH_REAL_SHA256

import {
  clampPolylineOutsidePolyAlongRays,
  raySegmentT,
  safeNorm,
} from "../../geom/radial_ray_clamp.js";

import {
  clampPolylineToMidBandAlongRays,
  clampPointToMidBandAlongRay,
} from "../../geom/radial_midband_clamp.js";

import {
  resampleClosedPolyline,
} from "./warp_stage.js";

import {
  buildWarpField,
} from "../warp.js";

import {
  fitsInsideHull,
  signedArea,
  segIntersect,
  pointInPoly,
} from "../../geom/poly.js";

import {
  loopMinMaxEdge,
  loopSelfIntersectionCount,
} from "../../geom/loop_metrics.js";

/**
 * Apply hard post-conditions to the warped curtain:
 * 1) Curtain vertices must remain OUTSIDE the inner hull (plus innerMargin).
 * 2) Curtain vertices must remain inside a mid-band between inner and outer hulls,
 *    defined by parameter tMid and midMargin.
 *
 * This is deterministic and only uses radial ray clamps.
 *
 * @param {object} args
 * @param {Array<{x:number,y:number}>} args.wallWarped
 * @param {{x:number,y:number}} args.centre
 * @param {Array<{x:number,y:number}>|null} args.innerHull
 * @param {Array<{x:number,y:number}>|null} args.outerHullLoop
 * @param {number} args.innerMargin
 * @param {number} args.tMid
 * @param {number} args.midMargin
 * @returns {Array<{x:number,y:number}>}
 */
export function clampCurtainPostConditions({
  wallWarped,
  centre,
  innerHull,
  outerHullLoop,
  innerMargin,
  tMid,
  midMargin,
}) {
  let wallWarpedSafe = wallWarped;

  // Hard invariant (deterministic): curtain vertices must be OUTSIDE inner hull.
  if (Array.isArray(innerHull) && innerHull.length >= 3) {
    const m = Number.isFinite(innerMargin) ? innerMargin : 0;
    wallWarpedSafe = clampPolylineOutsidePolyAlongRays(wallWarpedSafe, centre, innerHull, m);
  }

  // Hard invariant (deterministic): curtain vertices must stay inside the mid-band.
  if (
    Array.isArray(innerHull) && innerHull.length >= 3 &&
    Array.isArray(outerHullLoop) && outerHullLoop.length >= 3
  ) {
    const tt = Number.isFinite(tMid) ? tMid : 0.3;
    const mIn = Number.isFinite(innerMargin) ? innerMargin : 0;
    const mMid = Number.isFinite(midMargin) ? midMargin : 0;

    wallWarpedSafe = clampPolylineToMidBandAlongRays(
      wallWarpedSafe,
      centre,
      innerHull,
      outerHullLoop,
      tt,
      mIn,
      mMid
    );
  }

  return wallWarpedSafe;
}


export function deriveFinalCurtainFromPostClamp({
  wallWarpedSafe,
  wallWarped,
  wallBaseDense,
  curtainVertexN,
}) {
  const wallCurtainForDrawRaw = wallWarpedSafe || wallWarped || wallBaseDense;

  const wallCurtainForDraw =
    (Array.isArray(wallCurtainForDrawRaw) && wallCurtainForDrawRaw.length >= 3)
      ? resampleClosedPolyline(wallCurtainForDrawRaw, curtainVertexN)
      : wallCurtainForDrawRaw;

  const curtainArea =
    (Array.isArray(wallCurtainForDraw) && wallCurtainForDraw.length >= 3)
      ? signedArea(wallCurtainForDraw)
      : 1;

  return {
    wallCurtainForDrawRaw,
    wallCurtainForDraw,
    curtainArea,
    wantCCW: curtainArea > 0,
  };
}

export function rebindWarpWallToFinalCurtain({
  warpWall,
  wallBaseDense,
  wallCurtainForDraw,
  cx,
  cy,
  warpDebugEnabled,
}) {
  if (warpWall) {
    if (!warpWall.wallWarpedRaw) {
      warpWall.wallWarpedRaw = warpWall.wallWarped || null;
    }

    warpWall.wallWarped = wallCurtainForDraw;

    if (warpDebugEnabled) {
      console.log("[warpWall] overwrite wallWarped -> wallCurtainForDraw", {
        rawLen: warpWall.wallWarpedRaw?.length ?? null,
        finalLen: warpWall.wallWarped?.length ?? null,
        sameRef: warpWall.wallWarpedRaw === warpWall.wallWarped,
      });
    }
  }

  const finalCurtainParams = (warpWall?.params)
    ? {
        ...warpWall.params,
        debug: false,
        _clampField: true,
        ignoreBand: true,
        smoothRadius: 0,
        maxStep: 1e9,
        maxIn: 1e9,
        maxOut: 1e9,
      }
    : null;

  const finalCurtainField =
    (Array.isArray(wallBaseDense) && wallBaseDense.length >= 3 &&
     Array.isArray(wallCurtainForDraw) && wallCurtainForDraw.length >= 3 &&
     finalCurtainParams)
      ? buildWarpField({
          centre: { x: cx, y: cy },
          wallPoly: wallBaseDense,
          targetPoly: wallCurtainForDraw,
          districts: null,
          bastions: [],
          params: finalCurtainParams,
        })
      : null;

  if (warpWall && finalCurtainField) {
    warpWall.fieldOriginal = warpWall.field;
    warpWall.paramsOriginal = warpWall.params;
    warpWall.field = finalCurtainField;
    warpWall.params = finalCurtainParams;
  }

  return {
    warpWall,
    finalCurtainField,
    finalCurtainParams,
  };
}

export function buildCurtainMinField({
  warpOutworks,
  wallCurtainForDraw,
  cx,
  cy,
}) {
  return (
    warpOutworks?.params &&
    Array.isArray(wallCurtainForDraw) &&
    wallCurtainForDraw.length >= 3
  )
    ? buildWarpField({
        centre: { x: cx, y: cy },
        wallPoly: wallCurtainForDraw,
        targetPoly: wallCurtainForDraw,
        districts: null,
        bastions: [],
        params: { ...warpOutworks.params, debug: false },
      })
    : null;
}

function checkLoop(r, name) {
  if (
    !Array.isArray(r) ||
    r.length < 3 ||

    !r.every(p =>
      Number.isFinite(p?.x) &&
      Number.isFinite(p?.y)
    ) ||

    new Set(r).size !== r.length ||

    !(Math.abs(signedArea(r)) > 1e-9) ||

    loopMinMaxEdge(r).minEdgeLen <= 1e-9 ||

    loopSelfIntersectionCount(r)
  ) {
    throw new Error(
      "[Warp110] Invalid " + name
    );
  }
}

export function fitCurtainBand(
  sampled,
  {
    centre,
    innerHull: inner,
    outerHullLoop: outer,
    innerMargin,
    tMid,
    midMargin,
  }
) {
  checkLoop(inner, "inner hull");
  checkLoop(outer, "outer hull");

  if (
    !pointInPoly(centre, inner) ||
    !fitsInsideHull(inner, outer)
  ) {
    throw new Error(
      "[Warp110] Infeasible hull nesting"
    );
  }

  const audit = {
    version: 1,

    requestedMargin: innerMargin,

    minSampledGap: Infinity,

    relaxedRays: 0,
    repairedEdges: 0,
    inserted: 0,
  };

  const clamp = p =>
    clampPointToMidBandAlongRay(
      p,
      centre,
      inner,
      outer,
      tMid,
      innerMargin,
      midMargin,
      audit
    );

  // Revalidate after resampling.

  const pts = sampled.map(p => {
    const q = clamp(p);

    return Math.hypot(
      q.x - p.x,
      q.y - p.y
    ) <= 1e-10
      ? p
      : q;
  });

  const ring = [];

  const corners = [
    ...inner,
    ...outer,
  ];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];

    ring.push(a);

    // Check the entire curtain segment.

    const hits = h =>
      h.some((v, j) =>
        segIntersect(
          a,
          b,
          v,
          h[(j + 1) % h.length]
        )
      );

    if (!hits(inner) && !hits(outer)) {
      continue;
    }

    audit.repairedEdges++;

    const cuts = [];

    const length = Math.hypot(
      b.x - a.x,
      b.y - a.y
    );

    // Find hull-corner directions that
    // intersect this curtain segment.

    for (const v of corners) {
      const dir = safeNorm(
        v.x - centre.x,
        v.y - centre.y
      );

      if (!dir) {
        throw new Error(
          "[Warp110] Hull corner at centre"
        );
      }

      const d = raySegmentT(
        centre,
        dir,
        a,
        b
      );

      if (!(d > 0)) {
        continue;
      }

      const p = {
        x: centre.x + d * dir.x,
        y: centre.y + d * dir.y,
      };

      const along = Math.hypot(
        p.x - a.x,
        p.y - a.y
      );

      // Exclude existing endpoints.

      if (
        along > 1e-7 &&
        along < length - 1e-7
      ) {
        cuts.push({
          along,
          p,
        });
      }
    }

    // Preserve forward curtain traversal.

    cuts.sort(
      (u, v) => u.along - v.along
    );

    let last = 0;

    for (const { along, p } of cuts) {
      if (along - last <= 1e-7) {
        continue;
      }

      ring.push(clamp(p));

      last = along;
    }
  }
  checkLoop(ring, "curtain");

  audit.inserted =
    ring.length - pts.length;

  audit.innerInCurtain =
    fitsInsideHull(inner, ring);

  audit.curtainInOuter =
    fitsInsideHull(ring, outer);

  if (
    signedArea(ring) <= 0 ||

    !audit.innerInCurtain ||

    !audit.curtainInOuter
  ) {
    throw new Error(
      "[Warp110] Curtain containment failed"
    );
  }

  return {
    ring,
    audit,
  };
}

export function buildFinalCurtain({
  ctx,
  centre,
  warpWall,
  wallBaseDense,
  curtainVertexN,
  innerHull,
  outerHullLoop,
}) {
  const innerMargin =
    Number.isFinite(warpWall?.clampMinMargin)
      ? warpWall.clampMinMargin
      : 10;

  const tMid =
    Number.isFinite(ctx?.params?.warpFort?.tMid)
      ? ctx.params.warpFort.tMid
      : 0.3;

  const midMargin =
    Number.isFinite(ctx?.params?.warpFort?.midMargin)
      ? ctx.params.warpFort.midMargin
      : 0;

  const wallWarped =
    warpWall && warpWall.wallWarped
      ? warpWall.wallWarped
      : null;

  const band = {
    centre,
    innerHull,
    outerHullLoop,
    innerMargin,
    tMid,
    midMargin,
  };

  const wallWarpedSafe =
    clampCurtainPostConditions({
      wallWarped,
      ...band,
    });

  const {
    wallCurtainForDraw: sampled,
  } = deriveFinalCurtainFromPostClamp({
    wallWarpedSafe,
    wallWarped,
    wallBaseDense,
    curtainVertexN,
  });

  const {
    ring: wallCurtainForDraw,
    audit: bandAudit,
  } = fitCurtainBand(
    sampled,
    band
  );

  const wantCCW =
    signedArea(wallCurtainForDraw) > 0;

  return {
    wallCurtainForDraw,
    bandAudit,
    wantCCW,
  };
}
