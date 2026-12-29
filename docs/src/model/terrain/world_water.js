// Milestone 5.15B foundation: independent, sampled world-space geography.
// This module deliberately has no ward, graph, viewport or renderer dependency.
import {coastShapeFor,islandShape,shapedShore} from "./coast_shapes.js";
import {containsPolygon,polygon} from "../../geom/polygon_ops.js";
import {waterCapsule} from "./wet_mask.js";
import { rngFork } from "../rng/rng_fork.js";
import { pointInPolyOrOn, pointSegmentDistance } from "../../geom/poly.js";
import { segmentIntersection } from "../../geom/intersections.js";

const KINDS = new Set(["none","river","coast","river_mouth","confluence"]);
const EPS = 1e-7;
const mix = (a,b,t) => ({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
const length = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const finitePoint = p => p && Number.isFinite(p.x) && Number.isFinite(p.y);
const edges = poly => poly.map((a,i)=>[a,poly[(i+1)%poly.length]]);
const freeze = obj => {
  if (obj && typeof obj === "object" && !Object.isFrozen(obj)) {
    for (const value of Object.values(obj)) freeze(value);
    Object.freeze(obj);
  }
  return obj;
};

export function worldFrame(spec) {
  const c=Math.cos(spec.angle),s=Math.sin(spec.angle),o=spec.centre;
  return {
    point:(u,v)=>({x:o.x+c*u-s*v,y:o.y+s*u+c*v}),
    local:p=>({u:c*(p.x-o.x)+s*(p.y-o.y),v:c*(p.y-o.y)-s*(p.x-o.x)})
  };
}

function wave(t,p) {
  return p.a*Math.sin(t/p.l+p.phase)+p.b*Math.sin(t/p.m+p.phase2);
}

// Smooth compact support: zero displacement and zero first derivative at
// the boundary of the protected-area influence interval.
function bump(t,r) {
  const q=t/r;
  return Math.abs(q)<1 ? (1-q*q)**2 : 0;
}

function sample(fn,start,end,intervals,centre) {
  const points=[fn(start)];
  function visit(t0,t1,a,b,depth) {
    const q1=fn(t0+(t1-t0)*.25),mid=fn((t0+t1)*.5),q3=fn(t0+(t1-t0)*.75);
    const maxError=Math.max(...[q1,mid,q3].map(p=>pointSegmentDistance(p,a,b)));
    const maxStep=Math.min(length(a,centre),length(b,centre),length(mid,centre))<950?3:12;
    if(maxError<=.15 && length(a,b)<=maxStep) { points.push(b); return; }
    if(depth>=22) throw new Error("[worldWater] sample limit");
    const tm=(t0+t1)*.5;
    visit(t0,tm,a,mid,depth+1);
    visit(tm,t1,mid,b,depth+1);
  }
  for(let i=0;i<intervals;i++) {
    const t0=start+(end-start)*i/intervals,t1=start+(end-start)*(i+1)/intervals;
    visit(t0,t1,points.at(-1),fn(t1),0);
  }
  return points;
}

function boxesOverlap(a,b,c,d) {
  return Math.max(a.x,b.x)+EPS>=Math.min(c.x,d.x) &&
    Math.max(c.x,d.x)+EPS>=Math.min(a.x,b.x) &&
    Math.max(a.y,b.y)+EPS>=Math.min(c.y,d.y) &&
    Math.max(c.y,d.y)+EPS>=Math.min(a.y,b.y);
}

// Search only actual intersecting segments. Deduplicate endpoint touches.
function intersections(first,second,frame) {
  const range=second.map(frame.local).map(p=>p.v);
  const lo=Math.min(...range)-EPS,hi=Math.max(...range)+EPS;
  const candidates=[];
  for(let i=0;i<first.length-1;i++) {
    const a=first[i],b=first[i+1],v0=frame.local(a).v,v1=frame.local(b).v;
    if(Math.max(v0,v1)<lo||Math.min(v0,v1)>hi) continue;
    for(let j=0;j<second.length-1;j++) {
      const c=second[j],d=second[j+1];
      if(!boxesOverlap(a,b,c,d)) continue;
      const hit=segmentIntersection(a,b,c,d);
      if(hit.type!=="proper"&&hit.type!=="touch") continue;
      if(!candidates.some(x=>length(x.point,hit.p)<EPS)) {
        candidates.push({i,j,t:hit.t,u:hit.u,point:hit.p});
      }
    }
  }
  return candidates;
}

function insert(points,i,t,point) {
  const copy=points.slice();
  if(t<EPS) { copy[i]=point;return {points:copy,index:i}; }
  if(1-t<EPS) { copy[i+1]=point;return {points:copy,index:i+1}; }
  copy.splice(i+1,0,point);
  return {points:copy,index:i+1};
}

function feature(id,points,width) {
  const arcLengths=[0];
  for(let i=1;i<points.length;i++) arcLengths.push(arcLengths.at(-1)+length(points[i-1],points[i]));
  return {id,points,width,arcLengths,length:arcLengths.at(-1)};
}

export function buildWorldWater(spec,{deferMouth=false}={}) {
  const {kind,centre,extent:E}=spec;
  const frame=worldFrame(spec),pt=frame.point;
const mainU = v => {
  const t = v / E;

  return spec.riverBase +
    (spec.riverCubic ?? 0) * t ** 3 +
    (spec.riverCurvature ?? 0) * t ** 2 +
    wave(v, spec.mainWave);
    };
  const shoreV=u=>spec.shoreBase+wave(u,spec.shoreWave);
  const n=Math.ceil(2*E/40);
  const riverU=v=>{
    if (!islandShape(spec.coastShape) || v>=-240) return mainU(v);
    const t=Math.min(1,(-v-240)/195),k=t*t*(3-2*t);
    return mainU(v)*(1-k)+78*k;
  };
  let main=["river","river_mouth","confluence"].includes(kind)
    ? sample(v=>pt(riverU(v),v),islandShape(spec.coastShape) ? -435 : -E,E,n,centre)
    : null;
  const shape=coastShapeFor(kind,spec.coastShape);
  const shore=shape!=="open" ? shapedShore(spec,pt,sample,wave)
    : ["coast","river_mouth"].includes(kind)
      ? sample(u=>pt(u,shoreV(u)),-E,E,n,centre) : null;
  let tributary=null;
  if(kind==="confluence") {
    // The junction is an exact sampled point on the main river. The independently
    // shaped branch stays on its far side and flows toward that common endpoint.
    let i=main.findIndex(p=>frame.local(p).v>=spec.joinV);
    if(i<=0) throw new Error("[worldWater] bad confluence station");
    const v0=frame.local(main[i-1]).v,v1=frame.local(main[i]).v;
    const t=(spec.joinV-v0)/(v1-v0);
    const point=mix(main[i-1],main[i],t);
    const m=insert(main,i-1,t,point);main=m.points;
    const uv=frame.local(point);
    // Match the sampled river rather than its analytical precursor at the join.
    const correction=uv.u-mainU(uv.v);
    const branch=t=>{
      if(t===0) return point;
      // Use physical distance, not a wave stretched over the whole world.
      // The envelope has zero slope at the confluence and vanishes at the
      // remote endpoint. Both join and endpoint remain exactly committed.
      const reach=E-uv.u,d=t*reach;
      const rise=spec.branchRise*(1-Math.exp(-d/580))/(1-Math.exp(-reach/580));
      const envelope=(1-Math.exp(-d/65))**2*(1-t*t)**2;
      const meander=spec.branchAmplitude*envelope*
        (Math.sin(d/72+spec.branchPhase)+.35*Math.sin(d/31+spec.branchPhase*.7));
      const v=uv.v+rise+meander;
      const u0=mainU(v)+correction*(1-t);
      return pt(u0+(E-u0)*t,v);
    };
    tributary=sample(branch,0,1,Math.ceil(E/40),centre).reverse();
  }
  return assembleWorldWater(spec,{main,shore,tributary,deferMouth});
}

// Finish the sampled geometry only after local clearance. Both lines receive
// the same junction object. Retain the part upstream of the first contact.
export function assembleWorldWater(spec,{main,shore,tributary,deferMouth=false,warp=null}){
  const {kind,extent:E}=spec,frame=worldFrame(spec),pt=frame.point;
  const junctions=[];
  if(kind==="river_mouth"&&!deferMouth){
    const hit=intersections(main,shore,frame)[0];
    if(!hit)throw Error("[worldWater] channel misses shoreline");
    const {i,j,t,u,point}=hit;
    const m=insert(main,i,t,point);
    main=m.points.slice(0,m.index+1);
    shore=insert(shore,j,u,point).points;
    junctions.push({id:"mouth",point,featureIds:["main","shoreline"]});
  }
  if(kind==="confluence"){
    // The tributary arrives from the outside. A local diversion of the
    // main river can shorten its tail without changing its upstream course.    
    const hits=intersections(main,tributary,frame);
    const hit=hits.sort((a,b)=>(a.j+a.u)-(b.j+b.u))[0];
    if(!hit)throw Error("[worldWater] tributary misses main river");
    const {i,j,t,u,point}=hit;
    const branch=insert(tributary,j,u,point);
    tributary=branch.points.slice(0,branch.index+1);
    main=insert(main,i,t,point).points;
    junctions.push({id:"confluence",point,featureIds:["main","tributary"]});
  }
  const features=[];
  if(main) features.push(feature("main",main,12));
  if(tributary) features.push(feature("tributary",tributary,10));
  if(shore) features.push(feature("shoreline",shore,22));
  // An island is a dry hole in the sea. Other shores reach both frame sides.
  const island=spec.coastShape==="island";
  const seaPolygon=island ? [pt(-E,-E),pt(E,-E),pt(E,E),pt(-E,E)]
    : shore ? [...shore,pt(E,E),pt(-E,E)] : null;
  const sea=spec.coastShape && spec.coastShape!=="open"
    ? polygon(seaPolygon,island ? [shore.slice(0,-1)] : []) : null;
  return freeze({
    kind,spec,warp,features,junctions,seaPolygon,...(sea ? {sea} : {}),
    worldBounds:[pt(-E,-E),pt(E,-E),pt(E,E),pt(-E,E)],
    // Exact conceptual union of round-capped channel strokes and the sea.
    // Polygonal boolean dissolution is deliberately deferred to C1.
    wetMask:{type:"union-of-strokes-and-sea",strokeFeatureIds:features.map(f=>f.id)}
  });
}

export function generateWorldWater({seed,kind,centre,extent=4096,attempt=0,deferMouth=false,
  coastShape="open"}) {
  if(!KINDS.has(kind)||!Number.isFinite(seed)||!finitePoint(centre)||
     !Number.isInteger(attempt)||attempt<0||!Number.isFinite(extent)||extent<512||extent>8192) {
    throw new Error("[worldWater] invalid parameters");
  }
  coastShapeFor(kind,coastShape);
  if (coastShape!=="open" && extent<2048) {
    throw new RangeError("The selected coast needs at least 2048 model units of extent.");
  }
  const rng=rngFork(seed,"worldWater:"+attempt),pick=(a,b)=>a+(b-a)*rng();
  const waveParams=(a,b,l,m)=>({
    a:pick(...a),b:pick(...b),l:pick(...l),m:pick(...m),
    phase:pick(0,2*Math.PI),phase2:pick(0,2*Math.PI)
  });
  const spec={
    seed,kind,centre:{...centre},extent,attempt,angle:pick(0,2*Math.PI),
    ...(coastShape==="open" ? {} : {coastShape}),
    riverBase:pick(115,145),shoreBase:pick(125,155),
    mainWave:waveParams([18,36],[5,12],[65,150],[23,55]),
    shoreWave:waveParams([25,55],[8,20],[100,200],[35,70]),
    joinV:pick(-65,65),branchRise:pick(90,215)*(rng()<.5?-1:1),
    branchAmplitude:pick(5,20),branchPhase:pick(0,2*Math.PI),
    riverCurvature:pick(-750,750),
    riverCubic:pick(-2250,2250)
  };
  return buildWorldWater(spec,{deferMouth});
}
export function containsSea(world,point) {
  if (world.sea) return containsPolygon(world.sea,point,{boundary:true});
  return !!world.seaPolygon && pointInPolyOrOn(point,world.seaPolygon);
}

export function containsWorldWater(world,point) {
  if(!finitePoint(point)) throw new Error("[worldWater] invalid point");
  if(containsSea(world,point)) return true;
  if (world.sea) {
    return world.features.some(f=>f.points.some((b,i)=>{
      if (!i) return false;
      const a=f.points[i-1], r=f.width/2, d=pointSegmentDistance(point,a,b);
      return d<=r || (d<2*r && containsPolygon(waterCapsule(a,b,r),point,{boundary:true}));
    }));
  }
  return world.features.some(f=>f.points.slice(1).some((b,i)=>
    pointSegmentDistance(point,f.points[i],b)<=f.width*.5));
}

// Clip existing sampled segments to a possibly concave land ring. Preserve
// original feature/segment identity and fractions, rather than refitting.
export function clipWaterToEnvelope(world,envelope) {
  if(!Array.isArray(envelope)||envelope.length<3||!envelope.every(finitePoint)) {
    throw new Error("[worldWater] invalid envelope");
  }
  const ring=edges(envelope),result=[];
  for(const f of world.features) {
    const segments=[];
    for(let i=0;i<f.points.length-1;i++) {
      const a=f.points[i],b=f.points[i+1],cuts=[0,1];
      const dx=b.x-a.x,dy=b.y-a.y,L2=dx*dx+dy*dy;
      if(L2<EPS*EPS) continue;
      for(const [c,d] of ring) {
        if(!boxesOverlap(a,b,c,d)) continue;
        const hit=segmentIntersection(a,b,c,d);
        if(hit.type==="proper"||hit.type==="touch") cuts.push(hit.t);
        if(hit.type==="collinear") {
          for(const p of [c,d]) {
            const t=((p.x-a.x)*dx+(p.y-a.y)*dy)/L2;
            if(t>0&&t<1) cuts.push(t);
          }
        }
      }
      cuts.sort((a,b)=>a-b);
      for(let j=1;j<cuts.length;j++) {
        const t0=cuts[j-1],t1=cuts[j];
        if(t1-t0<EPS||!pointInPolyOrOn(mix(a,b,(t0+t1)*.5),envelope)) continue;
        segments.push({featureId:f.id,segmentIndex:i,t0,t1,
          start:t0===0?a:mix(a,b,t0),end:t1===1?b:mix(a,b,t1)});
      }
    }
    const chains=[];
    for(const seg of segments) {
      const chain=chains.at(-1);
      if(chain&&length(chain.at(-1).end,seg.start)<EPS) chain.push(seg);
      else chains.push([seg]);
    }
    result.push({featureId:f.id,chains});
  }
  return result;
}
