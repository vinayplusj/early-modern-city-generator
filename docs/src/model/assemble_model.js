// docs/src/model/assemble_model.js
//
// Assemble the final model object consumed by rendering.
// This module must preserve the exact return shape and semantics from generate.js.

export function assembleModel({
  footprint,
  cx,
  cy,
  debug,
  // Walls + moatworks
  wallBase,
  wallCurtainForDraw,
  wallForDraw,
  bastionPolysWarpedSafe,
  bastionHull,
  gatesWarped,
  ravelins,
  ditchOuter,
  ditchInner,
  glacisOuter,
  ditchWidth,
  glacisWidth,

  districts,
  blocks,
  warpWall,
  warpOutworks,
  fortHulls,
  hullModel,
  coreSet,
  innerHullModel,
  outerHullModel,
  hullProofs,
  citadelFit,
  coastGeometry,

  wardsWithRoles,
  wardSeeds,
  wardRoleIndices,

  mesh,
  vorGraph,

  // Canonical boundary/portal hooks
  boundaryBinding,
  gatePortals,
  boundaryExits,
  gateAuthority,

  // Anchors
  centre,
  baseR,
  citadel,
  primaryGateWarped,

  site,
  waterModel,

  // Milestone 4.8 contract outputs
  waterIntent,
  waterIntentDerived,
  corridorIntent,
  newTownIntent,
  fields,
  fieldsMeta,
  wardFieldMeta,

  // Roads
  primaryRouting,
  ring,
  ring2,
  secondaryRoads,
  secondaryRoadsLegacy,
  roadGraph,
  bridges,
  // New Town
  newTown,

  // District-ish boundary
  outerBoundary,

  // Markers
  gatesOriginal,
  landmarks,
  anchors,
}) {
  const safeBaseR = Number.isFinite(baseR) ? baseR : 0;

  const wallCurtain =
    (Array.isArray(wallCurtainForDraw) && wallCurtainForDraw.length >= 3)
      ? wallCurtainForDraw
      : wallBase;

  const wall = (Array.isArray(wallForDraw) && wallForDraw.length >= 2) ? wallForDraw : null;
  const bastionPolys = Array.isArray(bastionPolysWarpedSafe) ? bastionPolysWarpedSafe : [];
  const gates = Array.isArray(gatesWarped) ? gatesWarped : [];

  const secondaryRoadsArr = Array.isArray(secondaryRoads)
    ? secondaryRoads
    : secondaryRoadsLegacy;

  return {
    footprint,
    cx,
    cy,
    debug,

    // Walls + moatworks
    wallBase,
    wallCurtain,
    wall,
    bastionPolys,
    bastionHull,
    gates,
    ravelins,
    ditchOuter,
    ditchInner,
    glacisOuter,
    ditchWidth,
    glacisWidth,

    districts,
    blocks,
    warp: {
      wall: warpWall ?? null,
      outworks: warpOutworks ?? null,
    },
    fortHulls,
    hullModel: hullModel ?? null,
    coreSet: coreSet ?? null,
    innerHullModel: innerHullModel ?? null,
    outerHullModel: outerHullModel ?? null,
    hullProofs: hullProofs ?? null,
    citadelFit: citadelFit ?? null,
    coastGeometry: coastGeometry ?? null,

    wards: wardsWithRoles,
    wardSeeds,
    wardRoleIndices,

    mesh: (mesh && typeof mesh === "object")
      ? { ...mesh, vorGraph: mesh.vorGraph ?? vorGraph ?? null }
      : { vorGraph: vorGraph ?? null },

    boundaryBinding: boundaryBinding ?? null,
    gatePortals: Array.isArray(gatePortals) ? gatePortals : null,
    boundaryExits: Array.isArray(boundaryExits) ? boundaryExits : null,
    gateAuthority: gateAuthority ?? null,

    // Anchors
    centre,
    squareR: safeBaseR * 0.055,
    citadel,
    avenue:
      primaryRouting
        .byIntent
        .plaza_citadel
        .polyline,
    primaryGate: primaryGateWarped,
    site,
    water: waterModel,

    // Milestone 4.8 contract outputs.
    // `fields` is a runtime FieldRegistry object.
    // `fieldsMeta` is the export-safe provenance and bounded-range summary.
    waterIntent: waterIntent ?? null,
    waterIntentDerived: waterIntentDerived ?? null,
    corridorIntent: corridorIntent ?? null,
    newTownIntent: newTownIntent ?? null,
    fields: fields ?? null,
    fieldsMeta: fieldsMeta ?? null,
    wardFieldMeta: wardFieldMeta ?? null,

    // Roads
    roads:
      primaryRouting.primaryRoads,

    primaryRoads:
      primaryRouting.primaryRoads,

    primaryRoadsMeta:
      primaryRouting.primaryRoadsMeta,

    primaryRoadIntents:
      primaryRouting.intents,

    primaryRoadsByIntent:
      primaryRouting.byIntent,

    primaryRoadsSnappedNodes:
      primaryRouting.snappedNodes,

    primaryRoadsGateForRoad:
      primaryRouting.gateForRoad,

    primaryGatePortal:
      primaryRouting.primaryGatePortal,

    primaryBoundaryExit:
      primaryRouting.primaryBoundaryExit,
    growthPlan: primaryRouting.growthPlan,
    ring,
    ring2,
    secondaryRoads: secondaryRoadsArr,
    secondaryRoadsLegacy,
    roadGraph,
    bridges,
    // New Town
    newTown,

    // District-ish boundary
    outerBoundary,

    // Markers
    gatesOriginal,
    landmarks,
    anchors,
  };
}
