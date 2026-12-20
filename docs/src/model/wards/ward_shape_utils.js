// docs/src/model/wards/ward_shape_utils.js
//
// Ward polygon / centroid utilities.
//
// Behaviour notes
// - Wards may store their polygon as `poly` or `polygon`.
// - These helpers do NOT mutate wards.
// - Sorting of ids is deterministic (numeric ascending).

import { clipPolyConvex } from "../../geom/clip_convex.js";
import { loopSelfIntersectionCount } from "../../geom/loop_metrics.js";
import { isPoint } from "../../geom/primitives.js";
import {
  centroid,
  signedArea,
  pointInPoly,
  closestPointOnSegment,
} from "../../geom/poly.js";
import {
  wardVertexKey,
} from "../mesh/voronoi_planar_graph/util.js";
import { almostEqual } from "../util/numbers.js";

export function wardPolyOrNull(w) {
  const a = w?.poly;
  if (Array.isArray(a) && a.length >= 3) return a;

  const b = w?.polygon;
  if (Array.isArray(b) && b.length >= 3) return b;

  return null;
}

export function wardHasValidPoly(w) {
  return !!wardPolyOrNull(w);
}

export function idsWithMissingPoly(wards, ids) {
  const out = [];
  for (const id of ids) {
    if (!Number.isFinite(id)) continue;
    const w = wards.find((x) => x?.id === id);
    if (!wardHasValidPoly(w)) out.push(id);
  }
  out.sort((a, b) => a - b);
  return out;
}

export function filterIdsWithValidPoly(wards, ids) {
  const out = [];
  for (const id of ids) {
    if (!Number.isFinite(id)) continue;
    const w = wards.find((x) => x?.id === id);
    if (wardHasValidPoly(w)) out.push(id);
  }
  out.sort((a, b) => a - b);
  return out;
}

/**
 * Deterministic representative point for a ward.
 * Preference order:
 * 1) ward.centroid if present and valid
 * 2) polygon centroid (computed)
 * 3) ward.seed if present and valid
 * 4) null
 */
export function wardCentroid(w) {
  if (!w) return null;

  if (isPoint(w.centroid)) return w.centroid;

  const poly = wardPolyOrNull(w);
  if (poly) {
    const c = centroid(poly);
    if (isPoint(c)) return c;
  }

  if (isPoint(w.seed)) return w.seed;

  return null;
}

export function dropClosingPoint(poly) {
  if (!Array.isArray(poly) || poly.length < 3) return poly;

  const a = poly[0];
  const b = poly[poly.length - 1];

  if (almostEqual(a.x, b.x) && almostEqual(a.y, b.y)) {
    return poly.slice(0, poly.length - 1);
  }
  return poly;
}

export function assertWardEdgesInsideFootprint({ wardId, poly, footprintPoly, maxFails = 3 }) {
  if (!Array.isArray(poly) || poly.length < 3) return;
  if (!Array.isArray(footprintPoly) || footprintPoly.length < 3) return;

  let fails = 0;

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };

    if (!pointInPoly(mid, footprintPoly)) {
      fails += 1;
      console.warn("[EMCG] ward clip invariant failed: edge midpoint outside footprint", {
        wardId,
        edgeIndex: i,
        mid,
      });
      if (fails >= maxFails) break;
    }
  }
}

export function nearestPointOnPoly(p, poly) {
  let best = null;
  let bestD2 = Infinity;

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const q = closestPointOnSegment(p, a, b);
    const dx = p.x - q.x;
    const dy = p.y - q.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = q;
    }
  }

  return best || { x: poly[0].x, y: poly[0].y };
}

export function projectPointToPolyInterior(p, poly) {
  const nearest = nearestPointOnPoly(p, poly);
  const c = centroid(poly);
  const dx = c.x - nearest.x;
  const dy = c.y - nearest.y;
  const len = Math.sqrt(dx * dx + dy * dy) || 1;
  const eps = 1e-3;

  const nudged = {
    x: nearest.x + (dx / len) * eps,
    y: nearest.y + (dy / len) * eps,
  };

  return pointInPoly(nudged, poly) ? nudged : nearest;
}

export function densifyPolyline(poly, maxSegLen) {
  if (!Array.isArray(poly) || poly.length < 2) return poly;

  const out = [];
  const maxL = Number.isFinite(maxSegLen) ? maxSegLen : 10;

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];

    out.push(a);

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L = Math.hypot(dx, dy);

    if (!Number.isFinite(L) || L <= maxL || L <= 1e-9) continue;

    const n = Math.ceil(L / maxL);
    for (let k = 1; k < n; k++) {
      const t = k / n;
      out.push({ x: a.x + dx * t, y: a.y + dy * t });
    }
  }

  return out;
}

export function dropNearDuplicatePoints(poly, eps = 1e-6) {
  if (!Array.isArray(poly) || poly.length < 3) return poly;

  const out = [];
  let prev = null;
  for (const p of poly) {
    if (!prev) {
      out.push(p);
      prev = p;
      continue;
    }
    const dx = p.x - prev.x;
    const dy = p.y - prev.y;
    if (dx * dx + dy * dy > eps * eps) {
      out.push(p);
      prev = p;
    }
  }

  if (out.length >= 3) {
    const a = out[0];
    const b = out[out.length - 1];
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    if (dx * dx + dy * dy <= eps * eps) out.pop();
  }

  return out;
}

// Match VOR_EPS in Stage 70.
// Compare mesh keys without rounding coordinates.

function normaliseWardBoundary(
  poly,
  meshEps
  ) {
  const points = [];
  const keys = [];

  for (const p of poly) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      return null;
    }

    const key = wardVertexKey(p, meshEps);
    const n = keys.length;

    // Remove consecutive vertices that become
    // the same vertex during mesh construction.
    if (n && keys[n - 1] === key) continue;

    // A -> B -> A retraces the same mesh edge.
    // Keep the first A.
    if (n >= 2 && keys[n - 2] === key) {
      keys.pop();
      points.pop();
      continue;
    }

    keys.push(key);
    points.push(p);
  }

  // The ring is open in storage.
  // Check both turns across its closing edge.
  let first = 0;
  let end = keys.length;

  while (end - first >= 3) {
    if (keys[first] === keys[end - 1]) {
      end--;
    } else if (keys[first] === keys[end - 2]) {
      end -= 2;
    } else if (keys[first + 1] === keys[end - 1]) {
      first++;
      end--;
    } else {
      break;
    }
  }

  // A polygon requires at least three vertices.
  if (end - first < 3) return null;

  // Preserve the original array when no cleanup
  // was required.
  const ring =
    end - first === poly.length
      ? poly
      : points.slice(first, end);

  // Reject zero-area and non-finite polygons.
  const area = signedArea(ring);

  if (!Number.isFinite(area) || area === 0) {
    return null;
  }

  // Reject cleanup that reverses polygon winding.
  if (
    ring !== poly &&
    Math.sign(area) !== Math.sign(signedArea(poly))
  ) {
    return null;
  }

  return ring;
}

/**
 * Remove collinear turns that double back on themselves.
 *
 * Polygon clipping can produce a short retraced edge when
 * a Voronoi edge touches a concave footprint.
 *
 * Preserve ordinary collinear vertices.
 *
 * The input must be a newly created clipping result.
 */
function removeClipSpurs(poly) {
  for (
    let i = 0;
    i < poly.length && poly.length >= 3;
    i++
  ) {
    const n = poly.length;

    const a = poly[(i + n - 1) % n];
    const b = poly[i];
    const c = poly[(i + 1) % n];

    const ux = b.x - a.x;
    const uy = b.y - a.y;

    const vx = c.x - b.x;
    const vy = c.y - b.y;

    // The edges must point in opposite directions.
    if (ux * vx + uy * vy >= 0) continue;

    const scale = Math.min(
      Math.hypot(ux, uy),
      Math.hypot(vx, vy)
    );

    // Remove the middle vertex only when the
    // two edges lie on the same line.
    if (Math.abs(ux * vy - uy * vx) <= 1e-9 * scale) {
      poly.splice(i, 1);

      // Recheck the polygon after removal.
      i = -1;
    }
  }

  return poly;
}

/**
 * Intersect a convex Voronoi cell with the city footprint.
 *
 * Invariants:
 * - Preserve the original cell winding.
 * - Preserve unchanged interior cell coordinates.
 * - Reject self-intersecting polygons.
 * - Densify only after clipping.
 * - Preserve mesh-compatible vertex normalisation.
 *
 * Return null when the intersection cannot be represented
 * as a valid single ward polygon.
 */
export function tryClipToFootprint(
  cellPoly,
  footprintPoly,
  params
) {
  if (!Array.isArray(cellPoly) || cellPoly.length < 3) {
    return null;
  }

  if (
    !Array.isArray(footprintPoly) ||
    footprintPoly.length < 3
  ) {
    return null;
  }

  // The second argument must be convex.
  // Voronoi cells satisfy this requirement.
  const clipped = removeClipSpurs(
    clipPolyConvex(footprintPoly, cellPoly)
  );

  if (
    clipped.length < 3 ||
    loopSelfIntersectionCount(clipped)
  ) {
    return null;
  }

  // Preserve the original Voronoi cell winding.
  const winding = Math.sign(signedArea(cellPoly));

  if (Math.sign(signedArea(clipped)) !== winding) {
    clipped.reverse();
  }

  // Preserve the original vertex order and coordinates
  // when clipping has left the cell unchanged.
  const first = clipped.findIndex(p =>
    Math.hypot(
      p.x - cellPoly[0].x,
      p.y - cellPoly[0].y
    ) <= 1e-9
  );

  const unchanged =
    first >= 0 &&
    clipped.length === cellPoly.length &&
    cellPoly.every((p, i) => {
      const q = clipped[(first + i) % clipped.length];

      return Math.hypot(
        p.x - q.x,
        p.y - q.y
      ) <= 1e-9;
    });

  // Maintain the existing routing mesh resolution.
  const limit = params?.wardClipMaxSegLen;

  const maxSegLen =
    Number.isFinite(limit) && limit > 0
      ? limit
      : 10;

  const dense = densifyPolyline(
    unchanged ? cellPoly : clipped,
    maxSegLen
  );

  const ring = normaliseWardBoundary(
    dropNearDuplicatePoints(dense, 1e-6),
    params?.meshEps
  );

  // Reject invalid geometry after normalisation.
  if (
    !ring ||
    Math.sign(signedArea(ring)) !== winding
  ) {
    return null;
  }

  if (loopSelfIntersectionCount(ring)) {
    return null;
  }

  return ring;
}
