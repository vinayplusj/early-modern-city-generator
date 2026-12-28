// A final street is one atomic graph edge even if several routes use it.
export function urbanStreets(graph) {
  return {edges:graph.edges.filter(e=>e.boundary)};
}

export function streetFacts(ward, streets) {
  const streetIntervals=[];
  let streetFrontage=0;
  for (const e of streets.edges) {
    if (!e.boundary.wardIds.includes(ward.id)) continue;
    streetIntervals.push({edgeId:e.id,t0:0,t1:1,length:e.length});
    streetFrontage+=e.length;
  }
  return {streetFrontage,streetIntervals};
}

// Measure one gate road in its direction of travel. Pick the side of its
// longest adjoining sample and count a repeated piece only once.
export function gateFrontage(ward, route, graph) {
  let length=0, longest=0, side=0;
  const seen=new Set(), key="outer:"+ward.id;
  for (const [i,id] of route.edgeIds.entries()) {
    let covered=0;
    for (const part of graph.sourcePieces["plan:"+id]) {
      const e=graph.edges[part.edgeId];
      if (seen.has(e.id) || !e.boundary?.wardIds.includes(key)) continue;
      seen.add(e.id);
      covered+=e.length;
    }
    length+=covered;
    if (covered<=longest) continue;
    const a=route.polyline[i], b=route.polyline[i+1];
    const cross=(b.x-a.x)*(ward.site.y-a.y)-(b.y-a.y)*(ward.site.x-a.x);
    side=Math.abs(cross)<1e-6 ? 0 : Math.sign(cross);
    longest=covered;
  }
  return {length,side};
}
