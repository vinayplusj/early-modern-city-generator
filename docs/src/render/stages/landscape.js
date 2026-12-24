// Temporary drawing geometry. The generator never sees a canvas size.
import { add, dist, mul, normalize, rotate, sub } from "../../geom/primitives.js";
import { cutStrip } from "../../model/agriculture/belt.js";
import { buildShore } from "../../model/countryside.js";

function edgeKinds({ envelope, regions, kinds }) {
  // A water or road reservation can remove an entire outer patch.
  const best = new Map();
  for (const region of regions) {
    const prev = best.get(region.sector);
    if (!prev || region.band > prev.band ||
        (region.band === prev.band && region.area > prev.area)) {
      best.set(region.sector, region);
    }
  }
  const n = envelope.length;
  return envelope.map((_, i) => {
    for (let d = 0; d <= n / 2; d++) {
      const patch = best.get((i + n - d) % n) ?? best.get((i + d) % n);
      if (patch) return patch.kind;
    }
    return kinds[0];
  });
}

export function buildLandscape(model, ctx, projection) {
  const { biomes, countryside, water } = model;
  const centre = model.anchors.centre;
  // main.js uses a positive uniform scale and translation.
  const { a, d, e, f } = ctx.getTransform();
  const left = (-2 - e) / a, right = (ctx.canvas.width + 2 - e) / a;
  const top = (-2 - f) / d, bottom = (ctx.canvas.height + 2 - f) / d;
  const bounds = { left, right, top, bottom };
  const frame = [{x:left,y:top}, {x:right,y:top},
    {x:right,y:bottom}, {x:left,y:bottom}];
  const reach = 1.25 * Math.max(...frame.map(p => dist(p, centre)));
  const outward = p => add(p, mul(normalize(sub(p, centre)), reach));
  const coast = buildShore(model, reach);
  const corridors = biomes.corridors.map(c => ({ ...c, end: outward(c.start) }));
  const strips = corridors.map(c => ({ ...c, axis: normalize(sub(c.end, c.start)) }));
  if (coast) {
    const shore = water.shorelineOnMesh;
    for (const start of [shore[0], shore.at(-1)]) {
      strips.push({start, axis: normalize(sub(start, centre)), halfWidth: 13});
    }
  }

  // Shared vertices keep adjacent pieces together. Each new band starts
  // at a fixed model distance, independent of the viewport dimensions.
  const kinds = edgeKinds(biomes);
  const regions = biomes.regions.slice();
  const ring = biomes.envelope;
  let inner = ring;
  for (let offset = 80; ; offset = offset * 1.32 + 40) {
    const outer = ring.map((p, i) => {
      const drift = 0.028 * Math.sin(offset / 170 + i) * Math.min(1, offset / 250);
      const axis = rotate(normalize(sub(p, centre)), drift);
      return add(centre, mul(axis, dist(p, centre) + offset));
    });
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      let pieces = [[inner[i], inner[j], outer[j], outer[i]]];
      for (const strip of strips) pieces = pieces.flatMap(p => cutStrip(p, strip));
      for (const poly of pieces) regions.push({kind: kinds[i], poly});
    }
    if (offset >= reach) break;
    inner = outer;
  }

  // These short-lived edges use the usual road painter. They are never
  // added to the graph used by the router or bridge checks.
  const roads = {nodes: [], edges: []};
  for (const road of countryside.roads) {
    const tip = road.path.at(-1), id = roads.nodes.length;
    roads.nodes.push({...tip, id}, {...outward(tip), id: id + 1});
    roads.edges.push({a: id, b: id + 1, kind: road.kind,
      path: projection?.line([tip,outward(tip)])});
  }
  const detail = Math.max(1, Math.ceil(Math.sqrt((right-left)*(bottom-top)) / 3600));
  return { coast, roads, biomes: {
    ...biomes, bounds, detail, envelope: frame, regions, corridors,
  }};
}
