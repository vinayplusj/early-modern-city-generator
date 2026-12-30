// Select from the same approved roads again once the actual land is known.
import {newTownPopulation,classifyNewTown} from "../natural_map.js";

export function finalTown(model,land) {
  const {mesh,split,activeMap:map}=model;
  const allowed=new Set(land.records.filter(w=>w.kind==="outer" &&
    w.wallClass==="extramural" && !w.rimVertex && !w.reserved &&
    !w.specialTerrain && !w.reservationReason && w.eligibleArea>0 &&
    w.transportAccess && Number.isFinite(w.travel.plaza) && w.usablePolygons.length).map(w=>w.wardId));
  const pop=newTownPopulation(mesh,split.naturalPartition,split.wardClasses,
    split.naturalPrimaryRoads,allowed);
  pop.otherExit=model.site.water==="none" && model.compact.siteVariant>=10;
  const town=classifyNewTown(pop,map.roads,map.roadGraph);
  const ids=new Set(town.wardIds);
  const wards=land.records.map(w=>{
    if (w.kind!=="outer") return w;
    const newTown=ids.has(w.wardId);
    return {...w,newTown,role:newTown ? "new_town" : "unclassified"};
  });
  const wardFacts=Object.fromEntries(wards.map(w=>[w.id,w]));
  const complete=town.status==="classified" &&
    !map.countryside.blocked.length && !map.countryside.short.length;
  return {...model,wards,wardFacts,wardLand:{...land,records:wards},
    activeMap:{...map,wards,wardFacts,newTown:town,audit:{...map.audit,complete}}};
}
