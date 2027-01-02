// Measure access to a final polygon, preserving both road and dry mesh IDs.
import {difference, polygon} from "../../geom/polygon_ops.js";
import {PRIMARY_HALF, SECONDARY_HALF} from "../roads/street_widths.js";
import {areaQuery, mix} from "../terrain/natural_clearance.js";
import {STROKE_SCALE, waterCapsule} from "../terrain/wet_mask.js";

const EPS = 1e-5;
const fail = message => { throw Error("[frontage] " + message); };

// Build a filtered traversal without removing any mapped secondary street.
export function streetAccess(model) {
  const {mesh, wardLand} = model, g = mesh.streetGraph;
  const obstacles = [
    wardLand.works,
    difference(polygon(model.glacisOuter), polygon(model.wallCurtain)),
    ...wardLand.outworks.items.map(work => work.polygons)
  ].map(areaQuery);
  const clear = (a,b,pad=0) => obstacles.every(o => o.outside(a,b,pad));
  // The audited plaza-to-citadel route starts at the plaza in roadGraph.
  const route = mesh.roadLinks.primary.find(p => p.intentId === "plaza_citadel");
  const start = g.activeNodes[route?.nodeIds[0]];
  if (!g.nodes[start]) fail("Missing plaza entrance");
  const allowed = g.edges.map(e => {
    if (e.role === "primary")
      return !mesh.roadGraph.edges[e.activeEdgeId].kinds.includes("country");
    return e.role === "secondary" && e.boundary.kind !== "waterBank" &&
      clear(g.nodes[e.a],g.nodes[e.b],SECONDARY_HALF * STROKE_SCALE);
  });
  const reached = new Set([start]);
  for (const id of reached) for (const s of g.adj[id])
    if (allowed[s.edgeId]) reached.add(s.to);
  function serves(e) {
    if (!e.boundary || !allowed[e.id] || !reached.has(e.a)) return false;
    if (e.role === "secondary") return true;
    const {kinds} = mesh.roadGraph.edges[e.activeEdgeId];
    return kinds.length === 1 && kinds[0] === "wardBoundary";
  }
  const isolated = e => e.role==="secondary" && allowed[e.id] && !reached.has(e.a);
  return {serves,isolated,clear,start,canTravel:e=>allowed[e.id],
    reachedCount:reached.size};
}

// The straight edge of a circumscribed capsule depends on its direction.
// Measure its actual support line, including the small polygon grid offset.
function curb(mesh, e, h) {
  const g = mesh.streetGraph, a = g.nodes[e.a], b = g.nodes[e.b];
  const ref = e.boundary, base = mesh.edges[ref.sourceEdgeId], L = e.length;
  const side = (h.origin === base.a ? 1 : -1) * Math.sign(ref.t1-ref.t0);
  const width = e.role === "primary" ? PRIMARY_HALF : SECONDARY_HALF;
  return {e,h,...support(a,b,L,side,width)};
}

function support(a,b,L,side,width) {
  const ux = (b.x-a.x)/L, uy = (b.y-a.y)/L;
  const nx = -uy*side, ny = ux*side;
  const project = p => (p.x-a.x)*ux + (p.y-a.y)*uy;
  const height = p => (p.x-a.x)*nx + (p.y-a.y)*ny;
  const offset = Math.max(...waterCapsule(a,b,width)[0].outer.map(height));
  return {a,b,L,nx,ny,project,height,offset,side};
}

function spans(poly, road) {
  const {L, project, height, offset, side} = road, raw = [];
  for (const [ringIndex,ring] of [poly.outer,...poly.holes].entries()) {
    for (let i=0; i<ring.length; i++) {
      const p=ring[i], q=ring[(i+1)%ring.length];
      if (Math.abs(height(p)-offset)>EPS || Math.abs(height(q)-offset)>EPS) continue;
      const x=project(p), y=project(q);
      if ((y-x)*side<=EPS) continue;
      const lo=Math.max(0,Math.min(x,y)), hi=Math.min(L,Math.max(x,y));
      if (hi-lo>EPS) raw.push({lo,hi,ringIndex,segmentIndex:i});
    }
  }
  raw.sort((a,b)=>a.lo-b.lo || a.hi-b.hi);
  const merged=[];
  for (const part of raw) {
    const prev=merged.at(-1);
    if (prev && part.lo<=prev[1]+EPS) {
      prev[1]=Math.max(prev[1],part.hi);
      prev[2].push(part);
    } else merged.push([part.lo,part.hi,[part]]);
  }
  return merged;
}
  }
  raw.sort((x,y) => x[0]-y[0] || x[1]-y[1]);
  const merged = [];
  for (const [lo,hi] of raw) {
    const prev = merged.at(-1);
    if (prev && lo <= prev[1]+EPS) prev[1] = Math.max(prev[1],hi);
    else merged.push([lo,hi]);
  }
  return merged;
}

export function wardFrontage(mesh, w, access) {
  const g = mesh.streetGraph, land = areaQuery(w.polygons), roads = [];
  const ids = new Set(w.faceIds.flatMap(f => g.byFace[f]));
  for (const id of ids) {
    const e = g.edges[id];
    if (!access.serves(e)) continue;
    const base = mesh.edges[e.boundary.sourceEdgeId];
    for (const i of base.halfEdges) {
      const h = mesh.halfEdges[i];
      if (w.faceIds.includes(h.face)) roads.push(curb(mesh,e,h));
    }
  }
  return poly => {
    const contacts = [];
    for (const road of roads) {
      const {e,h,a,b,L,nx,ny,offset} = road;
      const ref = e.boundary, t = u => ref.t0 + u*(ref.t1-ref.t0);
      for (const [lo,hi,segments] of spans(poly,road)) {
        const u0 = lo/L, u1 = hi/L;
        const p = mix(a,b,(u0+u1)/2);
        const q = {x:p.x+nx*offset, y:p.y+ny*offset};
        // One clear crossing must exist for each reported kerb interval.
        if (!land.inside(mix(p,q,EPS),q) || !access.clear(p,q)) continue;
        contacts.push({edgeId:e.id, role:e.role, halfEdgeId:h.id,
          sourceEdgeId:ref.sourceEdgeId, u0, u1, t0:t(u0), t1:t(u1),
          length:hi-lo, offset, side:road.side, segments});
      }
    }
    return contacts;
  };
}


// A new street can have land on either side. Each contact refers to
// one atomic edge of streetPlan, including its own local parameters.
export function interiorFrontage(plan,paths,access) {
  const sides=[];
  for (const path of paths) for (const id of path.edgeIds) {
    const e=plan.edges[id], a=plan.nodes[e.a], b=plan.nodes[e.b];
    for (const side of [-1,1])
      sides.push({e,path,road:support(a,b,e.length,side,SECONDARY_HALF)});
  }
  return poly=>{
    const result=[];
    for (const {e,path,road} of sides) {
      const {a,b,L,nx,ny,side,offset}=road;
      for (const [lo,hi,segments] of spans(poly,road)) {
        const p=mix(a,b,(lo+hi)/(2*L));
        const q={x:p.x+nx*offset,y:p.y+ny*offset};
        if (!access.clear(p,q)) continue;
        result.push({role:"secondary",pathId:path.id,planEdgeId:e.id,
          u0:lo/L,u1:hi/L,length:hi-lo,offset,side,segments});
      }
    }
    return result;
  };
}
