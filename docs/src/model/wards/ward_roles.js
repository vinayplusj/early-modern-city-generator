import { buildDistrictLoopsFromWards } from "../mesh/district_loops_from_wards.js";
import { pointInPolyOrOn } from "../../geom/poly.js";
import { proposePlugSeq } from "./ward_role_plug.js";
import { wardAdjacency } from "./ward_adjacency.js";
import { normaliseParams, setRole } from "./ward_role_params.js";
import { selectCoreWards } from "./ward_role_select.js";
import { buildFortHulls } from "./ward_role_build_hulls.js";
import { pickNearestVertexId } from "../fields/field_sources.js";
import { makeVertexIdToIndex } from "../fields/field_api.js";
import { assert } from "../util/assert.js";

function getWardField01(ward, key) {
  if (!ward || !ward.field) return null;
  const v = ward.field[key];
  if (!Number.isFinite(v)) return null;
  // Guard against accidental out-of-range values.
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function getFaceFieldValue(fields, meshAccess, fieldName, faceId) {
  const rec = fields.get(fieldName);
  // If you later expose faceIdToIndex on meshAccess, prefer it.
  if (meshAccess && typeof meshAccess.faceIdToIndex === "function") {
    const idx = meshAccess.faceIdToIndex(faceId);
    assert(Number.isInteger(idx) && idx >= 0 && idx < rec.values.length, `faceIdToIndex(${faceId}) out of range for field "${fieldName}".`);
    return rec.values[idx];
  }
  // Fallback: assume faceId is a dense index.
  assert(Number.isInteger(faceId) && faceId >= 0 && faceId < rec.values.length, `Face id ${faceId} out of range for field "${fieldName}".`);
  return rec.values[faceId];
}

function resolveFaceIdForWard({ wardId, fieldsMeta }) {
  if (!fieldsMeta || !Array.isArray(fieldsMeta.wardIdToFaceId)) return null;

  const arr = fieldsMeta.wardIdToFaceId;
  if (!Number.isInteger(wardId) || wardId < 0 || wardId >= arr.length) return null;

  const faceId = arr[wardId];
  if (!Number.isInteger(faceId) || faceId < 0) return null;

  return faceId;
}

function getVertexFieldValueAtPoint(fields, meshAccess, fieldName, p, vertexIdToIndex) {
  assert(meshAccess && typeof meshAccess.iterVertexIds === "function", "Vertex field sampling requires meshAccess.iterVertexIds().");
  assert(meshAccess && typeof meshAccess.vertexXY === "function", "Vertex field sampling requires meshAccess.vertexXY(vId).");
  assert(p && Number.isFinite(p.x) && Number.isFinite(p.y), "Vertex field sampling requires p={x,y} with finite numbers.");

  const rec = fields.get(fieldName);
  const vId = pickNearestVertexId(meshAccess, p);
  const idx = vertexIdToIndex(vId);

  assert(Number.isInteger(idx) && idx >= 0 && idx < rec.values.length, `vertexIdToIndex(${vId}) out of range for field "${fieldName}".`);
  return rec.values[idx];
}

export function assignWardRoles({
  wards,
  centre,
  params,
  meshEps,
  fields,
  fieldsMeta,
  meshAccess,
 }) {
  const p = normaliseParams(params);

  // Defensive copy so caller can keep original list if needed.
  const wardsCopy = wards.map((w) => ({ ...w }));

  // ------------------------------------------------------------
  // 4.8: Optional replacement of distToCentre using deterministic fields
  // ------------------------------------------------------------
  const useFieldsForCoreOrdering = !!p.useFieldsForCoreOrdering;
  const coreOrderingFieldName = p.coreOrderingFieldName || "distance_to_plaza_face";

  if (useFieldsForCoreOrdering) {
    // Prefer Stage 085 ward metrics when available.
    let usedWardMetric = false;
    
    // Allow ward-level field keys here.
    // For now, the expected keys are Stage 085 outputs such as:
    //   distPlaza01, distWall01, distWater01
    const wardMetricFieldName =
      typeof coreOrderingFieldName === "string" &&
      /^dist[A-Z].*01$/.test(coreOrderingFieldName)
        ? coreOrderingFieldName
        : "distPlaza01";
    
    for (let i = 0; i < wardsCopy.length; i++) {
      const w = wardsCopy[i];
      const v01 = getWardField01(w, wardMetricFieldName);
      if (v01 != null) {
        w.distToCentreLegacy = w.distToCentre;
        w.distToCentre = v01;
        usedWardMetric = true;
      }
    }
    
    if (usedWardMetric) {
      wardsCopy._coreOrderingField = {
        requested: coreOrderingFieldName,
        used: `ward.field.${wardMetricFieldName}`,
        mode: "ward_metric_01",
        hasWardIdToFaceId: !!(fieldsMeta && Array.isArray(fieldsMeta.wardIdToFaceId)),
      };
    } else {
      // Fall back to FieldRegistry sampling logic.
      assert(fields && typeof fields.get === "function", "useFieldsForCoreOrdering=true requires a FieldRegistry in args.fields.");

      let fieldNameUsed = coreOrderingFieldName;
      let mode = "face";

      if (!fields.has(fieldNameUsed)) {
        if (fieldNameUsed === "distance_to_plaza_face" && fields.has("distance_to_plaza_vertex")) {
          fieldNameUsed = "distance_to_plaza_vertex";
          mode = "vertex_at_seed";
        } else {
          throw new Error(`Missing required field "${coreOrderingFieldName}" for core ordering, and no supported fallback is available.`);
        }
      }

      const vertexIdToIndex = (mode === "vertex_at_seed")
        ? (assert(meshAccess, "vertex_at_seed field sampling requires meshAccess."), makeVertexIdToIndex(meshAccess))
        : null;

      for (let i = 0; i < wardsCopy.length; i++) {
        const w = wardsCopy[i];
        w.distToCentreLegacy = w.distToCentre;

        if (mode === "face") {
          const faceId = resolveFaceIdForWard({ wardId: w.id, fieldsMeta });
          assert(Number.isInteger(faceId), `useFieldsForCoreOrdering: missing fieldsMeta.wardIdToFaceId mapping for wardId=${w.id}.`);
          w.distToCentre = getFaceFieldValue(fields, meshAccess, fieldNameUsed, faceId);
        } else {
          w.distToCentre = getVertexFieldValueAtPoint(fields, meshAccess, fieldNameUsed, w.seed, vertexIdToIndex);
        }

        assert(Number.isFinite(w.distToCentre), `Non-finite field value for ward id ${w.id} using field "${fieldNameUsed}" (${mode}).`);
      }

      wardsCopy._coreOrderingField = {
        requested: coreOrderingFieldName,
        used: fieldNameUsed,
        mode,
        hasWardIdToFaceId: !!(fieldsMeta && Array.isArray(fieldsMeta.wardIdToFaceId)),
      };
    }
  }

  const {
    plazaWard,
    idToIndex,
    plazaIdx,
    citadelId,
    innerIdxs,
    adj,
  } = selectCoreWards({
    wardsCopy,
    centre,
    params: p,
    wardAdjacency: list =>
      wardAdjacency(list, meshEps),
  });

  const fortCoreIdxs = (innerArr = innerIdxs) => {
    const arr = Array.isArray(innerArr) ? innerArr : [];
    const out = [];
    if (Number.isInteger(plazaIdx)) out.push(plazaIdx);

    const cIdx = idToIndex.get(citadelId);
    if (Number.isInteger(cIdx)) out.push(cIdx);

    for (const i of arr) if (Number.isInteger(i)) out.push(i);
    return out;
  };

  const fortCoreWardIds = (innerArr = innerIdxs) => {
    const idxs = fortCoreIdxs(innerArr);
    const ids = [];
    for (const i of idxs) {
      const id = wardsCopy[i]?.id;
      if (Number.isFinite(id)) ids.push(id);
    }
    return ids;
  };

  // Assign plaza + citadel now. Inner is assigned after optional plugging.
  setRole(wardsCopy, plazaWard.id, "plaza");
  setRole(wardsCopy, citadelId, "citadel");

  // Optional: plug holes by adding a few extra inner wards (deterministic).
  const maxPlugAdds = p.maxPlugAdds;
  if (maxPlugAdds > 0) {
    let addsLeft = maxPlugAdds;
    while (addsLeft > 0) {
      const holesBefore = buildDistrictLoopsFromWards(
        wardsCopy,
        fortCoreWardIds(innerIdxs)
      ).holeCount;

      if (holesBefore === 0) break;

      const seq = proposePlugSeq({
        wardsCopy,
        adj,
        plazaIdx,
        citadelId,
        idToIndex,
        innerIdxsNow: innerIdxs,
        maxAddsLeft: addsLeft,
        fortCoreWardIds,
        buildDistrictLoopsFromWards,
      });
      if (!seq || seq.length === 0) break;

      // Apply the sequence (bounded by remaining budget)
      for (const v of seq) {
        if (addsLeft <= 0) break;
        if (!innerIdxs.includes(v)) {
          innerIdxs.push(v);
          addsLeft -= 1;
        }
      }

      const holesAfter = buildDistrictLoopsFromWards(
        wardsCopy,
        fortCoreWardIds(innerIdxs)
      ).holeCount;

      if (holesAfter >= holesBefore) break;
    }
  }

  const fortHulls = buildFortHulls({
    wardsCopy,
    centre,
    idToIndex,
    adj,
    plazaId: plazaWard.id,
    citadelId,
    innerIds: innerIdxs.map((i) => wardsCopy[i]?.id).filter(Number.isFinite),
    params: p,
    buildDistrictLoopsFromWards,
    pointInPolyOrOn,
  });

  // Now that innerIdxs is final, assign inner roles and compute innerWards.
  const innerWards = innerIdxs.map((i) => wardsCopy[i]).filter(Boolean);
  for (const w of innerWards) setRole(wardsCopy, w.id, "inner");

  const source = [...new Set(fortHulls.outerIdsForHull)].sort((a,b) => a-b);
  const byId = new Map(wardsCopy.map(w => [w.id, w]));
  const ids = new Map(source.map((id, i) => [id, i]));
  function remap(id) {
    if (!ids.has(id)) throw new Error("Missing protected ward " + id);
    return ids.get(id);
  }
  const cells = source.map((sourceId, id) => {
    const w = byId.get(sourceId);
    const role = ["plaza", "citadel", "inner"].includes(w.role) ? w.role : "fortress_ring";
    return { ...w, sourceId, id, role };
  });
  const hulls = {};
  for (const key of ["coreIds", "ring1Ids", "coreIdsForHull",
                     "ring1IdsForHull", "outerIdsForHull"]) {
    hulls[key] = fortHulls[key].map(remap);
  }
  for (const [name, members] of [
    ["innerHull", hulls.coreIdsForHull], ["outerHull", hulls.outerIdsForHull]
  ]) {
    const hull = buildDistrictLoopsFromWards(cells, members);
    if (!hull.outerLoop || hull.loops.length !== 1 || hull.holeCount) {
      throw new Error("Invalid protected loop " + name);
    }
    hull._memberIdsForHull = members.slice();
    hulls[name] = hull;
  }
  return {
    wards: cells, fortHulls: hulls,
    indices: {
      plaza: remap(plazaWard.id), citadel: remap(citadelId),
      inner: innerWards.map(w => remap(w.id)), outside: []
    }
  };
}
