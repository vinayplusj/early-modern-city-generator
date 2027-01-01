import {distance,mix} from "../terrain/natural_clearance.js";
import {nodeRoadSegments} from "./active_road_graph.js";
import {sharedNodes} from "./shared_junctions.js";

const check=(ok,msg)=>{ if (!ok) throw Error("[streetPlan] "+msg); };

// A private graph keeps every 7.3 edge ID valid. Even an untouched road
// gets a path into the new ID space. No input graph is edited.
export function planGraph(mesh,byWard,routes) {
  const base=mesh.streetGraph;
  const input=base.edges.map(e=>({a:base.nodes[e.a],b:base.nodes[e.b],
    kind:e.role,source:"base:"+e.id}));
  for (const r of routes) for (let i=1;i<r.points.length;i++)
    input.push({a:r.points[i-1],b:r.points[i],kind:"secondary",source:"plan:"+r.id+":"+i});
  const {nodes,edges,adj,sourcePieces}=nodeRoadSegments(input);
  check(edges.every(e=>e.sources.length===1),"Overlapping streets");
  function path(sources) {
    const nodeIds=[], edgeIds=[];
    for (const key of sources) {
      const parts=sourcePieces[key];
      check(parts?.length,"Missing "+key);
      for (const {from,to,edgeId} of parts) {
        if (!nodeIds.length) nodeIds.push(from);
        check(nodeIds.at(-1)===from,"Broken "+key);
        nodeIds.push(to);
        edgeIds.push(edgeId);
      }
    }
    return {nodeIds,edgeIds};
  }
  const basePaths=base.edges.map(e=>{
    const p=path(["base:"+e.id]);
    const length=p.edgeIds.reduce((s,id)=>s+edges[id].length,0);
    check(Math.abs(length-e.length)<1e-5,"Changed street length");
    for (const id of p.edgeIds) edges[id].baseEdgeId=e.id;
    return p;
  });
  const attachments=new Set();
  const paths=routes.map(({points,...r})=>{
    const p=path(points.slice(1).map((_,i)=>"plan:"+r.id+":"+(i+1)));
    for (const id of p.edgeIds) edges[id].planId=r.id;
    for (const [i,end] of r.ends.entries()) {
      const e=base.edges[end.edgeId], id=i===0 ? p.nodeIds[0] : p.nodeIds.at(-1);
      const boundary=mesh.edges[end.sourceEdgeId], h=mesh.halfEdges[end.halfEdgeId];
      check(h.edgeId===boundary.id && e.boundary.sourceEdgeId===boundary.id &&
        basePaths[e.id].nodeIds.includes(id) && adj[id].length>=3 &&
        distance(nodes[id],mix(base.nodes[e.a],base.nodes[e.b],end.u))<1e-5 &&
        distance(nodes[id],mix(mesh.vertices[boundary.a],mesh.vertices[boundary.b],end.t))<1e-5,
        "Invalid junction on "+r.id);
      attachments.add(id);
    }
    return {...r,...p};
  });
  const junctions=[];
  for (const n of nodes) {
    const row=adj[n.id], draft=row.some(s=>edges[s.edgeId].planId!=null);
    if (!draft) continue;
    const existing=row.some(s=>edges[s.edgeId].baseEdgeId!=null);
    check(!existing || attachments.has(n.id),"Unexpected base crossing");
    check(row.length>1,"Unconnected proposal");
    if (row.length>=3) junctions.push({nodeId:n.id,onStreet:existing});
  }
  const seen=new Set([0]);
  for (const id of seen) for (const s of adj[id]) seen.add(s.to);
  check(seen.size===nodes.length,"Disconnected proposal graph");
  const audit={ok:true,pathCount:paths.length,junctionCount:junctions.length,
    linkedCount:Object.values(byWard).flat().filter(r=>r.linkId!=null).length,
    linkCount:paths.filter(p=>p.kind==="access").length};
  const sharedJunctions=sharedNodes(mesh,paths,adj,edges);
  return {nodes,edges,adj,basePaths,paths,junctions,sharedJunctions,byWard,audit};
}
