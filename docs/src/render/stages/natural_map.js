// Natural geography renderer. Every filled ring comes from the model;
// no mapProjection, independent shoreline, or radial river extension.
import {drawBackground} from "./background.js";
import {BIOME_COLOURS,drawNaturalBiomeSymbols} from "./biomes.js";
import {drawCitadel} from "./citadel.js";
import {drawGatesAndPrimaryGate} from "./gates.js";
import {drawLandmarksAndCentre} from "./landmarks.js";
import {drawMoatworks} from "./moatworks.js";
import {PRIMARY_HALF, SECONDARY_HALF} from "../../model/roads/street_widths.js";
import {drawWardLandmarks} from "./wards_debug.js";
import {drawWardIds} from "./ward_ids.js";

export const STREET_COLOURS = {
  primary: "#91431f", secondary: "#976944", country: "#a4794c",
  proposal: "#205471", link: "#ae2056"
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
  fortworks:["Fortworks","#cfd8e6"],
  open:["Open defence reserve",BIOME_COLOURS.grassland],
  dock:["Dock","#173e57"],
  plaza:["Plaza","#e9bd65"],
  citadel:["Citadel","#ead1b9"],
  inner:["Inner ward","#f3e7cb"],
  fortress_ring:["Fortress ring","#c89e91"],
  new_town:["New Town","#dfb895"],
  unclassified:["Unclassified","#eee1c8"],
  excluded:["Land outside the usable area","#e4e1da"],
  delta:["Delta farmland","#81bc83"],
  beach:["Beach","#ffdc82"],
  market:["Market","#e592b6"],
  commercial:["Commercial","#d8764c"],
  wealthyResidential:["Wealthy residential","#68b8b0"],
  ordinaryResidential:["Ordinary residential","#aacea0"],
  poorResidential:["Poor residential","#a6badd"],
  crafts:["Crafts and workshops","#e8b961"],
  industrial:["Industrial","#87919c"],
  educational:["Educational","#7b9ed0"],
  religious:["Religious","#b69ad8"],
  administrative:["Administrative","#e7d590"],
  military:["Military","#ac6269"],
  near:["Nearest third","#e59349"],
  middle:["Middle group","#f0de99"],
  far:["Farthest third","#42998b"],
  detached:["Other landmasses","#a59abd"],
  clearance:["Street and bank clearance","#d8c39d"],
  onPrimary:["Primary frontage","#8acbb2"],
  onSecondary:["Secondary frontage only","#b0b9e8"],
  block:["Block candidate","#a7d3b6"],
  review:["Needs size or fit review","#e8927d"],
  carved:["Accepted interior street","#355372"],
  pending:["Needs access","#f1ae52"],
  kerb:["Selected ward frontage","#024b51"],
  outline:["New Town outline","#143e70"]
};
export function pieceKey(piece) {
  if (!piece.served) return "pending";
  return piece.frontage.some(f=>f.role==="primary") ? "onPrimary" : "onSecondary";
}
export const interiorView=view=>view==="buildable" || view==="streets" || view==="blocks";

export function wardSwatch(key,layer) {
  if (key!=="open") return WARD_KEY[key];
  const choices=layer.selection==="auto" ? layer.kinds : [layer.selection].flat();
  const biome=choices.includes("tundra") ? "tundra" :
    choices.includes("desert") ? "desert" : "grassland";
  return [WARD_KEY.open[0],BIOME_COLOURS[biome]];
}

export function wardKey(w,view,sizes) {
  if (w.reserved) return "fortworks";
  if (view==="size") return sizes.byId[w.id]?.band ?? w.role;
  if (w.role==="plaza" || w.role==="citadel") return w.role;
  if (interiorView(view) && w.urbanUse) return "clearance";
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
  const open=wardSwatch("open",model.activeMap.biomes)[1];
  for (const w of model.wards) {
    const colour=WARD_KEY[wardKey(w,view,model.wardSizes)][1];
    if (interiorView(view) && w.urbanUse) {
      fill(ctx,w.polygons,WARD_KEY.excluded[1]);
      fill(ctx,w.usablePolygons,WARD_KEY.clearance[1]);
      const source=model.buildable.byWard[w.id].pieces;
      if (view==="blocks") {
        for (const p of source) fill(ctx,[p.polygon],WARD_KEY.carved[1]);
        for (const c of model.blockPlan.byWard[w.id].cells)
          fill(ctx,[c.polygon],WARD_KEY[c.status][1]);
      } else {
        for (const p of source) fill(ctx,[p.polygon],WARD_KEY[pieceKey(p)][1]);
      }
    } else if ((view==="use" || interiorView(view)) && (w.urbanUse || w.specialTerrain)) {
      fill(ctx,w.polygons,WARD_KEY.excluded[1]);
      if (w.specialTerrain) fill(ctx,w.terrainPolygons,mouthFill(ctx,w.specialTerrain));
      else fill(ctx,w.usablePolygons,colour);
    } else fill(ctx,w.polygons,colour);
    if (w.reserved && w.openPolygons.length) fill(ctx,w.openPolygons,open);
  }
  const colour=WARD_KEY.fortworks[1];
  fill(ctx,model.wardLand.works,colour);
  for (const work of model.wardLand.outworks.items) fill(ctx,work.polygons,colour);
}

function drawStreetPlan(ctx,model) {
  const {streetPlan:plan,focusWardId:focus}=model;
  const selected=new Set();
  const links=new Set((plan.byWard[focus] ?? []).map(r=>r.linkId));
  ctx.save();
  for (const p of plan.paths) {
    const highlight=focus && (p.wardId===focus || links.has(p.id));
    if (highlight) for (const id of p.nodeIds) selected.add(id);
    ctx.globalAlpha=focus && !highlight ? .38 : 1;
    const points=p.nodeIds.map(id=>plan.nodes[id]);
    const colour=p.kind==="access" ? STREET_COLOURS.link : STREET_COLOURS.proposal;
    line(ctx,points,"#fff9e6",2*SECONDARY_HALF+.8);
    line(ctx,points,colour,2*SECONDARY_HALF);
  }
  ctx.globalAlpha=1;
  for (const j of plan.junctions) if (selected.has(j.nodeId)) {
    const n=plan.nodes[j.nodeId];
    ctx.beginPath();
    ctx.arc(n.x,n.y,1.6,0,Math.PI*2);
    ctx.fillStyle="#fff9e6";ctx.fill();
    ctx.strokeStyle="#14384b";ctx.lineWidth=.65;ctx.stroke();
  }
  ctx.restore();
}
// Reconstruct the selected kerbs from street parameters in model units.
function drawFrontage(ctx,model) {
  const blocks=model.wardView==="blocks";
  const layer=blocks ? model.blockPlan : model.buildable;
  const r=layer.byWard[model.focusWardId];
  if (!r) return;
  ctx.save();
  ctx.beginPath();
  for (const p of (blocks ? r.cells : r.pieces)) for (const f of p.frontage) {
    const g=f.planEdgeId==null ? model.mesh.streetGraph : model.streetPlan;
    const e=g.edges[f.planEdgeId ?? f.edgeId], a=g.nodes[e.a], b=g.nodes[e.b];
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
      ctx.lineWidth=interiorView(model.wardView) ? 2.5 : 5;
      ctx.stroke();
    }
  }
  const selected=model.wardFacts[model.focusWardId];
  if (selected) {
    const detail=interiorView(model.wardView);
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
  if (model.wardView==="blocks") {
    const plan=model.streetPlan;
    for (const id of model.blockPlan.pathIds) {
      const points=plan.paths[id].nodeIds.map(n=>plan.nodes[n]);
      line(ctx,points,WARD_KEY.carved[1],2*SECONDARY_HALF);
    }
  }
  const streets = map.mesh.streetGraph;
  ctx.beginPath();
  for (const e of streets.edges) {
    if (e.role === "secondary") trace(ctx, [streets.nodes[e.a], streets.nodes[e.b]], false);
  }
  ctx.strokeStyle = STREET_COLOURS.secondary;
  ctx.lineWidth = 2 * SECONDARY_HALF;
  ctx.stroke();
  if (model.wardView==="buildable" || model.wardView==="blocks") drawFrontage(ctx,model);
  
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
  if (model.wardView==="streets") drawStreetPlan(ctx,model);
  drawCitadel(ctx,model);
  drawGatesAndPrimaryGate(ctx,{...model,gates:map.gates,primaryGate:map.primaryGate});
  const anchors={...model.anchors,docks:map.dock};
  drawLandmarksAndCentre(ctx,{anchors,squareR:model.squareR},WARD_KEY.dock[1]);
  if (model.wardView!=="buildable") drawWardLandmarks(ctx,{wards:[],anchors});
  if (anchors.market) {
    const {x,y}=anchors.market;
    ctx.beginPath();
    ctx.moveTo(x,y-5);ctx.lineTo(x+5,y);
    ctx.lineTo(x,y+5);ctx.lineTo(x-5,y);ctx.closePath();
    ctx.fillStyle="#892453";ctx.fill();
    ctx.strokeStyle="#ffffff";ctx.lineWidth=1.4;ctx.stroke();
  }
  if (model.wardView==="buildable") drawWardIds(ctx,model);  
  ctx.restore();
}
