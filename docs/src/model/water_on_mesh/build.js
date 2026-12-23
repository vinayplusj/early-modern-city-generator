// docs/src/model/water_on_mesh/build.js

import { riverPaths } from "./paths.js";
import { polylineLengthSq } from "./util.js";
import {
  routeRiverOnMesh,
} from "./routing.js";
import { assert } from "../util/assert.js";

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
  dock = null,
  land,
  waterModel,

  // Optional overrides (kept for compatibility)
  dijkstra: dijkstraOverride,
  pathNodesToPolyline: pathNodesToPolylineOverride,

  params,
} = {}) {
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges) || !Array.isArray(graph.adj)) {
    throw new Error("buildWaterOnMesh: graph with nodes/edges/adj is required");
  }

  const dijkstra = (typeof dijkstraOverride === "function") ? dijkstraOverride : dijkstraDefault;
  const pathNodesToPolyline = (typeof pathNodesToPolylineOverride === "function")
    ? pathNodesToPolylineOverride
    : pathNodesToPolylineDefault;
  
  if (
    typeof dijkstra !== "function" ||
    typeof pathNodesToPolyline !== "function"
  ) {
    throw new Error(
      "buildWaterOnMesh: routing helpers are not available"
    );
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
    riverVertexIds: [],
    riverFit: null,
    shorelineOnMesh: null,

    riverEdgeIds: [],
    shorelineEdgeIds: [],
  };
  if (dock) {
    out.dockVertexId = dock.vertexId;
  }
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

    const path = routeRiverOnMesh({
      dock,
      land,
      graph,
      cityMesh,
      boundaryBinding,
      line:
        p.growth?.plan.waterCorridors[0]?.points ??
        line,
      dijkstra,
      pathNodesToPolyline,
    });
    if (!path) return null;
    out.riverOnMesh = path.polyline;

    out.riverEdgeIds = path.usedEdgeIds;

    out.riverVertexIds = path.vertexIds;

    out.riverFit = path.fit;
  }

  return indexWaterEdges(out, p);
}

export function indexWaterEdges(out, p) {
  const riverIds = riverPaths(out).flatMap(path => path.edgeIds);
  // Deterministic membership lists.
  const unique = ids =>
    [...new Set(ids)].sort((a, b) => a - b);

  const old = out.mesh ?? {};

  out.mesh = {
    ...old,

    riverEdgeIds: unique(riverIds),

    coastEdgeIds: unique(out.shorelineEdgeIds),

    waterEdgeIds: unique([
      ...riverIds,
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
