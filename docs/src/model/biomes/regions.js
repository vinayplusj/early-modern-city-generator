// Milestone 5.9. Use the final perimeter and preserve the city's land data.
import { add, dist, mul, normalize, sub } from "../../geom/primitives.js";
import { areaAbs, centroid, pointSegmentDistance } from "../../geom/poly.js";
import { cutStrip, exclusions } from "../agriculture/belt.js";
import { rngFork } from "../rng/rng_fork.js";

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

// Neighbouring areas share a landscape. Only the inner and outer patches
// differ locally. Automatic wetlands need a river or a coast.
const landscapes = [
  ["broadleaf_forest", "grassland", "coniferous_forest"],
  ["grassland", "broadleaf_forest", "mountain"],
  ["coniferous_forest", "mountain", "grassland"],
  ["mountain", "coniferous_forest", "grassland"],
  ["desert", "mountain", "grassland"],
  ["tundra", "mountain", "coniferous_forest"],
];

function classifier(seed, mode, water, corridors, centre) {
  if (mode !== "auto") return () => mode;
  const random = rngFork(seed, "biomes:landscape");
  const [main, neighbour, fringe] = landscapes[Math.floor(random()*landscapes.length)];
  const phase = random()*2*Math.PI, offset = random()*2*Math.PI;
  const channels = corridors.filter(c => c.kind === "river" || c.kind === "tributary");
  const coast = water.shorelineOnMesh;

  return (p, band) => {
    const wet = channels.some(c => pointSegmentDistance(p, c.start, c.end) < 63) ||
      coast?.some((q, i) => i && pointSegmentDistance(p, coast[i-1], q) < 135);
    if (wet) return main === "desert" ? "grassland" : "wetland";
    const angle = Math.atan2(p.y-centre.y, p.x-centre.x);
    const variation = Math.sin(3*angle + phase + 0.55*band)
      + 0.44*Math.sin(7*angle + offset - 0.65*band);
    return variation > 0.48 ? neighbour : variation < -0.94 ? fringe : main;
  };
}

export function buildBiomes(city, agriculture, seed, selection = "auto") {
  const mode = biomeMode(selection);
  const centre = city.anchors.centre;
  const rim = city.outerBoundary;
  const edge = agriculture.envelope;

  // Extend copies, leaving the original field and road reservations intact.
  const corridors = agriculture.corridors.map(c => ({
    ...c, end: add(c.start, mul(normalize(sub(c.end, c.start)), 320)),
  }));
  const {strips, dry} = exclusions(city, corridors);
  const classify = classifier(seed, mode, city.water, corridors, centre);
  const random = rngFork(seed, "biomes:perimeter");
  const inner = [], middle = [], envelope = [];
  for (const [i, p] of edge.entries()) {
    const axis = normalize(sub(p, centre));
    const advance = n => add(p, mul(axis,n));
    // Stage 111 bounds the sea at twice the radius of each shore vertex.
    const room = 1.96*dist(rim[i], centre) - dist(p, centre);
    const depth = Math.min(room, 94 + 55*random());
    inner.push(advance(1.5));
    middle.push(advance(depth*(0.32 + 0.36*random())));
    envelope.push(advance(depth));
  }

  const regions = [], areas = {};
  const rings = [inner, middle, envelope];
  for (let band = 0; band < 2; band++) {
    const lo = rings[band], hi = rings[band+1];
    for (let i = 0; i < edge.length; i++) {
      const j = (i+1)%edge.length;
      let pieces = [[lo[i],lo[j],hi[j],hi[i]]];
      for (const strip of strips) pieces = pieces.flatMap(poly => cutStrip(poly, strip));
      for (const poly of pieces) {
        const area = areaAbs(poly);
        if (area < 50 || !dry(poly)) continue;
        const kind = classify(centroid(poly), band);
        regions.push({id: regions.length, sector: i, band, kind, poly, area});
        areas[kind] = (areas[kind] ?? 0) + area;
      }
    }
  }
  const kinds = Object.keys(areas).sort((a,b) => areas[b] - areas[a]);
  return {mode, seed, regions, corridors, envelope, areas, kinds,
    totalArea: Object.values(areas).reduce((a,b) => a+b, 0)};
}
