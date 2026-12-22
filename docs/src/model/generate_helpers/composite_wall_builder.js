// docs/src/model/generate_helpers/composite_wall_builder.js
//
// Composite wall builder: splice bastion polygons into the curtain loop.
// Extracted from: docs/src/model/stages/110_warp_field.js
//

// ---------------- Composite wall builder (curtain + bastions) ----------------
// Build a single outer loop by splicing final bastion polygons into the final curtain loop.
// Assumes bastion point order [B0, S0, T, S1, B1].
// Deterministic; no polygon boolean ops.
import {
  dist,
  dist2,
} from "../../geom/primitives.js";

import {
  circDist,
} from "./warpfield_slots.js";

import {
  fitBastionToInterval,
} from "./bastion_builder.js";

import {
  fitsInsideHull,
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
function hitsApproach(b, approaches = []) {
  return approaches.some(([a, z]) =>
    b.some((p, i) =>
      segIntersect(
        a,
        z,
        p,
        b[(i + 1) % b.length]
      )
    )
  );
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
  return composeWall(
    prepareCurtain(curtain, minGap),
    polys
  );
}

function prepareCurtain(
  curtain,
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
  return { r, n, gap };  
}

function composeWall(
    {
      r,
      n,
      gap,
      reserved = new Set(),
      approaches,
    },
    polys
  ) {
  const candidates = [];
  const kept = [];
  const rejected = [];

  const blocked = new Set(reserved);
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

    else if (
        hitsCurtain(b, r) ||
        hitsApproach(b, approaches)
      ) {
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

export function planBastionLayout(
  curtain,
  original,
  gap,
  options
) {
  const {
    hull,
    placement,
    soft,
    inset,
  } = options;

  const targetN = soft.targetN;

  const prepared = prepareCurtain(
    curtain,
    gap
  );
  prepared.reserved = options.reserved;
  prepared.approaches = options.approaches;
  const {
    r,
    n,
    gap: pad,
  } = prepared;

  // A layout requires a valid placement
  // profile and outer hull.

  if (
    !targetN ||
    !placement ||
    !Array.isArray(hull) ||
    hull.length < 3
  ) {
    const plain = composeWall(
      prepared,
      []
    );

    plain.audit.density = {
      targetN,
      shortfall: targetN,
      source: "curtain",
      originalEvaluated: false,
      originalCount: null,
      originalInputCount: null,
      originalRejected: null,
      clearanceFailures: null,
      reason: targetN
        ? "missing_placement_or_hull"
        : "zero_target",
    };

    return plain;
  }

  const reserve = Math.max(
    inset,
    placement.bastionOuterClearance
  );

  // Cumulative arc length.

  const s = [0];

  for (let i = 0; i < n; i++) {
    s.push(
      s[i] + dist(
        r[i],
        r[(i + 1) % n]
      )
    );
  }

  const L = s[n];
  const pitch = L / targetN;
  function indexAt(x) {
    x = ((x % L) + L) % L;

    let i = 0;

    while (
      i < n &&
      s[i + 1] <= x
    ) {
      i++;
    }

    return (
      x - s[i] <= s[i + 1] - x
        ? i
        : i + 1
    ) % n;
  }

  let best = null;
  let chosen = null;
  
  const limit =
    1 + Math.max(
      0,
      soft.reinsertBudget | 0
    );
  let trials = 0;
  for (let t = 0; t < limit; t++) {
    if (best?.bastions.length === targetN) {
      break;
    }

    trials++;

    const polys = [];
    const slots = [];
    const unfilled = [];

    const used = new Set(prepared.reserved);

    for (let j = 0; j < targetN; j++) {
      const centre =
        (j + 0.5 + t / limit) * pitch;

      const failed = new Set();
      const before = polys.length;

      // Prefer wider bastions.

      fit:
      for (
        const fraction of [0.60, 0.45, 0.30, 0.24]
      ) {
        for (
          const shift of (
            fraction === 0.24
              ? [0, -0.125, 0.125, -0.25, 0.25]
              : [0, -0.125, 0.125]
          )
        ) {
          const c = centre + shift * pitch;

          const i = indexAt(
            c - pitch * fraction / 2
          );

          const k = indexAt(
            c + pitch * fraction / 2
          );

          const span = circularEdgeCount(
            n,
            i,
            k
          );

          const pos = (
            s[i] +
            ((s[k] - s[i] + L) % L) / 2
          ) % L;

          // Check interval availability
          // before building the polygon.

          if (
            !span ||
            span > n / 2 ||

            circularArcInclusive(
              r, i, k
            ).some(v => used.has(v)) ||

            slots.some(q =>
              circDist(q.pos, pos, L) <
              placement.minSpacing
            )
          ) {
            failed.add("spacing");
            continue;
          }

          const p = fitBastionToInterval(
            r[i],
            r[k],
            pitch,
            hull,
            reserve
          );

          if (!p) {
            failed.add("width_or_clearance");
            continue;
          }

          // Preserve 4.9A intersection rules.

          if (
            hitsCurtain(p, r) ||
          
            hitsApproach(
              p,
              prepared.approaches
            ) ||
          
            polys.some(
              b => chainsMeet(b, p)
            )
          ) {
            failed.add("contact");
            continue;
          }

          // Reserve the interval only after
          // the candidate has passed validation.

          for (
            let x = -pad;
            x <= span + pad;
            x++
          ) {
            used.add(r[(i + x + n) % n]);
          }

          polys.push(p);

          slots.push({
            sector: j,
            pos,
            fraction,
            shift,
          });

          break fit;
        }
      }

      if (polys.length === before) {
        unfilled.push({
          sector: j,
          reasons: [...failed],
        });
      }
    }

    // Run the complete 4.9A validation.
    const trial = composeWall(
      prepared,
      polys
    );

    if (
      !best ||
      trial.bastions.length >
        best.bastions.length
    ) {
      best = trial;

      chosen = {
        source: "sectors",
        phase: t / limit,
        slots,
        unfilled,
      };
    }
  }  

let base = null;
let clearanceFailures = null;

if (best.bastions.length < targetN) {
  const polys =
    typeof original === "function"
      ? original()
      : original;

  base = composeWall(
    prepared,
    polys
  );

  clearanceFailures = [];

  base.bastions.forEach((b, j) => {
    if (!fitsInsideHull(b, hull, reserve)) {
      clearanceFailures.push(
        base.audit.accepted[j].bi
      );
    }
  });

  if (
    clearanceFailures.length === 0 &&
    base.bastions.length > 0 &&
    base.bastions.length >=
      best.bastions.length &&
    base.bastions.length <= targetN
  ) {
    best = base;

    chosen = {
      source: "original",
    };
  }
}  
    const minimumN = Math.ceil(
    targetN * (soft.minFinalRatio ?? 1)
  );

  best.audit.density = {
    ...chosen,

    targetN,
    minimumN,
    trials,
    pitch,
    reserve,

    originalEvaluated:
      base !== null,
    
    originalCount:
      base?.bastions.length ?? null,
    
    originalInputCount:
      base?.audit.inputCount ?? null,
    
    originalRejected:
      base?.audit.rejected ?? null,
    
    clearanceFailures,
    shortfall:
      targetN - best.bastions.length,

    reason:
      best.bastions.length === targetN
        ? null
        : "no_full_layout_within_budget",

    metMinimum:
      best.bastions.length >= minimumN,

    curtainInsideHull:
      fitsInsideHull(r, hull),

    wallInsideHull:
      fitsInsideHull(best.wall, hull),
  };

  return best;
}
