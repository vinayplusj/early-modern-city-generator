// docs/src/model/stages/70_routing_mesh.js
//
// Stage 70: Voronoi planar graph (routing mesh) and water snapping to mesh.
// Milestone 4.7: Build CityMesh from the final vorGraph, assert invariants, and publish a graph view.
// Extracted from generate.js without functional changes (geometry behaviour unchanged).

import { bindFixed } from "../split_wards.js";
import { buildVoronoiPlanarGraph } from "../mesh/voronoi_planar_graph/build.js";
import { buildWaterOnMesh } from "../water_on_mesh/build.js";
import {
  buildCoastGeometry,
} from "../hull/coast_geometry.js";

import {
  applyDeterministicEdgeFlags,
} from "../mesh/voronoi_planar_graph/water_flags.js";
import { bindOuterBoundaryToCityMesh } from "../mesh/city_mesh/bind_outer_boundary.js";
import { buildCityMeshFromVorGraph } from "../mesh/city_mesh/build_city_mesh_from_vor_graph.js";
import {
  assertWardPartition,
  assertFortRing,
  assertWaterReferences,
} from "../mesh/city_mesh/invariants.js";
import { makeGraphViewFromCityMesh } from "../mesh/city_mesh/city_mesh_graph_view.js";
import {
  WARD_MESH_EPS,
} from "../mesh/voronoi_planar_graph/util.js";
import { dockPlans } from "./docks.js";
import {
  pointInPolyOrOn,
} from "../../geom/poly.js";

function writeMeshToCtx(ctx, graph, waterModel) {
  if (!ctx) return;

  if (!ctx.mesh) {
    ctx.mesh = {
      graph: null,
      nodes: null,
      edges: null,
      adj: null,
      cells: null,
      edgeCells: null,
      water: null,
      routes: null,
      regions: null,
      blocks: null,
      parcels: null,
    };
  }

  ctx.mesh.graph = graph || null;
  ctx.mesh.nodes = graph?.nodes ?? null;
  ctx.mesh.edges = graph?.edges ?? null;
  ctx.mesh.adj = graph?.adj ?? null;
  ctx.mesh.cells = graph?.cells ?? null;
  ctx.mesh.edgeCells = graph?.edgeCells ?? null;
  ctx.mesh.water = waterModel ?? null;
}

/**
 * @param {object} args
 * @returns {object} { vorGraph, waterModel, cityMesh, graph }
 */
export function runRoutingMeshStage({
  ctx,
  wardsWithRoles,
  anchors,
  waterKind,
  waterModel,
  outerBoundary,
  cx,
  cy,
  baseR,
  }) {
  const meshEps =
    ctx.state.wards.meshEps ??
    WARD_MESH_EPS;
  // 1. Construct the Voronoi topology once.

  const vorGraph = buildVoronoiPlanarGraph({
    wards: wardsWithRoles,
    eps: meshEps,
    waterModel: null,
    anchors,
    params: ctx.params,
  });

  // 2. Construct the final CityMesh.

  const cityMesh =
    buildCityMeshFromVorGraph(vorGraph);

  // 3. Preserve Milestone 4.8B invariants.

  const geometryAudit = assertWardPartition(
    cityMesh,
    {
      wards: wardsWithRoles,

      expectedCount:
        ctx.state.wards.wardSeeds.length,

      vorGraph,
      outerBoundary,
    }
  );
  assertFortRing(
  cityMesh,
  vorGraph.cells,
  ctx.state.wards.fortHulls
  );
  // 4. Construct the final routing graph.

  const graph = makeGraphViewFromCityMesh(
    cityMesh,
    { eps: meshEps }
  );

  // 5. Bind the exterior boundary.

  const boundaryBinding =
    bindOuterBoundaryToCityMesh({
      cityMesh,
      outerBoundary,
    });

  // 6. Select the dock before binding water.
  
  const core =
    ctx.state.wards.fortHulls.outerHull.outerLoop;
  
  const land = new Set(
    graph.nodes
      .filter(p => pointInPolyOrOn(p, core))
      .map(p => p.id)
  );
  let coastGeometry;
  
  if (ctx.params.splitWards) {
    ({waterModel,coastGeometry}=bindFixed(ctx,graph,waterModel));
  } else for (const dock of dockPlans(
  for (const dock of dockPlans(
    ctx,
    graph,
    cityMesh,
    waterModel
  )) {
    coastGeometry = buildCoastGeometry({
      waterModel,
      outerBoundary,
  
      waterIntent: ctx.state.waterIntent,
  
      cx,
      cy,
  
      dock: dock && graph.nodes[dock.vertexId],
    });
  
    // 7. Bind water through the selected dock.
  
    const bound = buildWaterOnMesh({
      graph,
      cityMesh,
      boundaryBinding,
      coastGeometry,
      waterModel,
      dock,
      land,
      params: ctx.params,
    });
  
    if (!bound) continue;
  
    waterModel = bound;
    break;
  }
  // 8. Apply identical water classification
  // to both graph representations.

  for (const g of [graph, vorGraph]) {
    applyDeterministicEdgeFlags({
      edges: g.edges,
      nodes: g.nodes,

      waterModel,
      anchors,

      params: ctx.params,
    });
  }

  // 9. Validate final water references.

  const waterAudit = assertWaterReferences(
    cityMesh,
    graph,
    waterModel
  );

  // 10. Publish the validated mesh.

  writeMeshToCtx(ctx, graph, waterModel);

  return {
    routingMesh: {
      cityMesh,
      graph,
      waterModel,
      vorGraph,
      boundaryBinding,

      geometryAudit,

      coastGeometry,
      waterAudit,
    },

    waterModel,
  };
}
