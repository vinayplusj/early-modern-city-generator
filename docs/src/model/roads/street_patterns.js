import {distance, mix} from "../terrain/natural_clearance.js";

const dot = (p,d) => p.x*d.x+p.y*d.y;
const normal = d => ({x:-d.y,y:d.x});
const move = (p,d,k) => ({x:p.x+d.x*k,y:p.y+d.y*k});
const unit = (a,b) => ({x:(b.x-a.x)/distance(a,b),y:(b.y-a.y)/distance(a,b)});

// u belongs to the combined graph. t belongs to the original dry edge.
export function landing(g,f,u) {
  const e=g.edges[f.edgeId], a=g.nodes[e.a], b=g.nodes[e.b];
  const ref=e.boundary, road=mix(a,b,u), n=normal(unit(a,b));
  const curb=move(road,n,f.offset*f.side);
  return {road,curb,ref:{edgeId:e.id,halfEdgeId:f.halfEdgeId,u,
    sourceEdgeId:f.sourceEdgeId,t:ref.t0+u*(ref.t1-ref.t0)}};
}

export function patternFor(model,w,p) {
  const {mesh,fields}=model, g=mesh.streetGraph;
  const first=p.frontage.slice().sort((a,b)=>
    Number(b.role==="primary")-Number(a.role==="primary") ||
    b.length-a.length || a.edgeId-b.edgeId)[0];
  const face=mesh.halfEdges[first.halfEdgeId].face;
  const edge=g.edges[first.edgeId];
  let axis=unit(g.nodes[edge.a],g.nodes[edge.b]);
  const bank=mesh.faces[face].rings.flat().map(i=>mesh.edges[mesh.halfEdges[i].edgeId])
    .filter(e=>e.kind==="waterBank").sort((a,b)=>b.length-a.length || a.id-b.id);
  const use=w.urbanUse;
  let kind=["administrative","market","religious"].includes(use) ? "radial" :
    ["poorResidential","ordinaryResidential","crafts"].includes(use) ? "organic" : "grid";
  if (bank.length && bank.reduce((s,e)=>s+e.length,0)>=20) {
    kind="ribbon";
    const e=bank[0];
    axis=unit(mesh.vertices[e.a],mesh.vertices[e.b]);
  }
  const wall=fields.getValue("distance_to_wall_face",face);
  const base=["industrial","military","educational"].includes(use) ? 36 :
    ["commercial","crafts","poorResidential"].includes(use) ? 23 : 29;
  return {kind,axis,spacing:base+Math.min(6,Math.floor(wall/40)),face};
}

function guides(g,p) {
  const spans=p.frontage.map(f=>({f,a:landing(g,f,f.u0).curb,b:landing(g,f,f.u1).curb}));
  const range=d=>{
    const values=p.polygon.outer.map(v=>dot(v,d));
    return [Math.min(...values),Math.max(...values)];
  };
  // Intersect a guide with the measured curb intervals only.
  function hits(d,level) {
    const n=normal(d), out=[];
    for (const {f,a,b} of spans) {
      const x=dot(a,n), y=dot(b,n);
      if (Math.abs(y-x)<1e-6) continue;
      const k=(level-x)/(y-x);
      if (k<=0 || k>=1) continue;
      const port=landing(g,f,f.u0+k*(f.u1-f.u0));
      out.push({port,s:dot(port.curb,d)});
    }
    return out.sort((a,b)=>a.s-b.s || a.port.ref.edgeId-b.port.ref.edgeId);
  }
  return {range,hits};
}

export function proposals(g,p,pattern) {
  const {kind,axis,spacing}=pattern;
  const {range,hits}=guides(g,p);
  const routes=[];
  function family(d,bend) {
    const [lo,hi]=range(normal(d));
    const count=Math.max(0,Math.floor((hi-lo)/spacing));
    for (let i=0;i<count;i++) {
      const level=lo+(hi-lo)*(i+1)/(count+1), stops=hits(d,level);
      for (let j=1;j<stops.length;j++) {
        const a=stops[j-1].port, b=stops[j].port;
        if (distance(a.curb,b.curb)<spacing*.65) continue;
        const mids=[];
        if (bend) {
          const shift=Math.min(spacing/4,distance(a.curb,b.curb)/10);
          const sign=level<=(lo+hi)/2 ? 1 : -1;
          mids.push(move(mix(a.curb,b.curb,.34),normal(d),sign*shift),
            move(mix(a.curb,b.curb,.69),normal(d),sign*shift/2));
        }
        routes.push({a,b,mids});
      }
    }
  }
  if (kind==="radial") {
    const mid=d=>{const [a,b]=range(d);return (a+b)/2;};
    const n=normal(axis), hub=move(move({x:0,y:0},axis,mid(axis)),n,mid(n));
    for (let i=0;i<8;i++) {
      const angle=i*Math.PI/4;
      const d=move(move({x:0,y:0},axis,Math.cos(angle)),n,Math.sin(angle));
      const stop=hits(d,dot(hub,normal(d))).find(x=>x.s>dot(hub,d)+spacing/3);
      if (stop) routes.push({a:stop.port,b:null,mids:[hub]});
    }
  } else {
    family(axis,kind==="organic");
    if (kind!=="ribbon") family(normal(axis),kind==="organic");
  }
  return routes;
}

// Try crossings at regular intervals along the bank. Every end is
// a measured dry kerb. A water boundary cannot supply a landing.
export function ribbonCrossings(g,p,{axis,spacing}) {
  const {range,hits}=guides(g,p), across=normal(axis);
  const [lo,hi]=range(axis);
  const count=Math.max(2,Math.ceil((hi-lo)/(2*spacing)));
  const direct=[], returns=[];
  const slice=t=>hits(across,-(lo+(hi-lo)*t));
  for (let i=1;i<count;i++) {
    const stops=slice(i/count);
    for (let j=1;j<stops.length;j++) {
      const a=stops[j-1].port, b=stops[j].port;
      if (distance(a.curb,b.curb)>=spacing*.65) direct.push({a,b,mids:[]});
    }
  }

  // Try a return along the bank, then across it for a curved shore.
  // Neither end may terminate in water or in the middle of a block.
  for (const d of [across,axis]) {
    const [left,right]=range(normal(d)), [near,far]=range(d);
    const half=Math.min(.75*spacing,(right-left)/4);
    if (half<spacing/2) continue;
    for (const offset of [0,-spacing,spacing]) {
      const centre=(left+right)/2+offset;
      for (const a of hits(d,centre-half)) for (const b of hits(d,centre+half)) {
        const mid=(near+far)/2;
        if ((a.s-mid)*(b.s-mid)<=0) continue;
        const sign=a.s<mid ? 1 : -1;
        const level=(a.s+b.s)/2+sign*spacing;
        const da=level-a.s, db=level-b.s;
        if (Math.min(sign*da,sign*db)<spacing/2) continue;
        returns.push({a:a.port,b:b.port,mids:[
          move(a.port.curb,d,da),move(b.port.curb,d,db)
        ]});
      }
    }
  }
  return {direct,returns};
}
