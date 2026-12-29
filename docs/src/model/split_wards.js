import { generateInnerCity, prepareInnerCitySeeds } from "./inner_city.js";
import { generateWorldWater } from "./terrain/world_water.js";
import { warpWorldWater, auditWorldWaterClearance } from "./terrain/warp_water.js";
import { partitionNaturalLand } from "./terrain/natural_partition.js";
import { deformNaturalOuterWards } from "./wards/deform_natural_edges.js";
import { buildNaturalBoundaryMesh } from "./mesh/city_mesh/build_natural_boundary_mesh.js";
import { buildNaturalTransport } from "./roads/natural_transport.js";

const check = (v,msg) => { if(!v) throw Error("[natural] "+msg); };

// Stage 21 does not construct Voronoi polygons. Growth skips this work.
export function prepareInnerSeeds({ctx,seed}){
  ctx.state.innerSeedPlan=ctx.params.growth?.split?.inner
    ? null : prepareInnerCitySeeds(seed);
}

export function preparePreliminaryWater({ctx,seed,waterKind:kind}){
  const s=ctx.state,old=ctx.params.growth?.split;
  if(old){
    check(old.worldWater?.kind===kind,"Growth requires the committed world water");
    s.preliminaryWorldWater=old.worldWater;
    return;
  }
  check(s.innerSeedPlan,"Prepare Inner City seeds before preliminary water");
  s.preliminaryWorldWater=generateWorldWater({
    seed,kind,centre:s.innerSeedPlan.centre,attempt:ctx.params.compact.attempt,
    coastShape:ctx.site.coastShape, deferMouth:true
  });
}

export function prepareInner(env){
  const {ctx,seed,bastionCount}=env;
  ctx.state.inner=ctx.params.growth?.split?.inner ??
    generateInnerCity(seed,{bastions:bastionCount,gateDensity:ctx.params.gateDensity,prepared:ctx.state.innerSeedPlan});
}

export function prepareNaturalWater({ctx}){
  const s=ctx.state,old=ctx.params.growth?.split;
  check(s.inner?.interfaceLoop&&s.preliminaryWorldWater,"Missing protected hull or preliminary water");
  const clearance=18; // initial protected-hull margin; final fortress audit is separate
  const water=old?old.worldWater:warpWorldWater(s.preliminaryWorldWater,s.inner.interfaceLoop,{clearance});
  const audit=auditWorldWaterClearance(water,s.inner.interfaceLoop,clearance);
  check(audit.ok,"Natural water failed protected clearance");
  s.worldWater=water;
  s.worldWaterAudit=audit;
}

export function prepareNaturalLandComponents({ctx,seed}){
  const s=ctx.state,growth=ctx.params.growth,old=growth?.split;
  check(s.worldWater&&s.inner?.interfaceLoop,"Missing natural water or protected Inner City");
  let previous=null,growthExit=null;
  if(old){
    previous=old.naturalPartition;
    check(previous&&previous.worldWater===s.worldWater,"Missing committed natural partition");
    check(old.naturalPrimaryRoads?.audit?.ok,"Missing approved natural road plan");
    growthExit=old.naturalPrimaryRoads.primaryExit?.point;
    check(growthExit,"No natural dry growth direction");
  }
  const raw=partitionNaturalLand({
    world:s.worldWater,protectedLoop:s.inner.interfaceLoop,seed,
    initialBoundary:s.initialBoundary,bridgesEnabled:ctx.site.bridges!==false,
    siteVariant:ctx.params.siteVariant,
    outerBudget:ctx.params.outerBudget,previous,growthExit,
    growthRoads:old?.naturalPrimaryRoads.growthRoads,
    addSite:growth?.addWards!==false
  });
  const n=deformNaturalOuterWards(raw,seed);
  s.naturalPartition=n;
  s.naturalEnvelope=n.envelope;
  s.wetMask=n.wetMask;
  s.landComponents=n.outerComponents;
  s.landPartitionAudit={
    ok:true,homeComponentId:0,area:n.area,dryArea:n.dryArea,wetArea:n.wetArea,
    protectedArea:n.protectedArea,outerArea:n.outerArea,wardCount:n.wards.length,curvedEdgeCount:n.curves.length
  };
}

export function prepareNaturalBoundaryMesh({ctx}){
  const s=ctx.state;
  check(s.naturalPartition&&s.split,"Missing natural land partition");
  s.naturalMesh=buildNaturalBoundaryMesh({inner:s.inner,partition:s.naturalPartition});
  s.split.naturalMesh=s.naturalMesh;
}

export function prepareNaturalTransport({ctx}){
  const s=ctx.state;
  check(s.naturalMesh&&s.naturalPartition,"Missing natural mesh");
  s.naturalTransport=buildNaturalTransport({
    mesh:s.naturalMesh,partition:s.naturalPartition,
    bridgesEnabled:ctx.site.bridges!==false,hasDock:!!ctx.site.hasDock,
    previous:ctx.params.growth?.split?.naturalTransport
  });
  check(s.naturalTransport.audit.ok,"Natural transport graph inconsistency");
  s.split.naturalTransport=s.naturalTransport;
}
