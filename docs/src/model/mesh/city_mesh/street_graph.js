import {nodeRoadSegments} from "../../roads/active_road_graph.js";
import {mix, distance} from "../../terrain/natural_clearance.js";

const EPS = 1e-5;
function check(ok, detail) {
  if (!ok) throw Error("[streetGraph] " + detail);
}

// This graph has its own IDs. The existing road and dry mesh IDs stay valid.
export function buildStreetGraph(mesh, active, plan, mainland) {
  const trunk = new Set(mainland?.edgeIds);
  const segments = active.edges.map(e => ({
    a: active.nodes[e.a], b: active.nodes[e.b], source: "active:" + e.id,
    kind: e.kinds[0]
  }));
  for (const r of plan.intervals) {
    const e = mesh.edges[r.sourceEdgeId];
    check(e && e.kind === r.kind && r.t0 >= 0 && r.t0 < r.t1 && r.t1 <= 1,
      "Invalid interval " + r.id);
    const at = t => mix(mesh.vertices[e.a], mesh.vertices[e.b], t);
    segments.push({a: at(r.t0), b: at(r.t1), source: "secondary:" + r.id, kind: "secondary"});
  }
  const g = nodeRoadSegments(segments);
  const {nodes, edges, adj, sourcePieces} = g;
  const byFace = mesh.faces.map(() => []), byBoundary = mesh.edges.map(() => []);
  const activeNodes = [];
  function bind(old, id) {
    check(activeNodes[old] == null || activeNodes[old] === id, "Split active node");
    activeNodes[old] = id;
  }
  function trace(segment, role, ref) {
    const parts = sourcePieces[segment.source];
    check(parts?.length, "Missing " + segment.source);
    const nodeIds = [parts[0].from], edgeIds = [];
    let length = 0;
    for (const {from, to, edgeId} of parts) {
      const e = edges[edgeId];
      check(from === nodeIds.at(-1) && e.a === from && e.b === to &&
        e.sources.length === 1 && e.length > 0, "Overlap or broken " + segment.source);
      e.role = role;
      if (ref) {
        const base = mesh.edges[ref.sourceEdgeId];
        const p = mesh.vertices[base.a], q = mesh.vertices[base.b];
        const parameter = id => {
          const z = nodes[id];
          const t = ((z.x-p.x)*(q.x-p.x)+(z.y-p.y)*(q.y-p.y))/(base.length**2);
          const u = Math.max(0, Math.min(1, t));
          check(distance(z, mix(p,q,u)) <= EPS, "Off boundary " + base.id);
          return u;
        };
        const t0 = parameter(from), t1 = parameter(to);
        check((t1-t0)*(ref.t1-ref.t0) > 0, "Wrong edge direction");
        const faceIds = base.halfEdges.map(h => mesh.halfEdges[h].face);
        e.boundary = {sourceEdgeId: base.id, t0, t1, kind: base.kind, faceIds};
        byBoundary[base.id].push(edgeId);
        for (const id of faceIds) byFace[id].push(edgeId);
      }
      length += e.length;
      nodeIds.push(to);
      edgeIds.push(edgeId);
    }
    check(distance(nodes[nodeIds[0]], segment.a) <= EPS &&
      distance(nodes[nodeIds.at(-1)], segment.b) <= EPS &&
      Math.abs(length - distance(segment.a,segment.b)) <= EPS, "Lost source length");
    return {nodeIds, edgeIds, length};
  }
  const activePaths = active.edges.map(e => {
    const role = e.kinds.includes("country") && !trunk.has(e.id) ? "country" : "primary";
    const path = trace(segments[e.id], role, e.boundary);
    bind(e.a, path.nodeIds[0]);
    bind(e.b, path.nodeIds.at(-1));
    if (e.kinds.includes("bridge")) check(path.edgeIds.length === 1, "Deck split inland");
    for (const i of path.edgeIds) edges[i].activeEdgeId = e.id;
    return path;
  });
  const secondaryPaths = plan.intervals.map(r => {
    const path = trace(segments[active.edges.length + r.id], "secondary", r);
    check(Math.abs(path.length - r.length) <= EPS, "Wrong secondary length");
    for (const id of path.edgeIds) edges[id].intervalId = r.id;
    return {intervalId:r.id, sourceEdgeId:r.sourceEdgeId, ...path};
  });
  for (const base of mesh.edges) {
    const spans = byBoundary[base.id].map(id => edges[id].boundary)
      .map(r => [Math.min(r.t0,r.t1), Math.max(r.t0,r.t1)]).sort((a,b) => a[0]-b[0]);
    let end = 0;
    for (const [a,b] of spans) {
      check(Math.abs(a-end)*base.length <= EPS, "Gap or overlap on " + base.id);
      end = b;
    }
    check(spans.length && Math.abs(end-1)*base.length <= EPS, "Short edge " + base.id);
  }
  // Preserve travel direction when moving a route into the new ID space.
  function liftRoute(route) {
    if (!route) return null;
    const nodeIds = [activeNodes[route.nodeIds[0]]], edgeIds = [];
    for (const [i, id] of route.edgeIds.entries()) {
      const path = activePaths[id];
      const flip = active.edges[id].b === route.nodeIds[i];
      const ns = flip ? [...path.nodeIds].reverse() : path.nodeIds;
      const es = flip ? [...path.edgeIds].reverse() : path.edgeIds;
      check(nodeIds.at(-1) === ns[0] && ns.at(-1) === activeNodes[route.nodeIds[i+1]],
        "Detached route " + id);
      nodeIds.push(...ns.slice(1));
      edgeIds.push(...es);
    }
    check(edgeIds.every(i => edges[i].role === "primary"), "Mainland road class");
    return {kind:"primary", gateId:route.gateId, nodeIds, edgeIds};
  }
  const seen = new Set([activeNodes[0]]);
  for (const id of seen) for (const s of adj[id]) seen.add(s.to);
  check(seen.size === nodes.length, "Disconnected street graph");
  const junctions = nodes.filter(n => adj[n.id].length >= 3).map(n => ({
    nodeId: n.id, edgeIds: adj[n.id].map(s => s.edgeId)
  }));
  const gateNodes = active.gateNodes.map(gate => ({
    gateId: gate.gateId, nodeId: activeNodes[gate.nodeId]
  }));
  const secondaryLength = secondaryPaths.reduce((s,p) => s + p.length, 0);
  check(Math.abs(secondaryLength - plan.audit.secondary) <= EPS * Math.max(1,secondaryPaths.length),
    "Secondary total");
  return {...g, activeNodes, activePaths, secondaryPaths, byFace, byBoundary,
    gateNodes, junctions, mainland:liftRoute(mainland),
    audit:{ok:true, reachableNodes:seen.size, secondaryLength, intervalCount:secondaryPaths.length}};
}
