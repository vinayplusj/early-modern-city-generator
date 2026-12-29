// Geometry queries used by the post-warp natural road layer.
import {polygon,containsPolygon,prepareContains} from "../../geom/polygon_ops.js";
import {pointSegmentDistance} from "../../geom/poly.js";
import {segmentIntersection} from "../../geom/intersections.js";

const EPS=1e-6;
export const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
export const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
export const point=p=>({x:p.x,y:p.y});
export function areaQuery(mp){
  const edges=mp.flatMap(p=>[p.outer,...p.holes].flatMap(r=>
    r.map((a,i)=>{const b=r[(i+1)%r.length];return {a,b,
      minX:Math.min(a.x,b.x),maxX:Math.max(a.x,b.x),
      minY:Math.min(a.y,b.y),maxY:Math.max(a.y,b.y)};})));
  // A quick rejection can skip a detailed ring scan. Include the stroke
  // width and tolerance before rejecting a segment near the bounding box.
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(const e of edges){
    left=Math.min(left,e.minX);right=Math.max(right,e.maxX);
    top=Math.min(top,e.minY);bottom=Math.max(bottom,e.maxY);
  }
  const separate=(a,b,pad)=>Math.max(a.x,b.x)<left-pad-EPS||
    Math.min(a.x,b.x)>right+pad+EPS||Math.max(a.y,b.y)<top-pad-EPS||
    Math.min(a.y,b.y)>bottom+pad+EPS;
  // Repeated tests of one vertex against this particular geometry.
  // Boundary inclusion changes the answer. Keep the two cases separate.
  const membership=[new WeakMap(),new WeakMap()];
  const test=edges.length>=80 ? prepareContains(mp) : null;
  function has(p,boundary=false) {
    if (separate(p,p,0)) return false;
    const saved=membership[boundary ? 1 : 0], old=saved.get(p);
    if (old && old.x===p.x && old.y===p.y) return old.value;
    const value=test ? test(p,boundary) : containsPolygon(mp,p,{boundary});
    saved.set(p,{x:p.x,y:p.y,value});
    return value;
  }
  // Short segments often cross just one horizontal strip.
  const count=edges.length>=96 && bottom>top ? 32 : 1;
  const row=y=>Math.max(0,Math.min(count-1,Math.floor((y-top)*count/(bottom-top))));
  const strips=Array.from({length:count},()=>[]);
  if (count>1) for (const e of edges) {
    const last=row(e.maxY);
    for (let i=row(e.minY);i<=last;i++) strips[i].push(e);
  }
  function nearEdges(a,b,pad=0){
    const x0=Math.min(a.x,b.x)-pad,x1=Math.max(a.x,b.x)+pad;
    const y0=Math.min(a.y,b.y)-pad,y1=Math.max(a.y,b.y)+pad;
    const list=count>1 && row(y0-EPS)===row(y1+EPS) ? strips[row(y0-EPS)] : edges;
    return list.filter(e=>e.maxX>=x0-EPS&&e.minX<=x1+EPS&&
      e.maxY>=y0-EPS&&e.minY<=y1+EPS);
  }
  // Partition the segment into intervals using every actual ring intersection,
  // including hole boundaries and collinear overlaps.
  function intervals(a,b){
    const L=distance(a,b);if(L<EPS)return [a];
    const cuts=[0,1],dx=b.x-a.x,dy=b.y-a.y;
    for(const e of nearEdges(a,b)){
      const h=segmentIntersection(a,b,e.a,e.b);
      if(h.type==="proper"||h.type==="touch")cuts.push(Math.max(0,Math.min(1,h.t)));
      if(h.type==="collinear")for(const p of [e.a,e.b]){
        const t=((p.x-a.x)*dx+(p.y-a.y)*dy)/(L*L);
        if(t>0&&t<1)cuts.push(t);
      }
    }
    cuts.sort((a,b)=>a-b);
    return cuts.slice(1).flatMap((t,i)=>t-cuts[i]>EPS/L?[mix(a,b,(t+cuts[i])/2)]:[]);
  }
  function hitsBoundary(a,b,pad){
    for(const e of nearEdges(a,b,pad)){
      const h=segmentIntersection(a,b,e.a,e.b);
      if(h.type==="proper"||h.type==="touch")return true;
      if(Math.min(pointSegmentDistance(a,e.a,e.b),pointSegmentDistance(b,e.a,e.b),
          pointSegmentDistance(e.a,a,b),pointSegmentDistance(e.b,a,b))<pad+EPS)return true;
    }
    return false;
  }
  // Inclusive containment for dry land; pad is an optional distance to its boundary.
  const inside=(a,b,pad=0)=>has(a,true)&&
    (a===b||(has(b,true)&&intervals(a,b).every(p=>has(p,true))))&&
    (!pad||!hitsBoundary(a,b,pad));
  // Open segment cannot enter or run along the area. Boundary endpoints may
  // be allowed only for explicitly typed terminals (e.g. dock landing).
  const outside=(a,b,pad=0,terminal=false)=>{
    if(separate(a,b,pad))return true;
    if(a===b)return !has(a,true)&&(!pad||!hitsBoundary(a,b,pad));    
    if(has(a,!terminal)||has(b,!terminal)||intervals(a,b).some(p=>has(p,true))||
      (pad&&hitsBoundary(a,b,pad)))return false;
    if(distance(a,b)>EPS)for(const e of nearEdges(a,b)){
      const h=segmentIntersection(a,b,e.a,e.b);
      if((h.type==="proper"||h.type==="touch")&&
        (!terminal||(h.t>EPS&&h.t<1-EPS)))return false;
    }
    return true;
  };
  return {mp,has,inside,outside};
}
export function auditNaturalFortress({partition,curtain,wall,bastions,ditch,glacis,ravelins=[]}){
  const wet=areaQuery(partition.wetPolygons);
  const loops=[["curtain",curtain],["composite",wall],["ditch",ditch],["glacis",glacis],
    ...bastions.map((p,i)=>["bastion:"+i,p]),...ravelins.map((p,i)=>["ravelin:"+i,p])];
  // The complete filled fort exclusion, not just vertices or centreline.
  // Wet entirely inside a fort loop must also be rejected.
  const details=loops.map(([id,ring])=>{
    const fort=areaQuery(polygon(ring));
    const gap=0.5; // model units; additional separation from conservative wet polygon
    const touches=ring.some((a,i)=>!wet.outside(a,ring[(i+1)%ring.length],gap));
    const encloses=partition.wetPolygons.some(p=>fort.has(p.outer[0],true));
    return {id,ok:!touches&&!encloses};
  });
  return {ok:details.every(d=>d.ok),gap:0.5,details};
}
