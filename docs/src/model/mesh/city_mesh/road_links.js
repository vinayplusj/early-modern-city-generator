// The road graph is a layer of the CityMesh. Only dry boundaries own faces.
// All road edge and node IDs below belong to mesh.roadGraph.
import {planSecondaryBoundaries} from "./secondary_boundaries.js";
import {mainlandLink} from "../../roads/mainland.js";
import {buildStreetGraph} from "./street_graph.js";

function check(ok,detail) {
  if (!ok) throw Error("[roadLinks] "+detail);
}
const near=(a,b)=>a && b && Math.hypot(a.x-b.x,a.y-b.y)<=1e-5;

export function withRoadLinks(model) {
  const {mesh,activeMap:map,roadGraph:g}=model;
  if (mesh.roadGraph===g && mesh.roadLinks?.audit.ok && mesh.streetGraph?.audit.ok) return model;
  check(g===map.roadGraph && g.audit.ok && map.audit.network.ok,"Unapproved graph");
  const byBoundary={},byFace=mesh.faces.map(()=>[]),byBridge={};
  const covered=new Set(),rim=new Set();
  for (const e of mesh.edges) if (e.kind==="outerBoundary") {
    rim.add(e.a); rim.add(e.b);
  }
  for (const e of g.edges) {
    if (!e.boundary) continue;
    const id=e.boundary.sourceEdgeId, base=mesh.edges[id];
    check(base?.halfEdges.length===2,"Missing ward boundary "+id);
    (byBoundary[id]??=[]).push(e.id);
    for (const h of base.halfEdges) byFace[mesh.halfEdges[h].face].push(e.id);
  }
  for (const b of mesh.bridgeLinks) {
    for (const id of b.roadEdgeIds) {
      check(g.edges[id]?.kinds.includes("bridge"),"Missing deck "+id);
      byBridge[id]=b.bridgeId;
    }
    for (const l of b.landings) {
      check(near(g.nodes[l.roadNodeId],l.point),"Detached bridge landing");
    }
  }
  // Reconstruct each route in travel order, including split and reversed edges.
  function path(sources,start,end) {
    const nodeIds=[],edgeIds=[];
    for (const [source,reverse] of sources) {
      const parts=g.sourcePieces[source];
      check(parts?.length,"Missing "+source);
      for (const p of reverse ? [...parts].reverse() : parts) {
        const a=reverse ? p.to : p.from, b=reverse ? p.from : p.to;
        const e=g.edges[p.edgeId];
        check(e?.sources.includes(source) &&
          ((e.a===a && e.b===b) || (e.b===a && e.a===b)),"Wrong edge "+source);
        if (!nodeIds.length) nodeIds.push(a);
        check(nodeIds.at(-1)===a,"Broken path "+source);
        nodeIds.push(b); edgeIds.push(e.id); covered.add(e.id);
      }
    }
    check(near(g.nodes[nodeIds[0]],start) && near(g.nodes[nodeIds.at(-1)],end),
      "Detached road end");
    return {nodeIds,edgeIds};
  }
  const primary=map.roads.routes.map(r=>{
    const sources=r.edgeIds.map((id,i)=>{
      const edge=model.split.naturalPrimaryRoads.graph.edges[id];
      return ["plan:"+id,edge.b===r.nodeIds[i]];
    });
    return {intentId:r.intentId,...path(sources,r.polyline[0],r.polyline.at(-1))};
  });
  const country=g.countryLinks.map(c=>{
    const vertex=c.exitNodeId;
    check(rim.has(vertex),"Country road must start on the city rim");
    const sources=Array.from({length:c.segmentCount},(_,i)=>["country:"+c.id+":"+i,false]);
    const route=path(sources,mesh.vertices[vertex],c.end);
    check(map.audit.network.outlets.some(o=>o.countryId===c.id &&
      o.startNodeId===route.nodeIds[0]),"Missing urban connection");
    return {id:c.id,exitVertexId:vertex,...route};
  });
  check(covered.size===g.edges.length && g.edges.every(e=>e.boundary ||
    e.kinds.includes("country") || Object.hasOwn(byBridge,e.id)),"Unlinked road");
  const secondary=planSecondaryBoundaries(mesh,g,byBoundary);
  const mainland = mainlandLink(map, g, primary, country);
  const streetGraph = buildStreetGraph(mesh, g, secondary, mainland);
  const roadLinks={byBoundary,byFace,byBridge,primary,country,secondary,mainland,
    audit:{ok:true,edgeCount:covered.size,offBoundaryLength:g.audit.offBoundaryLength}};
  const shared={...mesh,roadGraph:g,roadLinks,streetGraph};
  return {...model,mesh:shared,activeMap:{...map,mesh:shared},
    split:{...model.split,naturalMesh:shared}};
}
