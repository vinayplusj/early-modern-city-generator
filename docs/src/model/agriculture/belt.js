import { add, mul, normalize, sub } from "../../geom/primitives.js";
import { rngFork } from "../rng/rng_fork.js";

export function beltOutline(rim, centre, seed, depth) {
  const rng = rngFork(seed, "agriculture:depth");
  const depths = rim.map(() => depth * (0.91 + 0.18*rng()));
  const along = rim.map(p => normalize(sub(p, centre)));
  const extend = (i, depth) => add(rim[i], mul(along[i], depth));
  const outline = rim.map((p,i) => extend(i, 0.6*depths[i] +
    0.2*(depths[(i+1)%rim.length] + depths[(i+rim.length-1)%rim.length])));
  return {outline, extend};
}

export function fieldPreference(roll) {
  return roll < 0.56 ? "cropland" : roll < 0.82 ? "pasture" : "orchard";
}

// These are map design choices. Use the first entry as the fallback.
export const FIELD_USES = {
  broadleaf_forest: ["pasture", "cropland", "orchard"],
  coniferous_forest: ["pasture", "cropland"],
  grassland: ["pasture", "cropland", "orchard"],
  wetland: ["pasture", "cropland"],
  mountain: ["pasture"],
  desert: ["pasture"],
  tundra: ["pasture"],
};
