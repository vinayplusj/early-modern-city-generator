// Runs only for the split pipeline. Keep the legacy road consumers separate
// until the natural model is activated as one coherent map.
import {auditNaturalFortress} from "../terrain/natural_clearance.js";
import {planNaturalPrimaryRoads} from "../roads/natural_primary_roads.js";
export function auditNaturalBeforeWarp({ctx}){
  const s=ctx.state;
  const ok=s.worldWaterAudit?.ok===true&&s.landPartitionAudit?.ok===true&&
    s.naturalPartition?.organicAudit?.ok===true&&s.naturalMesh?.audit?.ok===true&&
    s.naturalTransport?.audit?.ok===true;
  if(!ok)throw Error("[natural] Water and natural mesh audit must pass before fortress warp");
  s.split.naturalPreWarpAudit={ok};
}
function fortGeometry(s,ravelins=[]){
  return {curtain:s.warp.wallCurtainForDraw,wall:s.warp.wallForDraw,
    bastions:s.warp.bastionPolysWarpedSafe,ditch:s.fortGeometryWarped.ditchOuter,
    glacis:s.fortGeometryWarped.glacisOuter,ravelins,citadel:s.citadel};
}
export function auditNaturalAfterWarp({ctx}){
  const s=ctx.state;
    s.split.naturalFortressAudit=auditNaturalFortress({partition:s.naturalPartition,...fortGeometry(s,s.outworks??[])});
}
export function prepareNaturalPrimaryRoads({ctx}){
  const s=ctx.state,old=ctx.params.growth?.split;
  const fort=fortGeometry(s,s.outworks??[]);
  s.split.naturalPrimaryRoads=planNaturalPrimaryRoads({
    partition:s.naturalPartition,transport:s.naturalTransport,fort,
    anchors:s.anchors,gates:s.fortGeometryWarped.gatesWarped,
    citadelWardId:s.inner.coreSet.citadelWardId,
    primaryGateId:old?.naturalPrimaryRoads?.primaryExit?.gateId ?? s.fortGeometryWarped.primaryGateWarped.idx,
    previous:old?.naturalPrimaryRoads,previousEnvelope:old?.naturalPartition?.envelope
  });
}
