// docs/src/model/boundary/build_boundary_exits.js
//
// Build canonical outer-boundary exits for outward road continuation.
// v1: gate-based radial exits only.

import {
  pointSegmentDistance,
  signedArea,
} from "../../geom/poly.js";

import {
  dijkstraRoute,
} from "../routing/shortest_path.js";
import { assert } from "../util/assert.js";

function unit(v) {
  const m = Math.hypot(v.x, v.y);
  if (!Number.isFinite(m) || m <= 1e-9) return { x: 0, y: 0 };
  return { x: v.x / m, y: v.y / m };
}

function raySegIntersection(p, d, a, b) {
  const rx = d.x;
  const ry = d.y;
  const sx = b.x - a.x;
  const sy = b.y - a.y;

  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) <= 1e-9) return null;

  const qpx = a.x - p.x;
  const qpy = a.y - p.y;

  const tRay = (qpx * sy - qpy * sx) / denom;
  const tSeg = (qpx * ry - qpy * rx) / denom;

  if (!(tRay >= 0)) return null;
  if (!(tSeg >= 0 && tSeg <= 1)) return null;

  return {
    tRay,
    tSeg,
    point: {
      x: p.x + tRay * rx,
      y: p.y + tRay * ry,
    },
  };
}

export function reserveApproaches({
  growth,
  graph,
  gates,
  first,
  centre,
  outerBoundary,
  exterior,
  rim,
  exits,
  dock,
  water,
}) {
  const used = new Set();
  const approaches = [];

  const nodes = graph.nodes;

  const bank =
    water.riverOnMesh ??
    water.shorelineOnMesh ??
    [];

  // Prefer exits with visible clearance from water.

  const near = new Set(
    exits.filter(id =>
      bank.some((p, j) =>
        j > 0 &&
        pointSegmentDistance(
          nodes[id],
          bank[j - 1],
          p
        ) < 14
      )
    )
  );

  function path(gate, end) {
    return dijkstraRoute({
      graph,

      startNode: gate.outerId,
      goalNode: end,

      blockedEdgeIds: exterior,

      weightFn: (id, from, to) =>
        (
          rim.has(to) ||
          to === dock
        ) && to !== end
          ? Infinity
          : graph.edges[id].length,
    });
  }

  function reserve(route) {
    assert(route, "No dry approach");

    for (const id of route.edgeIds) {
      const e = graph.edges[id];

      approaches.push([
        nodes[e.a],
        nodes[e.b],
      ]);
    }
  }

  // Preserve a clear route to the dock.

  if (dock != null) {
    reserve(path(gates[first], dock));
  }

  // Give the primary gate first choice.

  for (const i of [first, ...gates.keys()]) {
    const g = gates[i];

    if (g.exitVertexId != null) continue;

    approaches.push([
      g,
      nodes[g.outerId],
    ]);

    const dir = unit({
      x: g.x - centre.x,
      y: g.y - centre.y,
    });

    // The radial intersection supplies
    // the preferred direction.

    const target = outerBoundary
      .map((a, j) =>
        raySegIntersection(
          g,
          dir,
          a,
          outerBoundary[
            (j + 1) % outerBoundary.length
          ]
        )
      )
      .filter(Boolean)
      .sort((a, b) => a.tRay - b.tRay)[0]
      ?.point;

    assert(target, "Missing exit direction");
    const c =
      growth?.plan.roadCorridors.find(
        x => x.gateIds.includes(i)
      );
    
    const aim = c
      ? {
          x: c.point.x + 36 * c.outward.x,
          y: c.point.y + 36 * c.outward.y,
        }
      : target;
    const choices = [];

    for (const id of exits) {
      const route = path(g, id);

      if (!route) continue;

      const v = nodes[id];

      const length = route.edgeIds.reduce(
        (sum, k) =>
          sum + graph.edges[k].length,
        0
      );

      const offset = Math.hypot(
        v.x - aim.x,
        v.y - aim.y
      );

      choices.push({
        id,
        route,
        score: length + (c ? 4 : 1) * offset,
        taken: used.has(id),
      });
    }

    const best = choices.sort((a, b) =>
      near.has(a.id) - near.has(b.id) ||
      a.taken - b.taken ||
      a.score - b.score ||
      a.id - b.id
    )[0];

    assert(
      best,
      "No dry exit for gate " + i
    );

    g.exitVertexId = best.id;

    used.add(best.id);

    reserve(best.route);
  }

  return approaches;
}

export function buildBoundaryExits({
  outerBoundary,
  gates,
  gatePortals,
}) {
  const sign = Math.sign(
    signedArea(outerBoundary)
  );

  return gates.map((gate, gateId) => {
    const portal = gatePortals[gateId];

    const point = portal.exitPoint;

    const i = outerBoundary.findIndex(
      (a, j) =>
        pointSegmentDistance(
          point,
          a,
          outerBoundary[
            (j + 1) % outerBoundary.length
          ]
        ) <= 1e-6
    );

    assert(
      i >= 0 &&
      portal.vertexId === gate.exitVertexId,
      "Invalid exit binding"
    );

    const a = outerBoundary[i];

    const b =
      outerBoundary[
        (i + 1) % outerBoundary.length
      ];

    const dx = b.x - a.x;
    const dy = b.y - a.y;

    const t = (
      (point.x - a.x) * dx +
      (point.y - a.y) * dy
    ) / (dx * dx + dy * dy);

    return {
      exitId: gateId,

      gateId,

      portalGateId: portal.gateId,

      kind: "gate_mesh",

      vertexId: portal.vertexId,

      point,

      outerBoundarySegIndex: i,

      t: Math.min(1, Math.max(0, t)),

      outward: unit({
        x: sign * dy,
        y: -sign * dx,
      }),

      sourcePoint: {
        x: gate.x,
        y: gate.y,
      },
    };
  });
}
