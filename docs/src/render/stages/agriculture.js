// Draw field patterns in the same coordinates as the city. The model owns
// the parcels and row directions. Rendering consumes no random numbers.
import { drawPoly } from "../helpers/draw.js";

const PALETTE = {
  cropland: ["#dabc76", "#e3cb8f", "#d0a46c"],
  orchard: ["#adc18a", "#b9c68f", "#a7b884"],
  pasture: ["#c8d4a6", "#bdc798", "#cbd098"],
};

// Grazing land follows the local terrain. Fences still mark every plot.
const GRAZING = {
  tundra: ["#b6c4b1", "#c5cdb5", "#b9c2b4"],
  desert: ["#d4bc84", "#cebb87", "#dcc78e"],
  mountain: ["#adb68e", "#c1c399", "#b4bc9c"],
};

function furrows(ctx, radius) {
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = "rgba(132, 82, 31, 0.36)";
  ctx.beginPath();
  for (let i = -radius; i <= radius; i += 5) {
    ctx.moveTo(-radius, i);
    ctx.lineTo(radius, i);
  }
  ctx.stroke();
}

function orchard(ctx, radius) {
  for (const [offset, colour] of [[1.3, "#89975f"], [0, "#527349"]]) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    const rows = Math.ceil(radius / 9);
    for (let row = -rows; row <= rows; row++) {
      for (let col = -rows; col <= rows; col++) {
        const x = 9*col + (row%2)*4.5, y = 9*row + offset;
        ctx.moveTo(x+2.15, y);
        ctx.arc(x, y, 2.15, 0, Math.PI*2);
      }
    }
    ctx.fill();
  }
}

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
  ctx.save();
  ctx.lineJoin = "round";
  for (const f of belt.fields) {
    const {centre, poly, use, tone, bearing} = f;
    drawPoly(ctx, poly);
    const palette = use === "pasture" ? GRAZING[f.biome] ?? PALETTE.pasture : PALETTE[use];
    ctx.fillStyle = palette[tone];
    ctx.fill();
    if (use !== "pasture") {
      ctx.save();
      ctx.clip();
      ctx.translate(centre.x, centre.y);
      ctx.rotate(bearing);
      const radius = Math.ceil(Math.max(...poly.map(p => Math.hypot(p.x-centre.x, p.y-centre.y))));
      if (use === "orchard") orchard(ctx, radius);
      else furrows(ctx, radius);
      ctx.restore();
    }
    drawPoly(ctx, poly);
    ctx.strokeStyle = "#776e4f";
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.strokeStyle = "#f0dfb7";
    ctx.lineWidth = 0.52;
    ctx.stroke();
  }
  ctx.restore();
}
