// Map symbols stay in model coordinates when the viewport changes.
import { rngFork } from "../../model/rng/rng_fork.js";
import { drawGround } from "./agriculture.js";

export const BIOME_COLOURS = Object.freeze({
  broadleaf_forest: "#5e992e",
  coniferous_forest: "#408052",
  grassland: "#adcc3d",
  wetland: "#59b38a",
  mountain: "#b39a7d",
  desert: "#ffdd99",
  tundra: "#e6ffe8",
});

function shape(ctx, fill, points) {
  ctx.beginPath();
  ctx.moveTo(points[0],points[1]);
  for (let i = 2; i < points.length; i+=2) ctx.lineTo(points[i],points[i+1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function oval(ctx, fill, x, y, rx, ry) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, 2*Math.PI);
  ctx.fillStyle = fill;
  ctx.fill();
}

function broadleaf(ctx, rand) {
  oval(ctx, "#739356", 1, 4, 6, 2);
  ctx.fillStyle = "#685838";
  ctx.fillRect(-0.8,0,1.6,5);
  oval(ctx, "#41683d", 0, -1, 5.3, 4.7);
  const crown = rand()<0.5 ? "#658e49" : "#779e4e";
  oval(ctx, crown, -1.6, -2, 3.6, 3.7);
  oval(ctx, crown, 1.7, -2, 2.9, 3.3);
  oval(ctx, "#a7bc69", -1.4, -4, 2.45, 1.8);
}

function pine(ctx) {
  oval(ctx, "#577e68", 1, 5, 5, 1.7);
  ctx.fillStyle = "#5a513e";
  ctx.fillRect(-0.65,2,1.3,5);
  shape(ctx, "#2d5948", [0,-9, 3.4,-2, 2,-2, 5,4, -5,4, -2,-2, -3.4,-2]);
  shape(ctx, "#56805b", [0,-8, 0,3, -4,3, -1,-2, -2.5,-2]);
}

function mountain(ctx) {
  shape(ctx, "#786f68", [-16,9, -5,-6, 0,-14, 5,-6, 15,9]);
  shape(ctx, "#dbccb2", [-15,8, -4,-6, 0,-13, 2,-5, -2,1, -2,5, -7,7]);
  shape(ctx, "#978978", [1,-10, 11,7, 4,4, 1,1, 5,3]);
  shape(ctx, "#fff5dd", [-7,-3, -1,-13, 0,-14, 6,-4, 2,-6, 0,-3, -2,-7]);
}

function grass(ctx, rand) {
  ctx.strokeStyle = "#879e58";
  ctx.beginPath();
  ctx.moveTo(-3,-2); ctx.lineTo(0,2); ctx.lineTo(2,-3);
  ctx.moveTo(1,2); ctx.lineTo(5,-1);
  ctx.stroke();
  if (rand() < 0.45) oval(ctx, "#ecdf9a", -5, 4, 4, 0.9);
}

function marsh(ctx, rand) {
  ctx.strokeStyle = "#558f87";
  ctx.beginPath();
  ctx.moveTo(-7,1); ctx.quadraticCurveTo(-3,-0.6,1,1);
  ctx.moveTo(-2,4); ctx.lineTo(6,4);
  ctx.stroke();
  if (rand() < 0.6) {
    ctx.strokeStyle = "#4c7455";
    ctx.beginPath();
    ctx.moveTo(-3,-4); ctx.lineTo(0,2); ctx.lineTo(-0.5,-6);
    ctx.moveTo(1,2); ctx.lineTo(3,-3);
    ctx.stroke();
  }
}

function dune(ctx) {
  ctx.fillStyle = "#d6ab67";
  ctx.beginPath();
  ctx.moveTo(-13,3);
  ctx.quadraticCurveTo(-2,-6,12,0);
  ctx.quadraticCurveTo(0,-1,-2,5);
  ctx.fill();
  ctx.strokeStyle = "#fff0bc";
  ctx.beginPath();
  ctx.moveTo(-13,3);
  ctx.quadraticCurveTo(-2,-6,12,0);
  ctx.stroke();
}

function tundra(ctx, rand) {
  oval(ctx, "#a6b6ab", 0, 2, 6, 1.5);
  shape(ctx, "#889991", [-4,1,-2,-2,0,-2,3,1]);
  if (rand() < 0.55) oval(ctx,"#e8ede4",-3,-1,2.5,1.25);
}

// Spacing, chance of drawing a symbol and its drawing function.
const symbols = {
  broadleaf_forest: [13, 0.86, broadleaf], coniferous_forest: [13, 0.84, pine],
  grassland: [18, 0.62, grass], wetland: [16, 0.83, marsh],
  desert: [30, 0.67, dune], tundra: [22, 0.57, tundra], mountain: [27, 0.79, mountain],
};

// Clip the whole group at once to hide internal seams. Anchor the grid
// globally and jitter each site independently of traversal and zoom.
function drawGroup(ctx, layer, kind, ink) {
  const [spacing, chance, symbol] = symbols[kind];
  // Bound the symbol count even in a nearly collapsed window.
  const step = spacing * (layer.detail ?? 1);
  const rect = layer.bounds;
  const left = rect ? rect.left / step : -Infinity;
  const right = rect ? rect.right / step : Infinity;
  const top = rect ? rect.top / step : -Infinity;
  const bottom = rect ? rect.bottom / step : Infinity;
  const rows = new Map();
  ctx.save();
  ctx.beginPath();
  for (const region of layer.regions) {
    if (region.kind !== kind) continue;
    const poly = region.poly;
    ctx.moveTo(poly[0].x, poly[0].y);
    for (let i=1; i<poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
    ctx.closePath();
    const xs = poly.map(p => p.x/step), ys = poly.map(p => p.y/step);
    const xmin = Math.floor(Math.max(left, Math.min(...xs))) - 1;
    const xmax = Math.ceil(Math.min(right, Math.max(...xs))) + 1;
    const ymin = Math.floor(Math.max(top, Math.min(...ys))) - 1;
    const ymax = Math.ceil(Math.min(bottom, Math.max(...ys))) + 1;
    if (xmin > xmax || ymin > ymax) continue;
    for (let y=ymin; y<=ymax; y++) {
      if (!rows.has(y)) rows.set(y, new Set());
      for (let x=xmin; x<=xmax; x++) rows.get(y).add(x);
    }
  }
  ctx.fillStyle = BIOME_COLOURS[kind];
  ctx.fill();
  ctx.clip();
  // Clip a single composite instead of clipping every tree and stone.
  const {a,b,c,d,e,f} = ctx.getTransform();
  ink.setTransform(1, 0, 0, 1, 0, 0);
  ink.clearRect(0, 0, ink.canvas.width, ink.canvas.height);
  ink.setTransform(a, b, c, d, e, f);
  for (const y of [...rows.keys()].sort((a,b) => a-b)) {
    for (const x of rows.get(y)) {
      const rand = rngFork(layer.seed, "biomes:"+kind+":"+x+":"+y);
      if (rand() > chance) continue;
      ink.save();
      ink.translate((x+0.62*(rand()-0.5))*step, (y+0.56*(rand()-0.5))*step);
      const scale = 0.72 + 0.52*rand();
      ink.scale(scale,scale);
      symbol(ink,rand);
      ink.restore();
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(ink.canvas, 0, 0);
  ctx.restore();
}

export function drawBiomes(ctx, layer, water, projection) {
  if (!layer) return;
  drawGround(ctx, layer, water, projection);
  const {width, height} = ctx.canvas;
  const sheet = typeof OffscreenCanvas === "function"
    ? new OffscreenCanvas(width, height)
    : document.createElement("canvas");
  if (sheet.width !== width) sheet.width = width;
  if (sheet.height !== height) sheet.height = height;
  const ink = sheet.getContext("2d");
  ink.lineCap = "round";
  ink.lineJoin = "round";
  ink.lineWidth = 1.3;
  for (const kind of layer.kinds) drawGroup(ctx, layer, kind, ink);
}

// Natural mode already has exact dry polygons. Reuse the existing terrain
// artwork without drawGround (which would reinsert the old river corridors).
export function drawNaturalBiomeSymbols(ctx,map) {
  const {a,d,e,f}=ctx.getTransform(),{width,height}=ctx.canvas;
  if(a<=0||d<=0)return;
  const bounds={left:-e/a,right:(width-e)/a,top:-f/d,bottom:(height-f)/d};
  const detail=Math.max(1,(bounds.right-bounds.left)/2300,(bounds.bottom-bounds.top)/2300);
  const sheet=typeof OffscreenCanvas==="function"
    ? new OffscreenCanvas(width,height):document.createElement("canvas");
  sheet.width=width;sheet.height=height;
  const ink=sheet.getContext("2d");
  ink.lineCap="round";ink.lineJoin="round";ink.lineWidth=1.3;
  const layer={seed:map.seed,detail,bounds,regions:map.biomes.regions.flatMap(r=>
    r.polygons.map(p=>({kind:r.kind,poly:p.outer})))};
  // Caller holds the even-odd dry-land clip, including all wet holes.
  for(const kind of map.biomes.kinds)drawGroup(ctx,layer,kind,ink);
}
