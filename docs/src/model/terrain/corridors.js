// Evaluate each sampled path separately. A mouth or branch does not create
// an extra segment from the end of one path to the start of another.
import {pointInPolyOrOn,pointSegmentDistance} from "../../geom/poly.js";

export const ROAD_REACH=120;
export const ROAD_STRETCH=50;

// A repaired route still has to leave through the land that grew for it.
export function matchesGrowth(p,road,partition){
  if(!road)return true;
  return Math.hypot(p.x-road.point.x,p.y-road.point.y)<ROAD_REACH&&
    !pointInPolyOrOn(p,partition.previousEnvelope);
}

export function moveOut(p,c,extra){
  if(extra===0)return p;
  const k=extra/Math.hypot(p.x-c.x,p.y-c.y);
  return {x:p.x+(p.x-c.x)*k,y:p.y+(p.y-c.y)*k};
}

export function proximity(p,paths,reach){
  let best=reach;
  for(const {points} of paths)for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i];
    if(Math.min(a.x,b.x)>p.x+best||Math.max(a.x,b.x)<p.x-best||
       Math.min(a.y,b.y)>p.y+best||Math.max(a.y,b.y)<p.y-best)continue;
    best=Math.min(best,pointSegmentDistance(p,a,b));
  }
  return (1-(best/reach)**2)**2;
}
