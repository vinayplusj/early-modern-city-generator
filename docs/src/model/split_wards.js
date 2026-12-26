import { buildCorridorIntent } from "./features.js";
// Water is fixed in a local coordinate frame before any outer sites exist.
import { generateInnerCity, prepareInnerCitySeeds } from "./inner_city.js";
import { rngFork } from "./rng/rng_fork.js";
import { signedArea, areaAbs, centroid, pointInPoly, pointSegmentDistance } from "../geom/poly.js";
import { dist } from "../geom/primitives.js";
import { indexWaterEdges } from "./water_on_mesh/build.js";
import { generateWorldWater } from "./terrain/world_water.js";
import { warpWorldWater, auditWorldWaterClearance } from "./terrain/warp_water.js";
import { partitionNaturalLand } from "./terrain/natural_partition.js";
import { containsPolygon } from "../geom/polygon_ops.js";
import { deformNaturalOuterWards } from "./wards/deform_natural_edges.js";
import { buildNaturalBoundaryMesh } from "./mesh/city_mesh/build_natural_boundary_mesh.js";
import { buildNaturalTransport } from "./roads/natural_transport.js";

const EPS = 1e-7;
const key = p => Math.round(p.x/EPS)+":"+Math.round(p.y/EPS);
const mix = (p,q,t) => ({x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t});
const edges = p => p.map((a,i)=>[a,p[(i+1)%p.length]]);
const ccw = p => signedArea(p)<0 ? p.slice().reverse() : p;
const check = (v,msg) => { if(!v) throw Error("[split] "+msg); };

function clip(poly,side) {
  const out=[];
  for(const [a,b] of edges(poly)){
    const x=side(a), y=side(b);
    if(x<=0) out.push(a);
    if((x<0 && y>0)||(x>0 && y<0)) out.push(mix(a,b,x/(x-y)));
  }
  return out;
}

// Each component has its own competitors, including single-site components.
export function componentCells(domain,sites) {
  return sites.map(p=>{
    let poly=domain;
    for(const q of sites) if(q!==p){
      const m=mix(p,q,.5);
      poly=clip(poly,v=>(v.x-m.x)*(q.x-p.x)+(v.y-m.y)*(q.y-p.y));
    }
    return poly;
  });
}

// Stage 21 does not construct Voronoi polygons. Growth skips this work.
export function prepareInnerSeeds({ctx,seed}){
  ctx.state.innerSeedPlan=ctx.params.growth?.split?.inner
    ? null : prepareInnerCitySeeds(seed);
}

// Ready for Stage 22 once the real curved partition and water binder migrate.
// A legacy growth snapshot cannot be silently given different geography.
export function preparePreliminaryWater({ctx,seed,waterKind:kind}){
  const s=ctx.state,old=ctx.params.growth?.split;
  if(old){
    check(old.worldWater?.kind===kind,"Growth requires the committed world water");
    s.preliminaryWorldWater=old.worldWater;
    return;
  }
  check(s.innerSeedPlan,"Prepare Inner City seeds before preliminary water");
  s.preliminaryWorldWater=generateWorldWater({
    seed,kind,centre:s.innerSeedPlan.centre,attempt:ctx.params.compact.attempt
  });
}

export function prepareInner(env){
  const {ctx,seed,bastionCount}=env;
  ctx.state.inner=ctx.params.growth?.split?.inner ??
    generateInnerCity(seed,{bastions:bastionCount,gateDensity:ctx.params.gateDensity,prepared:ctx.state.innerSeedPlan});
}

// Water-only portion of future Stage 30. The envelope and land components
// are intentionally not published by this foundation helper.
export function prepareNaturalWater({ctx}){
  const s=ctx.state,old=ctx.params.growth?.split;
  check(s.inner?.interfaceLoop&&s.preliminaryWorldWater,"Missing protected hull or preliminary water");
  const clearance=18; // initial protected-hull margin; final fortress audit is separate
  const water=old?old.worldWater:warpWorldWater(s.preliminaryWorldWater,s.inner.interfaceLoop,{clearance});
  const audit=auditWorldWaterClearance(water,s.inner.interfaceLoop,clearance);
  check(audit.ok,"Natural water failed protected clearance");
  s.worldWater=water;
  s.worldWaterAudit=audit;
}

// Stage 31 publishes natural dry geography separately from fixed-bank mesh
// inputs. Never mix natural ward IDs with the legacy routing graph.
export function prepareNaturalLandComponents({ctx,seed}){
  const s=ctx.state,growth=ctx.params.growth,old=growth?.split;
  check(s.worldWater&&s.inner?.interfaceLoop,"Missing natural water or protected Inner City");
  let previous=null,growthExit=null;
  if(old){
    previous=old.naturalPartition;
    check(previous&&previous.worldWater===s.worldWater,"Missing committed natural partition");
    const centre=s.worldWater.spec.centre;
    // The existing road exit belongs to the transitional fixed-bank mesh.
    // Select the nearest actual natural home-bank direction instead.
    const exits=previous.envelope.filter(p=>containsPolygon(
      [previous.outerComponents[0]],mix(centre,p,.96)));
    exits.sort((a,b)=>dist(a,old.exit)-dist(b,old.exit));
    // A ready natural plan owns its physical growth direction. Otherwise
    // retain the transitional legacy direction without dropping validation.
    growthExit=old.naturalPrimaryRoads?.audit?.ok?
      old.naturalPrimaryRoads.primaryExit?.point:exits[0];
    check(growthExit,"No natural dry growth direction");
  }
  const raw=partitionNaturalLand({
    world:s.worldWater,protectedLoop:s.inner.interfaceLoop,seed,
    siteVariant:ctx.params.siteVariant,
    outerBudget:ctx.params.outerBudget,previous,growthExit,
    addSite:growth?.addWards!==false
  });
  const n=deformNaturalOuterWards(raw,seed);
  s.naturalPartition=n;
  s.naturalEnvelope=n.envelope;
  s.wetMask=n.wetMask;
  s.landComponents=n.outerComponents;
  s.landPartitionAudit={
    ok:true,homeComponentId:0,area:n.area,dryArea:n.dryArea,wetArea:n.wetArea,
    protectedArea:n.protectedArea,outerArea:n.outerArea,wardCount:n.wards.length,curvedEdgeCount:n.curves.length
  };
 }

export function prepareWater({ctx,cx,cy,seed,waterKind:kind}){
  const s=ctx.state, old=ctx.params.growth?.split;
  const loop=s.inner.interfaceLoop;
  const attempt=ctx.params.compact.attempt;
  const angle=seed*2.399963+attempt*1.29;
  const c=Math.cos(angle),d=Math.sin(angle);
  const pt=(u,v)=>({x:cx+c*u-d*v,y:cy+d*u+c*v});
  const u=p=>(p.x-cx)*c+(p.y-cy)*d;
  const v=p=>(p.y-cy)*c-(p.x-cx)*d;
  const river=['river','river_mouth','confluence'].includes(kind);
  const coast=['coast','river_mouth'].includes(kind);
  const fork=kind==='confluence';
  const x=Math.max(140,...loop.map(u))+22;
  const y=Math.max(143,...loop.map(v))+25;
  const R=Math.max(222,x+57,y+40,...loop.map(p=>dist(p,{x:cx,y:cy})+35));
  // A broad, rounded rectangle leaves room for both banks at a mouth.
  const corners=Array.from({length:40},(_,i)=>{
    const a=2*Math.PI*(i+.5)/40;
    const shape=t=>Math.sign(t)*Math.abs(t)**.5;
    return pt(R*shape(Math.cos(a)),R*shape(Math.sin(a)));
  });
  let rim=coast?clip(corners,p=>v(p)-y):corners;
  if(old){
    // Stretch dry exits only. Keep all existing water endpoints fixed.
    const exit=old.exit;
    rim=rim.map(p=>{
      const h=Math.max(0,1-dist(p,exit)/135);
      if((river && Math.abs(u(p)-x)<35) || (coast && y-v(p)<29) ||
        (fork && u(p)>x && Math.abs(v(p))<60)) return p;
      return mix({x:cx,y:cy},p,1+h*.18);
    });
  }
  // Keep the domain convex for half-plane clipping.
  if(old){
    const pts=[...old.rim,...rim].sort((a,b)=>a.x-b.x||a.y-b.y);
    function chain(list){
      const h=[];
      for(const p of list){
        while(h.length>=2){
          const a=h.at(-2),b=h.at(-1);
          if((b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x)>1e-8) break;
          h.pop();
        }
        h.push(p);
      }
      return h.slice(0,-1);
    }
    rim=[...chain(pts),...chain(pts.reverse())];
    check(areaAbs(rim)>areaAbs(old.rim)+1,'No usable expansion');
  }
  const home=river?clip(rim,p=>u(p)-x):rim;
  const domains=[home];
  if(river){
    const far=clip(rim,p=>x-u(p));
    if(fork) domains.push(clip(far,v),clip(far,p=>-v(p)));
    else domains.push(far);
  }
  check(loop.every(p=>pointInPoly(p,home)),'Inner city outside home bank');
  s.fortifications.centre={x:cx,y:cy};
  s.corridorIntent=s.fortifications.corridorIntent=buildCorridorIntent({x:cx,y:cy},s.fortifications.gates,s.waterIntent.dir,s.newTownIntent?.dir);
  s.waterModel={kind,river:null,coast:null,shoreline:null,bankPoint:null};
  s.waterIntentDerived=river?{kind,dir:{x:-d,y:c}}:coast?{kind,dir:{x:c,y:d}}:null;
  s.fixed={kind,river,coast,fork,x,y,u,v,pt,rim,domains,attempt};
  s.outerBoundary=s.footprint=s.fortifications.footprint=rim;
}

// Merge coincident endpoints, insert T-junctions and split the inner interface.
function partition(inner,raw,sites,pins) {
  const border=ccw(inner.interfaceLoop), nodes=new Map();
  function add(p){if(!nodes.has(key(p))) nodes.set(key(p),p);}
  pins.forEach(add);
  const inside=inner.wards.wardsWithRoles;
  for(const w of inside) w.poly.forEach(add);
  for(const poly of raw) poly.forEach(add);
  for(const poly of raw) for(const [a,b] of edges(poly)) for(const [p,q] of edges(border)){
    const dx=b.x-a.x,dy=b.y-a.y,ex=q.x-p.x,ey=q.y-p.y;
    const den=dx*ey-dy*ex;
    if(Math.abs(den)<1e-10) continue;
    const t=((p.x-a.x)*ey-(p.y-a.y)*ex)/den;
    const z=((p.x-a.x)*dy-(p.y-a.y)*dx)/den;
    if(t>0&&t<1&&z>0&&z<1) add(mix(a,b,t));
  }
  const all=[...nodes.values()];
  function split(poly){
    return edges(poly).flatMap(([a,b])=>all.filter(p=>
      pointSegmentDistance(p,a,b)<EPS && dist(p,b)>EPS
    ).sort((p,q)=>dist(p,a)-dist(q,a)));
  }
  const boundary=edges(split(border));
  const result=inside.map(w=>({...w,poly:split(w.poly)}));
  for(const [i,cell] of raw.entries()){
    const links=new Map();
    for(const [a,b] of edges(split(cell))){
      if(!pointInPoly(mix(a,b,.5),border)) links.set(a,b);
    }
    for(const [a,b] of boundary){
      if(pointInPoly(mix(a,b,.5),cell)) links.set(b,a);
    }
    // A concavity may detach a fragment. Keep it as a separate dry face.
    let owns=false;
    while(links.size){
      const poly=[],first=links.keys().next().value;
      let p=first;
      do{
        check(links.has(p),'Open cell');
        poly.push(p);
        const q=links.get(p);
        links.delete(p);
        p=q;
      }while(p!==first);
      check(signedArea(poly)>EPS,'Invalid cell loop');
      const centre=centroid(poly), original=pointInPoly(sites[i],poly);
      let seed=original?sites[i]:centre;
      if(!pointInPoly(seed,poly)){
        seed=poly.map(p=>mix(p,centre,.01)).find(p=>pointInPoly(p,poly));
      }
      check(seed,'No dry fragment site');
      owns ||= original;
      result.push({id:result.length,poly,centroid:centre,seed,area:areaAbs(poly),
        distToCentre:dist(seed,inner.anchors.centre),role:'plains'});
    }
    check(owns,'Lost outer site');
  }
  return result;
}

export function outerWards({ctx,seed}){
  const s=ctx.state,f=s.fixed,inner=s.inner;
  const {domains,pt,u,v,river,coast,x,y,attempt}=f;
  const rng=rngFork(seed,'outer:'+attempt);
  const groups=[], raw=[], sites=[];
  const old=ctx.params.growth?.split;
  for(const [j,poly] of domains.entries()){
    const count=j? (f.fork?2:4):ctx.params.outerBudget;
    const group=old?old.groups[j].slice():[];
    while(group.length<count){
      // Farthest-point sampling avoids clusters in narrow bank strips.
      let choice,best=-1;
      for(let k=0;k<96;k++){
        const a=rng()*2*Math.PI;
        const p=j?pt(x+5+85*rng(),(rng()-.5)*600):
          pt((145+rng()*74)*Math.cos(a),(145+rng()*74)*Math.sin(a));
        if(!pointInPoly(p,poly)||pointInPoly(p,inner.interfaceLoop)) continue;
        const clearance=Math.min(...edges(poly).map(([a,b])=>pointSegmentDistance(p,a,b)));
        if(clearance<4)continue;
        const score=Math.min(600,...group.map(q=>dist(p,q)))+clearance*.4;
        if(score>best){choice=p;best=score;}
      }
      check(choice,'No site on bank');
      group.push(choice);
    }
    if(old && j===0 && ctx.params.growth.addWards){
      const target=old.exit;
      const legal=p=>pointInPoly(p,poly)&&!pointInPoly(p,old.rim)&&
        (!river||x-u(p)>12)&&(!coast||y-v(p)>15);
      const choices=[1.045,1.028,1.015].map(t=>mix(inner.anchors.centre,target,t));
      const arc=poly.map(p=>mix(inner.anchors.centre,p,.95))
        .filter(legal).sort((a,b)=>dist(a,target)-dist(b,target));
      const first=choices.find(legal)??arc[0];
      check(first,'No dry growth site near the primary exit');
      group.push(first);
      for(const candidate of arc){
        if(group.every(q=>dist(q,candidate)>78)) group.push(candidate);
      }
    }
    groups.push(group);
    raw.push(...componentCells(poly,group));
    sites.push(...group);
  }
  const cells=partition(inner,raw,sites,old?.waterPins??[]);
  const w=structuredClone(inner.wards);
  w.wardsWithRoles=cells;
  w.wardSeeds=cells.map(c=>c.seed);
  w.wardRoleIndices.outside=cells.slice(inner.wards.wardSeeds.length).map(c=>c.id);
  w.meshEps=1e-7;
  s.wards=w;
  ctx.wards.cells=cells;
  ctx.wards.seeds=w.wardSeeds;
  ctx.wards.roleIndices=w.wardRoleIndices;
  s.split = {
    inner,
    groups,
    rim: f.rim,
  
    worldWater: s.worldWater,
    worldWaterAudit: s.worldWaterAudit,
  
    naturalEnvelope: s.naturalEnvelope,
    wetMask: s.wetMask,
    landComponents: s.landComponents,
    landPartitionAudit: s.landPartitionAudit,
    naturalPartition: s.naturalPartition
   };
}

// Stage 55: publish real natural half-edge topology alongside the still
// active fixed-bank CityMesh. Route consumers are not migrated in this step.
export function prepareNaturalBoundaryMesh({ctx}){
  const s=ctx.state;
  check(s.naturalPartition&&s.split,"Missing natural land partition");
  s.naturalMesh=buildNaturalBoundaryMesh({inner:s.inner,partition:s.naturalPartition});
  s.split.naturalMesh=s.naturalMesh;
}

// Stage 56: exact natural-bank transport candidates; not yet active roads.
export function prepareNaturalTransport({ctx}){
  const s=ctx.state;
  check(s.naturalMesh&&s.naturalPartition,"Missing natural mesh");
  s.naturalTransport=buildNaturalTransport({
    mesh:s.naturalMesh,partition:s.naturalPartition,
    bridgesEnabled:ctx.site.bridges!==false,hasDock:!!ctx.site.hasDock,
    previous:ctx.params.growth?.split?.naturalTransport
  });
  check(s.naturalTransport.audit.ok,"Natural transport graph inconsistency");
  s.split.naturalTransport=s.naturalTransport;
}

export function bindFixed(ctx,graph,water) {
  const s=ctx.state, {kind,x,y,u,v,river,coast,fork}=s.fixed;
  const near=(a,b)=>Math.abs(a-b)<1e-5;
  function path(match,axis){
    const points=graph.nodes.filter(match).sort((a,b)=>axis(a)-axis(b));
    check(points.length>=2,'Unbound barrier');
    const vertexIds=points.map(p=>p.id);
    const edgeIds=vertexIds.slice(1).map((id,i)=>{
      const e=graph.adj[id].find(a=>a.to===vertexIds[i]);
      check(e,'Non-contiguous water chain');
      return e.edgeId;
    });
    return {points,vertexIds,edgeIds};
  }
  const main=river?path(p=>near(u(p),x),v):null;
  const shore=coast?path(p=>near(v(p),y),u):null;
  const branch=fork?path(p=>near(v(p),0)&&u(p)>=x-EPS,p=>-u(p)):null;
  const model={...water,kind,riverOnMesh:main?.points??null,riverVertexIds:main?.vertexIds??[],
    riverEdgeIds:main?.edgeIds??[],shorelineOnMesh:shore?.points??null,shorelineEdgeIds:shore?.edgeIds??[],
    junctionVertexId:branch?.vertexIds.at(-1),tributary:branch?{...branch,role:'tributary'}:null,
    mouthVertexId:kind==='river_mouth'?main.vertexIds.at(-1):undefined};
  indexWaterEdges(model,ctx.params);
  // Preserve former outlets as exact vertices when the envelope extends a channel.
  s.split.waterPins=[main,branch,shore].filter(Boolean).flatMap(path=>
    [path.points[0],path.points.at(-1)].map(({x,y})=>({x,y})));
  if(ctx.site.hasDock){
    const wet=new Set(model.mesh.waterEdgeIds);
    const old=ctx.params.growth?.dock;
    const points=(main??shore).points.slice(1,-1).filter(p=>
      p.id!==model.junctionVertexId && graph.adj[p.id].some(a=>
        !wet.has(a.edgeId)&&graph.edgeCells[a.edgeId].length===2&&
        (!river||u(graph.nodes[a.to])<x-EPS)));
    const target=old??(river?s.fixed.pt(x,-65):s.fixed.pt(0,y));
    const dock=points.sort((a,b)=>dist(a,target)-dist(b,target))[0];
    check(dock&&(!old||dist(dock,old)<1e-6),'Lost fixed dock');
    model.dockVertexId=dock.id;
  }
  const coastGeometry=shore?{
    kind:'coast_curve',source:'outerBoundary_seaward_segment',fitMode:'outer_boundary_neighbour_curve',
    curve:shore.points,boundaryEdgeIds:shore.edgeIds,bankPoint:shore.points[0],
    diagnostics:{attempted:true,accepted:true,neighboursOuterBoundary:true,curveLiesOnOuterBoundary:true,
      intersectsOuterBoundaryAsPolygon:false,isPolygon:false,curvePointCount:shore.points.length,
      outerBoundaryPointCount:s.outerBoundary.length}
  }:null;
  return {waterModel:model,coastGeometry};
}
