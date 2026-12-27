// Natural land topology, separate from the fixed-bank routing graph.
// One face may have holes; its rings retain orientation and shared half-edges.
// Wet and exterior boundaries are explicit one-sided edges. No bridges,
// roads, or hypothetical river-centreline half-edges are inserted here.
import {ringArea} from "../../../geom/polygon_ops.js";
import {pointSegmentDistance} from "../../../geom/poly.js";
const EPS=2e-6;
const length=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const ringEdges=r=>r.map((a,i)=>[a,r[(i+1)%r.length]]);
const fail=m=>{throw new Error("[naturalMesh] "+m);};
const cellKey=(x,y)=>x+":"+y;
function orient(r,ccw){return (ringArea(r)>0)===ccw?r:r.slice().reverse();}
export function buildNaturalBoundaryMesh({inner,partition}){
  const vertices=[],buckets=new Map(),faces=[],halfEdges=[],edges=[],edgeIndex=new Map();
  function vertex(p){
    const x=Math.floor(p.x/EPS),y=Math.floor(p.y/EPS);
    for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
      for(const i of buckets.get(cellKey(x+dx,y+dy))??[])
        if(length(vertices[i],p)<=EPS)return i;
    }
    const id=vertices.length,k=cellKey(x,y);
    vertices.push({id,x:p.x,y:p.y,shapeSample:false});
    if(!buckets.has(k))buckets.set(k,[]);
    buckets.get(k).push(id);return id;
  }
  const protectedWards=inner.wards.wardsWithRoles;
  const descriptors=[
    ...protectedWards.map(w=>({kind:"inner",wardId:w.id,poly:{outer:w.poly,holes:[]}})),
    ...partition.wards.flatMap(w=>w.dryPolygons.map(poly=>({kind:"outer",wardId:w.id,poly})))
  ];
  const definitions=descriptors.map(d=>({
    ...d,rings:[orient(d.poly.outer,true),...d.poly.holes.map(h=>orient(h,false))].map(r=>r.map(vertex))
  }));
  for(const curve of partition.curves??[])for(const p of curve.points.slice(1,-1))vertices[vertex(p)].shapeSample=true;
  function nodeRing(ids){
    const out=[];
    for(let k=0;k<ids.length;k++){
      const i=ids[k],j=ids[(k+1)%ids.length],a=vertices[i],b=vertices[j];
      if(i===j)continue;
      const dx=b.x-a.x,dy=b.y-a.y,L2=dx*dx+dy*dy,L=Math.sqrt(L2),cuts=[];
      for(const p of vertices){
        if(p.id===i||p.id===j||p.x<Math.min(a.x,b.x)-EPS||p.x>Math.max(a.x,b.x)+EPS||
           p.y<Math.min(a.y,b.y)-EPS||p.y>Math.max(a.y,b.y)+EPS)continue;
        const t=((p.x-a.x)*dx+(p.y-a.y)*dy)/L2;
        if(t>EPS/L&&t<1-EPS/L&&pointSegmentDistance(p,a,b)<=EPS)cuts.push({id:p.id,t});
      }
      out.push(i,...cuts.sort((a,b)=>a.t-b.t||a.id-b.id).map(c=>c.id));
    }
    if(new Set(out).size!==out.length||out.length<3)fail("invalid noded face ring");
    return out;
  }
  for(const d of definitions){
    const face={id:faces.length,kind:d.kind,wardId:d.wardId,rings:[],area:0};
    for(const input of d.rings){
      const ids=nodeRing(input),ring=[];
      face.area+=ringArea(ids.map(i=>vertices[i]));
      for(let i=0;i<ids.length;i++){
        const origin=ids[i],to=ids[(i+1)%ids.length],k=[origin,to].sort((a,b)=>a-b).join(":");
        let edge=edgeIndex.get(k);
        if(!edge){
          edge={id:edges.length,a:origin,b:to,length:length(vertices[origin],vertices[to]),halfEdges:[],kind:null};
          edgeIndex.set(k,edge);edges.push(edge);
        }
        if(edge.halfEdges.length>=2)fail("more than two incident half-edges");
        const h={id:halfEdges.length,origin,to,face:face.id,edgeId:edge.id,twin:null,next:null,prev:null};
        if(edge.halfEdges.length){
          const other=halfEdges[edge.halfEdges[0]];
          if(other.origin!==to||other.to!==origin||other.face===face.id)fail("invalid twin orientation");
          other.twin=h.id;h.twin=other.id;
        }
        edge.halfEdges.push(h.id);halfEdges.push(h);ring.push(h.id);
      }
      for(let i=0;i<ring.length;i++){
        halfEdges[ring[i]].next=ring[(i+1)%ring.length];
        halfEdges[ring[i]].prev=ring[(i+ring.length-1)%ring.length];
      }
      face.rings.push(ring);
    }
    if(face.area<=0)fail("non-positive face");
    faces.push(face);
  }
  const wet=partition.wetPolygons.flatMap(p=>[p.outer,...p.holes].flatMap(ringEdges));
  const perimeter=ringEdges(partition.envelope);
  const on=(p,segments)=>segments.some(([a,b])=>pointSegmentDistance(p,a,b)<EPS*4);
  const adjacency=faces.map(()=>[]);
  for(const e of edges){
    if(e.halfEdges.length===2){
      const [a,b]=e.halfEdges.map(i=>halfEdges[i].face);
      e.kind=faces[a].kind===faces[b].kind?"shared":"protectedInterface";
      adjacency[a].push(b);adjacency[b].push(a);
    }else{
      const a=vertices[e.a],b=vertices[e.b],mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
      e.kind=on(mid,wet)?"waterBank":on(mid,perimeter)?"outerBoundary":null;
      if(!e.kind)fail("unmatched internal boundary at "+mid.x+","+mid.y);
    }
  }
  const components=[],seen=new Set();
  for(const f of faces){
    if(seen.has(f.id))continue;
    const group=[f.id];seen.add(f.id);
    for(let i=0;i<group.length;i++)for(const j of adjacency[group[i]])
      if(!seen.has(j)){seen.add(j);group.push(j);}
    components.push(group);
  }
  const dryArea=faces.reduce((a,f)=>a+f.area,0);
  if(Math.abs(dryArea-partition.dryArea)>Math.max(.002,partition.area*1e-8))fail("dry face area not conserved");
  if(components.length!==partition.outerComponents.length)fail("land connectivity mismatch");
  return {vertices,edges,halfEdges,faces,components,
    audit:{ok:true,dryArea,componentCount:components.length,faceCount:faces.length,
      sharedEdgeCount:edges.filter(e=>e.halfEdges.length===2).length,
      waterBankEdgeCount:edges.filter(e=>e.kind==="waterBank").length,
      outerBoundaryEdgeCount:edges.filter(e=>e.kind==="outerBoundary").length}};
}
