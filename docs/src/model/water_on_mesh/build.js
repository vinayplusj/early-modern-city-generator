// docs/src/model/water_on_mesh/build.js

import { polylineLengthSq } from "./util.js";
import { resamplePolylineUniform } from "./resample.js";
import { makeLengthOnlyWeightFn, snapPolylineToNodes, routeNodesAsPolyline } from "./routing.js";
import { assert } from "../util/assert.js";
import { clampInt } from "../util/ids.js";
import { snapPointToGraph as snapPointToGraphDefault } from "../mesh/voronoi_planar_graph/snap.js";
import { dijkstra as dijkstraDefault, pathNodesToPolyline as pathNodesToPolylineDefault } from "../routing/shortest_path.js";
import {
  dist,
  isFinitePoint,
} from "../../geom/primitives.js";
function bindCoast(
  cityMesh,
  boundaryBinding,
  coastGeometry
) {
  const curve = coastGeometry?.curve;

  assert(
    coastGeometry?.source ===
      "outerBoundary_seaward_segment" &&
    curve?.length >= 2,
    "Missing boundary coast"
  );

  const {
    polygon,
    halfEdgeIds,
  } = boundaryBinding;

  const start = polygon.findIndex(
    p => dist(p, curve[0]) <= 1e-9
  );

  assert(
    start >= 0,
    "Coast start missing from boundary"
  );

  const points = [polygon[start]];
  const ids = [];

  let next = 1;

  for (
    let i = 0;
    i < polygon.length && next < curve.length;
    i++
  ) {
    const j = (start + i) % polygon.length;

    const h =
      cityMesh.halfEdges[halfEdgeIds[j]];

    const q =
      polygon[(j + 1) % polygon.length];

    ids.push(h.edgeId);
    points.push(q);

    if (dist(q, curve[next]) <= 1e-9) {
      next++;
    }
  }

  assert(
    next === curve.length,
    "Incomplete coast on mesh boundary"
  );

  return { points, ids };
}

export function buildWaterOnMesh({
  graph,
  cityMesh,
  boundaryBinding,
  coastGeometry,
  waterModel,

  // Optional overrides (kept for compatibility)
  dijkstra: dijkstraOverride,
  pathNodesToPolyline: pathNodesToPolylineOverride,
  snapPointToGraph: snapPointToGraphOverride,

  params,
} = {}) {
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges) || !Array.isArray(graph.adj)) {
    throw new Error("buildWaterOnMesh: graph with nodes/edges/adj is required");
  }

  const dijkstra = (typeof dijkstraOverride === "function") ? dijkstraOverride : dijkstraDefault;
  const pathNodesToPolyline = (typeof pathNodesToPolylineOverride === "function")
    ? pathNodesToPolylineOverride
    : pathNodesToPolylineDefault;
  const snapPointToGraph = (typeof snapPointToGraphOverride === "function")
    ? snapPointToGraphOverride
    : snapPointToGraphDefault;

  if (typeof dijkstra !== "function" || typeof pathNodesToPolyline !== "function" || typeof snapPointToGraph !== "function") {
    throw new Error("buildWaterOnMesh: routing helpers are not available");
  }

  const p = (params && typeof params === "object") ? params : {};

  const wm = waterModel;

  assert(
    ["none", "river", "coast"].includes(wm?.kind),
    "Invalid water kind"
  );

  const out = {
    ...wm,

    riverOnMesh: null,
    shorelineOnMesh: null,

    riverEdgeIds: [],
    shorelineEdgeIds: [],
  };

  // Coast follows the exterior CityMesh boundary.
  if (wm.kind === "coast") {
    const coast = bindCoast(
      cityMesh,
      boundaryBinding,
      coastGeometry
    );

    out.shorelineOnMesh = coast.points;
    out.shorelineEdgeIds = coast.ids;
  }

  // River follows existing CityMesh edges.
  if (wm.kind === "river") {
    const line = Array.isArray(wm.river)
      ? wm.river
      : wm.river?.polyline;

    assert(
      Array.isArray(line) &&
      line.every(isFinitePoint) &&
      polylineLengthSq(line) > 1e-6,
      "Invalid river input"
    );

    const count =
      Number.isInteger(p.riverTargetPoints)
        ? clampInt(p.riverTargetPoints, 8, 600)
        : 64;

    const snappedNodes = snapPolylineToNodes({
      graph,
      snapPointToGraph,

      polyline: resamplePolylineUniform(
        line,
        count
      ),

      snapCfg: {
        graph,
        splitEdges: false,
      },
    });

    const path = routeNodesAsPolyline({
      graph,
      snappedNodes,
      dijkstra,
      pathNodesToPolyline,

      weightFn: makeLengthOnlyWeightFn(graph),

      blockedEdgeIds: null,
    });

    out.riverOnMesh = path.polyline;
    out.riverEdgeIds = path.usedEdgeIds;
  }

  // Deterministic membership lists.
  const unique = ids =>
    [...new Set(ids)].sort((a, b) => a - b);

  const old = wm.mesh ?? {};

  out.mesh = {
    ...old,

    riverEdgeIds: unique(out.riverEdgeIds),

    coastEdgeIds: unique(out.shorelineEdgeIds),

    waterEdgeIds: unique([
      ...out.riverEdgeIds,
      ...out.shorelineEdgeIds,
    ]),

    // Preserve future crossing declarations.
    bridgeEdgeIds: old.bridgeEdgeIds ?? [],

    fordEdgeIds: old.fordEdgeIds ?? [],

    allowWaterCrossingEdgeIds:
      old.allowWaterCrossingEdgeIds ??
      p.roadAllowWaterCrossingEdgeIds ??
      [],
  };

  return out;
}
