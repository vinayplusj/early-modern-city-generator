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

import {
  buildPrimaryRoadIntents,
} from "../generate_helpers/roads_stage.js";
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
  segIntersect,
} from "../../geom/poly.js";
import { buildRoutingCostInputs } from "../roads/routing_cost_inputs.js";
import { applyDeterministicEdgeFlags } from "../mesh/voronoi_planar_graph/water_flags.js";
import {
  isFinitePoint,
  dist,
  sub,
  unitOrNull,
} from "../../geom/primitives.js";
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

function buildGrowthPlan(roads, exits, main, water) {
  const groups = new Map();
  const seen = new Set();

  const routes = roads
    .filter(r => r.outward === true)
    .sort((a, b) => a.startGate - b.startGate);

  for (const r of routes) {
    const e = exits.find(
      x => x.exitId === r.boundaryExitId
    );

    if (
      !e ||
      seen.has(e.gateId) ||
      r.startGate !== e.gateId ||
      r.goalNode !== e.vertexId ||
      dist(r.trace.at(-1), e.point) > 1e-6
    ) {
      throw Error(
        "[140] Invalid growth route " + r.intentId
      );
    }

    seen.add(e.gateId);

    // Estimate the direction of the final road approach.
    const prev = r.trace.findLast(
      p => dist(p, e.point) >= 20
    ) ?? r.trace.at(-2);

    const dir = unitOrNull(
      sub(e.point, prev)
    );

    if (!dir) {
      throw Error("[140] Invalid approach");
    }

    const id = e.vertexId;

    // Multiple gates can share one physical exit.
    if (!groups.has(id)) {
      groups.set(id, {
        vertexId: id,
        gateIds: [],

        primary: id === main.vertexId,

        point: { ...e.point },
        outward: { ...e.outward },

        outerBoundarySegIndex:
          e.outerBoundarySegIndex,

        t: e.t,

        approachDirection: dir,
      });
    }

    const c = groups.get(id);

    c.gateIds.push(e.gateId);

    // Give the primary road precedence.
    if (e.gateId === main.gateId) {
      c.approachDirection = dir;
    }
  }

  const path =
    water.riverOnMesh ??
    water.shorelineOnMesh;

  return {
    version: 1,

    roadCorridors: [...groups.values()]
      .sort((a, b) => a.vertexId - b.vertexId),

    waterCorridors: path
      ? [{
          kind: water.kind,

          points: path.map(
            ({ x, y }) => ({ x, y })
          ),
        }]
      : [],

    provenance: {
      sourceStage: 140,
      source: "primaryRoadsMeta",
    },
  };
}

export function runPrimaryRoadsStage({
  ctx,
  graph,
  waterModel,
  anchors,
  waterKind,
  primaryGateWarped,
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
  const gateForRoad = primaryGateWarped;

  const gateId =
    ctx.state.gateAuthority?.primaryGateId;

  const portals = gatePortals.filter(
    p => p.gateId === gateId
  );

  const exits = boundaryExits.filter(
    e => e.gateId === gateId
  );

  const [primaryGatePortal] = portals;

  const [primaryBoundaryExit] = exits;

  const matchesGate = p =>
    isFinitePoint(p) &&
    Math.hypot(
      p.x - gateForRoad.x,
      p.y - gateForRoad.y
    ) <= 1e-6;

  if (
    !Number.isInteger(gateId) ||
    !isFinitePoint(gateForRoad) ||

    portals.length !== 1 ||
    exits.length !== 1 ||

    primaryBoundaryExit.portalGateId !==
      gateId ||

    !Number.isInteger(
      primaryBoundaryExit.exitId
    ) ||

    !matchesGate(primaryGatePortal.point) ||

    !matchesGate(
      primaryBoundaryExit.sourcePoint
    )
  ) {
    throw new Error(
      "[140] Invalid primary gate, portal or exit"
    );
  }
  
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

  const plaza = ctx.state.gatePlan.plaza;

  if (
    !sources?.includes(plaza) ||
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

  const intents =
    buildPrimaryRoadIntents(anchors);

  const byIntent = Object.create(null);

  const plan = ctx.state.gatePlan;
  
  const interior = new Set([
    ...plan.blocked,
    ...index.dryBlocked,
  ]);
  
  const dockBlocked = new Set(
    index.dryBlocked
  );
  
  const gates = anchors.gates;
  
  const byEdge = new Map(
    gates.map(g => [g.edgeId, g])
  );
  
  // Dock roads may leave the curtain
  // only through a declared gate.
  
  for (const e of graph.edges) {
    if (
      graph.edgeCells[e.id].length !== 2 ||
  
      (
        plan.crossings.has(e.id) &&
        !byEdge.has(e.id)
      ) ||
  
      [e.a, e.b].some(v =>
        wet.has(v) &&
        v !== anchors.docks?.vertexId
      )
    ) {
      dockBlocked.add(e.id);
    }
  }
  
  // Connect every other gate
  // to the primary gate.
  
  for (const i of gates.keys()) {
    if (i !== gateId) {
      intents.push({
        intentId: "gate_" + i + "_primary",
        from: "gate_" + i,
        to: "gate",
        gateIndex: i,
      });
    }
  }
const exterior = new Set([
  ...plan.exterior,
  ...index.dryBlocked,
]);

const wall = ctx.state.warp.wallForDraw;

for (const e of graph.edges) {
  // Only the dedicated dock route may
  // terminate at a water vertex.

  if (
    wet.has(e.a) ||
    wet.has(e.b)
  ) {
    exterior.add(e.id);
  }

  if (
    byEdge.has(e.id) ||
    plan.exterior.has(e.id)
  ) continue;

  // Reject edges intersecting the final
  // composite fortress wall.

  const intersectsWall = wall.some(
    (p, i) =>
      segIntersect(
        graph.nodes[e.a],
        graph.nodes[e.b],
        p,
        wall[(i + 1) % wall.length]
      )
  );

  if (intersectsWall) {
    exterior.add(e.id);
    dockBlocked.add(e.id);
  }
}

for (const i of gates.keys()) {
  intents.push({
    intentId: "gate_" + i + "_exit",

    from: "gate_" + i + "_outer",

    to: "exit_" + i,

    gateIndex: i,

    outward: true,
  });
}
  
  function routeExit({
  intentId,
  from,
  to,
  gateIndex: i,
}) {
  const gate = gates[i];

  const exit = boundaryExits[i];

  const startNode = gate.outerId;

  const goalNode = exit.vertexId;

  const route = dijkstraRoute({
    graph,

    startNode,
    goalNode,

    blockedEdgeIds: exterior,

    weightFn: (id, u, v) =>
      plan.rim.has(v) && v !== goalNode
        ? Infinity
        : roadWeight(id, u, v),
  });

  if (!route) {
    throw Error(
      "No exterior path for " + intentId
    );
  }

  const polyline = pathNodesToPolyline({
    graph,
    nodePath: route.nodePath,
  });

  const road = {
    intentId,
    from,
    to,

    startNode,
    goalNode,

    ...route,

    polyline,

    trace: [
      {
        x: gate.x,
        y: gate.y,
      },

      ...polyline,
    ],

    fromPoint: gate,

    toPoint: exit.point,

    startGate: i,

    endGate: null,

    portalGateId: i,

    boundaryExitId: exit.exitId,

    outward: true,

    gateEdgeId: gate.edgeId,

    gateEdgeT: gate.edgeT,

    water: index.classify(route),

    costModel: {
      type: "fields_only_v1",
      weights: costInputs.weights,
      hasFields: costInputs.has,
    },
  };

  assertPrimaryRoute(
    mesh,
    graph,
    exterior,
    road
  );

  const last = road.trace.at(-1);

  if (
    gate.exitVertexId !== goalNode ||

    gatePortals[i].vertexId !== goalNode ||

    last.x !== exit.point.x ||
    last.y !== exit.point.y ||

    road.water.contacts.length ||

    route.nodePath
      .slice(0, -1)
      .some(v => plan.rim.has(v))
  ) {
    throw Error(
      "Invalid exterior path for " +
      intentId
    );
  }

  snappedNodes[from] = startNode;

  snappedNodes[to] = goalNode;

  return road;
}
  
  function routeIntent({
    intentId,
    from,
    to,
    gateIndex = gateId,
  }) {
    const link = to === "gate";
    const inward = from === "gate" || link;
  
    const role = inward ? from : to;
  
    const point = inward
      ? gates[gateIndex]
      : anchors[role];
  
    const dock = role === "docks";
  
    const deny = dock
      ? dockBlocked
      : interior;
  
    const nearest = snapPointToGraph({
      point,
      ...snapCfg,
    });
  
    const distance = id =>
      Math.hypot(
        graph.nodes[id].x - point.x,
        graph.nodes[id].y - point.y
      );
  
    let candidates;
  
    if (inward) {
      candidates = [point.innerId];
  
    } else if (dock) {
      if (
        nearest !== point.vertexId ||
        nearest !== waterModel.dockVertexId ||
        !wet.has(nearest) ||
        distance(nearest) > 1e-6
      ) {
        throw Error("Invalid dock");
      }
  
      candidates = [nearest];
  
    } else {
      const wardId =
        ctx.state.coreSet.citadelWardId;
  
      const faceId =
        ctx.state.fieldsMeta.wardIdToFaceId[wardId];
  
      const face = mesh.faces[faceId];
  
      candidates = face.vertexIds
        .filter(v =>
          !used.has(v) &&
          !wet.has(v)
        )
        .sort((a, b) =>
          distance(a) - distance(b) ||
          a - b
        );
    }
  
    for (const id of candidates) {
      const startNode = inward
        ? id
        : plaza;
  
      const goalNode = link
        ? gateForRoad.innerId
        : inward
          ? plaza
          : id;
  
      const route = dijkstraRoute({
        graph,
        startNode,
        goalNode,
        weightFn: roadWeight,
        blockedEdgeIds: deny,
      });
  
      if (!route) continue;
  
      const {
        nodePath,
        edgeIds,
      } = route;
  
      const polyline = pathNodesToPolyline({
        graph,
        nodePath,
      });
  
      // Preserve exact partial edges between
      // wall intersections and mesh vertices.
  
      const trace = [];
  
      const xy = p => ({
        x: p.x,
        y: p.y,
      });
  
      if (inward) {
        trace.push(xy(point));
      }
  
      for (let i = 0; i < polyline.length; i++) {
        trace.push(polyline[i]);
  
        if (byEdge.has(edgeIds[i])) {
          trace.push(
            xy(byEdge.get(edgeIds[i]))
          );
        }
      }
  
      if (link) {
        trace.push(xy(gateForRoad));
      }
  
      const road = {
        intentId,
        from,
        to,
  
        startNode,
        goalNode,
  
        nodePath,
        edgeIds,
        polyline,
        trace,
  
        fromPoint: inward
          ? point
          : anchors.plaza,
  
        toPoint: link
          ? gateForRoad
          : inward
            ? anchors.plaza
            : point,
  
        startGate: inward
          ? gateIndex
          : null,
  
        endGate: link
          ? gateId
          : null,
  
        portalGateId: inward
          ? gateIndex
          : null,
  
        boundaryExitId: inward
          ? boundaryExits.find(
              e => e.gateId === gateIndex
            ).exitId
          : null,
  
        water: index.classify(
          route,
          dock ? id : null
        ),
  
        snap: {
          role,
          nearest,
          selected: id,
          distance: distance(id),
  
          reassigned: id !== nearest,
  
          beyondSnapLimit:
            distance(id) > snapCfg.maxSnapDist,
  
          waterLength: 0,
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
        deny,
        road
      );
  
      used.add(id);
  
      snappedNodes[role] = id;
  
      return road;
    }
  
    throw Error(
      "[140] No valid mesh route for " +
      intentId
    );
  }

  const primaryRoadsMeta =
    intents.map(intent => {
      const road = intent.outward
        ? routeExit(intent)
        : routeIntent(intent);

      const {
        intentId,
        from,
        to,
      } = intent;

      if (
        byIntent[intentId] ||

        road.intentId !== intentId ||

        road.from !== from ||
        road.to !== to ||

        road.startNode !==
          snappedNodes[from] ||

        road.goalNode !==
          snappedNodes[to]
      ) {
        throw new Error(
          "[140] Invalid road intent " +
          intentId
        );
      }

      byIntent[intentId] = road;

      return road;
    });

  return {
    intents,
  
    byIntent,
  
    primaryRoadsMeta,
  
    growthPlan: buildGrowthPlan(
      primaryRoadsMeta,
      boundaryExits,
      primaryBoundaryExit,
      waterModel
    ),
  
    primaryRoads:
      primaryRoadsMeta.map(
        r => r.trace
      ),

    snappedNodes,

    gateForRoad,

    primaryGatePortal,

    primaryBoundaryExit,
  };
}
