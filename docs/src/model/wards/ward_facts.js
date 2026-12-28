import {
  polygon, polygonArea, intersection, difference, containsPolygon
} from "../../geom/polygon_ops.js";
import { urbanStreets, streetFacts } from "./ward_frontage.js";

const faceKey = f => f.kind + ":" + f.wardId;

// Use the closed composite wall, including its bastions and gate spans.
export function classifyWard(dryPolygons, wall) {
  const dry = dryPolygons.flatMap(p => polygon(p.outer, p.holes));
  const fort = polygon(wall);
  const dryArea = polygonArea(dry);
  if (!(dryArea > 0)) throw Error("Ward has no dry area");
  const insideArea = polygonArea(intersection(dry, fort));
  const outsideArea = polygonArea(difference(dry, fort));
  const error = Math.abs(insideArea + outsideArea - dryArea);
  if (error > Math.max(1e-7, dryArea * 1e-6) ||
      insideArea < 0 || outsideArea < 0 || !(insideArea + outsideArea > 0)) {
    throw Error("Check the ward and wall overlay");
  }
  // The tolerance above checks the area sum. It never discards a small part.
  const reserved = insideArea > 0 && outsideArea > 0;
  const wallClass = reserved ? "bastions_outworks"
    : insideArea > 0 ? "intramural" : "extramural";
  return {
    wallClass, dryArea, insideArea, outsideArea, insideShare: insideArea / dryArea,
    reserved, reservedArea: reserved ? dryArea : 0,
    urbanArea: reserved ? 0 : dryArea, urbanUse: null
  };
}

export function classifyPartition(split, wall, previous) {
  const records = {};
  function add(id, polygons) {
    if (records[id]) throw Error("Duplicate ward " + id);
    records[id] = classifyWard(polygons, wall);
  }
  for (const w of split.inner.wards.wardsWithRoles) {
    add("inner:" + w.id, [{ outer: w.poly, holes: [] }]);
  }
  for (const w of split.naturalPartition.wards) {
    add("outer:" + w.id, w.dryPolygons);
  }
  if (previous) {
    const keys = new Set([...Object.keys(previous), ...Object.keys(records)]);
    for (const id of keys) {
      if (!id.startsWith("inner:")) continue;
      const a = previous[id], b = records[id];
      if (!a || !b || a.wallClass !== b.wallClass || a.reservedArea !== b.reservedArea) {
        throw Error("Growth changed the protected ward " + id);
      }
    }
  }
  return records;
}

export function rimWardIds(mesh) {
  const vertices = new Set(mesh.edges.filter(e => e.kind === "outerBoundary")
    .flatMap(e => [e.a, e.b]));
  return new Set(mesh.faces.filter(f => f.rings.some(ring =>
    ring.some(h => vertices.has(mesh.halfEdges[h].origin))
  )).map(faceKey));
}

export function anchorConflicts(wards, anchors) {
  const conflicts = [];
  for (const w of wards) {
    if (!w.reserved) continue;
    for (const name of ["plaza", "citadel"]) {
      const point = anchors[name];
      if (w.role === name || (point && containsPolygon(w.polygons, point))) {
        conflicts.push({ wardId: w.id, anchor: name });
      }
    }
  }
  return conflicts;
}

// Run once on the chosen result. Face IDs refer to the final dry mesh.
export function withWardFacts(model) {
  const map = model.activeMap, mesh = map.mesh, classes = model.split.wardClasses;
  const streets = urbanStreets(map.roadGraph);
  const rim = rimWardIds(mesh);
  const town = new Set(map.newTown.wardIds.map(id => "outer:" + id));
  const isolated = new Set(map.transport.audit.isolatedComponents);
  const componentOf = [];
  mesh.components.forEach((group, i) => {
    for (const faceId of group) componentOf[faceId] = i;
  });

  const wardFacts = {};
  for (const w of map.wards) {
    const c = classes[w.id], faceIds = model.fieldsMeta.faceIdsByWard[w.id];
    if (!c || !faceIds?.length || wardFacts[w.id]) throw Error("Check ward " + w.id);
    const componentIds = [...new Set(faceIds.map(id => componentOf[id]))];
    const reachable = componentIds.filter(i => !isolated.has(i));
    const newTown = town.has(w.id);
    if (newTown && (c.wallClass !== "extramural" || rim.has(w.id))) {
      throw Error("Invalid New Town member " + w.id);
    }
    wardFacts[w.id] = {
      id: w.id, ...c, faceIds, componentIds, reachableComponentIds: reachable,
      transportAccess: reachable.length > 0, newTown, neighbours: {},
      waterFrontage: 0, rimVertex: rim.has(w.id), rimLength: 0,
      ...streetFacts(w, streets)
    };
  }

  for (const edge of mesh.edges) {
    const [a, b] = edge.halfEdges.map(h =>
      wardFacts[faceKey(mesh.faces[mesh.halfEdges[h].face])]
    );
    if (edge.kind === "waterBank") a.waterFrontage += edge.length;
    if (edge.kind === "outerBoundary") a.rimLength += edge.length;
    if (a && b && a !== b && edge.length > 0) {
      a.neighbours[b.id] = (a.neighbours[b.id] ?? 0) + edge.length;
      b.neighbours[a.id] = (b.neighbours[a.id] ?? 0) + edge.length;
    }
  }

  const wards = map.wards.map(w => ({ ...w, ...wardFacts[w.id] }));
  const conflicts = anchorConflicts(wards, model.anchors);
  const wardAudit = { ok: conflicts.length === 0, conflicts };
  const activeMap = { ...map, wards, wardFacts, wardAudit };
  return { ...model, wards, wardFacts, wardAudit, activeMap };
}
