// docs/src/model/stages/110_warp_field.js
//
// Stage 110: Warp field (FortWarp) + bastion polygon warping.

import {
  runFortWarpAudits,
} from "../debug/fortwarp_audit.js";

import {
  buildFinalCurtain,
  rebindWarpWallToFinalCurtain,
  buildCurtainMinField,
} from "../generate_helpers/curtain_post_clamp.js";

import {
  buildBastionHull,
} from "../generate_helpers/bastion_geom.js";

import {
  fitsInsideHull,
} from "../../geom/poly.js";

import {
  applyWarpfieldDrawHints,
} from "../../render/stages/warpfield_draw_hints.js";

import {
  auditWallDeterministicOutsideInnerHull,
} from "../debug/warpfield_wall_audit.js";

import {
  buildFortWarpFields,
  deriveBastionPlacementFromCurtain,
  prepareBastionCandidates,
  resolveCompositeWallForDraw,
  buildStage110Return,
} from "../generate_helpers/warpfield_pipeline.js";
import {
  planGates,
} from "../generate_helpers/snap.js";

/**
 * @param {object} args
 * @returns {object}
 *  {
 *    warpWall: object|null,
 *    warpOutworks: object|null,
 *    wallForDraw: Array<{x:number,y:number}>|null,
 *    wallCurtainForDraw: Array<{x:number,y:number}>|null,
 *    drawPlainCurtain: boolean,
 *    bastionPolysWarpedSafe: Array<Array<{x:number,y:number}>>|null,
 *    bastionHullWarpedSafe: Array<{x:number,y:number}>|null
 *  }
 */
export function runWarpFieldStage({
  ctx,
  cx,
  cy,

  wallFinal,
  wallBase,

	innerHull,
	outerHullLoop,
	districts,

  bastionsForWarp,
  bastionPolys,
  warpFortParams,
  warpDebugEnabled,
	naturalGatePlanner = null,
}) {

  if (naturalGatePlanner) {
    if (!ctx.state.split?.naturalPreWarpAudit?.ok) {
      throw Error("[110] Natural water and mesh must pass before warp");
    }
  } else if (ctx.state?.routingMesh?.waterAudit?.ok !== true) {
    throw new Error("[110] The indexed water audit must pass before fortress warp");
  }	
  // Keep behaviour: generator stores warp config on ctx.params.warpFort.
  ctx.params.warpFort = warpFortParams;
  const bastionSoft = (ctx.params && ctx.params.bastionSoft) ? ctx.params.bastionSoft : null;
  const targetN = bastionSoft && Number.isFinite(bastionSoft.targetN) ? Math.max(0, bastionSoft.targetN | 0) : null;
  
  // Use actual warped bastion count (not ctx.params.bastions).
  const bastionN0 = Array.isArray(bastionsForWarp) ? bastionsForWarp.length : 0;
  const polyN0 = Array.isArray(bastionPolys) ? bastionPolys.length : 0;
  
  // Desired count is driven by targetN (density), even if upstream provides zero bastions.
  const bastionNDesired =
    (targetN != null) ? Math.max(0, targetN | 0) : Math.min(bastionN0, polyN0);
  
  // We still keep “used” slices from upstream if they exist, but they are no longer the source of truth.
  const bastionsForWarpUsed = Array.isArray(bastionsForWarp)
    ? bastionsForWarp.slice(0, bastionNDesired)
    : bastionsForWarp;
  
  // Extra inset (map units) to keep warped bastions further inside the outer hull.
  // Deterministic: purely parameter-driven.
  // Default chosen to be visibly effective without crushing geometry.
  const bastionOuterInset =
    (ctx.params && ctx.params.warpFort && Number.isFinite(ctx.params.warpFort.bastionOuterInset))
      ? Math.max(0, ctx.params.warpFort.bastionOuterInset)
      : 4;  
  
	const {
	  warpWall,
	  warpOutworks,
	  wallBaseDense,
	  curtainVertexN,
	} = buildFortWarpFields({
	  cx,
	  cy,
	
	  wallBase,
	  wallFinal,
	
	  innerHull,
	  outerHullLoop,
	
	  districts,
	
	  bastions: bastionsForWarpUsed,
	
	  params: warpFortParams,
	});
	
  const reinsertBudget = bastionSoft && Number.isFinite(bastionSoft.reinsertBudget) ? Math.max(0, bastionSoft.reinsertBudget | 0) : 0;
  const minFinalRatio = bastionSoft && Number.isFinite(bastionSoft.minFinalRatio) ? Math.max(0, Math.min(1, bastionSoft.minFinalRatio)) : 1.0;

    if (warpOutworks) {
      warpOutworks.bastionSoft = {
        targetN,
        reinsertBudget,
        minFinalRatio,
        inputCount: bastionN0,
        usedCount: bastionNDesired,
      };
    }  
  applyWarpfieldDrawHints({ warpWall, warpOutworks });

	const centrePt = {
	  x: cx,
	  y: cy,
	};
	
	if (warpOutworks) {
	  warpOutworks.bastionsBuiltFromMaxima = false;
	}
	
	const {
	  wallCurtainForDraw,
	  bandAudit,
	  wantCCW,
	} = buildFinalCurtain({
	  ctx,
	  centre: centrePt,
	  warpWall,
	  wallBaseDense,
	  curtainVertexN,
	  innerHull,
	  outerHullLoop,
	});
	
	const {
	  bastionPlacement,
	} = deriveBastionPlacementFromCurtain({
	  ctx,
	  wallCurtainForDraw,
	  outerHullLoop,
	  centrePt,
	  cx,
	  cy,
	  warpFortParams,
	  warpOutworks,
	  targetN,
	  warpDebugEnabled,
	});
  // sync helper mutates warpWall in place so downstream attachments follow the final curtain.
  rebindWarpWallToFinalCurtain({
    warpWall,
    wallBaseDense,
    wallCurtainForDraw,
    cx,
    cy,
    warpDebugEnabled,
  });

	const margin =
	  Number.isFinite(
	    warpOutworks?.clampMaxMargin
	  )
	    ? warpOutworks.clampMaxMargin
	    : 10;
	
	let fromMaxima = false;
	
	function buildOriginal() {
	  const curtainMinField =
	    buildCurtainMinField({
	      warpOutworks,
	      wallCurtainForDraw,
	      cx,
	      cy,
	    });
	
	  const result = prepareBastionCandidates({
	    ctx,
	    warpWall,
	    warpOutworks,
	    centrePt,
	    wallCurtainForDraw,
	    curtainMinField,
	    outerHullLoop,
	    bastionPolys,
	    bastionNDesired,
	    bastionPlacement,
	    bastionOuterInset,
	    margin,
	    wantCCW,
	    warpDebugEnabled,
	  });
	
	  fromMaxima =
	    result.bastionsBuiltFromMaxima;
	
	  return result.candidates;
	}
  // Resolve final attachment geometry before
  // computing dependent fortification outputs.
	ctx.state.gatePlan = (naturalGatePlanner ?? planGates)(
	  ctx,
	  wallCurtainForDraw
	);
	const {
    compositeWall,
    wallForDraw,
    bastionPolysForComposite,
    audit,
	} = resolveCompositeWallForDraw({
	  ctx,
	
	densityOptions: {
	  reserved: ctx.state.gatePlan.reserved,	
	  approaches: ctx.state.gatePlan.approaches,	
	  hull: outerHullLoop,	
	  placement: bastionPlacement,	
	    soft: {
	      targetN: bastionNDesired,
	      reinsertBudget,
	      minFinalRatio,
	    },
	
	    inset: margin + bastionOuterInset,
	  },
	
		warpDebugEnabled,
		wallCurtainForDraw,
		buildOriginal,
		cx,
	});

  // Publish only accepted, snapped polygons.

	const bastionPolysWarpedSafe =
	  bastionPolysForComposite;

  // Preserve deterministic provenance.

  // Complete composite wall containment.

  const innerInWall = fitsInsideHull(
    innerHull,
    wallForDraw
  );

  const wallInOuter = fitsInsideHull(
    wallForDraw,
    outerHullLoop
  );

  if (!innerInWall || !wallInOuter) {
    throw new Error(
      "[Warp110] Composite wall outside fortification band"
    );
  }

  warpWall.bandAudit = {
    ...bandAudit,

    innerInWall,
    wallInOuter,

    ok: true,
  };

  warpWall.compositeAudit = audit;

  if (warpOutworks && bastionPlacement) {
    warpOutworks.bastionsBuiltFromMaxima =
      audit.density.source === "original" &&
      fromMaxima;

    warpOutworks.bastionsBuiltCount =
      audit.inputCount;

    bastionPlacement.final = {
      candidates: audit.inputCount,

      finalCount:
        bastionPolysWarpedSafe.length,

      ...audit.density,
    };
  }

  const bastionHullWarpedSafe =
    buildBastionHull(bastionPolysWarpedSafe);

  runFortWarpAudits({
    warpDebugEnabled,
    auditWallDeterministicOutsideInnerHull,
    wallCurtainForDraw,
    innerHull,
    cx,
    cy,
    warpWall,
    bastionPolysWarpedSafe,
    warpOutworks,
    outerHullLoop,
    bastionPlacement,
  });

  return buildStage110Return({
    warpWall,
    warpOutworks,
    wallForDraw,
    wallCurtainForDraw,
    compositeWall,
    bastionPolysWarpedSafe,
    bastionHullWarpedSafe,
  });
}
