// Map symbols stay in model coordinates when the viewport changes.
import { rngFork } from "../../model/rng/rng_fork.js";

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

// Smooth only the appearance. The model uses the original polygons for
// farm areas, percentages and road presets. The caller clips to dry land.
const blends=new WeakMap();
function sheet(w,h) {
  const canvas=typeof OffscreenCanvas==="function" ?
    new OffscreenCanvas(w,h) : document.createElement("canvas");
  canvas.width=w; canvas.height=h;
  return canvas;
}

// A running sum averages one row or column without scanning a square
// around every sample. Extend the nearest sample at the frame edge.
function blur(source,target,n,r,vertical) {
  const step=vertical ? n : 1;
  for (let j=0;j<n;j++) {
    const start=vertical ? j : j*n;
    let sum=source[start]*(r+1);
    for (let i=1;i<=r;i++) sum+=source[start+i*step];
    for (let i=0;i<n;i++) {
      target[start+i*step]=sum/(2*r+1);
      sum+=source[start+Math.min(n-1,i+r+1)*step]
          -source[start+Math.max(0,i-r)*step];
    }
  }
}

function blendFor(map) {
  const {kinds,masks}=map.biomes;
  if (blends.has(masks)) return blends.get(masks);
  const [o,b]=map.frame, span=b.x-o.x;
  const n=Math.ceil(span/8),scale=n/span;
  const canvas=sheet(n,n),g=canvas.getContext("2d");
  // Store a region's coverage in one colour channel. Fill under all
  // paths first, so even a shared anti-aliased edge has full coverage.
  g.fillStyle="#f00"; g.fillRect(0,0,n,n);
  g.setTransform(scale,0,0,scale,-o.x*scale,-o.y*scale);
  for (let i=1;i<masks.length;i++) {
    g.fillStyle=i===1 ? "#0f0" : "#00f";
    g.beginPath();
    for (const p of masks[i]) for (const ring of [p.outer,...p.holes]) {
      g.moveTo(ring[0].x,ring[0].y);
      for (let j=1;j<ring.length;j++) g.lineTo(ring[j].x,ring[j].y);
      g.closePath();
    }
    g.fill("evenodd");
  }
  const image=g.getImageData(0,0,n,n);
  const tmp=new Float32Array(n*n);
  const weights=kinds.map((_,i)=>{
    const a=new Float32Array(n*n);
    for (let j=0;j<a.length;j++) a[j]=image.data[4*j+i]/255;
    for (let k=0;k<2;k++) {
      blur(a,tmp,n,6,false);
      blur(tmp,a,n,6,true);
    }
    return a;
  });
  const result={canvas,g,image,weights,span,origin:o,n,scale,last:null};
  blends.set(masks,result);
  return result;
}

function paintMix(ctx,map) {
  const mix=blendFor(map);
  const {canvas,g,image,weights,span,origin:o}=mix;
  const palette=map.biomes.kinds.join(",");
  if (mix.last!==palette) {
    const colours=map.biomes.kinds.map(k=>[1,3,5].map(i=>
      parseInt(BIOME_COLOURS[k].slice(i,i+2),16)));
    for (let j=0;j<weights[0].length;j++) for (let c=0;c<3;c++) {
      let v=0;
      for (let i=0;i<weights.length;i++) v+=weights[i][j]*colours[i][c];
      image.data[4*j+c]=v;
    }
    g.setTransform(1,0,0,1,0,0);
    g.putImageData(image,0,0);
    mix.last=palette;
  }
  ctx.imageSmoothingEnabled=true;
  ctx.drawImage(canvas,o.x,o.y,span,span);
  return mix;
}

export function drawNaturalBiomeSymbols(ctx,map) {
  const {width,height}=ctx.canvas;
  const {a,b,c,d,e,f}=ctx.getTransform(),det=a*d-b*c;
  if (!det) return;
  const {kinds}=map.biomes;
  const mix=kinds.length>1 ? paintMix(ctx,map) : null;
  if (!mix) {
    const [lo,,hi]=map.frame;
    ctx.fillStyle=BIOME_COLOURS[kinds[0]];
    ctx.fillRect(lo.x,lo.y,hi.x-lo.x,hi.y-lo.y);
  }
  // Draw all symbols together. Only the dry-land clip can cut a symbol.
  const world=(x,y)=>({x:((x-e)*d-(y-f)*c)/det,y:((y-f)*a-(x-e)*b)/det});
  const corners=[world(0,0),world(width,0),world(width,height),world(0,height)];
  const xs=corners.map(p=>p.x),ys=corners.map(p=>p.y);
  const [lo,,hi]=map.frame;
  const left=Math.max(lo.x,Math.min(...xs)),right=Math.min(hi.x,Math.max(...xs));
  const top=Math.max(lo.y,Math.min(...ys)),bottom=Math.min(hi.y,Math.max(...ys));
  const detail=Math.max(1,(right-left)/2300,(bottom-top)/2300);
  const ink=sheet(width,height).getContext("2d");
  ink.setTransform(a,b,c,d,e,f);
  ink.lineCap="round";ink.lineJoin="round";ink.lineWidth=1.3;
  for (const [i,kind] of kinds.entries()) {
    const [spacing,chance,symbol]=symbols[kind], step=spacing*detail;
    for (let y=Math.floor(top/step)-1;y<=Math.ceil(bottom/step)+1;y++) {
      for (let x=Math.floor(left/step)-1;x<=Math.ceil(right/step)+1;x++) {
        const rand=rngFork(map.seed,"biomes:"+kind+":"+x+":"+y);
        const roll=rand();
        if (roll>chance) continue;
        const u=(x+.62*(rand()-.5))*step,v=(y+.56*(rand()-.5))*step;
        if (mix) {
          const ix=Math.floor((u-lo.x)*mix.scale), iy=Math.floor((v-lo.y)*mix.scale);
          if (ix<0 || iy<0 || ix>=mix.n || iy>=mix.n ||
              roll>=chance*mix.weights[i][iy*mix.n+ix]) continue;
        }
        ink.save();
        ink.translate(u,v);
        const size=.72+.52*rand();
        ink.scale(size,size);
        symbol(ink,rand);
        ink.restore();
      }
    }
  }
  ctx.save();
  ctx.setTransform(1,0,0,1,0,0);
  ctx.drawImage(ink.canvas,0,0);
  ctx.restore();
}
