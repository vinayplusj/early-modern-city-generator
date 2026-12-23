// docs/src/model/stages/120_warp_dependent_fort_geometry.js
//
// Stage 120: Warp-dependent fort geometry (moatworks + rings) and gate snapping.
// Extracted from generate.js without functional changes.

import { offsetRadial } from "../../geom/offset.js";
import { resampleClosedPolyline } from "../generate_helpers/warp_stage.js";
import { buildGatePortals } from "../mesh/city_mesh/build_gate_portals.js";
import { buildBoundaryExits } from "../boundary/build_boundary_exits.js";
import { buildGateAuthority } from "../gates/gate_authority.js";
// Stage 111 and Stage 120 share the same moat geometry.

export function buildMoatworks({
  ctx,
  cx,
  cy,
}) {
  const warpWall = ctx.state.warp.warpWall;

  const wallR = ctx.state.fortifications.wallR;

  const fortR = (
    warpWall &&
    warpWall.params &&
    Number.isFinite(warpWall.params.bandOuter)
  )
    ? warpWall.params.bandOuter
    : wallR;

  const ditchWidth = fortR * 0.035;

  const glacisWidth = fortR * 0.08;

  const wallForMoatworksRaw =
    ctx.state.warp.wallForDraw;

  if (
    !warpWall?.compositeAudit?.ok ||
    !Array.isArray(wallForMoatworksRaw) ||
    wallForMoatworksRaw.length < 3
  ) {
    throw new Error(
      "[Warp120] Missing validated wall"
    );
  }

  const moatN =
    Number.isFinite(
      ctx?.params?.warpFort?.moatVertexN
    )
      ? Math.max(
          120,
          ctx.params.warpFort.moatVertexN | 0
        )
      : 360;

  const wallForMoatworks =
    (
      Array.isArray(wallForMoatworksRaw) &&
      wallForMoatworksRaw.length >= 3
    )
      ? resampleClosedPolyline(
          wallForMoatworksRaw,
          moatN
        )
      : wallForMoatworksRaw;

  // Measure the ditch from the visible wall edge.

  const skin =
    (warpWall.drawComposite?.width ?? 6) / 2;

  const ditchOuter = offsetRadial(
    wallForMoatworks,
    cx,
    cy,
    skin + ditchWidth
  );

  const ditchInner = offsetRadial(
    wallForMoatworks,
    cx,
    cy,
    skin + ditchWidth * 0.35
  );

  const glacisOuter = offsetRadial(
    wallForMoatworks,
    cx,
    cy,
    skin + ditchWidth + glacisWidth
  );

  return {
    fortR,
    ditchWidth,
    glacisWidth,
    ditchOuter,
    ditchInner,
    glacisOuter,
    wallForMoatworks,
  };
}
/**
 * @param {object} args
 * @returns {object}
 * {
 *   fortR,
 *   ditchWidth,
 *   glacisWidth,
 *   wallBaseForDraw,
 *   ditchOuter,
 *   ditchInner,
 *   glacisOuter,
 *   ring,
 *   ring2,
 *   wallForGateSnap,
 *   gatesWarped,
 *   primaryGateWarped
 * }
 */
export function runWarpDependentFortGeometryStage({
  ctx,
  cx,
  cy,
  wallR,
  wallBase,
  wallWarped,
  warpWall,
  gates,
  primaryGate,
}) {
  const {
    fortR,
    ditchWidth,
    glacisWidth,
    ditchOuter,
    ditchInner,
    glacisOuter,
    wallForMoatworks,
  } = ctx.state.moatworks ??
    buildMoatworks({ ctx, cx, cy });
  ctx.params.minWallClear = ditchWidth * 1.25;

  // Curtain wall (pre-bastion) is wallWarped.
  // Composite wall (with bastions) is ctx.state.warp.wallForDraw when Stage 110 built it.
  const wallCurtainForDraw = (Array.isArray(wallWarped) && wallWarped.length >= 3)
    ? wallWarped
    : wallBase;
  
  // Rings are also fort geometry; keep them consistent with the visible wall trace.
  // If this causes artefacts, switch these two back to wallCurtainForDraw.
  const ring = offsetRadial(wallForMoatworks, cx, cy, -fortR * 0.06);
  const ring2 = offsetRadial(wallForMoatworks, cx, cy, -fortR * 0.13);
  
  // Preserve for return payload naming
  const wallBaseForDraw = wallCurtainForDraw;

  const wallForGateSnap = wallCurtainForDraw;
  
  const {
    gates: gatesWarped,
    primary: primaryGateWarped,
  } = ctx.state.gatePlan;

  const fortGeometryWarped = {
    fortR,
    ditchWidth,
    glacisWidth,
    wallBaseForDraw,
    ditchOuter,
    ditchInner,
    glacisOuter,
    ring,
    ring2,
    wallForGateSnap,
    gatesWarped,
    primaryGateWarped,
  };

  const rings = { ring, ring2 };

  if (!ctx?.state?.routingMesh?.cityMesh || !ctx?.state?.routingMesh?.boundaryBinding) {
    throw new Error("[EMCG] Stage 120 requires routingMesh.cityMesh and routingMesh.boundaryBinding (Stage 70 output).");
  }

  const gatePortals = buildGatePortals({
    cityMesh: ctx.state.routingMesh.cityMesh,
    boundaryBinding: ctx.state.routingMesh.boundaryBinding,
    gates: gatesWarped,
  });
  if (!Array.isArray(gatePortals)) {
    throw new Error("[EMCG] Stage 120 produced invalid gatePortals (expected array).");
  }
  if (gatePortals.length !== gatesWarped.length) {
    throw new Error("[EMCG] Stage 120 gatePortals length mismatch with gatesWarped.");
  }

  const outerBoundary = ctx?.state?.outerBoundary;
  if (!Array.isArray(outerBoundary) || outerBoundary.length < 3) {
    throw new Error("[EMCG] Stage 120 requires ctx.state.outerBoundary (Stage 30 output) for boundaryExits.");
  }

  const boundaryExits = buildBoundaryExits({
    outerBoundary,
    centre: ctx?.state?.fortifications?.centre || { x: cx, y: cy },
    gates: gatesWarped,
    gatePortals,
  });
  if (!Array.isArray(boundaryExits)) {
    throw new Error("[EMCG] Stage 120 produced invalid boundaryExits (expected array).");
  }
  if (boundaryExits.length !== gatesWarped.length) {
    throw new Error("[EMCG] Stage 120 boundaryExits length mismatch with gatesWarped.");
  }
  const gateAuthority = buildGateAuthority({
    gates: gatesWarped,
    primaryGate: primaryGateWarped,
    wallForGateSnap,
    gatePortals,
    boundaryExits,
    centre: ctx?.state?.fortifications?.centre || { x: cx, y: cy },
    wallTolerance: 1e-6,
  });

  if (!gateAuthority || gateAuthority.kind !== "gateAuthority") {
    throw new Error("[EMCG] Stage 120 produced invalid gateAuthority.");
  }
  if (!Array.isArray(gateAuthority.gates)) {
    throw new Error("[EMCG] Stage 120 gateAuthority.gates must be an array.");
  }
  if (gateAuthority.gates.length !== gatesWarped.length) {
    throw new Error("[EMCG] Stage 120 gateAuthority length mismatch with gatesWarped.");
  }
  if (ctx?.state) {
    ctx.state.rings = rings;
    ctx.primaryGate =
      ctx.state.primaryGate =
        primaryGateWarped;
    
    ctx.state.newTown.primaryGate =
      primaryGateWarped;
    
    if (ctx.state.newTown.newTown) {
      ctx.state.newTown.newTown.gate =
        primaryGateWarped;
    }
    if (ctx.state.anchors) {
      ctx.state.anchors.gates = gatesWarped;
      ctx.state.anchors.primaryGate = primaryGateWarped;
    }
    if (ctx.state.routingMesh) {
      ctx.state.routingMesh.gatePortals = gatePortals;
    }
    ctx.state.gatePortals = gatePortals;
    ctx.state.boundaryExits = boundaryExits;
    ctx.state.gateAuthority = gateAuthority;
  }
  fortGeometryWarped.gateAuthority = gateAuthority;
  return fortGeometryWarped;
}
