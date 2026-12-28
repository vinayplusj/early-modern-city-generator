import { polygonArea, containsPolygon } from "../../geom/polygon_ops.js";
import { permitted } from "./ward_uses.js";

const close=(a,b)=>Math.abs(a-b)<=Math.max(1e-5,Math.abs(b)*1e-7);
function check(ok,message) {
  if (!ok) throw Error("[ward use] "+message);
}

export function auditWardUses(model,wards,allocation,profile,market) {
  const original=new Map(model.wards.map(w=>[w.id,w]));
  const demand=Object.keys(profile.demand);
  const totals=Object.fromEntries(demand.map(k=>[k,0]));
  const seen=new Set();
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
    if (crosses || w.specialTerrain || ["plaza","citadel"].includes(w.role)) {
      check(!a && use===null,w.id+" protected land");
    }
    if (!a) check(use===null && w.reservationReason,w.id+" unexplained exclusion");
    else {
      check(w.transportAccess && w.streetFrontage>0 && Number.isFinite(w.travel.plaza) &&
        !w.reservationReason,w.id+" access");
      if (use==="market") {
        check(w.id===market.wardId && market.point && containsPolygon(w.usablePolygons,market.point),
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
  return {ok:true,wardCount:seen.size,dry,excluded,reserve,marketArea,assigned,
    shortfall:rows.reduce((s,r)=>s+r.shortfall,0)};
}
