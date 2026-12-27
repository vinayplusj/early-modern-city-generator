// Reserve crossings on the warped curtain before placing bastions.
// Only the frozen Inner City and the curtain influence these reservations.
import {segmentIntersection} from "../../geom/intersections.js";
import {polygon} from "../../geom/polygon_ops.js";
import {areaQuery,distance,mix} from "../terrain/natural_clearance.js";
import {buildGateDistance} from "./natural_gate_distance.js";

export function reserveNaturalGates(ctx, wall) {
  const s=ctx.state, base=s.naturalTransport.base;
  const inside=areaQuery(polygon(wall));
  const measure=buildGateDistance(base,s.inner.coreSet.citadelWardId,inside);
  const options=[], gates=[], reserved=new Set(), approaches=[];
  const segments=wall.map((a,i)=>[a,wall[(i+1)%wall.length]]);
  for(const e of base.edges){
    if(e.faceIds.length!==2 || !e.faceIds.every(id=>base.cells[id].kind==="inner"))continue;
    const a=base.nodes[e.a], b=base.nodes[e.b];
    if(inside.has(a,true)===inside.has(b,true))continue;
    const outer=inside.has(a,true)?b:a;
    for(const [segment,[c,d]] of segments.entries()){
      const h=segmentIntersection(a,b,c,d);
      if(h.type==="proper")options.push({...h.p,segment,outer});
    }
  }
  const centres=segments.map(([a,b],segment)=>({...mix(a,b,.5),segment}));
  const available=p=>gates.every(q=>distance(p,q)>=20);
  for(const request of s.fortifications.gates){
    // Use a curtain station if closely spaced requests exhaust crossings.
    const pool=options.filter(available);
    const best=(pool.length?pool:centres.filter(available)).sort((a,b)=>
      distance(a,request)-distance(b,request)||a.segment-b.segment)[0];
    if(!best)throw Error("[naturalGate] Insufficient separated curtain stations");
    const {x,y,segment,outer}=best;
    const gate={x,y,idx:request.idx,segment};
    gates.push(gate);
    for(const p of segments[segment])reserved.add(p);
    if(outer)approaches.push([gate,outer]);
  }
  if(!gates.length)throw Error("[naturalGate] No gate requests");
  // Stage 151 verifies the final station and its real interior approach.
  const primary=gates.find(g=>measure(g,g).ok)??gates[0];
  return {gates,primary,reserved,approaches};
}
