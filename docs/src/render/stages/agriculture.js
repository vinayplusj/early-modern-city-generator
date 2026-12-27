// Draw field patterns in the same coordinates as the city. The model owns
// the parcels and row directions. Rendering consumes no random numbers.
import { drawPoly } from "../helpers/draw.js";

// The envelope includes the coast for framing. Clip the neutral ground
// to the land side of the exact sea polygon before painting the fields.
export function drawGround(ctx, belt, water, projection) {
  ctx.save();
  drawPoly(ctx, belt.envelope);
  ctx.clip();
  const sea = water.coast?.polygon;
  if (sea) {
    const x = belt.envelope.map(p => p.x), y = belt.envelope.map(p => p.y);
    const left = Math.min(...x)-2, top = Math.min(...y)-2;
    drawPoly(ctx, sea);
    ctx.rect(left, top, Math.max(...x)-left+2, Math.max(...y)-top+2);
    ctx.clip("evenodd");
  }
  drawPoly(ctx, belt.envelope);
  ctx.fillStyle = "#dfd5ad";
  ctx.fill();

  // Continue the river wash through the reserved gap. The routing mesh
  // still ends at the city boundary. An outlet into the sea stops there.
  for (const c of belt.corridors) {
    if (c.kind !== "river" && c.kind !== "tributary") continue;
    if (c.vertexId === water.mouthVertexId) continue;
    const width = c.kind === "tributary" ? 4 :
      water.tributary && c.vertexId === water.riverVertexIds.at(-1) ? 7 : 5;
    ctx.beginPath();
    
    const path = c.path ?? (projection ? projection.line([c.start,c.end]) : [c.start,c.end]);
    ctx.moveTo(path[0].x,path[0].y);
    for (let i=1;i<path.length;i++) ctx.lineTo(path[i].x,path[i].y);
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(113,175,204,0.45)";
    ctx.lineWidth = water.outerBanks?.[c.vertexId] ?? (c.kind === "tributary" ? 10 : 12);
    ctx.stroke();
    ctx.strokeStyle = "#337eab";
    ctx.lineWidth = width;
    ctx.stroke();
  }
  ctx.restore();
}

export function drawAgriculture(ctx, belt, water, projection) {
  if (!belt) return;
  drawGround(ctx, belt, water, projection);
  const colours = {
    cropland: "#dfce91",
    pasture: "#b0c38c",
    orchard: "#8fa676"
  };
  ctx.save();
  for (const use of Object.keys(colours)) {
    ctx.beginPath();
    for (const f of belt.fields) {
      if (f.use !== use || f.poly.length < 3) continue;
      const ring = f.poly;
      const signed = ring.reduce((s,p,i) => {
        const q = ring[(i+1)%ring.length];
        return s + p.x*q.y - q.x*p.y;
      }, 0);
      const points = signed < 0 ? [...ring].reverse() : ring;
      ctx.moveTo(points[0].x,points[0].y);
      for (const p of points.slice(1)) ctx.lineTo(p.x,p.y);
      ctx.closePath();
    }
    ctx.fillStyle = colours[use];
    ctx.fill();
  }
  ctx.restore();
}
