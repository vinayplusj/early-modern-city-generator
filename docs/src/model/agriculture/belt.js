// Milestone 5.8. The final city owns its boundary. All new vertices are
// in model space and belong to a separate layer outside that boundary.
import { add, dist, lerp, mul, normalize, perp, sub } from "../../geom/primitives.js";
import { areaAbs, centroid, pointSegmentDistance, polyIntersectsPoly } from "../../geom/poly.js";
import { rngFork } from "../rng/rng_fork.js";
import { withinDistance } from "../water_on_mesh/fortress_clearance.js";
import { waterPaths } from "../water_on_mesh/paths.js";

const EPS = 1e-7;
const dot = (a, b) => a.x * b.x + a.y * b.y;
const mix = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });
const copy = ({x, y}) => ({x, y});

// Leave open strips from the actual rim vertices, including the far ends
// of bridge approaches. These are reservations, not extra road edges.
function reserveCorridors(city) {
  const { water, anchors, boundaryExits, bridges } = city;
  const corridors = [];
  function reserve(kind, vertexId, point, halfWidth) {
    const axis = normalize(sub(point, anchors.centre));
    corridors.push({kind, vertexId, start: copy(point), end: add(point, mul(axis, 160)), halfWidth});
  }
  for (const exit of boundaryExits) reserve("gate", exit.vertexId, exit.point, 6);
  for (const b of bridges) reserve("bridge", b.exitVertexId, city.mesh.graph.nodes[b.exitVertexId], 5);
  if (water.riverOnMesh) {
    for (const i of [0, -1]) reserve("river", water.riverVertexIds.at(i), water.riverOnMesh.at(i), 11);
  }
  const t = water.tributary;
  if (t) reserve("tributary", t.vertexIds[0], t.points[0], 9);
  return corridors;
}

// Keep the part of a convex plot beyond the given side of a strip.
// Interpolate at each crossing so a field can survive on either side.
function clipSide(poly, distances, sign, width) {
  const result = [];
  for (let i = 0; i < poly.length; i++) {
    const j = (i+1) % poly.length;
    const a = sign * distances[i] - width, b = sign * distances[j] - width;
    if (a >= 0) result.push(poly[i]);
    if ((a < 0) !== (b < 0)) result.push(mix(poly[i], poly[j], a / (a-b)));
  }
  return result.filter((p, i) => dist(p, result[(i+1) % result.length]) > EPS);
}

export function cutStrip(poly, {start, axis, halfWidth}) {
  // Ignore the continuation of the ray on the opposite side of the city.
  if (poly.every(p => dot(sub(p, start), axis) < -halfWidth)) return [poly];
  const normal = perp(axis);
  const d = poly.map(p => dot(sub(p, start), normal));
  if (Math.min(...d) >= halfWidth || Math.max(...d) <= -halfWidth) return [poly];
  return [1, -1].map(sign => clipSide(poly, d, sign, halfWidth))
    .filter(part => part.length >= 3);
}

export function exclusions(city, corridors) {
  const {water} = city;
  const strips = corridors.map(c => ({...c, axis: normalize(sub(c.end, c.start))}));
  const coast = water.shorelineOnMesh;
  // The sea polygon follows radial lines at the two ends of the shore.
  if (coast) for (const start of [coast[0], coast.at(-1)]) {
    strips.push({start, axis: normalize(sub(start, city.anchors.centre)), halfWidth: 13});
  }
  // Extend only the exclusion polygon beyond the last visible farm.
  const sea = coast && [...coast, ...coast.slice().reverse().map(p =>
    add(p, mul(normalize(sub(p, city.anchors.centre)), 3000)))];
  const banks = [];
  for (const {role, points} of waterPaths(water)) {
    const pad = role === "shoreline" ? 12 : 7;
    for (let i = 1; i < points.length; i++) {
      const a = points[i-1], b = points[i];
      banks.push({a, b, pad, left: Math.min(a.x,b.x)-pad, right: Math.max(a.x,b.x)+pad,
        top: Math.min(a.y,b.y)-pad, bottom: Math.max(a.y,b.y)+pad});
    }
  }
  function dry(poly) {
    if (sea && polyIntersectsPoly(poly, sea)) return false;
    const x = poly.map(p => p.x), y = poly.map(p => p.y);
    const l = Math.min(...x), r = Math.max(...x), t = Math.min(...y), b = Math.max(...y);
    for (const bank of banks) {
      if (r < bank.left || l > bank.right || t > bank.bottom || b < bank.top) continue;
      if (poly.some((p, i) => withinDistance(p, poly[(i+1)%poly.length], bank.a, bank.b, bank.pad))) {
        return false;
      }
    }
    return true;
  }
  return {strips, dry};
}

// Split a quadrilateral into one or two rows and vary the cross fences.
// Each child stays in its parent sector, even along a concave stretch.
function parcels(a, b, c, d, rng) {
  const u = mix(a, d, 0.37 + 0.24*rng()), v = mix(b, c, 0.37 + 0.24*rng());
  const rows = rng() < 0.18 ? [[a,b,c,d]] : [[a,b,v,u],[u,v,c,d]];
  const plots = [];
  for (const [p,q,r,s] of rows) {
    if (dist(p,q) > 62 || (dist(p,q) > 46 && rng() < 0.32)) {
      const j = mix(p, q, 0.4 + 0.2*rng()), k = mix(s, r, 0.4 + 0.2*rng());
      plots.push([p,j,k,s], [j,q,r,k]);
    } else plots.push([p,q,r,s]);
  }
  return plots;
}

export function buildFieldLayout(city, seed) {
  const cityArea = areaAbs(city.outerBoundary);
  const target = 2 * cityArea;
  let depth = Math.sqrt(cityArea / Math.PI) * 0.83;
  for (let pass = 0; pass < 8; pass++) {
    const layout = makeBelt(city, seed, depth);
    const area = layout.fields.reduce((sum, field) => sum + field.area, 0);
    if (area >= target * 1.000001) return {...layout, cityArea, target};
    // Compensate for coastline, roads, channels and discarded slivers.
    depth *= Math.min(1.35, Math.max(1.04, (target / area) ** 0.72 * 1.02));
  }
  throw Error("Insufficient usable agricultural land");
}

// Both pipelines use the same seeded variation around the city rim.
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

function makeBelt(city, seed, depth) {
  const rim = city.outerBoundary, centre = city.anchors.centre;
  const corridors = reserveCorridors(city).map(c => ({
    ...c, end: add(c.start, mul(normalize(sub(c.start, centre)), depth * 1.2 + 50)),
  }));
  const {strips, dry} = exclusions(city, corridors);
  const {outline, extend} = beltOutline(rim, centre, seed, depth);
  const fields = [];
  for (let i = 0; i < rim.length; i++) {
    const j = (i+1)%rim.length;
    const a = extend(i, 1.8), b = extend(j, 1.8);
    const angle = Math.atan2(b.y-a.y, b.x-a.x);
    const random = rngFork(seed, "agriculture:sector:"+i);
    const plots = [];
    const bands = Math.max(2, Math.round(depth / 94));
    for (let k = 0; k < bands; k++) {
      const t = k / bands, u = (k+1) / bands;
      plots.push(...parcels(mix(a,outline[i],t), mix(b,outline[j],t),
        mix(b,outline[j],u), mix(a,outline[i],u), random));
    }
    for (const [slot, plot] of plots.entries()) {
      let pieces = [plot];
      for (const strip of strips) pieces = pieces.flatMap(p => cutStrip(p, strip));
      const pattern = rngFork(seed, "agriculture:plot:"+i+":"+slot);
      // Keep the same random draw on every biome change.
      const useRoll = pattern();
      const bearing = angle + (pattern() < 0.46 ? Math.PI/2 : 0) + (pattern()-0.5)*0.36;
      const tone = Math.floor(3*pattern());
      for (const poly of pieces) {
        const area = areaAbs(poly);
        const perimeter = poly.reduce((s, p, k) => s + dist(p, poly[(k+1)%poly.length]), 0);
        if (area < 210 || area < 3.4*perimeter || !dry(poly) || polyIntersectsPoly(poly, rim)) continue;
        fields.push({id: fields.length, sector: i, useRoll, poly, area, centre: centroid(poly), bearing, tone});
      }
    }
  }
  return {fields, corridors, envelope: outline};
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

// Fields and biomes occupy separate rings. Link a field to the closest
// patch in the same sector. Water can remove every patch in a sector.
function neighbour(field, candidates) {
  let best = null, distance = Infinity;
  for (const region of candidates) {
    const poly = region.poly;
    for (let i = 0; i < poly.length; i++) {
      const d = pointSegmentDistance(field.centre, poly[i], poly[(i+1)%poly.length]);
      if (d < distance) {
        best = region;
        distance = d;
      }
    }
  }
  return best;
}

export function assignFieldUses(layout, biomes) {
  const sectors = new Map();
  for (const r of biomes.regions) {
    if (!sectors.has(r.sector)) sectors.set(r.sector, []);
    sectors.get(r.sector).push(r);
  }
  const areas = {cropland: 0, pasture: 0, orchard: 0};
  const counts = {cropland: 0, pasture: 0, orchard: 0};
  const fields = layout.fields.map(field => {
    const region = neighbour(field, sectors.get(field.sector) ?? biomes.regions);
    const allowed = FIELD_USES[region.kind];
    const preferred = fieldPreference(field.useRoll);
    const use = allowed.includes(preferred) ? preferred : allowed[0];
    areas[use] += field.area;
    counts[use]++;
    return {...field, biome: region.kind, biomeRegionId: region.id, use};
  });
  return {...layout, fields, areas, counts,
    totalArea: areas.cropland + areas.pasture + areas.orchard};
}
