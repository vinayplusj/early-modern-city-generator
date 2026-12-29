// Milestone 5.15F: active, model-space geography from the audited natural branch.
import {segmentIntersection} from "../geom/intersections.js";
import {polygon,polygonArea,containsPolygon,difference,intersection,unionAll} from "../geom/polygon_ops.js";
import {pointSegmentDistance} from "../geom/poly.js";
import {beltOutline} from "./agriculture/belt.js";
import {smoothBelt,broadUses,classifyBelt} from "./agriculture/broad_fields.js";
import {biomeMode,biomeSelection,sameBiomes} from "./biomes/regions.js";
import {buildActiveRoadGraph,auditSelectedRoads} from "./roads/active_road_graph.js";
import {auditBoundaryPlan} from "./roads/boundary_audit.js";
import {bridgeExitChoices,naturalRouteAlternatives,replaceNaturalRoutes} from "./roads/natural_route_alternatives.js";
import {
  ruralGeometryFor,
  buildRuralNoiseProfile,
  ruralSweep,
  sampleRuralOffsets,
  buildRuralNoisePath
} from "./roads/rural_geometry.js";
import {rngFork} from "./rng/rng_fork.js";
import {auditCoast} from "./terrain/coast_audit.js";
import {moveOut,proximity} from "./terrain/corridors.js";
import {areaQuery,distance,mix} from "./terrain/natural_clearance.js";
import { gateFrontage, urbanStreets, streetFacts } from "./wards/ward_frontage.js";
import {buildWetMask,waterCapsule} from "./terrain/wet_mask.js";
import { rimWardIds } from "./wards/ward_facts.js";
import {bankPairs,chooseBankTown} from "./wards/river_town.js";

const fail=m=>{throw Error("[naturalMap] "+m);};
const EPS=1e-6, RURAL_HALF=1.5;
const add=(p,v,d)=>({x:p.x+v.x*d,y:p.y+v.y*d});
const unit=(a,b)=>{const l=distance(a,b);return l>EPS?{x:(b.x-a.x)/l,y:(b.y-a.y)/l}:null;};
const at=t=>({x:Math.cos(t),y:Math.sin(t)});
const angle=v=>Math.atan2(v.y,v.x);
const rect=(c,r)=>[{x:c.x-r,y:c.y-r},{x:c.x+r,y:c.y-r},
  {x:c.x+r,y:c.y+r},{x:c.x-r,y:c.y+r}];
const segments=path=>path.slice(1).map((b,i)=>[path[i],b]);

// Continue the actual route beyond the city envelope.
// Use one seeded sweep and one local profile for each exit.
// Keep the final urban tangent and validate the actual sampled points.
//
// Try outward headings and progressively reduce curvature
// when necessary. Validate every segment against the city,
// water, world extent and existing countryside roads.
function countryRoads({plan,partition,wet,frame,centre,seed,bridgeOptions,
  geometryAt=()=>ruralGeometryFor("broadleaf_forest")}){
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
  function continuation(exit, route, key) {
    const start = exit.point;
    const geometry=geometryAt(start);
    const tangent = route && unit(route.polyline.at(-2), start);
    const radial = unit(centre, start);
    if (!tangent || !radial) fail("missing exterior road tangent");

    const shared = grouped.get(exit.nodeId);
    if (shared) return distance(shared.initialTangent, tangent) < EPS ? shared : null;

    // Separate streams keep changes to local bends independent of heading.
    const sign = rngFork(seed, "naturalCountry:" + key)() < 0.5 ? -1 : 1;
    const sweep = ruralSweep(rngFork(seed, "naturalCountryCurve:" + key));
    const profile = buildRuralNoiseProfile(
      rngFork(seed, "naturalCountryNoise:" + key), geometry.maxLength, geometry
    );

    // Existing roads stay fixed throughout this exit search.
    const obstacles = roads.flatMap(r => segments(r.points).map(([a,b]) => ({
      a, b, gap: r.halfWidth + RURAL_HALF
    })));
    function clearSegment(a, b, first) {
      if (!extent.inside(a, b) || !city.outside(a, b, 0, first) ||
          !water.outside(a, b, RURAL_HALF)) return false;
      for (const {a:c, b:d, gap} of obstacles) {
        if (Math.max(a.x,b.x) + gap < Math.min(c.x,d.x) ||
            Math.max(c.x,d.x) + gap < Math.min(a.x,b.x) ||
            Math.max(a.y,b.y) + gap < Math.min(c.y,d.y) ||
            Math.max(c.y,d.y) + gap < Math.min(a.y,b.y)) continue;
        const hit = segmentIntersection(a, b, c, d);
        if (hit.type === "proper" || hit.type === "touch" ||
            Math.min(pointSegmentDistance(a,c,d), pointSegmentDistance(b,c,d),
                     pointSegmentDistance(c,a,b), pointSegmentDistance(d,a,b)) < gap) {
          return false;
        }
      }
      return true;
    }

    const angles = [0, .15,-.15, .3,-.3, .45,-.45, .65,-.65,
                    .9,-.9, 1.15,-1.15, 1.4,-1.4, 1.65,-1.65];
    const headings = [];
    for (const base of [angle(tangent), angle(radial)]) {
      for (const offset of angles) {
        const v = at(base + offset * sign);
        if (v.x*radial.x + v.y*radial.y >= -.12) headings.push(v);
      }
    }
    const variants = [
      {amplitudeScale: 1,   transitionLength: 80, bends: [sweep, -sweep]},
      {amplitudeScale: 0.5, transitionLength: 50, bends: [sweep, -sweep]},
      {amplitudeScale: 0,   transitionLength: 28, bends: [0]}
    ];

    for (const length of [geometry.maxLength, 800, 400, 100]) {
      const samples = sampleRuralOffsets(profile, length, geometry);
      for (const {amplitudeScale, transitionLength, bends} of variants) {
        for (const direction of headings) for (const bend of bends) {
          const path = buildRuralNoisePath({
            start, tangent, direction, length, profile, geometry, samples,
            sweep: bend, amplitudeScale, transitionLength
          });
          // Keep the first segment exactly on the last urban heading.
          path.splice(1, 0, add(start, tangent, Math.min(2, distance(start, path[1])/2)));
          if (distance(path.at(-1), centre) < distance(start, centre) + length*.2) continue;
          if (!path.every((p,i) => i === 0 || clearSegment(path[i-1], p, i === 1))) continue;
          return {
            id: roads.length, exitNodeId: exit.nodeId, gateIds: [], bridgeIds: [],
            points: path, halfWidth: RURAL_HALF, initialTangent: tangent,
            curve: {reach: length, sweep: bend * amplitudeScale,
                    noiseScale: amplitudeScale, direction}
          };
        }
      }
    }
    return null;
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

// Neighbours share a single wandering edge. Grow all edges outwards from
// one seeded meeting point. Their angular order stays fixed at every radius.
function biomeMasks(frame,centre,seed,count) {
  const rand=rngFork(seed,"naturalMap:regions"),tau=2*Math.PI;
  const angle=rand()*tau;
  const origin=add(centre,at(rand()*tau),40+45*rand());
  const radius=distance(frame[0],frame[2])*.64;
  const from=(r,a)=>add(origin,at(a),r);
  const phase=rand()*tau;
  const arms=Array.from({length:count},(_,i)=>{
    const base=angle+i*tau/count+.2*(rand()-.5);
    const a=rand()*tau,b=rand()*tau,c=rand()*tau;
    function direction(r) {
      const bend=.30*Math.sin(r/285+phase)+.31*Math.sin(r/174+a)
        +.13*Math.cos(r/67+b)+.046*Math.sin(r/30+c);
      return base+bend*Math.min(1,510/(r || 1));
    }
    const steps=Math.ceil(radius/20);
    const points=Array.from({length:steps},(_,j)=>{
      const r=radius*(j+1)/steps;
      return from(r,direction(r));
    });
    return {points,end:direction(radius)};
  });
  return arms.map((left,i)=>{
    const right=arms[(i+1)%count];
    const sweep=right.end+(i===count-1 ? tau : 0)-left.end;
    // Close the sector well beyond the corners of the model frame.
    const arc=Array.from({length:15},(_,j)=>from(radius,left.end+sweep*(j+1)/16));
    return polygon([origin,...left.points,...arc,...right.points.slice().reverse()]);
  });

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
      return moveOut(p,centre,depth*(.5*road+.6*water));
    });
    const envelope=smoothBelt(outline);
    const polygons=difference(difference(difference(intersection(polygon(envelope),polygon(frame)),city),wet),corridors);
    const totalArea=polygonArea(polygons);
    if(totalArea>=target)return {outline,envelope,polygons,totalArea,corridors,depth};
    depth*=Math.min(1.35,Math.max(1.04,(target/totalArea)**.72*1.02));
  }
  fail("insufficient dry agricultural area");
}

// Reuse the same boundaries for every selection of the same size.
const layouts=new WeakMap();
function layoutFor(map,selection) {
  const mode=biomeMode(selection);
  const palettes=[["broadleaf_forest","grassland","coniferous_forest"],
    ["grassland","broadleaf_forest","mountain"],["coniferous_forest","grassland","mountain"],
    ["desert","grassland","mountain"],["tundra","mountain","coniferous_forest"]];
  const random=rngFork(map.seed,"naturalMap:biomes");
  const kinds=mode==="auto" ? palettes[Math.floor(random()*palettes.length)] :
    mode==="custom" ? selection : [mode];
  const key=kinds.length;
  let cache=layouts.get(map.dryLandscape);
  if (!cache) { cache=new Map(); layouts.set(map.dryLandscape,cache); }
  if (!cache.has(key)) {
    const masks=kinds.length===1 ? [] :
      biomeMasks(map.frame,map.centre,map.seed,kinds.length);
    const parts=masks.length ? masks.map(m=>intersection(map.dryLandscape,m)) :
      [map.dryLandscape];
    const areas=parts.map(polygonArea),dry=polygonArea(map.dryLandscape);
    if (Math.abs(areas.reduce((a,b)=>a+b,0)-dry)>Math.max(.02,dry*1e-7) ||
        areas.some(a=>a<=EPS)) fail("invalid biome coverage");
    cache.set(key,{masks,parts,areas});
  }
  return {mode,kinds,...cache.get(key)};
}

export function recolourNaturalMap(map,value) {
  const selection=biomeSelection(value);
  const {mode,kinds,masks,parts,areas}=layoutFor(map,selection);
  const regions=kinds.flatMap((kind,i)=>areas[i]>EPS ?
    [{kind,polygons:parts[i],area:areas[i]}] : []);
  return {...map,biomes:{mode,selection,regions,kinds:regions.map(r=>r.kind),masks},
          agriculture:classifyBelt(map.agriculture,kinds,masks)};
}

// Keep at most two alternate sets per approved geometry. Never cache a
// whole activeMap here. Its ward uses and purpose can change separately.
const alternateBiomes=new WeakMap();
function ruralLayers(map) {
  const {biomes,countryside,roadGraph,agriculture,audit,ruralStyle}=map;
  return {biomes,countryside,roadGraph,agriculture,audit,ruralStyle};
}

// Use the accepted Broadleaf routes as a stable reference for every switch.
// Replace the country graph, road exclusions, fields and audit together.
export function applyRuralBiome(model,selection) {
  const map=model.activeMap, chosen=biomeSelection(selection);
  if (map.ruralStyle && sameBiomes(chosen,map.biomes.selection)) return map;
  const {mode,kinds,masks}=layoutFor(map,chosen);
  const key=JSON.stringify(chosen);
  const base=map.ruralBase ?? {
    countryside:map.countryside, roadGraph:map.roadGraph,
    agriculture:map.agriculture, audit:map.audit, biomes:map.biomes
  };
  const fixed={...map,...base,ruralBase:base};
  const reference=ruralGeometryFor("broadleaf_forest");
  // Use the biome at the exit for the entire curve. The first region
  // wins a tie. Automatic retains its original road preset.
  function kindAt(point) {
    if (mode!=="custom") return mode;
    const i=masks.findIndex(m=>containsPolygon(m,point,{boundary:true}));
    if (i<0) fail("road exit outside biome regions");
    return kinds[i];
  }
  const geometryAt=p=>ruralGeometryFor(kindAt(p));
  function finish(changes,warning=null) {
    const next={...fixed,...changes};
    const settings=mode==="custom" && !warning ? null :
      warning ? reference : ruralGeometryFor(mode);
    const presets=next.countryside.roads.map(r=>({
      roadId:r.id,kind:warning || mode==="auto" ? "broadleaf_forest" : kindAt(r.points[0])
    }));
    return recolourNaturalMap({...next,ruralStyle:{mode,settings,presets,warning}},chosen);
  }
  if (mode==="broadleaf_forest" && base.biomes.mode===mode) {
    return {...fixed,ruralStyle:{mode,settings:reference,warning:null,
      presets:base.countryside.roads.map(r=>({roadId:r.id,kind:mode}))}};
  }
  const cache=alternateBiomes.get(base) ?? new Map();
  if (cache.has(key)) return {...fixed,...cache.get(key)};
  function remember(next) {
    if (cache.size>=2) cache.delete(cache.keys().next().value);
    cache.set(key,ruralLayers(next));
    alternateBiomes.set(base,cache);
    return next;
  }
  if (mode==="auto") return remember(finish({}));
  if (!base.audit.complete) {
    return remember(finish({},"The incomplete plan keeps its original countryside."));
  }
  // A different region can change farm uses without moving any road.
  // Reuse only a complete layout whose actual exit presets still match.
  if (mode==="custom" && map.ruralStyle && !map.ruralStyle.warning &&
      map.countryside.roads.every(r=>kindAt(r.points[0])===map.ruralStyle.presets[r.id]?.kind)) {
    return remember(finish(ruralLayers(map)));
  }
  const plan=model.split.naturalPrimaryRoads, partition=model.split.naturalPartition;
  const {centre,frame,seed,wetPolygons:wet}=fixed;
  // Reuse only the selected bridge exits, in their original order.
  const bridgeOptions=plan.bridgeExits.map(exit=>[{
    exit,road:plan.roads.find(r=>r.intentId==="bridge_"+exit.bridgeId)
  }]);
  try {
    const {countryside}=countryRoads({plan,partition,wet,frame,centre,seed,bridgeOptions,geometryAt});
    if (countryside.blocked.length) fail("blocked countryside exit");
    // Refit the belt to the changed paths and reserve their actual widths.
    const fields=agriculture(partition,wet,countryside.roads,centre,frame,seed);
    const limit=areaQuery(polygon(fields.envelope));
    if (countryside.roads.some(r=>limit.has(r.points.at(-1),true))) {
      fail("an exit cannot reach beyond the new fields");
    }
    const preferences=broadUses(fields,partition.envelope,centre,seed);
    const roadGraph=buildActiveRoadGraph(fixed.roads,countryside.roads,
      fixed.fortPassages.openings,fixed.mesh);
    const network=auditSelectedRoads(plan,roadGraph,countryside.blocked);
    // Market, street frontage and bridge links use these original IDs.
    const urban=g=>g.edges.filter(e=>!e.kinds.includes("country"))
      .map(e=>[e,g.nodes[e.a],g.nodes[e.b]]);
    if (JSON.stringify(urban(roadGraph))!==JSON.stringify(urban(base.roadGraph))) {
      fail("the urban graph changed");
    }
    return remember(finish({roadGraph,countryside:{...countryside,short:[]},
      agriculture:{...fields,preferences},
      audit:{...base.audit,network,agriculturalRatio:fields.totalArea/partition.dryArea}}));
  } catch (error) {
    if (error.constructor!==Error ||
        !/^\[(naturalMap|activeRoadGraph|polygonOps|ward boundaries)\]/.test(error.message)) throw error;
    return remember(finish({},"Original countryside roads retained. "+error.message));
  }
}

// Only draw selected routes, not every possible graph edge. Keep the
// original edge IDs and full typed transport graph for future road noding.
function selectedRoads(plan){
  // Only routed edges enter the selected graph, including bridge decks.
  const ids=[...new Set(plan.roads.flatMap(r=>r.edgeIds))].sort((a,b)=>a-b);
  return {nodes:plan.graph.nodes,edges:ids.map(id=>plan.graph.edges[id]),
    routes:plan.roads,exits:plan.exits,bridgeExits:plan.bridgeExits,primaryExit:plan.primaryExit};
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

// Count once for this partition. Roads affect eligibility, never the limits.
export function newTownPopulation(mesh, partition, classes, plan) {
  const rim = rimWardIds(mesh);
  const outside = new Set(), boundaryWardIds = [], wallExcludedWardIds = [];
  for (const w of partition.wards) {
    const key = "outer:" + w.id;
    if (!classes[key]) throw Error("Missing wall class for " + key);
    if (classes[key].wallClass === "extramural") outside.add(w.id);
    else wallExcludedWardIds.push(w.id);
    if (rim.has(key)) boundaryWardIds.push(w.id);
  }
  const wardCount = outside.size;
  const min = Math.max(2, Math.ceil(0.10 * wardCount));
  const max = Math.floor(0.30 * wardCount);
  const skipped = new Set([...boundaryWardIds, ...wallExcludedWardIds]);
  const wards = partition.wards.filter(w => !skipped.has(w.id));
  const adj = new Map(wards.map(w => [w.id, new Set()]));
  for (const edge of mesh.edges) {
    if (edge.halfEdges.length !== 2 || edge.length <= 0) continue;
    const [a, b] = edge.halfEdges.map(h => mesh.faces[mesh.halfEdges[h].face]);
    if (a.kind !== "outer" || b.kind !== "outer" || a.wardId === b.wardId) continue;
    if (!adj.has(a.wardId) || !adj.has(b.wardId)) continue;
    adj.get(a.wardId).add(b.wardId);
    adj.get(b.wardId).add(a.wardId);
  }
  const ascending = (a, b) => a - b;
  return {
    banks:bankPairs(mesh,plan,rim),
    wards, adj, excludedWardIds: [...skipped].sort(ascending),
    counts: {
      wardCount, min, max, boundaryWardIds: boundaryWardIds.sort(ascending),
      wallExcludedWardIds: wallExcludedWardIds.sort(ascending)
    }
  };
}

export function classifyNewTown(population, roads, roadGraph) {
  const { wards, adj, counts } = population;
  const { min, max } = counts;
  const all = urbanStreets(roadGraph);
  const mainId = roads.primaryExit.gateId;
  const primary = roads.exits.map(e => ({
    gateId: e.gateId,
    route: roads.routes.find(r => r.intentId === "gate_" + e.gateId + "_exit")
  })).filter(p => p.route).sort((a, b) =>
    Number(b.gateId === mainId) - Number(a.gateId === mainId) || a.gateId - b.gateId
  );
  const candidates = wards.map(w => {
    const primaryFrontage = primary.map(p => {
      const m = gateFrontage(w,p.route,roadGraph);
      return { gateId: p.gateId, length: m.length, side: m.side };
    });
    return { id: w.id, frontage: streetFacts({id:"outer:"+w.id}, all).streetFrontage, primaryFrontage };
  });
  const eligible = candidates.filter(c => c.frontage >= 2);
  const ids = new Set(eligible.map(c => c.id));
  const groups = [], queue = eligible.map(c => [c.id]);
  const seen = new Set(queue.map(group => group.join(",")));
  let searchLimited = false;
  for (let i = 0; i < queue.length; i++) {
    const group = queue[i];
    if (group.length > max) continue;
    if (group.length >= min) groups.push(group);
    if (group.length === max) continue;
    const neighbours = new Set(group.flatMap(id => [...adj.get(id)]));
    for (const id of neighbours) {
      if (!ids.has(id) || group.includes(id)) continue;
      const next = [...group, id].sort((a, b) => a - b), key = next.join(",");
      if (seen.has(key)) continue;
      if (queue.length >= 12000) { searchLimited = true; continue; }
      seen.add(key);
      queue.push(next);
    }
  }
  const gateIds=primary.map(p=>p.gateId);
  function roadChoice(options) {
    // A bank group may straddle any one actual primary exit.
    for (const id of gateIds) {
      const choice=chooseNewTownGroup(options,eligible,[id],id);
      if (choice) return choice;
    }
    return chooseNewTownGroup(options,eligible,gateIds,mainId);
  }
  const bank=chooseBankTown(population.banks ?? [],queue,eligible,counts,roadChoice);
  const best=bank.best ?? chooseNewTownGroup(groups,eligible,gateIds,mainId) ??
    (population.otherExit ? roadChoice(groups) : null);
  searchLimited ||= bank.limited;
  return {
    ...counts, status: best ? "classified" : "noValidGroup",
    kind:best?.kind ?? (best ? "road" : "none"),
    spansRiver:best?.spansRiver ?? false, bridgeId:best?.bridgeId ?? null,
    nearWardId:best?.nearWardId ?? null, farWardId:best?.farWardId ?? null,
    wardIds: best?.ids ?? [], primaryGateIds: best?.gateIds ?? [],
    searchLimited, candidates, eligibleWardIds: [...ids]
  };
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

export function buildNaturalMap(city,selection,requireComplete=false){
  const split=city.split,partition=split?.naturalPartition,mesh=split?.naturalMesh;
  let plan=split?.naturalPrimaryRoads;
  if(!partition||!plan?.audit.ok||!mesh?.audit.ok||!split.naturalFortressAudit?.ok)
    fail("natural geometry not approved");
  const population = newTownPopulation(mesh, partition, split.wardClasses, plan);
  // Once the original dry layouts are exhausted, a different primary
  // exit can support the same two-sided frontage test on its own.
  population.otherExit=city.site.water==="none" && city.compact?.siteVariant>=10;
  const centre=partition.worldWater.spec.centre;
  // Finite geography in canonical units, independent of browser dimensions.
  const frame=rect(centre,2200),wet=buildWetMask(partition.worldWater,frame).polygons;
  const dryLandscape=difference(polygon(frame),wet);
  const coastAudit=auditCoast(partition.worldWater,wet,dryLandscape,frame);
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
    auditBoundaryPlan(approved,mesh,split.naturalTransport.audit.hasDock);
    const roadGraph=buildActiveRoadGraph(roads,countryside.roads,fortPassages.openings,mesh);
    const newTown=classifyNewTown(population,roads,roadGraph);
    return {approved,roads,countryside,fields,short,roadGraph,newTown};
  }
  // Without bridges, countryside routing cannot change the urban plan.
  // Skip fields for a rejected New Town. The repair loop still tries
  // the exact same alternatives and fully audits each possible winner.
  function initialResult() {
    if (requireComplete && !plan.bridges.length) {
      const roads=selectedRoads(plan);
      const urban=buildActiveRoadGraph(roads,[],fortPassages.openings,mesh);
      const newTown=classifyNewTown(population,roads,urban);
      if (newTown.status!=="classified") {
        return {approved:plan,newTown,countryside:{blocked:[]},short:[]};
      }
    }
    return evaluate(plan);
  }
  let result=initialResult();
  plan=result.approved;
  const repair={attempted:false,examined:0,accepted:false,changedGateIds:[],initialStatus:result.newTown.status,
    rejected:{frontage:0,country:0,geometry:0}};
  const needsTown=result.newTown.status!=="classified";
  const failedExits=new Set([...result.countryside.blocked,...result.short]);
  if(needsTown||failedExits.size){
    repair.attempted=true;
    // If the town is already valid, repair only the failed exits.
    const alternatives=naturalRouteAlternatives({plan,partition,mesh,wet,
      excludedWardIds:population.excludedWardIds})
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
        auditBoundaryPlan(candidate,mesh,split.naturalTransport.audit.hasDock);
        const urban=buildActiveRoadGraph(roads,[],fortPassages.openings,mesh);
        if(classifyNewTown(population,roads,urban).status!=="classified"){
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
  const {roads,countryside,fields,short,roadGraph,newTown}=result;
  // The search will reject an incomplete full layout. Avoid drawing
  // agricultural regions and biome regions for a rejected candidate.
  if (requireComplete && newTown.status!=="classified") throw Error("No valid New Town group");
  if (requireComplete && (countryside.blocked.length || short.length)) {
    throw Error("Incomplete countryside at gates "+[...countryside.blocked,...short]);
  }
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
    wetPolygons:wet,dryLandscape,outerBoundary:partition.envelope,wards,mesh,
    transport:split.naturalTransport,...(coastAudit ? {coastAudit} : {}),
    roads,roadGraph,countryside:{...countryside,short},agriculture:{...fields,preferences},gates,primaryGate,bridges,dock,
    newTown,fortPassages,routeRepair:repair,approvedPlan:plan,
    audit:{ok:network.ok,network, // Planning completeness is reported separately.
      complete:newTown.status==="classified"&&!countryside.blocked.length&&!short.length,
      agriculturalRatio:fields.totalArea/partition.dryArea,
      blockedExitIds:countryside.blocked,shortExitIds:short}},selection);
}
