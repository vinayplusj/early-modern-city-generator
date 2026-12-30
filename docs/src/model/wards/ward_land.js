// Measure the approved city once. Only the assignment changes with purpose.
import { polygon, polygonArea, unionAll, difference, intersection, containsPolygon }
  from "../../geom/polygon_ops.js";
import { pointSegmentDistance } from "../../geom/poly.js";
import { addReserveOutworks } from "./reserve_outworks.js";
import { distance, mix } from "../terrain/natural_clearance.js";
import { waterCapsule } from "../terrain/wet_mask.js";
import { PRIMARY_HALF as HALF } from "../roads/street_widths.js";

const total = parts => polygonArea(parts);

export function buildWardMasks(m) {
  const { roads, dock, fortPassages } = m.activeMap;
  const widths = roads.edges.map(e => {
    const a = roads.nodes[e.a], b = roads.nodes[e.b];
    if (e.kind !== "bankApproach") return waterCapsule(a, b, HALF);
    // The renderer draws the narrow tip at a, the bank landing.
    const k = HALF / distance(a, b), x = (a.y-b.y)*k, y = (b.x-a.x)*k;
    return polygon([a, {x:b.x+x,y:b.y+y}, {x:b.x-x,y:b.y-y}]);
  });
  if (dock) widths.push(waterCapsule(dock, dock, 4));
  const halfWall = (m.warp?.wall?.drawComposite?.width ?? 3) / 2;
  const wall = fortPassages.wallSegments.map(([a,b]) => waterCapsule(a,b,halfWall));
  const glacis = polygon(m.glacisOuter);
  const works = unionAll([polygon(m.citadel), ...m.bastionPolys.map(p=>polygon(p)),
    ...wall]);
  const blocked = unionAll([works, difference(glacis,polygon(m.wallCurtain)), ...widths]);
  const hull=polygon(m.hullModel.outerHull.poly), fort=polygon(m.wall);
  let outside;
  try {
    outside=difference(hull,unionAll([fort,glacis,blocked]));
  } catch (error) {
    if (error.message!=="[polygonOps] open overlay boundary") throw error;
    // The full glacis already contains the annular exclusion in blocked.
    // Rebuild this same union without overlaying its coincident rim twice.
    outside=difference(hull,unionAll([fort,glacis,works,...widths]));
  }
  return {blocked, outside, works};
}

// Each source is a node and an initial distance along an approved edge.
function costs(graph, sources) {
  const cost = graph.nodes.map(()=>Infinity), pending = new Set();
  for (const [id,d] of sources) {
    if (id < 0) throw Error("Missing urban entrance");
    cost[id] = Math.min(cost[id],d);
    pending.add(id);
  }
  while (pending.size) {
    let u;
    for (const i of pending) if (u == null || cost[i] < cost[u]) u = i;
    pending.delete(u);
    for (const {edgeId,to} of graph.adj[u]) {
      const e = graph.edges[edgeId];
      if (e.kinds.includes("country")) continue;
      const next = cost[u]+e.length;
      if (next < cost[to]) {
        cost[to] = next;
        pending.add(to);
      }
    }
  }
  return cost;
}

function travel(m, market) {
  const g = m.roadGraph, plan = m.split.naturalPrimaryRoads;
  const at = id => [[g.nodes.findIndex(n=>distance(n,plan.graph.nodes[id])<1e-5),0]];
  const e = market.point && g.edges[market.edgeId];
  const sources = {
    plaza: at(plan.plazaNodeId), citadel: at(plan.citadelNodeId),
    dock: plan.dock ? at(plan.dock.nodeId) : [],
    gate: g.gateNodes.map(o=>[o.nodeId,0]),
    bridge: g.edges.filter(e=>e.kinds.includes("bridge")).flatMap(e=>[[e.a,0],[e.b,0]]),
    exit: plan.exits.flatMap(o=>at(o.nodeId)),
    market: e ? [e.a,e.b].map(i=>[i,distance(g.nodes[i],market.entrance)]) : []
  };
  const routes = Object.entries(sources).map(([key,seeds])=>[key,costs(g,seeds)]);
  return edges => Object.fromEntries(routes.map(([key,cost])=>{
    const d = Math.min(...edges.flatMap(e=>[cost[e.a],cost[e.b]]));
    return [key,Number.isFinite(d) ? d : null];
  }));
}

// Measure current access separately from land available for allocation.
// Exclude point contacts, bridge tips, gate passages and land behind defences.
function servingEdges(piece, streets, graph) {
  return streets.filter(e=>{
    const a=graph.nodes[e.a], b=graph.nodes[e.b];
    return [piece.outer,...piece.holes].some(ring=>ring.some((p,i)=>{
      const q=ring[(i+1)%ring.length];
      if (distance(p,q)<1e-5) return false;
      const near = x=>pointSegmentDistance(x,a,b)<=HALF*1.012;
      return near(p) && near(q) && near(mix(p,q,.5));
    }));
  });
}

export function measureWardLand(model,market,masks=buildWardMasks(model)) {
  const {blocked,outside,works}=masks, graph=model.roadGraph;
  const travelFrom=travel(model,market);
  const records=model.wards.map(w=>{
    const reserve = w.wallClass === "bastions_outworks";
    const openPolygons = reserve ? intersection(w.polygons,outside) : [];
    let reason = reserve ? "The entire ward is reserved for Bastions / Outworks."
      : ["plaza","citadel"].includes(w.role) ? "The original "+w.role+" site is protected."
      : w.specialTerrain==="delta" ? "This ward is reserved for delta farmland."
      : w.specialTerrain==="beach" ? "This ward is reserved for a beach."
      : w.specialTerrain ? "Special terrain is protected." : null;
    const streets = w.streetIntervals.map(s=>graph.edges[s.edgeId])
      .filter(e=>e.kinds.length===1 && e.kinds[0]==="wardBoundary");
    const usablePolygons=reason ? [] : difference(w.polygons,blocked);
    if (!reason && !usablePolygons.length) reason="No land remains after exclusions.";
    const access=new Set(),pendingPieces=[];
    for (const [i,piece] of usablePolygons.entries()) {
      const direct=servingEdges(piece,streets,graph)
        .filter(e=>Number.isFinite(travelFrom([e]).plaza));
      if (!direct.length) pendingPieces.push(i);
      for (const e of direct) access.add(e);
    }
    const travel=travelFrom([...access]);
    const accessKind=!usablePolygons.length ? null : !access.size ? "planned"
      : pendingPieces.length ? "mixed" : "primary";
    const pendingArea=total(pendingPieces.map(i=>usablePolygons[i]));
    if (w.id===market.wardId && !usablePolygons.some((p,i)=>
        !pendingPieces.includes(i) && containsPolygon([p],market.point))) {
      throw Error("Market outside served land in "+w.id);
    }
    const eligibleArea=total(usablePolygons);
    return {...w,urbanUse:null,usablePolygons,eligibleArea,excludedArea:w.dryArea-eligibleArea,
      accessKind,pendingPieces,pendingArea,
      openPolygons,openArea:total(openPolygons),travel,reservationReason:reason,
      marketNeighbour:market.neighbourIds.includes(w.id) && travel.market!=null};
  });
  return addReserveOutworks(model,{records,works});
}
