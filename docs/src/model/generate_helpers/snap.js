// docs/src/model/generate_helpers/snap.js
//
// Small geometry helpers used by the generator.

import {
  raySegmentIntersection,
  segmentIntersection,
} from "../../geom/intersections.js";
import {
  reserveApproaches,
} from "../boundary/build_boundary_exits.js";
import {
  pointInPolyOrOn,
} from "../../geom/poly.js";

export function planGates(ctx, wall) {
  const s = ctx.state;

  const {
    graph: g,
    cityMesh,
    vorGraph,
    waterAudit,
  } = s.routingMesh;

  const wet = new Set(
    waterAudit.sourceVertexIds
  );

  const cell = vorGraph.cells.find(
    c => c.wardId === s.coreSet.plazaWardId
  );

  const dist = (a, b) =>
    Math.hypot(a.x - b.x, a.y - b.y);

  const score = id =>
    dist(g.nodes[id], s.anchors.plaza);

  // Choose a dry entrance on the plaza perimeter.

  const plaza = cityMesh.faces[cell.id].vertexIds
    .filter(id => !wet.has(id))
    .sort((a, b) => score(a) - score(b) || a - b)[0];

  if (plaza == null) {
    throw Error("No dry plaza entrance");
  }

  const inside = g.nodes.map(
    p => pointInPolyOrOn(p, wall)
  );

  const blocked = new Set();
  const crossings = new Set();
  const options = [];

  // Find intersections between shared ward edges
  // and the actual warped curtain.

  for (const e of g.edges) {
    const { a, b, id } = e;

    blocked.add(id);

    if (
      e.disabled ||
      e.flags.isWater ||
      g.edgeCells[id].length !== 2
    ) continue;

    const A = g.nodes[a];
    const B = g.nodes[b];

    const hits = [];

    for (let i = 0; i < wall.length; i++) {
      const C = wall[i];
      const D = wall[(i + 1) % wall.length];

      if (
        Math.max(A.x, B.x) < Math.min(C.x, D.x) ||
        Math.min(A.x, B.x) > Math.max(C.x, D.x) ||
        Math.max(A.y, B.y) < Math.min(C.y, D.y) ||
        Math.min(A.y, B.y) > Math.max(C.y, D.y)
      ) continue;

      const h = segmentIntersection(A, B, C, D);

      if (h.p || h.type === "collinear") {
        hits.push({ ...h, i, C, D });
      }
    }

    if (hits.length) crossings.add(id);

    // Only dry, completely internal edges
    // are eligible for internal roads.

    if (
      !hits.length &&
      inside[a] &&
      inside[b] &&
      !wet.has(a) &&
      !wet.has(b)
    ) {
      blocked.delete(id);
    }

    if (
      inside[a] === inside[b] ||
      hits.length !== 1
    ) continue;

    const { type, p, t, i, C, D } = hits[0];

    if (type !== "proper") continue;

    options.push({
      ...p,
      edgeId: id,
      edgeT: t,
      innerId: inside[a] ? a : b,
      outerId: inside[a] ? b : a,
      segment: i,

      normal: {
        x: D.y - C.y,
        y: C.x - D.x,
      },
    });
  }

  // Find all interior vertices reachable
  // from the plaza.

  const seen = new Set([plaza]);

  for (const u of seen) {
    for (const a of g.adj[u]) {
      if (!blocked.has(a.edgeId)) {
        seen.add(a.to);
      }
    }
  }

  const dock = s.waterModel.dockVertexId;
  
  const rim = new Set(
    s.routingMesh.boundaryBinding.halfEdgeIds
      .map(i => cityMesh.halfEdges[i].origin)
  );
  
  const exterior = new Set();
  
  // Collect edges that exterior roads
  // are prohibited from using.
  
  for (const e of g.edges) {
    if (
      e.disabled ||
      e.flags.isWater ||
      g.edgeCells[e.id].length !== 2 ||
  
      inside[e.a] ||
      inside[e.b] ||
  
      crossings.has(e.id) ||
  
      [e.a, e.b].some(v =>
        wet.has(v) &&
        v !== dock
      )
    ) {
      exterior.add(e.id);
    }
  }
  
  function reachable(starts) {
    const ids = new Set(starts);
  
    for (const u of ids) {
      for (const { to, edgeId } of g.adj[u]) {
        if (
          !exterior.has(edgeId) &&
          !wet.has(to)
        ) {
          ids.add(to);
        }
      }
    }
  
    return ids;
  }
  
  // Vertices reachable from the dock.
  
  const outside = reachable(
    dock == null ? [] : [dock]
  );
  
  // Dry boundary junctions connected
  // to shared ward edges.
  
  const exits = [...rim].filter(id =>
    !wet.has(id) &&

  g.adj[id].some(
    a => !exterior.has(a.edgeId)
  )
);

// Exterior vertices connected to an exit.

const dry = reachable(exits);
  // Preserve the original gate count and identity.

  const requests = s.fortifications.gates;

  const first = requests.findIndex(
    g => g.idx === s.primaryGate.idx
  );

  if (first < 0) {
    throw Error("Missing primary gate");
  }

  const gates = [];

  for (const i of [first, ...requests.keys()]) {
    if (gates[i]) continue;

    const target = requests[i];

    const pool = options.filter(p =>
      seen.has(p.innerId) &&
      p.innerId !== plaza &&
      dry.has(p.outerId) &&
      !rim.has(p.outerId) &&
      (
        i !== first ||
        dock == null ||
        outside.has(p.outerId)
      ) &&

      !gates.some(q =>
        q.innerId === p.innerId ||
        dist(p, q) < 1e-6
      )
    );

    const spaced = pool.filter(
      p => !gates.some(q => dist(p, q) < 20)
    );

    const p = (spaced.length ? spaced : pool)
      .sort((a, b) =>
        dist(a, target) - dist(b, target) ||
        a.edgeId - b.edgeId
      )[0];

    if (!p) {
      throw Error(
        "No reachable curtain crossing for gate " + i
      );
    }

    gates[i] = {
      ...target,
      ...p,

      theta: gateAngle(
        p,
        s.anchors.centre.x,
        s.anchors.centre.y
      ),
    };
  }

  // Protect both endpoints of each curtain
  // segment occupied by a gate.

  const reserved = new Set(
    gates.flatMap(p => [
      wall[p.segment],
      wall[(p.segment + 1) % wall.length],
    ])
  );

  const approaches = reserveApproaches({
  growth: ctx.params.growth,
  graph: g,
  gates,
  first,

  centre: s.anchors.centre,

  outerBoundary: s.outerBoundary,

  exterior,
  rim,
  exits,
  dock,

  water: s.waterModel,
});
  
  return {
    gates,
    primary: gates[first],
  
    reserved,
    blocked,
    crossings,
    plaza,
  
    approaches,
    exterior,
    rim,
  };
}

function gateAngle(g, cx, cy) {
  return Math.atan2(g.y - cy, g.x - cx);
}

function snapPointToPolyRay(centre, theta, poly) {
  const dir = { x: Math.cos(theta), y: Math.sin(theta) };

  let bestT = Infinity;
  let bestP = null;

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];

    const hit = raySegmentIntersection(centre, dir, a, b);
    if (!hit || hit.type !== "hit") continue;

    const t = hit.tRay;
    if (t > 1e-6 && t < bestT) {
      bestT = t;
      bestP = hit.p;
    }
  }

  return bestP;
}

export function snapGatesToWall(gates, cx, cy, wallPoly) {
  if (!gates || !gates.length || !wallPoly || wallPoly.length < 3) return gates;

  const centre = { x: cx, y: cy };

  return gates.map((g) => {
    const theta = Number.isFinite(g.theta) ? g.theta : gateAngle(g, cx, cy);

    const p = snapPointToPolyRay(centre, theta, wallPoly);
    if (!p) return { ...g, theta };
    return { ...g, x: p.x, y: p.y, theta };
  });
}
