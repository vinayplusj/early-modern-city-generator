// The original Stage 50 adjacency still defines the fortress. Use this
// separate land graph only once Stage 111 has settled the water path.
import { assert } from "../util/assert.js";
import { riverPaths } from "../water_on_mesh/paths.js";
const numeric = (a, b) => a - b;

export function collectWardNeighbours({ graph, vorGraph }) {
  const cells = vorGraph.cells;
  const links = cells.map(() => new Set());
  for (const [edgeId, edge] of graph.edges.entries()) {
    if (edge.disabled || edge.flags.isWater || !(edge.length > 0)) continue;
    const faces = graph.edgeCells[edgeId];
    if (faces.length !== 2) continue;
    const a = cells[faces[0]].wardId;
    const b = cells[faces[1]].wardId;
    assert(a !== b && links[a] && links[b], "Invalid owners of dry edge " + edgeId);
    links[a].add(b);
    links[b].add(a);
  }
  return links.map((set, wardId) => ({
    wardId,
    componentId: -1,
    landNeighbours: [...set].sort(numeric),
    riverEdgeIds: [],
    coastEdgeIds: [],
  }));
}

export function buildWardBoundaries(mesh) {
  const { graph, vorGraph, cityMesh, waterModel: water } = mesh;
  const wards = collectWardNeighbours(mesh);
  const components = [];

  // Each new river path splits one land component in two.
  // Number land components by smallest ward ID, independent of flow direction.
  for (const start of wards) {
    if (start.componentId !== -1) continue;
    const id = components.length;
    const queue = [start.wardId];
    start.componentId = id;
    for (const here of queue) {
      for (const other of wards[here].landNeighbours) {
        if (wards[other].componentId !== -1) continue;
        wards[other].componentId = id;
        queue.push(other);
      }
    }
    components.push(queue.sort(numeric));
  }

  const expected = 1 + riverPaths(water).length;
  assert(components.length === expected,
    "Unexpected land component count for " + water.kind + " water");

  // Cross-check the graph's owner list against the original mesh half-edges.
  function owners(edgeId, kind, count) {
    const edge = graph.edges[edgeId];
    const refs = cityMesh.edgeToHalfEdges[edgeId];
    const faces = graph.edgeCells[edgeId];
    assert(edge && !edge.disabled && edge.length > 0 && edge.flags.isWater &&
      edge.flags.waterKind === kind && refs?.length === count && faces?.length === count,
      "Invalid " + kind + " edge " + edgeId);

    const ids = refs.map(id => {
      const h = cityMesh.halfEdges[id];
      assert(h?.edgeId === edgeId && faces.includes(h.face),
        "Mismatched water edge and face on edge " + edgeId);
      return vorGraph.cells[h.face].wardId;
    });
    assert(new Set(ids).size === count && ids.every(id => wards[id]),
      "Invalid wards on water edge " + edgeId);
    return ids;
  }

  const riverSegments = [];
  for (const { edgeIds, vertexIds } of riverPaths(water)) {
    for (const [i, edgeId] of edgeIds.entries()) {
      const wardIds = owners(edgeId, "river", 2)
        .sort((a, b) => wards[a].componentId - wards[b].componentId);
      const [a, b] = wardIds;
      assert(wards[a].componentId !== wards[b].componentId,
        "Both sides of a river edge belong to one land component " + edgeId);
      wards[a].riverEdgeIds.push(edgeId);
      wards[b].riverEdgeIds.push(edgeId);
      riverSegments.push({
        edgeId,
        fromVertexId: vertexIds[i],
        toVertexId: vertexIds[i + 1],
        wardIds,
      });
    }
  }

  const coastSegments = water.shorelineEdgeIds.map(edgeId => {
    const [wardId] = owners(edgeId, "coast", 1);
    wards[wardId].coastEdgeIds.push(edgeId);
    return { edgeId, wardId };
  });

  return { kind: water.kind, wards, components, riverSegments, coastSegments };
}
