// All distances are in the same model coordinates as the shoreline.
import {polygon,polygonArea,difference,intersection} from "../../geom/polygon_ops.js";
import {buildWetMask} from "./wet_mask.js";
import {worldFrame} from "./world_water.js";
import {islandShape,NECK} from "./coast_shapes.js";
import {areaQuery} from "./natural_clearance.js";

const saved=new WeakMap();
export function islandLand(world) {
  if (!islandShape(world.spec.coastShape)) return null;
  if (saved.has(world)) return saved.get(world);
  const {x,y}=world.spec.centre;
  const frame=[{x:x-2200,y:y-2200},{x:x+2200,y:y-2200},
    {x:x+2200,y:y+2200},{x:x-2200,y:y+2200}];
  const dry=difference(polygon(frame),buildWetMask(world,frame).polygons);
  const pt=worldFrame(world.spec).point;
  const tied=world.spec.coastShape==="tied_island";
  // The first isthmus transect in auditCoast separates island and neck.
  const body=tied ? intersection(dry,polygon([pt(-1000,NECK),pt(1000,NECK),
    pt(1000,600),pt(-1000,600)])) : dry;
  if (body.length!==1 || !areaQuery(body).has(world.spec.centre))
    throw Error("[coast] Invalid island body");
  const land={body,area:polygonArea(body),query:areaQuery(body),pt};
  saved.set(world,land);
  return land;
}

export function islandEnvelope(land) {
  if (land.ring) return land.ring;
  const {pt,area,body}=land;
  const rear=-415,front=218;
  function ring(width) {
    return Array.from({length:128},(_,i)=>{
      const a=2*Math.PI*i/128;
      return pt(width*Math.cos(a),(rear+front+(front-rear)*Math.sin(a))/2);
    });
  }
  // At every height, increasing the width only adds dry land.
  let lo=0,hi=640;
  const fits=w=>polygonArea(intersection(body,polygon(ring(w))))>=.865*area;
  if (!fits(hi)) throw Error("[coast] Island coverage is infeasible");
  for(let i=0;i<15;i++) {
    const mid=(lo+hi)/2;
    if (fits(mid)) hi=mid;
    else lo=mid;
  }
  return land.ring=ring(hi);
}

export function islandFields(land,partition,corridors) {
  const rest=difference(land.body,polygon(partition.envelope));
  const remainder=polygonArea(rest),cityArea=land.area-remainder;
  const coverage=cityArea/land.area;
  const polygons=difference(rest,corridors),totalArea=polygonArea(polygons);
  const accessArea=polygonArea(intersection(rest,corridors));
  const tol=Math.max(.02,land.area*1e-7);
  if (!(coverage>=.85 && coverage<=.95 && totalArea>0) ||
      Math.abs(cityArea-partition.dryArea)>tol ||
      Math.abs(cityArea+totalArea+accessArea-land.area)>tol)
    throw Error("[island] Invalid city, road or farm area");
  return {envelope:land.body[0].outer,polygons,totalArea,corridors,accessLand:rest,
    island:{dryArea:land.area,cityArea,coverage,accessArea}};
}
