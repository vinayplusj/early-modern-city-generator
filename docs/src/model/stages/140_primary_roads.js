// docs/src/model/stages/140_primary_roads.js
//
// Stage 140: Primary roads (routed on graph view derived from CityMesh).
//
// Contract (v1, strict):
// - Always returns an object:
//   { primaryRoads, primaryRoadsMeta, gateForRoad, snappedNodes }.
// - primaryRoads is an array of polylines for current rendering.
// - primaryRoadsMeta carries mesh references (nodePath + edgeIds) for Milestone 5+.
//
// - Routing uses existing CityMesh vertices.
// - Endpoint selection preserves river banks.
// - The final mesh topology remains unchanged.

import { snapPointToGraph } from "../mesh/voronoi_planar_graph/snap.js";
import {
  dijkstraRoute,
  pathNodesToPolyline,
} from "../routing/shortest_path.js";
import {
  buildBlockedEdgeSet,
  buildRoadWaterIndex,
} from "../routing/blocked_edges.js";

import {
  pointInPolyOrOn,
} from "../../geom/poly.js";
import { buildRoutingCostInputs } from "../roads/routing_cost_inputs.js";
import { applyDeterministicEdgeFlags } from "../mesh/voronoi_planar_graph/water_flags.js";
import { isFinitePoint } from "../../geom/primitives.js";
import {
  assertWaterReferences,
} from "../mesh/city_mesh/invariants.js";

function assertPrimaryRoute(
  mesh,
  graph,
  blocked,
  road
) {
  const {
    intentId,
    startNode,
    goalNode,
    nodePath,
    edgeIds,
    polyline,
  } = road;

  if (
    startNode === goalNode ||
    nodePath[0] !== startNode ||
    nodePath.at(-1) !== goalNode ||
    nodePath.length !== edgeIds.length + 1 ||
    nodePath.length !== polyline.length ||
    !edgeIds.length
  ) {
    throw new Error(
      "[140] Invalid path for " + intentId
    );
  }

  for (let i = 0; i < nodePath.length; i++) {
    const u = nodePath[i];
    const p = mesh.vertices[u];

    if (
      !p ||
      p.x !== polyline[i].x ||
      p.y !== polyline[i].y
    ) {
      throw new Error(
        "[140] Vertex mismatch for " + intentId
      );
    }

    if (i === edgeIds.length) break;

    const v = nodePath[i + 1];
    const id = edgeIds[i];

    const edge = graph.edges[id];

    const h =
      mesh.halfEdges[
        mesh.edgeToHalfEdges[id]?.[0]
      ];

    if (
      !edge ||
      edge.id !== id ||
      edge.disabled ||
      blocked?.has(id) ||

      edge.a !== Math.min(u, v) ||
      edge.b !== Math.max(u, v) ||

      !graph.adj[u].some(
        s => s.to === v && s.edgeId === id
      ) ||

      !h ||
      h.edgeId !== id ||

      !(
        (h.origin === u && h.to === v) ||
        (h.origin === v && h.to === u)
      )
    ) {
      throw new Error(
        "[140] Invalid edge " +
        id +
        " for " +
        intentId
      );
    }
  }
}

export function runPrimaryRoadsStage({
  ctx,
  graph,
  waterModel,
  anchors,
  waterKind,
  primaryGateWarped,
  gatesWarped,
  gatePortals,
  boundaryExits,
}) {
  // ---------------- Road weight + blocking (FIELDS ONLY) ----------------
  const costInputs = buildRoutingCostInputs(ctx);
  
  // Dijkstra calls:
  // weightFn(edgeId, fromNode, toNode)

  function roadWeight(edgeId, u, v) {
    const edge = graph.edges[edgeId];

    if (!edge || edge.disabled) {
      return Infinity;
    }

    const meanPenalty = (
      costInputs.vertexPenalty(u) +
      costInputs.vertexPenalty(v)
    ) / 2;

    return edge.length * meanPenalty;
  }

  // ---------------- Snap endpoints (stable order; splitEdges mutates graph) ----------------
  const snapCfg = {
    graph,
    maxSnapDist: 40,
    splitEdges: false,
  };  
  const gateForRoad = (isFinitePoint(primaryGateWarped))
    ? primaryGateWarped
    : (Array.isArray(gatesWarped) && isFinitePoint(gatesWarped[0]) ? gatesWarped[0] : null);
  const primaryGateId =
    Array.isArray(gatesWarped) &&
    isFinitePoint(primaryGateWarped)
      ? gatesWarped.findIndex(g =>
          isFinitePoint(g) &&
          Math.hypot(g.x - primaryGateWarped.x, g.y - primaryGateWarped.y) <= 1e-6
        )
      : -1;

  const primaryGatePortal =
    Array.isArray(gatePortals) &&
    primaryGateId >= 0 &&
    primaryGateId < gatePortals.length
      ? gatePortals[primaryGateId]
      : null;

  const primaryBoundaryExit =
    Array.isArray(boundaryExits) &&
    primaryGateId >= 0 &&
    primaryGateId < boundaryExits.length
      ? boundaryExits[primaryGateId]
      : null;  
  
  // Apply edge flags before choosing routes.
  applyDeterministicEdgeFlags({
    edges: graph.edges,
    nodes: graph.nodes,
    waterModel,
    anchors,
    params: ctx.params,
  });
  
  // Road endpoint snapping must preserve
  // all validated CityMesh water references.

  const waterAudit = assertWaterReferences(
    ctx.state.routingMesh.cityMesh,
    graph,
    waterModel
  );
  
  // Blocked edges are a function of graph flags and hard-avoid params. Compute after flags are up to date.
  const blocked = buildBlockedEdgeSet(graph, ctx.params);

  // Log the verified edge flags and restrictions.
  if (ctx.params?.warpFort?.debug && graph && Array.isArray(graph.edges)) {
    let activeEdges = 0;
    let waterEdges = 0;
    let citadelEdges = 0;

    for (const e of graph.edges) {
      if (!e || e.disabled) continue;
      activeEdges += 1;
      if (e.flags && e.flags.isWater) waterEdges += 1;
      if (e.flags && e.flags.nearCitadel) citadelEdges += 1;
    }

    const blockedCount = blocked ? blocked.size : 0;

    console.info("[Routing] flags+blocked", {
      activeEdges,
      waterEdges,
      citadelEdges,
      blockedCount,
      hardAvoidWater: Boolean(ctx.params.roadHardAvoidWater),
      hardAvoidCitadel: Boolean(ctx.params.roadHardAvoidCitadel),
      waterKind,
    });
  }

  const mesh = ctx.state.routingMesh.cityMesh;

  const sources =
    ctx.state.fieldsMeta.stage.sources.plaza;

  const plaza = sources?.[0];

  if (
    sources?.length !== 1 ||
    !Number.isInteger(plaza) ||
    !graph.nodes[plaza] ||
    !isFinitePoint(anchors?.plaza)
  ) {
    throw new Error(
      "[140] Invalid plaza field source"
    );
  }

  const waterOnly = buildBlockedEdgeSet(
    graph,
    {
      ...ctx.params,
      roadHardAvoidWater: true,
      roadHardAvoidCitadel: false,
    }
  );

  const wet = new Set(
    waterAudit.sourceVertexIds
  );

  const index = buildRoadWaterIndex(
    graph,
    wet,
    plaza,
    blocked,
    waterOnly
  );

  const used = new Set([plaza]);

  const snappedNodes = {
    gate: null,
    plaza,
    citadel: null,
    docks: null,
  };

  const primaryRoadsMeta = [];

    function addRoad(intentId, role, point) {
    if (!isFinitePoint(point)) {
      throw new Error(
        "[140] Missing anchor for " + intentId
      );
    }

    const nearest = snapPointToGraph({
      point,
      ...snapCfg,
    });

    const distance = id => {
      const n = graph.nodes[id];

      return Math.hypot(
        n.x - point.x,
        n.y - point.y
      );
    };

    let candidates = [nearest];

    const conflict = used.has(nearest);

    if (conflict || wet.size) {
      const face = role === "citadel"

        ? mesh.faces[
            ctx.state.fieldsMeta
              .wardIdToFaceId[
                ctx.state.coreSet
                  .citadelWardId
              ]
          ]

        : mesh.faces.find(f =>
            pointInPolyOrOn(
              point,

              f.vertexIds.map(
                i => mesh.vertices[i]
              )
            )
          );

      if (!face) {
        throw new Error(
          "[140] Missing face for " + role
        );
      }

      const relocate =
        wet.has(nearest) ||
        index.side(nearest) !==
          index.banks[face.id];

      if (conflict || relocate) {
        const ids =
          !wet.size && role !== "citadel"

            ? mesh.vertices.map(v => v.id)

            : face.vertexIds;

        candidates = ids

          .filter(id =>
            !used.has(id) &&
            !wet.has(id)
          )

          .filter(id =>
            relocate ||
            distance(id) <=
              snapCfg.maxSnapDist
          )

          .sort((a, b) =>
            distance(a) - distance(b) ||
            a - b
          );

        if (relocate) {
          candidates =
            candidates.slice(0, 1);
        }
      }
    }

    const inward = role === "gate";
    let best = null;

    for (const id of candidates) {
      if (
        !Number.isInteger(id) ||
        !graph.nodes[id]
      ) {
        continue;
      }

      const startNode = inward ? id : plaza;
      const goalNode = inward ? plaza : id;

      const search = blockedEdgeIds =>
        dijkstraRoute({
          graph,
          startNode,
          goalNode,
          weightFn: roadWeight,
          blockedEdgeIds,
        });

      const dry =
        index.side(id) === index.home
          ? search(index.dryBlocked)
          : null;

      const route =
        dry ?? search(blocked);

      if (!route) continue;

      const water =
        index.classify(route);

      if (
        ctx.params.roadHardAvoidWater &&
        water.unresolved
      ) {
        continue;
      }

      const waterLength = route.edgeIds.reduce(
        (sum, e) =>
          sum + (
            waterOnly.has(e)
              ? graph.edges[e].length
              : 0
          ),
        0
      );

      if (
        !best ||
        waterLength < best.waterLength
      ) {
        best = {
          id,
          startNode,
          goalNode,
          route,
          waterLength,
          water,
        };
      }

      // Candidates are already ordered
      // by distance and vertex ID.
      if (waterLength === 0) break;
    }

    if (!best) {
      throw new Error(
        "[140] No valid mesh route for " +
        intentId
      );
    }

    const {
      id,
      startNode,
      goalNode,
      route,
      waterLength,
      water,
    } = best;

    const { nodePath, edgeIds } = route;

    const road = {
      intentId,

      from: inward ? role : "plaza",
      to: inward ? "plaza" : role,

      fromPoint:
        inward ? point : anchors.plaza,

      toPoint:
        inward ? anchors.plaza : point,

      startNode,
      goalNode,
      nodePath,
      edgeIds,

      polyline: pathNodesToPolyline({
        graph,
        nodePath,
      }),

      portalGateId: inward
        ? primaryGatePortal?.gateId ?? null
        : null,

      boundaryExitId: inward
        ? primaryBoundaryExit?.exitId ?? null
        : null,

      water,

      snap: {
        distance: distance(id),

        beyondSnapLimit:
          distance(id) >
            snapCfg.maxSnapDist,

        role,

        nearest,

        selected: id,

        reassigned: id !== nearest,

        waterLength,
      },

      costModel: {
        type: "fields_only_v1",
        weights: costInputs.weights,
        hasFields: costInputs.has,
      },
    };

    assertPrimaryRoute(
      mesh,
      graph,
      blocked,
      road
    );

    used.add(id);

    snappedNodes[role] = id;

    primaryRoadsMeta.push(road);
  }

    addRoad(
    "gate_plaza",
    "gate",
    gateForRoad
  );

  addRoad(
    "plaza_citadel",
    "citadel",
    anchors.citadel
  );

  if (anchors.docks != null) {
    addRoad(
      "plaza_docks",
      "docks",
      anchors.docks
    );
  }

  const primaryRoads =
    primaryRoadsMeta.map(
      road => road.polyline
    );

  if (ctx?.state) {
    ctx.state.primaryRoadsMeta = Array.isArray(primaryRoadsMeta) ? primaryRoadsMeta : [];
    ctx.state.primaryRoadsSnappedNodes = snappedNodes || { gate: null, plaza: null, citadel: null, docks: null };
    ctx.state.primaryRoadsGateForRoad = gateForRoad || null;
    ctx.state.primaryGatePortal = primaryGatePortal || null;
    ctx.state.primaryBoundaryExit = primaryBoundaryExit || null;
  }

  return {
    primaryRoads,
    primaryRoadsMeta,
    gateForRoad,
    snappedNodes,
    primaryGatePortal: primaryGatePortal || null,
    primaryBoundaryExit: primaryBoundaryExit || null,
  };
}
