// Natural geography renderer. Every filled ring comes from the model;
// no mapProjection, independent shoreline, or radial river extension.
import {drawBackground} from "./background.js";
import {drawNaturalBiomeSymbols,BIOME_COLOURS} from "./biomes.js";
import {drawMoatworksAndRavelins} from "./moatworks_ravelins.js";
import {drawGatesAndPrimaryGate} from "./gates.js";
import {drawCitadel} from "./citadel.js";
import {drawLandmarksAndCentre} from "./landmarks.js";
import {drawWardLandmarks} from "./wards_debug.js";

export const FIELD_COLOURS = Object.freeze({
  cropland: "#dfce91",
  pasture: "#b0c38c",
  orchard: "#8fa676"
});
const WARD_COLOURS={plaza:"#e9bd65",citadel:"#ead1b9",inner:"#f3e7cb",
  new_town:"#dfb895",unclassified:"#eee1c8"};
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

export function renderNaturalMap(ctx,model){
  const map=model.activeMap;
  drawBackground(ctx);
  ctx.save();ctx.lineJoin="round";ctx.lineCap="round";
  // Fill only true dry land; water is the untouched background. The shared
  // wet mask includes sea, river, tributary and their exact junction.
  fill(ctx,map.dryLandscape,"#dfd5ad");
  ctx.save();
  rings(ctx,map.dryLandscape);ctx.clip("evenodd");
  for(const r of map.biomes.regions)fill(ctx,r.polygons,BIOME_COLOURS[r.kind]);
  drawNaturalBiomeSymbols(ctx,map);
  for(const field of map.agriculture.fields)fill(ctx,field.polygons,FIELD_COLOURS[field.use]);
  // Soft edge for the complete agricultural land only, not individual uses.
  rings(ctx,map.agriculture.polygons);ctx.strokeStyle="#a39671";ctx.lineWidth=.55;ctx.stroke();
  for(const ward of map.wards)fill(ctx,ward.polygons,WARD_COLOURS[ward.role]??"#f3e7cb");
  // Draw a shared edge once. Straight protected edges have not been warped.
  const {edges,vertices}=map.mesh;
  for(const kind of ["shared","protectedInterface","outerBoundary"]){
    ctx.beginPath();
    for(const e of edges)if(e.kind===kind)trace(ctx,[vertices[e.a],vertices[e.b]],false);
    ctx.strokeStyle=kind==="outerBoundary"?"#ac906d":"#b4a387";
    ctx.lineWidth=kind==="outerBoundary"?1.15:.7;ctx.stroke();
  }
  // Country roads use their audited width, not a new wider display stroke.
  for(const r of map.countryside.roads)line(ctx,r.points,"#a4794c",2*r.halfWidth);
  ctx.restore();
  // Keep the same fort geometry that was audited against natural water.
  drawMoatworksAndRavelins(ctx,model);
  // Draw the closed fort's audited stroke except for its explicit openings.
  // The closed polygon itself remains available for containment tests.
  ctx.beginPath();
  for(const path of map.fortPassages.wallSegments)trace(ctx,path,false);
  ctx.strokeStyle=model.warp?.wall?.drawComposite?.stroke??"#53636b";
  ctx.lineWidth=model.warp?.wall?.drawComposite?.width??3;ctx.stroke();
  const graph=map.roadGraph;
  for (const e of graph.edges) {
    if (!e.boundary || e.kinds.includes("bankApproach")) continue;
    line(ctx,[graph.nodes[e.a],graph.nodes[e.b]],"#91431f",3);
  }
  // Render each audited taper once, from its bank tip to its full width.
  for (const e of map.roads.edges) if (e.kind==="bankApproach") {
    const a=map.roads.nodes[e.a], b=map.roads.nodes[e.b];
    const L=Math.hypot(b.x-a.x,b.y-a.y),dx=-(b.y-a.y)/L*1.5,dy=(b.x-a.x)/L*1.5;
    fill(ctx,[{outer:[a,{x:b.x+dx,y:b.y+dy},{x:b.x-dx,y:b.y-dy}],holes:[]}],"#91431f");
  }
  // Exact accepted wet decks. No older bridge symbols or road paths.
  for(const b of map.bridges)line(ctx,b.deck,"#c7955d",b.width);
  drawCitadel(ctx,model);
  drawGatesAndPrimaryGate(ctx,{...model,gates:map.gates,primaryGate:map.primaryGate});
  const anchors={...model.anchors,docks:map.dock};
  drawLandmarksAndCentre(ctx,{...model,anchors,outerBoundary:map.outerBoundary});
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
