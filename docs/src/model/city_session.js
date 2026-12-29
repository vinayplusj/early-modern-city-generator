// Retain the current city and one previous city for this page only.
import {generate,withBiome,withCityProfile} from "./generate.js";
import {coastShapeFor} from "./terrain/coast_shapes.js";
import {biomeSelection,sameBiomes} from "./biomes/regions.js";

export function createCitySession() {
  const recent=[];
  function restyle(city,profile,choice) {
    const {primary="Mixed",secondary=null}=profile;
    if (primary!==city.cityProfile.primary || secondary!==city.cityProfile.secondary) {
      city=withCityProfile(city,{primary,secondary});
    }
    return sameBiomes(choice,city.site.biome) ? city : withBiome(city,choice);
  }

  function loadCity(seed,density,bastions,gateCount,gates,site={}) {
    const choice=biomeSelection(site.biome);
    const key=[seed,density,bastions,gateCount,gates,site.water ?? "none",
      coastShapeFor(site.water,site.coastShape),Boolean(site.hasDock),site.bridges!==false,
      site.growth ?? "full",site.outerWardBudget ?? 14];
    const i=recent.findIndex(entry=>key.every((v,j)=>Object.is(v,entry.key[j])));
    const city=i<0 ? generate(seed,density,bastions,gateCount,gates,{...site,biome:choice}) :
      restyle(recent[i].city,site.profile ?? {},choice);
    // No cache entry moves until the complete request has succeeded.
    if (i>=0) recent.splice(i,1);
    recent.unshift({key,city});
    if (recent.length>2) recent.pop();
    return city;
  }

  // Live controls edit the last accepted city, even after a failed seed.
  loadCity.update=({profile,biome})=>{
    const entry=recent[0];
    if (!entry) throw Error("Generate a city before changing its settings.");
    const city=entry.city;
    entry.city=restyle(city,profile ?? city.site.profile,
      biome===undefined ? city.site.biome : biomeSelection(biome));
    return entry.city;
  };
  return loadCity;
}
