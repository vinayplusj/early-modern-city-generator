// Validate the natural growth transaction against real protected geometry,
// dry land and committed physical transport stations, not fixed-bank IDs.
import {intersection,polygonArea,polygon} from "../../geom/polygon_ops.js";
import {areaQuery,distance} from "./natural_clearance.js";
import {buildGateDistance} from "../roads/natural_gate_distance.js";
import {auditBoundaryPlan} from "../roads/boundary_audit.js";

const EPS=1e-5;
const near=(a,b)=>!!a&&!!b&&distance(a,b)<=EPS;
function sameRing(a,b){
  return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&
    b.some((p,k)=>near(a[0],p)&&a.every((v,i)=>near(v,b[(i+k)%b.length])));
}
export function requireNaturalCity(city){
  const s=city.split,p=s?.naturalPartition,r=s?.naturalPrimaryRoads;
  if(!s?.inner||!p||p.worldWater!==s.worldWater||!p.organicAudit?.ok||
    !s.naturalMesh?.audit?.ok||!s.naturalTransport?.audit?.ok||
    !s.worldWaterAudit?.ok||!s.landPartitionAudit?.ok||
    !s.naturalPreWarpAudit?.ok||!s.naturalFortressAudit?.ok||
    !r?.audit?.ok||!r.audit.clearance?.ok||!r.primaryExit||
    !r.audit.gateAudit?.ok||r.audit.gateAudit.gateId!==r.primaryExit.gateId||
    !Number.isInteger(r.audit.gateAudit.steps)||r.audit.gateAudit.steps<2)
     throw Error("Invalid natural city: "+(r?.audit?.errors?.join("; ")||"geometry not approved"));
  auditBoundaryPlan(r,s.naturalMesh,s.naturalTransport.audit.hasDock);
  const primary=r.gates.find(g=>g.gateId===r.primaryExit.gateId);
  if(!primary)throw Error("[natural] Missing committed primary gate");
  const measure=buildGateDistance(s.naturalTransport.base,s.inner.coreSet.citadelWardId,
    areaQuery(polygon(city.wallCurtain)));
  const actual=measure(primary.point,r.graph.nodes[primary.innerNodeId]);
  if(!actual.ok||actual.steps!==r.audit.gateAudit.steps)
    throw Error("[natural] Primary gate separation failed");
}
export function auditNaturalGrowth(before,after,{addWards=true}={}){
  requireNaturalCity(before);requireNaturalCity(after);
  const a=before.split,b=after.split,p=a.naturalPartition,q=b.naturalPartition;
  const r=a.naturalPrimaryRoads,s=b.naturalPrimaryRoads;
  const errors=[],check=(ok,msg)=>{if(!ok)errors.push(msg);};
  check(a.inner===b.inner,"Protected Inner City snapshot changed");
  check(a.worldWater===b.worldWater,"Committed world water changed");
  for(const k of ["wall","wallCurtain","citadel","ditchOuter","ditchInner","glacisOuter"])
    check(sameRing(before[k],after[k]),"Protected "+k+" changed");
  check(before.bastionPolys.length===after.bastionPolys.length&&
    before.bastionPolys.every((p,i)=>sameRing(p,after.bastionPolys[i])),"Protected bastion geometry changed");
  check(before.ravelins.length===after.ravelins.length&&
    before.ravelins.every((p,i)=>sameRing(p,after.ravelins[i])),"Protected ravelins changed");  
  check(near(before.anchors.plaza,after.anchors.plaza)&&near(before.anchors.citadel,after.anchors.citadel),
    "Protected landmark changed");
  const tolerance=Math.max(.02,p.dryArea*1e-7);
  // Both partitions subtract the same frozen water. Check that every
  // original ray grew or stayed fixed, then measure the dry area retained
  // inside the old border. This avoids overlaying coincident bank edges.
  const c=a.worldWater.spec.centre;
  check(p.envelope.length===q.envelope.length&&p.envelope.every((v,i)=>{
    const u=q.envelope[i],x=v.x-c.x,y=v.y-c.y,dx=u.x-v.x,dy=u.y-v.y;
    return Math.abs(x*dy-y*dx)<EPS&&x*dx+y*dy>=-EPS;
  }),"Growth changed radial order or shrank the footprint");
  const retained=polygonArea(intersection(q.dryPolygons,polygon(p.envelope)));
  const lostLand=Math.max(0,p.dryArea-retained);
  check(Math.abs(p.dryArea-retained)<=tolerance,"Dry land inside the original city changed");
  check(q.outerArea-p.outerArea>tolerance,"Natural dry area did not increase");
  check(p.sites.every(x=>q.sites.includes(x)),"Existing natural ward site was lost");
  const addedSites=q.sites.filter(x=>!p.sites.includes(x));
  const oldEnvelope=areaQuery(polygon(p.envelope));
  if(addWards)check(addedSites.some(x=>!oldEnvelope.has(x,true)),"No new site in expansion land");
  const expanded=areaQuery(polygon(q.envelope));
  check(r.growthRoads.every(road=>expanded.has(road.point,false)),"Road exit missed expansion");  
  check(r.gates.length===s.gates.length&&r.gates.every(g=>s.gates.some(h=>g.gateId===h.gateId&&near(g.point,h.point))),
    "Committed natural gate changed");
  check(r.primaryExit.gateId===s.primaryExit.gateId,"Primary gate identity changed");
  check(r.audit.gateAudit.steps===s.audit.gateAudit.steps,"Primary gate separation changed");
  check(!oldEnvelope.has(s.primaryExit.point,true)&&s.audit.exitExpanded===true,"Primary road missed natural expansion");
  check(r.bridges.every(v=>s.bridges.some(w=>w.id===v.id&&v.landings.every((l,i)=>near(l.point,w.landings[i].point)))),
    "Committed bridge station changed");
  check(r.dock?!!s.dock&&r.dock.id===s.dock.id&&near(r.dock.landing.point,s.dock.landing.point):!s.dock,
    "Committed dock station changed");
  return {ok:errors.length===0,errors,addedArea:q.outerArea-p.outerArea,lostLand,
    addedSites:addedSites.length,addedWards:q.wards.length-p.wards.length,
    previousEnvelope:p.envelope,growthRoads:r.growthRoads,          
    previousPrimaryExit:r.primaryExit.point,primaryExit:s.primaryExit.point};
}
