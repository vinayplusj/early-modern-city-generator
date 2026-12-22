// docs/src/model/stages/900_debug_invariants.js
//
// Stage 900: Debug invariants and diagnostics.
//
// Refactor note:
// - This stage is now a thin orchestrator.
// - Invariant logic lives under docs/src/model/invariants/.
// - The function still accepts one object argument, but Stage 900 now expects
//   Milestone 5A gate authority inputs when gate checks are enabled.

import {
  add,
  mul,
  isFinitePoint,
} from "../../geom/primitives.js";

import {
  pointInPolyOrOn,
} from "../../geom/poly.js";
import { inferWaterKind } from "../invariants/invariant_utils.js";
import { logRoutingDiagnostics } from "../invariants/routing_invariants.js";
import {
  logCorridorDiagnostics,
  checkCorridorInvariants,
} from "../invariants/corridor_invariants.js";
import { checkFortHullDiagnostics } from "../invariants/fort_hull_diagnostics.js";
import { checkAnchorInvariants } from "../invariants/anchor_invariants.js";
import { checkFieldInvariants } from "../invariants/field_invariants.js";
import { checkHullModelInvariants } from "../invariants/hull_invariants.js";
import { checkGateAuthorityInvariants } from "../invariants/gate_authority_invariants.js";

/**
 * @param {object} args
 */
export function runDebugInvariantsStage({
  debugEnabled,
  debugOut,

  cx,
  cy,
  fortHulls,

  vorGraph,
  growthPlan,
  primaryRoads,
  anchors,
  gates,
  gatePortals,
  boundaryExits,
  gateAuthority,
  wallBase,
  outerBoundary,
  width,
  height,
  hasDock,
  waterModel,

  // Milestone 4.8+
  corridorIntent,
  params,

  // Optional but strongly recommended for Milestone 4.8 closure
  fieldsMeta,
  wardFieldMeta,

  // Optional but strongly recommended for Milestone 4.9 publication checks
  hullModel,
  coreSet,
  innerHullModel,
  outerHullModel,
  hullProofs,
  citadelFit,
  coastGeometry,
}) {
  const roads = growthPlan.roadCorridors;

const ids = roads.flatMap(
  c => c.gateIds
);

if (
  ids.length !== gates.length ||

  new Set(ids).size !== gates.length ||

  roads.filter(c => c.primary).length !== 1 ||

  roads.length !== new Set(
    boundaryExits.map(e => e.vertexId)
  ).size ||

  roads.some(c =>
    !c.gateIds.length ||

    !isFinitePoint(c.approachDirection) ||

    !isFinitePoint(c.outward) ||

    !isFinitePoint(c.point) ||

    !pointInPolyOrOn(
      c.point,
      outerBoundary
    ) ||

    pointInPolyOrOn(
      add(c.point, mul(c.outward, 0.01)),
      outerBoundary
    ) ||

    c.gateIds.some(
      i => gates[i]?.exitVertexId !== c.vertexId
    )
  )
) {
  throw Error("[900] Invalid growth plan");
}
  if (!debugEnabled) return;

  const errors = [];
  const waterKind = inferWaterKind({ params, waterModel });

  logRoutingDiagnostics({ vorGraph, primaryRoads });

  logCorridorDiagnostics({ corridorIntent, params });

  checkFortHullDiagnostics({
    errors,
    cx,
    cy,
    fortHulls,
  });

  checkCorridorInvariants({
    errors,
    corridorIntent,
    waterKind,
  });

  checkAnchorInvariants({
    errors,
    anchors,
    wallBase,
    outerBoundary,
    width,
    height,
    hasDock,
    waterModel,
  });

  checkFieldInvariants({
    errors,
    fieldsMeta,
    wardFieldMeta,
    waterKind,
  });

  const { hullBundle, hasAnyHull49 } = checkHullModelInvariants({
    errors,
    waterKind,
    hullModel,
    coreSet,
    innerHullModel,
    outerHullModel,
    hullProofs,
    citadelFit,
    coastGeometry,
  });
  checkGateAuthorityInvariants({
    errors,
    gateAuthority,
    gates,
    gatePortals,
    boundaryExits,
  });
  
  const ok = errors.length === 0;

  if (debugOut && typeof debugOut === "object") {
    debugOut.invariants = { ok, errors };

    if (corridorIntent) {
      debugOut.corridors = corridorIntent;
    }

    if (params && typeof params === "object") {
      debugOut.footprintStretch = {
        strength: params.footprintStretchStrength,
        widthRad: params.footprintStretchWidthRad,
        clampMin: params.footprintStretchClampMin,
        clampMax: params.footprintStretchClampMax,
      };
    }

    if (fieldsMeta) {
      debugOut.fieldsMeta = fieldsMeta;
    }
    
    if (wardFieldMeta) {
      debugOut.wardFieldMeta = wardFieldMeta;
    }

    if (hasAnyHull49) {
      debugOut.hullModel = hullBundle.hullModel || null;
      debugOut.coreSet = hullBundle.coreSet || null;
      debugOut.innerHullModel = hullBundle.innerHullModel || null;
      debugOut.outerHullModel = hullBundle.outerHullModel || null;
      debugOut.hullProofs = hullBundle.hullProofs || null;
      debugOut.citadelFit = hullBundle.citadelFit || null;
      debugOut.coastGeometry = hullBundle.coastGeometry || null;
    }
    if (gateAuthority) {
      debugOut.gateAuthority = gateAuthority;
    }
  }
}
