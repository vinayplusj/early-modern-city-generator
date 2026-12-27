// docs/src/model/generate.js
//
// City model generator (Milestone 3.5 + 3.6 debug blocks).
// This module assembles the full "model" object consumed by rendering.
//
// Key invariants:
// - Deterministic: same seed + semantic parameters -> same city.
// - Browser viewport size and devicePixelRatio are not generation inputs.
// - No external deps.
// - All per-run arrays (polylines, landmarks, etc.) are created INSIDE generate().
// - Rendering remains read-only; all logic here or in geom/roads modules.

import { buildBiomes } from "./biomes/regions.js";
import { assignFieldUses, buildFieldLayout } from "./agriculture/belt.js";
import { createCtx } from "./ctx.js";
import {
  dist,
} from "../geom/primitives.js";
import { buildCountryside } from "./countryside.js";
import { buildMapGeometry } from "./map_curves.js";
import {
  pointInPolyOrOn,
} from "../geom/poly.js";
import { naturalFields } from "./fields/natural_fields.js";
import { runNaturalPipeline } from "./pipeline/natural_pipeline.js";
import { runPipeline } from "./pipeline/run_pipeline.js";
import { buildNaturalMap, recolourNaturalMap } from "./natural_map.js";
import {requireNaturalCity,auditNaturalGrowth} from "./terrain/natural_growth.js";

// Canonical generation space.
//
// Geometry is always generated in this coordinate system.
// Browser viewport size and devicePixelRatio are rendering concerns only.
export const MODEL_SPACE = Object.freeze({
  width: 1200,
  height: 800,
});

const WARP_FORT = {
  enabled: true,
  debug: true,

  samples: 720,
  smoothRadius: 10,
  maxStep: 1.5,

  maxOut: 40,
  maxIn: 100,

  bandInner: 0,
  bandOuter: 0,
  bandThickness: 120,

  defaultFortOffset: 0,
  newTownFortOffset: 30,
  outerWardFortOffset: 10,
  citadelFortOffset: -10,

  targetMargin: 0,

  // Bastion protection
  bastionLockPad: 0.12,
  bastionLockFeather: 0.10,

  // Option A: blocks outward bulge near bastion tips only
  bastionClearHalfWidth: 0.05,
  bastionClearFeather: 0.06,
};

// ---------------- Build / version stamp ----------------
// Update this string when you make meaningful changes.
export const GENERATOR_BUILD = {
  version: "5.15",
  buildDate: "2026-12-26",
  commit: "manual",
};

let __buildLogged = false;

function logBuildOnce(seed, width, height, site) {
  if (__buildLogged) return;
  __buildLogged = true;

  // Allow index.html (or other code) to override this at runtime if desired.
  const build = globalThis.__EMCG_BUILD__ || GENERATOR_BUILD;

  console.info("[EMCG] Generator build:", build);
  console.info("[EMCG] First run params:", { seed, width, height, site });
}

function checkGrowth(a, b) {
  const near = (p, q) =>
    dist(p, q) <= 1e-6;

  // A polygon can have a different starting vertex
  // while preserving its geometry.
  const same = (u, v) =>
    u.length === v.length &&
    v.some((q, k) =>
      near(u[0], q) &&
      u.every((p, i) =>
        near(
          p,
          v[(i + k) % v.length]
        )
      )
    );

  const ids = a.coreSet.outerIdsForHull;
  if (a.split) {
    if (a.split.inner !== b.split?.inner) throw Error("Lost inner snapshot");
    if (a.split.worldWater && a.split.worldWater !== b.split?.worldWater) {
      throw Error("Natural water changed during growth");
    }
    if (a.split.naturalPartition) {
      const before=a.split.naturalPartition,after=b.split?.naturalPartition;
      if (!after || !b.split.naturalMesh?.audit?.ok ||
          after.outerArea<=before.outerArea ||
          before.sites.some(p=>!after.sites.includes(p))) {
        throw Error("Natural dry land growth failed");
      }
    }    
    for (const field of ["riverOnMesh", "shorelineOnMesh", "tributary"]) {
      const path = city => field === "tributary" ? city.water.tributary?.points : city.water[field];
      const before = path(a), after = path(b);
      if (before && (!after || !after.some(p=>near(p,before[0])) ||
          !after.some(p=>near(p,before.at(-1))))) throw Error("Water endpoint changed");
    }
  }

  if (
    ids.join() !==
      b.coreSet.outerIdsForHull.join() ||

    ids.some(i =>
      !same(
        a.wards[i].poly,
        b.wards[i].poly
      )
    ) ||

    !same(a.wall, b.wall) ||

    !same(a.wallCurtain, b.wallCurtain) ||

    !same(a.citadel, b.citadel) ||

    a.gates.length !== b.gates.length ||

    a.gates.some(
      (p, i) => !near(p, b.gates[i])
    )
  ) {
    throw Error("Protected city changed");
  }

  // The primary road must reach new land.
  const exit = b.primaryBoundaryExit.point;

  if (
    pointInPolyOrOn(
      exit,
      a.outerBoundary
    ) ||

    dist(
      exit,
      a.primaryBoundaryExit.point
    ) > 120
  ) {
    throw Error(
      "Primary road missed expansion"
    );
  }

  const dock = b.anchors.docks;

  if (
    a.site.hasDock &&
    (
      !dock ||

      !near(a.anchors.docks, dock) ||

      dock.vertexId !== b.water.dockVertexId ||

      dock.vertexId !==
        b.primaryRoadsByIntent
          .plaza_docks?.goalNode
    )
  ) {
    throw Error("Dock changed");
  }

  if (
    a.water.kind !== b.water.kind ||

    !b.mesh.geometryAudit.ok ||

    b.debug?.invariants?.ok === false
  ) {
    throw Error("Invalid rebuilt city");
  }
}

// Explicit compatibility branch; natural mode publishes the actual natural
// route authority and does not generate obsolete display-only geometry.
const naturalMode=site=>site?.splitWards!==false&&site?.mapMode!=="legacy";

// Keep the seed and fortress settings constant during site selection
export function generate(seed, bastionDensity, bastionTargetN, gateCount, gateDensity, site = {}) {
  if (site?.outerWardBudget != null &&
      (!Number.isInteger(site.outerWardBudget) || site.outerWardBudget < 4)) {
    throw new RangeError("outerWardBudget must be an integer of at least four");
  }
  let failure;
  const legacyLayouts = [
    [26,15,0.85], [27,14,0.84], [24,16,0.86], [28,12,0.82], [25,17,0.87],
    [22,11,0.81], [24,18,0.88], [23,19,0.89], [21,20,0.90],
  ];
  // In natural mode the attempt changes the water orientation. Legacy
  // spiral density and radius have no effect on the natural partition.
  const natural=naturalMode(site);
  const layouts=natural ? Array.from({length:9},(_,attempt)=>({attempt})) :
    legacyLayouts.map(([spiral,boundary,radius],attempt)=>({spiral,boundary,radius,attempt}));
  for (const compact of layouts) {
    try {
      function build(layout) {
        return generateCity(seed, bastionDensity, bastionTargetN,
          gateCount, gateDensity, site, layout);
      }
      const city = build(compact);
      if(natural){
        function publish(candidate, layout){
          requireNaturalCity(candidate);
          const {approvedPlan,...activeMap}=buildNaturalMap({...candidate,seed},site?.biome);
          return {...candidate,...naturalFields(candidate),seed,compact:layout,activeMap,
            gates:activeMap.gates,primaryGate:activeMap.primaryGate,
            anchors:{...candidate.anchors,primaryGate:activeMap.primaryGate,docks:activeMap.dock},
            mesh:activeMap.mesh,roadGraph:activeMap.roadGraph,roads:activeMap.roads.routes,
            water:activeMap.worldWater,wards:activeMap.wards,outerBoundary:activeMap.outerBoundary,
            site:{...candidate.site,agriculture:true,biome:activeMap.biomes.mode},
            split:{...candidate.split,naturalPrimaryRoads:approvedPlan}};
        }
        const original=publish(city,compact);
        if((original.activeMap.audit.complete && city.growth?.status==="applied") ||
           (site?.growth??"full")!=="full")return original;
        // Rebuild both growth passes with one consistent outer-site stream.
        const attempts=[];
        // Continue searching the same geography when the first set of
        // outer sites cannot form a connected, road-fronted New Town.
        const siteLimit=original.activeMap.newTown.status==="classified"?3:6;
        for(let siteVariant=1;siteVariant<=siteLimit;siteVariant++){
          const layout={...compact,siteVariant};
          try{
            const next=build(layout);
            if(next.growth?.status!=="applied" || !next.growth.audit?.ok){
              attempts.push(next.growth?.reason??"growth failed");
              continue;
            }
            const result=publish(next,layout);
            if(result.activeMap.audit.complete){
              return {...result,siteSearch:{selected:siteVariant,attempts}};
            }
            attempts.push(result.activeMap.newTown.status==="classified"?
              "incomplete countryside":"no valid group");
          }catch(error){
            if(error.constructor!==Error)throw error;
            attempts.push(error.message);
          }
        }
        return {...original,siteSearch:{selected:0,attempts}};
      }
      if (!city.debug.invariants.ok || !city.debug.bridges.ok ||
          !city.debug.fortressWater.ok || !city.mesh.waterAudit.ok ||
          !city.mesh.geometryAudit.ok) throw Error("Invalid compact layout");
      const agriculture = buildFieldLayout(city, seed);
      const model = withBiome({ ...city, seed, agriculture }, site?.biome);
      const countryside = buildCountryside(model);
      if (countryside.blocked.length) throw Error("Blocked exterior road");
      const result = { ...model, countryside, compact };
      return {...result,mapGeometry:buildMapGeometry(result)};
    } catch (error) {
      if (error.constructor !== Error) throw error;
      failure = error;
    }
  }
  throw failure;
}

// A change of biome reuses the entire city and its fixed field layout.
export function withBiome(city, selection) {
  if(city.activeMap){
    const activeMap=recolourNaturalMap(city.activeMap,selection);
    return {...city,activeMap,site:{...city.site,agriculture:true,biome:activeMap.biomes.mode}};
  }  
  const biomes = buildBiomes(city, city.agriculture, city.seed, selection);
  return {
    ...city,
    site: { ...city.site, agriculture: true, biome: biomes.mode },
    biomes,
    agriculture: assignFieldUses(city.agriculture, biomes),
  };
}

function generateCity(
  seed,
  bastionDensity,
  bastionTargetN,
  gateCount,
  gateDensity,
  site,
  compact
) {
  const width = MODEL_SPACE.width;
  const height = MODEL_SPACE.height;
  logBuildOnce(seed, width, height, site);

  const waterKind = (site && typeof site.water === "string") ? site.water : "none";
  const hasDock = Boolean(site && site.hasDock) && waterKind !== "none";
  function build(growth) {
  const ctx = createCtx({
    seed,
    w: width,
    h: height,
    site: { water: waterKind, hasDock, bridges: site?.bridges !== false },
    params: {
      compact,
      bastions: bastionTargetN,          // keep existing stages working
      gates: gateCount,                  // numeric fallback (backward compatible)
    
      // New: density spec for gate selection in Stage 10.
      // If null/undefined, Stage 10 falls back to gateCount or "medium".
      gateDensity: (typeof gateDensity === "string") ? gateDensity : null,
    
      bastionDensity,                    // existing
      bastionSoft: null,                 // filled below
    },
  });
  // Soft constraint policy for future delete+reinsert logic.
  // Stage 110 can treat these as preferences, not invariants.
  const soft = (() => {
    const d = String(bastionDensity || "medium");
    const targetN = Math.max(1, bastionTargetN | 0);
  
    // Budget: how many delete+reinsert attempts we allow before accepting fewer bastions.
    const reinsertBudget = (d === "high") ? 12 : (d === "low" ? 4 : 8);
  
    // Minimum acceptable final count ratio.
    const minFinalRatio = (d === "high") ? 0.75 : (d === "low" ? 0.80 : 0.75);
  
    return { targetN, reinsertBudget, minFinalRatio };
  })();
  
  ctx.params.bastionSoft = soft;  
  // Provide warp parameters to stages via ctx.params (read by Stage 20 / Stage 110).
  ctx.params.warpFortParams = WARP_FORT;
  ctx.params.warpDebugEnabled = WARP_FORT.debug;
  ctx.params.growth = growth;
  ctx.params.splitWards = site?.splitWards !== false;
  ctx.params.siteVariant = compact.siteVariant ?? 0;
  ctx.params.outerBudget = site?.outerWardBudget ?? 14;
    
  // Phase 1: run the full generator pipeline and return the assembled model.
  return naturalMode(site) ? runNaturalPipeline(ctx) : runPipeline(ctx);
  }
  // First pass. Establish the original city.
const base = build(null);
const natural=naturalMode(site);
if(natural)requireNaturalCity(base);
const mode = site?.growth ?? "full";

// Milestone 5.3A.
if (mode === "plan") {
  return base;
}

const input = natural ? {split:base.split,addWards:mode==="full"} : {
  plan: base.growthPlan,
  split: base.split,
  protectedCells:
    base.coreSet.outerIdsForHull.map(
      id => base.wards[id]
    ),
  seeds: base.wardSeeds,

  dock: base.anchors.docks,

  addWards: mode === "full",
};

try {
  // Second pass. Rebuild the expanded city.
  const city = build(input);

  let growthAudit=null;
  if(natural){
    growthAudit=auditNaturalGrowth(base,city,{addWards:mode==="full"});
    if(!growthAudit.ok)throw Error(growthAudit.errors.join("; "));
  }else checkGrowth(base,city);

  const added=natural?growthAudit.addedWards:city.wards.length-base.wards.length;
  return {
    ...city,

    growth: {
      mode,
      status: "applied",
      added,
      ...(natural?{audit:growthAudit}:{}),
    },
  };
} catch (e) {
  // Preserve programming errors.
  if (e.constructor !== Error) throw e;

  // Retain the validated original city.
  return {
    ...base,

    growth: {
      mode,
      status: "fallback",
      reason: e.message,
    },
  };
}
}
