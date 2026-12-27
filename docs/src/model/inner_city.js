import { createCtx } from "./ctx.js";
import { rngFork } from "./rng/rng_fork.js";
import { runFortificationsStage } from "./stages/10_fortifications.js";
import { prepareInnerWardSeeds, runInnerWardsStage } from "./stages/50_wards.js";
import { runAnchorsStage } from "./stages/60_anchors.js";
import { runCitadelStage } from "./stages/100_citadel.js";
import { runHullModelStage } from "./stages/105_hull_model.js";
import { runDistrictsStage } from "./stages/90_districts.js";

function freezeTree(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freezeTree(child);
  }
  return value;
}

export function prepareInnerCitySeeds(seed, { w = 1200, h = 800 } = {}) {
  if (!Number.isFinite(seed) || ![w, h].every(x => Number.isFinite(x) && x > 0)) {
    throw new Error("Invalid inner city seed or frame");
  }
  const cx = w * 0.5, cy = h * 0.55, baseR = Math.min(w, h) * 0.33;
  return freezeTree(prepareInnerWardSeeds({ seed, cx, cy, baseR }));
}

export function generateInnerCity(seed, {
  w = 1200, h = 800, bastions = 8, gateDensity = "medium", prepared
} = {}) {
  if (!Number.isFinite(seed) || ![w, h].every(x => Number.isFinite(x) && x > 0)) {
    throw new Error("Invalid inner city seed or frame");
  }
  const plan = prepared ?? prepareInnerCitySeeds(seed, { w, h });
  const ctx = createCtx({ seed, w, h, site: {}, params: { bastions, gateDensity } });
  const s = ctx.state = {};
  const cx = w * 0.5, cy = h * 0.55, baseR = Math.min(w, h) * 0.33;
  ctx.canvas.cx = cx;
  ctx.canvas.cy = cy;
  s.fortifications = runFortificationsStage(
    ctx, rngFork(seed, "stage:fort"), cx, cy, baseR, bastions, gateDensity
  );
  s.wards = runInnerWardsStage({ seed, cx, cy, baseR, prepared: plan });
  s.anchors = runAnchorsStage(ctx);
  s.citadel = runCitadelStage(rngFork(seed, "stage:anchors"), s.anchors, baseR);
  runHullModelStage({ ctx, cx, cy });
  const innerDistricts = runDistrictsStage(s.wards.wardsWithRoles, cx, cy);
  return freezeTree({
    seed, cx, cy, baseR, wards: s.wards, innerDistricts,
    anchors: s.anchors, citadel: s.citadel, coreSet: s.coreSet,
    hullModel: s.hullModel, interfaceLoop: s.wards.fortHulls.outerHull.outerLoop
  });
}
