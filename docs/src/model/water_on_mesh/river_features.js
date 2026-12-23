// Extend an already routed river using only existing CityMesh edges.
import { pointSegmentDistance } from "../../geom/poly.js";
import { dist } from "../../geom/primitives.js";
import { dijkstraRoute } from "../routing/shortest_path.js";
import { assert } from "../util/assert.js";
import { indexWaterEdges } from "./build.js";

const point = ({ x, y }) => ({ x, y });

function protectedVertices(state) {
  const { gates, approaches, plaza } = state.gatePlan;
  const { nodes } = state.routingMesh.graph;
  const reserved = new Set([plaza]);
  for (const g of gates) {
    reserved.add(g.innerId);
    reserved.add(g.outerId);
    reserved.add(g.exitVertexId);
  }
  for (const path of approaches) {
    for (const p of path) if (nodes[p.id] === p) reserved.add(p.id);
  }
  return reserved;
}

// The outlet is an existing rim vertex. Follow the rim in both directions,
// stopping before a gate exit or the other end of the river.
function riverMouth(state, water, reserved) {
  const { cityMesh, graph, boundaryBinding } = state.routingMesh;
  const { nodes } = graph;
  const rim = boundaryBinding.halfEdgeIds.map(id => cityMesh.halfEdges[id]);
  const exits = state.gatePlan.gates.map(gate => nodes[gate.exitVertexId]);
  const at = i => rim[(i + rim.length) % rim.length];
  const target = rim.reduce((d, h) => d + graph.edges[h.edgeId].length, 0) * 0.095;
  const first = water.riverVertexIds[0], last = water.riverVertexIds.at(-1);

  function shore(outlet, clearance) {
    const start = rim.findIndex(h => h.origin === outlet);
    assert(start >= 0, "[111] Missing river outlet on the rim");
    const left = [], right = [];
    let shortest = Infinity;
    for (const direction of [-1, 1]) {
      const arm = direction === 1 ? right : left;
      let length = 0;
      for (let k = 0; k < Math.floor(rim.length / 2) && length < target; k++) {
        const h = at(direction === 1 ? start + k : start - 1 - k);
        const next = direction === 1 ? h.to : h.origin;
        if (next === first || next === last || reserved.has(next) ||
            exits.some(p => pointSegmentDistance(p, nodes[h.origin], nodes[h.to]) < clearance)) break;
        arm.push(h);
        length += graph.edges[h.edgeId].length;
      }
      shortest = Math.min(shortest, length);
    }
    return { outlet, shortest, arc: left.reverse().concat(right) };
  }

  // Leave room for road growth. Choose the opposite flow direction if
  // the seeded outlet is too close to an exit to fit a visible shoreline.
  let chosen;
  for (const clearance of [42, 15]) {
    for (const outlet of [last, first]) {
      const candidate = shore(outlet, clearance);
      if (!chosen || candidate.shortest > chosen.shortest) chosen = candidate;
      if (chosen.shortest >= target * 0.32) break;
    }
    if (chosen.shortest >= target * 0.32) break;
  }
  assert(chosen.shortest > 0, "[111] No shore clear of gate exits at either river end");
  const { outlet, arc } = chosen;
  const ids = [arc[0].origin, ...arc.map(h => h.to)];
  const curve = ids.map(id => point(nodes[id]));
  const result = {
    ...water,
    kind: "river_mouth",
    mouthVertexId: outlet,
    shorelineEdgeIds: arc.map(h => h.edgeId),
    shorelineOnMesh: curve,
    shoreline: curve,
  };
  if (outlet === first) {
    result.riverVertexIds = water.riverVertexIds.slice().reverse();
    result.riverEdgeIds = water.riverEdgeIds.slice().reverse();
    result.riverOnMesh = water.riverOnMesh.slice().reverse();
    const fit = water.riverFit;
    result.riverFit = { ...fit, entry: fit.exit, exit: fit.entry,
      entryGap: fit.exitGap, exitGap: fit.entryGap };
  }
  return result;
}

// Route only as far as the first meeting with the main river. A route
// cannot use the rim itself or touch any reserved road or dock approach.
function confluence(ctx, water, reserved, safe) {
  const { graph } = ctx.state.routingMesh;
  const { nodes, edges, adj, edgeCells } = graph;
  const rim = ctx.state.gatePlan.rim;
  const trunk = new Set(water.riverVertexIds);
  const old = ctx.params.growth?.plan.waterCorridors[1]?.points;
  const priorSource = old?.[0];
  const priorJoin = old?.at(-1);
  const source = nodes[water.riverVertexIds[0]];
  const outlet = nodes[water.riverVertexIds.at(-1)];
  const span = dist(source, outlet);
  const mainLength = water.riverEdgeIds.reduce((d, id) => d + edges[id].length, 0);
  if (water.dockVertexId != null) reserved.add(water.dockVertexId);

  const entries = [...rim].filter(id => !trunk.has(id) && !reserved.has(id) &&
    adj[id].some(step => !rim.has(step.to)));
  const pairs = [];
  let along = 0;
  for (const [i, join] of water.riverVertexIds.entries()) {
    if (i) along += edges[water.riverEdgeIds[i - 1]].length;
    if (rim.has(join) || reserved.has(join) || adj[join].length < 3) continue;
    const joinCost = priorJoin ? 3 * dist(nodes[join], priorJoin) :
      1.5 * Math.abs(along - mainLength / 2);
    for (const entry of entries) {
      const p = nodes[entry];
      const spread = Math.min(dist(p, source), dist(p, outlet));
      const entryCost = priorSource ? 3 * dist(p, priorSource) :
        2 * Math.max(0, 0.65 * span - spread);
      // Prefer an identifiable tributary over a short spur at the rim.
      const reach = dist(p, nodes[join]);
      const penalty = joinCost + entryCost + 6 * Math.max(0, span * 0.17 - reach);
      pairs.push({ entry, join, penalty, bound: penalty + reach });
    }
  }
  pairs.sort((a, b) => a.bound - b.bound || a.entry - b.entry || a.join - b.join);
  const cost = new Map();
  let best;
  for (const { entry, join, penalty, bound } of pairs) {
    if (best && bound >= best.score) break;
    const route = dijkstraRoute({
      graph,
      startNode: entry,
      goalNode: join,
      weightFn(id, from, to) {
        if (rim.has(to) || reserved.has(to) || (trunk.has(to) && to !== join) ||
            edgeCells[id].length !== 2) return Infinity;
        if (!cost.has(id)) {
          const e = edges[id];
          cost.set(id, safe(nodes[e.a], nodes[e.b]) ? e.length : Infinity);
        }
        return cost.get(id);
      },
    });
    if (!route) continue;
    const score = route.edgeIds.reduce((d, id) => d + edges[id].length, penalty);
    if (!best || score < best.score) best = { ...route, join, score };
  }
  assert(best, "[111] No tributary can reach the river without crossing protected land");
  return {
    ...water,
    kind: "confluence",
    junctionVertexId: best.join,
    tributary: {
      role: "tributary",
      vertexIds: best.nodePath,
      edgeIds: best.edgeIds,
      points: best.nodePath.map(v => point(nodes[v])),
    },
  };
}

export function completeRiver(ctx, water, safe) {
  const kind = ctx.site.water;
  if (kind !== "river_mouth" && kind !== "confluence") return water;
  const state = ctx.state;
  const reserved = protectedVertices(state);
  const result = kind === "river_mouth" ? riverMouth(state, water, reserved) :
    confluence(ctx, water, reserved, safe);
  state.waterIntent = { ...state.waterIntent, kind };
  const start = result.riverOnMesh[0], end = result.riverOnMesh.at(-1);
  const span = dist(start, end);
  state.waterIntentDerived = {
    kind,
    dir: { x: (end.x - start.x) / span, y: (end.y - start.y) / span },
  };
  return indexWaterEdges(result, ctx.params);
}
