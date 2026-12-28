// Natural water crossing candidates, independent of the legacy river graph.
import {segmentIntersection} from "../../geom/intersections.js";
import {containsPolygon} from "../../geom/polygon_ops.js";
import {makeNaturalGraphView,buildNaturalTransportGraph,routeNaturalGraph}
  from "../mesh/city_mesh/natural_graph_view.js";
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
const offset=(p,n,t)=>({x:p.x+n.x*t,y:p.y+n.y*t});
const STEP=8, EPS=1e-6;
const rings=mp=>mp.flatMap(p=>[p.outer,...p.holes]);
const segments=rs=>rs.flatMap(r=>r.map((a,i)=>[a,r[(i+1)%r.length]]));
const isHit=h=>h.type==="proper"||h.type==="touch";
function sample(f,s){
  let i=0;
  while(i<f.arcLengths.length-2&&f.arcLengths[i+1]<s)i++;
  return mix(f.points[i],f.points[i+1],
    (s-f.arcLengths[i])/(f.arcLengths[i+1]-f.arcLengths[i]));
}

// Put two Voronoi sites on each bank. Their bisector follows the deck line.
// Only real shared edges surviving the final partition can carry approaches.
export function bankSites(world, components, variant) {
  const byComponent = components.map(() => []);
  const home = world.spec.centre;
  for (let index = 1; index < components.length; index++) {
    const options = [];
    for (const f of world.features) {
      if (f.id === "shoreline") continue;
      for (let station = STEP; station < f.arcLengths.at(-1) - STEP; station += STEP) {
        const p = sample(f, station);
        if (distance(home, p) > 580 ||
            world.junctions.some(j => distance(j.point, p) < 42)) continue;
        const a = sample(f, station - 2), b = sample(f, station + 2);
        const dx = (b.x - a.x) / distance(a, b), dy = (b.y - a.y) / distance(a, b);
        const at = (s, t) => ({ x: p.x + dx*s - dy*t, y: p.y + dy*s + dx*t });
        for (const side of [1, -1]) {
          const pairs = [0, index].map(i => {
            const v = (i ? side : -side) * (f.width / 2 + 15);
            return [at(-18, v), at(18, v)];
          });
          if (!pairs.every((pair, j) => pair.every(q =>
            containsPolygon([components[j ? index : 0]], q)))) continue;
          if (pairs[0].some(q => byComponent[0].some(r => distance(r, q) < 42))) continue;
          options.push({ pairs, cost: Math.abs(distance(p, home) - 195) });
        }
      }
    }
    options.sort((a,b) => a.cost - b.cost);
    if (!options.length) throw Error("No paired bank sites for component " + index);
    const { pairs } = options[(variant * 3) % options.length];
    byComponent[0].push(...pairs[0]);
    byComponent[index].push(...pairs[1]);
  }
  return byComponent;
}

// Check the entire open deck against the actual wet polygon, not just its midpoint.
export function deckIsWet(a,b,wet,wetEdges=segments(rings(wet))){
  const cuts=[0,1];
  for(const [c,d] of wetEdges){
    const h=segmentIntersection(a,b,c,d);
    if(h.type==="collinear") {
      // Parallel collinear supporting lines, even if disjoint: add projected ends.
      const dx=b.x-a.x,dy=b.y-a.y,L2=dx*dx+dy*dy;
      for(const p of [c,d]){
        const t=((p.x-a.x)*dx+(p.y-a.y)*dy)/L2;
        if(t>0&&t<1)cuts.push(t);
      }
    }else if(isHit(h))cuts.push(h.t);
  }
  cuts.sort((a,b)=>a-b);
  for(let i=1;i<cuts.length;i++)if(cuts[i]-cuts[i-1]>EPS&&
    !containsPolygon(wet,mix(a,b,(cuts[i]+cuts[i-1])/2)))return false;
  return true;
}

export function buildNaturalTransport({mesh,partition,bridgesEnabled=true,hasDock=false,previous=null}){
  const base=makeNaturalGraphView(mesh),world=partition.worldWater;
  const bankEdges=base.edges.filter(e=>e.kind==="waterBank");
  const wet=partition.wetPolygons,dry=partition.dryPolygons,wetEdges=segments(rings(wet));
  const bridgeCandidates=[],dockCandidates=[];
  const centre=world.spec.centre;
  // A station is eligible only where a shared dry edge ends at the bank.
  const ends = new Set(base.edges.filter(e => e.kind === "shared")
    .flatMap(e => [e.a, e.b]));
  const seen = new Set();
  for (const e of bankEdges) {
    if (base.faceComponents[e.faceIds[0]] !== base.homeComponentId) continue;
    for (const [t, nodeId] of [e.a, e.b].entries()) {
      if (!ends.has(nodeId) || seen.has(nodeId)) continue;
      seen.add(nodeId);
      const p = base.nodes[nodeId];
      const id = "dock:" + p.x.toFixed(4) + ":" + p.y.toFixed(4);
      dockCandidates.push({id, score:distance(centre,p),
        landing:{edgeId:e.id, t, point:{x:p.x,y:p.y}, componentId:base.homeComponentId}});
    }
  }
  for(const f of world.features){
    if(!bridgesEnabled || f.id==="shoreline")continue;
    const clipped=partition.waterChains.find(c=>c.featureId===f.id);
    for(const chain of clipped?.chains??[]){
      const arc=(s,t)=>f.arcLengths[s.segmentIndex]+t*
        (f.arcLengths[s.segmentIndex+1]-f.arcLengths[s.segmentIndex]);
      const lo=arc(chain[0],chain[0].t0),hi=arc(chain.at(-1),chain.at(-1).t1);
      // Stable world-arc station IDs. Do not restart sampling at the city boundary.
      for(let s=Math.ceil((lo+12)/STEP)*STEP;s<=hi-12;s+=STEP){
        const p=sample(f,s);
        if(world.junctions.some(j=>distance(j.point,p)<30))continue;
        const a=sample(f,s-2),b=sample(f,s+2),L=distance(a,b);
        if(L<EPS||!containsPolygon(wet,p))continue;
        const n={x:-(b.y-a.y)/L,y:(b.x-a.x)/L},span=f.width;
        const from=offset(p,n,-span),to=offset(p,n,span);
        const hits=[];
        for(const e of bankEdges){
          const h=segmentIntersection(from,to,base.nodes[e.a],base.nodes[e.b]);
          if(!isHit(h))continue;
          const signed=(2*h.t-1)*span;
          if(Math.abs(signed)<EPS||Math.abs(signed)>f.width*.85)continue;
          const t = distance(h.p,base.nodes[e.a]) < 1e-5 ? 0 :
            distance(h.p,base.nodes[e.b]) < 1e-5 ? 1 : null;
          const id = t === 0 ? e.a : e.b;
          if (t == null || !ends.has(id)) continue;
          const { x, y } = base.nodes[id];
          hits.push({edgeId:e.id,t,point:{x,y},signed,
            componentId:base.faceComponents[e.faceIds[0]]});
        }
        const landing=side=>{
          const hit=hits.filter(h=>h.signed*side>0).sort((a,b)=>
            Math.abs(a.signed)-Math.abs(b.signed)||a.edgeId-b.edgeId)[0];
          if(!hit)return null;
          // Reject tangencies and banks with no dry approach behind them.
          if(!containsPolygon(wet,offset(hit.point,n,-side*.25))||
             !containsPolygon(dry,offset(hit.point,n,side*.5)))return null;
          if(!deckIsWet(p,hit.point,wet,wetEdges))return null;
          return hit;
        };
        const left=landing(-1),right=landing(1);
        const id=f.id+":"+s,score=distance(centre,p);
        if(!left||!right||left.componentId===right.componentId)continue;
        const width=distance(left.point,right.point);
        if(width<f.width*.98||width>f.width*1.6||!deckIsWet(left.point,right.point,wet,wetEdges))continue;
        bridgeCandidates.push({id,featureId:f.id,station:s,landings:[left,right],
          componentIds:[left.componentId,right.componentId],length:width,score:score+width});
      }
    }
  }
  // Prefer previously accepted world stations, then a deterministic low-cost
  // spanning forest. Land component IDs and bank edge IDs are rebuilt each pass.
  const prior=new Set(previous?.graph.bridges.map(b=>b.id)??[]);
  bridgeCandidates.sort((a,b)=>Number(prior.has(b.id))-Number(prior.has(a.id))||
    a.score-b.score||a.id.localeCompare(b.id));
  dockCandidates.sort((a,b)=>Number(b.id===previous?.graph.dock?.id)-
    Number(a.id===previous?.graph.dock?.id)||a.score-b.score||a.id.localeCompare(b.id));
  return bindStations({mesh,base,bridgeCandidates,dockCandidates,previous,bridgesEnabled,hasDock});
}

// Stage 56 proposes stations. Stage 151 can move them to clear the fort.
// Use one binding routine so the graph and its audit always refer to the
// same choices. Candidate lists remain available for later planning.
function bindStations({mesh,base,bridgeCandidates,dockCandidates,previous,
    bridgesEnabled,hasDock},approved=null){
  const prior=new Set(previous?.graph.bridges.map(b=>b.id)??[]);
  const parents=mesh.components.map((_,i)=>i);
  function root(i){while(parents[i]!==i)i=parents[i];return i;}
  const chosen=[];
  if(bridgesEnabled)for(const c of (approved?.bridges??bridgeCandidates)){
    const [a,b]=c.componentIds.map(root);
    if(a!==b){parents[b]=a;chosen.push(c);}
  }
  const dock=approved ? approved.dock : (hasDock ? dockCandidates[0]??null : null);
  if(approved&&(chosen.length!==approved.bridges.length||Boolean(dock)!==hasDock))
    throw Error("[naturalTransport] Station selection disagrees with the approved plan");
  const graph=buildNaturalTransportGraph(base,chosen,dock);
  const home=base.homeComponentId;
  const isolated=parents.map((_,i)=>i).filter(i=>root(i)!==root(home));
  // Verify actual routed connectivity from an Inner City boundary node.
  const start=base.cells.find(c=>c.kind==="inner").rings[0].nodeIds[0];
  const routes=mesh.components.map(group=>{
    const goal=base.cells[group[0]].rings[0].nodeIds[0];
    return routeNaturalGraph(graph,start,goal);
  });
  const dockRoute=graph.dock?routeNaturalGraph(graph,start,graph.dock.nodeId):null;
  const routeMismatch=routes.some((r,i)=>Boolean(r)===isolated.includes(i));
  return {base,graph,bridgeCandidates,dockCandidates,
    audit:{ok:!routeMismatch&&(!graph.dock||!!dockRoute),
      ready:!routeMismatch&&(!bridgesEnabled||isolated.length===0)&&(!hasDock||!!dockRoute),
      isolatedComponents:isolated,bridgesEnabled,hasDock,
      componentRoutes:routes,dockRoute,
      lostBridgeIds:[...prior].filter(id=>!chosen.some(c=>c.id===id)),
      lostDockId:previous?.graph.dock&&previous.graph.dock.id!==graph.dock?.id?
        previous.graph.dock.id:null}};
}

export function commitNaturalTransport({mesh,transport,plan,previous}){
  if(!plan.audit.ok)throw Error("[naturalTransport] "+plan.audit.errors.join(", "));
  const {base,bridgeCandidates,dockCandidates,audit}=transport;
  const final=bindStations({mesh,base,bridgeCandidates,dockCandidates,previous,
    bridgesEnabled:audit.bridgesEnabled,hasDock:audit.hasDock},plan);
  if(!final.audit.ok||!final.audit.ready||final.audit.lostBridgeIds.length||final.audit.lostDockId)
    throw Error("[naturalTransport] Final crossings or dock failed the connectivity check");
  return final;
}
