// Natural city generation. All geometry uses model coordinates.
import { createCtx } from "./ctx.js";
import { naturalFields } from "./fields/natural_fields.js";
import { runNaturalPipeline } from "./pipeline/natural_pipeline.js";
import { buildNaturalMap, recolourNaturalMap } from "./natural_map.js";
import { requireNaturalCity, auditNaturalGrowth } from "./terrain/natural_growth.js";
import { withWardFacts } from "./wards/ward_facts.js";
import { withBridgeLinks } from "./mesh/city_mesh/bridge_links.js";
import {cityProfile} from "./wards/city_profile.js";
import {chooseMarket} from "./wards/market.js";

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
  tMid: 0.5,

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
  version: "6.3",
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
  if (site?.profile !== undefined) cityProfile(site.profile);
  const chosen = selectNaturalCity(
    seed, bastionDensity, bastionTargetN, gateCount, gateDensity, site
  );
  return withCityProfile(withWardFacts(withBridgeLinks(chosen)),site?.profile);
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

  // Each attempt changes water orientation. First try new ward sites
  // on the same geography. Never publish a failed full layout.
  const attempts = [];
  for (let attempt = 0; attempt < 9; attempt++) {
    for (let siteVariant = 0; siteVariant < 10; siteVariant++) {
      const compact = {attempt,siteVariant};
      try {
        const city = generateCity(compact);
        if (city.growth?.status === "fallback") throw Error(city.growth.reason);
        const result = publish(city,seed,compact,site?.biome);
        if (mode !== "full" || result.activeMap.audit.complete) {
          return {...result,siteSearch:{selected:siteVariant,attempts}};
        }
        const a = result.activeMap;
        attempts.push(a.newTown.status !== "classified" ? "No valid New Town group" :
          "Incomplete countryside at gates "+[...a.countryside.blocked,...a.countryside.short]);
      } catch (error) {
        if (error.constructor !== Error) throw error;
        attempts.push(error.message);
        if (/citadel entrance|plaza ward entrance|Insufficient separated ward/.test(error.message)) {
          throw error;
        }
      }
    }
    if (water==="none") break;
  }
  throw Error("No complete layout for seed " + seed + ". " + [...new Set(attempts)].join(" / "));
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

// Changing purpose reuses all final geometry, ward facts and the selected site.
export function withCityProfile(model, selection={}) {
  if (!model?.wardFacts || !model?.roadGraph?.audit.ok) {
    throw new TypeError("Generate a city with approved roads and ward facts first.");
  }
  const waterfront=Boolean(model.activeMap.dock) || model.wards.some(w=>
    !w.reserved && !w.specialTerrain && w.transportAccess && w.waterFrontage>0 &&
    w.streetFrontage>0);
  const profile=cityProfile(selection,waterfront);
  const market=model.market ?? chooseMarket(model);
  const {primary,secondary}=profile;
  return {...model,cityProfile:profile,market,
    site:{...model.site,profile:{primary,secondary}},
    anchors:{...model.anchors,market:market.point},
    activeMap:{...model.activeMap,cityProfile:profile,market}};
}
