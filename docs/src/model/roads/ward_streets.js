import {pointSegmentDistance} from "../../geom/poly.js";
import {segmentIntersection} from "../../geom/intersections.js";
import {areaQuery,distance,mix} from "../terrain/natural_clearance.js";
import {STROKE_SCALE,waterCapsule} from "../terrain/wet_mask.js";
import {streetAccess,wardFrontage} from "../wards/street_frontage.js";
import {PRIMARY_HALF,SECONDARY_HALF} from "./street_widths.js";
import {landing,patternFor,proposals,ribbonCrossings} from "./street_patterns.js";
import {blockLimits,blockSize} from "../wards/block_rules.js";
import {planGraph} from "./plan_graph.js";
import {alignEnds,LANDING_GAP} from "./shared_junctions.js";
import {withBlocks} from "../wards/blocks.js";

const PAD=SECONDARY_HALF*STROKE_SCALE;
const midpoint=(g,f)=>landing(g,f,(f.u0+f.u1)/2);
const ports=r=>r.b ? [r.a,r.b] : [r.a];
const routePoints=r=>[r.a.road,r.a.curb,...r.mids,...(r.b ? [r.b.curb,r.b.road] : [])];

// The end connectors lie in existing street space. Only the middle part
// belongs to the 7.3 interior. Test each complete segment, including holes.
function feasible(job,route,env) {
  const {a,b}=route, line=routePoints(route);
  const ends=ports(route);
  for (const port of ends) {
    const {road,curb}=port;
    if (env.busy.some(z=>z!==port.occupied && distance(road,z)<LANDING_GAP) ||
        !job.land.inside(mix(road,curb,1e-5),curb)) return false;
  }
  for (let i=1;i<line.length;i++) {
    const x=line[i-1],y=line[i],L=distance(x,y);
    if (L<1e-4 || !env.dry.inside(x,y,PAD) || !env.access.clear(x,y,PAD)) return false;
    const m=env.market;
    if (m.point && (pointSegmentDistance(m.point,x,y)<=m.radius+PAD ||
        !env.walk.outside(x,y,PAD))) return false;
    if (i===1 || (b && i===line.length-1)) continue;
    if (L<5 || !job.region.inside(mix(x,y,.0001/L),mix(y,x,.0001/L))) return false;
    // Leave a short transition at either end where the new street meets a curb.
    const left=i===2 ? 2/L : 0, right=b && i===line.length-2 ? 2/L : 0;
    if (!job.region.inside(mix(x,y,left),mix(y,x,right),PAD)) return false;
  }
  return !b || distance(a.road,b.road)>=8;
}

// Overlap the two face-owned ranges on the same unreachable dry edge.
// A possible link through a served neighbour has priority over regular streets.
function firstLink(target,jobs,env) {
  const options=[];
  for (const f of target.isolated) for (const host of jobs) {
    if (!host.p.served || host.w.id===target.w.id) continue;
    for (const h of host.isolated) {
      if (f.edgeId!==h.edgeId || f.halfEdgeId===h.halfEdgeId) continue;
      const lo=Math.max(f.u0,h.u0), hi=Math.min(f.u1,h.u1);
      if ((hi-lo)*env.g.edges[f.edgeId].length<=1e-5) continue;
      const u=(lo+hi)/2, far=landing(env.g,f,u), b=landing(env.g,h,u);
      if (!target.land.inside(mix(far.road,far.curb,1e-5),far.curb) ||
          !env.access.clear(far.road,far.curb,PAD)) continue;
      for (const src of host.p.frontage) {
        const a=midpoint(env.g,src);
        options.push({host,route:{a,b,mids:[]},far:far.ref,length:distance(a.curb,b.curb)});
      }
    }
  }
  options.sort((x,y)=>x.length-y.length || x.route.a.ref.edgeId-y.route.a.ref.edgeId ||
    x.route.b.ref.edgeId-y.route.b.ref.edgeId);
  const direct=options.find(o=>feasible(o.host,o.route,env));
  if (direct) return direct;
  // If all straight links fail, try a single bend of at most 90 degrees.
  for (const o of options) {
    if (o.length<12) continue;
    const {a,b}=o.route, centre=mix(a.curb,b.curb,.5);
    const x=(b.curb.x-a.curb.x)/o.length, y=(b.curb.y-a.curb.y)/o.length;
    for (const shift of [6,-6,12,-12,18,-18]) {
      if (2*Math.abs(shift)>o.length) continue;
      const mid={x:centre.x-shift*y,y:centre.y+shift*x};
      if (!o.host.region.has(mid)) continue;
      const route={a,b,mids:[mid]};
      if (feasible(o.host,route,env)) return {...o,route};
    }
  }
}

// A new entrance may also connect other pieces along the same dry streets.
// The predecessor chain stores base street IDs, never drawing coordinates.
function shareLink(linkId,first,jobs,{g,access}) {
  const prev=new Map([[first,null]]);
  for (const id of prev.keys()) {
    const e=g.edges[id];
    for (const n of [e.a,e.b]) for (const s of g.adj[n]) {
      if (!prev.has(s.edgeId) && access.isolated(g.edges[s.edgeId]))
        prev.set(s.edgeId,id);
    }
  }
  for (const job of jobs) {
    if (job.p.served || job.record.linkId!=null) continue;
    const f=job.isolated.find(x=>prev.has(x.edgeId));
    if (!f) continue;
    const edgeIds=[];
    for (let k=f.edgeId;k!=null;k=prev.get(k)) edgeIds.push(k);
    job.record.linkId=linkId;
    job.record.via={edgeIds:edgeIds.reverse(),landing:midpoint(g,f).ref};
  }
}

// Two collinear approaches may meet at a point, but cannot share length.
function overlapsRoute(route,routes) {
  const line=routePoints(route);
  for (let i=1;i<line.length;i++) {
    const a=line[i-1], b=line[i];
    const axis=Math.abs(b.x-a.x)>=Math.abs(b.y-a.y) ? "x" : "y";
    const lo=Math.min(a[axis],b[axis]), hi=Math.max(a[axis],b[axis]);
    for (const {points} of routes) for (let j=1;j<points.length;j++) {
      const c=points[j-1], d=points[j];
      if (segmentIntersection(a,b,c,d).type!=="collinear") continue;
      const left=Math.max(lo,Math.min(c[axis],d[axis]));
      const right=Math.min(hi,Math.max(c[axis],d[axis]));
      if (right-left>1e-7) return true;
    }
  }
  return false;
}

export function withStreetPlan(model) {
  const {mesh,buildable,market}=model, g=mesh.streetGraph;
  if (!buildable?.audit.ok) throw Error("[streetPlan] Missing buildable land");
  const access=streetAccess(model);
  const env={g,access,market,dry:areaQuery(model.activeMap.dryLandscape),
    walk:market.point ? areaQuery(waterCapsule(market.point,market.entrance,PRIMARY_HALF)) : null,
    busy:g.junctions.map(j=>g.nodes[j.nodeId])};
  const byWard={}, jobs=[], routes=[];
  const missing=buildable.audit.servedCount<buildable.audit.pieceCount;
  for (const w of model.wards) {
    const records=byWard[w.id]=[], land=areaQuery(w.polygons);
    const closed=missing ? wardFrontage(mesh,w,{...access,serves:access.isolated}) : null;
    for (const p of buildable.byWard[w.id].pieces) {
      const pattern=p.served ? patternFor(model,w,p) : null;
      const record={pieceId:p.id,pattern,pathIds:[],linkId:null,via:null};
      records.push(record);
      jobs.push({w,p,record,land,region:areaQuery([p.polygon]),
        isolated:closed ? closed(p.polygon) : []});
    }
  }
  function add(job,route,kind,target=null) {
    const id=routes.length;
    routes.push({id,wardId:job.w.id,pieceId:job.p.id,kind,target,
      ends:ports(route).map(z=>z.ref),points:routePoints(route)});
    job.record.pathIds.push(id);
    env.busy.push(...ports(route).map(z=>z.road));
    return id;
  }
  for (const job of jobs) if (!job.p.served && job.record.linkId==null) {
    const link=firstLink(job,jobs,env);
    if (!link) continue;
    job.record.linkId=add(link.host,link.route,"access",
      {wardId:job.w.id,pieceId:job.p.id,landing:link.far});
    shareLink(job.record.linkId,link.far.edgeId,jobs,env);
  }
  const waiting=[];
  for (const job of jobs) if (job.p.served) {
    const {pattern}=job.record;
    const start=routes.length, occupied=env.busy.length;
    for (const route of proposals(g,job.p,pattern)) {
      if (feasible(job,route,env)) add(job,route,pattern.kind);
      else if (route.b) waiting.push({job,route});
    }
    // A radial proposal needs a junction, not an isolated stub.
    if (pattern.kind==="radial" && routes.length-start<3) {
      routes.length=start;
      env.busy.length=occupied;
      job.record.pathIds=job.record.pathIds.filter(id=>id<start);
    }
  }
  // Ordinary streets and access links reserve their landings first.
  for (const job of jobs) {
    const {pattern,pathIds}=job.record;
    if (pattern?.kind!=="ribbon") continue;
    const limits=blockLimits(job.w.urbanUse);
    const size=blockSize(job.p.polygon,job.p.area,limits);
    if (!size.reasons.some(k=>k==="large" || k==="long")) continue;
    const {direct,returns}=ribbonCrossings(g,job.p,pattern);
    const start=pathIds.length;
    for (const route of direct)
      if (feasible(job,route,env) && !overlapsRoute(route,routes)) add(job,route,"cross");
    if (pathIds.length===start) {
      const back=returns.find(route=>feasible(job,route,env) && !overlapsRoute(route,routes));
      if (back) add(job,back,"cross");
    }
  }
  // Retry two-ended routes only. Never attach a single radial spoke.
  for (const {job,route} of waiting) {
    const aligned=alignEnds(mesh,routes,job,route);
    if (aligned && feasible(job,aligned,env) && !overlapsRoute(aligned,routes))
      add(job,aligned,"join");
  }
  const streetPlan=planGraph(mesh,byWard,routes);
  return withBlocks({...model,streetPlan,activeMap:{...model.activeMap,streetPlan}});
}
