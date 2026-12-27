export const BIOME_NAMES = Object.freeze({
  broadleaf_forest: "Broadleaf forest",
  coniferous_forest: "Coniferous forest",
  grassland: "Grassland",
  wetland: "Wetland",
  mountain: "Mountains",
  desert: "Desert",
  tundra: "Tundra",
});

export function biomeMode(value) {
  return Object.hasOwn(BIOME_NAMES, value) ? value : "auto";
}
