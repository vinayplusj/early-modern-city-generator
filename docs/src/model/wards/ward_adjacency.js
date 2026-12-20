// docs/src/model/wards/ward_adjacency.js
//
// Build a deterministic ward adjacency list by detecting shared polygon edges.
//
// Behaviour notes
// - This uses quantised point keys to match shared edges.
// - It is deterministic: adjacency lists are sorted numerically.
// - It accepts wards with either `poly` or `polygon` arrays.

fimport {
  wardPolyOrNull,
} from "./ward_shape_utils.js";

import {
  wardVertexKey,
} from "../mesh/voronoi_planar_graph/util.js";

import {
  undirectedEdgeKey,
} from "../mesh/loops_from_polys.js";

/**
 * @param {Array<object>} wards
 * @returns {number[][]} adj where adj[i] is a sorted array of neighbour indices for ward i
 */
export function wardAdjacency(
  wards,
  meshEps
  ) {

  // edgeKey -> list of ward indices that have this edge
  const edgeOwners = new Map();

  for (let wi = 0; wi < wards.length; wi++) {
    const poly = wardPolyOrNull(wards[wi]);
    if (!poly) continue;

    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if (!a || !b) continue;

    const aKey = wardVertexKey(a, meshEps);
    const bKey = wardVertexKey(b, meshEps);
    
    if (aKey === bKey) continue;
    
    const k = undirectedEdgeKey(aKey, bKey);
    
    if (!edgeOwners.has(k)) {
      edgeOwners.set(k, []);
    }
    
    edgeOwners.get(k).push(wi);
    }
  }

  const adj = wards.map(() => new Set());

  for (const owners of edgeOwners.values()) {
    if (owners.length === 1) continue;
  
    const [a, b] = owners;
  
    if (owners.length !== 2 || a === b) {
      throw new Error(
        "[Stage 50] Invalid ward edge owners " +
        owners.join(",")
      );
    }
  
    adj[a].add(b);
    adj[b].add(a);
  }

  return adj.map((s) => Array.from(s).sort((a, b) => a - b));
}
