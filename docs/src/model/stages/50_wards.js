// docs/src/model/stages/50_wards.js
//
// Reduce initial density while preserving fixed growth seeds.

import { rngFork } from "../rng/rng_fork.js";
import { buildWardsVoronoi, buildWardSeedsSpiral } from "../wards/wards_voronoi.js";
import { assignWardRoles } from "../wards/ward_roles.js";

const DEFAULT_WARDS_PARAMS = Object.freeze({
  // Spiral seeds (core density).
  seedCount: 20,

  spiralScale: 0,           // filled at runtime from baseR
  jitterRadius: 0,          // filled at runtime from baseR
  jitterAngle: 0.25,
  bboxPadding: 0,           // filled at runtime from baseR
  clipToFootprint: true,

  // Boundary ring seeds.
  // Reduced so boundary wards become larger (lower edge seed density).
  boundarySeedCount: 8,

  boundaryInset: 0,         // filled at runtime from baseR
});

/**
 * @param {object} args
 * @returns {object} { wardSeeds, wardsWithRoles, wardRoleIndices, fortHulls }
 */
function computeDynamicInnerCount(seed) {
  const seedInt = Math.trunc(Number.isFinite(seed) ? seed : 0);

  // Normalise JS remainder into [0, 2] even for negative seeds.
  const rem = ((seedInt % 3) + 3) % 3;

  // Final range: 1, 2, 3
  return 1 + rem;
}

// Prepare the exact same three candidate site sets without building cells.
export function prepareInnerWardSeeds({ seed, cx, cy, baseR }) {
  const centre = { x: cx, y: cy };
  const r = baseR * 1.5;
  const footprintPoly = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y]) =>
    ({ x: cx + r*x, y: cy + r*y }));
  const candidates = [40, 56, 72].map(seedCount => {
    const params = {
      ...DEFAULT_WARDS_PARAMS, seedCount, boundarySeedCount: 0,
      spiralScale: baseR * 0.12, jitterRadius: baseR * 0.03,
      bboxPadding: baseR
    };
    const sites = buildWardSeedsSpiral({
      rng: rngFork(seed, "stage:innerWards"), centre, footprintPoly, params
    });
    return { params, sites };
  });
  return { seed, cx, cy, baseR, centre, r, footprintPoly, candidates };
}

export function runInnerWardsStage({ seed, cx, cy, baseR, prepared }) {
  const plan = prepared ?? prepareInnerWardSeeds({ seed, cx, cy, baseR });
  if (plan.seed !== seed || plan.cx !== cx || plan.cy !== cy || plan.baseR !== baseR) {
    throw new Error("Prepared Inner City seeds do not match the frame");
  }
  const { centre, r, footprintPoly, candidates } = plan;
  for (const { params, sites } of candidates) {
    const { wards, meshEps } = buildWardsVoronoi({
      fixedSeeds: sites, centre, footprintPoly, params
    });
    const result = assignWardRoles({
      wards, centre, meshEps,
      params: { innerCount: computeDynamicInnerCount(seed) }
    });
    const cells = result.wards;
    const touchesBox = cells.some(w => w.poly.some(p =>
      Math.max(Math.abs(p.x-cx), Math.abs(p.y-cy)) >= r - 2*meshEps));
    if (touchesBox) continue;
    return {
      wardSeeds: cells.map(w => w.seed), wardsWithRoles: cells,
      wardRoleIndices: result.indices, fortHulls: result.fortHulls, meshEps
    };
  }
  throw new Error("Protected wards touch the construction box");
}
