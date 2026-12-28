// Natural city generation. All geometry uses model coordinates.
import { createCtx } from "./ctx.js";
import { naturalFields } from "./fields/natural_fields.js";
import { runNaturalPipeline } from "./pipeline/natural_pipeline.js";
import { buildNaturalMap, recolourNaturalMap } from "./natural_map.js";
import { requireNaturalCity, auditNaturalGrowth } from "./terrain/natural_growth.js";
import { withWardFacts } from "./wards/ward_facts.js";
import { withBridgeLinks } from "./mesh/city_mesh/bridge_links.js";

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
  version: "6.2",
  buildDate: "2026-12-27",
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

function publish(city, seed, compact, biome) {
  requireNaturalCity(city);
  const { approvedPlan, ...activeMap } = buildNaturalMap({ ...city, seed }, biome);
  return {
    ...city, ...naturalFields(city), seed, compact, activeMap,
    gates: activeMap.gates,
    primaryGate: activeMap.primaryGate,
    anchors: {
      ...city.anchors, primaryGate: activeMap.primaryGate, docks: activeMap.dock
    },
    mesh: activeMap.mesh,
    roadGraph: activeMap.roadGraph,
    roads: activeMap.roads.routes,
    water: activeMap.worldWater,
    wards: activeMap.wards,
    outerBoundary: activeMap.outerBoundary,
    site: { ...city.site, agriculture: true, biome: activeMap.biomes.mode },
    split: { ...city.split, naturalPrimaryRoads: approvedPlan }
  };
}

export function generate(seed, bastionDensity, bastionTargetN, gateCount, gateDensity, site = {}) {
  const chosen = selectNaturalCity(
    seed, bastionDensity, bastionTargetN, gateCount, gateDensity, site
  );
  return withWardFacts(withBridgeLinks(chosen));
}

function selectNaturalCity(seed, bastionDensity, bastionTargetN, gateCount, gateDensity, site = {}) {
  if (site?.outerWardBudget != null &&
      (!Number.isInteger(site.outerWardBudget) || site.outerWardBudget < 4)) {
    throw new RangeError("outerWardBudget must be an integer of at least four");
  }

  const { width, height } = MODEL_SPACE;
  logBuildOnce(seed, width, height, site);
  const water = typeof site?.water === "string" ? site.water : "none";
  const mode = site?.growth ?? "full";
  const density = String(bastionDensity || "medium");

  function build(compact, growth) {
    const ctx = createCtx({
      seed, w: width, h: height,
      site: {
        water, hasDock: Boolean(site?.hasDock) && water !== "none",
        bridges: site?.bridges !== false
      },
      params: {
        compact, bastions: bastionTargetN, gates: gateCount,
        gateDensity: typeof gateDensity === "string" ? gateDensity : null,
        bastionDensity,
        bastionSoft: {
          targetN: Math.max(1, bastionTargetN | 0),
          reinsertBudget: density === "high" ? 12 : (density === "low" ? 4 : 8),
          minFinalRatio: density === "low" ? 0.80 : 0.75
        },
        warpFortParams: WARP_FORT,
        warpDebugEnabled: WARP_FORT.debug,
        growth,
        siteVariant: compact.siteVariant ?? 0,
        outerBudget: site?.outerWardBudget ?? 14
      }
    });
    return runNaturalPipeline(ctx);
  }

  function generateCity(compact) {
    const base = build(compact, null);
    requireNaturalCity(base);
    if (mode === "plan") return base;

    const addWards = mode === "full";
    try {
      const city = build(compact, { split: base.split, addWards });
      const audit = auditNaturalGrowth(base, city, { addWards });
      if (!audit.ok) throw Error(audit.errors.join("; "));
      return {
        ...city,
        growth: { mode, status: "applied", added: audit.addedWards, audit }
      };
    } catch (error) {
      if (error.constructor !== Error) throw error;
      return { ...base, growth: { mode, status: "fallback", reason: error.message } };
    }
  }

  // Each attempt tries another water orientation with the same seed.
  let failure;
  for (let attempt = 0; attempt < 9; attempt++) {
    const compact = { attempt };
    try {
      const city = generateCity(compact);
      if (mode !== "full") return publish(city, seed, compact, site?.biome);

      // Complete road growth before the agricultural belt is built.
      const original = city.growth?.status === "applied"
        ? publish(city, seed, compact, site?.biome) : null;
      if (original?.activeMap.audit.complete) return original;

      // Retry outer ward sites without changing the selected geography.
      const attempts = [];
      const limit = original?.activeMap.newTown.status === "classified" ? 3 : 9;
      for (let siteVariant = 1; siteVariant <= limit; siteVariant++) {
        const layout = { ...compact, siteVariant };
        try {
          const next = generateCity(layout);
          if (next.growth?.status !== "applied" || !next.growth.audit?.ok) {
            attempts.push(next.growth?.reason ?? "growth failed");
            continue;
          }
          const result = publish(next, seed, layout, site?.biome);
          if (result.activeMap.audit.complete) {
            return { ...result, siteSearch: { selected: siteVariant, attempts } };
          }
          attempts.push(result.activeMap.newTown.status === "classified"
            ? "incomplete countryside" : "no valid group");
        } catch (error) {
          if (error.constructor !== Error) throw error;
          attempts.push(error.message);
        }
      }
      if (!original) throw Error(city.growth?.reason ?? "Natural growth failed");
      return { ...original, siteSearch: { selected: 0, attempts } };
    } catch (error) {
      if (error.constructor !== Error) throw error;
      failure = error;
    }
  }
  throw failure;
}

export function withBiome(city, selection) {
  if (city?.activeMap?.kind !== "natural") {
    throw new TypeError("Generate a Natural city before changing its biome.");
  }
  const activeMap = recolourNaturalMap(city.activeMap, selection);
  return {
    ...city, activeMap,
    site: { ...city.site, agriculture: true, biome: activeMap.biomes.mode }
  };
}
