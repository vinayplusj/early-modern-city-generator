// docs/src/model/hull/citadel_fit.js
// Citadel fitting inside the visible Citadel ward, inner hull, and plaza-clearance domain.

import {
  safeArray,
  isPoint,
  cross2,
  polygonCentroidSafe,
  pointInsidePoly,
  polygonAbsArea,
  polygonInsideAllPolys,
  pointDistanceToPolygonSamples,
  polygonClearOfPoint,
} from "./hull_geom.js";

import {
  wardById,
  wardPoly,
} from "./core_set.js";

import {
  fitsInsideHull,
} from "../../geom/poly.js";

import {
  loopSelfIntersectionCount,
} from "../../geom/loop_metrics.js";

function deriveCitadelPlazaClearance({ citadelWardPoly, innerHullPoly, anchors }) {
  if (!isPoint(anchors?.plaza)) return 0;

  const wardArea = polygonAbsArea(citadelWardPoly);
  const innerArea = polygonAbsArea(innerHullPoly);

  const wardScale = wardArea > 0 ? Math.sqrt(wardArea) : 0;
  const innerScale = innerArea > 0 ? Math.sqrt(innerArea) : 0;

  const fromWard = wardScale > 0 ? wardScale * 0.18 : 0;
  const fromInner = innerScale > 0 ? innerScale * 0.055 : 0;

  const clearance = Math.max(8, Math.min(
    fromWard || Infinity,
    fromInner || Infinity
  ));

  return Number.isFinite(clearance) && clearance > 0 ? clearance : 8;
}

function rayMinRadiusToPoly(centre, dir, poly) {
  if (!isPoint(centre) || !isPoint(dir) || !Array.isArray(poly) || poly.length < 3) return null;

  let bestT = null;
  const eps = 1e-9;

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (!isPoint(a) || !isPoint(b)) continue;

    const sx = b.x - a.x;
    const sy = b.y - a.y;
    const dx = dir.x;
    const dy = dir.y;

    const den = cross2(dx, dy, sx, sy);
    if (Math.abs(den) <= eps) continue;

    const acx = a.x - centre.x;
    const acy = a.y - centre.y;

    const t = cross2(acx, acy, sx, sy) / den;
    const u = cross2(acx, acy, dx, dy) / den;

    if (t > eps && u >= -eps && u <= 1 + eps) {
      if (bestT == null || t < bestT) bestT = t;
    }
  }

  return bestT;
}

function buildFittedCitadelPolygon({
  anchors,
  citadelWardPoly: w,
  innerHullPoly: h,
}) {
  const centre = polygonCentroidSafe(w);

  const clearance = deriveCitadelPlazaClearance({
    citadelWardPoly: w,
    innerHullPoly: h,
    anchors,
  });

  // Retain the important corners of the ward.

  const corners = w.slice();

  while (corners.length > 5) {
    const n = corners.length;

    const cost = corners.map((p, i) =>
      polygonAbsArea([
        corners[(i + n - 1) % n],
        p,
        corners[(i + 1) % n],
      ])
    );

    const min = Math.min(...cost);

    if (
      n <= 7 &&
      min > polygonAbsArea(w) * 0.025
    ) {
      break;
    }

    corners.splice(
      cost.indexOf(min),
      1
    );
  }

  // Each pair describes a position along
  // the ward edge and its radial extent.
  // Leave a street beside the ward edge while keeping the area floor.
  const profile = [
    [0.00, 0.82],
    [0.34, 0.83],
    [0.30, 0.75],
    [0.50, 0.65],
    [0.70, 0.74],
    [0.66, 0.81],
  ];
  
  const poly = corners.flatMap((a, i) => {
    const b =
      corners[(i + 1) % corners.length];

    return profile.map(([t, r]) => {
      const v = {
        x: a.x + t * (b.x - a.x) - centre.x,
        y: a.y + t * (b.y - a.y) - centre.y,
      };

      const hullLimit =
        rayMinRadiusToPoly(
          centre,
          v,
          h
        );

      const k = Math.min(
        r,
        0.985 * (hullLimit ?? 0)
      );

      return {
        x: centre.x + k * v.x,
        y: centre.y + k * v.y,
      };
    });
  });

  // Reject invalid or undersized geometry.

  if (
    polygonAbsArea(poly) <
      0.76 * polygonAbsArea(w) ||

    loopSelfIntersectionCount(poly) ||

    !fitsInsideHull(poly, w) ||

    !fitsInsideHull(poly, h) ||

    !polygonClearOfPoint(
      poly,
      anchors.plaza,
      clearance
    )
  ) {
    return { ok: false };
  }

  return {
    ok: true,
    poly,
    centre,

    centreSource: "ward_centroid",

    fitMode: "radial_ward_fit",

    fitDomainMode: "bastioned_ward",

    fitDomainPointCount: w.length,

    plazaClearance: clearance,
  };
}

export function buildCitadelFit({ citadel, wardsState, coreSet, innerHullModel, anchors }) {
  const wardsWithRoles = safeArray(wardsState?.wardsWithRoles);
  const citadelWard = wardById(wardsWithRoles, coreSet.citadelWardId);
  const citadelWardPoly = wardPoly(citadelWard);
  const innerHullPoly = innerHullModel?.poly ?? null;

  const originalPoly = Array.isArray(citadel) ? citadel : null;
  const fitted = buildFittedCitadelPolygon({
    citadel: originalPoly,
    anchors,
    citadelWardPoly,
    innerHullPoly,
  });

  if (!fitted.ok) return null;

  const poly = fitted.poly;
  const pts = safeArray(poly);

  let insideCitadelWard = null;
  let insideInnerHull = null;
  let centroidInsideCitadelWard = null;
  let centroidInsideInnerHull = null;

  if (pts.length >= 3) {
    insideCitadelWard =
      Array.isArray(citadelWardPoly) && citadelWardPoly.length >= 3
        ? polygonInsideAllPolys(poly, [citadelWardPoly])
        : null;

    insideInnerHull =
      Array.isArray(innerHullPoly) && innerHullPoly.length >= 3
        ? polygonInsideAllPolys(poly, [innerHullPoly])
        : null;

    const c = polygonCentroidSafe(poly);
    centroidInsideCitadelWard =
      c && Array.isArray(citadelWardPoly) && citadelWardPoly.length >= 3
        ? pointInsidePoly(citadelWardPoly, c)
        : null;

    centroidInsideInnerHull =
      c && Array.isArray(innerHullPoly) && innerHullPoly.length >= 3
        ? pointInsidePoly(innerHullPoly, c)
        : null;
  }

  const plazaClearance = fitted.plazaClearance ?? deriveCitadelPlazaClearance({
    citadelWardPoly,
    innerHullPoly,
    anchors,
  });

  const clearOfPlaza = polygonClearOfPoint(poly, anchors?.plaza, plazaClearance);

  return {
    poly,
    originalPoly,
    wardId: coreSet.citadelWardId ?? null,
    fitMode: fitted.ok ? (fitted.fitMode ?? "radial_ward_fit") : "legacy_fallback",
    insideCitadelWard,
    insideInnerHull,
    centroidInsideCitadelWard,
    centroidInsideInnerHull,
    clearOfPlaza,
    plazaClearance,
    diagnostics: {
      attempted: true,
      accepted: !!fitted.ok,
      reason: fitted.ok ? "accepted" : fitted.reason,
      centre: fitted.centre ?? null,
      centreSource: fitted.centreSource ?? null,
      maxUniformScale: fitted.maxUniformScale ?? null,
      edgePull: fitted.edgePull ?? null,
      fitDomainMode: fitted.fitDomainMode ?? null,
      fitDomainScale: fitted.fitDomainScale ?? null,
      fitDomainPointCount: fitted.fitDomainPointCount ?? null,
      originalArea: polygonAbsArea(originalPoly),
      fittedArea: polygonAbsArea(poly),
      citadelWardPointCount: Array.isArray(citadelWardPoly) ? citadelWardPoly.length : 0,
      innerHullPointCount: Array.isArray(innerHullPoly) ? innerHullPoly.length : 0,
      plazaClearance,
      clearOfPlaza,
      plazaDistanceToCitadel: isPoint(anchors?.plaza)
        ? pointDistanceToPolygonSamples(anchors.plaza, poly)
        : null,
    },
  };
}
