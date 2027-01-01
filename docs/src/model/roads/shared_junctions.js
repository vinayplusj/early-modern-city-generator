import {distance} from "../terrain/natural_clearance.js";
import {landing} from "./street_patterns.js";

// Reuse the original spacing rule. Match only opposite, measured sides
// of one atomic street edge. The first route keeps its exact position.
export const LANDING_GAP=4;

export function alignEnds(mesh,routes,job,route) {
  const g=mesh.streetGraph;
  function match(port) {
    const {edgeId,halfEdgeId,u}=port.ref;
    const twin=mesh.halfEdges[halfEdgeId].twin;
    if (twin==null) return port;
    const f=job.p.frontage.find(z=>z.edgeId===edgeId &&
      z.halfEdgeId===halfEdgeId && z.u0<u && u<z.u1);
    if (!f) return port;
    let best=null, gap=LANDING_GAP;
    for (const prior of routes) {
      if (prior.wardId===job.w.id || prior.kind==="access" || prior.kind==="join") continue;
      for (const [i,e] of prior.ends.entries()) {
        if (e.edgeId!==edgeId || e.halfEdgeId!==twin || e.u<=f.u0 || e.u>=f.u1) continue;
        const occupied=prior.points.at(i===0 ? 0 : -1);
        const d=distance(port.road,occupied);
        if (d>=gap) continue;
        const next=landing(g,f,e.u);
        next.ref.peerId=prior.id;
        best={...next,occupied};
        gap=d;
      }
    }
    return best ?? port;
  }
  const a=match(route.a), b=match(route.b);
  return a===route.a && b===route.b ? null : {...route,a,b};
}

// Publish graph IDs and mesh references only. An accepted crossing has
// two through edges on the boundary and one approach from each ward.
export function sharedNodes(mesh,paths,adj,edges) {
  const shared=[], seen=new Set();
  const endNode=(p,i)=>p.nodeIds.at(i===0 ? 0 : -1);
  for (const p of paths) for (const [i,e] of p.ends.entries()) {
    if (e.peerId==null) continue;
    const q=paths[e.peerId], nodeId=endNode(p,i);
    const j=q.ends.findIndex(o=>o.edgeId===e.edgeId && o.u===e.u &&
      o.halfEdgeId===mesh.halfEdges[e.halfEdgeId].twin);
    const row=adj[nodeId].map(s=>edges[s.edgeId]);
    if (p.wardId===q.wardId || j<0 || endNode(q,j)!==nodeId || seen.has(nodeId) ||
        row.length!==4 || row.filter(z=>z.baseEdgeId===e.edgeId).length!==2 ||
        ![p.id,q.id].every(id=>row.some(z=>z.planId===id)))
      throw Error("[streetPlan] Invalid shared junction "+nodeId);
    seen.add(nodeId);
    shared.push({nodeId,baseEdgeId:e.edgeId,sourceEdgeId:e.sourceEdgeId,u:e.u,t:e.t,
      pathIds:[q.id,p.id],wardIds:[q.wardId,p.wardId]});
  }
  return shared;
}
