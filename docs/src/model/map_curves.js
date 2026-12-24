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
  const paths = [water.riverOnMesh, water.shorelineOnMesh, water.tributary?.points];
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
  const bends = [];
  paths.forEach((points, i) => {
    if (!model.split || !points?.length) return;
    const a = points[0], b = points.at(-1), L = distance(a,b);
    if (L < 1) return;
    const dx = (b.x-a.x)/L, dy = (b.y-a.y)/L;
    const along = p => (p.x-a.x)*dx + (p.y-a.y)*dy;
    const across = p => (p.y-a.y)*dx - (p.x-a.x)*dy;
    // Leave any future naturally curved paths alone.
    if (points.some(p => Math.abs(across(p)) > 1e-4)) return;
    const stops = pins.filter(p => Math.abs(across(p)) < 32).map(along);
    const phase = seed * 2.399963 + i * 1.7;
    const amplitude = Math.min(i === 1 ? 12 : 10, L/9);
    // Match the radial tangent at a river's countryside exit. A mouth
    // or junction retains its own approach. Fade the correction locally.
    const slope = p => Math.max(-1.5,Math.min(1.5,-across(centre)/(along(p)-along(centre) || 1)));
    const entry = i === 1 ? 0 : slope(a);
    const exit = i === 0 && water.kind !== 'river_mouth' ? slope(b) : 0;
    const fade = t => t * Math.exp(-t/11) * ease(1-t/L);
    bends.push(p => {
      const s = along(p), r = Math.abs(across(p));
      if (r >= 32 || s <= 0 || s >= L) return p;
      // Zero slope at the end of each run and across the bridge deck.
      let gain = 1;
      for (const t of stops) gain = Math.min(gain,ease((Math.abs(s-t)-3)/Math.min(26,L/4)));
      const wave = 0.74*Math.sin(s/32 + phase) + 0.26*Math.sin(s/17 - phase);
      const interior = amplitude * wave * ease(Math.min(s,L-s)/Math.min(40,L/3));
      const offset = gain * (interior + entry*fade(s) - exit*fade(L-s)) * ease(1-r/32);
      return {x:p.x-dy*offset, y:p.y+dx*offset};
    });
  });

  function project(p) {
    for (const bend of bends) p = bend(p);
    return countryside(p);
  }
  // Sample closing edges too. Opposite traversals share the same samples.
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
