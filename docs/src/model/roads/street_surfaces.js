import {difference,polygonArea} from "../../geom/polygon_ops.js";
import {pointSegmentDistance} from "../../geom/poly.js";
import {areaQuery,distance} from "../terrain/natural_clearance.js";
import {STROKE_SCALE,waterCapsule} from "../terrain/wet_mask.js";
import {PRIMARY_HALF,SECONDARY_HALF} from "./street_widths.js";

const PAD=SECONDARY_HALF*STROKE_SCALE;

// Collapse straight splits only in the surface calculation. Keep the
// original junctions and path order for traversal and kerb references.
function runs(plan,p) {
  const ids=p.nodeIds, out=[];
  for (let i=0,j;i<ids.length-1;i=j) {
    j=i+1;
    const a=plan.nodes[ids[i]];
    while (j+1<ids.length) {
      const b=plan.nodes[ids[j+1]];
      if (ids.slice(i+1,j+1).some(k=>pointSegmentDistance(plan.nodes[k],a,b)>1e-6))
        break;
      j++;
    }
    const b=plan.nodes[ids[j]];
    out.push({a,b,nodeIds:ids.slice(i,j+1),shape:waterCapsule(a,b,SECONDARY_HALF)});
  }
  for (const j of plan.sharedJunctions) {
    if (!j.pathIds.includes(p.id)) continue;
    const first=ids[0]===j.nodeId;
    const kerbId=first ? ids[1] : ids.at(-2);
    const origin=plan.nodes[j.nodeId], kerb=plan.nodes[kerbId];
    const dx=kerb.x-origin.x, dy=kerb.y-origin.y;
    const ownSide=q=>(q.x-origin.x)*dx+(q.y-origin.y)*dy>=-1e-6;
    for (const part of out) {
      if (part.nodeIds.includes(kerbId) && ownSide(part.a) && ownSide(part.b))
        part.portals=[...(part.portals ?? []),j.nodeId];
    }
  }
  return out;
}

// A landing can straddle consecutive samples of the same street.
// Consider adjoining edges starting within four units. Stop at junctions.
function approaches(p,g,access) {
  const ids=new Set();
  for (const {edgeId,u} of p.ends) {
    const e=g.edges[edgeId];
    ids.add(edgeId);
    for (let [v,d] of [[e.a,u*e.length],[e.b,(1-u)*e.length]]) {
      let previous=edgeId;
      while (d<4 && g.adj[v].length===2) {
        const step=g.adj[v].find(s=>s.edgeId!==previous);
        const next=g.edges[step.edgeId];
        if (next.role!==e.role || !(access.serves(next)||access.isolated(next))) break;
        ids.add(next.id);
        previous=next.id;
        v=step.to;
        d+=next.length;
      }
    }
  }
  return [...ids].map(id=>{
    const e=g.edges[id], width=e.role==="primary" ? PRIMARY_HALF : SECONDARY_HALF;
    // Extra tolerance applies to this containment test only.
    const a=g.nodes[e.a],b=g.nodes[e.b];
    return {a,b,pad:(width+1e-5)*STROKE_SCALE,shape:waterCapsule(a,b,width+1e-5)};
  });
}

function checkSurface(model,p,parts,env) {
  const {g,dry,access,walk}=env, {market}=model;
  const host=model.buildable.byWard[p.wardId].pieces[p.pieceId];
  const portals=approaches(p,g,access);
  let escaped=0;
  for (const {a,b,shape} of parts) {
    if (!dry.inside(a,b,PAD) || !access.clear(a,b,PAD)) return "clearance";
    if (walk && (pointSegmentDistance(market.point,a,b)<=market.radius+PAD ||
        !walk.outside(a,b,PAD))) return "market";
    let rest=shape;
    for (const z of portals) {
      if (!rest.length) break;
      if (apart(a,b,z.a,z.b,z.pad+PAD)) continue;
      rest=difference(rest,z.shape);
    }
    escaped+=polygonArea(difference(rest,[host.polygon]));
    if (escaped>1e-5) return "outside";
  }
}

function apart(a,b,c,d,gap) {
  return Math.max(a.x,b.x)+gap<Math.min(c.x,d.x) ||
    Math.max(c.x,d.x)+gap<Math.min(a.x,b.x) ||
    Math.max(a.y,b.y)+gap<Math.min(c.y,d.y) ||
    Math.max(c.y,d.y)+gap<Math.min(a.y,b.y);
}

// The input is already planar. A crossing has a common node. Otherwise
// the shortest distance between these runs occurs at an endpoint.
function conflict(parts,prior) {
  for (const r of parts) for (const s of prior) {
    if (apart(r.a,r.b,s.a,s.b,2*PAD) || r.nodeIds.some(id=>s.nodeIds.includes(id))) continue;
    if (r.portals?.some(id=>s.portals?.includes(id))) continue;
    if (Math.min(pointSegmentDistance(r.a,s.a,s.b),pointSegmentDistance(r.b,s.a,s.b),
        pointSegmentDistance(s.a,r.a,r.b),pointSegmentDistance(s.b,r.a,r.b))<=2*PAD)
      return true;
  }
  return false;
}


// Retain the base graph and the preview. Travel is a filtered walk in
// the preview ID space, including legitimate through routes and bridges.
export function connectStreets(model,access,accepted) {
  const {streetPlan:plan,mesh:{streetGraph:g}}=model;
  const paths=new Set(accepted.map(r=>r.path.id));
  const retained=e=>e.baseEdgeId!=null || paths.has(e.planId);
  const travel=e=>e.baseEdgeId!=null ? access.canTravel(g.edges[e.baseEdgeId]) :
    paths.has(e.planId);
  const first=g.edges[g.adj[access.start][0].edgeId];
  const start=plan.basePaths[first.id].nodeIds.at(first.a===access.start ? 0 : -1);
  if (distance(g.nodes[access.start],plan.nodes[start])>1e-5)
    throw Error("[blocks] Plaza mismatch");
  const seen=new Set([start]);
  for (const v of seen) for (const s of plan.adj[v])
    if (travel(plan.edges[s.edgeId])) seen.add(s.to);
  const junctionNodeIds=[];
  for (const {nodeId} of plan.junctions) {
    const row=plan.adj[nodeId].filter(s=>retained(plan.edges[s.edgeId]));
    if (row.length>=3 && row.some(s=>plan.edges[s.edgeId].planId!=null))
      junctionNodeIds.push(nodeId);
  }
  for (const {path} of accepted)
    if (!path.nodeIds.every(id=>seen.has(id))) throw Error("[blocks] Detached path "+path.id);
  const serves=e=>access.serves(e) ||
    (access.isolated(e) && seen.has(plan.basePaths[e.id].nodeIds[0]));
  return {access:{clear:access.clear,serves},junctionNodeIds,
    network:{start,retained,travel,seen}};
}

export function selectStreets(model,access) {
  const {streetPlan:plan,market}=model;
  const env={access,g:model.mesh.streetGraph,dry:areaQuery(model.activeMap.dryLandscape),
    walk:market.point ? areaQuery(waterCapsule(market.point,market.entrance,PRIMARY_HALF)) : null};
  const accepted=[],rejected=[],kept=[];
  // Ward streets emits access links first and a single fan per radial piece.
  // Group by the actual hub so an incomplete fan cannot leave a stub.
  const fans=new Map(), groups=[];
  for (const p of plan.paths) {
    if (p.kind!=="radial") { groups.push([p]); continue; }
    const hub=p.nodeIds.at(-1);
    if (!fans.has(hub)) { fans.set(hub,[]); groups.push(fans.get(hub)); }
    fans.get(hub).push(p);
  }
  for (const group of groups) {
    const staged=[], local=[];
    for (const path of group) {
      const parts=runs(plan,path);
      let reason;
      try {
        reason=checkSurface(model,path,parts,env);
      } catch (err) {
        if (err.message!=="[polygonOps] open overlay boundary") throw err;
        reason="overlay";
      }
      if (!reason && (conflict(parts,kept)||conflict(parts,local))) reason="near";
      if (reason) rejected.push({pathId:path.id,reason});
      else { staged.push({path,parts}); local.push(...parts); }
    }
    if (group[0].kind==="radial" && staged.length<3) {
      for (const {path} of staged) rejected.push({pathId:path.id,reason:"hub"});
    } else { accepted.push(...staged); kept.push(...local); }
  }
  return {accepted,rejected};
}
