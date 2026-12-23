// Milestone 5.4. Main Road and Primary Gate selection.

import {
  newTownFrontage,
} from "../wards/new_town_frontage.js";

import {
  dijkstraRoute,
} from "./shortest_path.js";

import {
  buildBlockedEdgeSet,
  buildRoadWaterIndex,
} from "./blocked_edges.js";

import {
  segIntersect,
} from "../../geom/poly.js";

import {
  buildRoutingCostInputs,
} from "../roads/routing_cost_inputs.js";

// Calculate the shortest mesh distance from
// any vertex belonging to the Citadel ward.

export function citadelDistances(state) {
  const {
    graph,
    cityMesh,
    vorGraph,
  } = state.routingMesh;

  const c = vorGraph.cells.find(
    cell =>
      cell.wardId === state.coreSet.citadelWardId
  );

  if (!c) {
    throw Error(
      "[118] Citadel ward has no mesh face"
    );
  }

  const distance =
    Array(graph.nodes.length).fill(Infinity);

  const queue =
    cityMesh.faces[c.id].vertexIds.slice();

  for (const id of queue) {
    distance[id] = 0;
  }

  for (const u of queue) {
    for (const { edgeId, to } of graph.adj[u]) {
      if (
        graph.edges[edgeId].disabled ||
        distance[to] !== Infinity
      ) continue;

      distance[to] = distance[u] + 1;

      queue.push(to);
    }
  }

  return distance;
}

// Shared road cost calculation.

export function roadCosts(ctx) {
  const inputs = buildRoutingCostInputs(ctx);

  const { graph } = ctx.state.routingMesh;

  function weight(id, u, v) {
    const e = graph.edges[id];

    if (!e || e.disabled) {
      return Infinity;
    }

    return e.length * (
      (
        inputs.vertexPenalty(u) +
        inputs.vertexPenalty(v)
      ) / 2
    );
  }

  return { inputs, weight };
}

// Stage 118.
// Resolve the Primary Gate before Stage 120.

export function planMainRoad({ ctx }) {
  const s = ctx.state;

  const {
    graph,
    waterAudit,
  } = s.routingMesh;

  const plan = s.gatePlan;

  const {
    gates,
    rim,
  } = plan;

  const { weight } = roadCosts(ctx);

  const wall = s.warp.wallForDraw;

  const wet = new Set(
    waterAudit.sourceVertexIds
  );

  const dock = s.waterModel.dockVertexId;

  const hard = buildBlockedEdgeSet(
    graph,
    ctx.params
  );

  const waterOnly = buildBlockedEdgeSet(
    graph,
    {
      ...ctx.params,
      roadHardAvoidWater: true,
      roadHardAvoidCitadel: false,
    }
  );

  const index = buildRoadWaterIndex(
    graph,
    wet,
    plan.plaza,
    hard,
    waterOnly,
    s.routingMesh.wardBoundaries.components.length
  );

  const blocked = new Set([
    ...plan.exterior,
    ...index.dryBlocked,
  ]);

  const dockBlocked = new Set(
    index.dryBlocked
  );

  const gateEdges = new Set(
    gates.map(g => g.edgeId)
  );

  // Exclude water crossings and invalid wall crossings.

  for (const e of graph.edges) {
    if (wet.has(e.a) || wet.has(e.b)) {
      blocked.add(e.id);
    }

    if (
      graph.edgeCells[e.id].length !== 2 ||

      (
        plan.crossings.has(e.id) &&
        !gateEdges.has(e.id)
      ) ||

      [e.a, e.b].some(
        v => wet.has(v) && v !== dock
      )
    ) {
      dockBlocked.add(e.id);
    }

    if (
      gateEdges.has(e.id) ||
      plan.exterior.has(e.id)
    ) continue;

    if (
      wall.some((p, i) =>
        segIntersect(
          graph.nodes[e.a],
          graph.nodes[e.b],
          p,
          wall[(i + 1) % wall.length]
        )
      )
    ) {
      blocked.add(e.id);
      dockBlocked.add(e.id);
    }
  }

  // Calculate the original exterior routes.

  const routes = gates.map(
    gate => dijkstraRoute({
      graph,

      startNode: gate.outerId,

      goalNode: gate.exitVertexId,

      blockedEdgeIds: blocked,

      weightFn: (edge, u, v) =>
        rim.has(v) && v !== gate.exitVertexId
          ? Infinity
          : weight(edge, u, v),
    })
  );

  const dockRoute =
    dock == null
      ? null
      : dijkstraRoute({
          graph,
          startNode: plan.plaza,
          goalNode: dock,
          blockedEdgeIds: dockBlocked,
          weightFn: weight,
        });

  if (
    routes.some(r => !r) ||
    (dock != null && !dockRoute)
  ) {
    throw Error(
      "[118] A gate or dock has no valid route"
    );
  }

  // Remove gates that are too close to the Citadel.

  const distances = citadelDistances(s);

  const preferred =
    ctx.params.growth?.plan?.primaryGateId ??
    gates.indexOf(plan.primary);

  const candidates = [...gates.keys()]
    .filter(id => {
      const d = distances[gates[id].innerId];

      return Number.isFinite(d) && d >= 2;
    })
    .sort(
      (a, b) =>
        Number(b === preferred) -
        Number(a === preferred) ||
        a - b
    );

  // Try the preferred gate first.

  for (const id of candidates) {
    const gate = gates[id];

    const direct = routes[id];

    const others = routes.filter(
      (_, i) => i !== id
    );

    if (dockRoute) others.push(dockRoute);

    const fits = edges =>
      newTownFrontage(s, edges, others);

    const route = fits(direct.edgeIds)
      ? direct
      : routeMainRoad(
          s,
          direct,
          blocked,
          weight,
          fits
        );

    if (!route) continue;

    plan.primary = gate;

    routes[id] = route;

    plan.mainRoad = {
      gateId: id,

      routes,

      blocked,

      dockRoute,

      dockBlocked,

      index,

      citadelSteps:
        distances[gate.innerId],

      rerouted:
        route !== direct,
    };

    return;
  }

  throw Error(
    "[118] No primary gate satisfies citadel separation and New Town frontage"
  );
}

// Search for an alternative route with
// the same gate and boundary exit.

function routeMainRoad(
  state,
  original,
  blocked,
  weight,
  fits
) {
  const { graph } = state.routingMesh;

  const { rim } = state.gatePlan;

  const start = original.nodePath[0];

  const goal = original.nodePath.at(-1);

  // Build the available road network.

  const steps = graph.adj.map(
    (list, u) =>
      list.filter(({ edgeId, to }) =>
        !blocked.has(edgeId) &&
        !graph.edges[edgeId].disabled &&
        (!rim.has(to) || to === goal) &&
        (!rim.has(u) || u === goal)
      ).map(({ edgeId, to }) => ({
        edgeId,
        to,
        cost: weight(edgeId, u, to),
      }))
  );

  // Calculate the minimum remaining cost
  // from each vertex to the boundary exit.

  const remaining =
    Array(steps.length).fill(Infinity);

  remaining[goal] = 0;

  const pending = new Set([goal]);

  while (pending.size) {
    let u = null;

    for (const v of pending) {
      if (
        u === null ||
        remaining[v] < remaining[u]
      ) {
        u = v;
      }
    }

    pending.delete(u);

    for (const { to, cost } of steps[u]) {
      const d = remaining[u] + cost;

      if (d < remaining[to]) {
        remaining[to] = d;
        pending.add(to);
      }
    }
  }

  // Reject branches that cannot reach the exit
  // without revisiting an existing vertex.

  function canFinish(path) {
    const used = new Set(path);

    const todo = [path.at(-1)];

    for (const u of todo) {
      for (const { to } of steps[u]) {
        if (to === goal) return true;

        if (!used.has(to)) {
          used.add(to);
          todo.push(to);
        }
      }
    }

    return false;
  }

  // Search for the lowest-cost valid route.

  let order = 0;

  const queue = [{
    nodePath: [start],
    edgeIds: [],
    cost: 0,
    bound: remaining[start],
    order,
  }];

  // Limit the search before trying another gate.

  const searchLimit = 2 * graph.edges.length;

  while (queue.length && order < searchLimit) {
    queue.sort(
      (a, b) =>
        b.bound - a.bound ||
        b.order - a.order
    );

    const path = queue.pop();

    const u = path.nodePath.at(-1);

    if (u === goal) {
      if (fits(path.edgeIds)) {
        return {
          nodePath: path.nodePath,
          edgeIds: path.edgeIds,
        };
      }

      continue;
    }

    for (const first of steps[u]) {
      if (path.nodePath.includes(first.to)) {
        continue;
      }

      const nodePath = path.nodePath.slice();

      const edgeIds = path.edgeIds.slice();

      let cost = path.cost;

      let next = first;

      while (
        next &&
        !nodePath.includes(next.to)
      ) {
        const prev = nodePath.at(-1);

        const v = next.to;

        cost += next.cost;

        nodePath.push(v);

        edgeIds.push(next.edgeId);

        if (
          v === goal ||
          steps[v].length !== 2
        ) {
          if (
            v === goal ||
            canFinish(nodePath)
          ) {
            queue.push({
              nodePath,
              edgeIds,
              cost,

              bound:
                cost + remaining[v],

              order: ++order,
            });
          }

          break;
        }

        next = steps[v].find(
          step => step.to !== prev
        );
      }
    }
  }

  return null;
}
