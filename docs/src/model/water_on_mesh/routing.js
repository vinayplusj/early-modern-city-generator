// docs/src/model/water_on_mesh/routing.js

import { finitePoint, uniqueConsecutiveNodes, stitchPolylines } from "./util.js";
import { isFiniteNumber } from "../util/numbers.js";
import {
  dist,
  dist2,
} from "../../geom/primitives.js";

import {
  pointInPoly,
  pointOnSeg,
} from "../../geom/poly.js";

import {
  segmentIntersection,
  buildSplitPointsOnSegment,
} from "../../geom/intersections.js";

import {
  midpointOfEdge,
  pointToPolylineDistance,
} from "../mesh/voronoi_planar_graph/util.js";

import { assert } from "../util/assert.js";

export function makeLengthOnlyWeightFn(graph) {
  return (edgeId) => {
    const e = graph.edges[edgeId];
    if (!e || e.disabled) return Infinity;
    const base = isFiniteNumber(e.length) ? e.length : Infinity;
    return base;
  };
}

function findEdgeIdBetween(graph, u, v) {
  const nbrs = graph.adj[u] || [];
  let best = -1;
  for (const step of nbrs) {
    if (step && step.to === v && Number.isInteger(step.edgeId)) {
      if (best < 0 || step.edgeId < best) best = step.edgeId;
    }
  }
  return best;
}

function collectEdgeIdsFromNodePath(graph, nodePath) {
  const out = [];
  if (!Array.isArray(nodePath) || nodePath.length < 2) return out;
  for (let i = 1; i < nodePath.length; i++) {
    const u = nodePath[i - 1];
    const v = nodePath[i];
    if (!Number.isInteger(u) || !Number.isInteger(v)) continue;
    const edgeId = findEdgeIdBetween(graph, u, v);
    if (edgeId >= 0) out.push(edgeId);
  }
  return out;
}

export function snapPolylineToNodes({ graph, polyline, snapPointToGraph, snapCfg }) {
  const nodes = [];
  if (!Array.isArray(polyline)) return nodes;
  for (const p of polyline) {
    if (!finitePoint(p)) continue;
    const nodeId = snapPointToGraph({ point: p, ...snapCfg });
    nodes.push(nodeId);
  }
  return uniqueConsecutiveNodes(nodes);
}

export function routeNodesAsPolyline({
  graph,
  snappedNodes,
  dijkstra,
  pathNodesToPolyline,
  weightFn,
  blockedEdgeIds,
}) {
  if (!Array.isArray(snappedNodes) || snappedNodes.length < 2) return { polyline: [], usedEdgeIds: [] };

  const segPolys = [];
  const usedEdgeIds = [];

  for (let i = 1; i < snappedNodes.length; i++) {
    const a = snappedNodes[i - 1];
    const b = snappedNodes[i];
    if (a == null || b == null || a === b) continue;

    const nodePath = dijkstra({
      graph,
      startNode: a,
      goalNode: b,
      weightFn,
      blockedEdgeIds,
    });

    if (!Array.isArray(nodePath) || nodePath.length < 2) continue;

    const poly = pathNodesToPolyline({ graph, nodePath });
    if (Array.isArray(poly) && poly.length >= 2) {
      segPolys.push(poly);
      usedEdgeIds.push(...collectEdgeIdsFromNodePath(graph, nodePath));
    }
  }

  return { polyline: stitchPolylines(segPolys), usedEdgeIds };
}
function riverReach(line, ring) {
  const spans = [];

  let span = null;

  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];

    const len2 = dist2(a, b);

    if (len2 <= 1e-18) continue;

    const cuts = [];

    // Collect intersections with the city boundary.

    for (let j = 0; j < ring.length; j++) {
      const c = ring[j];
      const d = ring[(j + 1) % ring.length];

      const h = segmentIntersection(a, b, c, d);

      if (
        h.type === "proper" ||
        h.type === "touch"
      ) {
        cuts.push(h.t);
      }

      // Handle overlapping collinear segments.

      if (h.type === "collinear") {
        for (const p of [c, d]) {
          cuts.push(
            (
              (p.x - a.x) * (b.x - a.x) +
              (p.y - a.y) * (b.y - a.y)
            ) / len2
          );
        }
      }
    }

    const pts = buildSplitPointsOnSegment(
      a,
      b,
      cuts,
      1e-9
    );

    // Retain continuous interior sections.

    for (let j = 1; j < pts.length; j++) {
      const p = pts[j - 1];
      const q = pts[j];

      const m = {
        x: (p.x + q.x) / 2,
        y: (p.y + q.y) / 2,
      };

      const onBoundary = ring.some(
        (v, k) => pointOnSeg(
          m,
          v,
          ring[(k + 1) % ring.length],
          1e-9
        )
      );

      if (!pointInPoly(m, ring) || onBoundary) {
        span = null;
        continue;
      }

      if (!span) {
        span = {
          points: [p],
          length: 0,
        };

        spans.push(span);
      }

      span.points.push(q);
      span.length += dist(p, q);
    }
  }

  assert(
    spans.length > 0,
    "River misses the city interior"
  );

  // Select the longest continuous interior section.

  const best = spans.reduce(
    (a, b) => b.length > a.length ? b : a
  );

  return {
    points: best.points,
    spanCount: spans.length,
  };
}

export function routeRiverOnMesh({
  graph,
  cityMesh,
  boundaryBinding,
  line,
  dijkstra,
  pathNodesToPolyline,
  dock = null,
  land = new Set(),
}) {
  const {
    points,
    spanCount,
  } = riverReach(
    line,
    boundaryBinding.polygon
  );

  const entry = points[0];
  const exit = points[points.length - 1];

  const { nodes, edges, adj } = graph;

  // Existing exterior boundary vertices.

  const rim = new Set(
    boundaryBinding.halfEdgeIds.map(
      id => cityMesh.halfEdges[id].origin
    )
  );

  // Resolution-dependent geometric scale.

  const scale2 = edges.reduce(
    (sum, e) => sum + e.length ** 2,
    0
  ) / edges.length;

  assert(
    Number.isFinite(scale2) && scale2 > 0,
    "Invalid river scale"
  );

  const cost = (length, offset) =>
    length * (1 + offset ** 2 / scale2);

  // Calculate the cost of every eligible edge.

  const costs = edges.map(e => {
    if (
      e.disabled ||
      land.has(e.a) ||
      land.has(e.b) ||
      cityMesh.edgeToHalfEdges[e.id].length !== 2
    ) {
      return Infinity;
    }

    const offset = pointToPolylineDistance(
      midpointOfEdge(nodes, e),
      points
    );

    return cost(e.length, offset);
  });

  // Find boundary junctions connected to
  // the interior mesh.

  const starts = [];
  const ends = [];

  for (const id of rim) {
    if (!adj[id].some(s => !rim.has(s.to))) {
      continue;
    }

    const a = dist(nodes[id], entry);
    const b = dist(nodes[id], exit);

    if (a <= b) {
      starts.push({ id, gap: a });
    } else {
      ends.push({ id, gap: b });
    }
  }

  // Build candidate endpoint pairs.

  const pairs = [];

  for (const a of starts) {
    for (const b of ends) {
      pairs.push({
        start: a.id,
        end: b.id,

        bound:
          cost(a.gap, a.gap) +
          cost(b.gap, b.gap),
      });
    }
  }

  // Stable ordering and deterministic tie-breaking.

  pairs.sort(
    (a, b) =>
      a.bound - b.bound ||
      a.start - b.start ||
      a.end - b.end
  );

  function viaDock(a, b) {
  const leg = (end, used) =>
    dijkstra({
      graph,

      startNode: dock.vertexId,
      goalNode: end,

      weightFn: (id, from, to) =>
        (rim.has(to) && to !== end) ||
        dock.land.has(to) ||
        used?.has(to)
          ? Infinity
          : costs[id],
    });

  const first = leg(a);

  if (!first) return null;

  const second = leg(
    b,
    new Set(first)
  );

  return second
    ? first.reverse().concat(second.slice(1))
    : null;
}
  let best = null;

  for (const { start, end, bound } of pairs) {
    // All remaining path costs are non-negative.

    if (best && bound >= best.score) break;

  const path = dock
    ? viaDock(start, end) ??
      viaDock(end, start)?.reverse()
  
    : dijkstra({
        graph,
  
        startNode: start,
        goalNode: end,
  
        weightFn: (id, from, to) =>
          rim.has(to) && to !== end
            ? Infinity
            : costs[id],
      });

    if (!path) continue;

    const ids = collectEdgeIdsFromNodePath(
      graph,
      path
    );

    assert(
      ids.length === path.length - 1,
      "Incomplete river path"
    );

    const score = ids.reduce(
      (sum, id) => sum + costs[id],
      bound
    );

    if (!best || score < best.score) {
      best = { path, ids, score };
    }
  }
  if (!best && dock) return null;
  assert(
    best,
    "No interior river route between boundary junctions"
  );

  const polyline = pathNodesToPolyline({
    graph,
    nodePath: best.path,
  });

  return {
    polyline,

    usedEdgeIds: best.ids,

    vertexIds: best.path,

    fit: {
      method: dock
        ? "via_dock_v1"
        : "interior_dijkstra_v1",

      spanCount,

      entry,
      exit,

      scale2,

      entryGap: dist(
        entry,
        polyline[0]
      ),

      exitGap: dist(
        exit,
        polyline[polyline.length - 1]
      ),
    },
  };
}
