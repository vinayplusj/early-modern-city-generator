// Materialise the independent world-water mask within a requested envelope.
// Conservative polygonal capsules: a 24-sided circumscribed disc does not
// understate the physical round stroke radius. No full-world allocation.
import { polygon, intersection, unionAll, polygonArea } from "../../geom/polygon_ops.js";

const SIDES=24;
const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
function hull(points){
  const sorted=points.slice().sort((a,b)=>a.x-b.x||a.y-b.y);
  function chain(list){
    const out=[];
    for(const p of list){
      while(out.length>=2&&cross(out.at(-2),out.at(-1),p)<=0)out.pop();
      out.push(p);
    }
    return out.slice(0,-1);
  }
  return [...chain(sorted),...chain(sorted.reverse())];
}
export function waterCapsule(a,b,radius){
  if(!Number.isFinite(radius)||radius<=0)throw new Error("[wetPolygons] invalid radius");
  const R=radius/Math.cos(Math.PI/SIDES),points=[];
  for(const p of [a,b])for(let k=0;k<SIDES;k++){
    const t=2*Math.PI*k/SIDES+Math.PI/SIDES;
    points.push({x:p.x+R*Math.cos(t),y:p.y+R*Math.sin(t)});
  }
  return polygon(hull(points));
}
const bounds=ring=>({
  minX:Math.min(...ring.map(p=>p.x)),minY:Math.min(...ring.map(p=>p.y)),
  maxX:Math.max(...ring.map(p=>p.x)),maxY:Math.max(...ring.map(p=>p.y))
});
export function buildWetMask(world,envelope){
  const landFrame=polygon(envelope),bbox=bounds(envelope),parts=[];
  if(world.seaPolygon)parts.push(intersection(landFrame,polygon(world.seaPolygon)));
  let capsuleCount=0;
  for(const f of world.features){
    const capsules=[],r=f.width*.5;
    // Conservative bounds: circumscribed rather than inscribed support.
    const R=r/Math.cos(Math.PI/SIDES);
    for(let i=1;i<f.points.length;i++){
      const a=f.points[i-1],b=f.points[i];
      if(Math.min(a.x,b.x)-R>bbox.maxX||Math.max(a.x,b.x)+R<bbox.minX||
         Math.min(a.y,b.y)-R>bbox.maxY||Math.max(a.y,b.y)+R<bbox.minY)continue;
      capsules.push(waterCapsule(a,b,r));capsuleCount++;
    }
    if(capsules.length)parts.push(intersection(landFrame,unionAll(capsules)));
  }
  const polygons=unionAll(parts);
  return {polygons,bounds:bbox,sourceFeatures:world.features.map(f=>({id:f.id,width:f.width})),
    capsuleCount,wetArea:polygonArea(polygons)};
}
