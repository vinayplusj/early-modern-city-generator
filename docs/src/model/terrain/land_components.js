// Exact polygonal dry land, with one component explicitly protecting the
// Inner City. The wet mask is already unioned inside the construction frame.
import {polygon,polygonArea,intersection,difference,ringArea} from "../../geom/polygon_ops.js";
const fail=message=>{throw new Error("[landComponents] "+message);};
export function buildLandComponents({envelope,wetMask,protectedLoop}){
  const frame=polygon(envelope),protectedMP=polygon(protectedLoop);
  const dryPolygons=difference(frame,wetMask.polygons);
  const area=polygonArea(frame),dryArea=polygonArea(dryPolygons),wetArea=polygonArea(wetMask.polygons);
  const tolerance=Math.max(.001,area*1e-8);
  if(Math.abs(area-wetArea-dryArea)>tolerance)fail("envelope area not conserved");
  const protectedArea=polygonArea(protectedMP),protectedDry=polygonArea(intersection(protectedMP,dryPolygons));
  if(Math.abs(protectedDry-protectedArea)>tolerance)fail("protected hull is not completely dry");
  const components=difference(dryPolygons,protectedMP).sort((a,b)=>polygonArea([b])-polygonArea([a]));
  const home=components.find(c=>c.holes.some(h=>Math.abs(Math.abs(ringArea(h))-protectedArea)<tolerance));
  if(!home)fail("missing protected-interface hole");
  if(components[0]!==home){components.splice(components.indexOf(home),1);components.unshift(home);}
  const outerArea=polygonArea(components);
  if(Math.abs(dryArea-protectedArea-outerArea)>tolerance)fail("dry area not conserved");
  return {components,homeComponentId:0,dryPolygons,wetArea,dryArea,protectedArea,outerArea,area,tolerance};
}
