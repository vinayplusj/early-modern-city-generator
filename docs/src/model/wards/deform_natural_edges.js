// Curve a shared internal dry edge exactly once; copy the same samples in
// reverse into the neighbouring ring. Never deform the protected interface,
// actual bank, shoreline, exterior envelope, or other one-sided boundary.
import {sampleOrganicEdge} from "./organic_edges.js";
import {rngFork} from "../rng/rng_fork.js";
import {containsPolygon,polygonArea,union} from "../../geom/polygon_ops.js";
import {segmentIntersection} from "../../geom/intersections.js";
import {pointSegmentDistance} from "../../geom/poly.js";

const EPS=1e-6,key=p=>Math.round(p.x/EPS)+":"+Math.round(p.y/EPS);
const len=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const near=(a,b)=>len(a,b)<EPS*2;
const edges=r=>r.map((a,i)=>[a,r[(i+1)%r.length]]);
const edgeKey=(a,b)=>[key(a),key(b)].sort().join("|");
function index(wards){
  const result=new Map();
  for(const w of wards)for(const p of w.dryPolygons)for(const ring of [p.outer,...p.holes]){
    for(const [a,b] of edges(ring)){
      const k=edgeKey(a,b);
      if(!result.has(k))result.set(k,[]);
      result.get(k).push({ward:w,poly:p,ring,a,b});
    }
  }
  return result;
}
function replacement(r,a,b,points){
  const i=r.findIndex((p,j)=>near(p,a)&&near(r[(j+1)%r.length],b));
  if(i<0)return null;
  return r.flatMap((p,j)=>j===i?[p,...points.slice(1,-1)]:[p]);
}
function withRing(w,ref,ring){
  return w.dryPolygons.map(p=>p!==ref.poly?p:{
    outer:p.outer===ref.ring?ring:p.outer,
    holes:p.holes.map(h=>h===ref.ring?ring:h)
  });
}
function collides(samples,other){
  for(let i=1;i<samples.length;i++){
    const a=samples[i-1],b=samples[i];
    for(const {a:c,b:d} of other){
      if(Math.max(a.x,b.x)+EPS<Math.min(c.x,d.x)||Math.max(c.x,d.x)+EPS<Math.min(a.x,b.x)||
         Math.max(a.y,b.y)+EPS<Math.min(c.y,d.y)||Math.max(c.y,d.y)+EPS<Math.min(a.y,b.y))continue;
      const hit=segmentIntersection(a,b,c,d);
      if(hit.type==="proper")return true;
      if(hit.type==="touch"&&!(near(hit.p,samples[0])||near(hit.p,samples.at(-1))))return true;
      if(hit.type==="collinear"){
        const middle={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
        if(pointSegmentDistance(middle,c,d)<EPS)return true;
      }
    }
  }
  return false;
}
export function deformNaturalOuterWards(partition,seed){
  const wards=structuredClone(partition.wards),curves=[];
  const keys=[...index(wards).entries()].filter(([,refs])=>
    refs.length===2&&refs[0].ward!==refs[1].ward&&len(refs[0].a,refs[0].b)>=18)
    .map(([k])=>k).sort();
  for(const k of keys){
    const indexed=index(wards),refs=indexed.get(k)??[];
    if(refs.length!==2)continue;
    const [x,y]=refs;
    if(x.ward===y.ward||x.ward.componentId!==y.ward.componentId||
       !near(x.a,y.b)||!near(x.b,y.a)||len(x.a,x.b)<18)continue;
    // Choose canonical endpoint ordering so seed and direction are stable.
    const first=key(x.a)<key(x.b)?x:y,second=first===x?y:x;
    const a=first.a,b=first.b,L=len(a,b);
    const rng=rngFork(seed,"organicDryEdge:"+k),bend=Math.min(4,L*(rng()<.12?.075:.035));
    const sign=rng()<.5?-1:1;
    const h1=sign*bend*(.5+.5*rng()),h2=(rng()<.2?-sign:sign)*bend*(.5+.5*rng());
    // A rejected deformation must never corrupt a valid partition.
    let combined;
    try{combined=union(first.ward.dryPolygons,second.ward.dryPolygons);}catch{continue;}
    const other=[...indexed.entries()].filter(([id])=>id!==k).flatMap(([,r])=>r.slice(0,1));
    for(const scale of [1,.5,.25]){
      const sample=sampleOrganicEdge(a,b,h1*scale,h2*scale,{error:.15,step:4});
      const points=sample.points;
      if(collides(points,other))continue;
      if(points.slice(1,-1).some(p=>!containsPolygon(combined,p,{boundary:true})))continue;
      const ra=replacement(first.ring,a,b,points),rb=replacement(second.ring,second.a,second.b,points.slice().reverse());
      if(!ra||!rb)continue;
      const pa=withRing(first.ward,first,ra),pb=withRing(second.ward,second,rb);
      const aa=polygonArea(pa),ab=polygonArea(pb);
      if(aa<=0||ab<=0||Math.abs(aa+ab-first.ward.dryArea-second.ward.dryArea)>.0005||
         !containsPolygon(pa,first.ward.site)||!containsPolygon(pb,second.ward.site))continue;
      first.ward.dryPolygons=pa;first.ward.dryArea=aa;
      second.ward.dryPolygons=pb;second.ward.dryArea=ab;
      curves.push({id:k,wardIds:[first.ward.id,second.ward.id],points,controls:sample.controls,
        length:sample.length,chordLength:L});
      break;
    }
  }
  const area=wards.reduce((s,w)=>s+w.dryArea,0);
  if(Math.abs(area-partition.outerArea)>Math.max(.001,partition.area*1e-8))throw new Error("[organicDryEdges] area not conserved");
  return {...partition,wards,curves,organicAudit:{ok:true,curvedEdgeCount:curves.length}};
}
