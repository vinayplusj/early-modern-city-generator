// Deterministic planar overlay for simple, non-overlapping polygon components.
// Representation: multipolygon = [{outer:[{x,y},...],holes:[[...],...]}].
// Rings are open, outer CCW, holes CW. Resolve intersections on a fixed grid.
// This is a local implementation; no runtime CDN or package dependency.
const GRID=1e-7, TOL=GRID*2;
const key=p=>Math.round(p.x/GRID)+":"+Math.round(p.y/GRID);
const snap=p=>({x:Math.round(p.x/GRID)*GRID,y:Math.round(p.y/GRID)*GRID});
const cross=(ax,ay,bx,by)=>ax*by-ay*bx;
const len=(a,b)=>Math.hypot(b.x-a.x,b.y-a.y);
const edges=r=>r.map((a,i)=>[a,r[(i+1)%r.length]]);
const fail=msg=>{throw new Error("[polygonOps] "+msg);};
export function ringArea(r){
  if(r.length<3)return 0;
  const o=r[0];
  let sum=0;
  for (let i=0;i<r.length;i++) {
    const a=r[i],b=r[(i+1)%r.length];
    sum+=cross(a.x-o.x,a.y-o.y,b.x-o.x,b.y-o.y);
  }
  return sum/2;
}
function clean(r,ccw){
  if(!Array.isArray(r))fail("invalid ring");
  const out=[];
  for(const p of r){
    if(!Number.isFinite(p?.x)||!Number.isFinite(p?.y))fail("invalid coordinate");
    const q=snap(p);
    if(!out.length||key(q)!==key(out.at(-1)))out.push(q);
  }
  if(out.length>1&&key(out[0])===key(out.at(-1)))out.pop();
  const area=ringArea(out);
  if(out.length<3||Math.abs(area)<GRID*GRID)fail("degenerate ring");
  return (area>0)===ccw?out:out.reverse();
}
export function polygon(outer,holes=[]){return [{outer:clean(outer,true),holes:holes.map(h=>clean(h,false))}];}
export function polygonArea(mp){
  return mp.reduce((s,p)=>s+ringArea(p.outer)+p.holes.reduce((h,r)=>h+ringArea(r),0),0);
}
function inRing(p,r){
  let inside=false;
  for(let i=0,j=r.length-1;i<r.length;j=i++){
    const a=r[j],b=r[i];
    if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x) inside=!inside;
  }
  return inside;
}
function onRing(p,r){
  for(let i=0,j=r.length-1;i<r.length;j=i++){
    const a=r[j],b=r[i];
    if(p.x<Math.min(a.x,b.x)-TOL||p.x>Math.max(a.x,b.x)+TOL||p.y<Math.min(a.y,b.y)-TOL||p.y>Math.max(a.y,b.y)+TOL)continue;
    const dx=b.x-a.x,dy=b.y-a.y,L=len(a,b);
    if(Math.abs(cross(dx,dy,p.x-a.x,p.y-a.y))<=TOL*L &&
       (p.x-a.x)*dx+(p.y-a.y)*dy>=-TOL*L &&
       (p.x-b.x)*dx+(p.y-b.y)*dy<=TOL*L)return true;
  }
  return false;
}
export function containsPolygon(mp,p,{boundary=false}={}){
  return mp.some(({outer,holes})=>{
    if(onRing(p,outer)||holes.some(r=>onRing(p,r)))return boundary;
    return inRing(p,outer)&&!holes.some(r=>inRing(p,r));
  });
}
const inside=(mp,p)=>mp.some(({outer,holes})=>inRing(p,outer)&&!holes.some(r=>inRing(p,r)));
function normalize(mp){
  if(!Array.isArray(mp))fail("invalid multipolygon");
  return mp.flatMap(p=>polygon(p.outer,p.holes??[]));
}
function segments(mp,operand){
  return mp.flatMap(p=>[p.outer,...p.holes].flatMap(r=>edges(r).map(([a,b])=>({
    a,b,operand,cuts:[{t:0,p:a},{t:1,p:b}], minX:Math.min(a.x,b.x),maxX:Math.max(a.x,b.x),
    minY:Math.min(a.y,b.y),maxY:Math.max(a.y,b.y),L:len(a,b)
  }))));
}
function overlaps(a,b){
  return a.minX<=b.maxX+TOL&&b.minX<=a.maxX+TOL&&a.minY<=b.maxY+TOL&&b.minY<=a.maxY+TOL;
}
function cut(s,t,p){
  if(t<-TOL/s.L||t>1+TOL/s.L)return;
  if(t<=TOL/s.L){s.cuts.push({t:0,p});return;}
  if(1-t<=TOL/s.L){s.cuts.push({t:1,p});return;}
  s.cuts.push({t,p});
}
function node(a,b){
  if(!overlaps(a,b))return;
  const rx=a.b.x-a.a.x,ry=a.b.y-a.a.y,sx=b.b.x-b.a.x,sy=b.b.y-b.a.y;
  const qx=b.a.x-a.a.x,qy=b.a.y-a.a.y,den=cross(rx,ry,sx,sy);
  // Collinear overlaps and endpoint touches must split both sides identically.
  const nearLine=Math.abs(cross(rx,ry,qx,qy))<=TOL*a.L &&
    Math.abs(cross(rx,ry,b.b.x-a.a.x,b.b.y-a.a.y))<=TOL*a.L;
  if(nearLine && Math.abs(den)<=TOL*(a.L+b.L)){
    for(const [p,t] of [[b.a,0],[b.b,1]]){
      const u=((p.x-a.a.x)*rx+(p.y-a.a.y)*ry)/(a.L*a.L);
      if(u>=-TOL/a.L&&u<=1+TOL/a.L)cut(a,u,p);
    }
    for(const p of [a.a,a.b]){
      const u=((p.x-b.a.x)*sx+(p.y-b.a.y)*sy)/(b.L*b.L);
      if(u>=-TOL/b.L&&u<=1+TOL/b.L)cut(b,u,p);
    }
    return;
  }
  if(Math.abs(den)<1e-14*a.L*b.L)return;
  const t=cross(qx,qy,sx,sy)/den,u=cross(qx,qy,rx,ry)/den;
  if(t<-TOL/a.L||t>1+TOL/a.L||u<-TOL/b.L||u>1+TOL/b.L)return;
  // Use the original endpoint if the hit is close to one, else one shared
  // snapped intersection. Both operands must use identical coordinates.
  const p=t<=TOL/a.L?a.a:t>=1-TOL/a.L?a.b:
    u<=TOL/b.L?b.a:u>=1-TOL/b.L?b.b:snap({x:a.a.x+t*rx,y:a.a.y+t*ry});
  cut(a,t,p);cut(b,u,p);
}
function atomic(segs){
  const out=new Map();
  for(const s of segs){
    s.cuts.sort((a,b)=>a.t-b.t||key(a.p).localeCompare(key(b.p)));
    const cuts=[];
    for(const c of s.cuts){
      if(cuts.length&&Math.abs(c.t-cuts.at(-1).t)*s.L<=TOL){
        // Prefer an exact existing endpoint at 0/1 and one deterministic
        // shared point for near-coincident intersections.
        if(c.t===1)cuts[cuts.length-1]=c;
        continue;
      }
      cuts.push(c);
    }
    for(let i=1;i<cuts.length;i++){
      const a=cuts[i-1].p,b=cuts[i].p,ka=key(a),kb=key(b);
      if(ka===kb)continue;
      const forward=ka<kb,k=forward?ka+"|"+kb:kb+"|"+ka;
      let e=out.get(k);
      if(!e){e={a:forward?a:b,b:forward?b:a,sides:[null,null]};out.set(k,e);}
      if(e.sides[s.operand]!==null&&e.sides[s.operand]!==forward)fail("overlapping input boundaries");
      e.sides[s.operand]=forward;
    }
  }
  return [...out.values()];
}
function traceRings(boundary){
  const outgoing=new Map();
  for(const e of boundary){
    const k=key(e.a);if(!outgoing.has(k))outgoing.set(k,[]);
    outgoing.get(k).push(e);
  }
  // At a point-contact, follow the edge just clockwise from the incoming
  // reverse ray, keeping the filled planar face on the left.
  const angle=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x);
  for(const e of boundary){
    const options=outgoing.get(key(e.b))??[],back=angle(e.b,e.a);
    if(!options.length)fail("open overlay boundary");
    e.next=options.slice().sort((p,q)=>{
      const cw=o=>(back-angle(o.a,o.b)+2*Math.PI)%(2*Math.PI);
      return cw(p)-cw(q)||key(p.b).localeCompare(key(q.b));
    })[0];
  }
  const rings=[],seen=new Set();
  for(const first of boundary){
    if(seen.has(first))continue;
    const loop=[];let e=first;
    do{
      if(seen.has(e))fail("non-manifold overlay boundary");
      seen.add(e);loop.push(e.a);e=e.next;
    }while(e!==first);
    // Point-touching cycles may revisit one vertex; separate those rings.
    function split(r){
      const visited=new Map();
      for(let i=0;i<r.length;i++){
        const k=key(r[i]);
        if(visited.has(k)){
          const j=visited.get(k);split(r.slice(j,i));split([...r.slice(0,j),...r.slice(i)]);return;
        }
        visited.set(k,i);
      }
      if(r.length>=3&&Math.abs(ringArea(r))>GRID*GRID)rings.push(r);
    }
    split(loop);
  }
  const polys=rings.filter(r=>ringArea(r)>0).map(outer=>({outer,holes:[]}));
  for(const h of rings.filter(r=>ringArea(r)<0)){
    const hosts=polys.filter(p=>h.some(v=>inRing(v,p.outer)&&!onRing(v,p.outer)))
      .sort((a,b)=>ringArea(a.outer)-ringArea(b.outer));
    if(!hosts.length)fail("hole has no containing outer ring");
    hosts[0].holes.push(h);
  }
  return polys;
}
// Group consecutive segments without changing their order. A box that
// cannot touch x can be skipped with exactly the original tolerance.
function intersectSegments(as,bs) {
  if (as.length*bs.length<8192) {
    for (const x of as) for (const y of bs) node(x,y);
    return;
  }
  const groups=[];
  for (let i=0;i<bs.length;i+=16) {
    const group={start:i,end:Math.min(i+16,bs.length),
      minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity};
    for (let j=i;j<group.end;j++) {
      const e=bs[j];
      group.minX=Math.min(group.minX,e.minX);
      group.minY=Math.min(group.minY,e.minY);
      group.maxX=Math.max(group.maxX,e.maxX);
      group.maxY=Math.max(group.maxY,e.maxY);
    }
    groups.push(group);
  }
  for (const x of as) for (const g of groups) {
    if (overlaps(x,g)) for (let j=g.start;j<g.end;j++) node(x,bs[j]);
  }
}

function overlay(a,b,op){
  const A=normalize(a),B=normalize(b);
  if(!A.length)return op==="union"?B:[];
  if(!B.length)return op==="intersection"?[]:A;
  const as=segments(A,0),bs=segments(B,1);
  intersectSegments(as,bs);
  const result=[],f=(a,b)=>op==="union"?a||b:op==="intersection"?a&&b:a&&!b;
  for(const e of atomic([...as,...bs])){
    const m={x:(e.a.x+e.b.x)/2,y:(e.a.y+e.b.y)/2};
    const [aSide,bSide]=e.sides;
    const a=aSide===null?inside(A,m):aSide,b=bSide===null?inside(B,m):bSide;
    const left=f(a,b),right=f(aSide===null?a:!a,bSide===null?b:!b);
    if(left!==right)result.push(left?{a:e.a,b:e.b}:{a:e.b,b:e.a});
  }
  return traceRings(result);
}
export const intersection=(a,b)=>overlay(a,b,"intersection");
export const difference=(a,b)=>overlay(a,b,"difference");
export const union=(a,b)=>overlay(a,b,"union");
export function unionAll(parts){
  if(!parts.length)return [];
  if(parts.length===1)return normalize(parts[0]);
  const mid=Math.floor(parts.length/2);
  return union(unionAll(parts.slice(0,mid)),unionAll(parts.slice(mid)));
}
