export const BIOME_NAMES = Object.freeze({
  broadleaf_forest: "Broadleaf forest",
  coniferous_forest: "Coniferous forest",
  grassland: "Grassland",
  wetland: "Wetland",
  mountain: "Mountains",
  desert: "Desert",
  tundra: "Tundra",
});

// Keep the old scalar form for one choice. Copy arrays before saving them.
export function biomeSelection(value="broadleaf_forest") {
  if (value==="auto") return value;
  const list=Array.isArray(value) ? [...value] : [value];
  if (list.length<1 || list.length>3 || new Set(list).size!==list.length ||
      list.some(k=>typeof k!=="string" || !Object.hasOwn(BIOME_NAMES,k))) {
    throw new RangeError("Choose one to three different biomes or Automatic on its own.");
  }
  return list.length===1 ? list[0] : Object.freeze(list);
}

export function biomeMode(value) {
  const chosen=biomeSelection(value);
  return Array.isArray(chosen) ? "custom" : chosen;
}

export function sameBiomes(a,b) {
  return a===b || (Array.isArray(a) && Array.isArray(b) &&
    a.length===b.length && a.every((k,i)=>k===b[i]));
}
