// The normalised roads already exist. Append branches without changing
// any gate-to-exit routes, ward neighbours, water paths or growth inputs.
import { buildBridgeNetwork } from "../roads/bridges.js";

export function runBridgeStage({ ctx, debug }) {
  const s = ctx.state;
  const enabled = ctx.site.bridges !== false && s.waterModel.riverEdgeIds.length > 0;
  s.bridges = [];
  if (!enabled) {
    debug.bridges = { ok: true, enabled: false, expected: 0, built: 0 };
    return;
  }

  const result = buildBridgeNetwork({
    mesh: s.routingMesh,
    wards: s.wards.wardsWithRoles,
    coreSet: s.coreSet,
    roadGraph: s.roadGraph,
    water: s.waterModel,
    wall: s.warp.wallForDraw,
    wallCurtain: s.warp.wallCurtainForDraw,
    ditchOuter: s.fortGeometryWarped.ditchOuter,
    ravelins: s.outworks ?? [],
  });

  s.roadGraph = result.roadGraph;
  s.bridges = result.bridges;
  const layer=s.routingMesh.cityMesh.transport;
  if (layer) {
    layer.bridges=result.bridges;
    layer.nodes=result.roadGraph.nodes;
    layer.edges=result.roadGraph.edges;
  }
  s.secondaryRoadsLegacy = [...s.secondaryRoadsLegacy, ...result.approaches];
  debug.bridges = { ...result.audit, enabled: true };
}
