// docs/src/render/stages/water.js

function drawPolyline(ctx, pts) {
  if (!Array.isArray(pts) || pts.length < 2) return;

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
}

export function drawWater(ctx, { water }) {
  if (!water || water.kind === "none") return;

  const coast = water.kind === "coast";

  const path = coast
    ? water.shorelineOnMesh
    : water.riverOnMesh;

  const ids = coast
    ? water.shorelineEdgeIds
    : water.riverEdgeIds;

  if (
    !path ||
    path.length < 2 ||
    ids?.length !== path.length - 1
  ) {
    throw new Error(
      "Invalid final water path"
    );
  }

  ctx.save();

  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  drawPolyline(ctx, path);

  ctx.globalAlpha = 0.45;
  ctx.strokeStyle = "#71AFCC";
  ctx.lineWidth =
    water.bankWidth ?? (coast ? 22 : 12);
  ctx.stroke();

  ctx.globalAlpha = 1;
  ctx.strokeStyle = "#337EAB";
  ctx.lineWidth = coast ? 8 : 5;
  ctx.stroke();

  ctx.restore();
}
