// Milestone 5.10. Work in model coordinates after the city and both belts exist.
import { add, sub, mul, dist, normalize, perp } from "../geom/primitives.js";
import { pointInPolyOrOn, pointSegmentDistance, signedArea } from "../geom/poly.js";
import { rngFork } from "./rng/rng_fork.js";
import { withinDistance } from "./water_on_mesh/fortress_clearance.js";

const EPS = 1e-7;
const cross = (a,b) => a.x*b.y - a.y*b.x;
const move = (p,v,k) => add(p,mul(v,k));
const mix = (a,b,t) => move(a,sub(b,a),t);

// The boundary rings share the same centre. Return an edge position as
// well as the hit so a shoreline can end between two envelope vertices.
export function rimHit(centre, start, ring) {
  const axis = normalize(sub(start,centre));
  let best;
  for (let i=0; i<ring.length; i++) {
    const a=ring[i], edge=sub(ring[(i+1)%ring.length],a);
    const delta=sub(a,start), det=cross(axis,edge);
    if (Math.abs(det)<EPS) continue;
    const length=cross(delta,edge)/det, u=cross(delta,axis)/det;
    if (length<=EPS || u < -EPS || u > 1+EPS || (best && length>=best.length)) continue;
    const at=u<EPS ? i : u>1-EPS ? (i+1)%ring.length : i+u;
    best={point:move(start,axis,length), axis, length, at};
  }
  if (!best) throw Error("Missing countryside boundary intersection");
  return best;
}

// Append a cubic without duplicating the previous endpoint.
function cubic(path, a, b, end, n=16) {
  const start=path.at(-1);
  for (let i=1; i<n; i++) {
    const t=i/n, mid=mix(a,b,t);
    path.push(mix(mix(mix(start,a,t),mid,t),mix(mid,mix(b,end,t),t),t));
  }
  path.push(end);
}

function arm(points, hit, neighbour, side, protectedPoints, reach) {
  const {axis,point:tip,length:L}=hit, origin=points[0];
  const wet=mul(perp(axis),side);
  const at=(t,w=0)=>move(move(origin,axis,t*L),wet,w);
  // Only round the end of the first straight run. Never trim past a
  // dock, a river outlet or a change of direction on the city shore.
  const along=normalize(sub(points[1],origin));
  let trim=0;
  while (trim+1<points.length/2) {
    const q=points[trim+1];
    if (dist(origin,q)>38 || Math.abs(cross(along,sub(q,origin)))>EPS ||
        protectedPoints.some(p=>dist(p,q)<EPS)) break;
    trim++;
  }
  // Join along an edge, leaving any original corner on the city mesh.
  const join=trim ? mix(points[trim-1],points[trim],0.85) : origin;
  const path=[join];
  const rise=dist(origin,join);
  if (trim) cubic(path,move(origin,along,rise*0.24),at(0.045),at(0.23));
  else if (reach > 0) {
    // Ease from the city shoreline tangent onto the reserved outer strip.
    cubic(path, move(origin,along,-10), at(0.06), at(0.23));
  }  
  cubic(path,at(0.43),at(0.52,11),at(0.74,11));
  if (reach > 0) {
    // Stay inside the reserved beach. Sample from a fixed origin so
    // resizing only reveals more of the same shore.
    path.push(at(1, 11));
    for (let d = 24; d < reach + 24; d += 24) {
      const offset = 5.5 + 3.5 * Math.cos(d / 65) + 2 * Math.cos(d / 39);
      path.push(move(move(tip, axis, d), wet, offset));
    }
  } else {
    // Retain the rounded cap for the finite countryside data.
    const tangent=normalize(sub(neighbour,tip));
    cubic(path,at(0.94,11),move(tip,tangent,-7),tip);
  }
  return {path,keep: Math.max(1,trim)};
}

// A positive reach creates a temporary land clip for the current view.
export function buildShore(city, reach = 0) {
  const {water,anchors,biomes}=city, shore=water.shorelineOnMesh;
  if (!shore) return null;
  const ring=biomes.envelope, n=ring.length;
  const side=Math.sign(signedArea([...shore,anchors.centre]));
  const step=side===Math.sign(signedArea(ring)) ? 1 : -1;
  const a=rimHit(anchors.centre,shore[0],ring);
  const b=rimHit(anchors.centre,shore.at(-1),ring);
  const offset=i=>((i-b.at)*step+n)%n;
  const arc=ring.map((p,i)=>({p,d:offset(i)}))
    .filter(v=>v.d>EPS && v.d<offset(a.at)-EPS)
    .sort((v,w)=>v.d-w.d).map(v=>v.p);
  const pins=[anchors.docks,water.riverOnMesh?.at(-1)].filter(Boolean);
  const left=arm(shore,a,arc.at(-1),side,pins,reach);
  const right=arm([...shore].reverse(),b,arc[0],-side,pins,reach);
  const line=[...left.path.reverse(),...shore.slice(left.keep,shore.length-right.keep),
    ...right.path];
  const rim = reach ? arc.map(p =>
    move(p, normalize(sub(p, anchors.centre)), reach)) : arc;
  return {line, land: [...line, ...rim]};
}

// Three cubic spans share tangents. Every control stays inside its
// reserved strip, including the half width of the rendered road.
function spline(origin,hit,bend,early) {
  const {axis,length:L,point}=hit, normal=perp(axis);
  const at=(t,d=0)=>move(move(origin,axis,t*L),normal,d*bend);
  const path=[origin];
  cubic(path,early ? at(0.035,1) : at(0.10),at(0.20,1),at(0.30,1),8);
  const far=early ? 0.55 : -0.85;
  cubic(path,at(0.40,1),at(0.60,far),at(0.70,far),10);
  cubic(path,at(0.80,far),at(0.90),point,8);
  return path;
}

function safe(path, radius, city, coast, channels, roads) {
  const shore=coast?.line;
  for (let i=1; i<path.length; i++) {
    const a=path[i-1], b=path[i];
    if (pointInPolyOrOn(b,city.outerBoundary) ||
        !pointInPolyOrOn(b,coast?.land ?? city.biomes.envelope,EPS)) return false;
    const close=(p,q,r)=>withinDistance(a,b,p,q,r+radius);
    for (let j=1; j<shore?.length; j++) {
      if (close(shore[j-1],shore[j],11)) return false;
    }
    for (const c of channels) {
      if (close(c.start,c.end,c.bank/2)) return false;
    }
    const water=city.water;
    for (let j=1; j<water.riverOnMesh?.length; j++) {
      if (close(water.riverOnMesh[j-1],water.riverOnMesh[j],6)) return false;
    }
    const branch=water.tributary?.points;
    for (let j=1; j<branch?.length; j++) {
      if (close(branch[j-1],branch[j],5)) return false;
    }
    for (const r of roads) {
      for (let j=1; j<r.path.length; j++) {
        if (close(r.path[j-1],r.path[j],r.width/2)) return false;
      }
    }
  }
  return true;
}

// Retain the city-only road graph for the earlier stages. The combined
// graph shares every existing node and edge and appends the new branches.
export function buildCountryside(city) {
  const coast=buildShore(city), {corridors,envelope}=city.biomes;
  const {nodes,edges}=city.roadGraph;
  const graph={nodes:[...nodes],edges:[...edges]};
  let next=nodes.reduce((m,n)=>Math.max(m,n.id),-1)+1;
  const channels=corridors.filter(c=>(c.kind==="river" || c.kind==="tributary") &&
    c.vertexId!==city.water.mouthVertexId);
  const exits=corridors.filter(c=>c.kind==="gate" || c.kind==="bridge");
  // A bridge exit can sit inside the decorative wash of a projected
  // channel. Narrow only the wash. Keep the blue channel full width.
  const banks={};
  const waterLines=channels.map(c=>{
    const normal=c.kind==="tributary" ? 10 : 12;
    const gap=Math.min(...exits.map(e=>
      pointSegmentDistance(e.start,c.start,c.end)-(e.kind==="gate" ? 1.5 : 0.75)));
    const bank=Math.min(normal,Math.max(8,2*(gap-0.15)));
    banks[c.vertexId]=bank;
    return {...c,bank};
  });
  const roads=[], blocked=[];
  for (const c of exits) {
    // Multiple gate routes can end at the same mesh vertex.
    if (roads.some(r=>r.vertexId===c.vertexId) || blocked.includes(c.vertexId)) continue;
    const gate=c.kind==="gate", kind=gate ? "primary" : "secondary";
    const width=gate ? 3 : 1.5;
    const head=nodes.find(n=>dist(n,c.start)<EPS);
    if (!head) throw Error("Missing road node at countryside exit");
    const hit=rimHit(city.anchors.centre,c.start,envelope);
    const rand=rngFork(city.seed,"exterior:"+c.kind+":"+c.vertexId);
    const bend=(c.halfWidth-width/2-0.25)*(0.73+0.27*rand())*(rand()<0.5?-1:1);
    let path;
    // A river can leave the city beside a bridge exit. Try both bends
    // and an earlier turn before falling back to the strip centre.
    for (const [factor,early] of [[1],[-1],[1,true],[-1,true],[0.5],[-0.5],[0]]) {
      const trial=spline(c.start,hit,bend*factor,early);
      if (safe(trial,width/2,city,coast,waterLines,roads)) {
        path=trial;
        break;
      }
    }
    if (!path) {
      blocked.push(c.vertexId);
      continue;
    }
    const id=roads.length, nodeIds=[head.id];
    for (let j=1; j<path.length; j++) {
      const b=next++, a=nodeIds.at(-1);
      graph.nodes.push({...path[j],id:b,kind:j===path.length-1?"outer_exit":"bend"});
      graph.edges.push({a,b,kind,width,exteriorRoadId:id});
      nodeIds.push(b);
    }
    roads.push({id,kind,width,vertexId:c.vertexId,nodeIds,path});
  }
  return {coast,roads,blocked,graph,banks};
}
