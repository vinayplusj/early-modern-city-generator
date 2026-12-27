// Routing view of the natural half-edge mesh. IDs belong to this graph only.
const length=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
const check=(v,m)=>{if(!v)throw Error("[naturalGraph] "+m);};

export function makeNaturalGraphView(mesh){
  const faceComponents=Array(mesh.faces.length).fill(-1);
  mesh.components.forEach((group,i)=>group.forEach(f=>{faceComponents[f]=i;}));
  check(faceComponents.every(i=>i>=0),"unassigned face");
  const nodes=mesh.vertices.map(v=>({...v}));
  const edges=mesh.edges.map(e=>({
    id:e.id,a:e.a,b:e.b,length:e.length,kind:e.kind,sourceEdgeId:e.id,
    faceIds:e.halfEdges.map(h=>mesh.halfEdges[h].face)
  }));
  const cells=mesh.faces.map(f=>({
    id:f.id,kind:f.kind,wardId:f.wardId,area:f.area,
    componentId:faceComponents[f.id],
    rings:f.rings.map(r=>({
      halfEdgeIds:r.slice(),
      nodeIds:r.map(h=>mesh.halfEdges[h].origin),
      edgeIds:r.map(h=>mesh.halfEdges[h].edgeId)
    }))
  }));
  return {nodes,edges,cells,faceComponents,
    homeComponentId:cells.find(f=>f.kind==="inner").componentId};
}

// Insert physical landing points by splitting exact source bank edges.
// Do not mutate face rings or allocate new base mesh half-edges.
export function buildNaturalTransportGraph(base,bridges,dock){
  const nodes=base.nodes.map(n=>({...n})),edges=[],cuts=new Map();
  const landings=[...bridges.flatMap(b=>b.landings),...(dock?[dock.landing]:[])];
  const landingIds=new Map();
  for(const l of landings){
    const e=base.edges[l.edgeId];
    check(e?.kind==="waterBank","landing not on bank");
    const a=base.nodes[e.a],b=base.nodes[e.b];
    const t=Math.max(0,Math.min(1,l.t));
    const p=mix(a,b,t);
    check(length(p,l.point)<1e-5,"landing coordinate mismatch");
    if(t<=1e-8){landingIds.set(l,e.a);continue;}
    if(t>=1-1e-8){landingIds.set(l,e.b);continue;}
    if(!cuts.has(e.id))cuts.set(e.id,[]);
    const list=cuts.get(e.id);
    let cut=list.find(c=>Math.abs(c.t-t)<1e-8);
    if(!cut){
      cut={t,id:nodes.length};list.push(cut);
      nodes.push({id:cut.id,...p,shapeSample:false,landing:true});
    }
    landingIds.set(l,cut.id);
  }
  const edgeParts=base.edges.map(e=>{
    const path=[e.a,...(cuts.get(e.id)??[]).sort((a,b)=>a.t-b.t).map(c=>c.id),e.b];
    const ids=[];
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i],id=edges.length;
      ids.push(id);
      edges.push({...e,id,a,b,length:length(nodes[a],nodes[b])});
    }
    const L=ids.reduce((sum,id)=>sum+edges[id].length,0);
    check(Math.abs(L-e.length)<1e-5,"bank split changed length");
    return ids;
  });
  const bridgeLinks=bridges.map(bridge=>{
    const [a,b]=bridge.landings.map(l=>landingIds.get(l));
    const id=edges.length;
    check(a!==b,"zero length bridge");
    edges.push({id,a,b,length:length(nodes[a],nodes[b]),kind:"bridge",
      bridgeId:bridge.id,featureId:bridge.featureId,sourceEdgeId:null,faceIds:[]});
    return {...bridge,nodeIds:[a,b],edgeId:id};
  });
  const adj=nodes.map(()=>[]);
  for(const e of edges){
    adj[e.a].push({to:e.b,edgeId:e.id,length:e.length});
    adj[e.b].push({to:e.a,edgeId:e.id,length:e.length});
  }
  return {nodes,edges,adj,edgeParts,bridges:bridgeLinks,
    dock:dock?{...dock,nodeId:landingIds.get(dock.landing)}:null};
}

// Dijkstra over actual sampled edge lengths. A shape sample is a routing
// waypoint, not a street junction. This is a candidate network, not a road plan.
export function routeNaturalGraph(graph,start,goal){
  if(!graph.nodes[start]||!graph.nodes[goal])return null;
  const n=graph.nodes.length,cost=Array(n).fill(Infinity),done=Array(n).fill(false);
  const previous=Array(n).fill(null);cost[start]=0;
  while(true){
    let u=-1;
    for(let i=0;i<n;i++)if(!done[i]&&Number.isFinite(cost[i])&&
      (u<0||cost[i]<cost[u]))u=i;
    if(u<0)return null;
    if(u===goal)break;
    done[u]=true;
    for(const step of graph.adj[u]){
      const v=step.to,c=cost[u]+step.length;
      if(!done[v]&&c<cost[v]){
        cost[v]=c;previous[v]={node:u,edgeId:step.edgeId};
      }
    }
  }
  const nodeIds=[goal],edgeIds=[];
  while(nodeIds.at(-1)!==start){
    const p=previous[nodeIds.at(-1)];
    edgeIds.push(p.edgeId);nodeIds.push(p.node);
  }
  return {nodeIds:nodeIds.reverse(),edgeIds:edgeIds.reverse(),length:cost[goal]};
}
