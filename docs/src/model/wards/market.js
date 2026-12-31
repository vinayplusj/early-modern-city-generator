import { polygon } from "../../geom/polygon_ops.js";
import { pointSegmentDistance } from "../../geom/poly.js";
import { segmentIntersection } from "../../geom/intersections.js";
import { areaQuery, distance, mix } from "../terrain/natural_clearance.js";
import { PRIMARY_HALF as HALF_STREET } from "../roads/street_widths.js";

const RADIUS = 3;
const unavailable = reason => ({
  wardId:null, point:null, neighbourIds:[], reason
});

// Distances use the approved urban graph, including decks. Country roads
// cannot provide a shortcut. The plan and the active graph use separate IDs.
function distances({nodes,adj,edges}, entrance) {
  const from = nodes.findIndex(n=>distance(n,entrance)<1e-5);
  if (from<0) throw Error("The plaza entrance is missing from the active roads.");
  const cost = nodes.map(()=>Infinity);
  const pending = new Set([from]);
  cost[from]=0;
  while (pending.size) {
    let u;
    for (const i of pending) if (u==null || cost[i]<cost[u]) u=i;
    pending.delete(u);
    for (const {edgeId,to} of adj[u]) {
      const edge=edges[edgeId];
      if (edge.kinds.includes("country")) continue;
      const next=cost[u]+edge.length;
      if (next<cost[to]) {
        cost[to]=next;
        pending.add(to);
      }
    }
  }
  return cost;
}

export function chooseMarket(model) {
  const {wards,roadGraph:graph,anchors,split} = model;
  const eligible=wards.filter(w=>!w.reserved && w.wallClass!=="bastions_outworks" &&
    w.urbanArea>0 && w.transportAccess && w.streetFrontage>0 &&
    !w.specialTerrain && w.role!=="plaza" && w.role!=="citadel");
  if (!eligible.length) return unavailable("No unreserved ward has accessible frontage.");
  const plan=split.naturalPrimaryRoads;
  const cost=distances(graph,plan.graph.nodes[plan.plazaNodeId]);
  const keep=areaQuery(polygon(model.wallCurtain));
  const glacis=areaQuery(polygon(model.glacisOuter));
  const obstacles=[model.citadel,...model.bastionPolys]
    .map(r=>areaQuery(polygon(r)));
  const roads=graph.edges.map(e=>[graph.nodes[e.a],graph.nodes[e.b]]);
  const clear=(p,q,e,w)=>{
    // A small market square must fit. Its direct walk to the street
    // must stay on this ward and avoid all other roads and defences.
    const inner=w.wallClass==="intramural";
    const fits=inner ? keep.inside : glacis.outside;
    if (!fits(p,p,RADIUS+HALF_STREET) || !fits(q,p,HALF_STREET)) return false;
    for (const o of obstacles) if (!o.outside(p,p,RADIUS+HALF_STREET) ||
      !o.outside(q,p,HALF_STREET)) return false;
    for (const a of [anchors.plaza,anchors.citadel,anchors.docks]) {
      if (a && pointSegmentDistance(a,p,q)<RADIUS+4) return false;
    }
    return roads.every(([a,b],i)=>{
      if (pointSegmentDistance(p,a,b)<RADIUS+HALF_STREET) return false;
      if (i===e.id) return true;
      const hit=segmentIntersection(p,q,a,b);
      return hit.type!=="proper" && hit.type!=="touch" &&
        Math.min(pointSegmentDistance(a,p,q),pointSegmentDistance(b,p,q),
          pointSegmentDistance(q,a,b))>HALF_STREET;
    });
  };
  const candidates=[];
  for (const w of eligible) {
    const land=areaQuery(w.polygons);
    let best=null;
    for (const span of w.streetIntervals) {
      const e=graph.edges[span.edgeId];
      if (!e.boundary?.wardIds.includes(w.id) || e.kinds.some(k=>k!=="wardBoundary")) continue;
      const a=graph.nodes[e.a], b=graph.nodes[e.b];
      for (const u of [.5,.25,.75]) {
        const t=span.t0+(span.t1-span.t0)*u;
        const travel=Math.min(cost[e.a]+t*e.length,cost[e.b]+(1-t)*e.length);
        if (!Number.isFinite(travel)) continue;
        const q=mix(a,b,t);
        for (const offset of [6,-6,9,-9,12,-12]) {
          const trip=travel+Math.abs(offset);
          if (best && best.distance<=trip) continue;
          const p={x:q.x-(b.y-a.y)*offset/e.length,y:q.y+(b.x-a.x)*offset/e.length};
          if (!land.inside(p,p,RADIUS) || !land.inside(q,p) || !clear(p,q,e,w)) continue;
          best={wardId:w.id,point:p,entrance:q,edgeId:e.id,t,distance:trip,
            streetFrontage:w.streetFrontage,radius:RADIUS};
        }
      }
    }
    if (best) candidates.push(best);
  }
  candidates.sort((a,b)=>a.distance-b.distance || b.streetFrontage-a.streetFrontage ||
    (a.wardId<b.wardId ? -1 : a.wardId>b.wardId ? 1 : 0));
  const market=candidates[0];
  if (!market) return unavailable("No sampled site has clear land and a safe walk to the plaza.");
  const neighbours=wards.find(w=>w.id===market.wardId).neighbours;
  const neighbourIds=Object.keys(neighbours).filter(id=>neighbours[id]>0).sort();
  return {...market,neighbourIds,reason:null};
}
