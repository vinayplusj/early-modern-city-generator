// Clearance is measured against complete sampled segments and channel width.
// A smooth local offset moves natural water away from the protected hull.
import { buildWorldWater, worldFrame } from "./world_water.js";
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
  const seaInside=world.seaPolygon?protectedLoop.some(p=>pointInPolyOrOn(p,world.seaPolygon)):false;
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
    const gap=nearest-f.width/2;
    return {featureId:f.id,gap,width:f.width,ok:gap>=clearance-1e-7};
  });
  return {ok:!seaInside&&features.every(f=>f.ok),clearance,seaInside,features};
}

export function warpWorldWater(preliminary,protectedLoop,{clearance=18,maxIterations=12}={}) {
  if(!Number.isInteger(maxIterations)||maxIterations<1||maxIterations>100) {
    throw new Error("[worldWater] invalid warp iteration limit");
  }
  let world=preliminary;
  let audit=auditWorldWaterClearance(world,protectedLoop,clearance);
  // Return the same immutable geometry when there is nothing to move.
  if(audit.ok) return world;
  const {spec}=preliminary,frame=worldFrame(spec);
  const local=protectedLoop.map(frame.local);
  const reach=Math.max(...local.map(p=>Math.hypot(p.u,p.v)));
  const radius=Math.min(spec.extent*.8,Math.max(360,reach*3+clearance*3+100));
  if(reach+clearance+30>=radius) throw new Error("[worldWater] protected area exceeds warp support");
  let main=preliminary.warp.main,shore=preliminary.warp.shore;
  for(let i=0;i<maxIterations;i++) {
    for(const f of audit.features) {
      if(!f.ok) {
        const next=Math.max(12,(clearance-f.gap)*1.6);
        if(f.featureId==="shoreline") shore+=next;
        else main+=next;
      }
    }
    if(audit.seaInside) shore+=Math.max(15,clearance);
    // Prevent an implausible diversion approaching the frame edge.
    if(Math.max(main,shore)>spec.extent*.5) break;
    world=buildWorldWater(spec,{radius,main,shore});
    audit=auditWorldWaterClearance(world,protectedLoop,clearance);
    if(audit.ok) return world;
  }
  throw new Error("[worldWater] could not obtain protected clearance");
}
