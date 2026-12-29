// Materialise the independent world-water mask within a requested envelope.
// Conservative polygonal capsules: a 24-sided circumscribed disc does not
// understate the physical round stroke radius. No full-world allocation.
import { polygon, intersection, unionAll, polygonArea } from "../../geom/polygon_ops.js";

const SIDES=24;
export const STROKE_SCALE=1/Math.cos(Math.PI/SIDES);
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
// Cache only immutable water. Every frame vertex matters, including
// intermediate vertices on an irregular city boundary.
const maskSets=new WeakMap();
export function buildWetMask(world,envelope) {
  if (!Object.isFrozen(world)) return computeMask(world,envelope);
  let store=maskSets.get(world);
  if (!store) {
    store={frames:new Map(),strokes:new Map()};
    maskSets.set(world,store);
  }
  const key=JSON.stringify(envelope.map(p=>[p.x,p.y]));
  if (store.frames.has(key)) return store.frames.get(key);
  const result=computeMask(world,envelope,store.strokes);
  if (store.frames.size>=6) store.frames.delete(store.frames.keys().next().value);
  store.frames.set(key,result);
  return result;
}

function computeMask(world,envelope,strokes){
  const landFrame=polygon(envelope),bbox=bounds(envelope),parts=[];
  if (world.seaPolygon) {
    parts.push(intersection(landFrame,world.sea ?? polygon(world.seaPolygon)));
  }
  let capsuleCount=0;
  for(const f of world.features){
    const ids=[],r=f.width*.5;
    // Conservative bounds: circumscribed rather than inscribed support.
    const R=r/Math.cos(Math.PI/SIDES);
    for(let i=1;i<f.points.length;i++){
      const a=f.points[i-1],b=f.points[i];
      if(Math.min(a.x,b.x)-R>bbox.maxX||Math.max(a.x,b.x)+R<bbox.minX||
         Math.min(a.y,b.y)-R>bbox.maxY||Math.max(a.y,b.y)+R<bbox.minY)continue;
      ids.push(i);
    }
    if (!ids.length) continue;
    capsuleCount+=ids.length;
    // Different frames can select the same ordered set of river segments.
    // Reuse their union, then clip it to the requested frame.
    const key=JSON.stringify([world.features.indexOf(f),ids]);
    let stroke=strokes?.get(key);
    if (!stroke) {
      stroke=unionAll(ids.map(i=>waterCapsule(f.points[i-1],f.points[i],r)));
      if (strokes) {
        if (strokes.size>=12) strokes.delete(strokes.keys().next().value);
        strokes.set(key,stroke);
      }
    }
    parts.push(intersection(landFrame,stroke));
  }
  const polygons=unionAll(parts);
  return {polygons,bounds:bbox,sourceFeatures:world.features.map(f=>({id:f.id,width:f.width})),
    capsuleCount,wetArea:polygonArea(polygons)};
}
