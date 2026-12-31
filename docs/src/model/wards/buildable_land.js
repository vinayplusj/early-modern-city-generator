import {containsPolygon, difference, polygonArea, unionAll} from "../../geom/polygon_ops.js";
import {BANK_SETBACK, SECONDARY_HALF} from "../roads/street_widths.js";
import {areaQuery} from "../terrain/natural_clearance.js";
import {waterCapsule} from "../terrain/wet_mask.js";
import {streetAccess, wardFrontage} from "./street_frontage.js";
import {containsPolygon,difference,intersection,polygonArea,unionAll} from "../../geom/polygon_ops.js";

const AREA_EPS = 0.001;
const fail = reason => { throw Error("[buildable] " + reason); };
function bounds({outer}) {
  const xs = outer.map(p=>p.x), ys = outer.map(p=>p.y);
  return {x0:Math.min(...xs), x1:Math.max(...xs), y0:Math.min(...ys), y1:Math.max(...ys)};
}
const overlaps = (a,b) => a.x0<=b.x1 && b.x0<=a.x1 && a.y0<=b.y1 && b.y0<=a.y1;

function masks(mesh) {
  const streets = [], banks = [], g = mesh.streetGraph;
  function add(list,a,b,r) {
    const shape = waterCapsule(a,b,r);
    list.push({a,b,r,shape,box:bounds(shape[0])});
  }
  for (const e of g.edges) if (e.role === "secondary")
    add(streets,g.nodes[e.a],g.nodes[e.b],SECONDARY_HALF);
  for (const e of mesh.edges) if (e.kind === "waterBank")
    add(banks,mesh.vertices[e.a],mesh.vertices[e.b],BANK_SETBACK);
  return {streets,banks};
}

// A neighbouring road cap can reach the piece even across a face boundary.
export function carve(land,cuts,onRemoved=null) {
  if (!land.length || !cuts.length) return land;
  try {
    const mask=unionAll(cuts);
    const remain=difference(land,mask);
    if (onRemoved) onRemoved(polygonArea(intersection(land,mask)));
    return remain;
  } catch (err) {
    if (cuts.length<2 || err.message!=="[polygonOps] open overlay boundary") throw err;
    const i=Math.floor(cuts.length/2);
    const first=carve(land,cuts.slice(0,i),onRemoved);
    return carve(first,cuts.slice(i),onRemoved);
  }
}

function checkPieces(pieces, mesh, wardId) {
  const spans = new Map();
  for (const p of pieces) for (const f of p.frontage) {
    const e = mesh.streetGraph.edges[f.edgeId], h = mesh.halfEdges[f.halfEdgeId];
    if (!(f.u0>=0 && f.u0<f.u1 && f.u1<=1 && e.role===f.role &&
        h.edgeId===f.sourceEdgeId && e.boundary.sourceEdgeId===h.edgeId &&
        Math.abs(f.length-e.length*(f.u1-f.u0))<=1e-5))
      fail("Broken frontage in "+wardId);
    const key = f.edgeId+"/"+h.id;
    if (!spans.has(key)) spans.set(key,[]);
    spans.get(key).push(f);
  }
  for (const group of spans.values()) {
    group.sort((a,b)=>a.u0-b.u0);
    for (let i=1; i<group.length; i++) {
      const e = mesh.streetGraph.edges[group[i].edgeId];
      if ((group[i-1].u1-group[i].u0)*e.length>1e-5) fail("Double frontage in "+wardId);
    }
  }
}

function measure(w, mesh, layers, access) {
  const pieces = [];
  let afterStreet = 0, servedArea = 0, pendingArea = 0;
  let primaryFrontage = 0, secondaryFrontage = 0;
  const contacts = w.usablePolygons.length ? wardFrontage(mesh,w,access) : null;
  for (const [sourceIndex,source] of w.usablePolygons.entries()) {
    const box = bounds(source);
    const local = c => overlaps(c.box,box);
    const streets = layers.streets.filter(local), banks = layers.banks.filter(local);
    const clear = carve([source],streets.map(c=>c.shape));
    afterStreet += polygonArea(clear);
    const final = carve(clear,banks.map(c=>c.shape));
    if (final.length) {
      const query = areaQuery(final);
      for (const {a,b,r} of [...streets,...banks])
        if (!query.outside(a,b,r-1e-5)) fail("Insufficient clearance in "+w.id);
    }
    for (const polygon of final) {
      const area = polygonArea([polygon]), frontage = contacts(polygon);
      if (!(area>0)) fail("Non-positive piece in "+w.id);
      for (const span of frontage) {
        if (span.role==="primary") primaryFrontage += span.length;
        else secondaryFrontage += span.length;
      }
      const served = frontage.length>0;
      if (served) servedArea += area;
      else pendingArea += area;
      pieces.push({id:pieces.length,sourceIndex,polygon,area,frontage,served});
    }
  }
  checkPieces(pieces,mesh,w.id);
  const netArea = polygonArea(pieces.map(p=>p.polygon));
  const streetArea = w.eligibleArea-afterStreet, bankArea = afterStreet-netArea;
  const balance = w.excludedArea+streetArea+bankArea+netArea;
  if (!(Math.abs(w.dryArea-balance)<=AREA_EPS && streetArea>=-AREA_EPS &&
      bankArea>=-AREA_EPS && Math.abs(netArea-servedArea-pendingArea)<=AREA_EPS &&
      (!w.reservationReason || !pieces.length)))
    fail("Area balance in "+w.id);
  return {wardId:w.id,pieces,streetArea,bankArea,netArea,servedArea,pendingArea,
    primaryFrontage,secondaryFrontage};
}

export function withBuildableLand(model) {
  const {mesh,wardLand,market} = model;
  if (!mesh.streetGraph?.audit.ok || !wardLand.outworks.audit.ok) fail("Missing inputs");
  const layers = masks(mesh), access = streetAccess(model);
  const byWard = {}, totals = {streetArea:0,bankArea:0,netArea:0,servedArea:0,pendingArea:0,
    primaryFrontage:0,secondaryFrontage:0};
  let pieceCount = 0, servedCount = 0;
  const clearedWardIds = [];
  for (const w of wardLand.records) {
    const r = measure(w,mesh,layers,access);
    byWard[w.id] = r;
    if (w.eligibleArea>0 && !r.pieces.length) clearedWardIds.push(w.id);
    for (const key of Object.keys(totals)) totals[key] += r[key];
    pieceCount += r.pieces.length;
    servedCount += r.pieces.filter(p=>p.served).length;
  }
  const marketPiece = market.point ? byWard[market.wardId].pieces.find(p=>
    containsPolygon([p.polygon],market.point)) : null;
  if (market.point && !marketPiece?.frontage.some(f=>
      f.role==="primary" && mesh.streetGraph.edges[f.edgeId].activeEdgeId===market.edgeId))
    fail("Check market in "+market.wardId);
  const buildable = {byWard,totals, audit:{ok:true,pieceCount,servedCount,
    clearedWardIds,reachedNodes:access.reachedCount,marketPieceId:marketPiece?.id ?? null}};
  return {...model,buildable,activeMap:{...model.activeMap,buildable}};
}
