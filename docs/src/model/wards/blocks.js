import {containsPolygon,polygonArea} from "../../geom/polygon_ops.js";
import {connectStreets,selectStreets} from "../roads/street_surfaces.js";
import {pointSegmentDistance} from "../../geom/poly.js";
import {PRIMARY_HALF,SECONDARY_HALF} from "../roads/street_widths.js";
import {areaQuery,distance,mix} from "../terrain/natural_clearance.js";
import {waterCapsule} from "../terrain/wet_mask.js";
import {blockLimits,blockSize} from "./block_rules.js";
import {carve} from "./buildable_land.js";
import {interiorFrontage,streetAccess,wardFrontage} from "./street_frontage.js";

const fail=msg=>{ throw Error("[blocks] "+msg); };
const AREA_EPS=.001, RADIUS=3;

// Try every midpoint before trying the two quarter points.
// The index and u refer to the unchanged frontage array and its source edge.
function room(model,polygon,frontage,{ward,access,walk}) {
  if (!frontage.length) return null;
  const land=areaQuery([polygon]), {market}=model;
  for (const fraction of [.5,.25,.75]) {
    for (const [frontageIndex,f] of frontage.entries()) {
      const g=f.planEdgeId==null ? model.mesh.streetGraph : model.streetPlan;
      const e=g.edges[f.planEdgeId ?? f.edgeId], a=g.nodes[e.a], b=g.nodes[e.b];
      const u=f.u0+(f.u1-f.u0)*fraction;
      const road=mix(a,b,u);
      const at=d=>({x:road.x-(b.y-a.y)*f.side*(f.offset+d)/e.length,
        y:road.y+(b.x-a.x)*f.side*(f.offset+d)/e.length});
      const entry=at(.0001), centre=at(RADIUS+.01);
      if (!land.inside(centre,centre,RADIUS) || !land.inside(entry,centre)) continue;

      // The original frontage check certified only the midpoint crossing.
      if (!ward.inside(mix(road,entry,1e-5),entry) || !access.clear(road,centre)) continue;
      if (walk && (distance(centre,market.point)<=RADIUS+market.radius ||
          pointSegmentDistance(market.point,road,centre)<=market.radius ||
          !walk.outside(centre,centre,RADIUS) || !walk.outside(road,centre))) continue;
      return {centre,radius:RADIUS,frontageIndex,u};
    }
  }
  return null;
}

// First settle all geometry. Only then may a connector change reachability.
function partition(p,rows) {
  const parts=rows.flatMap(r=>r.parts);
  let remain,addedArea=0;
  try {
    remain=carve([p.polygon],parts.map(r=>r.shape),area=>{ addedArea+=area; });
  } catch (err) {
    if (err.message!=="[polygonOps] open overlay boundary") throw err;
    return {reason:"overlay"};
  }
  if (!(Math.abs(addedArea+polygonArea(remain)-p.area)<=AREA_EPS))
    return {reason:"balance"};
  const land=areaQuery(remain);
  for (const {a,b} of parts)
    if (!land.outside(a,b,SECONDARY_HALF-1e-5)) return {reason:"width"};
  // Cutting out the network adds E - V_internal to components minus holes.
  const nodes=new Set(rows.flatMap(r=>r.path.nodeIds));
  const expected=1-p.polygon.holes.length-nodes.size+
    rows.reduce((n,r)=>n+r.path.edgeIds.length+r.path.ends.length,0);
  const actual=remain.reduce((n,r)=>n+1-r.holes.length,0);
  if (!remain.length || actual!==expected) return {reason:"faces"};
  return {remain,addedArea};
}

function prepare(model,initial) {
  const {accepted:proposed,rejected}=selectStreets(model,initial);
  const cuts=new Map(), accepted=[];
  for (const w of model.wards) for (const p of model.buildable.byWard[w.id].pieces) {
    const rows=proposed.filter(r=>r.path.wardId===w.id && r.path.pieceId===p.id);
    const cut=rows.length ? partition(p,rows) : null;
    if (cut && !cut.reason) {
      accepted.push(...rows);
      cuts.set(p,{...cut,paths:rows.map(r=>r.path)});
    } else {
      for (const {path} of rows) rejected.push({pathId:path.id,reason:cut.reason});
      cuts.set(p,{remain:[p.polygon],addedArea:0,paths:[]});
    }
  }
  accepted.sort((a,b)=>a.path.id-b.path.id);
  rejected.sort((a,b)=>a.pathId-b.pathId);
  if (accepted.length+rejected.length!==model.streetPlan.paths.length)
    fail("Missing path decision");
  return {cuts,accepted,rejected,...connectStreets(model,initial,accepted)};
}
function classify(model,w,p,{remain,paths},boundary,checks) {
  const inner=interiorFrontage(model.streetPlan,paths,checks.access);
  return remain.map((polygon,index)=>{
    const area=polygonArea([polygon]), frontage=[...boundary(polygon),...inner(polygon)];
    if (!(area>0)) fail("Zero area in "+w.id);
    const size=blockSize(polygon,area,checks.limits);
    const testFit=frontage.length>0 && !size.reasons.length;
    const fit=testFit ? room(model,polygon,frontage,checks) : null;
    if (testFit && !fit) size.reasons.push("noFit");
    const status=!frontage.length ? "pending" : fit ? "block" : "review";
    return {id:w.id+"/"+p.id+"/"+index,wardId:w.id,pieceId:p.id,
      polygon,area,frontage,size,fit,status};

  });
}

function checkFrontage(model,cells) {
  const groups=new Map();
  for (const c of cells) for (const f of c.frontage) {
    const base=f.planEdgeId==null;
    const e=base ? model.mesh.streetGraph.edges[f.edgeId] :
      model.streetPlan.edges[f.planEdgeId];
    if (!(f.u0>=0 && f.u0<f.u1 && f.u1<=1 &&
        Math.abs(f.length-(f.u1-f.u0)*e.length)<1e-5 &&
        (base ? model.mesh.halfEdges[f.halfEdgeId].edgeId===f.sourceEdgeId :
          e.planId===f.pathId))) fail("Bad kerb on "+c.id);
    const k=(base ? "base/" : "plan/")+e.id+"/"+f.side;
    if (!groups.has(k)) groups.set(k,[]);
    groups.get(k).push([f.u0*e.length,f.u1*e.length]);
  }
  for (const spans of groups.values()) {
    spans.sort((a,b)=>a[0]-b[0]);
    for (let i=1;i<spans.length;i++)
      if (spans[i-1][1]-spans[i][0]>1e-5) fail("Duplicate kerb");
  }
}

const measures=()=>({addedArea:0,blockArea:0,reviewArea:0,pendingArea:0,
  blockCount:0,reviewCount:0,pendingCount:0,connectedPieces:0});
export function withBlocks(model) {
  const {market,buildable,streetPlan}=model;
  if (!streetPlan?.audit.ok || !buildable?.audit.ok) fail("Incomplete inputs");
  const walk=market.point
    ? areaQuery(waterCapsule(market.point,market.entrance,PRIMARY_HALF)) : null;
  const {cuts,accepted,rejected,access,junctionNodeIds}=prepare(model,streetAccess(model),walk);
  const byWard={}, totals=measures();
  for (const w of model.wards) {
    const source=buildable.byWard[w.id];
    const boundary=source.pieces.length ? wardFrontage(model.mesh,w,access) : null;
    const local=accepted.filter(r=>r.path.wardId===w.id);
    const limits=source.pieces.length ? blockLimits(w.urbanUse) : null;
    const r=byWard[w.id]={...measures(),limits,cells:[],pathIds:local.map(a=>a.path.id)};
    const checks={ward:areaQuery(w.polygons),access,walk,limits};

    for (const p of source.pieces) {
      const cut=cuts.get(p), cells=classify(model,w,p,cut,boundary,checks);
      r.addedArea+=cut.addedArea;
      r.cells.push(...cells);
      if (!p.served && cells.length && cells.every(c=>c.frontage.length))
        r.connectedPieces++;
    }
    for (const c of r.cells) {
      r[c.status+"Area"]+=c.area;
      r[c.status+"Count"]++;
    }
    const sum=r.addedArea+r.blockArea+r.reviewArea+r.pendingArea;
    if (Math.abs(sum-source.netArea)>AREA_EPS) fail("Area balance in "+w.id);
    for (const k of Object.keys(totals)) totals[k]+=r[k];
  }
  const all=Object.values(byWard).flatMap(r=>r.cells);
  checkFrontage(model,all);
  const site=market.point && byWard[market.wardId].cells.find(c=>
    containsPolygon([c.polygon],market.point));
  if (market.point && !site?.frontage.some(f=>f.role==="primary" &&
      model.mesh.streetGraph.edges[f.edgeId].activeEdgeId===market.edgeId))
    fail("Lost market access");
  const pathIds=accepted.map(r=>r.path.id);
  const audit={ok:true,cellCount:all.length,marketCellId:site?.id ?? null};
  const kept=new Set(pathIds), nodes=new Set(junctionNodeIds);
  const sharedJunctions=streetPlan.sharedJunctions.filter(j=>
    nodes.has(j.nodeId) && j.pathIds.every(id=>kept.has(id)));
  const blockPlan={byWard,totals,pathIds,rejected,junctionNodeIds,sharedJunctions,audit};
  return {...model,blockPlan,activeMap:{...model.activeMap,blockPlan}};
}
