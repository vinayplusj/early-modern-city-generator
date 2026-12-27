// Post-fortress road plan on natural geometry. Additional connectors are
// explicit transport overlay links; they are never disguised as ward edges.
import {polygon,polygonArea,intersection} from "../../geom/polygon_ops.js";
import {areaQuery,distance,mix,point,auditNaturalFortress} from "../terrain/natural_clearance.js";
import {routeNaturalGraph} from "../mesh/city_mesh/natural_graph_view.js";
import {deckIsWet} from "./natural_transport.js";
import {buildWetMask} from "../terrain/wet_mask.js";
import {buildGateDistance} from "./natural_gate_distance.js";
import {bridgeExitChoices} from "./natural_route_alternatives.js";
import {matchesGrowth,ROAD_STRETCH} from "../terrain/corridors.js";

const PAD=1.5,EPS=1e-6;
const unit=(a,b)=>{const L=distance(a,b);return L>EPS?{x:(b.x-a.x)/L,y:(b.y-a.y)/L}:null;};
const move=(p,v,d)=>({x:p.x+d*v.x,y:p.y+d*v.y});
const rotate=(v,a)=>({x:v.x*Math.cos(a)-v.y*Math.sin(a),y:v.x*Math.sin(a)+v.y*Math.cos(a)});
const angles=[0,.20,-.20,.40,-.40,.65,-.65,1,-1,1.25,-1.25,1.45,-1.45,1.65,-1.65];
const ringEdges=r=>r.map((a,i)=>[a,r[(i+1)%r.length]]);
export function planNaturalPrimaryRoads({partition,transport,fort,anchors,gates,citadelWardId,primaryGateId,previous,previousEnvelope}){
  const base=transport.base,clearance=auditNaturalFortress({partition,...fort});
  const {curtain,wall,bastions,ditch,glacis,ravelins=[],citadel}=fort;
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
  for(const e of base.edges){
    const a=nodes[e.a],b=nodes[e.b];
    if(a.zone&&a.zone===b.zone&&["shared","protectedInterface"].includes(e.kind)&&regular(a.zone,a,b))
      edge(e.a,e.b,"wardBoundary",{sourceEdgeId:e.id});
  }
  // Safe waypoints from the actual mesh; supplemental connectors are
  // recorded separately and tested against the same physical domain.
  const pools={inner:nodes.filter(n=>n.zone==="inner").map(n=>n.id),
    outer:nodes.filter(n=>n.zone==="outer").map(n=>n.id)};
  // Near a citadel or fortress curve, safe ward vertices can be too sparse.
  // These audited interior waypoints provide explicit short access links
  // around the citadel without treating fortress walls as streets.
  for(const [ring,c,sign,step] of [[citadel,anchors.citadel,1,1],[curtain,anchors.centre,-1,8]]){
    for(let i=0;i<ring.length;i+=step){
      const p=ring[i],v=unit(c,p);if(!v)continue;
      for(const margin of [4,8]){
        const q=move(p,v,sign*margin);
        if(regular("inner",q,q)){
          pools.inner.push(node(q,"clearanceWaypoint","inner"));break;
        }
      }
    }
  }
  function options(p,z,limit=6,exclude=-1){
    const ranked=pools[z].filter(i=>i!==exclude&&distance(p,nodes[i])>EPS)
      .map(i=>({i,d:distance(p,nodes[i])})).sort((a,b)=>a.d-b.d||a.i-b.i);
    const chosen=[];
    for(const q of ranked)if(regular(z,p,nodes[q.i])){
      chosen.push(q.i);if(chosen.length===limit)break;
    }
    return chosen;
  }
  // Reconnect clipped boundary paths with short, physically valid links.
  // No use of water bank segments, and no joining through a fortress barrier.
  for(const z of ["inner","outer"])for(const i of pools[z]){
    if(adj[i].length>=2&&nodes[i].kind!=="clearanceWaypoint")continue;
    for(const j of options(nodes[i],z,5,i))edge(i,j,"dryConnector");
  }
  function attach(p,z,kind,extras={}){
    if(!regular(z,p,p))return null;
    const targets=options(p,z);
    if(!targets.length)return null;
    const id=node(p,kind,z);
    for(const j of targets)edge(id,j,"dryConnector",extras);
    return id;
  }
  // Select a genuine plaza point, not a vertex ID borrowed from the fixed mesh.
  const plaza=attach(anchors.plaza,"inner","plaza");
  if(plaza==null)errors.push("No clear plaza access");
  const innerReachable=new Set(plaza==null?[]:[plaza]);
  for(const i of innerReachable)for(const step of adj[i])
    if(nodes[step.to].zone==="inner")innerReachable.add(step.to);
  const linkedInside=q=>options(q,"inner").some(i=>innerReachable.has(i));
  const centre=anchors.centre;
  const gatesById=new Map();
  const measureGate=buildGateDistance(base,citadelWardId,inside);
  const requestedGateId=primaryGateId;
  // Allow exactly one dedicated gate passage across the fortress exclusion.
  // Each side is checked against the actual curtain and other obstacles.
  function passage(p){
    const out=unit(centre,p);
    let inner=null,outer=null;
    if(out)for(const angle of angles){
      const d=rotate(out,angle);
      for(const r of [3,5,8,12,16,22,30,40,50]){
        const q=move(p,d,-r);
        if(!regular("inner",q,q)||!inside.inside(p,q)||!cit.outside(p,q,PAD)||
          !wet.outside(p,q,PAD)||!unobstructed(p,q,PAD)||!linkedInside(q))continue;
        inner=q;break;
      }
      if(inner)break;
    }
    if(!inner)return null;
    for(const angle of angles){
      const d=rotate(out,angle);
      for(let r=5;r<=95;r+=2){
        const q=move(p,d,r);
        if(!regular("outer",q,q)||!inside.outside(p,q,0,true)||!dry.inside(p,q)||
          !wet.outside(p,q,PAD)||!unobstructed(p,q,PAD)||!options(q,"outer",1).length)continue;
        outer=q;break;
      }
      if(outer)break;
    }
    return inner&&outer?{p,inner,outer}:null;
  }
  for(const g of gates){
    // Preserve the committed natural gate point if it remains safe. If an
    // inherited fixed-bank gate conflicts with the citadel, relocate it to a
    // nearby exact curtain station in the natural plan, not the legacy map.
    const priorGate=previous?.gates.find(q=>q.gateId===g.idx);
    const pinned=priorGate?.point;
    const original=point(g);
    const nearby=ringEdges(curtain).map(([a,b])=>mix(a,b,.5))
      .filter(p=>distance(p,original)<=150)
      .sort((a,b)=>distance(a,original)-distance(b,original));
    const choices=pinned?[pinned]:[original,...nearby];
    const found=choices.filter(p=>!gates.some(h=>h.idx!==g.idx&&distance(p,h)<15)&&
       !gateBindings.some(h=>distance(p,h.point)<15));
    let selected=null, firstClear=null;
    for(const p of found){
      const candidate=passage(p);
      if(!candidate)continue;
      const separation=measureGate(p,candidate.inner);
      firstClear??={...candidate,separation};
      if(g.idx!==requestedGateId || separation.ok){
        selected={...candidate,separation};
        break;
      }
    }
    // A safe but close gate can still serve as a secondary gate.
    selected??=firstClear;
    if(!selected){errors.push("No clear gate passage "+g.idx);continue;}
    const {p,inner,outer}=selected;
    const i=attach(inner,"inner","gateInner"),o=attach(outer,"outer","gateOuter");
    if(i==null||o==null){errors.push("No gate links "+g.idx);continue;}
    const id=node(p,"gate",null);
    const links=[edge(i,id,"gatePassage",{gateId:g.idx}),edge(id,o,"gatePassage",{gateId:g.idx})];
    const item={gateId:g.idx,point:p,originalPoint:original,relocated:distance(p,original)>EPS,
      separation:selected.separation,initialSteps:priorGate?.initialSteps??firstClear.separation.steps,                
      nodeId:id,innerNodeId:i,outerNodeId:o,edgeIds:links};
    gateBindings.push(item);gatesById.set(g.idx,item);
  }
  // Citadel access terminates on its own boundary: no civilian street
  // through the citadel. Prefer the closest auditable entrance to the plaza.
  let citadelNode=null;
  const citCandidates=ringEdges(citadel).flatMap(([a,b])=>[mix(a,b,.5),a])
    .sort((a,b)=>distance(a,anchors.plaza)-distance(b,anchors.plaza));
  for(const p of citCandidates){
    const v=unit(anchors.citadel,p);if(!v)continue;
    for(const angle of angles){
      const q=move(p,rotate(v,angle),4);
      if(!regular("inner",q,q)||!cit.outside(p,q,0,true)||
        !inside.inside(p,q,PAD)||!wet.outside(p,q,PAD)||!unobstructed(p,q,PAD)||!linkedInside(q))continue;
      const i=attach(q,"inner","citadelApproach");
      citadelNode=node(p,"citadelEntrance",null);edge(i,citadelNode,"citadelAccess");break;
    }
    if(citadelNode!=null)break;
  }
  if(citadelNode==null)errors.push("No clear citadel entrance");
  // A terminal taper is allowed at the precise bank. Its dry-side point
  // must accommodate the complete road half-width; the entire taper is dry.
  function bankApproach(landing,preferred){
    for(const angle of angles){
      const d=rotate(preferred,angle);
      for(const depth of [5,8,12]){
        const q=move(landing.point,d,depth);
        if(!regular("outer",q,q)||!dry.inside(landing.point,q)||
          !wet.outside(landing.point,q,0,true)||!outside.outside(landing.point,q,PAD)||
          !unobstructed(landing.point,q)||!options(q,"outer",1).length)continue;
        const n={x:-d.y,y:d.x};
        const taper=polygon([landing.point,move(q,n,PAD),move(q,n,-PAD)]);
        if(polygonArea(taper)-polygonArea(intersection(taper,partition.dryPolygons))>1e-5)continue;
        return q;
      }
    }
    return null;
  }
  function addBank(landing,q,kind){
    const approach=attach(q,"outer",kind+"Approach");
    const id=node(landing.point,kind,null);
    edge(id,approach,"bankApproach",{bankEdgeId:landing.edgeId});
    return id;
  }
  const parents=Array.from({length:Math.max(...base.faceComponents)+1},(_,i)=>i);
  const root=i=>{while(parents[i]!==i)i=parents[i];return i;};
  const oldBridge=new Set(previous?.bridges.map(b=>b.id)??[]);
  const candidates=transport.bridgeCandidates.slice().sort((a,b)=>
    Number(oldBridge.has(b.id))-Number(oldBridge.has(a.id))||a.score-b.score||a.id.localeCompare(b.id));
  const tried=[];
  if(transport.audit.bridgesEnabled)for(const c of candidates){
    const [a,b]=c.componentIds.map(root);if(a===b)continue;
    const [l,r]=c.landings,v=unit(r.point,l.point);if(!v)continue;
    const q1=bankApproach(l,v),q2=bankApproach(r,{x:-v.x,y:-v.y});
    if(!q1||!q2||!deckIsWet(l.point,r.point,partition.wetPolygons)||
      !outside.outside(l.point,r.point,PAD)||!unobstructed(l.point,r.point,PAD)){
      tried.push(c.id);continue;
    }
    const id1=addBank(l,q1,"bridgeLanding"),id2=addBank(r,q2,"bridgeLanding");
    const edgeId=edge(id1,id2,"bridge",{bridgeId:c.id,featureId:c.featureId});
    bridges.push({...c,nodeIds:[id1,id2],edgeId,approachPoints:[q1,q2]});parents[b]=a;
  }
  let dock=null;
  if(transport.audit.hasDock){
    const list=transport.dockCandidates.slice().sort((a,b)=>
      Number(b.id===previous?.dock?.id)-Number(a.id===previous?.dock?.id)||a.score-b.score||a.id.localeCompare(b.id));
    for(const c of list){
      const l=c.landing;
      // Ring orientation: the left normal of the face half-edge points to dry land.
      const e=base.edges[l.edgeId],f=base.cells[e.faceIds[0]];
      const ring=f.rings.find(r=>r.edgeIds.includes(e.id)),i=ring.edgeIds.indexOf(e.id);
      const a=base.nodes[ring.nodeIds[i]],b=base.nodes[ring.nodeIds[(i+1)%ring.nodeIds.length]];
      const v=unit(a,b);if(!v)continue;
      const q=bankApproach(l,{x:-v.y,y:v.x});if(!q)continue;
      if(plaza==null||!options(q,"outer").some(i=>routeNaturalGraph(graph,plaza,i)))continue;
      const id=addBank(l,q,"dock");
      dock={...c,nodeId:id,approachPoint:q};break;
    }
    if(!dock)errors.push("No reachable clear dock");
  }
  function route(a,b,scope=null,gateId=null){
    if(!scope)return routeNaturalGraph(graph,a,b);
    const allowed=e=>{
      if(e.kind==="gatePassage")return e.gateId===gateId&&
        [e.a,e.b].some(i=>nodes[i].zone===scope);
      if(e.kind==="citadelAccess")return scope==="inner";
      return nodes[e.a].zone===scope&&nodes[e.b].zone===scope;
    };
    const scoped={...graph,adj:adj.map(list=>list.filter(s=>allowed(edges[s.edgeId])))};
    return routeNaturalGraph(scoped,a,b);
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
  const best =
    candidates.find(c => exteriorStart(g,c)) ??
    candidates.find(c =>
      route(g.outerNodeId,c.i,"outer",g.gateId)
    );
    if(!best){errors.push("No dry exit "+g.gateId);continue;}
    exits.push({gateId:g.gateId,nodeId:best.i,point:point(nodes[best.i])});
    road("gate_"+g.gateId+"_exit",g.nodeId,best.i,"outer",g.gateId);
  }
  const isolated=parents.map((_,i)=>i).filter(i=>root(i)!==root(base.homeComponentId));
  // Landing order follows the water feature. Either side can face the plaza.
  // attach() inserted dry neighbours in distance order. Route through both
  // tapers to the first actual ward vertex on the opposite bank.
  for(const bridge of bridges){
    const sides=bridge.nodeIds.map(id=>{
      const taper=adj[id].find(step=>edges[step.edgeId].kind==="bankApproach");
      if(!taper)return null;
      const street=adj[taper.to].find(step=>step.to<base.nodes.length&&
        nodes[step.to].zone==="outer"&&edges[step.edgeId].kind==="dryConnector");
      return street ? {edgeId:taper.edgeId,goal:street.to} : null;
    });
    let crossing=null;
    if(plaza!=null&&sides.every(Boolean))for(const side of sides){
      const path=route(plaza,side.goal);
      if(path?.edgeIds.includes(bridge.edgeId)&&
         sides.every(s=>path.edgeIds.includes(s.edgeId))){
        crossing=path;break;
      }
    }
    if(!crossing)errors.push("Missing through route for bridge "+bridge.id);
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
  const plan={graph,roads,bridges,dock,gates:gateBindings,exits,plazaNodeId:plaza,citadelNodeId:citadelNode,    primaryExit,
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
