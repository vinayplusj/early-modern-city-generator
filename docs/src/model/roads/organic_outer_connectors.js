// Shape only selected supplemental outer streets. Each undirected link gets
// one path, even when two routes use it in opposite directions.
import {segmentIntersection} from "../../geom/intersections.js";
import {pointSegmentDistance} from "../../geom/poly.js";
import {polygon} from "../../geom/polygon_ops.js";
import {areaQuery,distance,mix,point} from "../terrain/natural_clearance.js";
import {rngFork} from "../rng/rng_fork.js";

function sample(a,b,seed,key,scale){
  const L=distance(a,b), n=Math.max(10,Math.ceil(L/3));
  const rng=rngFork(seed,"outerConnector:"+key);
  const h=(rng()<.5?-1:1)*scale*Math.min(4,L*(rng()<.12 ? .042 : .019));
  const skew=rng()*.55-.275;
  const path=[a];
  for(let i=1;i<n;i++){
    // The first and last short segments retain the original endpoint tangents.
    const u=(i-1)/(n-2), p=mix(a,b,i/n);
    const offset=h*16*u*u*(1-u)*(1-u)*(1+skew*(2*u-1));
    path.push({x:p.x-(b.y-a.y)*offset/L,y:p.y+(b.x-a.x)*offset/L});
  }
  return [...path,b];
}

// Compare each proposed link against the other selected streets, including
// any curves already accepted during this pass. Contacts at existing ends
// are allowed. A shared length or a new interior crossing is forbidden.
function crosses(path,other){
  const start=path[0],end=path.at(-1),eps=1e-6;
  for(let i=1;i<path.length;i++)for(let j=1;j<other.length;j++){
    const a=path[i-1],b=path[i],c=other[j-1],d=other[j];
    const hit=segmentIntersection(a,b,c,d);
    if(hit.type==="proper")return true;
    if(hit.type==="touch"&&distance(hit.p,start)>eps&&distance(hit.p,end)>eps)return true;
    if(hit.type==="collinear"){
      const interior=(p,u,v)=>pointSegmentDistance(p,u,v)<=eps&&
        distance(p,u)>eps&&distance(p,v)>eps;
      if(interior(a,c,d)||interior(b,c,d)||interior(c,a,b)||interior(d,a,b)||
        (pointSegmentDistance(a,c,d)<=eps&&pointSegmentDistance(b,c,d)<=eps))return true;
    }
  }
  return false;
}

export function curveOuterConnectors(city,plan,result,wet,scale,only){
  const dry=areaQuery(city.split.naturalPartition.dryPolygons);
  const water=areaQuery(wet);
  const obstacles=[city.glacisOuter,city.wall,...city.bastionPolys,...city.ravelins]
    .map(r=>areaQuery(polygon(r)));
  const safe=(a,b)=>dry.inside(a,b)&&water.outside(a,b,1.5)&&
    obstacles.every(o=>o.outside(a,b,1.5));
  const nodes=plan.graph.nodes.slice(),edges=plan.graph.edges.slice();
  const paths=new Map(), skipped=[];
  const streets=new Map(result.roads.edges.map(e=>[e.id,[nodes[e.a],nodes[e.b]]]));
  for(const e of result.roads.edges){
    const a=nodes[e.a],b=nodes[e.b];
    if(e.kind!=="dryConnector"||a.zone!=="outer"||b.zone!=="outer"||e.length<18)continue;
    if(only!=null&&e.id!==only){skipped.push({id:e.id,reason:"frontage fallback"});continue;}
    const parts=result.roadGraph.sourcePieces["plan:"+e.id];
    if(parts.length!==1||result.roadGraph.edges[parts[0].edgeId].sources.length!==1){
      skipped.push({id:e.id,reason:"junction or overlap"}); continue;
    }
    let path=null, reason="clearance";
    for(const factor of [1,-1,.5,-.5,.25,-.25]){
      const trial=sample(a,b,city.seed,e.id,scale*factor);
      if(!trial.slice(1).every((q,i)=>safe(trial[i],q)))continue;
      if([...streets].some(([id,line])=>id!==e.id&&crosses(trial,line))){
        reason="junction";continue;
      }
      path=trial;break;
    }
    if(!path){skipped.push({id:e.id,reason});continue;}
    streets.set(e.id,path);
    const nodeIds=[e.a],edgeIds=[];
    for(const p of path.slice(1,-1)){
      nodeIds.push(nodes.length);
      nodes.push({...p,id:nodes.length,zone:"outer",kind:"connectorSample",shapeSample:true});
    }
    nodeIds.push(e.b);
    for(let i=1;i<nodeIds.length;i++){
      const a=nodeIds[i-1],b=nodeIds[i],id=i===1?e.id:edges.length;
      edges[id]={...e,id,a,b,connectorId:e.id,length:distance(nodes[a],nodes[b])};
      edgeIds.push(id);
    }
    paths.set(e.id,{nodeIds,edgeIds});
  }

  const adj=nodes.map(()=>[]);
  for(const e of edges){
    adj[e.a].push({to:e.b,edgeId:e.id,length:e.length});
    adj[e.b].push({to:e.a,edgeId:e.id,length:e.length});
  }
  const roads=plan.roads.map(r=>{
    const nodeIds=[r.nodeIds[0]],edgeIds=[];
    for(const [i,id] of r.edgeIds.entries()){
      const path=paths.get(id);
      if(!path){edgeIds.push(id);nodeIds.push(r.nodeIds[i+1]);continue;}
      const forward=path.nodeIds[0]===r.nodeIds[i];
      edgeIds.push(...(forward?path.edgeIds:path.edgeIds.slice().reverse()));
      nodeIds.push(...(forward?path.nodeIds.slice(1):path.nodeIds.slice(0,-1).reverse()));
    }
    return {...r,nodeIds,edgeIds,polyline:nodeIds.map(id=>point(nodes[id])),
      length:edgeIds.reduce((s,id)=>s+edges[id].length,0)};
  });
  return {...plan,graph:{nodes,edges,adj},roads,
    connectorCurves:{scale,ids:[...paths.keys()],skipped}};
}

// Only degree-two samples may be added. All original junctions survive
// because the changed links had no interior cuts and their ends are fixed.
export function sameConnectorTopology(before,after,roads){
  const changed=roads.edges.filter(e=>e.connectorId!=null);
  const extra=changed.length-new Set(changed.map(e=>e.connectorId)).size;
  if(after.nodes.length!==before.nodes.length+extra||
     after.edges.length!==before.edges.length+extra)return false;
  for(const e of changed){
    const parts=after.sourcePieces["plan:"+e.id];
    if(parts.length!==1||after.edges[parts[0].edgeId].sources.length!==1)return false;
    for(const [id,k] of [[e.a,"from"],[e.b,"to"]]){
      if(roads.nodes[id].kind==="connectorSample"&&after.adj[parts[0][k]].length!==2)return false;
    }
  }
  return true;
}
