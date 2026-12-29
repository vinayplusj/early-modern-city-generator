// The final mouth is in water. Each dry corner is where a channel bank
// meets the dry edge of the shoreline strip on the accepted mesh.
import {waterCapsule} from "../terrain/wet_mask.js";
import {pointSegmentDistance} from "../../geom/poly.js";
import {difference, polygonArea} from "../../geom/polygon_ops.js";

export const MOUTH_SPAN = 48;
const EPS = 1e-7, ANGLE_EPS = 1e-9;
const distance = (a,b) => Math.hypot(b.x-a.x,b.y-a.y);
const vector = (a,b) => ({x:b.x-a.x, y:b.y-a.y});
const cross = (a,b) => a.x*b.y-a.y*b.x;

// Walk the sampled line in model units. Skip duplicate samples.
function along(points, i, step, remaining) {
  for (; points[i+step]; i+=step) {
    const a=points[i], b=points[i+step], length=distance(a,b);
    if (length<=EPS) continue;
    if (length>=remaining) {
      const t=remaining/length;
      return {x:a.x+(b.x-a.x)*t, y:a.y+(b.y-a.y)*t};
    }
    remaining-=length;
  }
  return null;
}

export function mouthAngles(world, span=MOUTH_SPAN) {
  if (world?.kind!=="river_mouth" || !(span>0)) return null;
  const point=world.junctions?.find(j=>j.id==="mouth")?.point;
  const main=world.features?.find(f=>f.id==="main")?.points;
  const shore=world.features?.find(f=>f.id==="shoreline")?.points;
  if (!point || !main?.length || !shore?.length) return null;
  const i=shore.findIndex(p=>distance(p,point)<=EPS);
  const end=main.length-1;
  const j=distance(main[end],point)<=EPS ? end : 0;
  if (i<1 || i>=shore.length-1 || distance(main[j],point)>EPS) return null;
  const up=along(main,j,j ? -1 : 1,span);
  const rays=[along(shore,i,-1,span),along(shore,i,1,span)];
  if ([up,...rays].some(p=>!p || distance(p,point)<=EPS)) return null;

  // In canvas coordinates the first clockwise ray from upstream is
  // on the left when looking downstream. Ignore shoreline array order.
  const u=vector(point,up);
  const sides=rays.map(p=>{
    const v=vector(point,p);
    const bearing=(Math.atan2(cross(u,v),u.x*v.x+u.y*v.y)*180/Math.PI+360)%360;
    return {point:p,bearing,angle:Math.min(bearing,360-bearing)};
  }).sort((a,b)=>a.bearing-b.bearing);
  const [left,right]=sides;
  return {point,span,up,left,right,opposite:right.bearing-left.bearing};
}

// Match the dry mesh to the same stroke boundaries used by wet_mask.js.
// Cache only the nearby capsule outlines. No mask union or new mesh is needed.
export function mouthBanks(mesh, world, point) {
  const river=world.features?.find(f=>f.id==="main");
  const shore=world.features?.find(f=>f.id==="shoreline");
  const limit=6*river.width;
  function local(feature) {
    const parts=[], r=feature.width/2;
    for (let i=1; i<feature.points.length; i++) {
      const a=feature.points[i-1], b=feature.points[i];
      if (distance(a,b)>EPS && pointSegmentDistance(point,a,b)<=limit+2*r) {
        parts.push({a,b});
      }
    }
    return p=>{
      for (const part of parts) {
        const {a,b}=part;
        // Distance is only a quick filter. A very short bank edge can
        // lie close to both strokes. Test the actual outline to decide.
        const gap=pointSegmentDistance(p,a,b);
        if (gap<r-1e-5 || gap>2*r) continue;
        part.ring ??= waterCapsule(a,b,r)[0].outer;
        const ring=part.ring;
        if (ring.some((q,i)=>pointSegmentDistance(p,q,ring[(i+1)%ring.length])<=1e-5)) {
          return part;
        }
      }
      return null;
    };
  }
  const channel=local(river), coast=local(shore);
  const joins=new Map();
  for (const e of mesh.edges) {
    if (e.kind!=="waterBank" || e.halfEdges.length!==1 || e.length<=EPS) continue;
    const a=mesh.vertices[e.a], b=mesh.vertices[e.b];
    if (Math.min(distance(point,a),distance(point,b))>limit) continue;
    const mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
    const r=channel(mid), s=coast(mid);
    if (Boolean(r)===Boolean(s)) continue;
    const key=r ? "river" : "shore";
    for (const id of [e.a,e.b]) {
      if (!joins.has(id)) joins.set(id,{});
      joins.get(id)[key]=e;
    }
  }
  const banks={left:null,right:null};
  const reversed=distance(river.points[0],point)<=EPS;
  for (const [id,pair] of joins) {
    if (!pair.river || !pair.shore) continue;
    const p=mesh.vertices[id], d=distance(point,p), near=channel(p);
    if (d>limit || !near || !coast(p)) continue;
    const {a,b}=near;
    const upstream=reversed ? vector(a,b) : vector(b,a);
    const side=cross(upstream,vector(a,p))>0 ? "left" : "right";
    const face=mesh.faces[mesh.halfEdges[pair.shore.halfEdges[0]].face];
    const wardId=face.kind+":"+face.wardId;
    const old=banks[side];
    if (!old || d<old.distance || (d===old.distance && wardId<old.wardId)) {
      banks[side]={wardId,vertexId:id,point:p,distance:d,
        riverEdgeId:pair.river.id,shoreEdgeId:pair.shore.id};
    }
  }
  return banks;
}

const SIDES=["left","right"];
export function decideMouth(angles, banks, eligible) {
  const delta=angles.opposite>180+ANGLE_EPS;
  const beaches=SIDES.filter(side=>angles[side].angle<30-ANGLE_EPS);
  const assignments={}, notes=[];
  const candidates={};
  for (const side of SIDES) {
    const id=banks[side]?.wardId;
    if (id && (beaches.length ? !beaches.includes(side) : !delta)) continue;
    const reason=id ? eligible(id) : "no local dry bank";
    if (reason) notes.push(side+" bank, "+(id ? id+" · " : "")+reason);
    else candidates[side]=id;
  }
  if (beaches.length) {
    for (const side of beaches) {
      if (candidates[side]) assignments[candidates[side]]="beach";
    }
    if (delta) notes.push("Beach takes priority over the delta pair.");
  } else if (delta) {
    const {left,right}=candidates;
    if (left && right && left!==right) {
      assignments[left]="delta";
      assignments[right]="delta";
    } else notes.push("A delta needs two different eligible wards.");
  } else notes.push("Neither angle rule applies.");
  return {assignments,notes,delta,beaches};
}

// Run once before choosing the market. Use the same road, dock and
// defence masks as the urban land calculation.
export function withMouthLand(model, blocked) {
  const {water,mesh}=model;
  if (water.kind!=="river_mouth") return model;
  const angles=mouthAngles(water);
  const banks=angles ? mouthBanks(mesh,water,angles.point) : {};
  const free=new Map(), byId=new Map(model.wards.map(w=>[w.id,w]));
  function eligible(id) {
    const w=byId.get(id);
    if (w?.reserved) return "reserved for Bastions / Outworks";
    if (!w || w.kind!=="outer" || w.wallClass!=="extramural" || w.reserved ||
        w.specialTerrain || ["plaza","citadel"].includes(w.role)) return "protected ward";
    if (!free.has(id)) {
      const terrainPolygons=difference(w.polygons,blocked);
      free.set(id,{terrainPolygons,terrainArea:polygonArea(terrainPolygons)});
    }
    return free.get(id).terrainArea>EPS ? null : "no land outside protected works";
  }
  const result=angles ? decideMouth(angles,banks,eligible)
    : {assignments:{},notes:["The junction or a full sampling path is missing."],
       delta:false,beaches:[]};
  const areas={delta:0,beach:0};
  const wards=model.wards.map(w=>{
    const specialTerrain=result.assignments[w.id];
    if (!specialTerrain) return w;
    const land=free.get(w.id);
    areas[specialTerrain]+=land.terrainArea;
    return {...w,...land,specialTerrain,urbanArea:0};
  });
  const mouthLand={angles,banks,...result,areas};
  const shared={mouthLand,wards,wardFacts:Object.fromEntries(wards.map(w=>[w.id,w]))};
  return {...model,...shared,activeMap:{...model.activeMap,...shared}};
}
