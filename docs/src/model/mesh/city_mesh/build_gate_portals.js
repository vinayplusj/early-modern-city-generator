// docs/src/model/mesh/city_mesh/build_gate_portals.js
//
// Gate portals bind warped gate points to the bound outer boundary loop in CityMesh.
// These are required for Milestone 5 exterior road extension.
//
// Output: Array<GatePortal>
// GatePortal {
//   gateId: number,
//   point: {x,y},
//   loopId: number,
//   boundaryHalfEdgeId: number,
//   t: number,                 // 0..1 on that boundary segment
//   interiorFaceId: number|null
// }
import { isFinitePoint } from "../../../geom/primitives.js";
import { assert } from "../../util/assert.js";

/**
 * @param {object} args
 * @param {object} args.cityMesh
 * @param {object} args.boundaryBinding   // from bindOuterBoundaryToCityMesh
 * @param {Array<{x:number,y:number}>} args.gates
 */
export function buildGatePortals({ cityMesh, boundaryBinding, gates }) {
  assert(cityMesh && typeof cityMesh === "object", "[EMCG][gatePortals] cityMesh is required.");
  assert(Array.isArray(cityMesh.halfEdges), "[EMCG][gatePortals] cityMesh.halfEdges must be an array.");
  assert(Array.isArray(cityMesh.vertices), "[EMCG][gatePortals] cityMesh.vertices must be an array.");
  assert(boundaryBinding && typeof boundaryBinding === "object", "[EMCG][gatePortals] boundaryBinding is required.");
  assert(Number.isInteger(boundaryBinding.loopId), "[EMCG][gatePortals] boundaryBinding.loopId must be an integer.");
  assert(Array.isArray(boundaryBinding.halfEdgeIds) && boundaryBinding.halfEdgeIds.length >= 3, "[EMCG][gatePortals] boundaryBinding.halfEdgeIds invalid.");
  assert(Array.isArray(gates), "[EMCG][gatePortals] gates must be an array.");

return gates.map((gate, gateId) => {
  const vertexId = gate.exitVertexId;

  const he = boundaryBinding.halfEdgeIds
    .map(id => cityMesh.halfEdges[id])
    .find(h => h.origin === vertexId);

  assert(
    he && isFinitePoint(gate),
    "Invalid gate or boundary vertex"
  );

  const { x, y } =
    cityMesh.vertices[vertexId];

  return {
    gateId,

    point: {
      x: gate.x,
      y: gate.y,
    },

    vertexId,

    exitPoint: { x, y },

    loopId: boundaryBinding.loopId,

    boundaryHalfEdgeId: he.id,

    t: 0,

    interiorFaceId: he.face,
  };
});
}
