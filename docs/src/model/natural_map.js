// Milestone 5.15F: active, model-space geography from the audited natural branch.
import {polygon,polygonArea,difference,intersection,unionAll} from "../geom/polygon_ops.js";
import {segmentIntersection} from "../geom/intersections.js";
import {pointSegmentDistance} from "../geom/poly.js";
import {areaQuery,distance,mix} from "./terrain/natural_clearance.js";
import {buildWetMask,waterCapsule} from "./terrain/wet_mask.js";
import {beltOutline} from "./agriculture/belt.js";
import {smoothBelt,broadUses,classifyBelt} from "./agriculture/broad_fields.js";
import {biomeMode} from "./biomes/regions.js";
import {rngFork} from "./rng/rng_fork.js";
import {curveOuterConnectors,sameConnectorTopology} from "./roads/organic_outer_connectors.js";
import {buildActiveRoadGraph,auditSelectedRoads} from "./roads/active_road_graph.js";
import {bridgeExitChoices,naturalRouteAlternatives,replaceNaturalRoutes} from "./roads/natural_route_alternatives.js";
import {moveOut,proximity} from "./terrain/corridors.js";

const fail=m=>{throw Error("[naturalMap] "+m);};
const EPS=1e-6, RURAL_HALF=1.5;
const add=(p,v,d)=>({x:p.x+v.x*d,y:p.y+v.y*d});
const unit=(a,b)=>{const l=distance(a,b);return l>EPS?{x:(b.x-a.x)/l,y:(b.y-a.y)/l}:null;};
const at=t=>({x:Math.cos(t),y:Math.sin(t)});
const angle=v=>Math.atan2(v.y,v.x);
const rect=(c,r)=>[{x:c.x-r,y:c.y-r},{x:c.x+r,y:c.y-r},
  {x:c.x+r,y:c.y+r},{x:c.x-r,y:c.y+r}];
const segments=path=>path.slice(1).map((b,i)=>[path[i],b]);

function cubic(a,b,c,d,t){
  return mix(mix(mix(a,b,t),mix(b,c,t),t),mix(mix(b,c,t),mix(c,d,t),t),t);
}

// Continue the actual route. Check every segment against the stretched
// city boundary because the road can enter it again beyond a bend.
// The first Bezier handle has the incoming route tangent. Try outward
// headings in deterministic order; do not force a crossing of water.
function countryRoads({plan,partition,wet,frame,centre,seed,bridgeOptions}){
  const city=areaQuery(polygon(partition.envelope)),water=areaQuery(wet);
  const extent=areaQuery(polygon(frame)),roads=[],blocked=[];
  const grouped=new Map();
  const exits=plan.exits.slice().sort((a,b)=>
    Number(b.gateId===plan.primaryExit.gateId)-Number(a.gateId===plan.primaryExit.gateId)||a.gateId-b.gateId);
  function commit(road){
    if(!grouped.has(road.exitNodeId)){
      grouped.set(road.exitNodeId,road);
      roads.push(road);
    }
    return road;
  }
  function continuation(exit,route,key){
    if(grouped.has(exit.nodeId))return grouped.get(exit.nodeId);
    const start=exit.point,tangent=route&&unit(route.polyline.at(-2),start),radial=unit(centre,start);
    if(!tangent||!radial)fail("missing exterior road tangent");
    const random=rngFork(seed,"naturalCountry:"+key);
    const sign=random()<.5?-1:1,bend=15+random()*28;
    let accepted=null;
    // Keep the total reach long enough to leave the agricultural belt.
    // Try shorter dry alternatives only after all long headings fail.
    const angles=[0,.15,-.15,.3,-.3,.45,-.45,.65,-.65,.9,-.9,1.15,-1.15,1.4,-1.4,1.65,-1.65];
    for(const length of [1200,1000,800,600,400,220,100]){
      for(const handle of [70,28,12])for(const base of [angle(tangent),angle(radial)])for(const offset of angles){
        if(accepted)break;
        const v=at(base+offset*sign),n={x:-v.y,y:v.x};
        if(v.x*radial.x+v.y*radial.y<-.12)continue;
        const end=add(add(start,v,length),n,sign*bend);
        const b=add(start,tangent,Math.min(handle,length*.19));
        const c=add(add(end,v,-length*.32),n,-sign*bend*.75);
        const N=Math.max(16,Math.ceil(length/14));
        const path=Array.from({length:N+1},(_,i)=>i===0?start:cubic(start,b,c,end,i/N));
        if(distance(path.at(-1),centre)<distance(start,centre)+length*.2)continue;
        const safe=segments(path).every(([a,b],i)=>
          extent.inside(a,b)&&city.outside(a,b,0,i===0)&&
          water.outside(a,b,RURAL_HALF)&&
          roads.every(r=>segments(r.points).every(([c,d])=>{
            const h=segmentIntersection(a,b,c,d);
            if(h.type==="proper"||h.type==="touch")return false;
            return Math.min(pointSegmentDistance(a,c,d),pointSegmentDistance(b,c,d),
              pointSegmentDistance(c,a,b),pointSegmentDistance(d,a,b))>=RURAL_HALF*2;
          })));
        if(safe)accepted={id:roads.length,exitNodeId:exit.nodeId,gateIds:[],bridgeIds:[],
          points:path,halfWidth:RURAL_HALF,initialTangent:tangent};
      }
      if(accepted)break;
    }
    return accepted;
  }
  for(const exit of exits){
    const route=plan.roads.find(r=>r.intentId==="gate_"+exit.gateId+"_exit");
    const road=continuation(exit,route,exit.gateId);
    if(road)commit(road).gateIds.push(exit.gateId);
    else blocked.push(exit.gateId);
  }
  // Bridge links have their own identities. They are not fortress gates.
  const bridgeExits=[],replacements=new Map();
  for(const choices of bridgeOptions){
    let best=null;
    for(const {exit,road} of choices){
      const country=continuation(exit,road,"bridge:"+exit.bridgeId);
      if(!country)continue;
      best={exit,road,country};
      break;
    }
    if(!best)fail("no dry countryside continuation for "+choices[0].road.intentId);
    commit(best.country).bridgeIds.push(best.exit.bridgeId);
    bridgeExits.push(best.exit);
    replacements.set(best.road.intentId,best.road);
  }
  const approved={...plan,bridgeExits,roads:plan.roads.map(r=>replacements.get(r.intentId)??r)};
  return {approved,countryside:{roads,blocked}};
}

// These strips determine the background biomes only.
function strips(frame,centre,seed,count){
  const R=distance(frame[0],frame[1])/2,rng=rngFork(seed,"naturalMap:bands");
  const phase=rng()*Math.PI*2,L=R*2.5;
  // A rotated coordinate frame avoids the same orientation for every seed.
  const u=at(rng()*Math.PI*2),v={x:-u.y,y:u.x};
  const world=(x,y)=>add(add(centre,u,x),v,y);
  const boundaries=Array.from({length:count+1},(_,i)=>{
    const x=i===0?-L:i===count?L:(i/count-.5)*R*1.3;
    return Array.from({length:65},(_,j)=>{
      const y=-L+j*2*L/64;
      return world(x+(i===0||i===count?0:16*Math.sin(y/310+phase+i*.4)),y);
    });
  });
  return Array.from({length:count},(_,i)=>polygon([...boundaries[i],...boundaries[i+1].slice().reverse()]));
}

// Build fields outside the true dry city. Reserve rural road width before
// counting field area. Retain one multipolygon per broad use and biome.
function agriculture(partition,wet,roads,centre,frame,seed){
  const city=polygon(partition.envelope);
  const corridors=unionAll(roads.flatMap(r=>segments(r.points).map(([a,b])=>waterCapsule(a,b,r.halfWidth))));
  const target=2*partition.dryArea;
  let depth=Math.sqrt(partition.dryArea/Math.PI)*.70;
  for(let pass=0;pass<8;pass++){
    const base=beltOutline(partition.envelope,centre,seed,depth).outline;
    // Measure the actual countryside continuations and the full water
    // lines at this depth. Recompute when the usable area needs more land.
    const outline=base.map(p=>{
      const road=proximity(p,roads,155);
      const water=proximity(p,partition.worldWater.features,145);
      return moveOut(p,centre,depth*(.36*road+.32*water));
    });
    const envelope=smoothBelt(outline);
    const polygons=difference(difference(difference(intersection(polygon(envelope),polygon(frame)),city),wet),corridors);
    const totalArea=polygonArea(polygons);
    if(totalArea>=target)return {outline,envelope,polygons,totalArea,corridors,depth};
    depth*=Math.min(1.35,Math.max(1.04,(target/totalArea)**.72*1.02));
  }
  fail("insufficient dry agricultural area");
}

// Recolour only: preserve all water, ward, road, and agricultural footprints.
// Automatic mode uses three broad compatible biome regions; a selected
// biome is uniform. The agricultural uses follow their actual biome.
export function recolourNaturalMap(map,selection){
  const mode=biomeMode(selection),random=rngFork(map.seed,"naturalMap:biomes");
  const palettes=[["broadleaf_forest","grassland","coniferous_forest"],
    ["grassland","broadleaf_forest","mountain"],["coniferous_forest","grassland","mountain"],
    ["desert","grassland","mountain"],["tundra","mountain","coniferous_forest"]];
  const kinds=mode==="auto"?palettes[Math.floor(random()*palettes.length)]:[mode,mode,mode];
  const bandPolygons=strips(map.frame,map.centre,map.seed,3);
  const regions=[];
  for(const [i,kind] of kinds.entries()){
    const poly=intersection(map.dryLandscape,bandPolygons[i]);
    if(polygonArea(poly)>EPS)regions.push({kind,polygons:poly});
  }
    return {...map,biomes:{mode,regions,kinds:[...new Set(regions.map(r=>r.kind))]},
    agriculture:classifyBelt(map.agriculture,kinds,bandPolygons)};
}

// Only draw selected routes, not every possible graph edge. Keep the
// original edge IDs and full typed transport graph for future road noding.
function selectedRoads(plan){
  // Only routed edges enter the selected graph, including bridge decks.
  const ids=[...new Set(plan.roads.flatMap(r=>r.edgeIds))].sort((a,b)=>a-b);
  return {nodes:plan.graph.nodes,edges:ids.map(id=>plan.graph.edges[id]),
    routes:plan.roads,exits:plan.exits,bridgeExits:plan.bridgeExits,primaryExit:plan.primaryExit};
}

// Positive-length frontage, including a road following a shared ward edge.
// A point contact is not frontage. Main-road side is measured against the
// longest frontage segment using the ward's actual interior site.
function frontage(ward,segments,connectorIds=[]){
  const query=areaQuery(ward.dryPolygons);
  const banks=ward.dryPolygons.flatMap(p=>[p.outer,...p.holes].flatMap(r=>segmentsOfRing(r)));
  // Compare one connector with its peers as a whole. Sampling a street
  // more finely must not reduce its influence on the side calculation.
  const spans=new Map();  
  let total=0,best=0,side=0;
  for(const [index,[a,b]] of segments.entries()){
    const L=distance(a,b);if(L<EPS)continue;
    const cuts=[0,1],dx=b.x-a.x,dy=b.y-a.y;
    for(const [c,d] of banks){
      const h=segmentIntersection(a,b,c,d);
      if(h.type==="proper"||h.type==="touch")cuts.push(h.t);
      if(h.type==="collinear")for(const p of [c,d]){
        const t=((p.x-a.x)*dx+(p.y-a.y)*dy)/(L*L);
        if(t>0&&t<1)cuts.push(t);
      }
    }
    cuts.sort((a,b)=>a-b);
    let covered=0;
    for(let i=1;i<cuts.length;i++)
      if(query.has(mix(a,b,(cuts[i-1]+cuts[i])/2),true))covered+=(cuts[i]-cuts[i-1])*L;
    total+=covered;
    const cross=dx*(ward.site.y-a.y)-dy*(ward.site.x-a.x);
    const id=connectorIds[index];
    if(id!=null){
      const span=spans.get(id)??{length:0,moment:0};
      span.length+=covered;
      span.moment+=covered*cross/L;
      spans.set(id,span);
    }else if(covered>best){
      best=covered;side=Math.abs(cross)<EPS?0:Math.sign(cross);
    }
  }
  for(const span of spans.values())if(span.length>best){
    best=span.length;
    side=Math.abs(span.moment)<EPS?0:Math.sign(span.moment);
  }
  return {length:total,side};
}
const segmentsOfRing=r=>segments([...r,r[0]]);

// Given connected, count-valid groups and measured frontage, choose the
// main-road solution first. Exposed separately for deterministic unit tests.
export function chooseNewTownGroup(groups,candidates,primaryGateIds,mainId){
  const byId=new Map(candidates.map(c=>[c.id,c]));
  function bestGroup(gateIds){
    let best=null;
    for(const ids of groups){
      const members=ids.map(id=>byId.get(id));
      // Count each ward once even when it has frontage on both roads.
      const front=members.filter(c=>c.primaryFrontage.some(f=>gateIds.includes(f.gateId)&&f.length>=2));
      if(front.length<Math.ceil(ids.length/2))continue;
      // Both sides must be represented on EACH selected road; signs taken
      // from different roads do not establish straddling.
      if(!gateIds.every(gateId=>{
        const sides=new Set(front.flatMap(c=>c.primaryFrontage.filter(f=>f.gateId===gateId&&f.length>=2).map(f=>f.side)));
        return sides.has(-1)&&sides.has(1);
      }))continue;
      const score=front.reduce((sum,c)=>sum+Math.max(...c.primaryFrontage.filter(f=>
        gateIds.includes(f.gateId)).map(f=>f.length)),0);
      if(!best||score>best.score)best={ids,score,gateIds};
    }
    return best;
  }
  let best=bestGroup([mainId]);
  if(!best){
    const pairs=primaryGateIds.flatMap((p,i)=>primaryGateIds.slice(i+1).map(q=>[p,q]));
    const alternatives=pairs.map(bestGroup).filter(Boolean).sort((a,b)=>
      Number(b.gateIds.includes(mainId))-Number(a.gateIds.includes(mainId))||b.score-a.score);
    best=alternatives[0]??null;
  }
  return best;
}

// Classify only a valid connected and road-fronted non-rim group. Do not
// reuse the legacy New Town polygon or force a group when the rules conflict.
function classifyNewTown(mesh,partition,roads,roadGraph){
  const rimVertices=new Set(mesh.edges.filter(e=>e.kind==="outerBoundary").flatMap(e=>[e.a,e.b]));
  const boundary=new Set(),adj=new Map(partition.wards.map(w=>[w.id,new Set()]));
  for(const f of mesh.faces)if(f.kind==="outer"&&f.rings.some(r=>
    r.some(id=>rimVertices.has(mesh.halfEdges[id].origin))))boundary.add(f.wardId);
  for(const e of mesh.edges)if(e.halfEdges.length===2){
    const [a,b]=e.halfEdges.map(id=>mesh.faces[mesh.halfEdges[id].face]);
    if(a.kind==="outer"&&b.kind==="outer"&&a.wardId!==b.wardId){
      adj.get(a.wardId).add(b.wardId);adj.get(b.wardId).add(a.wardId);
    }
  }
  const all=roadGraph.edges.filter(e=>!e.kinds.includes("bridge")&&!e.kinds.includes("country"))
    .map(e=>[roadGraph.nodes[e.a],roadGraph.nodes[e.b]]);
  // The main gate-to-exit route is preferred. If it cannot supply a legal
  // group, allow up to two distinct primary gate-to-exit routes. A pair
  // containing the main road is preferred to a pair of other primary roads.
  const mainId=roads.primaryExit.gateId;
  const primary=roads.exits.map(e=>({gateId:e.gateId,route:roads.routes.find(r=>
    r.intentId==="gate_"+e.gateId+"_exit")})).filter(p=>p.route)
    .sort((a,b)=>Number(b.gateId===mainId)-Number(a.gateId===mainId)||a.gateId-b.gateId);
  const byEdge=new Map(roads.edges.map(e=>[e.id,e.connectorId]));
  for(const p of primary)p.connectorIds=p.route.edgeIds.map(id=>byEdge.get(id));
  const candidates=partition.wards.filter(w=>!boundary.has(w.id)).map(w=>{
    const f=frontage(w,all);
    const primaryFrontage=primary.map(p=>{
    const m=frontage(w,segments(p.route.polyline),p.connectorIds);
      return {gateId:p.gateId,length:m.length,side:m.side};
    });
    return {id:w.id,frontage:f.length,primaryFrontage};
  });
  const eligible=candidates.filter(c=>c.frontage>=2),byId=new Map(eligible.map(c=>[c.id,c]));
  const n=partition.wards.length,min=Math.max(2,Math.ceil(.1*n)),max=Math.floor(.3*n);
  const groups=[];
  // Enumerate connected groups only. IDs are sorted for deterministic ties.
  const queue=eligible.map(c=>[c.id]),seen=new Set(queue.map(ids=>ids.join(",")));
  const limit=12000;let searchLimited=false;
  for(let i=0;i<queue.length;i++){
    const ids=queue[i];
    if(ids.length>max)continue;
    if(ids.length>=min)groups.push(ids);
    if(ids.length<max)for(const id of new Set(ids.flatMap(q=>[...adj.get(q)])))
      if(byId.has(id)&&!ids.includes(id)){
        const next=[...ids,id].sort((a,b)=>a-b),k=next.join(",");
        if(seen.has(k))continue;
        if(queue.length>=limit){searchLimited=true;continue;}
        seen.add(k);queue.push(next);
      }
  }
  const best=chooseNewTownGroup(groups,eligible,primary.map(p=>p.gateId),mainId);
  return {status:best?"classified":"noValidGroup",wardIds:best?.ids??[],
    primaryGateIds:best?.gateIds??[],searchLimited,
    boundaryWardIds:[...boundary].sort((a,b)=>a-b),candidates,min,max,wardCount:n};
}

// Compute explicit physical gate openings on the composite wall. Keep the
// closed wall polygon intact for clearance and enclosure audits.
function wallOpenings(wall,plan){
  const edges=segmentsOfRing(wall),stations=[0];
  for(const [a,b] of edges)stations.push(stations.at(-1)+distance(a,b));
  const perimeter=stations.at(-1),openings=[];
  for(const gate of plan.gates){
    const hits=[];
    for(const id of gate.edgeIds){
      const e=plan.graph.edges[id],c=plan.graph.nodes[e.a],d=plan.graph.nodes[e.b];
      for(const [i,[a,b]] of edges.entries()){
        const h=segmentIntersection(a,b,c,d);
        if(h.type==="touch"||h.type==="proper"){
          const station=(stations[i]+h.t*distance(a,b))%perimeter;
          if(!hits.some(p=>distance(p.point,h.p)<EPS))hits.push({station,point:h.p});
        }
      }
    }
    if(hits.length!==1)fail("gate "+gate.gateId+" does not cross composite wall exactly once");
    openings.push({gateId:gate.gateId,...hits[0],halfLength:4.5});
  }
  const intervals=openings.flatMap(o=>[-perimeter,0,perimeter].map(k=>
    [o.station-o.halfLength+k,o.station+o.halfLength+k]));
  const wallSegments=[];
  for(const [i,[a,b]] of edges.entries()){
    const L=stations[i+1]-stations[i];if(L<EPS)continue;
    let ranges=[[stations[i],stations[i+1]]];
    for(const [lo,hi] of intervals)ranges=ranges.flatMap(([s,t])=>{
      if(hi<=s||lo>=t)return [[s,t]];
      return [[s,Math.max(s,lo)],[Math.min(t,hi),t]].filter(([u,v])=>v-u>EPS);
    });
    for(const [s,t] of ranges)wallSegments.push([mix(a,b,(s-stations[i])/L),mix(a,b,(t-stations[i])/L)]);
  }
  return {openings,wallSegments};
}

export function buildNaturalMap(city,selection){
  const split=city.split,partition=split?.naturalPartition,mesh=split?.naturalMesh;
  let plan=split?.naturalPrimaryRoads;
  if(!partition||!plan?.audit.ok||!mesh?.audit.ok||!split.naturalFortressAudit?.ok)
    fail("natural geometry not approved");
  const centre=partition.worldWater.spec.centre;
  // Finite geography in canonical units, independent of browser dimensions.
  const frame=rect(centre,2200),wet=buildWetMask(partition.worldWater,frame).polygons;
  const dryLandscape=difference(polygon(frame),wet);
  const fortPassages=wallOpenings(city.wall,plan);
  const bridgeOptions=bridgeExitChoices(plan,mesh,partition,wet);
  function evaluate(candidate){
    // Check reach against the actual belt, which depends on reserved road area.
    // Each retry discards at least one failed outlet on the affected bank.
    const options=bridgeOptions.slice();
    let approved,countryside,fields,unfinished;
    for(;;){
      ({approved,countryside}=countryRoads({plan:candidate,partition,wet,frame,centre,
        seed:city.seed,bridgeOptions:options}));
      fields=agriculture(partition,wet,countryside.roads,centre,frame,city.seed);
      const limit=areaQuery(polygon(fields.envelope));
      unfinished=countryside.roads.filter(r=>limit.has(r.points.at(-1),true));
      const failed=unfinished.flatMap(r=>r.bridgeIds);
      if(!failed.length)break;
      for(const id of failed){
        const index=options.findIndex(group=>group[0].exit.bridgeId===id);
        const node=approved.bridgeExits.find(e=>e.bridgeId===id).nodeId;
        const last=options[index].findIndex(c=>c.exit.nodeId===node);
        if(last<0||last+1===options[index].length)fail("no exit beyond farms for "+id);
        options[index]=options[index].slice(last+1);
      }
    }
    const roads=selectedRoads(approved);
    const short=unfinished.flatMap(r=>r.gateIds);
    const roadGraph=buildActiveRoadGraph(roads,countryside.roads,fortPassages.openings);
    const newTown=classifyNewTown(mesh,partition,roads,roadGraph);
    return {approved,roads,countryside,fields,short,roadGraph,newTown};
  }
  let result=evaluate(plan);
  plan=result.approved;
  const repair={attempted:false,examined:0,accepted:false,changedGateIds:[],initialStatus:result.newTown.status,
    rejected:{frontage:0,country:0,geometry:0}};
  const needsTown=result.newTown.status!=="classified";
  const failedExits=new Set([...result.countryside.blocked,...result.short]);
  if(needsTown||failedExits.size){
    repair.attempted=true;
    // If the town is already valid, repair only the failed exits.
    const alternatives=naturalRouteAlternatives({plan,partition,mesh,wet,
      excludedWardIds:result.newTown.boundaryWardIds})
      .filter(group=>needsTown||failedExits.has(group[0]?.gateId));
    // Prefer changing one route. If necessary, test two changed routes.
    // Each candidate goes through exact frontage and planar noding before
    // expensive country-road and land-use checks. Never relax placement.
    const singles=alternatives.flat().map(c=>[c]),pairs=[];
    for(let i=0;i<alternatives.length;i++)for(let j=i+1;j<alternatives.length;j++)
      for(const a of alternatives[i].slice(0,6))for(const b of alternatives[j].slice(0,6))pairs.push([a,b]);
    pairs.sort((a,b)=>b[0].score+b[1].score-a[0].score-a[1].score);
    for(const changes of [...singles,...pairs.slice(0,72)]){
      repair.examined++;
      const candidate=replaceNaturalRoutes(plan,changes),roads=selectedRoads(candidate);
      try{
        const urban=buildActiveRoadGraph(roads,[],fortPassages.openings);
        if(classifyNewTown(mesh,partition,roads,urban).status!=="classified"){
          repair.rejected.frontage++;continue;
        }
        const next=evaluate(candidate);
        // No accepted repair may introduce new failed exterior continuations.
        if(next.newTown.status!=="classified"){repair.rejected.frontage++;continue;}
        if(next.countryside.blocked.length||next.short.length){repair.rejected.country++;continue;}
        plan=next.approved;result=next;
        repair.accepted=true;repair.changedGateIds=changes.map(c=>c.gateId);break;
      }catch(error){
        if(error.constructor!==Error)throw error;
        repair.rejected.geometry++;
        // A geometric candidate failed; the original approved plan stays intact.
      }
    }
  }
  // Shape only after choosing the routes. The final short tangent stays
  // fixed, so the country continuation and agricultural footprint stay fixed.
  const sameIds=(a,b)=>a.length===b.length&&a.every(id=>b.includes(id));
  let curves={ids:[],scale:0,skipped:[],reason:"no eligible links"};
  const attempts=[{scale:1},{scale:.5},{scale:.25}];
  for(const {scale,only} of attempts){
    const candidate=curveOuterConnectors(city,plan,result,wet,scale,only);
    const info=candidate.connectorCurves;
    if(!info.ids.length){
      curves={...curves,skipped:info.skipped,reason:info.skipped.length?"protected links":"no eligible links"};
      if(info.skipped.some(e=>e.reason==="clearance"))continue;
      break;
    }
    const roads=selectedRoads(candidate);
    const roadGraph=buildActiveRoadGraph(roads,result.countryside.roads,fortPassages.openings);
    if(!sameConnectorTopology(result.roadGraph,roadGraph,roads)){
      curves={...curves,reason:"junction change"}; continue;
    }
    const newTown=classifyNewTown(mesh,partition,roads,roadGraph);
    if(!sameIds(newTown.wardIds,result.newTown.wardIds)||
       !sameIds(newTown.primaryGateIds,result.newTown.primaryGateIds)){
      // If the full set changes the group, retain an individually safe
      // curve when possible. Test in stable edge order with a finite bound.
      if(scale===.25&&only==null)
        for(const id of info.ids.slice(0,8))attempts.push({scale:1,only:id});
      curves={...curves,reason:"frontage change"}; continue;
    }
    plan=candidate; curves=info;
    result={...result,roads,roadGraph,newTown};
    break;
  }
  const {roads,countryside,fields,short,roadGraph,newTown}=result;
  const network=auditSelectedRoads(plan,roadGraph,countryside.blocked);
  const preferences=broadUses(fields,partition.envelope,centre,city.seed);
  const wards=[
    ...split.inner.wards.wardsWithRoles.map(w=>({id:"inner:"+w.id,wardId:w.id,kind:"inner",role:w.role,
      polygons:[{outer:w.poly,holes:[]}],site:w.seed})),
    ...partition.wards.map(w=>({id:"outer:"+w.id,wardId:w.id,kind:"outer",role:newTown.wardIds.includes(w.id)?"new_town":"unclassified",
      polygons:w.dryPolygons,site:w.site}))
  ];
  const gates=plan.gates.map(g=>({...fortPassages.openings.find(o=>o.gateId===g.gateId).point,
    curtainPoint:g.point,gateId:g.gateId,
    normal:unit(plan.graph.nodes[g.innerNodeId],plan.graph.nodes[g.outerNodeId])}));
  const primaryGate=gates.find(g=>g.gateId===plan.primaryExit.gateId);
  const bridges=plan.bridges.map(b=>({id:b.id,edgeId:b.edgeId,deck:b.landings.map(l=>l.point),width:3}));
  const dock=plan.dock?.landing.point??null;
  return recolourNaturalMap({kind:"natural",seed:city.seed,centre,frame,worldWater:partition.worldWater,
    wetPolygons:wet,dryLandscape,outerBoundary:partition.envelope,wards,mesh,transport:split.naturalTransport,
    roads,roadGraph,countryside:{...countryside,short},agriculture:{...fields,preferences},gates,primaryGate,bridges,dock,
    newTown,fortPassages,routeRepair:repair,connectorCurves:curves,approvedPlan:plan,
    audit:{ok:network.ok,network, // Planning completeness is reported separately.
      complete:newTown.status==="classified"&&!countryside.blocked.length&&!short.length,
      agriculturalRatio:fields.totalArea/partition.dryArea,
      blockedExitIds:countryside.blocked,shortExitIds:short}},selection);
}
