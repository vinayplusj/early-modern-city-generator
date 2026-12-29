// Draw the audited dock landing. A dry city has no landing.
import { drawCircle } from "../helpers/draw.js";
import { isPoint } from "../../geom/primitives.js";

export function drawLandmarksAndCentre(ctx,{anchors,squareR},colour) {
  const point=anchors?.docks;
  if (!isPoint(point)) return;
  const r=Math.max(4,(squareR || 10)*.26);
  ctx.save();
  ctx.fillStyle="#ffffff9c";
  drawCircle(ctx,point,r*2);
  ctx.fill();
  ctx.fillStyle=colour;
  ctx.strokeStyle="#ffffff";
  ctx.lineWidth=1.5;
  drawCircle(ctx,point,r);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
