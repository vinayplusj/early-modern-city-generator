// Dry land partition foundation. This module does not publish legacy graph
// faces: dry ward polygons can have holes or disconnected pieces.
import { clipWaterToEnvelope } from "./world_water.js";
import { buildOuterEnvelope } from "./outer_envelope.js";
import { buildWetMask } from "./wet_mask.js";
import { buildLandComponents } from "./land_components.js";
import { polygon, polygonArea, containsPolygon, intersection, difference } from "../../geom/polygon_ops.js";
import { rngFork } from "../rng/rng_fork.js";
import { pointSegmentDistance } from "../../geom/poly.js";
import {bankSites} from "../roads/natural_transport.js";

const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
const edges=r=>r.map((a,i)=>[a,r[(i+1)%r.length]]);
const bounds=r=>({minX:Math.min(...r.map(p=>p.x)),maxX:Math.max(...r.map(p=>p.x)),
  minY:Math.min(...r.map(p=>p.y)),maxY:Math.max(...r.map(p=>p.y))});
const fail=msg=>{throw new Error("[naturalPartition] "+msg);};
function clipHalfplane(poly,side){
  const out=[];
  for(const [a,b] of edges(poly)){
    const x=side(a),y=side(b);
    if(x<=0)out.push(a);
    if((x<0&&y>0)||(x>0&&y<0))out.push(mix(a,b,x/(x-y)));
  }
  return out;
}
function componentVoronoi(component,sites){
  const b=bounds(component.outer);
  const box=[{x:b.minX-1,y:b.minY-1},{x:b.maxX+1,y:b.minY-1},
    {x:b.maxX+1,y:b.maxY+1},{x:b.minX-1,y:b.maxY+1}];
  return sites.map(p=>{
    let cell=box;
    for(const q of sites)if(q!==p){
      const m=mix(p,q,.5);
      cell=clipHalfplane(cell,v=>(v.x-m.x)*(q.x-p.x)+(v.y-m.y)*(q.y-p.y));
    }
    return cell.length>=3?intersection([component],polygon(cell)):[];
  });
}
function interiorPoint(component){
  const rings=[component.outer,...component.holes],ys=[...new Set(rings.flat().map(p=>p.y))].sort((a,b)=>a-b);
  let best=null,width=-1;
  for(let i=1;i<ys.length;i++){
    const y=(ys[i-1]+ys[i])/2,xs=[];
    for(const r of rings)for(const [a,b] of edges(r)){
      if((a.y>y)!==(b.y>y))xs.push(a.x+(b.x-a.x)*(y-a.y)/(b.y-a.y));
    }
    xs.sort((a,b)=>a-b);
    for(let j=1;j<xs.length;j++){
      if(xs[j]-xs[j-1]<=width)continue;
      const p={x:(xs[j]+xs[j-1])/2,y};
      if(containsPolygon([component],p)){best=p;width=xs[j]-xs[j-1];}
    }
  }
  return best;
}
function chooseSites(component,count,existing,rng,centre){
  const sites=existing.slice(),b=bounds(component.outer),rings=[component.outer,...component.holes];
  const boundary=rings.flatMap(edges);
  while(sites.length<count){
    let best=null,score=-1;
    for(let k=0;k<180;k++){
      const p={x:b.minX+(b.maxX-b.minX)*rng(),y:b.minY+(b.maxY-b.minY)*rng()};
      if(!containsPolygon([component],p))continue;
      let margin=Infinity;
      for (const [a,b] of boundary) margin=Math.min(margin,pointSegmentDistance(p,a,b));
      const spacing=Math.min(200,...sites.map(q=>dist(p,q)));
      // More competing seeds close to the protected centre. This is a
      // density bias, not a guarantee of monotone individual ward areas.
      const value=(spacing+margin*.3)/(1+dist(p,centre)/200);
      if(value>score&&spacing>1e-4){score=value;best=p;}
    }
    if(!best&&sites.length===0)best=interiorPoint(component);
    if(!best)break; // a tiny detached dry piece still receives its first site
    sites.push(best);
  }
  if(!sites.length)fail("unseeded dry land component");
  return sites;
}

// Inputs: same frozen world water and protected loop on every growth attempt.
// Output: exact dry polygon components (within the conservative stroke model),
// polygonal Voronoi wards, stable reusable original sites, and area metrics.
export function partitionNaturalLand({world,protectedLoop,initialBoundary,seed,siteVariant=0,
  bridgesEnabled=true,outerBudget=12,previous=null,growthExit=null,growthRoads=null,addSite=true}){
  if(!Number.isInteger(outerBudget)||outerBudget<2)fail("invalid outer budget");
  if(previous&&previous.worldWater!==world)fail("growth requires committed world water");
  const envelope=buildOuterEnvelope({worldWater:world,protectedLoop,initialBoundary,
    previousEnvelope:previous?.envelope,growthRoads
  });
  const wetMask=buildWetMask(world,envelope);
  const land=buildLandComponents({envelope,wetMask,protectedLoop});
  const {components,protectedArea,tolerance}=land;
  const centre=world.spec.centre,oldSites=previous?.sites??[];
  const paired = !previous && bridgesEnabled ? bankSites(world,components,siteVariant) : null;
  const groups=[],wards=[],sites=[];
  const stream="naturalOuter:"+world.spec.attempt;
  const rng=rngFork(seed,siteVariant ? stream+":variant:"+siteVariant : stream);
  for(const [i,component] of components.entries()){
    const existing=paired?.[i] ?? oldSites.filter(p=>containsPolygon([component],p));
    let count=i===0?outerBudget:Math.min(4,Math.max(1,Math.round(polygonArea([component])/8000)));
    if(previous&&i===0&&addSite){
      // Seed at least one genuinely new dry site nearest the requested exit.
      const added=difference([component],polygon(previous.envelope));
      const candidates=added.map(interiorPoint).filter(Boolean).sort((a,b)=>dist(a,growthExit)-dist(b,growthExit));
      if(!candidates.length)fail("no new dry land on protected bank");
      existing.push(candidates[0]);count=Math.max(count,existing.length);
    }
    const group=chooseSites(component,Math.max(count,existing.length),existing,rng,centre);
    groups.push(group);sites.push(...group);
    for(const [j,pieces] of componentVoronoi(component,group).entries()){
      if(!pieces.length)fail("lost dry ward site");
      for(const piece of pieces){
        const original=containsPolygon([piece],group[j]);
        const site=original?group[j]:interiorPoint(piece);
        if(!site)fail("no site in dry fragment");
        wards.push({id:wards.length,componentId:i,site,sourceSite:group[j],
          dryPolygons:[piece],dryArea:polygonArea([piece]),role:"plains"});
      }
    }
  }
  if(oldSites.some(p=>!sites.includes(p)))fail("growth lost existing outer site");
  const outerArea=land.outerArea,wardArea=wards.reduce((s,w)=>s+w.dryArea,0);
  if(Math.abs(outerArea-wardArea)>tolerance ||
     Math.abs(land.dryArea-protectedArea-wardArea)>tolerance)fail("dry ward area not conserved");
  if(previous && outerArea<=previous.outerArea+tolerance)fail("growth did not increase dry area");
  return {worldWater:world,envelope,growthRoads,previousEnvelope:previous?.envelope,
    waterChains:clipWaterToEnvelope(world,envelope),wetPolygons:wetMask.polygons,wetMask,
    dryPolygons:land.dryPolygons,outerComponents:components,groups,sites,wards,protectedArea,
    dryArea:land.dryArea,wetArea:land.wetArea,outerArea,area:land.area};
}
