// Routing view of the natural half-edge mesh. IDs belong to this graph only.
const length=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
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

// A station uses a shared dry boundary ending on an existing bank vertex.
export function buildNaturalTransportGraph(base,bridges,dock){
  const nodes=base.nodes.map(n=>({...n})),edges=base.edges.map(e=>({...e}));
  const landings=[...bridges.flatMap(b=>b.landings),...(dock?[dock.landing]:[])];
  const landingIds=new Map();
  for(const l of landings){
    const e=base.edges[l.edgeId];
    check(e?.kind==="waterBank" && (l.t===0 || l.t===1),"invalid bank endpoint");
    const id=l.t===0 ? e.a : e.b;
    check(length(nodes[id],l.point)<1e-5,"landing coordinate mismatch");
    check(base.edges.some(s=>(s.a===id || s.b===id) &&
      ["shared","protectedInterface"].includes(s.kind)),"detached landing");
    landingIds.set(l,id);
  }
  const edgeParts=base.edges.map(e=>[e.id]);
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
