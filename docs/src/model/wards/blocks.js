import {containsPolygon,polygonArea} from "../../geom/polygon_ops.js";
import {connectStreets,selectStreets} from "../roads/street_surfaces.js";
import {SECONDARY_HALF} from "../roads/street_widths.js";
import {areaQuery,mix} from "../terrain/natural_clearance.js";
import {carve} from "./buildable_land.js";
import {interiorFrontage,streetAccess,wardFrontage} from "./street_frontage.js";

const fail=msg=>{ throw Error("[blocks] "+msg); };
const AREA_EPS=.001, RADIUS=3;

// Probe inwards from a measured kerb. Return a witness, never an
// inference that a missed polygon cannot accommodate any building.
function room(model,polygon,frontage) {
  const land=areaQuery([polygon]);
  for (const f of frontage) {
    const base=f.planEdgeId==null;
    const g=base ? model.mesh.streetGraph : model.streetPlan;
    const e=g.edges[base ? f.edgeId : f.planEdgeId], a=g.nodes[e.a], b=g.nodes[e.b];
    const p=mix(a,b,(f.u0+f.u1)/2);
    const at=d=>({x:p.x-(b.y-a.y)*f.side*(f.offset+d)/e.length,
      y:p.y+(b.x-a.x)*f.side*(f.offset+d)/e.length});
    const centre=at(RADIUS+.01);
    if (land.inside(centre,centre,RADIUS) && land.inside(at(.0001),centre))
      return {centre,radius:RADIUS};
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

function classify(model,w,p,{remain,paths},boundary,access) {
  const inner=interiorFrontage(model.streetPlan,paths,access);
  return remain.map((polygon,index)=>{
    const area=polygonArea([polygon]), frontage=[...boundary(polygon),...inner(polygon)];
    if (!(area>0)) fail("Zero area in "+w.id);
    const fit=room(model,polygon,frontage);
    const status=!frontage.length ? "pending" : fit ? "block" : "review";
    return {id:w.id+"/"+p.id+"/"+index,wardId:w.id,pieceId:p.id,
      polygon,area,frontage,fit,status};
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
  const {cuts,accepted,rejected,access,junctionNodeIds}=prepare(model,streetAccess(model));
  const byWard={}, totals=measures();
  for (const w of model.wards) {
    const source=buildable.byWard[w.id];
    const boundary=source.pieces.length ? wardFrontage(model.mesh,w,access) : null;
    const local=accepted.filter(r=>r.path.wardId===w.id);
    const r=byWard[w.id]={...measures(),cells:[],pathIds:local.map(a=>a.path.id)};
    for (const p of source.pieces) {
      const cut=cuts.get(p), cells=classify(model,w,p,cut,boundary,access);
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
  const blockPlan={byWard,totals,pathIds,rejected,junctionNodeIds,audit};
  return {...model,blockPlan,activeMap:{...model.activeMap,blockPlan}};
}
