// Stage 151. Count steps on the protected ward network inside the curtain.
// Subdividing a street or adding outer wards cannot create an inner junction.
import {distance} from "../terrain/natural_clearance.js";

export function buildGateDistance(base, citadelWardId, inside) {
  const inner = base.cells.filter(c => c.kind === "inner");
  const citadel = inner.find(c => c.wardId === citadelWardId);
  if (!citadel) throw Error("[naturalGate] Missing inner Citadel ward");

  const neighbours = new Map();
  for (const cell of inner) for (const {nodeIds} of cell.rings) {
    for (let i = 0; i < nodeIds.length; i++) {
      const a = nodeIds[i], b = nodeIds[(i + 1) % nodeIds.length];
      if (!neighbours.has(a)) neighbours.set(a, new Set());
      if (!neighbours.has(b)) neighbours.set(b, new Set());
      neighbours.get(a).add(b);
      neighbours.get(b).add(a);
    }
  }
  const nodes = base.nodes;
  const links = new Map();
  for (const [id, next] of neighbours) {
    if (next.size >= 3 && inside.has(nodes[id], true)) links.set(id, new Set());
  }
  // Follow each chain between junctions. A degree-two vertex only
  // describes its shape. Do not use a path that leaves the curtain.
  for (const [start, targets] of links) {
    for (const first of neighbours.get(start)) {
      let a = start, b = first;
      while (inside.inside(nodes[a], nodes[b])) {
        if (links.has(b)) {
          if (b !== start) targets.add(b);
          break;
        }
        const next = neighbours.get(b);
        if (next.size !== 2) break;
        const [u, v] = next;
        [a, b] = [b, u === a ? v : u];
      }
    }
  }

  const sources = new Set(citadel.rings.flatMap(r => r.nodeIds));
  const queue = [...links.keys()].filter(id => sources.has(id));
  if (!queue.length) throw Error("[naturalGate] Missing Citadel junctions");
  const steps = new Map(queue.map(id => [id, 0]));
  for (const id of queue) for (const next of links.get(id)) {
    if (steps.has(next)) continue;
    steps.set(next, steps.get(id) + 1);
    queue.push(next);
  }

  function nearest(p) {
    let best = null;
    for (const id of links.keys()) {
      const gap = distance(p, nodes[id]);
      const count = steps.get(id) ?? null;
      if (!best || gap < best.gap - 1e-6 ||
          (Math.abs(gap - best.gap) <= 1e-6 &&
           ((count ?? -1) < (best.steps ?? -1) ||
            (count === best.steps && id < best.nodeId)))) {
        best = {nodeId:id, gap, steps:count};
      }
    }
    return best;
  }
  return (station, approach) => {
    const curtain = nearest(station), inner = nearest(approach);
    const count = curtain.steps == null || inner.steps == null
      ? null : Math.min(curtain.steps, inner.steps);
    return {citadelWardId, curtain, inner, steps:count, ok:count != null && count >= 2};
  };
}
