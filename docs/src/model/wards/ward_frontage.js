import { segmentIntersection } from "../../geom/intersections.js";
import { areaQuery, distance, mix } from "../terrain/natural_clearance.js";

const EPS = 1e-6;

// Follow the stored direction of each segment. Gate routes use connector IDs.
export function frontage(ward, segments, connectorIds = [], record) {
  const polygons = ward.dryPolygons ?? ward.polygons;
  const query = areaQuery(polygons);
  const banks = polygons.flatMap(p => [p.outer, ...p.holes].flatMap(r =>
    r.map((a, i) => [a, r[(i + 1) % r.length]])
  ));
  const spans = new Map();
  let total = 0, best = 0, side = 0;
  for (const [index, [a, b]] of segments.entries()) {
    const L = distance(a, b);
    if (L < EPS) continue;
    const dx = b.x - a.x, dy = b.y - a.y, cuts = [0, 1];
    for (const [c, d] of banks) {
      const hit = segmentIntersection(a, b, c, d);
      if (hit.type === "proper" || hit.type === "touch") cuts.push(hit.t);
      if (hit.type === "collinear") for (const p of [c, d]) {
        const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (L * L);
        if (t > 0 && t < 1) cuts.push(t);
      }
    }
    cuts.sort((x, y) => x - y);
    let covered = 0;
    for (let i = 1; i < cuts.length; i++) {
      const t0 = cuts[i - 1], t1 = cuts[i];
      if (t1 <= t0 || !query.has(mix(a, b, (t0 + t1) / 2), true)) continue;
      const length = (t1 - t0) * L;
      covered += length;
      record?.(index, t0, t1, length);
    }
    total += covered;
    const cross = dx * (ward.site.y - a.y) - dy * (ward.site.x - a.x);
    const id = connectorIds[index];
    if (id != null) {
      const span = spans.get(id) ?? { length: 0, moment: 0 };
      span.length += covered;
      span.moment += covered * cross / L;
      spans.set(id, span);
    } else if (covered > best) {
      best = covered;
      side = Math.abs(cross) < EPS ? 0 : Math.sign(cross);
    }
  }
  for (const span of spans.values()) if (span.length > best) {
    best = span.length;
    side = Math.abs(span.moment) < EPS ? 0 : Math.sign(span.moment);
  }
  return { length: total, side };
}

// Each final split edge occurs once, even if several routes share it.
export function urbanStreets(graph) {
  const edges = graph.edges.filter(e =>
    !e.kinds.includes("bridge") && !e.kinds.includes("country")
  );
  const segments = edges.map(e => [graph.nodes[e.a], graph.nodes[e.b]]);
  return { edges, segments };
}

export function streetFacts(ward, streets) {
  const intervals = [];
  const result = frontage(ward, streets.segments, [], (i, t0, t1, length) => {
    intervals.push({ edgeId: streets.edges[i].id, t0, t1, length });
  });
  return { streetFrontage: result.length, streetIntervals: intervals };
}
