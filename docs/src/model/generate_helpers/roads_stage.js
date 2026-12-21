// docs/src/model/generate_helpers/roads_stage.js
//
// Primary road intents and secondary road generation.

import { closestPointOnPolyline } from "../../geom/poly.js";
import { clamp, lerp, dist } from "../../geom/primitives.js";

export function buildPrimaryRoadIntents(
  anchors
) {
  const intents = [
    {
      intentId: "gate_plaza",
      from: "gate",
      to: "plaza",
    },
    {
      intentId: "plaza_citadel",
      from: "plaza",
      to: "citadel",
    },
  ];

  if (anchors.docks != null) {
    intents.push({
      intentId: "plaza_docks",
      from: "plaza",
      to: "docks",
    });
  }

  return intents;
}

export function generateSecondaryRoads(rng, gates, ring1, ring2) {
  const secondary = [];
  if (!gates || !gates.length || !ring1 || !ring2) return secondary;

  const ring1Snaps = [];
  const ring2Snaps = [];

  for (const g of gates) {
    const a = closestPointOnPolyline(g, ring1);
    const b = closestPointOnPolyline(a, ring2);

    ring1Snaps.push(a);
    ring2Snaps.push(b);

    secondary.push([g, a]); // gate -> ring1
    secondary.push([a, b]); // ring1 -> ring2
  }

  const linkCount = clamp(Math.floor(gates.length / 2), 2, 3);
  const used = new Set();

  let guard = 0;
  while (used.size < linkCount && guard++ < 2000) {
    const i = Math.floor(rng() * ring2Snaps.length);
    const step = Math.max(1, Math.floor(lerp(2, Math.max(3, ring2Snaps.length - 1), rng())));
    const j = (i + step) % ring2Snaps.length;

    const key = i < j ? `${i}:${j}` : `${j}:${i}`;
    if (used.has(key)) continue;

    if (dist(ring2Snaps[i], ring2Snaps[j]) < 20) continue;

    used.add(key);
    secondary.push([ring2Snaps[i], ring2Snaps[j]]);
  }

  return secondary;
}
