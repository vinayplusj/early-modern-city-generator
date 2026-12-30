// Natural geography renderer. Every filled ring comes from the model;
// no mapProjection, independent shoreline, or radial river extension.
import {drawBackground} from "./background.js";
import {drawNaturalBiomeSymbols} from "./biomes.js";
import {drawCitadel} from "./citadel.js";
import {drawGatesAndPrimaryGate} from "./gates.js";
import {drawLandmarksAndCentre} from "./landmarks.js";
import {drawMoatworks} from "./moatworks.js";
import {PRIMARY_HALF, SECONDARY_HALF} from "../../model/roads/street_widths.js";
import {drawWardLandmarks} from "./wards_debug.js";

export const STREET_COLOURS = {
  primary: "#91431f", secondary: "#976944", country: "#a4794c"
};
export const FIELD_COLOURS = Object.freeze({
  cropland: "#dfce91",
  pasture: "#b0c38c",
  orchard: "#8fa676"
});
// The controls and the canvas share the same labels and colours.
export const WARD_KEY = {
  intramural:["Inside the fortress","#ebce90"],
  extramural:["Outside the fortress","#bbd2dd"],
  bastions_outworks:["Bastions / Outworks","#c4909f"],
  open:["Open defence reserve","#edd0d9"],
  works:["Existing works","#72566b"],
  hornwork:["Hornwork","#97452f"],
  lunette:["Lunette","#337570"],
  ravelin:["Ravelin","#bd772e"],
  tenaille:["Tenaille","#674b96"],
  crownwork:["Crownwork","#365b89"],
  dock:["Dock","#173e57"],
  plaza:["Plaza","#e9bd65"], citadel:["Citadel","#ead1b9"],
  inner:["Inner ward","#f3e7cb"], fortress_ring:["Fortress ring","#c89e91"],
  new_town:["New Town","#dfb895"], unclassified:["Unclassified","#eee1c8"],
  excluded:["Land outside the usable area","#e4e1da"],
  delta:["Delta farmland","#81bc83"], beach:["Beach","#ffdc82"],
  market:["Market","#e592b6"], commercial:["Commercial","#d8764c"],
  wealthyResidential:["Wealthy residential","#68b8b0"],
  ordinaryResidential:["Ordinary residential","#aacea0"],
  poorResidential:["Poor residential","#a6badd"],
  crafts:["Crafts and workshops","#e8b961"], industrial:["Industrial","#87919c"],
  educational:["Educational","#7b9ed0"], religious:["Religious","#b69ad8"],
  administrative:["Administrative","#e7d590"], military:["Military","#ac6269"],
  near:["Nearest third","#e59349"], middle:["Middle group","#f0de99"],
  far:["Farthest third","#42998b"], detached:["Other landmasses","#a59abd"],
  clearance:["Street and bank clearance","#d8c39d"],
  onPrimary:["Primary frontage","#8acbb2"],
  onSecondary:["Secondary frontage only","#b0b9e8"],
  pending:["Needs access","#f1ae52"],
  kerb:["Selected ward frontage","#024b51"],
  outline:["New Town outline","#143e70"]
};
export function pieceKey(piece) {
  if (!piece.served) return "pending";
  return piece.frontage.some(f=>f.role==="primary") ? "onPrimary" : "onSecondary";
}
export function wardKey(w,view,sizes) {
  if (w.reserved) return "bastions_outworks";
  if (view==="wall") return w.wallClass;
  if (view==="size") return sizes.byId[w.id]?.band ?? w.role;
  if (view==="role" || w.role==="plaza" || w.role==="citadel") return w.role;
  if (view==="buildable" && w.urbanUse) return "clearance";
  return w.specialTerrain ?? w.urbanUse ?? "excluded";
}

// Fill the same net polygons used for measurement. Reuse the two
// small texture tiles when the user changes the view or selection.
const mouthPatterns=new WeakMap();
function mouthFill(ctx,key) {
  let cache=mouthPatterns.get(ctx);
  if (!cache) {
    cache=new Map();
    mouthPatterns.set(ctx,cache);
  }
  if (cache.has(key)) return cache.get(key);
  const tile=typeof OffscreenCanvas==="function"
    ? new OffscreenCanvas(12,12) : document.createElement("canvas");
  tile.width=tile.height=12;
  const brush=tile.getContext("2d");
  const colour=WARD_KEY[key][1];
  brush.fillStyle=colour;
  brush.fillRect(0,0,12,12);
  if (key==="delta") {
    brush.strokeStyle="#457951";
    brush.lineWidth=1.7;
    brush.beginPath();
    for (const i of [0,12,24]) {
      brush.moveTo(i+1,-1);
      brush.lineTo(i-13,13);
    }
    brush.stroke();
  } else {
    brush.fillStyle="#b77d2e";
    for (const i of [3,9]) {
      brush.beginPath();
      brush.arc(i,i,1.1,0,Math.PI*2);
      brush.fill();
    }
  }
  const pattern=ctx.createPattern(tile,"repeat") ?? colour;
  cache.set(key,pattern);
  return pattern;
}

function drawWards(ctx,model) {
  const view=model.wardView ?? "use";
  for (const w of model.wards) {
    const colour=WARD_KEY[wardKey(w,view,model.wardSizes)][1];
    if (view==="buildable" && w.urbanUse) {
      fill(ctx,w.polygons,WARD_KEY.excluded[1]);
      fill(ctx,w.usablePolygons,WARD_KEY.clearance[1]);
      for (const p of model.buildable.byWard[w.id].pieces)
        fill(ctx,[p.polygon],WARD_KEY[pieceKey(p)][1]);
    } else if ((view==="use" || view==="buildable") && (w.urbanUse || w.specialTerrain)) {
      fill(ctx,w.polygons,WARD_KEY.excluded[1]);
      if (w.specialTerrain) fill(ctx,w.terrainPolygons,mouthFill(ctx,w.specialTerrain));
      else fill(ctx,w.usablePolygons,colour);
    } else fill(ctx,w.polygons,colour);
    if (w.reserved && w.openPolygons.length) fill(ctx,w.openPolygons,WARD_KEY.open[1]);
  }
  fill(ctx,model.wardLand.works,WARD_KEY.works[1]);
  for (const work of model.wardLand.outworks.items) {
    ctx.save();
    fill(ctx,work.polygons,WARD_KEY[work.kind][1]);
    ctx.clip("evenodd");
    ctx.lineJoin="round";
    // Draw the rim inwards, so the full symbol stays in the checked area.
    ctx.strokeStyle="#49373a"; ctx.lineWidth=3; ctx.stroke();
    ctx.strokeStyle="#ffe4ac"; ctx.lineWidth=1.3; ctx.stroke();
    ctx.restore();
  }
}

// Reconstruct the selected kerbs from street parameters in model units.
function drawFrontage(ctx,model) {
  const r = model.buildable.byWard[model.focusWardId];
  if (!r) return;
  const g = model.mesh.streetGraph;
  ctx.save();
  ctx.beginPath();
  for (const p of r.pieces) for (const f of p.frontage) {
    const e = g.edges[f.edgeId], a = g.nodes[e.a], b = g.nodes[e.b];
    const dx = b.x-a.x, dy = b.y-a.y, k = f.side*f.offset/e.length;
    const x = a.x-dy*k, y = a.y+dx*k;
    ctx.moveTo(x+dx*f.u0,y+dy*f.u0);
    ctx.lineTo(x+dx*f.u1,y+dy*f.u1);
  }
  ctx.lineCap = "butt";
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = WARD_KEY.kerb[1];
  ctx.stroke();
  ctx.restore();
}
function drawWardOutlines(ctx,model) {
  ctx.save();
  for (const w of model.wards) {
    if (w.newTown) {
      rings(ctx,w.polygons);
      ctx.strokeStyle=WARD_KEY.outline[1];
      ctx.lineWidth=model.wardView==="buildable" ? 2.5 : 5;
      ctx.stroke();
    }
  }
  const selected=model.wardFacts[model.focusWardId];
  if (selected) {
    const detail = model.wardView==="buildable";
    const pieces = detail ? model.buildable.byWard[selected.id].pieces : [];
    rings(ctx,pieces.length ? pieces.map(p=>p.polygon) : selected.polygons);
    if (detail) ctx.lineCap="butt";
    ctx.setLineDash([6,4]);
    ctx.strokeStyle="#161e27";ctx.lineWidth=detail ? 1.8 : 7;ctx.stroke();
    ctx.strokeStyle="#ffffff";ctx.lineWidth=detail ? 1 : 4;ctx.stroke();
  }
  ctx.restore();
}

function trace(ctx,r,closed=true){
  if(!r.length)return;
  ctx.moveTo(r[0].x,r[0].y);
  for(const p of r.slice(1))ctx.lineTo(p.x,p.y);
  if(closed)ctx.closePath();
}
function rings(ctx,polygons){
  ctx.beginPath();
  for(const p of polygons)for(const r of [p.outer,...p.holes])trace(ctx,r);
}
function fill(ctx,polygons,colour){
  rings(ctx,polygons);ctx.fillStyle=colour;ctx.fill("evenodd");
}
function line(ctx,path,colour,width){
  ctx.beginPath();trace(ctx,path,false);ctx.strokeStyle=colour;ctx.lineWidth=width;ctx.stroke();
}

// Retain one opaque landscape per canvas. Ward fills, selections, roads
// and landmarks stay on the live layer. A new transform invalidates pixels.
const terrainLayers=new WeakMap();
function drawTerrain(ctx,map) {
  const {width,height}=ctx.canvas;
  const {a,b,c,d,e,f}=ctx.getTransform();
  const key=[width,height,a,b,c,d,e,f,map.seed,map.dryLandscape,map.biomes,map.agriculture];
  const last=terrainLayers.get(ctx.canvas);
  if (last && key.every((v,i)=>v===last.key[i])) {
    ctx.save();
    ctx.setTransform(1,0,0,1,0,0);
    ctx.drawImage(last.sheet,0,0);
    ctx.restore();
    return;
  }
  drawBackground(ctx);
  // Fill only true dry land; water is the untouched background. The shared
  // wet mask includes sea, river, tributary and their exact junction.
  fill(ctx,map.dryLandscape,"#dfd5ad");
  ctx.save();
  rings(ctx,map.dryLandscape);ctx.clip("evenodd");
  // This pass now draws the blended ground as well as the symbols.
  drawNaturalBiomeSymbols(ctx,map);
  for(const field of map.agriculture.fields)fill(ctx,field.polygons,FIELD_COLOURS[field.use]);
  // Soft edge for the complete agricultural land only, not individual uses.
  rings(ctx,map.agriculture.polygons);ctx.strokeStyle="#a39671";ctx.lineWidth=.55;ctx.stroke();
  ctx.restore();
  const sheet=last?.sheet ?? (typeof OffscreenCanvas==="function"
    ? new OffscreenCanvas(width,height) : document.createElement("canvas"));
  if (sheet.width!==width) sheet.width=width;
  if (sheet.height!==height) sheet.height=height;
  sheet.getContext("2d").drawImage(ctx.canvas,0,0);
  terrainLayers.set(ctx.canvas,{key,sheet});
}

export function renderNaturalMap(ctx,model){
  const map=model.activeMap;
  ctx.save();ctx.lineJoin="round";ctx.lineCap="round";
  drawTerrain(ctx,map);
  ctx.save();
  rings(ctx,map.dryLandscape);ctx.clip("evenodd");
  drawWards(ctx,model);
  drawWardOutlines(ctx,model);
  const streets = map.mesh.streetGraph;
  ctx.beginPath();
  for (const e of streets.edges) {
    if (e.role === "secondary") trace(ctx, [streets.nodes[e.a], streets.nodes[e.b]], false);
  }
  ctx.strokeStyle = STREET_COLOURS.secondary;
  ctx.lineWidth = 2 * SECONDARY_HALF;
  ctx.stroke();
  if (model.wardView==="buildable") drawFrontage(ctx,model);
  // Country roads use their audited width, not a new wider display stroke.
  const {roadGraph:graph,roadLinks}=map.mesh;
  for (const path of roadLinks.country) {
    const road=map.countryside.roads[path.id];
    const colour = path.id === roadLinks.mainland?.countryId
      ? STREET_COLOURS.primary : STREET_COLOURS.country;
    line(ctx, path.nodeIds.map(id => graph.nodes[id]), colour, 2 * road.halfWidth);
  }
  ctx.restore();
  // Keep the same fort geometry that was audited against natural water.
  drawMoatworks(ctx,model);
  // Draw the closed fort's audited stroke except for its explicit openings.
  // The closed polygon itself remains available for containment tests.
  ctx.beginPath();
  for(const path of map.fortPassages.wallSegments)trace(ctx,path,false);
  ctx.strokeStyle=model.warp?.wall?.drawComposite?.stroke??"#53636b";
  ctx.lineWidth=model.warp?.wall?.drawComposite?.width??3;ctx.stroke();
  for (const e of graph.edges) {
    if (!e.boundary || e.kinds.includes("bankApproach")) continue;
    line(ctx,[graph.nodes[e.a],graph.nodes[e.b]],STREET_COLOURS.primary,2*PRIMARY_HALF);
  }
  // Render each audited taper once, from its bank tip to its full width.
  for (const e of map.roads.edges) if (e.kind==="bankApproach") {
    const a=map.roads.nodes[e.a], b=map.roads.nodes[e.b];
    const L=Math.hypot(b.x-a.x,b.y-a.y);
    const dx=-(b.y-a.y)/L*PRIMARY_HALF,dy=(b.x-a.x)/L*PRIMARY_HALF;
    fill(ctx,[{outer:[a,{x:b.x+dx,y:b.y+dy},{x:b.x-dx,y:b.y-dy}],holes:[]}],STREET_COLOURS.primary);
  }
  // Exact accepted wet decks. No older bridge symbols or road paths.
  for(const b of map.bridges)line(ctx,b.deck,"#c7955d",b.width);
  drawCitadel(ctx,model);
  drawGatesAndPrimaryGate(ctx,{...model,gates:map.gates,primaryGate:map.primaryGate});
  const anchors={...model.anchors,docks:map.dock};
  drawLandmarksAndCentre(ctx,{anchors,squareR:model.squareR},WARD_KEY.dock[1]);
  drawWardLandmarks(ctx,{wards:[],anchors});
  if (anchors.market) {
    const {x,y}=anchors.market;
    ctx.beginPath();
    ctx.moveTo(x,y-5);ctx.lineTo(x+5,y);
    ctx.lineTo(x,y+5);ctx.lineTo(x-5,y);ctx.closePath();
    ctx.fillStyle="#892453";ctx.fill();
    ctx.strokeStyle="#ffffff";ctx.lineWidth=1.4;ctx.stroke();
  }
  ctx.restore();
}
