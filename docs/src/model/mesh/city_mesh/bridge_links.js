// A bridge connects dry components without changing the dry face rings.
const near = (a, b) => a && b && Math.hypot(a.x - b.x, a.y - b.y) < 1e-5;
function check(ok, message) {
  if (!ok) throw Error("[bridgeLinks] " + message);
}

// These pieces follow the original plan edge, even on a reversed route.
function roadParts(graph, edgeId, kind) {
  const source = "plan:" + edgeId;
  const parts = graph.sourcePieces[source];
  check(parts?.length, "Missing road pieces for " + source);
  for (const [i, part] of parts.entries()) {
    const e = graph.edges[part.edgeId];
    check(e?.sources.includes(source) && e.kinds.includes(kind) &&
      ((e.a === part.from && e.b === part.to) ||
       (e.b === part.from && e.a === part.to)) &&
      (i === 0 || parts[i - 1].to === part.from),
      "Broken road pieces for " + source);
  }
  return parts;
}

function byId(list) {
  const index = new Map(list.map(b => [b.id, b]));
  check(index.size === list.length, "Duplicate bridge identifier");
  return index;
}

export function withBridgeLinks(model) {
  const { mesh, roadGraph, activeMap: map } = model;
  const transport = map.transport.graph;
  const plan = model.split.naturalPrimaryRoads;
  const committed = byId(transport.bridges);
  const planned = byId(plan.bridges);
  const selected = byId(map.bridges);
  check(selected.size === committed.size && selected.size === planned.size,
    "The accepted bridge sets differ");

  const bridgeLinks = map.bridges.map(deck => {
    const id = deck.id, b = committed.get(id), p = planned.get(id);
    check(b && p && p.edgeId === deck.edgeId && b.landings.length === 2 &&
      p.landings.length === 2 && deck.deck.length === 2, "Missing deck " + id);
    const te = transport.edges[b.edgeId], pe = plan.graph.edges[p.edgeId];
    check(te?.kind === "bridge" && pe?.kind === "bridge" &&
      te.bridgeId === id && pe.bridgeId === id &&
      te.a === b.nodeIds[0] && te.b === b.nodeIds[1] &&
      pe.a === p.nodeIds[0] && pe.b === p.nodeIds[1], "Wrong deck " + id);

    const route = map.roads.routes.find(r => r.intentId === "bridge_" + id);
    const i = route?.edgeIds.indexOf(p.edgeId) ?? -1;
    check(i > 0 && i + 1 < route.edgeIds.length, "Missing approach " + id);
    const reversed = route.nodeIds[i] === pe.b;
    check(route.nodeIds[i] === (reversed ? pe.b : pe.a) &&
      route.nodeIds[i + 1] === (reversed ? pe.a : pe.b), "Wrong route " + id);
    const parts = roadParts(roadGraph, p.edgeId, "bridge");
    const ends = [parts[0].from, parts.at(-1).to];

    const landings = b.landings.map((landing, k) => {
      const { edgeId, t, point, componentId } = landing;
      const bank = mesh.edges[edgeId];
      check(bank?.kind === "waterBank" && bank.halfEdges.length === 1 &&
        t >= 0 && t <= 1 && p.landings[k].edgeId === edgeId,
        "Invalid bank for " + id);
      const u = mesh.vertices[bank.a], v = mesh.vertices[bank.b];
      const hit = { x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t };
      const faceId = mesh.halfEdges[bank.halfEdges[0]].face;
      const face = mesh.faces[faceId];
      const transportNodeId = b.nodeIds[k], planNodeId = p.nodeIds[k];
      const roadNodeId = ends[k];
      check(mesh.components[componentId]?.includes(faceId) &&
        near(point, hit) && near(point, deck.deck[k]) &&
        near(point, transport.nodes[transportNodeId]) &&
        near(point, plan.graph.nodes[planNodeId]) &&
        near(point, roadGraph.nodes[roadNodeId]), "Detached landing " + id);

      const step = route.nodeIds[i] === planNodeId ? -1 : 1;
      const approach = plan.graph.edges[route.edgeIds[i + step]];
      check(approach?.kind === "bankApproach" && approach.bankEdgeId === edgeId &&
        [approach.a, approach.b].includes(planNodeId), "Wrong approach " + id);
      const dry = roadParts(roadGraph, approach.id, "bankApproach");
      const atBank = approach.a === planNodeId ? dry[0].from : dry.at(-1).to;
      check(atBank === roadNodeId, "Detached approach " + id);
      return {
        bankEdgeId: edgeId, t, point: { x: point.x, y: point.y },
        faceId, wardId: face.kind + ":" + face.wardId, componentId,
        transportNodeId, planNodeId, roadNodeId,
        approachPlanEdgeId: approach.id, approachRoadEdgeIds: dry.map(q => q.edgeId)
      };
    });
    check(landings[0].componentId !== landings[1].componentId,
      "Both ends are on the same dry component for " + id);
    return {
      bridgeId: id, featureId: b.featureId, station: b.station,
      transportEdgeId: b.edgeId, planEdgeId: p.edgeId,
      roadEdgeIds: parts.map(q => q.edgeId), routeIntentId: route.intentId,
      reversed, landings
    };
  });

  // Share one published mesh. Preserve the original dry geometry and audits.
  const published = { ...mesh, bridgeLinks };
  return {
    ...model, mesh: published,
    activeMap: { ...map, mesh: published },
    split: { ...model.split, naturalMesh: published }
  };
}
