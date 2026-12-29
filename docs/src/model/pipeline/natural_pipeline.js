import {prepareInnerSeeds,preparePreliminaryWater,prepareInner,prepareNaturalWater,
  prepareNaturalLandComponents,prepareNaturalBoundaryMesh,prepareNaturalTransport}
  from "../split_wards.js";
import {runFortificationsStage} from "../stages/10_fortifications.js";
import {runWarpFieldStage} from "../stages/110_warp_field.js";
import {buildMoatworks} from "../stages/120_warp_dependent_fort_geometry.js";
import {auditNaturalBeforeWarp,auditNaturalAfterWarp,prepareNaturalPrimaryRoads}
  from "../stages/121_natural_fortress.js";
import {runOutworksStage} from "../stages/150_outworks.js";
import {commitNaturalTransport} from "../roads/natural_transport.js";
import {runFootprintStage} from "../stages/25_footprint.js";
import {runOuterBoundaryStage} from "../stages/30_outer_boundary.js";
import { classifyPartition } from "../wards/ward_facts.js";

function prepareFootprint(env){
  const {ctx,cx,cy,baseR,bastionCount}=env, s=ctx.state;
  s.fortifications=runFortificationsStage(ctx,ctx.rng.fort,cx,cy,baseR,
    bastionCount,ctx.params.gateDensity);
  // The first ring has no guessed road or water directions. Its shape
  // is fitted to the actual water samples before the wet area is removed.
  const {footprint}=runFootprintStage({...env,includeGateCorridors:false});
  s.initialBoundary=runOuterBoundaryStage(footprint,null);
}

function buildFort(env){
  const {ctx,cx,cy}=env, s=ctx.state, inner=s.inner;
  const f=s.fortifications;
  const warpDebugEnabled=!!ctx.params.warpDebugEnabled;
  const warp=s.warp=runWarpFieldStage({
    ctx,cx,cy,wallBase:f.wallBase,wallFinal:f.wallFinal,
    innerHull:inner.wards.fortHulls.innerHull.outerLoop,
    outerHullLoop:inner.hullModel.outerHull.poly,districts:inner.innerDistricts,
    bastionsForWarp:f.bastions,bastionPolys:f.bastionPolys,
    warpFortParams:ctx.params.warpFortParams,warpDebugEnabled,
  });
  const moat=buildMoatworks(env);
  const {gates:gatesWarped,primary:primaryGateWarped,approaches}=s.gatePlan;
  const fortGeometryWarped={...moat,gatesWarped,primaryGateWarped};
  s.split.wardClasses = classifyPartition(s.split, warp.wallForDraw);
  const outworks=runOutworksStage({
    paths:approaches,gatesWarped,primaryGateWarped,cx,cy,
    fortR:moat.fortR,ditchWidth:moat.ditchWidth,glacisWidth:moat.glacisWidth,
    bastionCount:warp.bastionPolysWarpedSafe.length,
    bastionPolysWarpedSafe:warp.bastionPolysWarpedSafe,wallForOutworks:warp.wallForDraw,
    warpOutworks:warp.warpOutworks,warpDebugEnabled
  });
  return {warp,fortGeometryWarped,outworks,approaches,wallBase:f.wallBase};}

export function runNaturalPipeline(ctx,reuse={}){
  const s=ctx.state={}, {cx,cy,w,h}=ctx.canvas;
  const baseR=Math.min(w,h)*.33, prior=ctx.params.growth?.split;
  const env={ctx,cx,cy,baseR,seed:ctx.seed,bastionCount:ctx.params.bastions,
    waterKind:ctx.site.water};
  // Growth keeps the approved inner city and water. Site retries change
  // the outer seeds only. A new orientation starts with an empty record.
  if (prior) {
    if (prior.worldWater.kind!==ctx.site.water || !prior.worldWaterAudit?.ok) {
      throw Error("Growth needs the approved water");
    }
    s.inner=prior.inner;
    s.worldWater=prior.worldWater;
    s.worldWaterAudit=prior.worldWaterAudit;
  } else if (reuse.fixed) {
    Object.assign(s,reuse.fixed);
  } else {
    prepareInnerSeeds(env);
    preparePreliminaryWater(env);
    prepareInner(env);
    prepareNaturalWater(env);
    reuse.fixed={inner:s.inner,worldWater:s.worldWater,worldWaterAudit:s.worldWaterAudit};
  }
  if(!prior)prepareFootprint(env);
  prepareNaturalLandComponents(env);
  const {inner,worldWater,worldWaterAudit,naturalEnvelope,wetMask,
    landComponents,landPartitionAudit,naturalPartition}=s;
  s.split={inner,worldWater,worldWaterAudit,naturalEnvelope,wetMask,
    landComponents,landPartitionAudit,naturalPartition};
  prepareNaturalBoundaryMesh(env);
  prepareNaturalTransport(env);
  auditNaturalBeforeWarp(env);
  // The expansion rebuilds dry faces, mesh and transport. Its fortress is fixed.
  const fort=s.split.fort=prior?.fort??buildFort(env);
  if (prior) {
    s.split.wardClasses = classifyPartition(
      s.split, fort.warp.wallForDraw, prior.wardClasses
    );
  }  
  const {warp,fortGeometryWarped:moat,outworks}=fort;
  Object.assign(s,fort,{anchors:inner.anchors,citadel:inner.citadel});
  auditNaturalAfterWarp(env);
  if(!s.split.naturalFortressAudit.ok)throw Error("[natural] Fortress overlaps water");
  prepareNaturalPrimaryRoads(env);
  // Publish the post-clearance stations for growth, fields and the active map.
  const transport=commitNaturalTransport({mesh:s.naturalMesh,transport:s.naturalTransport,
    plan:s.split.naturalPrimaryRoads,previous:prior?.naturalTransport});
  s.naturalTransport=transport;
  s.split.naturalTransport=transport;  
  return {
    cx,cy,baseR,centre:inner.anchors.centre,squareR:baseR*.055,site:ctx.site,
    anchors:inner.anchors,citadel:inner.citadel,coreSet:inner.coreSet,
    hullModel:inner.hullModel,fortHulls:inner.wards.fortHulls,
    wallBase:fort.wallBase,wall:warp.wallForDraw,wallCurtain:warp.wallCurtainForDraw,
    bastionPolys:warp.bastionPolysWarpedSafe,bastionHull:warp.bastionHullWarpedSafe,
    warp:{wall:warp.warpWall,outworks:warp.warpOutworks},ravelins:outworks,
    ditchInner:moat.ditchInner,ditchOuter:moat.ditchOuter,glacisOuter:moat.glacisOuter,
    ditchWidth:moat.ditchWidth,glacisWidth:moat.glacisWidth,split:s.split
  };
}
