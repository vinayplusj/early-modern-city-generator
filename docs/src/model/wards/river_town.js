// Read approved, routed decks only. Never join dry mesh components.
export function bankPairs(mesh,plan,rim) {
  if (!plan?.audit?.ok || !plan.bridges.length) return [];
  const home=mesh.components.findIndex(fs=>fs.some(i=>mesh.faces[i].kind==="inner"));
  const pairs=[];
  for (const b of plan.bridges) {
    if (!["main","tributary"].includes(b.featureId)) continue;
    const deck=plan.graph.edges[b.edgeId];
    const route=plan.roads.find(r=>r.intentId==="bridge_"+b.id);
    const i=route?.edgeIds.indexOf(b.edgeId) ?? -1;
    if (deck?.kind!=="bridge" || deck.bridgeId!==b.id || i<1) continue;
    const ends=b.landings.map((l,k)=>{
      const dir=route.nodeIds[i]===b.nodeIds[k] ? -1 : 1;
      const approach=plan.graph.edges[route.edgeIds[i+dir]];
      const e=mesh.edges[l.edgeId];
      if (approach?.kind!=="bankApproach" || approach.bankEdgeId!==l.edgeId ||
          e?.kind!=="waterBank" || e.halfEdges.length!==1) return null;
      const fid=mesh.halfEdges[e.halfEdges[0]].face, f=mesh.faces[fid];
      if (f.kind!=="outer" || !mesh.components[l.componentId]?.includes(fid)) return null;
      return {id:f.wardId,component:l.componentId};
    });
    if (ends.length!==2 || ends.some(e=>!e)) continue;
    const near=ends.find(e=>e.component===home);
    const far=ends.find(e=>e.component!==home);
    if (!near || !far) continue;
    // Inspect every outer ward on this landmass before filtering by frontage.
    const allRim=mesh.components[far.component].map(i=>mesh.faces[i])
      .filter(f=>f.kind==="outer").every(f=>rim.has("outer:"+f.wardId));
    pairs.push({bridgeId:b.id,near:near.id,far:far.id,allRim});
  }
  return pairs;
}

// The dry search already contains connected subgroups, including singletons.
// Apply the size limits to the completed group. Each span uses exactly one deck.
export function chooseBankTown(pairs,queue,eligible,counts,roadChoice) {
  const {min,max}=counts;
  const front=new Map(eligible.map(c=>[c.id,c.frontage]));
  let best=null, examined=0, limited=false;
  function consider(ids,p,spansRiver) {
    if (ids.length<min || ids.length>max) return;
    const road=roadChoice([ids]);
    const kind=spansRiver ? (road ? "roadRiver" : "river") : (road ? "nearRoad" : "nearBank");
    const rank={roadRiver:4,river:3,nearRoad:2,nearBank:1}[kind];
    const score=road?.score ?? ids.reduce((s,id)=>s+front.get(id),0);
    if (!best || rank>best.rank || (rank===best.rank && score>best.score)) {
      best={ids,rank,score,kind,spansRiver,gateIds:road?.gateIds ?? [],
        bridgeId:p.bridgeId,nearWardId:p.near,farWardId:spansRiver ? p.far : null};
    }
  }
  for (const p of pairs) {
    if (!front.has(p.near)) continue;
    const near=queue.filter(g=>g.includes(p.near));
    if (p.allRim) {
      for (const group of near) consider(group,p,false);
    } else if (front.has(p.far)) {
      const far=queue.filter(g=>g.includes(p.far));
      // The queue is in order of group size. Skip oversized combinations.
      outer: for (const a of near) for (const b of far) {
        if (a.length+b.length>max) break;
        if (++examined>12000) { limited=true; break outer; }
        consider([...a,...b].sort((x,y)=>x-y),p,true);
      }
    }
  }
  return {best,limited};
}
