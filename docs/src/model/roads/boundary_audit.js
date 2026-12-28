// Each dry piece must lie on ONE straight sample of the current mesh.
// Matching only the two ends of an entire curved boundary is insufficient.
import { distance, mix } from "../terrain/natural_clearance.js";
const EPS = 1e-5;
function check(ok, detail) {
  if (!ok) throw Error("[ward boundaries] " + detail);
}
const near = (a,b) => a && b && distance(a,b) <= EPS;
function interval(mesh, e, a, b) {
  const s = mesh.edges[e.sourceEdgeId];
  check(s && ["shared","protectedInterface"].includes(s.kind) &&
    s.halfEdges.length === 2 && s.length > 0, "Invalid source for road edge " + e.id);
  const u = mesh.vertices[s.a], v = mesh.vertices[s.b];
  const project = p => {
    const raw = ((p.x-u.x)*(v.x-u.x)+(p.y-u.y)*(v.y-u.y))/(s.length*s.length);
    const t = Math.max(0,Math.min(1,raw));
    check(near(p,mix(u,v,t)), "Off boundary at road edge " + e.id);
    return t;
  };
  const wardIds = s.halfEdges.map(h => {
    const f = mesh.faces[mesh.halfEdges[h].face];
    return f.kind + ":" + f.wardId;
  });
  const t0 = project(a), t1 = project(b);
  check(t0 !== t1 && wardIds[0] !== wardIds[1], "Degenerate boundary " + s.id);
  return {sourceEdgeId:s.id,t0,t1,direction:t1>t0?1:-1,wardIds};
}

export function auditBoundaryPlan(plan, mesh, needsDock) {
  const {nodes,edges} = plan.graph;
  const rim = new Set(mesh.edges.filter(e=>e.kind==="outerBoundary").flatMap(e=>[e.a,e.b]));
  const expected = new Map();
  const expect = (name,a,b) => {
    check(!expected.has(name) && nodes[a] && nodes[b], "Missing or duplicate " + name);
    expected.set(name,[a,b]);
  };
  check(plan.gates.length && plan.exits.length === plan.gates.length, "Gate count");
  for (const g of plan.gates) {
    const key = "gate_"+g.gateId+"_";
    const exit = plan.exits.find(x=>x.gateId===g.gateId);
    check(exit && rim.has(exit.nodeId) && near(nodes[exit.nodeId],exit.point), key+"exit");
    expect(g.gateId===plan.primaryExit.gateId?"gate_plaza":key+"plaza",g.nodeId,plan.plazaNodeId);
    expect(key+"exit",g.nodeId,exit.nodeId);
  }
  expect("plaza_citadel",plan.plazaNodeId,plan.citadelNodeId);
  if (needsDock) expect("plaza_docks",plan.plazaNodeId,plan.dock?.nodeId);
  for (const b of plan.bridges) {
    const key = "bridge_"+b.id;
    const r = plan.roads.find(r=>r.intentId===key);
    const i = r?.edgeIds.indexOf(b.edgeId) ?? -1;
    check(i>0 && edges[r.edgeIds[i-1]]?.kind==="bankApproach" &&
      edges[r.edgeIds[i+1]]?.kind==="bankApproach", "Detached "+key);
    const exit = plan.bridgeExits?.find(x=>x.bridgeId===b.id);
    if (plan.bridgeExits) check(exit && rim.has(exit.nodeId), "Missing outlet "+key);
    expect(key,plan.plazaNodeId,exit ? exit.nodeId : r.nodeIds[i+2]);
  }
  for (const r of plan.roads) {
    const {intentId:key,nodeIds:ids,edgeIds,polyline} = r;
    const ends = expected.get(key);
    check(ends && ends[0]===ids[0] && ends[1]===ids.at(-1) &&
      edgeIds.length && ids.length===edgeIds.length+1 && polyline.length===ids.length &&
      ids.every((id,i)=>near(nodes[id],polyline[i])), "Invalid route "+key);
    expected.delete(key);
    for (const [i,id] of edgeIds.entries()) {
      const e = edges[id], a = ids[i], b = ids[i+1];
      check(e && ((e.a===a && e.b===b)||(e.a===b && e.b===a)), "Broken step "+key);
      if (e.kind==="bridge") {
        check(plan.bridges.some(d=>d.edgeId===id && e.bridgeId===d.id &&
          near(nodes[e.a],d.landings[0].point) && near(nodes[e.b],d.landings[1].point)),
          "Unapproved deck "+key);
        continue;
      }
      const ref = interval(mesh,e,nodes[e.a],nodes[e.b]);
      const length = mesh.edges[ref.sourceEdgeId].length;
      check(Math.abs(ref.t0-e.t0)*length<=EPS && Math.abs(ref.t1-e.t1)*length<=EPS,
        "Incorrect source interval "+key);
    }
  }
  check(!expected.size, "Missing route " + [...expected.keys()].join(", "));
}

// Store intervals in the final edge's direction, even for reversed uses.
export function traceBoundaryPieces(graph, roads, mesh) {
  for (const e of roads.edges) {
    if (e.kind==="bridge") continue;
    const pieces = graph.sourcePieces["plan:"+e.id];
    check(pieces?.length,"Missing split source "+e.id);
    let previous = roads.nodes[e.a];
    for (const part of pieces) {
      const edge = graph.edges[part.edgeId];
      check(near(previous,graph.nodes[part.from]) &&
        !edge.kinds.includes("country"),"Split discontinuity "+e.id);
      const ref = interval(mesh,e,graph.nodes[edge.a],graph.nodes[edge.b]);
      const length = mesh.edges[ref.sourceEdgeId].length;
      const from = part.from===edge.a ? ref.t0 : ref.t1;
      const to = part.from===edge.a ? ref.t1 : ref.t0;
      check((to-from)*(e.t1-e.t0)>0 &&
        (Math.min(e.t0,e.t1)-Math.min(from,to))*length<=EPS &&
        (Math.max(from,to)-Math.max(e.t0,e.t1))*length<=EPS, "Split out of bounds "+e.id);
      check(!edge.boundary || edge.boundary.sourceEdgeId===ref.sourceEdgeId,
        "Conflicting boundary sources "+e.id);
      edge.boundary = ref;
      previous = graph.nodes[part.to];
    }
    check(near(previous,roads.nodes[e.b]),"Truncated road "+e.id);
  }
  const urban = graph.edges.filter(e=>!e.kinds.includes("bridge")&&!e.kinds.includes("country"));
  const sum = list => list.reduce((n,e)=>n+e.length,0);
  const offBoundaryLength = sum(urban.filter(e=>!e.boundary));
  check(offBoundaryLength===0,"Untraced dry street");
  graph.audit = {ok:true,dryUrbanLength:sum(urban),offBoundaryLength,urbanPieces:urban.length};
  return graph;
}
