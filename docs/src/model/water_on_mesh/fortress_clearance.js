// Stage 111. Validate the visible extent of each final water path.
import { completeRiver } from "./river_features.js";
import { riverPaths, waterPaths } from "./paths.js";

import {
  pointInPolyOrOn,
  pointSegmentDistance,
  segIntersect,
} from "../../geom/poly.js";

import {
  isFinitePoint,
} from "../../geom/primitives.js";

import {
  buildWaterOnMesh,
} from "./build.js";

import {
  applyDeterministicEdgeFlags,
} from "../mesh/voronoi_planar_graph/water_flags.js";

import {
  assertWaterReferences,
} from "../mesh/city_mesh/invariants.js";

export const BANK_WIDTH = Object.freeze({
  none: 0,
  river: 12,
  coast: 22,
});

const EPS = 1e-6;

// Check the distance between two complete segments.

export function withinDistance(
  a,
  b,
  c,
  d,
  radius
) {
  if (
    Math.max(a.x, b.x) + radius <
      Math.min(c.x, d.x) ||

    Math.max(c.x, d.x) + radius <
      Math.min(a.x, b.x) ||

    Math.max(a.y, b.y) + radius <
      Math.min(c.y, d.y) ||

    Math.max(c.y, d.y) + radius <
      Math.min(a.y, b.y)
  ) {
    return false;
  }

  return (
    segIntersect(a, b, c, d) ||

    pointSegmentDistance(a, c, d) <= radius ||
    pointSegmentDistance(b, c, d) <= radius ||
    pointSegmentDistance(c, a, b) <= radius ||
    pointSegmentDistance(d, a, b) <= radius
  );
}

// Build a validation function for the final fortress.

export function wallGuard(warp, kind) {
  const radius = BANK_WIDTH[kind] / 2;

  const loops = [
    [
      warp.wallCurtainForDraw,

      radius +
        (warp.warpWall.drawCurtain?.width ?? 3) / 2,
    ],
    [
      warp.wallForDraw,

      radius +
        (warp.warpWall.drawComposite?.width ?? 6) / 2,
    ],
  ];

  if (
    !Number.isFinite(radius) ||

    loops.some(([loop, width]) =>
      !Number.isFinite(width) ||
      !(loop?.length >= 3) ||
      !loop.every(isFinitePoint)
    )
  ) {
    throw Error(
      "[111] Invalid water or fortress geometry"
    );
  }

  const interior = new Map();

  function inside(p) {
    if (!interior.has(p)) {
      interior.set(
        p,
        loops.some(
          ([loop]) => pointInPolyOrOn(p, loop)
        )
      );
    }

    return interior.get(p);
  }

  return (a, b) =>
    isFinitePoint(a) &&
    isFinitePoint(b) &&
    !inside(a) &&
    !inside(b) &&

    loops.every(
      ([loop, clearance]) =>
        !loop.some(
          (p, i) =>
            withinDistance(
              a,
              b,
              p,
              loop[(i + 1) % loop.length],
              clearance + EPS
            )
        )
    );
}

// Find an alternative river using the current mesh.
// Preserve both endpoints, dock and gate approaches.

function fitRiver(ctx, safe) {
  const s = ctx.state;

  const {
    cityMesh,
    graph,
    boundaryBinding,
  } = s.routingMesh;

  const {
    riverVertexIds: ids,
    dockVertexId,
  } = s.waterModel;

  const plan = s.gatePlan;

  const land = new Set(plan.rim);

  land.delete(ids[0]);

  land.delete(ids.at(-1));

  for (const segment of plan.approaches) {
    for (const p of segment) {
      if (graph.nodes[p.id] === p) {
        land.add(p.id);
      }
    }
  }

  for (const g of plan.gates) {
    land.add(g.outerId);
  }

  if (dockVertexId != null) {
    land.delete(dockVertexId);
  }

  // Temporarily disable edges that violate clearance.
  // Keep the original mesh IDs.

  const edges = graph.edges.map(e =>
    land.has(e.a) ||
    land.has(e.b) ||
    !safe(
      graph.nodes[e.a],
      graph.nodes[e.b]
    )
      ? {
          ...e,
          disabled: true,
        }
      : e
  );

  const candidate = buildWaterOnMesh({
    graph: {
      ...graph,
      edges,
    },

    cityMesh,

    boundaryBinding,

    land,

    waterModel: s.waterModel,

    params: ctx.params,

    dock: dockVertexId == null
      ? null
      : {
          vertexId: dockVertexId,
          land,
        },
  });

  return candidate ?? s.waterModel;
}

// Stage 111.

export function runFortressWaterStage({
  ctx,
  debug,
}) {
  const s = ctx.state;

  const kind = ctx.params.splitWards && s.waterModel.riverOnMesh ? "river" : s.waterModel.kind;

  if (kind === "none") {
    s.waterModel.moatEdgeIds = [];

    debug.fortressWater = {
      ok: true,
      kind,
      bankWidth: 0,
      segments: 0,
    };

    return;
  }

  const safe = wallGuard(s.warp, kind);

  let water = s.waterModel;

  if (!ctx.params.splitWards && kind === "river") {
    const candidate = fitRiver(ctx, safe);

    const current = water.riverOnMesh;

    const clear =
      current.length >= 2 &&

      current.every(
        (p, i) =>
          i === 0 ||
          safe(current[i - 1], p)
      );

    // Change the river when clearance fails or
    // the alternative route shares the moat.

    if (
      !clear ||
      sharedMoatEdges(
        candidate,
        s.moatworks
      ).length
    ) {
      water = candidate;
    }
  }

  if (!ctx.params.splitWards && kind === "river") water = completeRiver(ctx, water, safe);

  water.moatEdgeIds = sharedMoatEdges(
    water,
    s.moatworks
  );

  const path =
    kind === "river"
      ? water.riverOnMesh
      : water.shorelineOnMesh;

  const paths = waterPaths(water);
  const safeCoast = water.shorelineOnMesh ? wallGuard(s.warp, "coast") : null;
  for (const { role, points } of paths) {
    const clear = role === "shoreline" ? safeCoast : safe;
    if (points.length < 2 || points.some((p, i) => i && !clear(points[i - 1], p))) {
      throw Error("[111] " + role + " bank intersects fortress");
    }
  }

  const mesh = s.routingMesh;

  const dock = water.dockVertexId;

  const bank = dock == null
    ? path[Math.floor(path.length / 2)]
    : mesh.graph.nodes[dock];

  water.bankPoint = {
    x: bank.x,
    y: bank.y,
  };

  water.bankWidth = BANK_WIDTH[kind];

  water.shoreline = water.shorelineOnMesh ?? path;

  if (kind === "river") {
    water.river = {
      ...water.river,
      polyline: path,
    };
  }
  if (water.shorelineOnMesh) {
    const coast = water.shorelineOnMesh;
    // Extend the sea outwards from the shoreline.

    const { x, y } = s.anchors.centre;

    const far = coast
      .map(p => ({
        x: 2 * p.x - x,
        y: 2 * p.y - y,
      }))
      .reverse();

    const polygon = coast.concat(far);

    if (
      pointInPolyOrOn(
        s.anchors.centre,
        polygon
      ) ||

      polygon.some(
        (p, i) =>
          !safeCoast(
            p,
            polygon[(i + 1) % polygon.length]
          )
      )
    ) {
      throw Error(
        "[111] Invalid coastal water polygon"
      );
    }

    water.coast = {
      ...water.coast,
      polygon,
    };

    if (water.kind === "river_mouth") {
      const mouth = mesh.graph.nodes[water.mouthVertexId];
      const geometry = {
        kind: "coast_curve",
        source: "outerBoundary_seaward_segment",
        fitMode: "outer_boundary_neighbour_curve",
        curve: coast,
        bankPoint: { x: mouth.x, y: mouth.y },
        boundaryEdgeIds: water.shorelineEdgeIds.slice(),
        diagnostics: {
          attempted: true,
          accepted: true,
          neighboursOuterBoundary: true,
          curveLiesOnOuterBoundary: true,
          intersectsOuterBoundaryAsPolygon: false,
          isPolygon: false,
          seedSource: "mouthVertexId",
          curvePointCount: coast.length,
          outerBoundaryPointCount: s.outerBoundary.length,
        },
      };
      s.coastGeometry = s.hullModel.coastGeometry = mesh.coastGeometry = geometry;
      water.shorelineWidth = BANK_WIDTH.coast;
    } else {
      mesh.coastGeometry.bankPoint = water.bankPoint;
    }
  }

  // Refresh water classifications in both graphs.

  for (const graph of [
    mesh.graph,
    mesh.vorGraph,
  ]) {
    applyDeterministicEdgeFlags({
      edges: graph.edges,
      nodes: graph.nodes,
      waterModel: water,
      anchors: s.anchors,
      params: ctx.params,
    });
  }

  mesh.waterAudit = assertWaterReferences(
    mesh.cityMesh,
    mesh.graph,
    water
  );

  if (
    ctx.site.hasDock &&

    !mesh.waterAudit.sourceVertexIds.includes(
      dock
    )
  ) {
    throw Error(
      "[111] Dock is no longer on the water"
    );
  }

  // Refresh the exterior restrictions if
  // the river has moved.

  if (
    kind === "river" &&
    water !== s.waterModel
  ) {
    const plan = s.gatePlan;

    const wet = new Set(
      mesh.waterAudit.sourceVertexIds
    );

    const inside = mesh.graph.nodes.map(
      p => pointInPolyOrOn(
        p,
        s.warp.wallCurtainForDraw
      )
    );

    plan.exterior = new Set();

    for (const e of mesh.graph.edges) {
      if (
        e.disabled ||
        e.flags.isWater ||

        mesh.graph.edgeCells[e.id].length !== 2 ||

        inside[e.a] ||
        inside[e.b] ||

        plan.crossings.has(e.id) ||

        [e.a, e.b].some(
          v => wet.has(v) && v !== dock
        )
      ) {
        plan.exterior.add(e.id);
      }
    }
  }

  mesh.waterModel =
    s.waterModel =
    ctx.mesh.water =
    water;

  debug.fortressWater = {
    ok: true,
    kind: water.kind,
    bankWidth: water.bankWidth,
    segments: paths.reduce((n, p) => n + p.edgeIds.length, 0),
  };
}

// Identify river segments sharing the defensive moat.

function sharedMoatEdges(
  water,
  { ditchOuter, ditchInner }
) {
  const shared = [];

  if (!water.riverOnMesh) return shared;

  const radius = BANK_WIDTH.river / 2;

  const inMoat = p =>
    pointInPolyOrOn(p, ditchOuter) &&
    !pointInPolyOrOn(p, ditchInner);

  for (const { edgeIds, points } of riverPaths(water)) {
    for (const [i, id] of edgeIds.entries()) {
      const a = points[i], b = points[i + 1];
      if (inMoat(a) || inMoat(b) ||
          [ditchOuter, ditchInner].some(ring =>
            ring.some((p, j) => withinDistance(
              a, b, p, ring[(j + 1) % ring.length], radius
            ))
          )) {
        shared.push(id);
      }
    }
  }

  return shared;
}
