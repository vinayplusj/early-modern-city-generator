// docs/src/model/stages/docks.js
//
// Docks anchor placement.
//
// Milestone 4.9 repair:
// - Dock anchors must never publish inside the fort wall.
// - A dock is accepted only when it is:
//   1) finite
//   2) inside the outer boundary
//   3) outside the wallBase polygon
//   4) inside the canvas
//
// If no valid dock point can be found deterministically, return null.
// This is safer than publishing a bad dock anchor.

import {
  dist2,
  isFinitePoint,
} from "../../geom/primitives.js";

import {
  pointInPolyOrOn,
  supportPoint,
} from "../../geom/poly.js";

import {
  dijkstra,
} from "../routing/shortest_path.js";

import {
  getPlazaSourceVertexIds,
} from "../fields/field_sources.js";

import {
  makeMeshAccessFromCityMesh,
} from "../fields/mesh_access_from_city_mesh.js";

function inCanvas(p, width, height, pad = 10) {
  return (
    isFinitePoint(p) &&
    p.x >= pad &&
    p.x <= width - pad &&
    p.y >= pad &&
    p.y <= height - pad
  );
}

function insideOuterBoundary(p, outerBoundary) {
  if (!Array.isArray(outerBoundary) || outerBoundary.length < 3) return true;
  return pointInPolyOrOn(p, outerBoundary, 1e-6);
}

function outsideWall(p, wallBase) {
  if (!Array.isArray(wallBase) || wallBase.length < 3) return true;
  return !pointInPolyOrOn(p, wallBase, 1e-6);
}

function isValidDockPoint(p, {
  outerBoundary,
  wallBase,
  width,
  height,
}) {
  return (
    isFinitePoint(p) &&
    inCanvas(p, width, height, 10) &&
    insideOuterBoundary(p, outerBoundary) &&
    outsideWall(p, wallBase)
  );
}

export function* dockPlans(ctx, graph, cityMesh, water) {
  if (!ctx.site.hasDock || water.kind === "none") {
    yield null;
    return;
  }

  const s = ctx.state;

  const {
    anchors,
    outerBoundary,
    primaryGate: gate,
  } = s;

  const [plaza] = getPlazaSourceVertexIds({
    anchors,
    meshAccess: makeMeshAccessFromCityMesh(cityMesh),
  });

  const rim = new Set(
    cityMesh.boundaryLoops[0].vertexIds
  );

  const coast = water.kind === "coast";

  const target =
    ctx.params.growth?.dock ??
    (
      coast
        ? supportPoint(
            outerBoundary,
            s.waterIntent.dir
          )
        : gate
    );

  const ring =
    s.wards.fortHulls.outerHull.outerLoop;

  const choices = graph.nodes
    .filter(p =>
      rim.has(p.id) === coast &&
      graph.adj[p.id].length >= 3 &&
      inCanvas(p, ctx.canvas.w, ctx.canvas.h) &&
      outsideWall(p, ring)
    )
    .sort((a, b) =>
      dist2(a, target) - dist2(b, target) ||
      a.id - b.id
    );

  const core = graph.nodes
    .filter(p =>
      pointInPolyOrOn(
        p,
        s.wards.fortHulls.innerHull.outerLoop
      )
    )
    .map(p => p.id);

  for (const p of choices) {
    const path = dijkstra({
      graph,
      startNode: plaza,
      goalNode: p.id,

      weightFn: (id, from, to) =>
        rim.has(to) && to !== p.id
          ? Infinity
          : graph.edges[id].length,
    });

    if (path) {
      yield {
        vertexId: p.id,

        land: new Set([
          ...core,
          ...path.slice(0, -1),
        ]),
      };
    }
  }

  yield null;
}

export function buildDocks({
  hasDock,
  routingMesh,
  wall,
  wallBase,
  outerBoundary,
  width,
  height,
}) {
  if (!hasDock) return null;

  const {
    graph,
    waterModel,
    waterAudit,
  } = routingMesh;

  const id = waterModel.dockVertexId;

  if (id == null) return null;

  const p = graph.nodes[id];

  if (
    !waterAudit.sourceVertexIds.includes(id) ||

    !isValidDockPoint(p, {
      wallBase,
      outerBoundary,
      width,
      height,
    }) ||

    !outsideWall(p, wall)
  ) {
    throw new Error(
      "[130] Invalid fixed dock"
    );
  }

  return {
    x: p.x,
    y: p.y,
    vertexId: id,
  };
}
