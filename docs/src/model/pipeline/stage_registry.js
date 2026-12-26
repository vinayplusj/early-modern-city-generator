// Purpose: centralize stage ordering WITHOUT changing stage code.
// Contract (Phase 4.6+): stages read inputs from `env` (runtime) and publish outputs to `env.ctx.state`.
// No stage-to-stage data is passed via `env.*`.

import { runBridgeStage } from "../stages/175_bridges.js";
import { runSiteWaterIntentStage } from "../stages/05_site_water_intent.js";
import { runFortificationsStage } from "../stages/10_fortifications.js";
import { runNewTownStage } from "../stages/20_new_town.js";
import { runFootprintStage } from "../stages/25_footprint.js";
import { runOuterBoundaryStage } from "../stages/30_outer_boundary.js";
import { runWaterStage } from "../stages/40_water.js";
import { runWardsStage } from "../stages/50_wards.js";
import { runAnchorsStage } from "../stages/60_anchors.js";
import { runRoutingMeshStage } from "../stages/70_routing_mesh.js";
import { runInnerRingsStage } from "../stages/80_inner_rings.js";
import { runDistrictsStage } from "../stages/90_districts.js";
import { runCitadelStage } from "../stages/100_citadel.js";
import { runHullModelStage } from "../stages/105_hull_model.js";
import { runWarpFieldStage } from "../stages/110_warp_field.js";
import { buildWardBoundaries } from "../wards/ward_water_boundaries.js";
import {
  buildMoatworks,
  runWarpDependentFortGeometryStage,
} from "../stages/120_warp_dependent_fort_geometry.js";
import { baseWaterKind, waterPaths } from "../water_on_mesh/paths.js";
import {
  runDocksStage,
} from "../stages/130_docks.js";
import {auditNaturalBeforeWarp,auditNaturalAfterWarp,prepareNaturalPrimaryRoads}
  from "../stages/121_natural_fortress.js";
import {reserveBridgeSites} from "../roads/bridges.js";
import {
  prepareInnerSeeds,
  preparePreliminaryWater,
  prepareInner,
  prepareNaturalWater,
  prepareWater,
  prepareNaturalLandComponents,
  prepareNaturalBoundaryMesh,
  prepareNaturalTransport,
  outerWards
} from "../split_wards.js";
import {
  runFortressWaterStage,
} from "../water_on_mesh/fortress_clearance.js";

import {
  planMainRoad,
} from "../routing/main_road.js";

import {
  runNewTownSelectionStage,
} from "../stages/145_new_town_selection.js";
import { runPrimaryRoadsStage } from "../stages/140_primary_roads.js";
import { runOutworksStage } from "../stages/150_outworks.js";
import { runMarketStage } from "../stages/160_market.js";
import { runRoadGraphAndBlocksStage } from "../stages/170_road_graph_and_blocks.js";
import { runDebugInvariantsStage } from "../stages/900_debug_invariants.js";
import { runCityMeshGraphAuditStage } from "../stages/075_city_mesh_graph_audit.js";
import { runFieldsStage } from "../stages/075_fields.js";
import { runWardFieldMetricsStage } from "../stages/085_ward_field_metrics.js";

function unitVectorOrNull(v) {
  if (!v || !Number.isFinite(v.x) || !Number.isFinite(v.y)) return null;
  const m = Math.hypot(v.x, v.y);
  if (!Number.isFinite(m) || m <= 1e-9) return null;
  return { x: v.x / m, y: v.y / m };
}

export const PIPELINE_STAGES = [
  {
    id: 5,
    name: "siteWaterIntent",
    run(env) {
      const { ctx } = env;
      runSiteWaterIntentStage({
        ctx,
        waterKind: baseWaterKind(env.waterKind),
        seed: env.seed ?? ctx.seed ?? null,
      });
    },
  },

  {
    id: 10,
    name: "fortifications",
    run(env) {
      const { ctx, cx, cy, baseR, bastionCount } = env;

      // Gate selection spec: density only. Default: "medium".
      let gateSpec = (ctx.params && ctx.params.gateDensity != null)
        ? ctx.params.gateDensity
        : "medium";

      if (typeof gateSpec === "string") gateSpec = gateSpec.toLowerCase();

      // IMPORTANT: env.rng.fort is the callable RNG function for Stage 10.
      const fort = runFortificationsStage(ctx, env.rng.fort, cx, cy, baseR, bastionCount, gateSpec);

      ctx.state.fortifications = fort;
    },
  },

  {
    id: 20,
    name: "newTown",
    run(env) {
      const { ctx, cx, cy, baseR } = env;

      const fort = ctx.state.fortifications;
      if (!fort) {
        throw new Error("[EMCG] Stage 20 requires ctx.state.fortifications (Stage 10 output).");
      }

      const warpDebugEnabled = Boolean(ctx.params.warpDebugEnabled);

      const nt = runNewTownStage({
        ctx,
        gates: fort.gates,
        bastions: fort.bastions,
        cx,
        cy,
        wallR: fort.wallR,
        baseR,
        ditchOuter: fort.ditchOuter,
        wallBase: fort.wallBase,
        ditchWidth: fort.ditchWidth,
        glacisWidth: fort.glacisWidth,
        wallFinal: fort.wallFinal,
        bastionPolys: fort.bastionPolys,
        warpDebugEnabled,
      });

      ctx.state.newTown = nt;

      const explicitOut = unitVectorOrNull(nt?.newTown?.orientation?.out);
      const primaryGateDir = nt?.primaryGate
        ? unitVectorOrNull({
            x: nt.primaryGate.x - cx,
            y: nt.primaryGate.y - cy,
          })
        : null;

      ctx.state.newTownIntent = explicitOut
        ? {
            dir: explicitOut,
            source: "newTown.orientation.out",
          }
        : (primaryGateDir
            ? {
                dir: primaryGateDir,
                source: "primaryGate",
              }
            : null);

      // Canonical outputs used later
      ctx.state.primaryGate = nt.primaryGate;
      ctx.state.bastionWarpInputs = {
        bastionsForWarp: nt.bastionsForWarp,
        bastionPolys: nt.bastionPolys,
      };

      // Preserve existing ctx write (legacy)
      ctx.primaryGate = nt.primaryGate;
    },
  },

  {
    id: 25,
    name: "footprint",
    run(env) {
      const { ctx, cx, cy, baseR } = env;

      const fort = ctx.state.fortifications;
      if (!fort) {
        throw new Error("[EMCG] Stage 25 requires ctx.state.fortifications (Stage 10 output).");
      }

      runFootprintStage({
        ctx,
        cx,
        cy,
        baseR,
        seed: env.seed ?? ctx.seed ?? null,
      });
    },
  },

  {
    id: 30,
    name: "outerBoundary",
    run(env) {
      const ctx = env.ctx;

      const fort = ctx.state.fortifications;
      const nt = ctx.state.newTown;

      if (!fort) {
        throw new Error("[EMCG] Stage 30 requires ctx.state.fortifications (Stage 10 output).");
      }
      if (!nt) {
        throw new Error("[EMCG] Stage 30 requires ctx.state.newTown (Stage 20 output).");
      }
      if (!Array.isArray(fort.footprint)) {
        throw new Error("[EMCG] Stage 30 requires ctx.state.fortifications.footprint (Stage 25 output).");
      }

      const outerBoundary = runOuterBoundaryStage(fort.footprint, nt.newTown);

      ctx.state.outerBoundary = outerBoundary;
    },
  },

  {
    id: 40,
    name: "water",
    run(env) {
      const ctx = env.ctx;
      const outerBoundary = ctx.state.outerBoundary;

      if (!outerBoundary) {
        throw new Error("[EMCG] Stage 40 requires ctx.state.outerBoundary (Stage 30 output).");
      }

      const waterRes = runWaterStage({
        waterKind: baseWaterKind(env.waterKind),
        rng: env.rng.water,
        outerBoundary,
        cx: env.cx,
        cy: env.cy,
        baseR: env.baseR,
        waterIntent: ctx.state.waterIntent ?? null,
      });

      ctx.state.waterModel = waterRes.waterModel;
      ctx.state.waterIntentDerived = waterRes.waterIntentDerived
        ? { ...waterRes.waterIntentDerived, kind: waterRes.waterModel?.kind ?? null }
        : null;
    },
  },

  {
    id: 50,
    name: "wards",
    run(env) {
      const ctx = env.ctx;
      const outerBoundary = ctx.state.outerBoundary;

      if (!outerBoundary) {
        throw new Error("[EMCG] Stage 50 requires ctx.state.outerBoundary (Stage 30 output).");
      }

      const wardsOut = runWardsStage({
        ctx,
        baseR: env.baseR,
        cx: env.cx,
        cy: env.cy,
        outerBoundary,
      });

      ctx.state.wards = wardsOut;
    },
  },

  {
    id: 60,
    name: "anchors",
    run(env) {
      const ctx = env.ctx;
      const anchors = runAnchorsStage(ctx);
      ctx.state.anchors = anchors;
    },
  },

  {
    id: 70,
    name: "routingMesh",
    run(env) {
      const ctx = env.ctx;

      const wards = ctx.state.wards;
      const anchors = ctx.state.anchors;
      const outerBoundary = ctx.state.outerBoundary;
      const waterModel = ctx.state.waterModel;

      if (!wards) throw new Error("[EMCG] Stage 70 requires ctx.state.wards (Stage 50 output).");
      if (!anchors) throw new Error("[EMCG] Stage 70 requires ctx.state.anchors (Stage 60 output).");
      if (!outerBoundary) throw new Error("[EMCG] Stage 70 requires ctx.state.outerBoundary (Stage 30 output).");
      if (!waterModel) throw new Error("[EMCG] Stage 70 requires ctx.state.waterModel (Stage 40 output).");

      const meshOut = runRoutingMeshStage({
        ctx,
        wardsWithRoles: wards.wardsWithRoles,
        anchors,
        waterKind: env.waterKind,
        waterModel,
        outerBoundary,
        cx: env.cx,
        cy: env.cy,
        baseR: env.baseR,
      });

      if (!meshOut || !meshOut.routingMesh || !meshOut.routingMesh.cityMesh) {
        throw new Error("[EMCG] Stage 70 runRoutingMeshStage returned no routingMesh.cityMesh.");
      }

      ctx.state.routingMesh = meshOut.routingMesh;
      ctx.state.waterModel = meshOut.waterModel;
    },
  },

  {
    id: 75,
    name: "cityMeshGraphAudit",
    run(env) {
      // Debug-only audit: throws on invariant failures when enabled.
      // Enable via ctx.params.meshAuditEnabled === true, or reuse ctx.params.warpDebugEnabled.
      runCityMeshGraphAuditStage(env);
    },
  },

  {
    id: 80,
    name: "innerRings",
    run(env) {
      const ctx = env.ctx;
      const fort = ctx.state.fortifications;

      if (!fort) {
        throw new Error("[EMCG] Stage 80 requires ctx.state.fortifications (Stage 10 output).");
      }

      const ringsOut = runInnerRingsStage(
        fort.wallBase,
        env.cx,
        env.cy,
        fort.wallR
      );

      ctx.state.ringsPreWarp = ringsOut;
    },
  },

  {
    id: 90,
    name: "districts",
    run(env) {
      const ctx = env.ctx;
      const wards = ctx.state.wards;

      if (!wards) {
        throw new Error("[EMCG] Stage 90 requires ctx.state.wards (Stage 50 output).");
      }

      const districts = runDistrictsStage(wards.wardsWithRoles, env.cx, env.cy);
      ctx.state.districts = districts;
    },
  },

  {
    id: 100,
    name: "citadel",
    run(env) {
      const ctx = env.ctx;
      const anchors = ctx.state.anchors;

      if (!anchors) {
        throw new Error("[EMCG] Stage 100 requires ctx.state.anchors (Stage 60 output).");
      }

      const citadel = runCitadelStage(env.rng.anchors, anchors, env.baseR);

      ctx.state.citadel = citadel;
    },
  },

  {
    id: 105,
    name: "hullModel",
    run(env) {
      const ctx = env.ctx;

      const wards = ctx.state.wards;
      const anchors = ctx.state.anchors;

      if (!wards) {
        throw new Error("[EMCG] Stage 105 requires ctx.state.wards (Stage 50 output).");
      }
      if (!wards.fortHulls) {
        throw new Error("[EMCG] Stage 105 requires ctx.state.wards.fortHulls (Stage 50 output).");
      }
      if (!anchors) {
        throw new Error("[EMCG] Stage 105 requires ctx.state.anchors (Stage 60 output).");
      }

      ctx.state.hullModel = runHullModelStage({
        ctx,
        cx: env.cx,
        cy: env.cy,
      });
    },
  },

  {
    id: 110,
    name: "warpField",
    run(env) {
      const ctx = env.ctx;

      const fort = ctx.state.fortifications;
      const wards = ctx.state.wards;
      const districts = ctx.state.districts;
      const bastionInputs = ctx.state.bastionWarpInputs;

      if (!fort) throw new Error("[EMCG] Stage 110 requires ctx.state.fortifications (Stage 10 output).");
      if (!wards) throw new Error("[EMCG] Stage 110 requires ctx.state.wards (Stage 50 output).");
      if (!districts) throw new Error("[EMCG] Stage 110 requires ctx.state.districts (Stage 90 output).");
      if (!bastionInputs) throw new Error("[EMCG] Stage 110 requires ctx.state.bastionWarpInputs (Stage 20 output).");

      const warpOut = runWarpFieldStage({
        ctx,
        cx: env.cx,
        cy: env.cy,

        wallFinal: fort.wallFinal,
        wallBase: fort.wallBase,

        innerHull:
          wards.fortHulls.innerHull.outerLoop,
        
        outerHullLoop:
          ctx.state.hullModel.outerHull.poly,
        districts,

        bastionsForWarp: bastionInputs.bastionsForWarp,
        bastionPolys: bastionInputs.bastionPolys,

        warpFortParams: ctx.params.warpFortParams,
        warpDebugEnabled: Boolean(ctx.params.warpDebugEnabled),
      });

      ctx.state.warp = warpOut;
    },
  },

  {
    id: 111,
    name: "fortressWater",
    run(env) {
      env.ctx.state.moatworks = buildMoatworks(env);
      runFortressWaterStage(env);
      const mesh = env.ctx.state.routingMesh;
      mesh.wardBoundaries = buildWardBoundaries(mesh);
    },
  },

  // Milestone 4.8E.
  // The final curtain is now available.
  // Keep the following two stages together.

  {
    id: 112,
    name: "fields",

    run(env) {
      runFieldsStage(env);
    },
  },

  {
    id: 115,
    name: "wardFieldMetrics",

    run(env) {
      runWardFieldMetricsStage(env);
    },
  },

  {
    id: 118,
    name: "mainRoadPlan",
    run: planMainRoad,
  },
  
  {
    id: 120,
    name: "warpDependentFortGeometry",
    run(env) {
      const ctx = env.ctx;

      const fort = ctx.state.fortifications;
      if (!fort) {
        throw new Error("[EMCG] Stage 120 requires ctx.state.fortifications (Stage 10 output).");
      }

      const warp = ctx.state.warp;
      if (!warp) {
        throw new Error("[EMCG] Stage 120 requires ctx.state.warp (Stage 110 output).");
      }

      const warpWall = warp?.warpWall ?? null;
      if (!warpWall) {
        throw new Error("[EMCG] Stage 120 requires warp.warpWall (Stage 110 output).");
      }

      const wallWarped = (Array.isArray(warpWall.wallWarped)) ? warpWall.wallWarped : null;

      const gatesOriginal = fort.gates;
      const primaryGate = ctx.state.primaryGate ?? null;

      ctx.state.fortGeometryWarped = runWarpDependentFortGeometryStage({
        ctx,
        cx: env.cx,
        cy: env.cy,
        wallR: fort.wallR,
        wallBase: fort.wallBase,
        wallWarped,
        warpWall,
        gates: gatesOriginal,
        primaryGate,
      });

      const fortGeom = ctx.state.fortGeometryWarped;
      if (!fortGeom) {
        throw new Error("[EMCG] Stage requires ctx.state.fortGeometryWarped (Stage 120 output).");
      }
      if (!Array.isArray(ctx.state.boundaryExits)) {
        throw new Error("[EMCG] Stage 120 produced invalid boundaryExits (expected array).");
      }
      if (ctx.state.boundaryExits.length !== fortGeom.gatesWarped.length) {
        throw new Error("[EMCG] Stage 120 boundaryExits length mismatch with gatesWarped.");
      }
      if (!ctx.state.gateAuthority || ctx.state.gateAuthority.kind !== "gateAuthority") {
        throw new Error("[EMCG] Stage 120 produced missing or invalid gateAuthority.");
      }
      if (!Array.isArray(ctx.state.gateAuthority.gates)) {
        throw new Error("[EMCG] Stage 120 gateAuthority.gates must be an array.");
      }
      if (ctx.state.gateAuthority.gates.length !== fortGeom.gatesWarped.length) {
        throw new Error("[EMCG] Stage 120 gateAuthority length mismatch with gatesWarped.");
      }
    },
  },

  {
    id: 130,
    name: "docks",
    run(env) {
      const ctx = env.ctx;

      const fort = ctx.state.fortifications;
      const anchors = ctx.state.anchors;
      const outerBoundary = ctx.state.outerBoundary;
      const waterModel = ctx.state.waterModel;
      const newTown = ctx.state.newTown;
      const fortGeom = ctx.state.fortGeometryWarped;

      if (!anchors) throw new Error("[EMCG] Stage 130 requires ctx.state.anchors (Stage 60 output).");
      if (!outerBoundary) throw new Error("[EMCG] Stage 130 requires ctx.state.outerBoundary (Stage 30 output).");
      if (!waterModel) throw new Error("[EMCG] Stage 130 requires ctx.state.waterModel (Stage 70 output).");
      if (!newTown) throw new Error("[EMCG] Stage 130 requires ctx.state.newTown (Stage 20 output).");
      if (!fort) throw new Error("[EMCG] Stage 130 requires ctx.state.fortifications (Stage 10 output).");
      if (!fortGeom) throw new Error("[EMCG] Stage 130 requires ctx.state.fortGeometryWarped (Stage 120 output).");

      const docksOut = runDocksStage({
        hasDock: env.hasDock,
        anchors,
        newTown: newTown.newTown,
        outerBoundary,
        wallBase: fortGeom.wallBaseForDraw,
        routingMesh: ctx.state.routingMesh,
        wall: ctx.state.warp.wallForDraw,
        centre: fort.centre,
        waterModel,
        width: env.width,
        height: env.height,
      });
      
      ctx.state.docks = docksOut;
      
      // Canonical anchor mutation.
      // Keep anchors.docks as a direct point or null.
      // Do not store the wrapper object here because Stage 140 expects a point.
      anchors.docks = docksOut?.docks ?? null;
      ctx.state.anchors = anchors;
    },
  },

  {
    id: 140,
    name: "primaryRoads",
    run(env) {
      const ctx = env.ctx;

      const routingMesh = ctx.state.routingMesh;
      const anchors = ctx.state.anchors;
      const fortGeom = ctx.state.fortGeometryWarped;

      if (!routingMesh) throw new Error("[EMCG] Stage 140 requires ctx.state.routingMesh (Stage 70 output).");
      if (!anchors) throw new Error("[EMCG] Stage 140 requires ctx.state.anchors (Stage 60 output).");
      if (!fortGeom) throw new Error("[EMCG] Stage 140 requires ctx.state.fortGeometryWarped (Stage 120 output).");
      if (!routingMesh.graph) throw new Error("[EMCG] Stage 140 missing routingMesh.graph.");
      if (!anchors.plaza) throw new Error("[EMCG] Stage 140 missing anchors.plaza.");
      if (!anchors.citadel) throw new Error("[EMCG] Stage 140 missing anchors.citadel.");

      ctx.state.primaryRouting =
        runPrimaryRoadsStage({
          ctx,

          graph: routingMesh.graph,

          waterModel:
            ctx.state.waterModel,

          anchors,

          waterKind: env.waterKind,

          primaryGateWarped:
            fortGeom.primaryGateWarped,

          gatePortals:
            ctx.state.gatePortals,

          boundaryExits:
            ctx.state.boundaryExits,
        });
    },
  },

    {
    id: 145,
    name: "newTownSelection",
    run: runNewTownSelectionStage,
  },

  {
    id: 150,
    name: "outworks",
    run(env) {
      const ctx = env.ctx;

      const fortGeom = ctx.state.fortGeometryWarped;
      const warp = ctx.state.warp;
      const newTown = ctx.state.newTown;

      if (!fortGeom) throw new Error("[EMCG] Stage 150 requires ctx.state.fortGeometryWarped (Stage 120 output).");
      if (!warp) throw new Error("[EMCG] Stage 150 requires ctx.state.warp (Stage 110 output).");
      if (!newTown) throw new Error("[EMCG] Stage 150 requires ctx.state.newTown (Stage 20 output).");

      ctx.state.outworks = runOutworksStage({
        paths: [
          ...ctx.state.primaryRouting.primaryRoads,
        
          ...waterPaths(ctx.state.waterModel).map(path => path.points),
        ].filter(p => p?.length),
        gatesWarped: fortGeom.gatesWarped,
        primaryGateWarped: fortGeom.primaryGateWarped,
        cx: env.cx,
        cy: env.cy,
        fortR: fortGeom.fortR,
        ditchWidth: fortGeom.ditchWidth,
        glacisWidth: fortGeom.glacisWidth,
        newTown: newTown.newTown,
        bastionCount:
          warp.bastionPolysWarpedSafe.length,
        
        bastionPolysWarpedSafe:
          warp.bastionPolysWarpedSafe,
        wallForOutworks: warp?.wallForDraw,
        warpOutworks: warp?.warpOutworks ?? null,
        warpDebugEnabled: Boolean(ctx.params.warpDebugEnabled),
      });
    },
  },

  {
    id: 160,
    name: "market",
    run(env) {
      const ctx = env.ctx;

      const anchors = ctx.state.anchors;
      const wards = ctx.state.wards;
      const fort = ctx.state.fortifications;
      const fortGeom = ctx.state.fortGeometryWarped;
      const citadel = ctx.state.citadel;

      if (!anchors) throw new Error("[EMCG] Stage 160 requires ctx.state.anchors (Stage 60 output).");
      if (!wards) throw new Error("[EMCG] Stage 160 requires ctx.state.wards (Stage 50 output).");
      if (!fort) throw new Error("[EMCG] Stage 160 requires ctx.state.fortifications (Stage 10 output).");
      if (!fortGeom) throw new Error("[EMCG] Stage 160 requires ctx.state.fortGeometryWarped (Stage 120 output).");

      ctx.state.market = runMarketStage({
        ctx,
        anchors,
        wardsWithRoles: wards.wardsWithRoles,
        wallBaseForDraw: fortGeom.wallBaseForDraw,
        centre: fort.centre,
        primaryGateWarped: fortGeom.primaryGateWarped,
        cx: env.cx,
        cy: env.cy,
        baseR: env.baseR,
        footprint: fort.footprint,
        width: env.width,
        height: env.height,
        citadel,
        minWallClear: ctx.params.minWallClear,
      });
    },
  },

  {
    id: 170,
    name: "roadGraphAndBlocks",
    run(env) {
      const ctx = env.ctx;

      const routingMesh = ctx.state.routingMesh;
      const anchors = ctx.state.anchors;
      const primaryRouting =
        ctx.state.primaryRouting;
      const districts = ctx.state.districts;
      const wards = ctx.state.wards;
      const fortGeom = ctx.state.fortGeometryWarped;
      const newTown = ctx.state.newTown;
      const rings = ctx.state.rings;

      if (!routingMesh) throw new Error("[EMCG] Stage 170 requires ctx.state.routingMesh (Stage 70 output).");
      if (!routingMesh.graph) throw new Error("[EMCG] Stage 170 missing routingMesh.graph.");
      if (!anchors) throw new Error("[EMCG] Stage 170 requires ctx.state.anchors (Stage 60 output).");
      if (!primaryRouting) {
        throw new Error(
          "[170] Missing primary routing"
        );
      }
      if (!districts) throw new Error("[EMCG] Stage 170 requires ctx.state.districts (Stage 90 output).");
      if (!wards) throw new Error("[EMCG] Stage 170 requires ctx.state.wards (Stage 50 output).");
      if (!fortGeom) throw new Error("[EMCG] Stage 170 requires ctx.state.fortGeometryWarped (Stage 120 output).");
      if (!newTown) throw new Error("[EMCG] Stage 170 requires ctx.state.newTown (Stage 20 output).");
      if (!rings) throw new Error("[EMCG] Stage 170 requires ctx.state.rings (Stage 120 output).");

      const roadsOut = runRoadGraphAndBlocksStage({
        ctx,
        graph: routingMesh.graph,
        waterModel: routingMesh.waterModel,
        anchors,
        waterKind: env.waterKind,
        rng: env.rng.global,
        primaryRouting,
        gatesWarped: fortGeom.gatesWarped,
        ring: rings.ring,
        ring2: rings.ring2,
        squareCentre: anchors.plaza,
        citCentre: anchors.citadel,
        newTown: newTown.newTown,
        districts,
        wardsWithRoles: wards.wardsWithRoles,
      });

      if (!roadsOut || typeof roadsOut !== "object") {
        throw new Error("[EMCG] Stage 170 produced invalid output (expected object).");
      }
      if (!roadsOut.roadGraph) {
        throw new Error("[EMCG] Stage 170 produced missing roadGraph.");
      }
      if (!Array.isArray(roadsOut.blocks)) {
        throw new Error("[EMCG] Stage 170 produced invalid blocks (expected array).");
      }

      ctx.state.roadGraph = roadsOut.roadGraph;
      ctx.state.blocks = roadsOut.blocks;
      ctx.state.secondaryRoadsLegacy = roadsOut.secondaryRoadsLegacy;
      ctx.state.roadPolylines = roadsOut.polylines;
    },
  },

  {
    id: 175,
    name: "bridges",
    run: runBridgeStage,
  },
  
  {
    id: 900,
    name: "debugInvariants",
    run(env) {
      const ctx = env.ctx;

      const wards = ctx.state.wards;
      const routingMesh = ctx.state.routingMesh;
      const anchors = ctx.state.anchors;
      const primaryRoads =
        ctx.state.primaryRouting.primaryRoads;

      if (!wards) throw new Error("[EMCG] Stage 900 requires ctx.state.wards (Stage 50 output).");
      if (!routingMesh) throw new Error("[EMCG] Stage 900 requires ctx.state.routingMesh (Stage 70 output).");
      if (!anchors) throw new Error("[EMCG] Stage 900 requires ctx.state.anchors (Stage 60 output).");

      runDebugInvariantsStage({
        debugEnabled: Boolean(ctx.params.warpDebugEnabled),
        debugOut: env.debug,
      
        cx: env.cx,
        cy: env.cy,
        fortHulls: wards.fortHulls,
      
        vorGraph: routingMesh.graph,
        waterModel: ctx.state.waterModel,
      
        primaryRoads,
        growthPlan: ctx.state.primaryRouting.growthPlan,
        anchors,
        gates: ctx.state.fortGeometryWarped?.gatesWarped ?? null,
        gatePortals: ctx.state.gatePortals ?? null,
        boundaryExits: ctx.state.boundaryExits ?? null,
        gateAuthority: ctx.state.gateAuthority ?? null,      
        wallBase: ctx.state.fortGeometryWarped?.wallBaseForDraw
          ?? ctx.state.fortifications?.wallBase
          ?? null,
        outerBoundary: ctx.state.outerBoundary ?? null,
      
        corridorIntent: ctx.state.fortifications?.corridorIntent ?? null,
        params: ctx.params ?? null,
        fieldsMeta: ctx.state.fieldsMeta ?? null,
        wardFieldMeta: ctx.state.wardFieldMeta ?? null,
      
        hullModel: ctx.state.hullModel ?? null,
        coreSet: ctx.state.coreSet ?? null,
        innerHullModel: ctx.state.innerHullModel ?? null,
        outerHullModel: ctx.state.outerHullModel ?? null,
        hullProofs: ctx.state.hullProofs ?? null,
        citadelFit: ctx.state.citadelFit ?? null,
        coastGeometry: ctx.state.coastGeometry ?? null,
      
        width: env.width,
        height: env.height,
        hasDock: env.hasDock,
      });
    },
  },
];

const stage = id =>
  PIPELINE_STAGES.find(item => item.id === id);

export const SPLIT_STAGES = [
  stage(5),
  stage(10),
  stage(20),

  {id:21, name:"innerSeeds", run:prepareInnerSeeds},

  {id:22, name:"preliminaryWater",
   run:preparePreliminaryWater},

  {id:25, name:"innerCity", run:prepareInner},

  {id: 29, name: "naturalWater",
   run: prepareNaturalWater},
  
  {id: 30, name: "fixedBanks",
   run: prepareWater},
  
  {id: 31, name: "naturalLandComponents",
   run: prepareNaturalLandComponents},
  
  {id: 50, name: "outerCells",
   run: outerWards},
  
  {id: 55, name: "naturalBoundaryMesh",
   run: prepareNaturalBoundaryMesh},

  {id: 56, name: "naturalTransport",
   run: prepareNaturalTransport},

   ...PIPELINE_STAGES.filter(item => item.id >= 60 && item.id < 110),
  {id:109, name:"naturalPreWarpAudit", run:auditNaturalBeforeWarp},
  stage(110), stage(111),

  {id:111.5, name:"bridgeCandidates",
   run:reserveBridgeSites},

  ...PIPELINE_STAGES.filter(item => item.id > 111 && item.id <= 120),
  {id:121, name:"naturalFinalFortressAudit", run:auditNaturalAfterWarp},
  ...PIPELINE_STAGES.filter(item => item.id > 120 && item.id <= 150),
  {id:151, name:"naturalPrimaryRoads", run:prepareNaturalPrimaryRoads},
  ...PIPELINE_STAGES.filter(item => item.id > 150)
];
