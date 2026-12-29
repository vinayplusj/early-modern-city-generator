// Reserve crossings on the warped curtain before placing bastions.
// Only the frozen Inner City and the curtain influence these reservations.
import {segmentIntersection} from "../../geom/intersections.js";
import {polygon} from "../../geom/polygon_ops.js";
import {areaQuery,distance} from "../terrain/natural_clearance.js";
import {buildGateDistance} from "./natural_gate_distance.js";

// Protect the real sampled path, including bends beyond the curtain.
export function gateCrossings(base, wall) {
  const inside = areaQuery(polygon(wall));
  const ring = wall.map((a,i) => [a,wall[(i+1)%wall.length]]);
  const options = [];
  for (const e of base.edges) {
    if (e.faceIds.length !== 2 || !e.faceIds.every(i => base.cells[i].kind === "inner")) continue;
    const a = base.nodes[e.a], b = base.nodes[e.b];
    const first = inside.has(a, true);
    if (first === inside.has(b, true)) continue;
    const hits = [];
    for (const [segment,[c,d]] of ring.entries()) {
      const h = segmentIntersection(a,b,c,d);
      if (h.type === "proper") hits.push({x:h.p.x, y:h.p.y, segment,
        source:e.id, t:h.t, inner:first ? e.a : e.b, outer:first ? e.b : e.a});
    }
    if (hits.length === 1) options.push(hits[0]);
  }
  return options;
}

export function reserveNaturalGates(ctx, wall) {
  const s = ctx.state, base = s.naturalTransport.base;
  const cit = areaQuery(polygon(s.inner.citadel));
  const measure = buildGateDistance(base,s.inner.coreSet.citadelWardId,areaQuery(polygon(wall)));
  const safe=areaQuery(polygon(wall));
  const home=base.cells.find(c=>c.kind==="inner" && c.wardId===s.inner.coreSet.plazaWardId);
  const nearPlaza=new Set(home.rings.flatMap(r=>r.nodeIds));
  const insideEdges=base.edges.filter(e=>e.faceIds.length===2 &&
    e.faceIds.every(f=>base.cells[f].kind==="inner") &&
    safe.inside(base.nodes[e.a],base.nodes[e.b],1.5) &&
    cit.outside(base.nodes[e.a],base.nodes[e.b],1.5));
  for (const id of nearPlaza) for (const e of insideEdges) {
    if (e.a===id) nearPlaza.add(e.b);
    if (e.b===id) nearPlaza.add(e.a);
  }
  const options = gateCrossings(base,wall).filter(g => nearPlaza.has(g.inner) &&
    cit.outside(base.nodes[g.inner],base.nodes[g.outer],1.5));
  const gates = [], reserved = new Set(), approaches = [];
  for (const request of s.fortifications.gates) {
    const pool = options.filter(g => gates.every(q => distance(q,g) >= 20));
    const eligible = pool.filter(g => measure(g,base.nodes[g.inner]).ok);
    const choose = gates.length === 0 && eligible.length ? eligible : pool;
    const best = choose.sort((a,b) => distance(a,request)-distance(b,request) ||
      a.segment-b.segment)[choose.length>1 ? ctx.params.gateRank ?? 0 : 0];
    if (!best) throw Error("Insufficient separated ward crossings for gate " + request.idx);
    const gate = {...best,idx:request.idx};
    gates.push(gate);
    reserved.add(wall[gate.segment]);
    reserved.add(wall[(gate.segment+1)%wall.length]);
    let from=gate.inner, to=gate.outer;
    for (let j=0; j<base.nodes.length; j++) {
      const a=base.nodes[from], b=base.nodes[to], len=distance(a,b);
      for (const shift of [-1.6,0,1.6]) {
        const move = p => ({x:p.x-(b.y-a.y)*shift/len,y:p.y+(b.x-a.x)*shift/len});
        approaches.push([move(a),move(b)]);
      }
      const more=base.edges.filter(e => (e.a===to || e.b===to) &&
        e.a!==from && e.b!==from && e.faceIds.every(i => base.cells[i].kind==="inner"));
      if (more.length!==1) break;
      from=to;
      to=more[0].a===from?more[0].b:more[0].a;
    }
  }
  if (!gates.length) throw Error("No gate requests");
  return {gates,primary:gates.find(g=>measure(g,base.nodes[g.inner]).ok)??gates[0],
    reserved,approaches};
}
