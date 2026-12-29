// One accepted city per page. The public generate() still creates a fresh model.
import {generate,withBiome,withCityProfile} from "./generate.js";
import {coastShapeFor} from "./terrain/coast_shapes.js";

export function createCitySession() {
  let current=null, previousKey=null;
  return function loadCity(seed,density,bastions,gateCount,gates,site={}) {
    // Include every structural input read by generate(). Keep purpose and
    // biome separate because both have their own update functions.
    const key=[seed,density,bastions,gateCount,gates,site.water ?? "none",
      coastShapeFor(site.water,site.coastShape), Boolean(site.hasDock),site.bridges!==false,
      site.growth ?? "full",
      site.outerWardBudget ?? 14];
    const hit=previousKey && key.every((v,i)=>Object.is(v,previousKey[i]));
    let next;
    if (!hit) {
      next=generate(seed,density,bastions,gateCount,gates,site);
    } else {
      next=current;
      const {primary="Mixed",secondary=null}=site.profile ?? {};
      if (primary!==current.cityProfile.primary || secondary!==current.cityProfile.secondary) {
        next=withCityProfile(next,{primary,secondary});
      }
      if (site.biome!==next.site.biome) next=withBiome(next,site.biome);
    }
    // A thrown error leaves the previous map and its key together.
    previousKey=key;
    current=next;
    return next;
  };
}
