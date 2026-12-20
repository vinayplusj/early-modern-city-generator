// docs/src/model/generate_helpers/composite_wall_builder.js
//
// Composite wall builder: splice bastion polygons into the curtain loop.
// Extracted from: docs/src/model/stages/110_warp_field.js
//

// ---------------- Composite wall builder (curtain + bastions) ----------------
// Build a single outer loop by splicing final bastion polygons into the final curtain loop.
// Assumes bastion point order [B0, S0, T, S1, B1].
// Deterministic; no polygon boolean ops.
import { dist2 } from "../../geom/primitives.js";
import {
  signedArea,
  segIntersect,
  pointOnSeg,
  pointInPolyOrOn,
} from "../../geom/poly.js";

import {
  loopMinMaxEdge,
  loopSelfIntersectionCount,
} from "../../geom/loop_metrics.js";

// Return nearest vertex index on a closed polyline (curtain) for point p.
// This assumes B0/B1 are already aligned very close to curtain vertices after warp.
function nearestVertexIndexOnClosed(poly, p) {
  if (!Array.isArray(poly) || poly.length < 3 || !p) return -1;
  let bestI = -1;
  let bestD2 = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const q = poly[i];
    if (!q || !Number.isFinite(q.x) || !Number.isFinite(q.y)) continue;
    const d2 = dist2(p, q);
    if (d2 < bestD2) {
      bestD2 = d2;
      bestI = i;
    }
  }
  return bestI;
}

// Circular forward arc from i0 to i1 inclusive on a closed polyline.
function circularArcInclusive(poly, i0, i1) {
  const n = poly.length;
  const out = [];
  if (n < 1 || i0 < 0 || i1 < 0) return out;

  let i = i0;
  for (let guard = 0; guard < n + 1; guard++) {
    out.push(poly[i]);
    if (i === i1) break;
    i = (i + 1) % n;
  }
  return out;
}

// Number of edges in forward circular walk i0 -> i1.
function circularEdgeCount(n, i0, i1) {
  if (n <= 0) return 0;
  return (i1 - i0 + n) % n;
}

const EPS = 1e-9;

const finite = p =>
  Number.isFinite(p?.x) &&
  Number.isFinite(p?.y);

function validLoop(p) {
  return (
    p.length >= 3 &&
    p.every(finite) &&
    new Set(p).size === p.length &&
    Number.isFinite(signedArea(p)) &&
    signedArea(p) > EPS &&
    loopMinMaxEdge(p).minEdgeLen > EPS &&
    loopSelfIntersectionCount(p) === 0
  );
}

function convex5(b) {
  return b.every((a, i) => {
    const p = b[(i + 1) % 5];
    const q = b[(i + 2) % 5];

    return (
      (p.x - a.x) * (q.y - p.y) -
      (p.y - a.y) * (q.x - p.x)
    ) > EPS;
  });
}
function hitsCurtain(b, r) {
  for (let k = 0; k < 4; k++) {
    const a = b[k];
    const z = b[k + 1];

    for (let j = 0; j < r.length; j++) {
      const p = r[j];
      const q = r[(j + 1) % r.length];

      if (!segIntersect(a, z, p, q)) {
        continue;
      }

      const joint =
        k === 0 ? a :
        k === 3 ? z :
        null;

      // Only the two declared attachment
      // vertices may touch the curtain.

      if (joint !== p && joint !== q) {
        return true;
      }

      // Reject overlapping or backtracking
      // segments at a shared attachment.

      if (
        pointOnSeg(
          joint === p ? q : p,
          a, z, EPS
        ) ||
        pointOnSeg(
          joint === a ? z : a,
          p, q, EPS
        )
      ) {
        return true;
      }
    }
  }

  return false;
}

function chainsMeet(a, b) {
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      if (
        segIntersect(
          a[i],
          a[i + 1],
          b[j],
          b[j + 1]
        )
      ) {
        return true;
      }
    }
  }

  return false;
}

export function planCompositeWall(
  curtain,
  polys,
  minGap = 3
) {
  const r = Array.from(curtain ?? []);

  // Accept an explicitly closed input ring.

  if (
    r.length > 1 &&
    finite(r[0]) &&
    finite(r.at(-1)) &&
    dist2(r[0], r.at(-1)) === 0
  ) {
    r.pop();
  }

  if (!validLoop(r)) {
    throw new Error(
      "[Warp110] Invalid curtain"
    );
  }

  const n = r.length;

  const gap = Number.isFinite(minGap)
    ? Math.min(
        n,
        Math.max(0, Math.trunc(minGap))
      )
    : 3;

  const candidates = [];
  const kept = [];
  const rejected = [];

  const blocked = new Set();
  const replace = new Map();

  // Resolve candidate attachments.

  for (const [bi, p] of (polys ?? []).entries()) {
    if (
      !Array.isArray(p) ||
      p.length !== 5 ||
      !Array.from(p).every(finite)
    ) {
      rejected.push({
        bi,
        reason: "invalid_points",
      });

      continue;
    }

    const u = nearestVertexIndexOnClosed(
      r,
      p[0]
    );

    const v = nearestVertexIndexOnClosed(
      r,
      p[4]
    );

    if (u === v || u < 0 || v < 0) {
      rejected.push({
        bi,
        reason: "invalid_attachments",
      });

      continue;
    }

    // Follow the shorter curtain interval.

    const reverse =
      circularEdgeCount(n, u, v) > n / 2;

    const [s, e] = reverse
      ? [v, u]
      : [u, v];

    const b = reverse
      ? p.slice().reverse()
      : p.slice();

    // Use exact curtain vertex references.

    b[0] = r[s];
    b[4] = r[e];

    candidates.push({
      bi,
      s,
      e,
      b,
      span: circularEdgeCount(n, s, e),
      area: Math.abs(signedArea(p)),
    });
  }

  // Deterministic candidate priority.

  candidates.sort((a, b) =>
    b.area - a.area ||
    b.span - a.span ||
    a.bi - b.bi
  );

  // Validate before reserving curtain space.

  for (const c of candidates) {
    const {
      bi,
      s,
      e,
      b,
      span,
    } = c;

    const arc = circularArcInclusive(
      r,
      s,
      e
    );

    let reason;

    if (arc.some(p => blocked.has(p))) {
      reason = "interval_gap";
    }

    else if (
      !validLoop(b) ||
      !convex5(b)
    ) {
      reason = "invalid_pentagon";
    }

    else if (hitsCurtain(b, r)) {
      reason = "curtain_contact";
    }

    else if (
      pointInPolyOrOn(b[2], r, EPS) ||

      signedArea([
        ...b,
        ...arc.slice(1, -1).reverse(),
      ]) <= EPS
    ) {
      reason = "inward";
    }

    else if (
      kept.some(k => chainsMeet(b, k.b))
    ) {
      reason = "chain_contact";
    }

    if (reason) {
      rejected.push({ bi, reason });
      continue;
    }

    kept.push(c);

    // Reserve the accepted interval and gap.

    for (
      let j = -gap;
      j <= span + gap;
      j++
    ) {
      blocked.add(r[(s + j + n) % n]);
    }

    // Replace the starting vertex with
    // B0, S0, T, S1.

    replace.set(s, b.slice(0, 4));

    // Remove interior curtain vertices.
    // Retain the ending attachment B1.

    for (let j = 1; j < span; j++) {
      replace.set((s + j) % n, []);
    }
  }

  // Visit every original curtain index once.

  const wall = r.flatMap(
    (p, i) => replace.get(i) ?? [p]
  );

  // Permanent composite wall invariants.

  if (
    !validLoop(wall) ||
    signedArea(wall) < signedArea(r) ||
    !r.every(p =>
      pointInPolyOrOn(p, wall, EPS)
    )
  ) {
    throw new Error(
      "[Warp110] Composite failed geometry checks"
    );
  }

  // Restore original candidate order.

  kept.sort((a, b) => a.bi - b.bi);

  const accepted = kept.map(
    ({ bi, s, e }) => ({
      bi,
      iStart: s,
      iEnd: e,
    })
  );

  const audit = {
    version: 1,
    ok: true,

    inputCount: polys?.length ?? 0,

    gap,
    accepted,
    rejected,

    curtainArea: signedArea(r),
    wallArea: signedArea(wall),
  };

  return {
    wall,
    bastions: kept.map(k => k.b),
    audit,
  };
}

export function buildCompositeWallFromCurtainAndBastions(
  curtain,
  polys
) {
  return planCompositeWall(
    curtain,
    polys,
    0
  ).wall;
}
