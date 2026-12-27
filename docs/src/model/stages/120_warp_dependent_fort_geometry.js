// docs/src/model/stages/120_warp_dependent_fort_geometry.js
//
// Stage 120: Warp-dependent fort geometry (moatworks + rings) and gate snapping.
// Extracted from generate.js without functional changes.

import { offsetRadial } from "../../geom/offset.js";
import { resampleClosedPolyline } from "../generate_helpers/warp_stage.js";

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
