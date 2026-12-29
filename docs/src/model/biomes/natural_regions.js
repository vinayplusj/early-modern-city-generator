// A continuous scalar field. The same triangles govern boundaries and blends.
import {rngFork} from "../rng/rng_fork.js";
import {dissolveTiles,prepareContains} from "../../geom/polygon_ops.js";

const smooth=t=>t*t*(3-2*t);
const lerp=(a,b,t)=>a+(b-a)*t;
function octave(seed,size) {
  const nodes=new Map();
  function at(x,y) {
    const id=x+","+y;
    if (!nodes.has(id)) nodes.set(id,rngFork(seed,"climate:"+size+":"+id)());
    return nodes.get(id);
  }
  return (x,y)=>{
    x/=size;
    y/=size;
    const i=Math.floor(x),j=Math.floor(y),u=smooth(x-i),v=smooth(y-j);
    return lerp(lerp(at(i,j),at(i+1,j),u),lerp(at(i,j+1),at(i+1,j+1),u),v);
  };
}

// Walk each triangle once for this band. Compute crossings from low to
// high on both copies of a shared edge, then emit them in travel order.
function* band(triangles,lo,hi) {
  for (const tri of triangles) {
    const tile=[];
    for (let k=0;k<3;k++) {
      const a=tri[k],b=tri[(k+1)%3];
      if (a.z>=lo && a.z<hi) tile.push(a);
      const rising=a.z<b.z,[p,q]=rising ? [a,b] : [b,a];
      for (const z of rising ? [lo,hi] : [hi,lo]) {
        if (p.z<z && z<q.z) {
          const t=(z-p.z)/(q.z-p.z);
          tile.push({x:lerp(p.x,q.x,t),y:lerp(p.y,q.y,t)});
        }
      }
    }
    if (tile.length>=3) yield tile;
  }
}

export function naturalRegions(map,count) {
  const [o,,end]=map.frame,n=110,step=(end.x-o.x)/n;
  const broad=octave(map.seed,530),local=octave(map.seed,245),fine=octave(map.seed,112);
  const inside=prepareContains(map.dryLandscape);
  const sample=[],nodes=[],triangles=[];
  for (let j=0;j<=n;j++) for (let i=0;i<=n;i++) {
    const x=o.x+i*step,y=o.y+j*step;
    const u=x-map.centre.x,v=y-map.centre.y;
    const z=.55*broad(u,v)+.32*local(u,v)+.13*fine(u,v);
    nodes.push({x,y,z});
    if (u*u+v*v<=650**2 && inside({x,y})) sample.push(z);
    if (!i || !j) continue;
    const k=nodes.length-1;
    const a=nodes[k-n-2],b=nodes[k-n-1],c=nodes[k],d=nodes[k-1];
    triangles.push([a,b,c],[a,c,d]);
  }
  // Choose boundaries between distinct dry samples near the city.
  const sorted=[...new Set(sample)].sort((a,b)=>a-b);
  const values=nodes.map(p=>p.z),levels=new Set(values);
  if (sorted.length<count) throw Error("[biomes] Insufficient dry samples");
  const cuts=Array.from({length:count-1},(_,k)=>{
    const j=Math.floor(sorted.length*(k+1)/count);
    const lo=sorted[j-1],hi=sorted[j];
    for (const t of [.5,.4,.6,.3,.7]) {
      const z=lerp(lo,hi,t);
      if (lo<z && z<hi && !levels.has(z)) return z;
    }
    throw Error("[biomes] No distinct contour");
  });
  const limits=[-Infinity,...cuts,Infinity];
  const masks=cuts.concat(Infinity).map((hi,i)=>
    dissolveTiles(band(triangles,limits[i],hi)));
  const half=cuts.length===1 ? .045 : Math.min(.045,(cuts[1]-cuts[0])*.45);
  return {masks,field:{o,n,step,values,cuts,half}};
}

// Write all weights together so each pixel has a total weight of one.
export function sampleBlend(field,x,y,weights,index) {
  const {o,n,step,values:v,cuts,half}=field;
  const u=Math.max(0,Math.min(n,(x-o.x)/step));
  const w=Math.max(0,Math.min(n,(y-o.y)/step));
  const i=Math.min(n-1,Math.floor(u)),j=Math.min(n-1,Math.floor(w));
  const a=u-i,b=w-j,k=j*(n+1)+i;
  const z=a>=b ? (1-a)*v[k]+(a-b)*v[k+1]+b*v[k+n+2]
    : (1-b)*v[k]+(b-a)*v[k+n+1]+a*v[k+n+2];
  let left=1;
  for (let m=0;m<cuts.length;m++) {
    const right=smooth(Math.max(0,Math.min(1,.5+(z-cuts[m])/(2*half))));
    weights[m][index]=left-right;
    left=right;
  }
  weights[cuts.length][index]=left;
}
