// Boundary-only routes on the current dry mesh.
import {gateCrossings} from "./natural_gate_plan.js";
import {polygon,polygonArea,intersection} from "../../geom/polygon_ops.js";
import {areaQuery,distance,point,auditNaturalFortress} from "../terrain/natural_clearance.js";
import {routeNaturalGraph} from "../mesh/city_mesh/natural_graph_view.js";
import {deckIsWet} from "./natural_transport.js";
import {buildWetMask} from "../terrain/wet_mask.js";
import {buildGateDistance} from "./natural_gate_distance.js";
import {bridgeExitChoices} from "./natural_route_alternatives.js";
import {matchesGrowth,ROAD_STRETCH} from "../terrain/corridors.js";

const PAD=1.5,EPS=1e-6;
const unit=(a,b)=>{const L=distance(a,b);return L>EPS?{x:(b.x-a.x)/L,y:(b.y-a.y)/L}:null;};
const move=(p,v,d)=>({x:p.x+d*v.x,y:p.y+d*v.y});
export function planNaturalPrimaryRoads({partition,transport,fort,anchors,gates,plazaWardId,citadelWardId,primaryGateId,previous,previousEnvelope,fortressAudit}){
  const base=transport.base,clearance=fortressAudit ?? auditNaturalFortress({partition,...fort});
  const {curtain,bastions,glacis,ravelins=[],citadel}=fort;
  const dry=areaQuery(partition.dryPolygons),wet=areaQuery(partition.wetPolygons);
  const inside=areaQuery(polygon(curtain)),outside=areaQuery(polygon(glacis));
  const cit=areaQuery(polygon(citadel));
  const obstacles=[...bastions,...ravelins].map(r=>areaQuery(polygon(r)));
  const unobstructed=(a,b,pad=PAD)=>obstacles.every(o=>o.outside(a,b,pad));
  // Reject impossible fortress approaches before scanning detailed banks.
  const regular=(z,a,b)=>
    (z==="inner" ? inside.inside(a,b,PAD)&&cit.outside(a,b,PAD) :
      outside.outside(a,b,PAD)) &&
    unobstructed(a,b)&&dry.inside(a,b)&&wet.outside(a,b,PAD);
  const nodes=base.nodes.map(n=>({...n,zone:null})),edges=[],adj=nodes.map(()=>[]);
  const graph={nodes,edges,adj},errors=[],roads=[],bridges=[],gateBindings=[];
  const node=(p,kind,zone)=>{const id=nodes.length;nodes.push({...point(p),id,kind,zone});
    adj.push([]);return id;};
  function edge(a,b,kind,extras={}){
    if(a===b||distance(nodes[a],nodes[b])<EPS)return null;
    const existing=adj[a].find(e=>e.to===b);
    if(existing)return existing.edgeId;
    const id=edges.length,length=distance(nodes[a],nodes[b]);
    edges.push({id,a,b,length,kind,sourceEdgeId:null,...extras});
    adj[a].push({to:b,length,edgeId:id});adj[b].push({to:a,length,edgeId:id});return id;
  }
  // Keep the original natural vertex ID space. Wet bank and perimeter
  // links cannot become ordinary streets just because they bound dry faces.
  for(const n of nodes){
    if(regular("inner",n,n))n.zone="inner";
    else if(regular("outer",n,n))n.zone="outer";
  }
  // A directed interval names the actual straight sample in the dry mesh.
  const permitted = base.edges.filter(e =>
    e.kind === "shared" || e.kind === "protectedInterface");
  const incident = nodes.map(() => []);
  const other = (e,id) => e.a === id ? e.b : e.a;
  function segment(e, a, b, kind, extra = {}) {
    const t = i => i === e.a ? 0 : i === e.b ? 1 :
      distance(nodes[e.a], nodes[i]) / e.length;
    const t0=t(a), t1=t(b);
    return edge(a,b,kind,{sourceEdgeId:e.id,t0,t1,direction:t1>t0?1:-1,...extra});
  }
  for (const e of permitted) {
    incident[e.a].push(e);
    incident[e.b].push(e);
    const a = nodes[e.a], b = nodes[e.b];
    if (a.zone && a.zone === b.zone && regular(a.zone,a,b)) {
      segment(e,e.a,e.b,"wardBoundary");
    }
  }
  const rim = new Set(base.edges.filter(e => e.kind === "outerBoundary")
    .flatMap(e => [e.a,e.b]));
  function reach(start) {
    const seen = new Set(start);
    for (const v of seen) for (const s of adj[v]) seen.add(s.to);
    return seen;
  }
  const exterior = reach([...rim].filter(i => adj[i].length));
  const entrances = (wardId,anchor) => base.cells
    .find(c => c.kind === "inner" && c.wardId === wardId)
    .rings.flatMap(r => r.nodeIds)
    .filter(i => nodes[i].zone === "inner" && adj[i].length)
    .sort((a,b) => distance(nodes[a],anchor)-distance(nodes[b],anchor) || a-b);
  const plazas = entrances(plazaWardId, anchors.plaza);
  const citadels = entrances(citadelWardId, anchors.citadel);
  const seen = new Set();
  let plaza, citadelNode, interior = new Set();
  for (const start of plazas) {
    if (seen.has(start)) continue;
    const connected=reach([start]);
    for (const id of connected) seen.add(id);
    if (connected.size > interior.size) {
      plaza=start;
      interior=connected;
    }
  }
  if (plaza==null) throw Error("No accessible plaza ward entrance");
  citadelNode=citadels.find(i=>i!==plaza && interior.has(i));
  if (citadelNode==null) throw Error("No connected citadel entrance");
  const centre = anchors.centre, gatesById = new Map();
  const requestedGateId = primaryGateId;
  const measureGate = buildGateDistance(base,citadelWardId,inside);
  const clear = (a,b) => cit.outside(a,b,PAD) && unobstructed(a,b) &&
    dry.inside(a,b) && wet.outside(a,b,PAD);
  // The passage alone may cross the curtain and moat. Walk the mesh
  // to the first clear street on each side. Do not tunnel under a bastion.
  function approach(start, inner) {
    const target = inner ? interior : exterior;
    const queue = [{id:start, steps:[], length:0}], seen = new Set([start]);
    for (const path of queue) {
      if (target.has(path.id)) return path;
      if (adj[path.id].length) continue;
      for (const e of incident[path.id]) {
        const id = other(e,path.id), a=nodes[path.id], b=nodes[id];
        if (seen.has(id) || path.length+e.length > 95 || !clear(a,b)) continue;
        if (inner ? !inside.inside(a,b) : !inside.outside(a,b)) continue;
        seen.add(id);
        queue.push({id,steps:[...path.steps,{e,from:path.id,to:id}],
          length:path.length+e.length});
      }
    }
    return null;
  }
  const candidates = [];
  for (const p of gateCrossings(base,curtain)) {
    const e = base.edges[p.source];
    if (!clear(nodes[e.a],nodes[e.b])) continue;
    const left=approach(p.inner,true), right=approach(p.outer,false);
    if (!left || !right) continue;
    const separation=measureGate(p,nodes[left.id]);
    candidates.push({p,e,left,right,separation});
  }
  const taken = new Set();
  const order = gates.slice().sort((a,b) =>
    Number(b.idx===requestedGateId)-Number(a.idx===requestedGateId));
  for (const g of order) {
    const old = previous?.gates.find(q=>q.gateId===g.idx);
    const valid = candidates.filter(({p,e,left,right,separation}) =>
      (!old || distance(p,old.point)<EPS) &&
      (g.idx!==requestedGateId || separation.ok) &&
      gateBindings.every(b=>distance(p,b.point)>=15) && !taken.has(e.id) &&
      [...left.steps,...right.steps].every(s=>!taken.has(s.e.id)));
    valid.sort((a,b)=>distance(a.p,g)-distance(b.p,g)||a.e.id-b.e.id);
    if (!valid.length) throw Error("No clear boundary passage for gate "+g.idx+
      " ("+candidates.length+" usable crossings)");
    const {p,e,left,right,separation}=valid[0];
    const id=node(p,"gate",null), links=[];
    function bind(side,first,path) {
      const add=(sample,a,b)=>{
        taken.add(sample.id);
        links.push(segment(sample,a,b,"gatePassage",{gateId:g.idx,gateSide:side}));
      };
      add(e,id,first);
      for (const s of path.steps) add(s.e,s.from,s.to);
    }
    bind("inner",p.inner,left);
    bind("outer",p.outer,right);
    const gate={gateId:g.idx,point:point(p),originalPoint:point(g),
      relocated:distance(g,p)>EPS,separation,initialSteps:separation.steps,
      nodeId:id,innerNodeId:left.id,outerNodeId:right.id,edgeIds:links};
    gateBindings.push(gate); gatesById.set(g.idx,gate);
  }
  // Every approach starts at a real bank junction. Taper only the
  // terminal part. Verify all three sides against the dry polygon.
  function bankApproach(l) {
    const bank=base.edges[l.edgeId], id=l.t===0?bank.a:bank.b;
    if ((l.t!==0 && l.t!==1) || distance(nodes[id],l.point)>EPS) return null;
    for (const e of incident[id]) {
      const goal=other(e,id), a=nodes[id], b=nodes[goal];
      if (!exterior.has(goal) || e.length<1.6 || !outside.outside(a,b,PAD) ||
          !unobstructed(a,b) || !dry.inside(a,b) || !wet.outside(a,b,0,true)) continue;
      const d=unit(a,b), n={x:-d.y,y:d.x};
      const q=e.length>6 ? move(a,d,Math.min(5,e.length/2)) : b;
      if (!regular("outer",q,b)) continue;
      const taper=polygon([a,move(q,n,PAD),move(q,n,-PAD)]);
      if (polygonArea(taper)-polygonArea(intersection(taper,partition.dryPolygons))>1e-5) continue;
      return {id,e,goal,q,bankEdgeId:l.edgeId};
    }
    return null;
  }
  function bindBank({id,e,goal,q,bankEdgeId}) {
    const mid=q===nodes[goal]?goal:node(q,"bankJunction","outer");
    segment(e,id,mid,"bankApproach",{bankEdgeId});
    if (mid!==goal) segment(e,mid,goal,"wardBoundary");
    return id;
  }
  const parents=Array.from({length:Math.max(...base.faceComponents)+1},(_,i)=>i);
  const root=i=>{while(parents[i]!==i)i=parents[i];return i;};
  const oldBridge=new Set(previous?.bridges.map(b=>b.id)??[]);
  const tried=[], occupied=new Set();
  if (transport.audit.bridgesEnabled) for (const c of transport.bridgeCandidates) {
    const [a,b]=c.componentIds.map(root);
    if (a===b) continue;
    const sides=c.landings.map(bankApproach);
    if (sides.some(v=>!v || occupied.has(v.id))) {tried.push(c.id);continue;}
    const [u,v]=c.landings.map(l=>l.point);
    if (!deckIsWet(u,v,partition.wetPolygons) ||
        !outside.outside(u,v,PAD) || !unobstructed(u,v)) continue;
    const ids=sides.map(bindBank);
    ids.forEach(i=>occupied.add(i));
    const edgeId=edge(ids[0],ids[1],"bridge",{bridgeId:c.id,featureId:c.featureId});
    bridges.push({...c,nodeIds:ids,edgeId,approachPoints:sides.map(s=>point(s.q))});
    parents[b]=a;
  }
  let dock=null;
  if (transport.audit.hasDock) {
    const connected=reach([plaza]);
    for (const c of transport.dockCandidates) {
      if (previous?.dock && previous.dock.id!==c.id) continue;
      const s=bankApproach(c.landing);
      if (!s || occupied.has(s.id) || !connected.has(s.goal)) continue;
      dock={...c,nodeId:bindBank(s),approachPoint:point(s.q)};break;
    }
    if (!dock) errors.push("No reachable dock on a shared boundary");
  }
  // The edge list is complete here. Reuse one filtered adjacency list
  // for each gate and side while trying different destinations.
  const networks=new Map();
  function route(a,b,scope=null,gateId=null){
    if(!scope)return routeNaturalGraph(graph,a,b);
    const allowed=e=>{
      if(e.kind==="gatePassage")return e.gateId===gateId && e.gateSide===scope;
      return nodes[e.a].zone===scope&&nodes[e.b].zone===scope;
    };
    const key=scope+":"+gateId;
    if (!networks.has(key)) {
      networks.set(key,{...graph,adj:adj.map(list=>list.filter(s=>allowed(edges[s.edgeId])))});
    }
    return routeNaturalGraph(networks.get(key),a,b);
  }
  function road(intentId,a,b,scope=null,gateId=null){
    if(a==null||b==null){errors.push("Missing "+intentId+" endpoint");return null;}
    const r=route(a,b,scope,gateId);
    if(!r){errors.push("Disconnected "+intentId);return null;}
    return recordRoad(intentId,r);
  }
  function recordRoad(intentId,r){    
    const out={intentId,...r,polyline:r.nodeIds.map(id=>point(nodes[id]))};
    roads.push(out);return out;
  }
  let primary=gatesById.get(requestedGateId);
  if(!primary?.separation.ok && !previous){
    primary=gateBindings.filter(g=>g.separation.ok)
      .sort((a,b)=>b.separation.steps-a.separation.steps || a.gateId-b.gateId)[0];
  }
  if(!primary?.separation.ok)errors.push("No eligible primary gate at least two junctions from Citadel");
  primaryGateId=primary?.gateId??requestedGateId;
  const gateAudit={requestedGateId,gateId:primaryGateId,steps:primary?.separation.steps??null,
    ok:primary?.separation.ok===true};
  road("gate_plaza",primary?.nodeId,plaza,"inner",primaryGateId);
  road("plaza_citadel",plaza,citadelNode,"inner");
  if(transport.audit.hasDock)road("plaza_docks",plaza,dock?.nodeId);
  // Reach actual dry outer boundary nodes, not a water-bank point or an
  // invented intersection on the old fixed envelope.
  const exitIds=[...new Set(base.edges.filter(e=>e.kind==="outerBoundary").flatMap(e=>[e.a,e.b]))]
    .filter(i=>nodes[i].zone==="outer");
  const priorEnvelope=previousEnvelope?areaQuery(polygon(previousEnvelope)):null;
  // A clipped city wet mask can hide water immediately beyond an exit.
  // Query a larger window of the SAME immutable geography before choosing
  // an exit, including enough room for a full-width tangent continuation.
  const pad=32,xs=partition.envelope.map(p=>p.x),ys=partition.envelope.map(p=>p.y);
  const x0=Math.min(...xs)-pad,x1=Math.max(...xs)+pad;
  const y0=Math.min(...ys)-pad,y1=Math.max(...ys)+pad;
  const frame=[{x:x0,y:y0},{x:x1,y:y0},{x:x1,y:y1},{x:x0,y:y1}];
  const worldWet=areaQuery(buildWetMask(partition.worldWater,frame).polygons);
  const construction=areaQuery(polygon(partition.envelope));
  function exteriorStart(g,c){
    const r=route(g.outerNodeId,c.i,"outer",g.gateId);
    if(!r||r.nodeIds.length<2)return false;
    const p=nodes[c.i],v=unit(nodes[r.nodeIds.at(-2)],p);
    if(!v)return false;
    const q=move(p,v,3);
    return construction.outside(p,q,0,true)&&worldWet.outside(p,q,PAD);
  }    
  const exits=[];
  for(const g of gateBindings){
    if(g.gateId!==primaryGateId)road("gate_"+g.gateId+"_plaza",g.nodeId,plaza,"inner",g.gateId);
    const origin=nodes[g.nodeId],v=unit(centre,origin);
    const corridor=partition.growthRoads?.find(r=>r.gateId===g.gateId);
    const candidates=exitIds.filter(i=>matchesGrowth(nodes[i],corridor,partition)).map(i=>{
      const q=nodes[i],u=unit(centre,q),alignment=u&&v?u.x*v.x+u.y*v.y:0;
      const deviation=corridor ? distance(corridor.points.at(-1),q) : 0;
      return {i,score:distance(origin,q)+110*(1-alignment)+.75*deviation};
    }).sort((a,b)=>a.score-b.score||a.i-b.i);
    const best=candidates.find(c=>exteriorStart(g,c));
    if(!best){errors.push("No dry exit "+g.gateId);continue;}
    exits.push({gateId:g.gateId,nodeId:best.i,point:point(nodes[best.i])});
    road("gate_"+g.gateId+"_exit",g.nodeId,best.i,"outer",g.gateId);
  }
  const isolated=parents.map((_,i)=>i).filter(i=>root(i)!==root(base.homeComponentId));
  // Keep both real approaches. The far-bank search adds the remaining
  // ward edges up to the final exit.
  for (const bridge of bridges) {
    let crossing=null;
    for (const id of bridge.nodeIds) {
      const taper=adj[id].find(s=>edges[s.edgeId].kind==="bankApproach");
      if (!taper) continue;
      const path=route(plaza,taper.to);
      if (path?.edgeIds.includes(bridge.edgeId) && path.edgeIds.includes(taper.edgeId)) {
        crossing=path; break;
      }
    }
    if (!crossing) errors.push("Missing through route for bridge "+bridge.id);
    else recordRoad("bridge_"+bridge.id,crossing);
  }
  if(transport.audit.bridgesEnabled&&isolated.length)errors.push("Unbridged dry components "+isolated.join(","));
  if(!clearance.ok)errors.push("Final natural fortress clearance failed");
  const lostGateIds=(previous?.gates??[]).filter(g=>!gateBindings.some(q=>
    q.gateId===g.gateId&&distance(q.point,g.point)<1e-5)).map(g=>g.gateId);
  const lostBridgeIds=[...oldBridge].filter(id=>!bridges.some(b=>b.id===id));
  const lostDockId=previous?.dock&&previous.dock.id!==dock?.id?previous.dock.id:null;
  const primaryExit=exits.find(e=>e.gateId===primaryGateId)??null;
  const exitExpanded=priorEnvelope&&primaryExit?!priorEnvelope.has(primaryExit.point,true):null;
  if(previous?.audit.ok&&(lostGateIds.length||lostBridgeIds.length||lostDockId))
    errors.push("Previously accepted natural transport station changed");
  if(previous?.audit.ok&&exitExpanded!==true)errors.push("Natural primary exit missed expansion");
  const plan={graph,roads,bridges,dock,gates:gateBindings,exits,plazaNodeId:plaza,citadelNodeId:citadelNode,primaryExit,
    audit:{ok:errors.length===0,errors,clearance,gateAudit,isolatedComponents:isolated,rejectedBridgeIds:tried,  
                 lostGateIds,lostBridgeIds,lostDockId,exitExpanded}};  
  if(!previous&&plan.audit.ok){
    // Use the first approved gate routes and the shortest safe through
    // route on each far bank. Interior roads and dock access end in town.
    const links=exits.map(exit=>({exit,road:roads.find(r=>r.intentId==="gate_"+exit.gateId+"_exit")}));
    for(const choices of bridgeExitChoices(plan,base,partition,worldWet.mp))links.push(choices[0]);
    plan.growthRoads=links.map(({exit,road})=>{
      const p=exit.point,v=unit(road.polyline.at(-2),p);
      if(!v)throw Error("[natural] invalid exit direction");
      return {gateId:exit.gateId,bridgeId:exit.bridgeId,point:p,points:[p,move(p,v,ROAD_STRETCH)]};
    });
  }
  return plan;

}
