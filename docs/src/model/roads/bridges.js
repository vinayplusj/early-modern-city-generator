// A bridge is a transverse road, not permission to travel along a water edge.
// All coordinates are in model units. CityMesh and primary routes stay fixed.
import { add, dist, mul, normalize, perp, sub } from "../../geom/primitives.js";
import { pointInPoly, segIntersect } from "../../geom/poly.js";
import { withinDistance } from "../water_on_mesh/fortress_clearance.js";

const HALF_SPAN = 11;
const WIDTH = 6;
const midpoint = (a, b) => mul(add(a, b), 0.5);
const dot = (a, b) => a.x * b.x + a.y * b.y;
const point = ({x, y}) => ({x, y});

function segment(a, b, radius = 0) {
  return { a, b, radius, left: Math.min(a.x, b.x), right: Math.max(a.x, b.x),
    top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) };
}

function clear(a, b, barriers, pad = 0, joint = null) {
  const x0 = Math.min(a.x, b.x) - pad, x1 = Math.max(a.x, b.x) + pad;
  const y0 = Math.min(a.y, b.y) - pad, y1 = Math.max(a.y, b.y) + pad;
  for (const e of barriers) {
    if (e.left - e.radius > x1 || e.right + e.radius < x0 ||
        e.top - e.radius > y1 || e.bottom + e.radius < y0) continue;
    if (joint === e.a || joint === e.b) {
      // Allow a junction but reject a new line that doubles back along a road.
      const other = e.a === joint ? e.b : e.a;
      if (dot(normalize(sub(other, joint)), normalize(sub(a, joint))) > 0.96) return false;
      continue;
    }
    if (withinDistance(a, b, e.a, e.b, e.radius + pad)) return false;
  }
  return true;
}

function obstacles(m) {
  const { graph, vorGraph, wardBoundaries: banks } = m.mesh;
  const w = m.water, wet = new Set(w.mesh.waterEdgeIds);
  const coast = new Set(w.shorelineEdgeIds);
  const water = [], rim = [], walls = [], roads = [];
  const exits = new Map(), wetNodes = new Set();
  const protectedLoops = [m.wall, m.wallCurtain, m.ditchOuter, ...m.ravelins];
  for (const loop of protectedLoops) {
    loop.forEach((p, i) => walls.push(segment(p, loop[(i + 1) % loop.length])));
  }
  for (const e of graph.edges) {
    const a = graph.nodes[e.a], b = graph.nodes[e.b];
    if (wet.has(e.id)) {
      const radius = coast.has(e.id) ? 11 : 6;
      water.push({ ...segment(a, b, radius), edgeId: e.id });
      wetNodes.add(e.a);
      wetNodes.add(e.b);
    }
    const faces = graph.edgeCells[e.id];
    if (faces.length !== 1) continue;
    rim.push(segment(a, b));
    const component = banks.wards[vorGraph.cells[faces[0]].wardId].componentId;
    exits.set(a.id, { ...a, component });
    exits.set(b.id, { ...b, component });
  }
  const pins = [w.dockVertexId, w.junctionVertexId, w.mouthVertexId,
    w.riverVertexIds[0], w.riverVertexIds.at(-1), w.tributary?.vertexIds[0]]
    .filter(Number.isInteger).map(v => graph.nodes[v]);
  function insideFort(p) {
    return protectedLoops.some(loop => pointInPoly(p, loop));
  }
  const safeExits = [...exits.values()].filter(p =>
    !wetNodes.has(p.id) && clear(p, p, water, 3));
  for (const e of m.roadGraph.edges) {
    roads.push(segment(m.roadGraph.nodes[e.a - 1], m.roadGraph.nodes[e.b - 1]));
  }
  return { water, walls, roads, rim, pins, insideFort, exits: safeExits };
}

// Find deck centres on existing river edges. The two abutments must be in
// different wards and clear of the visible water and the fortifications.
function crossings(m, obs) {
  const { graph, wardBoundaries: banks } = m.mesh;
  const moat = new Set(m.water.moatEdgeIds);
  const sites = [];
  for (const {edgeId, wardIds} of banks.riverSegments) {
    const e = graph.edges[edgeId];
    if (moat.has(edgeId) || e.length < WIDTH) continue;
    const a = graph.nodes[e.a], b = graph.nodes[e.b];
    const centre = midpoint(a, b);
    const axis = mul(normalize(perp(sub(b, a))), HALF_SPAN);
    let p = sub(centre, axis), q = add(centre, axis);
    const [i, j] = wardIds;
    if (!pointInPoly(p, m.wards[i].poly)) [p, q] = [q, p];
    if (!pointInPoly(p, m.wards[i].poly) || !pointInPoly(q, m.wards[j].poly)) continue;
    if (obs.pins.some(v => dist(centre, v) < 24) || obs.insideFort(centre) ||
        !clear(p, q, obs.walls, 5) || !clear(p, q, obs.rim, 6) ||
        !clear(p, p, obs.water, 2) || !clear(q, q, obs.water, 2) ||
        !clear(p, q, obs.roads, 5)) continue;
    if (obs.water.some(s => s.edgeId !== edgeId && segIntersect(p, q, s.a, s.b))) continue;
    sites.push({edgeId, centre, ends: [
      {p, wardId: i, component: banks.wards[i].componentId},
      {p: q, wardId: j, component: banks.wards[j].componentId},
    ]});
  }
  return sites;
}

// A road can reach the boundary at its last vertex but cannot run along it.
function visible(p, goal, obs, exit) {
  if (!clear(p, goal, obs.water, 1.5) || !clear(p, goal, obs.walls, 2) ||
      !clear(p, goal, obs.roads, 0, exit ? null : goal)) return false;
  for (const r of obs.rim) {
    if (exit && (r.a.id === goal.id || r.b.id === goal.id)) continue;
    if (segIntersect(p, goal, r.a, r.b)) return false;
  }
  return true;
}

function connection(landing, centre, goals, obs, exit) {
  const direction = normalize(sub(landing, centre));
  const ranked = [];
  for (const goal of goals) {
    const length = dist(landing, goal);
    if (length < 5) continue;
    const forward = dot(direction, sub(goal, landing)) / length;
    if (forward < 0.1) continue;
    const score = length + 45 * (1 - forward) + (exit ? 2 * Math.max(0, 55 - length) : 0);
    ranked.push({score, goal});
  }
  ranked.sort((a,b) => a.score - b.score || a.goal.id - b.goal.id);
  return ranked.find(x => visible(landing, x.goal, obs, exit));
}

function choose(sites, obs, starts, connected, bridges) {
  let best = null;
  for (const site of sites) {
    const { ends, centre, edgeId } = site;
    const from = ends.find(e => connected.has(e.component));
    const to = ends.find(e => !connected.has(e.component));
    if (!from || !to || bridges.some(b => dist(b.centre, centre) < 48)) continue;
    if (bridges.length && !clear(from.p, to.p, obs.roads, 5)) continue;
    const link = connection(from.p, centre, starts, obs, false);
    if (!link) continue;
    const exit = connection(to.p, centre, obs.exits.filter(e => e.component === to.component), obs, true);
    if (!exit) continue;
    const score = link.score + 0.55 * exit.score;
    if (!best || score < best.score || (score === best.score && edgeId < best.edgeId)) {
      best = { edgeId, centre, from, to, link, exit, score };
    }
  }
  return best;
}

// Keep the transport layer distinct from face ownership and dry adjacency.
export function reserveBridgeSites({ctx}) {
  const s=ctx.state;
  const layer=s.routingMesh.cityMesh.transport={candidates:[],bridges:[]};
  if (!ctx.site.bridges || !s.waterModel.riverEdgeIds.length) return;
  const m={mesh:s.routingMesh,wards:s.wards.wardsWithRoles,water:s.waterModel,
    wall:s.warp.wallForDraw,wallCurtain:s.warp.wallCurtainForDraw,
    ditchOuter:s.moatworks.ditchOuter,ravelins:[],roadGraph:{edges:[],nodes:[]}};
  layer.candidates=crossings(m,obstacles(m));
}

export function buildBridgeNetwork(m) {
  const banks = m.mesh.wardBoundaries;
  const home = banks.wards[m.coreSet.citadelWardId].componentId;
  const connected = new Set([home]);
  const bridges = [], approaches = [];
  const nodes = m.roadGraph.nodes.slice(), edges = m.roadGraph.edges.slice();
  const finish = () => ({
    bridges, approaches,
    roadGraph: { ...m.roadGraph, nodes, edges },
    audit: { ok: connected.size === banks.components.length, home,
      connected: [...connected], expected: banks.components.length - 1, built: bridges.length },
  });
  if (banks.components.length === 1) return finish();
  const obs = obstacles(m);
  const reserved=m.mesh.cityMesh.transport?.candidates;
  const available=reserved && new Set(reserved.map(s=>s.edgeId));
  const sites = crossings(m, obs).filter(s=>!available || available.has(s.edgeId));
  const starts = nodes.filter(p => p.kind === "junction" &&
    !obs.insideFort(p) && clear(p, p, obs.water, 1.5) && clear(p, p, obs.walls, 2));
  function node(p, kind) {
    const n = {id: nodes.length + 1, x: p.x, y: p.y, kind};
    nodes.push(n);
    return n;
  }
  function connect(a, b, kind, bridgeId) {
    edges.push({a: a.id, b: b.id, kind, width: kind === "bridge" ? WIDTH : 2, bridgeId});
    obs.roads.push(segment(a, b, kind === "bridge" ? WIDTH / 2 : 0));
  }
  while (connected.size < banks.components.length) {
    const selected = choose(sites, obs, starts, connected, bridges);
    if (!selected) break;
    const {edgeId, centre, from, to, link, exit} = selected;
    const id = bridges.length;
    const start = link.goal, near = node(from.p, "abutment"), far = node(to.p, "abutment");
    const junction = node(midpoint(far, exit.goal), "junction");
    const end = node(exit.goal, "bridge_exit");
    connect(start, near, "secondary", id);
    connect(near, far, "bridge", id);
    connect(far, junction, "secondary", id);
    connect(junction, end, "secondary", id);
    starts.push(junction);
    approaches.push([point(start), point(near)], [point(far), point(junction), point(end)]);
    bridges.push({
      id, riverEdgeId: edgeId, centre, width: WIDTH,
      wardIds: [from.wardId, to.wardId], componentIds: [from.component, to.component],
      deck: [point(near), point(far)], deckNodeIds: [near.id, far.id],
      roadNodeIds: [start.id, near.id, far.id, junction.id, end.id],
      exitVertexId: exit.goal.id,
    });
    connected.add(to.component);
  }
  return finish();
}
