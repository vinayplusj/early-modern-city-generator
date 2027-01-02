// Natural city generation. All geometry uses model coordinates.
import {biomeSelection} from "./biomes/regions.js";
import { createCtx } from "./ctx.js";
import { naturalFields } from "./fields/natural_fields.js";
import { withBridgeLinks } from "./mesh/city_mesh/bridge_links.js";
import {withRoadLinks} from "./mesh/city_mesh/road_links.js";
import { buildNaturalMap, applyRuralBiome } from "./natural_map.js";
import { runNaturalPipeline } from "./pipeline/natural_pipeline.js";
import {withStreetPlan} from "./roads/ward_streets.js";
import {coastShapeFor,islandShape} from "./terrain/coast_shapes.js";
import { requireNaturalCity, auditNaturalGrowth } from "./terrain/natural_growth.js";
import {withBuildableLand} from "./wards/buildable_land.js";
import {cityProfile} from "./wards/city_profile.js";
import {chooseMarket} from "./wards/market.js";
import {withMouthLand} from "./wards/mouth_land.js";
import {finalTown} from "./wards/final_town.js";
import {auditWardUses} from "./wards/ward_audit.js";
import { withWardFacts } from "./wards/ward_facts.js";
import {buildWardMasks, measureWardLand} from "./wards/ward_land.js";
import {measureWardSizes} from "./wards/ward_sizes.js";
import {assignWardUses} from "./wards/ward_uses.js";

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
  version: "7.8",
  buildDate: "2027-01-01",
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

function publish(city, seed, compact, requireComplete) {
  requireNaturalCity(city);
  const { approvedPlan, ...activeMap } = buildNaturalMap({ ...city, seed, compact }, "broadleaf_forest",requireComplete);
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
  const choice=biomeSelection(site?.biome);
  if (site?.profile !== undefined) cityProfile(site.profile);
  const chosen = selectNaturalCity(
    seed, bastionDensity, bastionTargetN, gateCount, gateDensity, site
  );
  return withBiome(chosen,choice);
}

function finishWards(chosen,selection,requireComplete) {
  const measured=withWardFacts(withBridgeLinks(chosen));
  const wardSizes=measureWardSizes(measured);
  const sized={...measured,wardSizes,activeMap:{...measured.activeMap,wardSizes}};
  const masks=buildWardMasks(sized);
  const model=withMouthLand(sized,masks.blocked);
  const market=chooseMarket(model);
  const land=measureWardLand(model,market,masks);
  const ready=finalTown({...model,market},land);
  if (requireComplete && !ready.activeMap.audit.complete)
    throw Error("No usable connected New Town after exclusions");
  return withRoadLinks(withCityProfile(ready,selection));
}

function selectNaturalCity(seed, bastionDensity, bastionTargetN, gateCount, gateDensity, site = {}) {
  if (site?.outerWardBudget != null &&
      (!Number.isInteger(site.outerWardBudget) || site.outerWardBudget < 4)) {
    throw new RangeError("outerWardBudget must be an integer of at least four");
  }

  const { width, height } = MODEL_SPACE;
  logBuildOnce(seed, width, height, site);
  const water = typeof site?.water === "string" ? site.water : "none";
  const coastShape=coastShapeFor(water,site?.coastShape);
  const mode = site?.growth ?? "full";
  const density = String(bastionDensity || "medium");

  // One private record per water orientation, never shared across calls.
  let reuse;
  function build(compact, growth) {
    const ctx = createCtx({
      seed, w: width, h: height,
      site: {
        water, coastShape, hasDock: water !== "none",
        bridges: site?.bridges !== false
      },
      params: {
        compact, gateRank:reuse.gateRank ?? 0, bastions: bastionTargetN, gates: gateCount,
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
    return runNaturalPipeline(ctx,reuse);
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

  // Give each island orientation four sites before the deeper search.
  // Retain its water and gate history across both passes.
  const attempts=[],states=Array.from({length:9},()=>({}));
  const limit=water==="none" && mode==="full" ? 20 : 10;
  const ranges=islandShape(coastShape) ? [[0,4],[4,limit]] : [[0,limit]];
  for (const [first,end] of ranges) for (const [attempt,state] of states.entries()) {
    if (state.invalid) continue;
    reuse=state;
    for (let siteVariant=first;siteVariant<end;siteVariant++) {
      const compact = {attempt,siteVariant};
      try {
        const city = generateCity(compact);
        if (city.growth?.status === "fallback") throw Error(city.growth.reason);
        const result = publish(city,seed,compact,mode==="full");
        if (mode !== "full" || result.activeMap.audit.complete) {
          return finishWards({...result,siteSearch:{selected:siteVariant,attempts}},
            site?.profile,mode==="full");
        }
        const a = result.activeMap;
        reuse.lastError=null;
        attempts.push(a.newTown.status !== "classified" ? "No valid New Town group" :
          "Incomplete countryside at gates "+[...a.countryside.blocked,...a.countryside.short]);
      } catch (error) {
        if (error.constructor !== Error) throw error;
        attempts.push(error.message);
        // A new ward layout cannot repair a fixed sea or channel shape.
        if (/^\[(coast|worldWater)\]/.test(error.message) && coastShape!=="open") {
          reuse.invalid=true;
          break;
        }
        // A different site cannot always free the same blocked gate.
        if (/^No clear boundary passage for gate /.test(error.message) &&
            siteVariant>0 && reuse.lastError===error.message) reuse.gateRank=1;
        reuse.lastError=error.message;
        if (/citadel entrance|plaza ward entrance|Insufficient separated ward/.test(error.message)) {
          throw error;
        }
      }
    }
    if (water==="none") break;
  }
  const shape=coastShape==="open" ? "" : " with "+coastShape;
  throw Error("No complete layout for seed "+seed+shape+". "+[...new Set(attempts)].join(" / "));
}

export function withBiome(city, selection) {
  if (city?.activeMap?.kind !== "natural") {
    throw new TypeError("Generate a Natural city before changing its biome.");
  }
  const activeMap = applyRuralBiome(city, selection);
  if (activeMap===city.activeMap && city.mesh.roadLinks && city.mesh.streetGraph?.audit.ok) {
    if (city.streetPlan?.audit.ok && city.buildable?.audit.ok &&
        city.acceptedGraph?.audit.ok && city.activeMap.acceptedGraph===city.acceptedGraph &&
        city.blockPlan?.audit.ok && city.blockPlan.topology?.audit.ok &&
        city.activeMap.blockPlan===city.blockPlan) return city;
    return withStreetPlan(city.buildable?.audit.ok ? city : withBuildableLand(city));
  }
  const linked = withRoadLinks({
    ...city, activeMap, roadGraph:activeMap.roadGraph,
    site:{...city.site,agriculture:true,biome:activeMap.biomes.selection}
  });
  return withStreetPlan(withBuildableLand(linked));
}

// Keep the accepted geometry and cached land measurements for every purpose.
export function withCityProfile(model, selection={}) {
  if (!model?.wardFacts || !model?.roadGraph?.audit.ok) {
    throw new TypeError("Generate a city with approved roads and ward facts first.");
  }
  const {market,wardLand}=model;
  if (!wardLand) throw new TypeError("Measure land and finish New Town first.");
  const waterfront=Boolean(model.activeMap.dock) || wardLand.records.some(w=>
    w.eligibleArea>0 && w.waterFrontage>0);
  const profile=cityProfile(selection,waterfront);
  const {wards,allocation}=assignWardUses(wardLand,market,profile);
  const wardUseAudit=auditWardUses(model,wards,allocation,profile,market);
  const wardFacts=Object.fromEntries(wards.map(w=>[w.id,w]));
  const shared={wards,wardFacts,cityProfile:profile,market,
    wardAllocation:allocation,wardUseAudit};
  const {primary,secondary}=profile;
  const updated={...model,...shared,wardLand,
    site:{...model.site,profile:{primary,secondary}},
    anchors:{...model.anchors,market:market.point},
    activeMap:{...model.activeMap,...shared}};
  return model.buildable ? withStreetPlan(updated) : updated;
}
