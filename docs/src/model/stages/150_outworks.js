// docs/src/model/stages/150_outworks.js
//
// Stage 150: Outworks (ravelins).
// Extracted from generate.js without functional changes.

import { makeRavelin } from "../features.js";
import { clampPolylineRadial } from "../generate_helpers/warp_stage.js";
import { auditRadialClamp } from "../debug/fortwarp_audit.js";
import {
  areaAbs,
  pointInPolyOrOn,
  polyIntersectsPoly,
  segIntersect,
} from "../../geom/poly.js";

/**
 * @param {object} args
 * @returns {Array<Array<{x:number,y:number}>>} ravelins
 */
export function runOutworksStage({
  paths,
  gatesWarped,
  primaryGateWarped,
  cx,
  cy,
  fortR,
  ditchWidth,
  glacisWidth,
  newTown,
  bastionCount,
  bastionPolysWarpedSafe,
  wallForOutworks,
  warpOutworks,
  warpDebugEnabled,
}) {
  if (!Array.isArray(bastionPolysWarpedSafe)) {
    throw new Error("[EMCG] Stage 150 requires bastionPolysWarpedSafe (Stage 110 output).");
  }
  if (!Array.isArray(wallForOutworks) || wallForOutworks.length < 3) {
    throw new Error("[EMCG] Stage 150 requires wallForOutworks polyline (Stage 110 output).");
  }

  const ravelins = [];
  
  function fit(rv) {
    if (
      !warpOutworks?.minField &&
      !warpOutworks?.maxField
    ) {
      return rv;
    }
  
    return clampPolylineRadial(
      rv,
  
      { x: cx, y: cy },
  
      warpOutworks.minField,
  
      warpOutworks.maxField,
  
      warpOutworks.clampMinMargin,
  
      warpOutworks.clampMaxMargin
    );
  }
  
  function obstructs(rv) {
    return (
      areaAbs(rv) <= 1e-6 ||
  
      ravelins.some(
        q => polyIntersectsPoly(q, rv)
      ) ||
  
      paths.some(line =>
        line.some((p, k) =>
          pointInPolyOrOn(p, rv) ||
  
          (
            k > 0 &&
  
            rv.some((a, i) =>
              segIntersect(
                line[k - 1],
                p,
                a,
                rv[(i + 1) % rv.length]
              )
            )
          )
        )
      )
    );
  }
  
  for (const gate of gatesWarped) {
    if (
      gate.idx === primaryGateWarped.idx
    ) continue;
  
    const rv = makeRavelin(
      gate,
      cx,
      cy,
      fortR,
      ditchWidth,
      glacisWidth,
  
      newTown?.poly,
  
      bastionCount,
  
      bastionPolysWarpedSafe,
  
      wallForOutworks,
  
      fit,
  
      obstructs
    );
  
    if (rv) {
      ravelins.push(rv);
    }
  }

  if (warpDebugEnabled) {
    auditRadialClamp({
      name: "RAVELINS",
      polys: ravelins,
      minField: warpOutworks?.minField,
      maxField: warpOutworks?.maxField,
      cx,
      cy,
      minMargin: warpOutworks?.clampMinMargin,
      maxMargin: warpOutworks?.clampMaxMargin,
      debugEnabled: true,
    });
  }

  return ravelins;
}
