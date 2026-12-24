// Keep shorelines behind the land and rivers above it. A tributary ends
// at its junction. It never draws a straight connector to the river outlet.
function trace(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
}

function stroke(ctx, points, colour, width, alpha = 1) {
  trace(ctx, points);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.stroke();
}

export function drawWater(ctx, { water, layer, shore, projection, geometry }) {
  if (!water || water.kind === "none") return;
  const coast = layer ? layer === "shoreline" : water.kind === "coast";
  const path = coast ? water.shorelineOnMesh : water.riverOnMesh;
  const ids = coast ? water.shorelineEdgeIds : water.riverEdgeIds;
  if (!path || path.length < 2 || ids?.length !== path.length - 1) {
    throw new Error("Invalid final water path");
  }

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (coast && water.kind === "river_mouth") {
    // Fade the water seaward inside the validated exterior polygon.
    const mouth = water.riverOnMesh.at(-1);
    const radius = Math.min(...[path[0], path.at(-1)].map(p =>
      Math.hypot(p.x - mouth.x, p.y - mouth.y)));
    const wash = ctx.createRadialGradient(mouth.x, mouth.y, 0, mouth.x, mouth.y, radius);
    wash.addColorStop(0, "#337EAB");
    wash.addColorStop(1, "rgba(51,126,171,0)");
    trace(ctx, projection ? projection.ring(water.coast.polygon) : water.coast.polygon);
    ctx.closePath();
    ctx.fillStyle = wash;
    ctx.fill();
  }

  const bankWidth = coast ? water.shorelineWidth ?? 22 : water.bankWidth ?? 12;
  const bank = "#71AFCC", stream = "#337EAB";
  const display = coast ? shore ?? path : geometry?.river ?? path;
  stroke(ctx, display, bank, bankWidth, 0.45);
  if (!coast && water.tributary) {
    const join = water.riverVertexIds.indexOf(water.junctionVertexId);
    stroke(ctx, geometry?.tributary ?? water.tributary.points, bank, 10, 0.45);
    stroke(ctx, geometry?.tributary ?? water.tributary.points, stream, 4);
    stroke(ctx, geometry?.upstream ?? path.slice(0, join + 1), stream, 5);
    stroke(ctx, geometry?.downstream ?? path.slice(join), stream, 7);
  } else {
    stroke(ctx, display, stream, coast ? 8 : 5);
  }
  ctx.restore();
}
