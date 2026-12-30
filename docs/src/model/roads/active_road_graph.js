// Selected road network only; split every proper crossing, contact and
// collinear overlap. Do not mutate the audited source transport graph.
// Source IDs survive so later stages can trace each atomic edge to its
// natural road, bank approach, bridge, gate passage or rural curve.
import {segmentIntersection} from "../../geom/intersections.js";
import {pointSegmentDistance} from "../../geom/poly.js";
import {distance} from "../terrain/natural_clearance.js";
import {traceBoundaryPieces} from "./boundary_audit.js";

const EPS=1e-6;
const fail=m=>{throw Error("[activeRoadGraph] "+m);};
const parameter=(p,s)=>((p.x-s.a.x)*(s.b.x-s.a.x)+(p.y-s.a.y)*(s.b.y-s.a.y))/(s.L*s.L);
const overlap=(a,b)=>a.x0<=b.x1+EPS&&b.x0<=a.x1+EPS&&a.y0<=b.y1+EPS&&b.y0<=a.y1+EPS;

export function nodeRoadSegments(segments, openings = []) {
  const input=[];
  function segment(a,b,source,kind){
    const L=distance(a,b);if(L<EPS)return;
    input.push({a,b,L,source,kind,cuts:[{t:0,p:a},{t:1,p:b}],
      x0:Math.min(a.x,b.x),x1:Math.max(a.x,b.x),y0:Math.min(a.y,b.y),y1:Math.max(a.y,b.y)});
  }
  for (const {a, b, source, kind} of segments) segment(a, b, source, kind);
  function cut(s,p){const t=parameter(p,s);if(t>=-EPS/s.L&&t<=1+EPS/s.L)
    s.cuts.push({t:Math.max(0,Math.min(1,t)),p});}
  for(let i=0;i<input.length;i++)for(let j=i+1;j<input.length;j++){
    const a=input[i],b=input[j];if(!overlap(a,b))continue;
    const h=segmentIntersection(a.a,a.b,b.a,b.b);
    if(h.type==="touch"||h.type==="proper"){cut(a,h.p);cut(b,h.p);}
    if(h.type==="collinear"){
      for(const p of [a.a,a.b])if(pointSegmentDistance(p,b.a,b.b)<=EPS)cut(b,p);
      for(const p of [b.a,b.b])if(pointSegmentDistance(p,a.a,a.b)<=EPS)cut(a,p);
    }
  }
  // A composite-wall opening can occur inside a gate passage segment.
  for(const o of openings)for(const s of input)
    if(s.kind==="gatePassage"&&pointSegmentDistance(o.point,s.a,s.b)<=EPS)cut(s,o.point);
  const nodes=[],edges=[],adj=[],buckets=new Map(),index=new Map(),sourcePieces={};
  function node(p){
    const x=Math.floor(p.x/EPS),y=Math.floor(p.y/EPS);
    for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)
      for(const i of buckets.get((x+dx)+":"+(y+dy))??[])
        if(distance(nodes[i],p)<=EPS)return i;
    const id=nodes.length,k=x+":"+y;
    nodes.push({id,x:p.x,y:p.y});adj.push([]);
    if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push(id);return id;
  }
  for(const s of input){
    s.cuts.sort((a,b)=>a.t-b.t);
    const cuts=s.cuts.filter((c,i)=>i===0||(c.t-s.cuts[i-1].t)*s.L>EPS);
    for(let i=1;i<cuts.length;i++){
      const a=node(cuts[i-1].p),b=node(cuts[i].p);if(a===b)continue;
      const k=Math.min(a,b)+":"+Math.max(a,b);
      let e=index.get(k);
      if(!e){e={id:edges.length,a,b,length:distance(nodes[a],nodes[b]),sources:[],kinds:[]};
        index.set(k,e);edges.push(e);
        adj[a].push({to:b,edgeId:e.id});adj[b].push({to:a,edgeId:e.id});}
      if(!e.sources.includes(s.source))e.sources.push(s.source);
      if(!e.kinds.includes(s.kind))e.kinds.push(s.kind);
      (sourcePieces[s.source]??=[]).push({edgeId:e.id,from:a,to:b});
    }
    const reconstructed=(sourcePieces[s.source]??[]).reduce((sum,p)=>sum+edges[p.edgeId].length,0);
    if(Math.abs(reconstructed-s.L)>EPS*10)fail("lost source geometry "+s.source);
  }
  for(const e of edges)if(e.kinds.includes("bridge")&&e.kinds.length!==1)fail("bridge overlaps dry road");
  // Independent all-pairs audit: no crossing or touching without a shared
  // node, and no remaining positive-length collinear overlap.
  for(let i=0;i<edges.length;i++)for(let j=i+1;j<edges.length;j++){
    const a=edges[i],b=edges[j],p=nodes[a.a],q=nodes[a.b],r=nodes[b.a],s=nodes[b.b];
    if(Math.max(p.x,q.x)+EPS<Math.min(r.x,s.x)||Math.max(r.x,s.x)+EPS<Math.min(p.x,q.x)||
       Math.max(p.y,q.y)+EPS<Math.min(r.y,s.y)||Math.max(r.y,s.y)+EPS<Math.min(p.y,q.y))continue;
    const h=segmentIntersection(p,q,r,s);
    const shared=[a.a,a.b].some(k=>k===b.a||k===b.b);
    if(h.type==="proper"||h.type==="touch"&&!shared)fail("un-noded road intersection");
    if(h.type==="collinear"&&[p,q].some(t=>pointSegmentDistance(t,r,s)<EPS&&
      distance(t,r)>EPS&&distance(t,s)>EPS))fail("un-noded road overlap");
    if(h.type==="collinear"&&[r,s].some(t=>pointSegmentDistance(t,p,q)<EPS&&
      distance(t,p)>EPS&&distance(t,q)>EPS))fail("un-noded road overlap");
  }
  const gateNodes=openings.map(o=>{
    const n=nodes.find(n=>distance(n,o.point)<=EPS);if(!n)fail("missing gate opening node");
    return {gateId:o.gateId,nodeId:n.id};
  });
  return {nodes, edges, adj, sourcePieces, gateNodes};
}

export function buildActiveRoadGraph(roads, country, openings, mesh) {
  const segments = roads.edges.map(e => ({
    a: roads.nodes[e.a], b: roads.nodes[e.b], source: "plan:" + e.id, kind: e.kind
  }));
  for (const r of country) for (let i = 1; i < r.points.length; i++) {
    segments.push({a: r.points[i-1], b: r.points[i],
      source: "country:" + r.id + ":" + (i-1), kind: "country"});
  }
  const graph = nodeRoadSegments(segments, openings);
  const countryLinks=country.map(r=>({
    id:r.id,exitNodeId:r.exitNodeId,gateIds:r.gateIds,bridgeIds:r.bridgeIds,
    segmentCount:r.points.length-1,end:r.points.at(-1)
  }));
  return traceBoundaryPieces({...graph, countryLinks}, roads, mesh);
}

// Confirm that the actual, split roads still carry every planned crossing.
// A deck drawn as a dead end cannot pass this check.
export function auditSelectedRoads(plan,graph,blocked=[]){
  const {nodes,adj,sourcePieces}=graph;
  const start=nodes.findIndex(n=>distance(n,plan.graph.nodes[plan.plazaNodeId])<=EPS);
  if(start<0)fail("Plaza missing from selected roads");
  const seen=new Set([start]);
  for(const id of seen)for(const step of adj[id])seen.add(step.to);
  if(seen.size!==nodes.length)fail("Selected road component is disconnected");
  // A connected deck can still lead to a dead end. Verify the hand-off
  // between each final urban edge and its first countryside edge after noding.
  const outlets=[];
  function checkOutlet(exit,r,owner,id){
    if(!exit||!r||r.nodeIds.at(-1)!==exit.nodeId||
       distance(plan.graph.nodes[exit.nodeId],exit.point)>EPS)
      fail("Missing boundary exit for "+id);
    const end=sourcePieces["plan:"+r.edgeIds.at(-1)];
    const link=graph.countryLinks.find(c=>c.exitNodeId===exit.nodeId&&c[owner].includes(id));
    const start=link&&sourcePieces["country:"+link.id+":0"]?.[0]?.from;
    if(!end?.length||start==null||distance(nodes[start],exit.point)>EPS||
       (start!==end[0].from&&start!==end.at(-1).to))
      fail("Disconnected countryside continuation for "+id);
    let v=start;
    for(let i=0;i<link.segmentCount;i++){
      const pieces=sourcePieces["country:"+link.id+":"+i];
      if(!pieces?.length)fail("Missing countryside segment for "+id);
      for(const part of pieces){
        if(part.from!==v||!adj[v].some(s=>s.edgeId===part.edgeId&&s.to===part.to))
          fail("Broken countryside route for "+id);
        v=part.to;
      }
    }
    if(distance(nodes[v],link.end)>EPS)fail("Detached road end for "+id);
    outlets.push({intentId:r.intentId,exitNodeId:exit.nodeId,countryId:link.id,
      startNodeId:start,endNodeId:v});
  }
  for(const exit of plan.exits){
    // A blocked gate is reported as incomplete and can trigger a site retry.
    if(blocked.includes(exit.gateId))continue;
    const r=plan.roads.find(r=>r.intentId==="gate_"+exit.gateId+"_exit");
    checkOutlet(exit,r,"gateIds",exit.gateId);
  }  
  const crossings=[];
  for(const bridge of plan.bridges){
    const r=plan.roads.find(r=>r.intentId==="bridge_"+bridge.id);
    const i=r?.edgeIds.indexOf(bridge.edgeId)??-1;
    if(!r||r.nodeIds[0]!==plan.plazaNodeId||i<1||i+2>=r.edgeIds.length)
      fail("Incomplete bridge route "+bridge.id);
    const sequence=r.edgeIds.slice(i-1,i+2);
    const parts=sequence.map(id=>sourcePieces["plan:"+id]);
    if(parts.some(p=>!p?.length)||
       plan.graph.edges[sequence[0]].kind!=="bankApproach"||
       plan.graph.edges[sequence[2]].kind!=="bankApproach")
      fail("Missing bank approach "+bridge.id);
    // Check both endpoints in the split graph, even on a reversed route.
    const deck=parts[1],ends=[deck[0].from,deck.at(-1).to];
    for(const [k,id] of bridge.nodeIds.entries()){
      const v=ends[k];
      const incident=adj[v].some(s=>graph.edges[s.edgeId].sources.some(source=>
        source==="plan:"+sequence[0]||source==="plan:"+sequence[2]));
      if(!incident||distance(nodes[v],plan.graph.nodes[id])>EPS)
        fail("Detached landing "+bridge.id);
    }
    crossings.push(bridge.id);
    const exit=plan.bridgeExits.find(e=>e.bridgeId===bridge.id);
    checkOutlet(exit,r,"bridgeIds",bridge.id);    
  }
  return {ok:true,reachableNodes:seen.size,crossings,outlets};
}
