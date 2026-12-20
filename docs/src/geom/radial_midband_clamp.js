// docs/src/geom/radial_midband_clamp.js
//
// Clamp points to a radial mid-band (between inner and outer polygon radii) along rays from centre.
// Extracted from: docs/src/model/stages/110_warp_field.js

import {
  rayPolyMaxT,
  raySegmentT,
  safeNorm,
} from "./radial_ray_clamp.js";

export function clampPointToMidBandAlongRay(
  p,
  centre,
  innerPoly,
  outerPoly,
  t,
  innerMargin,
  midMargin,
  audit
) {
  const dir = safeNorm(
    p.x - centre.x,
    p.y - centre.y
  );

  if (!dir) {
    throw new Error(
      "[Warp110] Undefined curtain ray"
    );
  }

  // Outermost intersection with the inner hull.

  const lo = rayPolyMaxT(
    centre,
    dir,
    innerPoly
  );

  // Determine both the nearest and farthest
  // intersections with the outer hull.

  let near = Infinity;
  let far = 0;

  for (let i = 0; i < outerPoly.length; i++) {
    const d = raySegmentT(
      centre,
      dir,
      outerPoly[i],
      outerPoly[(i + 1) % outerPoly.length]
    );

    if (d > 0) {
      near = Math.min(near, d);
      far = Math.max(far, d);
    }
  }

  const eps = 1e-7;
  const gap = near - lo;

  if (
    !Number.isFinite(lo) ||
    !Number.isFinite(near) ||
    gap <= 2 * eps
  ) {
    throw new Error(
      "[Warp110] No usable radial band"
    );
  }

  const f = Number.isFinite(t)
    ? Math.max(0, Math.min(1, t))
    : 0.3;

  const margin = Math.max(
    eps,
    innerMargin || 0
  );

  const tight = gap <= margin + eps;

  // Preserve the existing preferred warp shape.

  const guide =
    lo +
    f * (far - lo) -
    Math.max(0, midMargin || 0);

  // Relax clearance locally when required.

  const min = tight
    ? lo + gap / 2
    : lo + margin;

  const max = tight
    ? min
    : Math.min(
        near - eps,
        Math.max(min, guide)
      );

  // Optional provenance metadata.

  if (audit) {
    audit.minSampledGap = Math.min(
      audit.minSampledGap,
      gap
    );

    if (tight) {
      audit.relaxedRays++;
    }
  }

  const radius = Math.max(
    min,
    Math.min(max, dir.m)
  );

  if (radius === dir.m) {
    return p;
  }

  return {
    x: centre.x + dir.x * radius,
    y: centre.y + dir.y * radius,
  };
}

export function clampPolylineToMidBandAlongRays(poly, centre, innerPoly, outerPoly, t, innerMargin, midMargin) {
  if (!Array.isArray(poly) || poly.length < 2) return poly;
  if (!Array.isArray(innerPoly) || innerPoly.length < 3) return poly;
  if (!Array.isArray(outerPoly) || outerPoly.length < 3) return poly;

  const out = new Array(poly.length);
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    out[i] = (p && Number.isFinite(p.x) && Number.isFinite(p.y))
      ? clampPointToMidBandAlongRay(p, centre, innerPoly, outerPoly, t, innerMargin, midMargin)
      : p;
  }
  return out;
}
