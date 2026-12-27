// The split partition uses straight barriers for clipping and routing.
// Apply one continuous displacement to all layers sharing those barriers.
// Distances are in model units, independent of zoom and canvas size.
const distance = (a,b) => Math.hypot(b.x-a.x,b.y-a.y);
function ease(t) {
  t = Math.min(1, Math.max(0, t));
  return t*t*(3-2*t);
}

export function mapProjection(model) {
  const {water, bridges = [], anchors, seed = 0} = model;

  const pins = [anchors?.docks, ...bridges.flatMap(b => [b.centre,...b.deck]),
    water.tributary?.points.at(-1), water.kind === "river_mouth" && water.riverOnMesh?.at(-1)].filter(Boolean);
  const centre = anchors.centre;
  const radius = p => distance(p, centre);
  // Preserve the city and every crossing. Beyond the city, bend the whole
  // reserved corridor together with its fields, biome polygons and roads.
  const start = Math.max(...model.outerBoundary.map(radius), ...pins.map(radius));
  function countryside(p) {
    const r = radius(p), d = r-start;
    if (d <= 0) return p;
    const angle = Math.atan2(p.y-centre.y,p.x-centre.x);
    const phase = seed*2.399963;
    const w = Math.sin(d/58 + phase + 2*angle);
    const v = Math.sin(d/103 - phase - 3*angle);
    // Radius is invariant. The angular derivative stays positive, so
    // neighbouring sectors keep their order at every distance.
    const shift = ease(d/90)*(18*w + 11*v + 5*Math.sin(d/33+angle));
    const theta = angle + shift/r;
    return {x:centre.x+r*Math.cos(theta), y:centre.y+r*Math.sin(theta)};
  }

  function line(points, closed = false) {
    if (!points?.length) return points;
    const result = [];
    for (let i=0; i<points.length; i++) {
      const a = points[i], b = points[(i+1)%points.length];
      result.push(project(a));
      if (!closed && i === points.length-1) break;
      const n = Math.ceil(distance(a,b)/3);
      for (let k=1; k<n; k++) {
        const p = {x:a.x+(b.x-a.x)*k/n, y:a.y+(b.y-a.y)*k/n};
        result.push(project(p));
      }
    }
    return result;
  }
  return {project, line, ring: points => line(points,true)};
}

// Sample the finite map once. Keep graph IDs and routing costs independent of
// sample density. The same projection continues these paths beyond the belts.
export function buildMapGeometry(model) {
  const {line,ring} = mapProjection(model);
  const {water, countryside, newTown} = model;
  const graph = countryside.graph;
  const nodes = new Map(graph.nodes.map(p => [p.id,p]));
  const join = water.riverVertexIds?.indexOf(water.junctionVertexId);
  return {
    wards: model.wards.map(w => ({...w,poly:ring(w.poly)})),
    outerBoundary: ring(model.outerBoundary),
    newTown: newTown && {...newTown,poly:ring(newTown.poly),holes:newTown.holes?.map(ring)},
    river: line(water.riverOnMesh),
    shoreline: line(water.shorelineOnMesh),
    tributary: line(water.tributary?.points),
    upstream: water.tributary && line(water.riverOnMesh.slice(0,join+1)),
    downstream: water.tributary && line(water.riverOnMesh.slice(join)),
    channels: model.agriculture.corridors
      .filter(c => ['river','tributary'].includes(c.kind) && c.vertexId !== water.mouthVertexId)
      .map(c => ({...c, path:line([c.start,c.end])})),
    roadGraph: {...graph, edges:graph.edges.map(e => ({
      ...e, path:line([nodes.get(e.a),nodes.get(e.b)])
    }))}
  };
}
