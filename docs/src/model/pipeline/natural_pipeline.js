// Standalone natural generation. The legacy stage registry is only used by
// the compatibility entry point in generate.js.
import {prepareInnerSeeds,preparePreliminaryWater,prepareInner,prepareNaturalWater,
  prepareNaturalLandComponents,prepareNaturalBoundaryMesh,prepareNaturalTransport}
  from "../split_wards.js";
import {runFortificationsStage} from "../stages/10_fortifications.js";
import {runWarpFieldStage} from "../stages/110_warp_field.js";
import {buildMoatworks} from "../stages/120_warp_dependent_fort_geometry.js";
import {auditNaturalBeforeWarp,auditNaturalAfterWarp,prepareNaturalPrimaryRoads}
  from "../stages/121_natural_fortress.js";
import {runOutworksStage} from "../stages/150_outworks.js";
import {reserveNaturalGates} from "../roads/natural_gate_plan.js";
import {commitNaturalTransport} from "../roads/natural_transport.js";
import {runFootprintStage} from "../stages/25_footprint.js";
import {runOuterBoundaryStage} from "../stages/30_outer_boundary.js";
import {baseWaterKind} from "../water_on_mesh/paths.js";

function prepareFootprint(env){
  const {ctx,cx,cy,baseR,bastionCount}=env, s=ctx.state;
  s.fortifications=runFortificationsStage(ctx,ctx.rng.fort,cx,cy,baseR,
    bastionCount,ctx.params.gateDensity);
  const kind=baseWaterKind(s.worldWater.kind);
  const angle=s.worldWater.spec.angle;
  // In the natural frame, +v follows the river axis and points out to sea.
  const dir=kind==="none" ? null : {x:-Math.sin(angle),y:Math.cos(angle)};
  s.waterIntent={kind,dir};
  const {footprint}=runFootprintStage(env);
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
    naturalGatePlanner:reserveNaturalGates
  });
  const moat=buildMoatworks(env);
  const {gates:gatesWarped,primary:primaryGateWarped,approaches}=s.gatePlan;
  const fortGeometryWarped={...moat,gatesWarped,primaryGateWarped};
  const outworks=runOutworksStage({
    paths:approaches,gatesWarped,primaryGateWarped,cx,cy,
    fortR:moat.fortR,ditchWidth:moat.ditchWidth,glacisWidth:moat.glacisWidth,
    bastionCount:warp.bastionPolysWarpedSafe.length,
    bastionPolysWarpedSafe:warp.bastionPolysWarpedSafe,wallForOutworks:warp.wallForDraw,
    warpOutworks:warp.warpOutworks,warpDebugEnabled
  });
  return {warp,fortGeometryWarped,outworks,wallBase:f.wallBase};
}

export function runNaturalPipeline(ctx){
  const s=ctx.state={}, {cx,cy,w,h}=ctx.canvas;
  const baseR=Math.min(w,h)*.33, prior=ctx.params.growth?.split;
  const env={ctx,cx,cy,baseR,seed:ctx.seed,bastionCount:ctx.params.bastions,
    waterKind:ctx.site.water};
  prepareInnerSeeds(env);
  preparePreliminaryWater(env);
  prepareInner(env);
  prepareNaturalWater(env);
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
