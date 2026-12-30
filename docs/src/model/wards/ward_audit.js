import { polygonArea, containsPolygon } from "../../geom/polygon_ops.js";
import { permitted } from "./ward_uses.js";

const close=(a,b)=>Math.abs(a-b)<=Math.max(1e-5,Math.abs(b)*1e-7);
function check(ok,message) {
  if (!ok) throw Error("[ward use] "+message);
}

function auditTown(model,wards) {
  const t=model.activeMap.newTown;
  const group=wards.filter(w=>w.newTown);
  const ids=new Set(t.wardIds.map(id=>"outer:"+id));
  check(ids.size===t.wardIds.length && group.length===ids.size &&
    wards.every(w=>w.newTown===ids.has(w.id) && w.newTown===(w.role==="new_town")),
    "New Town membership");
  if (t.status!=="classified") {
    check(!ids.size && !model.activeMap.audit.complete,"incomplete New Town");
    return {size:0,connected:false};
  }
  check(ids.size>=t.min && ids.size<=t.max && group.every(w=>
    w.kind==="outer" && w.wallClass==="extramural" && !w.rimVertex &&
    !w.specialTerrain && !w.reserved && !w.reservationReason && w.eligibleArea>0 &&
    w.transportAccess && Number.isFinite(w.travel.plaza) &&
    w.usablePolygons.length && w.streetFrontage>=2 && w.urbanUse),"New Town eligibility");
  const adj=new Map(group.map(w=>[w.id,Object.keys(w.neighbours)
    .filter(id=>ids.has(id) && w.neighbours[id]>0)]));
  if (t.spansRiver) {
    const link=model.mesh.bridgeLinks.find(b=>b.bridgeId===t.bridgeId);
    const a="outer:"+t.nearWardId,b="outer:"+t.farWardId;
    check(a!==b && ids.has(a) && ids.has(b) && link &&
      [a,b].every(id=>link.landings.some(l=>l.wardId===id)),"New Town deck");
    adj.get(a).push(b);
    adj.get(b).push(a);
  }
  const visited=new Set([group[0].id]);
  for (const id of visited) for (const next of adj.get(id)) visited.add(next);
  check(visited.size===ids.size,"disconnected New Town");
  return {size:ids.size,connected:true,spansRiver:t.spansRiver};
}

export function auditWardUses(model,wards,allocation,profile,market) {
  const original=new Map(model.wards.map(w=>[w.id,w]));
  const demand=Object.keys(profile.demand);
  const totals=Object.fromEntries(demand.map(k=>[k,0]));
  const seen=new Set();
  const mouth=model.mouthLand;
  const land={delta:0,beach:0};
  const ids={delta:[],beach:[]};
  let dry=0, excluded=0, reserve=0, markets=0, marketArea=0, assigned=0;
  for (const w of wards) {
    const old=original.get(w.id), use=w.urbanUse, a=w.eligibleArea;
    check(old && !seen.has(w.id) && old.polygons===w.polygons &&
      old.role===w.role && old.wallClass===w.wallClass && old.newTown===w.newTown &&
      old.reserved===w.reserved && old.dryArea===w.dryArea,w.id+" changed");
    seen.add(w.id);
    check(a>=0 && w.excludedArea>=-1e-5 && close(polygonArea(w.usablePolygons),a) &&
      close(w.excludedArea+a,w.dryArea) && w.useReason,w.id+" area or reason");
    const crosses=w.wallClass==="bastions_outworks";
    check(w.reserved===crosses && w.reservedArea===(crosses?w.dryArea:0),w.id+" reserve");
    if (crosses) check(!w.newTown && w.urbanArea===0,w.id+" defence");
    const terrain=mouth?.assignments[w.id];
    check((w.specialTerrain ?? null)===(terrain ?? null),w.id+" mouth label");
    if (terrain) {
      check(Object.hasOwn(land,terrain) && model.water.kind==="river_mouth" &&
        w.kind==="outer" && w.wallClass==="extramural" && !w.reserved &&
        !["plaza","citadel"].includes(w.role) && w.id!==market.wardId &&
        w.urbanArea===0 && w.terrainArea>0 && w.terrainArea<=w.excludedArea+1e-5 &&
        close(polygonArea(w.terrainPolygons),w.terrainArea),w.id+" mouth area");
      land[terrain]+=w.terrainArea;
      ids[terrain].push(w.id);
    }
    if (crosses || w.specialTerrain || ["plaza","citadel"].includes(w.role)) {
      check(!a && use===null,w.id+" protected land");
    }
    const pending=new Set(w.pendingPieces),count=w.usablePolygons.length;
    check(pending.size===w.pendingPieces.length && [...pending].every(i=>
      Number.isInteger(i) && i>=0 && i<count) &&
      close(w.pendingArea,polygonArea(w.pendingPieces.map(i=>w.usablePolygons[i]))) &&
      w.pendingPieces===old.pendingPieces && w.accessKind===old.accessKind,
      w.id+" pending area");
    if (!a) check(use===null && w.reservationReason && !count && w.accessKind===null,
      w.id+" unexplained exclusion");
    else {
      const direct=pending.size<count;
      const kind=!direct ? "planned" : pending.size ? "mixed" : "primary";
      check(!w.reservationReason && w.accessKind===kind && count>0 &&
        (direct ? w.streetFrontage>0 && Number.isFinite(w.travel.plaza)
          : w.travel.plaza===null),w.id+" access status");
      if (use==="market") {
        check(w.id===market.wardId && market.point && w.transportAccess && direct &&
          w.usablePolygons.some((p,i)=>!pending.has(i) && containsPolygon([p],market.point)),
          w.id+" market");
        markets++;
        marketArea+=a;
      } else {
        check(Object.hasOwn(totals,use) && permitted(w,use),w.id+" invalid use");
        totals[use]+=a;
        assigned+=a;
      }
    }
    dry+=w.dryArea;
    excluded+=w.excludedArea;
    reserve+=w.reservedArea;
  }
  check(wards.length===original.size && markets===Number(Boolean(market.point)),"city counts");
  if (mouth) {
    const {banks,angles,areas}=mouth;
    check(model.water.kind==="river_mouth" &&
      close(land.delta,areas.delta) && close(land.beach,areas.beach) &&
      Object.keys(mouth.assignments).length===ids.delta.length+ids.beach.length,
      "mouth totals");
    if (ids.delta.length) {
      check(ids.delta.length===2 && !ids.beach.length && angles.opposite>180 &&
        angles.left.angle>=30-1e-9 && angles.right.angle>=30-1e-9 &&
        banks.left?.wardId!==banks.right?.wardId &&
        ids.delta.includes(banks.left?.wardId) && ids.delta.includes(banks.right?.wardId),
        "delta pair");
    }
    for (const id of ids.beach) {
      check(["left","right"].some(s=>banks[s]?.wardId===id && angles[s].angle<30),
        id+" beach side");
    }
  }
  const {rows,budget}=allocation;
  check(close(assigned,budget) && close(dry,excluded+marketArea+budget) &&
    close(dry,allocation.dryArea) && close(excluded,allocation.excludedArea) &&
    close(reserve,allocation.reserveArea) && close(marketArea,allocation.marketArea),"land balance");
  check(rows.length===demand.length && new Set(rows.map(r=>r.use)).size===rows.length,"use count");
  for (const r of rows) {
    check(close(r.assigned,totals[r.use]) && close(r.target,profile.demand[r.use]*budget) &&
      close(r.difference,r.assigned-r.target) && close(r.shortfall,Math.max(0,-r.difference)) &&
      r.reason,"demand for "+r.use);
  }
  check(close(rows.reduce((s,r)=>s+r.target,0),budget),"target sum");
  return {ok:true,newTown:auditTown(model,wards),wardCount:seen.size,dry,excluded,reserve,marketArea,assigned,
    shortfall:rows.reduce((s,r)=>s+r.shortfall,0)};
}
