// Clearance is measured against complete sampled segments and channel width.
// A smooth local offset moves natural water away from the protected hull.
import {
  assembleWorldWater, containsSea,
  buildWorldWater,
  worldFrame
} from "./world_water.js";
import {STROKE_SCALE} from "./wet_mask.js";
import { pointInPolyOrOn, pointSegmentDistance } from "../../geom/poly.js";
import { segmentIntersection } from "../../geom/intersections.js";

const edges = poly => poly.map((a,i)=>[a,poly[(i+1)%poly.length]]);
const finitePoint=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y);
function segmentDistance(a,b,c,d) {
  const hit=segmentIntersection(a,b,c,d);
  if(hit.type==="proper"||hit.type==="touch") return 0;
  return Math.min(pointSegmentDistance(a,c,d),pointSegmentDistance(b,c,d),
    pointSegmentDistance(c,a,b),pointSegmentDistance(d,a,b));
}

export function auditWorldWaterClearance(world,protectedLoop,clearance=0) {
  if(!Array.isArray(protectedLoop)||protectedLoop.length<3||
     !protectedLoop.every(finitePoint)||!Number.isFinite(clearance)||clearance<0) {
    throw new Error("[worldWater] invalid protected hull or clearance");
  }
  const boundary=edges(protectedLoop);
  const seaInside=protectedLoop.some(p=>containsSea(world,p));
  const features=world.features.map(f=>{
    let nearest=Infinity;
    if(pointInPolyOrOn(f.points[0],protectedLoop)) nearest=0;
    for(let i=1;i<f.points.length;i++) {
      const a=f.points[i-1],b=f.points[i];
      for(const [c,d] of boundary) {
        // A segment bounding box lower bound avoids expensive distance work
        // on world-scale samples once a nearer segment has been found.
        const dx=Math.max(0,Math.min(a.x,b.x)-Math.max(c.x,d.x),Math.min(c.x,d.x)-Math.max(a.x,b.x));
        const dy=Math.max(0,Math.min(a.y,b.y)-Math.max(c.y,d.y),Math.min(c.y,d.y)-Math.max(a.y,b.y));
        if(dx*dx+dy*dy>=nearest*nearest) continue;
        nearest=Math.min(nearest,segmentDistance(a,b,c,d));
      }
    }
    const gap=nearest-f.width/2*(world.sea ? STROKE_SCALE : 1);
    return {featureId:f.id,gap,width:f.width,ok:gap>=clearance-1e-7};
  });
  return {ok:!seaInside&&features.every(f=>f.ok),clearance,seaInside,features};
}

// Work in (station, height). Increase u across a river or v towards the sea.
// The upper edge of each inflated loop segment is a parallel line between
// two round end caps. Include the closing segment and vertical edges.
function clearanceProfile(loop,radius){
  const sides=[];
  for(const [a,b] of edges(loop)){
    const dx=b.t-a.t;
    if(Math.abs(dx)<1e-9)continue;
    const slope=(b.h-a.h)/dx,n=Math.hypot(1,slope);
    const shift=-radius*slope/n;
    sides.push({lo:Math.min(a.t,b.t)+shift,hi:Math.max(a.t,b.t)+shift,
      slope,intercept:a.h-slope*a.t+radius*n});
  }
  return t=>{
    let top=-Infinity;
    for(const p of loop){
      const d=t-p.t;
      if(Math.abs(d)<=radius)top=Math.max(top,p.h+Math.sqrt(radius*radius-d*d));
    }
    for(const e of sides)if(t>=e.lo&&t<=e.hi)top=Math.max(top,e.intercept+e.slope*t);
    return top;
  };
}

// Only conflicting segments seed a detour. A short taper on either side
// joins the untouched samples. Distances are along the original path.
const BLEND=36;
function divert(f,loop,frame,clearance,scale=1){
  if(!f)return null;
  const shore=f.id==="shoreline",pad=clearance+scale*f.width/2;
  const project=p=>{
    const {u,v}=frame.local(p);
    return shore?{t:u,h:v}:{t:v,h:u};
  };
  const local=loop.map(project);
  // A one-unit allowance protects the chords between sampled points.
  const profile=clearanceProfile(local,pad+1);
  const {points,arcLengths:s}=f,offset=new Float64Array(points.length);
  const boundary=edges(loop);
  const lo=Math.min(...local.map(p=>p.t))-pad;
  const hi=Math.max(...local.map(p=>p.t))+pad;
  const affected=new Set();
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i];
    const ta=project(a).t,tb=project(b).t;
    if(Math.max(ta,tb)<lo||Math.min(ta,tb)>hi)continue;
    if(pointInPolyOrOn(a,loop)||boundary.some(([c,d])=>
      Math.max(a.x,b.x)+pad>=Math.min(c.x,d.x)&&Math.max(c.x,d.x)+pad>=Math.min(a.x,b.x)&&
      Math.max(a.y,b.y)+pad>=Math.min(c.y,d.y)&&Math.max(c.y,d.y)+pad>=Math.min(a.y,b.y)&&
      segmentDistance(a,b,c,d)<pad)){
      affected.add(i-1);
      affected.add(i);
    }
  }
  if(!affected.size)return points;
  for(const i of affected){
    const {t,h}=project(points[i]),raise=profile(t)-h;
    if(!(raise>0))continue;
    let j=i;
    while(j>0&&s[i]-s[j-1]<BLEND)j--;
    for(;j<s.length&&s[j]-s[i]<BLEND;j++){
      const x=(s[j]-s[i])/BLEND;
      offset[j]=Math.max(offset[j],raise*(1-x*x)**2);
    }
  }
  return points.map((p,i)=>{
    if(!offset[i])return p;
    const {t,h}=project(p);
    return shore?frame.point(t,h+offset[i]):frame.point(h+offset[i],t);
  });
}

export function warpWorldWater(preliminary,protectedLoop,{clearance=18}={}){
  const audit=auditWorldWaterClearance(preliminary,protectedLoop,clearance);
  const {spec,kind}=preliminary,frame=worldFrame(spec);
  const joined=kind==="river_mouth"&&preliminary.junctions.length>0;
  if(audit.ok&&(kind!=="river_mouth"||joined))return preliminary;
  // A direct caller may supply a previously clipped mouth. The browser
  // supplies the uncut samples, including the channel beyond the old coast.
  const raw=joined?buildWorldWater(spec,{deferMouth:true}):preliminary;
  const get=id=>raw.features.find(f=>f.id===id);
  const scale=raw.sea ? STROKE_SCALE : 1;
  const shore=divert(get("shoreline"),protectedLoop,frame,clearance,scale);
  const main=divert(get("main"),protectedLoop,frame,clearance,scale);
  const world=assembleWorldWater(spec,{main,shore,tributary:get("tributary")?.points,
    warp:{mode:"local",blend:BLEND}});
  if(!auditWorldWaterClearance(world,protectedLoop,clearance).ok)
    throw Error("[worldWater] local clearance failed");
  return world;
}
