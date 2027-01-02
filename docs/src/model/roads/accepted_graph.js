// Keep the proposal IDs. Iterate the ID lists, since removed slots are null.
const check=(ok,msg)=>{ if (!ok) throw Error("[acceptedGraph] "+msg); };

export function acceptedGraph(plan,decisions,network) {
  const {pathIds,rejected,sharedJunctions}=decisions;
  const {start,retained,travel,seen}=network;
  const kept=new Set(pathIds), all=[...pathIds,...rejected.map(r=>r.pathId)];
  check(all.length===plan.paths.length && new Set(all).size===all.length &&
    all.every(id=>plan.paths[id]?.id===id),"Missing or repeated decision");

  const paths=plan.paths.map(p=>kept.has(p.id) ? p : null);
  const edges=plan.edges.map(e=>retained(e) ? e : null);
  const edgeIds=edges.filter(Boolean).map(e=>e.id);
  const adj=plan.adj.map(row=>row.filter(s=>edges[s.edgeId]));
  const nodes=plan.nodes.map(n=>adj[n.id].length ? n : null);
  const nodeIds=nodes.filter(Boolean).map(n=>n.id);
  const travelAdj=adj.map(row=>row.filter(s=>travel(edges[s.edgeId])));
  const junctionNodeIds=nodeIds.filter(id=>adj[id].length>=3);

  // Every retained edge must occur in exactly one oriented source path.
  const owner=new Set();
  function verify(path,key,id) {
    const {nodeIds:v,edgeIds:ids}=path;
    check(ids.length && v.length===ids.length+1,"Empty or broken path "+id);
    for (const [i,k] of ids.entries()) {
      const e=edges[k];
      check(e && e[key]===id && !owner.has(k) && e.length>0 &&
        ((e.a===v[i] && e.b===v[i+1]) || (e.b===v[i] && e.a===v[i+1])),
        "Broken edge "+k);
      owner.add(k);
    }
  }
  plan.basePaths.forEach((p,i)=>verify(p,"baseEdgeId",i));
  for (const id of pathIds) verify(paths[id],"planId",id);
  check(owner.size===edgeIds.length,"Unclaimed edge");
  const connected=new Set([start]);
  for (const v of connected) for (const s of adj[v]) connected.add(s.to);
  check(nodes[start] && connected.size===nodeIds.length,"Disconnected graph");
  for (const j of sharedJunctions)
    check(adj[j.nodeId].length===4 && j.pathIds.every(id=>kept.has(id)),
      "Broken shared junction "+j.nodeId);

  const audit={ok:true,nodeCount:nodeIds.length,edgeCount:edgeIds.length,
    pathCount:pathIds.length,junctionCount:junctionNodeIds.length};
  return {nodes,nodeIds,edges,edgeIds,adj,travelAdj,start,
    reachedNodeIds:nodeIds.filter(id=>seen.has(id)),basePaths:plan.basePaths,
    paths,pathIds,junctionNodeIds,sharedJunctions,audit};
}
