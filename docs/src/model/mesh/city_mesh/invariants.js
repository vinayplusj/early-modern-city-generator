// docs/src/model/mesh/city_mesh/invariants.js
//
// CityMesh invariants for Milestone 4.7.
// These checks are intentionally strict and throw on failure.
// Keep them deterministic and side-effect free.

import { baseWaterKind, riverPaths } from "../../water_on_mesh/paths.js";
import { assert } from "../../util/assert.js";
import {
  dist,
  isFinitePoint,
} from "../../../geom/primitives.js";

import {
  signedArea,
  pointSegmentDistance,
} from "../../../geom/poly.js";

import {
  loopSelfIntersectionCount,
} from "../../../geom/loop_metrics.js";

function assertInt(n, msg) {
  assert(Number.isInteger(n), msg);
}

function assertFinite(n, msg) {
  assert(Number.isFinite(n), msg);
}

function assertPoint(p, msg) {
  assert(p && typeof p === "object", msg);
  assertFinite(p.x, `${msg} (x)`);
  assertFinite(p.y, `${msg} (y)`);
}

function walkLoop(halfEdges, startId, nextKey, maxSteps) {
  const visited = new Set();
  let cur = startId;

  for (let i = 0; i < maxSteps; i++) {
    if (visited.has(cur)) break;
    visited.add(cur);

    const he = halfEdges[cur];
    assert(he, `[CityMesh] invariant: missing halfEdge ${cur} during loop walk`);
    cur = he[nextKey];
    assertInt(cur, `[CityMesh] invariant: halfEdge ${he.id} has invalid ${nextKey}`);
  }

  return { visited, end: cur };
}

/**
 * @param {object} mesh
 * @param {object} [opts]
 * @param {boolean} [opts.requireBoundaryLoops=true]
 */
export function assertCityMesh(mesh, opts = {}) {
  const requireBoundaryLoops = opts.requireBoundaryLoops !== false;

  assert(mesh && typeof mesh === "object", "[CityMesh] invariant: mesh is required");
  const { vertices, halfEdges, faces, boundaryLoops } = mesh;

  assert(Array.isArray(vertices), "[CityMesh] invariant: mesh.vertices must be an array");
  assert(Array.isArray(halfEdges), "[CityMesh] invariant: mesh.halfEdges must be an array");
  assert(Array.isArray(faces), "[CityMesh] invariant: mesh.faces must be an array");
  assert(Array.isArray(boundaryLoops), "[CityMesh] invariant: mesh.boundaryLoops must be an array");

  // ---- Vertex checks ----
  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i];
    assert(v && typeof v === "object", `[CityMesh] invariant: vertex ${i} missing`);
    assertInt(v.id, `[CityMesh] invariant: vertex ${i} missing integer id`);
    assertFinite(v.x, `[CityMesh] invariant: vertex ${v.id} has invalid x`);
    assertFinite(v.y, `[CityMesh] invariant: vertex ${v.id} has invalid y`);

    if (v.outgoing != null) {
      assertInt(v.outgoing, `[CityMesh] invariant: vertex ${v.id} outgoing must be int or null`);
      assert(v.outgoing >= 0 && v.outgoing < halfEdges.length, `[CityMesh] invariant: vertex ${v.id} outgoing out of range`);
      const he = halfEdges[v.outgoing];
      assert(he && he.origin === v.id, `[CityMesh] invariant: vertex ${v.id} outgoing halfEdge origin mismatch`);
    }
  }

  // ---- Half-edge checks ----
  for (let i = 0; i < halfEdges.length; i++) {
    const he = halfEdges[i];
    assert(he && typeof he === "object", `[CityMesh] invariant: halfEdge ${i} missing`);
    assertInt(he.id, `[CityMesh] invariant: halfEdge ${i} missing integer id`);
    assert(he.id === i, `[CityMesh] invariant: halfEdge id mismatch at index ${i} (id=${he.id})`);

    assertInt(he.origin, `[CityMesh] invariant: halfEdge ${he.id} missing origin`);
    assertInt(he.to, `[CityMesh] invariant: halfEdge ${he.id} missing to`);
    assertInt(he.edgeId, `[CityMesh] invariant: halfEdge ${he.id} missing edgeId`);
    assertInt(he.face, `[CityMesh] invariant: halfEdge ${he.id} missing face`);

    assertInt(he.next, `[CityMesh] invariant: halfEdge ${he.id} missing next`);
    assertInt(he.prev, `[CityMesh] invariant: halfEdge ${he.id} missing prev`);

    assert(he.next >= 0 && he.next < halfEdges.length, `[CityMesh] invariant: halfEdge ${he.id} next out of range`);
    assert(he.prev >= 0 && he.prev < halfEdges.length, `[CityMesh] invariant: halfEdge ${he.id} prev out of range`);

    // prev/next consistency
    assert(halfEdges[he.next].prev === he.id, `[CityMesh] invariant: halfEdge ${he.id} next.prev mismatch`);
    assert(halfEdges[he.prev].next === he.id, `[CityMesh] invariant: halfEdge ${he.id} prev.next mismatch`);

    // twin symmetry (if present)
    if (he.twin != null) {
      assertInt(he.twin, `[CityMesh] invariant: halfEdge ${he.id} twin must be int or null`);
      assert(he.twin >= 0 && he.twin < halfEdges.length, `[CityMesh] invariant: halfEdge ${he.id} twin out of range`);
      const tw = halfEdges[he.twin];
      assert(tw && tw.twin === he.id, `[CityMesh] invariant: halfEdge ${he.id} twin symmetry failed`);
      assert(tw.edgeId === he.edgeId, `[CityMesh] invariant: halfEdge ${he.id} twin edgeId mismatch`);
      assert(tw.origin === he.to && tw.to === he.origin, `[CityMesh] invariant: halfEdge ${he.id} twin direction mismatch`);
    } else {
      // boundary: must have boundaryLoop id assigned later if boundaryLoops are required
      if (requireBoundaryLoops) {
        assertInt(he.boundaryLoop, `[CityMesh] invariant: boundary halfEdge ${he.id} missing boundaryLoop id`);
      }
    }
  }

  // ---- Face checks: loop closure and membership ----
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    assert(f && typeof f === "object", `[CityMesh] invariant: face ${i} missing`);
    assertInt(f.id, `[CityMesh] invariant: face ${i} missing integer id`);
    assertInt(f.anyHalfEdge, `[CityMesh] invariant: face ${f.id} missing anyHalfEdge`);
    assert(Array.isArray(f.halfEdges), `[CityMesh] invariant: face ${f.id} halfEdges must be array`);
    assert(f.halfEdges.length >= 3, `[CityMesh] invariant: face ${f.id} must have >= 3 halfEdges`);

    // Walk next pointers exactly n steps and return to start
    const start = f.anyHalfEdge;
    const n = f.halfEdges.length;

    let cur = start;
    for (let k = 0; k < n; k++) {
      const he = halfEdges[cur];
      assert(he, `[CityMesh] invariant: face ${f.id} references missing halfEdge ${cur}`);
      assert(he.face === f.id, `[CityMesh] invariant: face ${f.id} loop contains halfEdge from face ${he.face}`);
      cur = he.next;
    }
    assert(cur === start, `[CityMesh] invariant: face ${f.id} loop does not close in ${n} steps`);
  }

  // ---- Boundary loops ----
  if (requireBoundaryLoops) {
    assert(boundaryLoops.length >= 1, "[CityMesh] invariant: expected at least one boundary loop");

    const seenBoundaryHalfEdges = new Set();

    for (const loop of boundaryLoops) {
      assert(loop && typeof loop === "object", "[CityMesh] invariant: boundary loop missing");
      assertInt(loop.id, "[CityMesh] invariant: boundary loop missing id");
      assert(Array.isArray(loop.halfEdges), `[CityMesh] invariant: boundary loop ${loop.id} halfEdges must be array`);
      assert(loop.halfEdges.length >= 3, `[CityMesh] invariant: boundary loop ${loop.id} too small`);

      if (Array.isArray(loop.polygon)) {
        for (const p of loop.polygon) assertPoint(p, `[CityMesh] invariant: boundary loop ${loop.id} polygon point invalid`);
      }

      // Each boundary half-edge must:
      // - exist
      // - be boundary (twin null)
      // - belong to this loop id
      for (const heId of loop.halfEdges) {
        assertInt(heId, `[CityMesh] invariant: boundary loop ${loop.id} contains non-int halfEdge id`);
        assert(heId >= 0 && heId < halfEdges.length, `[CityMesh] invariant: boundary loop ${loop.id} halfEdge id out of range`);
        const he = halfEdges[heId];
        assert(he.twin == null, `[CityMesh] invariant: boundary loop ${loop.id} contains non-boundary halfEdge ${heId}`);
        assert(he.boundaryLoop === loop.id, `[CityMesh] invariant: boundary halfEdge ${heId} boundaryLoop mismatch`);
        assert(!seenBoundaryHalfEdges.has(heId), `[CityMesh] invariant: boundary halfEdge ${heId} appears in multiple loops`);
        seenBoundaryHalfEdges.add(heId);
      }

      // Loop closure by walking the loop’s own ordering (cheap check)
      // Verify consecutive half-edges connect: to of prev == origin of next
      for (let i = 0; i < loop.halfEdges.length; i++) {
        const a = halfEdges[loop.halfEdges[i]];
        const b = halfEdges[loop.halfEdges[(i + 1) % loop.halfEdges.length]];
        assert(a.to === b.origin, `[CityMesh] invariant: boundary loop ${loop.id} is not continuous at index ${i}`);
      }
    }

    // Ensure all boundary half-edges are assigned to some loop
    for (const he of halfEdges) {
      if (he.twin == null) {
        assert(seenBoundaryHalfEdges.has(he.id), `[CityMesh] invariant: boundary halfEdge ${he.id} not present in any boundary loop`);
      }
    }
  }

  return true;
}

// ---------------------------------------------------------
// Milestone 4.8B — Permanent geometry invariants
// ---------------------------------------------------------

const POINT_EPS = 1e-9;
const AREA_EPS = 1e-6;

/**
 * Validate an open polygon ring and return its signed area.
 *
 * All generated ward and mesh rings must retain
 * positive winding.
 */
function checkedArea(poly, label) {
  assert(
    Array.isArray(poly) &&
    poly.length >= 3 &&
    poly.every(isFinitePoint),
    label + " has missing or invalid vertices"
  );

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];

    assert(
      dist(a, b) > POINT_EPS,
      label + " has a collapsed edge at " + i
    );
  }

  assert(
    loopSelfIntersectionCount(poly) === 0,
    label + " self-intersects"
  );

  const area = signedArea(poly);

  assert(
    Number.isFinite(area) && area > 0,
    label + " has invalid area or winding"
  );

  return area;
}

/**
 * Verify that the mesh boundary follows the complete
 * footprint in the same direction.
 *
 * Additional vertices along footprint edges are allowed.
 */
function checkBoundaryTrace(outer, ring) {
  const start = ring.findIndex(
    p => dist(p, outer[0]) <= POINT_EPS
  );

  assert(
    start >= 0,
    "Mesh boundary misses footprint vertex 0"
  );

  let k = 0;

  for (let i = 0; i < ring.length; i++) {
    assert(
      k < outer.length,
      "Mesh boundary continues past the footprint"
    );

    const a = outer[k];
    const b = outer[(k + 1) % outer.length];

    const p = ring[(start + i) % ring.length];
    const q = ring[(start + i + 1) % ring.length];

    const remaining = dist(q, b);

    assert(
      pointSegmentDistance(q, a, b) <= POINT_EPS &&
      remaining < dist(p, b),
      "Mesh boundary departs from footprint edge " + k
    );

    // Advance only after reaching the next
    // original footprint corner.
    if (remaining <= POINT_EPS) {
      k++;
    }
  }

  assert(
    k === outer.length,
    "Mesh boundary skips footprint edge " + k
  );
}

/**
 * Milestone 4.8B
 *
 * Validate the complete ward-to-CityMesh partition.
 *
 * This function performs read-only deterministic checks.
 * It throws on failure and returns audit statistics
 * on success.
 */
export function assertWardPartition(mesh, {
  wards,
  expectedCount,
  vorGraph,
  outerBoundary,
}) {
  // Preserve all existing topology checks.
  assertCityMesh(mesh);

  const {
    vertices,
    halfEdges,
    faces,
    boundaryLoops,
  } = mesh;

  const { cells, edges } = vorGraph;

  // -------------------------------------------------------
  // 1. Complete ward, cell and face counts
  // -------------------------------------------------------

  assert(
    expectedCount > 0 &&
    wards.length === expectedCount &&
    cells.length === expectedCount &&
    faces.length === expectedCount,
    `Expected ${expectedCount} wards, got ` +
    `${wards.length} wards, ${cells.length} cells, ` +
    `${faces.length} faces`
  );

  assert(
    boundaryLoops.length === 1,
    "Expected one exterior loop without holes"
  );

  const footprintArea = checkedArea(
    outerBoundary,
    "Footprint"
  );

  const owners = new Set();
  const used = new Set();

  let wardArea = 0;
  let faceArea = 0;

  // -------------------------------------------------------
  // 2. Validate every ward and its corresponding face
  // -------------------------------------------------------

  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    const c = cells[i];

    const id = c?.wardId;
    const w = wards[id];

    const label = `Face ${i}, ward ${id}`;

    assert(
      c?.id === i &&
      f.id === i &&
      Number.isInteger(id) &&
      w?.id === id &&
      !owners.has(id),
      label + " has invalid ownership"
    );

    owners.add(id);

    const n = f.halfEdges.length;

    assert(
      w.poly?.length === n &&
      f.vertexIds?.length === n &&
      f.edgeIds?.length === n &&
      c.nodeIds?.length === n &&
      c.edgeIds?.length === n &&
      f.halfEdges.includes(f.anyHalfEdge) &&
      new Set(f.vertexIds).size === n,
      label + " has missing or repeated vertices"
    );

    // Reconstruct the face from actual mesh vertices.
    const poly = f.vertexIds.map(
      v => vertices[v]
    );

    const wa = checkedArea(
      w.poly,
      "Ward " + id
    );

    const fa = checkedArea(
      poly,
      "Face " + i
    );

    assert(
      Math.abs(wa - fa) <= AREA_EPS &&
      Math.abs(wa - w.area) <= AREA_EPS,
      label + " area mismatch"
    );

    wardArea += wa;
    faceArea += fa;

    // -----------------------------------------------------
    // 3. Validate ordered half-edge correspondence
    // -----------------------------------------------------

    for (let j = 0; j < n; j++) {
      const h = halfEdges[f.halfEdges[j]];
      const next = (j + 1) % n;

      assert(
        h &&
        !used.has(h.id) &&
        h.face === i &&
        h.origin === f.vertexIds[j] &&
        h.to === f.vertexIds[next] &&
        h.next === f.halfEdges[next] &&
        h.edgeId === f.edgeIds[j] &&
        c.nodeIds[j] === h.origin &&
        c.edgeIds[j] === h.edgeId &&
        poly[j].id === h.origin &&
        dist(poly[j], w.poly[j]) <= POINT_EPS,
        label + " disagrees with its mesh at edge " + j
      );

      used.add(h.id);
    }
  }

  assert(
    used.size === halfEdges.length,
    "Unclaimed mesh half-edge"
  );

  // -------------------------------------------------------
  // 4. Validate edge incidence
  // -------------------------------------------------------

  const counts = new Uint32Array(edges.length);

  for (const h of halfEdges) {
    assert(
      h.edgeId >= 0 &&
      h.edgeId < counts.length,
      "Invalid edge " + h.edgeId
    );

    counts[h.edgeId]++;
  }

  for (const h of halfEdges) {
    const count = counts[h.edgeId];
    const ids = mesh.edgeToHalfEdges[h.edgeId];

    assert(
      ids?.length === count &&
      ids.includes(h.id) &&
      (
        h.twin == null
          ? count === 1
          : count === 2 &&
            halfEdges[h.twin].face !== h.face
      ),
      "Invalid incident faces on edge " + h.edgeId
    );
  }

  assert(
    !counts.includes(0),
    "Unused Voronoi edge"
  );

  // -------------------------------------------------------
  // 5. Euler characteristic
  // -------------------------------------------------------

  assert(
    vertices.length - edges.length + faces.length === 1,
    "Euler check failed for a single city without holes"
  );

  // -------------------------------------------------------
  // 6. Validate the actual exterior boundary
  // -------------------------------------------------------

  const loop = boundaryLoops[0];

  const ring = loop.halfEdges.map(
    id => vertices[halfEdges[id].origin]
  );

  const boundaryArea = checkedArea(
    ring,
    "Mesh boundary"
  );

  assert(
    Math.abs(loop.areaAbs - boundaryArea) <= AREA_EPS &&
    loop.polygon?.length === ring.length &&
    loop.vertexIds?.length === ring.length &&
    ring.every((p, i) =>
      loop.vertexIds[i] === p.id &&
      dist(p, loop.polygon[i]) <= POINT_EPS
    ),
    "Stored boundary disagrees with its half-edges"
  );

  checkBoundaryTrace(outerBoundary, ring);

  // -------------------------------------------------------
  // 7. Validate total footprint coverage
  // -------------------------------------------------------

  const maxAreaError = Math.max(
    Math.abs(wardArea - footprintArea),
    Math.abs(faceArea - footprintArea),
    Math.abs(boundaryArea - footprintArea)
  );

  assert(
    maxAreaError <= AREA_EPS,
    "Footprint area error " + maxAreaError
  );

  // -------------------------------------------------------
  // 8. Publish deterministic audit statistics
  // -------------------------------------------------------

  return {
    ok: true,

    wards: owners.size,
    faces: faces.length,
    edges: edges.length,

    boundaryEdges: ring.length,

    footprintArea,
    wardArea,
    faceArea,

    maxAreaError,
  };
}

export function assertFortRing(
  mesh,
  cells,
  hulls
) {
  const core = new Set(
    hulls.coreIdsForHull
  );

  const expected = new Set();

  for (const h of mesh.halfEdges) {
    if (h.twin == null) continue;

    const owner = cells[h.face].wardId;

    if (!core.has(owner)) continue;

    const twin = mesh.halfEdges[h.twin];

    const other = cells[twin.face].wardId;

    if (!core.has(other)) {
      expected.add(other);
    }
  }

  const ids = [...expected].sort(
    (a, b) => a - b
  );

  for (const recorded of [
    hulls.ring1Ids,
    hulls.ring1IdsForHull,
  ]) {
    assert(
      recorded?.length === ids.length &&
      ids.every(
        (id, i) => id === recorded[i]
      ),

      "[Stage 70] Fort ring disagrees " +
      "with CityMesh. Expected " +
      ids +
      ", received " +
      recorded
    );
  }

  const outer = new Set(
    hulls.outerIdsForHull
  );

  assert(
    [...core, ...ids].every(
      id => outer.has(id)
    ),

    "[Stage 70] Outer hull omits " +
    "a core or ring ward"
  );
}

export function assertWaterReferences(
  cityMesh,
  graph,
  water
) {
  const { kind, mesh } = water;
  const main = baseWaterKind(kind) === "river";
  const coastal = kind === "coast" || kind === "river_mouth";
  assert(main || coastal || kind === "none", "Unsupported water kind");
  assert(Boolean(water.tributary) === (kind === "confluence"),
    "Missing or unexpected tributary");
  const types = new Map();

  const wet = new Set();
  const vertices = new Set();

  const sorted = set =>
    [...set].sort((a, b) => a - b);

  function matches(ids, set) {
    const expected = sorted(set);

    return (
      Array.isArray(ids) &&
      ids.length === expected.length &&
      expected.every((id, i) => ids[i] === id)
    );
  }

  function check(type, ids, points, required) {
    assert(Array.isArray(ids) && (required ?
      ids.length > 0 && points?.length === ids.length + 1 :
      ids.length === 0 && points === null), "Invalid " + type + " path");

    for (const [i, id] of ids.entries()) {
      const e = graph.edges[id];

      const refs =
        cityMesh.edgeToHalfEdges[id];

      const h =
        cityMesh.halfEdges[refs?.[0]];

      // The graph edge and CityMesh half-edge
      // must describe the same endpoints.

      assert(
        Number.isInteger(id) &&
        e?.id === id &&
        !e.disabled &&
        h?.edgeId === id &&
        e.a === Math.min(h.origin, h.to) &&
        e.b === Math.max(h.origin, h.to),

        "Invalid water edge " + id
      );

      // Coastal edges must be exterior edges.

      if (type === "coast") {
        assert(
          refs.length === 1 &&
          h.twin == null,

          "Inland coast edge " + id
        );
      }

      const a = cityMesh.vertices[e.a];
      const b = cityMesh.vertices[e.b];

      const p = points[i];
      const q = points[i + 1];

      // An undirected edge can be traversed
      // in either direction.

      assert(
        (
          dist(a, p) <= POINT_EPS &&
          dist(b, q) <= POINT_EPS
        ) ||
        (
          dist(b, p) <= POINT_EPS &&
          dist(a, q) <= POINT_EPS
        ),

        "Wrong endpoints on water edge " + id
      );

      assert(!wet.has(id), "Repeated water edge " + id);
      types.set(id, type);
      wet.add(id);

      vertices.add(e.a);
      vertices.add(e.b);
    }
  }

  check("river", water.riverEdgeIds, water.riverOnMesh, main);
  if (water.tributary) {
    check("river", water.tributary.edgeIds, water.tributary.points, true);
  }
  const rivers = new Set(wet);
  check("coast", water.shorelineEdgeIds, water.shorelineOnMesh, coastal);
  assert(matches(mesh.riverEdgeIds, rivers), "Stale river index");
  assert(matches(mesh.coastEdgeIds, new Set(water.shorelineEdgeIds)), "Stale coast index");

  const rim = new Set(cityMesh.boundaryLoops[0].vertexIds);
  const trunk = new Set(water.riverVertexIds);
  for (const [branch, path] of riverPaths(water).entries()) {
    const ids = path.vertexIds;
    assert(ids.length === path.edgeIds.length + 1 && new Set(ids).size === ids.length,
      "Invalid river vertex count or repeated vertex");
    for (const [i, v] of ids.entries()) {
      // The tributary has a single rim source and ends inside the city mesh.
      const onRim = i === 0 || (!branch && i === ids.length - 1);
      assert(rim.has(v) === onRim && cityMesh.vertices[v] &&
        dist(cityMesh.vertices[v], path.points[i]) <= POINT_EPS,
        "Invalid river vertex " + v);
      if (branch) {
        assert(trunk.has(v) === (i === ids.length - 1),
          "Tributary must touch the main channel exactly once");
      }
      if (i === 0) continue;
      const id = path.edgeIds[i - 1], e = graph.edges[id], u = ids[i - 1];
      assert(cityMesh.edgeToHalfEdges[id].length === 2 &&
        e.a === Math.min(u, v) && e.b === Math.max(u, v),
        "Invalid interior river edge " + id);
    }
  }

  if (kind === "confluence") {
    const v = water.junctionVertexId;
    assert(v === water.tributary.vertexIds.at(-1) && v !== water.dockVertexId &&
      graph.adj[v].filter(e => rivers.has(e.edgeId)).length === 3,
      "Invalid three-way river junction");
  }
  if (kind === "river_mouth") {
    const outlet = water.mouthVertexId;
    const contacts = new Set();
    for (const id of water.shorelineEdgeIds) {
      const { a, b } = graph.edges[id];
      if (trunk.has(a)) contacts.add(a);
      if (trunk.has(b)) contacts.add(b);
    }
    assert(outlet === water.riverVertexIds.at(-1) && contacts.size === 1 &&
      contacts.has(outlet) && graph.adj[outlet].filter(e => types.get(e.edgeId) === "coast").length === 2,
      "River must end between two shoreline edges at one mouth");
  }
  // Validate the union of water edges.

  assert(
    matches(mesh.waterEdgeIds, wet),
    "Stale water index"
  );

  // Detect topology changes after construction.

  assert(
    graph.nodes.length ===
      cityMesh.vertices.length &&

    graph.edges.length ===
      Object.keys(cityMesh.edgeToHalfEdges).length,

    "Routing graph changed size"
  );

  // Validate water classification.

  for (const e of graph.edges) {
    assert(
      !e.disabled &&

      e.flags.isWater === wet.has(e.id) &&

      (
        !wet.has(e.id) ||
        e.flags.waterKind === types.get(e.id)
      ),

      "Invalid water flag or disabled edge " + e.id
    );
  }

  return {
    ok: true,

    kind,

    edgeCount: wet.size,

    sourceVertexIds: sorted(vertices),
  };
}
