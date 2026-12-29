// Keep the initial ring in radial order through growth. Subtract water later.
import {pointInPoly,pointSegmentDistance} from "../../geom/poly.js";
import {polygon} from "../../geom/polygon_ops.js";
import {areaQuery} from "./natural_clearance.js";
import {loopSelfIntersectionCount} from "../../geom/loop_metrics.js";
import {moveOut,proximity,ROAD_REACH,ROAD_STRETCH} from "./corridors.js";
import {worldFrame} from "./world_water.js";
import {islandLand,islandEnvelope} from "./island_land.js";
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const fail=msg=>{throw new Error("[outerEnvelope] "+msg);};

function encloses(ring,p,pad=0){
  return pointInPoly(p,ring)&&ring.every((a,i)=>
    pointSegmentDistance(p,a,ring[(i+1)%ring.length])>pad+1e-6);
}

function stretchUntil(ring,c,weights,limit,accept){
  const stretch=h=>ring.map((p,i)=>moveOut(p,c,h*weights[i]));
  let lo=0,hi=Math.min(...weights.map((w,i)=>w>0?(limit-dist(ring[i],c))/w:Infinity));
  if(!Number.isFinite(hi)||hi<=0||!accept(stretch(hi)))fail("insufficient world extent");
  // Every vertex moves out along its original ray, so the rings are nested.
  for(let i=0;i<24;i++){
    const mid=(lo+hi)/2;
    if(accept(stretch(mid)))hi=mid;
    else lo=mid;
  }
  return stretch(hi);
}

function protectInner(ring,c,loop,limit){
  function fits(points,pad){
    const area=areaQuery(polygon(points));
    return loop.every((p,i)=>area.inside(p,loop[(i+1)%loop.length],pad));
  }
  if(fits(ring,1e-6))return ring;
  // Scale the entire shape only when it cuts the protected Inner City.
  return stretchUntil(ring,c,ring.map(p=>dist(p,c)),limit,r=>fits(r,80));
}

function reachWater(ring,c,target,pad,limit){
  if(encloses(ring,target))return ring;
  const d=dist(c,target);
  if(!(d>0))fail("invalid water target");
  // The squared cosine tapers to zero at 90 degrees. The far side stays fixed.
  const weights=ring.map(p=>{
    const dot=(p.x-c.x)*(target.x-c.x)+(p.y-c.y)*(target.y-c.y);
    return Math.max(0,dot/(dist(p,c)*d))**2;
  });
  return stretchUntil(ring,c,weights,limit,r=>encloses(r,target,pad));
}

export function buildOuterEnvelope({worldWater:world,centre=world.spec.centre,
  protectedLoop,initialBoundary,previousEnvelope,growthRoads}){
  const limit=world.spec.extent*.75;
  let ring=previousEnvelope??initialBoundary;
  const land=islandLand(world);
  if (land && !previousEnvelope) ring=islandEnvelope(land);
  if(!Array.isArray(ring)||ring.length<3||loopSelfIntersectionCount(ring))
    fail("missing or invalid stretched footprint");
  for(const [i,p] of ring.entries()){
    const q=ring[(i+1)%ring.length];
    const cross=(p.x-centre.x)*(q.y-centre.y)-(p.y-centre.y)*(q.x-centre.x);
    if(!(cross>0)||!(dist(p,centre)<=limit))fail("invalid radial order or extent");
  }
  if(previousEnvelope){
    if(!growthRoads?.length)fail("missing growth roads");
    // Extend every dry exit in its approach direction. Shared exits use
    // the strongest local pull, so they cannot double the expansion.
    ring=ring.map(p=>moveOut(p,centre,(land ? 20 : ROAD_STRETCH)*proximity(p,growthRoads,ROAD_REACH)));
  }else if (land) {
    if (!areaQuery(polygon(ring)).has(centre) ||
        !protectedLoop.every(p=>encloses(ring,p))) fail("island cuts the protected city");
  }else{
    // Look partway along the proposed extension. This follows both
    // ends of a shoreline, river bends and individual tributaries.
    ring=ring.map(p=>moveOut(p,centre,100*proximity(moveOut(p,centre,100),world.features,200)));
    ring=protectInner(ring,centre,protectedLoop,limit);
    for(const j of world.junctions)ring=reachWater(ring,centre,j.point,55,limit);
    for(const f of world.features){
      // The mainland, far island edge and lagoon barrier are not city targets.
      let targets=f.points;
      if (world.sea && f.id==="shoreline") {
        const frame=worldFrame(world.spec);
        targets=f.points.filter(p=>{
          const {u,v}=frame.local(p);
          return Math.abs(u)<=420 && v>=-50 && v<=420;
        });
        if (!targets.length) fail("missing local shore");
      }
      if(targets.some(p=>pointInPoly(p,ring)))continue;
      const near=targets.reduce((a,b)=>dist(a,centre)<=dist(b,centre)?a:b);
      ring=reachWater(ring,centre,near,65,limit);
    }
  }
  if(ring.some(p=>!(dist(p,centre)<=limit))||world.junctions.some(j=>!encloses(ring,j.point)))
    fail("boundary lost a junction or exceeded the world extent");
  return ring;
}
