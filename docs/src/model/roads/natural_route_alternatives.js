// Search only the already clearance-tested natural transport graph.
// Retain the primary exit (and its growth direction), every physical gate,
// bridge and dock. Secondary exits may move to another dry boundary node.
import {areaQuery,distance,mix} from "../terrain/natural_clearance.js";
import {polygon} from "../../geom/polygon_ops.js";
import {matchesGrowth} from "../terrain/corridors.js";

const EPS=1e-6;
const intent=id=>"gate_"+id+"_exit";
function tree(graph,start,allowed,weight){
  const n=graph.nodes.length,cost=Array(n).fill(Infinity),prev=Array(n).fill(null),done=Array(n).fill(false);
  cost[start]=0;
  for(;;){
    let u=-1;
    for(let i=0;i<n;i++)if(!done[i]&&Number.isFinite(cost[i])&&(u<0||cost[i]<cost[u]))u=i;
    if(u<0)break;
    done[u]=true;
    for(const s of graph.adj[u]){
      const e=graph.edges[s.edgeId];if(!allowed(e)||done[s.to])continue;
      const c=cost[u]+e.length*weight(e);
      if(c<cost[s.to]){cost[s.to]=c;prev[s.to]={u,edgeId:e.id};}
    }
  }
  return {cost,prev,start};
}
function path(t,goal,graph){
  if(!Number.isFinite(t.cost[goal]))return null;
  const nodeIds=[goal],edgeIds=[];
  while(nodeIds.at(-1)!==t.start){
    const p=t.prev[nodeIds.at(-1)];if(!p)return null;
    nodeIds.push(p.u);edgeIds.push(p.edgeId);
  }
  return route(nodeIds.reverse(),edgeIds.reverse(),graph);
}
function route(nodeIds,edgeIds,graph){
  return {nodeIds,edgeIds,length:edgeIds.reduce((n,id)=>n+graph.edges[id].length,0),
    polyline:nodeIds.map(id=>({x:graph.nodes[id].x,y:graph.nodes[id].y}))};
}
function through(a,b,e,graph){
  if(!a||!b)return null;
  const ids=[...a.nodeIds,...b.nodeIds.slice().reverse()];
  if(new Set(ids).size!==ids.length)return null;
  return route(ids,[...a.edgeIds,e.id,...b.edgeIds.slice().reverse()],graph);
}
function tangentOK(r,city,wet){
  const a=r.polyline.at(-2),b=r.polyline.at(-1),L=distance(a,b);
  if(L<EPS)return false;
  const q={x:b.x+3*(b.x-a.x)/L,y:b.y+3*(b.y-a.y)/L};
  return city.outside(b,q,0,true)&&wet.outside(b,q,1.5);
}
// A bridge route initially proves access to dry land on the far bank.
// Keep the prefix through the far taper. Route from there to an actual
// outer boundary vertex without crossing another deck or returning inland.
export function bridgeExitChoices(plan,mesh,partition,wet){
  if(!plan.bridges.length)return [];
  const g=plan.graph,city=areaQuery(polygon(partition.envelope)),water=areaQuery(wet);
  const rim=[...new Set(mesh.edges.filter(e=>e.kind==="outerBoundary").flatMap(e=>[e.a,e.b]))]
    .filter(id=>g.nodes[id].zone==="outer");
  return plan.bridges.map(bridge=>{
    const intentId="bridge_"+bridge.id;
    const r=plan.roads.find(x=>x.intentId===intentId);
    const i=r?.edgeIds.indexOf(bridge.edgeId)??-1;
    if(i<1||i+2>=r.edgeIds.length)throw Error("Missing bridge approach "+bridge.id);
    const start=r.nodeIds[i+2],prefix=r.nodeIds.slice(0,i+2),used=new Set(prefix);
    const dry=e=>["dryConnector","wardBoundary"].includes(e.kind)&&
      g.nodes[e.a].zone==="outer"&&g.nodes[e.b].zone==="outer"&&
      !used.has(e.a)&&!used.has(e.b);
    const t=tree(g,start,dry,()=>1);
    const choices=[];
    const corridor=partition.growthRoads?.find(r=>r.bridgeId===bridge.id);
    for(const id of rim){
      if(!matchesGrowth(g.nodes[id],corridor,partition))continue;
      const tail=path(t,id,g);
      if(!tail?.edgeIds.length||!tangentOK(tail,city,water))continue;
      const road={intentId,...route([...prefix,...tail.nodeIds],
        [...r.edgeIds.slice(0,i+2),...tail.edgeIds],g)};
      const exit={bridgeId:bridge.id,nodeId:id,point:road.polyline.at(-1)};
      choices.push({road,exit});
    }
    if(!choices.length)throw Error("No dry boundary route beyond bridge "+bridge.id);
    return choices.sort((a,b)=>a.road.length-b.road.length||a.exit.nodeId-b.exit.nodeId);
  });
}

export function naturalRouteAlternatives({plan,partition,mesh,wet,excludedWardIds}){
  const graph=plan.graph,city=areaQuery(polygon(partition.envelope)),water=areaQuery(wet);
  const allowedWards=partition.wards.filter(w=>!excludedWardIds.includes(w.id));
  const queries=allowedWards.map(w=>areaQuery(w.dryPolygons));
  const eligible=new Set(allowedWards.map(w=>w.id));
  const shared=new Set(mesh.edges.filter(e=>e.halfEdges.length===2&&e.halfEdges.every(h=>{
    const f=mesh.faces[mesh.halfEdges[h].face];return f.kind==="outer"&&eligible.has(f.wardId);
  })).map(e=>e.id));
  const priority=graph.edges.map(e=>{
    if(e.kind==="wardBoundary"&&shared.has(e.sourceEdgeId))return 2;
    const p=mix(graph.nodes[e.a],graph.nodes[e.b],.5);
    return queries.some(q=>q.has(p,true))?1:0;
  });
  const targets=[...new Set(mesh.edges.filter(e=>e.kind==="outerBoundary").flatMap(e=>[e.a,e.b]))]
    .filter(id=>graph.nodes[id]?.zone==="outer");
  const out=[];
  for(const gate of plan.gates){
    const initial=plan.roads.find(r=>r.intentId===intent(gate.gateId));
    const oldExit=plan.exits.find(e=>e.gateId===gate.gateId);
    const origin=graph.nodes[gate.nodeId];
    const allowed=e=>e.kind==="gatePassage"?e.gateId===gate.gateId&&
      [e.a,e.b].some(id=>graph.nodes[id].zone==="outer"):
      ["wardBoundary","dryConnector"].includes(e.kind)&&graph.nodes[e.a].zone==="outer"&&graph.nodes[e.b].zone==="outer";
    const weight=e=>priority[e.id]===2?.18:priority[e.id]===1?.55:1;
    const t=tree(graph,gate.nodeId,allowed,weight);
    const corridor=partition.growthRoads?.find(r=>r.gateId===gate.gateId);
    const rank=targets.filter(id=>Number.isFinite(t.cost[id])&&
      matchesGrowth(graph.nodes[id],corridor,partition)).sort((a,b)=>
      (t.cost[a]+distance(origin,graph.nodes[a])*.35)-(t.cost[b]+distance(origin,graph.nodes[b])*.35)||a-b);
    const goals=gate.gateId===plan.primaryExit.gateId?[oldExit.nodeId]:
      [...new Set([oldExit.nodeId,...rank.slice(0,10)])];
    const seen=new Set([initial.edgeIds.join(",")]),choices=[];
    function add(r,goal){
      if(!r||r.nodeIds.length<3||r.length>initial.length*2.3+45||!tangentOK(r,city,water))return;
      const key=r.edgeIds.join(",");if(seen.has(key))return;seen.add(key);
      const sharedLength=r.edgeIds.reduce((n,id)=>n+(priority[id]===2?graph.edges[id].length:0),0);
      const eligibleLength=r.edgeIds.reduce((n,id)=>n+(priority[id]?graph.edges[id].length:0),0);
      choices.push({gateId:gate.gateId,road:{intentId:initial.intentId,...r},
        exit:{gateId:gate.gateId,nodeId:goal,point:r.polyline.at(-1)},
        score:sharedLength*2+eligibleLength*.3-r.length*.25});
    }
    const sharedEdges=graph.edges.filter(e=>allowed(e)&&priority[e.id]===2);
    for(const goal of goals){
      add(path(t,goal,graph),goal);
      const back=tree(graph,goal,allowed,weight);
      // Try paths deliberately following an eligible shared boundary. A
      // shared curve is already physically checked; never invent shortcuts.
      const via=sharedEdges.flatMap(e=>[[e.a,e.b,e],[e.b,e.a,e]])
        .filter(([a,b])=>Number.isFinite(t.cost[a]+back.cost[b]))
        .sort((a,b)=>t.cost[a[0]]+back.cost[a[1]]-t.cost[b[0]]-back.cost[b[1]]||a[2].id-b[2].id);
      for(const [a,b,e] of via.slice(0,32))add(through(path(t,a,graph),path(back,b,graph),e,graph),goal);
    }
    out.push(choices.sort((a,b)=>b.score-a.score||a.road.length-b.road.length||
      a.exit.nodeId-b.exit.nodeId).slice(0,12));
  }
  return out;
}
export function replaceNaturalRoutes(plan,changes){
  const byGate=new Map(changes.map(c=>[c.gateId,c]));
  return {...plan,roads:plan.roads.map(r=>changes.find(c=>c.road.intentId===r.intentId)?.road??r),
    exits:plan.exits.map(e=>byGate.get(e.gateId)?.exit??e)};
}
