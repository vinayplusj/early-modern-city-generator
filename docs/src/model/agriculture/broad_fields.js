// Broad land uses on the actual dry belt. A sector has one preference.
// There is no parcel subdivision, plot texture or internal outline.
import {polygon,polygonArea,intersection,difference,unionAll} from "../../geom/polygon_ops.js";
import {distance,mix} from "../terrain/natural_clearance.js";
import {sampleOrganicEdge} from "../wards/organic_edges.js";
import {rngFork} from "../rng/rng_fork.js";
import {FIELD_USES,fieldPreference} from "./belt.js";

// Round the transition between successive depths without moving the city.
export function smoothBelt(ring){
  for(let pass=0;pass<2;pass++){
    const points=[];
    for(const [i,p] of ring.entries()){
      const q=ring[(i+1)%ring.length];
      points.push(mix(p,q,.25),mix(p,q,.75));
    }
    ring=points;
  }
  return ring;
}

export function broadUses(layout,rim,centre,seed){
  if (layout.island) return layout.polygons.map((piece,i)=>({
    preferred:fieldPreference(rngFork(seed,"island:farm:"+i)()),polygons:[piece]
  }));
  // Two offset bands wrap the city. Their common divider is sampled once.
  const random=rngFork(seed,"agriculture:bands");
  const rank=rim.map(()=>.38+.24*random());
  const mid=smoothBelt(rim.map((p,i)=>{
    const n=rim.length,t=(rank[(i+n-1)%n]+2*rank[i]+rank[(i+1)%n])/4;
    return mix(p,layout.outline[i],t);
  }));
  const inside=polygon(mid);
  const bands=[intersection(layout.polygons,inside),difference(layout.polygons,inside)];
  const reach=1.6*Math.max(...layout.envelope.map(p=>distance(p,centre)));
  const sectors=[];
  for(const [band,land] of bands.entries()){
    const count=band===0?12:16;
    const phase=random()*2*Math.PI;
    const dividers=Array.from({length:count},(_,i)=>{
      const a=phase+(i+.32*(random()-.5))*2*Math.PI/count;
      const end={x:centre.x+reach*Math.cos(a),y:centre.y+reach*Math.sin(a)};
      const h=(random()-.5)*reach*.05;
      return sampleOrganicEdge(centre,end,h,h*.6,{step:14,error:.2}).points;
    });
    for(const [i,left] of dividers.entries()){
      const right=dividers[(i+1)%count];
      const sector=polygon([...left,...right.slice(1).reverse()]);
      const region=intersection(land,sector);
      if(!region.length)continue;
      const order=rngFork(seed,"agriculture:sector:"+band+":"+i)();
      sectors.push({region,order,area:polygonArea(region)});
    }
  }
  // Sample the old weights by usable area, in a seeded order. A small
  // coastal remnant should not carry the same weight as a full sector.
  const groups={cropland:[],pasture:[],orchard:[]};
  let cursor=random();
  for(const s of sectors.sort((a,b)=>a.order-b.order)){
    const share=s.area/layout.totalArea;
    groups[fieldPreference((cursor+share/2)%1)].push(s.region);
    cursor+=share;
  }
  return Object.entries(groups).filter(([,list])=>list.length)
    .map(([preferred,list])=>({preferred,polygons:unionAll(list)}));
}

// Only the biome can override the seeded preference. Recolouring keeps
// all geometry fixed, including the boundaries of the broad uses.
export function classifyBelt(layout,kinds,masks){
  const landUses=[],areas={cropland:0,pasture:0,orchard:0};
  const uniform=new Set(kinds).size===1;
  for(const [i,kind] of kinds.entries()){
    if(uniform&&i)break;
    const allowed=FIELD_USES[kind];
    for(const zone of layout.preferences){
      const use=allowed.includes(zone.preferred)?zone.preferred:allowed[0];
      const polygons=uniform?zone.polygons:intersection(zone.polygons,masks[i]);
      if(polygons.length)landUses.push({kind,use,polygons});
    }
  }
  const fields=[];
  for(const use of Object.keys(areas)){
    const parts=landUses.filter(f=>f.use===use).map(f=>f.polygons);
    if(!parts.length)continue;
    // The clipped zones already partition the belt. Joining their nearly
    // coincident edges again can lose a ring. Keep each piece for drawing.
    if (!uniform && parts.length!==landUses.length) {
      for (const polygons of parts) {
        areas[use]+=polygonArea(polygons);
        fields.push({use,polygons});
      }
      continue;
    }
    const polygons=parts.length===landUses.length?layout.polygons:unionAll(parts);
    areas[use]=polygonArea(polygons);
    fields.push({use,polygons});
  }
  const total=Object.values(areas).reduce((s,n)=>s+n,0);
  if(Math.abs(total-layout.totalArea)>Math.max(.02,total*1e-7))
    throw Error("[naturalMap] classified field area not conserved");
  return {...layout,fields,landUses,areas};
}
