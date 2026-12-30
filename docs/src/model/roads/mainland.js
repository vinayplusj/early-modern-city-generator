import {NECK} from "../terrain/coast_shapes.js";
import {worldFrame} from "../terrain/world_water.js";
import {areaQuery, distance} from "../terrain/natural_clearance.js";

const EPS = 1e-6;
const mainlandV = NECK - 480;
const shoulderV = NECK + 70;
const fail = message => { throw Error("[naturalMap] " + message); };

// A shortest path over visible candidates. Equal distances keep input order.
function connect(start, goal, candidates, clear) {
  if (clear(start, goal)) return [start, goal];
  const points = [start, goal, ...candidates];
  const cost = points.map(() => Infinity), prev = [], done = new Set();
  cost[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < points.length; i++) {
      if (!done.has(i) && Number.isFinite(cost[i]) &&
          (u < 0 || cost[i] < cost[u])) u = i;
    }
    if (u < 0) return null;
    if (u === 1) {
      const path = [goal];
      while (u !== 0) {
        u = prev[u];
        path.push(points[u]);
      }
      return path.reverse();
    }
    done.add(u);
    for (let i = 1; i < points.length; i++) {
      if (done.has(i)) continue;
      const d = distance(points[u], points[i]);
      if (d > EPS && cost[u] + d < cost[i] && clear(points[u], points[i])) {
        cost[i] = cost[u] + d;
        prev[i] = u;
      }
    }
  }
}

// Reserve this corridor before any ordinary rural route is placed.
export function mainlandRoad(plan, partition, land, city, water, extent, halfWidth) {
  const {spec} = partition.worldWater;
  if (spec.coastShape !== "tied_island") return null;
  const {point, local} = worldFrame(spec);
  const dry = (a, b) => extent.inside(a, b, halfWidth) &&
    water.outside(a, b, halfWidth);
  const clear = (a, b) => land.query.inside(a, b, halfWidth) &&
    city.outside(a, b) && dry(a, b);
  const goal = point(0, shoulderV);
  const axis = [goal, point(0, NECK), point(0, mainlandV)];
  if (!axis.slice(1).every((b, i) => dry(axis[i], b) && city.outside(axis[i], b)) ||
      !dry(point(-110, mainlandV), point(110, mainlandV))) {
    fail("No dry mainland corridor");
  }

  const candidates = [];
  for (const p of partition.envelope) {
    const {u, v} = local(p);
    const k = 1 + 6 / Math.hypot(u, v);
    const q = point(k * u, k * v);
    if (k * v > shoulderV && clear(q, q)) candidates.push(q);
  }
  const exits = [...plan.exits].sort((a, b) =>
    Number(b.gateId === plan.primaryExit.gateId) - Number(a.gateId === plan.primaryExit.gateId) ||
    distance(a.point, goal) - distance(b.point, goal) || a.gateId - b.gateId);
  for (const exit of exits) {
    const r = plan.roads.find(r => r.intentId === "gate_" + exit.gateId + "_exit");
    const a = exit.point, p = r?.polyline.at(-2);
    if (!p || distance(a, p) < EPS) continue;
    const L = distance(a, p);
    const tangent = {x: (a.x - p.x) / L, y: (a.y - p.y) / L};
    const b = {x: a.x + 2 * tangent.x, y: a.y + 2 * tangent.y};
    if (local(b).v <= shoulderV || !city.outside(a, b, 0, true) ||
        !land.query.inside(a, b, halfWidth) || !dry(a, b)) continue;
    const tail = connect(b, goal, candidates, clear);
    if (!tail) continue;
    return {
      id: 0, exitNodeId: exit.nodeId, gateIds: [], bridgeIds: [],
      primaryGateId: exit.gateId, initialTangent: tangent, halfWidth,
      points: [a, ...tail, ...axis.slice(1)]
    };
  }
  fail("No gate reaches the isthmus");
}

// Validate the final split route, including the plaza leg in reverse order.
export function mainlandLink(map, graph, primary, country) {
  const {spec} = map.worldWater;
  const marked = map.countryside.roads.filter(r => r.primaryGateId != null);
  const tied = spec.coastShape === "tied_island";
  if (marked.length !== Number(tied)) fail("Mainland road count");
  if (!tied) return null;
  const road = marked[0], id = road.primaryGateId;
  const name = "gate_" + id + "_";
  const inward = primary.find(r => r.intentId ===
    (id === map.primaryGate.gateId ? "gate_plaza" : name + "plaza"));
  const outward = primary.find(r => r.intentId === name + "exit");
  const tail = country.find(r => r.id === road.id);
  if (!inward || !outward || !tail || !road.gateIds.includes(id) ||
      inward.nodeIds[0] !== outward.nodeIds[0] ||
      outward.nodeIds.at(-1) !== tail.nodeIds[0]) fail("Detached mainland road");
  const nodeIds = [...inward.nodeIds].reverse().concat(
    outward.nodeIds.slice(1), tail.nodeIds.slice(1));
  const edgeIds = [...inward.edgeIds].reverse().concat(outward.edgeIds, tail.edgeIds);
  if (new Set(nodeIds).size !== nodeIds.length || !edgeIds.every((edgeId, i) =>
      graph.adj[nodeIds[i]].some(s => s.edgeId === edgeId && s.to === nodeIds[i+1]))) {
    fail("Broken mainland walk");
  }
  const {local, point} = worldFrame(spec);
  const nodes = tail.nodeIds.map(i => graph.nodes[i]);
  const path = nodes.map(local);
  const end = path.at(-1);
  if (Math.abs(end.u) > EPS || Math.abs(end.v - mainlandV) > EPS ||
      !map.coastAudit?.isthmus) fail("Mainland endpoint");
  const levels = map.coastAudit.isthmus.levels;
  const dry = areaQuery(map.dryLandscape);
  for (let i = 1; i < nodes.length; i++) {
    if (!dry.inside(nodes[i-1], nodes[i], road.halfWidth)) fail("Wet mainland road");
  }
  if (!dry.inside(point(-110, mainlandV), point(110, mainlandV), road.halfWidth)) {
    fail("Mainland is too narrow");
  }
  for (const level of levels) {
    let hits = 0;
    for (let i = 1; i < path.length; i++) {
      const a = path[i-1], b = path[i];
      if ((a.v > level) === (b.v > level)) continue;
      const u = a.u + (b.u - a.u) * (level - a.v) / (b.v - a.v);
      if (b.v >= a.v || Math.abs(u) > EPS) fail("Wrong isthmus crossing");
      hits++;
    }
    if (hits !== 1) fail("Missing or repeated isthmus crossing");
  }
  return {kind: "primary", gateId: id, countryId: road.id, nodeIds, edgeIds,
    levels: [...levels], mainlandV};
}
