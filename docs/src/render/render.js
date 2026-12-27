import { renderNaturalMap } from "./stages/natural_map.js";

export function render(ctx, model) {
  if (model?.activeMap?.kind !== "natural") {
    throw new TypeError("Generate a Natural city before rendering.");
  }
  return renderNaturalMap(ctx, model);
}
