import {
  drawPoly,
} from "../helpers/draw.js";

export function drawCitadel(ctx, {
  citadel,
}) {
  if (!citadel?.length) return;

  ctx.save();

  ctx.lineJoin = "round";

  drawPoly(ctx, citadel, true);

  ctx.fillStyle = "#C99174";
  ctx.fill();

  ctx.clip();

  ctx.strokeStyle = "#58372C";
  ctx.lineWidth = 3.6;
  ctx.stroke();

  ctx.restore();
}
