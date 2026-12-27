// docs/src/model/wards/ward_role_params.js
//
// Parameter normalisation and role mutation helpers.
// Extracted from ward_roles.js. Extraction only. No behaviour changes intended.
import { clampInt } from "../util/ids.js";

/**
 * Deterministic role assignment by ward id.
 * Mutates the provided wards array in place.
 */
export function setRole(wards, id, role) {
  for (let i = 0; i < wards.length; i++) {
    const w = wards[i];
    if (w && w.id === id) {
      w.role = role;
      return;
    }
  }
}

function normaliseOuterHullClosureMode(value) {
  return value === "promote-enclosed" ? "promote-enclosed" : "default";
}

export function normaliseParams(params = {}) {
  return {
    innerCount: clampInt(params.innerCount, 1, 12, 3),
    maxPlugAdds: clampInt(params.maxPlugAdds, 0, 12, 2),
    outerHullClosureMode: normaliseOuterHullClosureMode(params.outerHullClosureMode),

    // Milestone 4.8 adoption path.
    // Disabled by default; only active when explicitly requested by caller.
    useFieldsForCoreOrdering: params.useFieldsForCoreOrdering === true,
    coreOrderingFieldName:
      typeof params.coreOrderingFieldName === "string" && params.coreOrderingFieldName.trim()
        ? params.coreOrderingFieldName.trim()
        : "distPlaza01",
  };
}

export default normaliseParams;
