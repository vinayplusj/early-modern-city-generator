// docs/src/render/stages/landmarks.js

import { pointInPolyOrOn } from "../../geom/poly.js";
import { drawCircle } from "../helpers/draw.js";
import { isPoint } from "../../geom/primitives.js";

export function drawLandmarksAndCentre(ctx, {
  wallBase,
  outerBoundary,
  squareR,
  anchors,
  site,
}) {

  // Docks (only when enabled by UI: site.hasDock)
  const dockEnabled = Boolean(site && site.hasDock);
  const docks = anchors?.docks || null;

  const pad = 8;

  const dockVisible =
    dockEnabled &&
    isPoint(docks) &&
    (!outerBoundary || outerBoundary.length < 3 || pointInPolyOrOn(docks, outerBoundary, 1e-6));

  if (dockVisible) {
    const r = Math.max(4, (squareR || 10) * 0.26);

    // Halo
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = "#ffffff";
    drawCircle(ctx, docks, r * 2.0);
    ctx.fill();
    ctx.restore();

    // Core dot
    ctx.save();
    ctx.globalAlpha = 1.0;
    ctx.fillStyle = "#101010";
    drawCircle(ctx, docks, r);
    ctx.fill();

    ctx.strokeStyle = "#efefef";
    ctx.lineWidth = 2;
    drawCircle(ctx, docks, r);
    ctx.stroke();
    ctx.restore();
  }
}
