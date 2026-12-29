// docs/src/render/stages/moatworks.js

import { drawPoly } from "../helpers/draw.js";

export function drawMoatworks(ctx, { glacisOuter, ditchOuter, ditchInner }) {
  // Glacis ring
  if (glacisOuter && glacisOuter.length >= 3) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = "#707762";
    ctx.lineWidth = 1;
    drawPoly(ctx, glacisOuter, true);
    ctx.stroke();
    ctx.restore();
  }

  // Ditch rings
  if (ditchOuter && ditchOuter.length >= 3 && ditchInner && ditchInner.length >= 3) {
    ctx.save();
    ctx.globalAlpha = 0.55;

    ctx.strokeStyle = "#647B82";
    ctx.lineWidth = 1.25;
    drawPoly(ctx, ditchOuter, true);
    ctx.stroke();

    ctx.strokeStyle = "#647B82";
    ctx.lineWidth = 1.25;
    drawPoly(ctx, ditchInner, true);
    ctx.stroke();

    ctx.restore();
  }
}
