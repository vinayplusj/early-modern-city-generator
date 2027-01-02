import {pointSegmentDistance} from "../../geom/poly.js";
import {ringArea} from "../../geom/polygon_ops.js";

const rings=p=>[p.outer,...p.holes];
const fail=msg=>{ throw Error("[blockBoundary] "+msg); };

// Build one lookup for all cells carved from a particular piece.
export function boundarySources(piece,rows) {
  const parents=[];
  function remember(polygon,ref) {
    for (const [ringIndex,r] of rings(polygon).entries())
      for (const [segmentIndex,a] of r.entries())
        parents.push({a,b:r[(segmentIndex+1)%r.length],ref:{...ref,ringIndex,segmentIndex}});
  }
  remember(piece.polygon,{kind:"piece",pieceId:piece.id});
  for (const {path,parts} of rows) for (const part of parts) {
    const from=part.nodeIds[0], to=part.nodeIds.at(-1);
    for (const [shapeIndex,polygon] of part.shape.entries())
      remember(polygon,{kind:"cut",pathId:path.id,from,to,shapeIndex});
  }
  return parents;
}

// Ring zero is the outer boundary. Later entries retain the polygon's hole order.
export function blockBoundary(cell,parents) {
  let area=0;
  const result=rings(cell.polygon).map((ring,ringIndex)=>{
    const signed=ringArea(ring);
    if (ring.length<3 || !(ringIndex===0 ? signed>0 : signed<0))
      fail("Invalid ring on "+cell.id);
    area+=signed;
    const segments=ring.map((a,i)=>{
      const j=(i+1)%ring.length, b=ring[j];
      // Two street caps can own the same arc. Preserve both source references.
      const sources=parents.filter(p=>pointSegmentDistance(a,p.a,p.b)<=1e-6 &&
        pointSegmentDistance(b,p.a,p.b)<=1e-6).map(p=>p.ref);
      if (!sources.length || (a.x===b.x && a.y===b.y)) fail("Untraced side on "+cell.id);
      return {from:i,to:j,sources,contacts:[]};
    });
    return {ringIndex,segments};
  });
  if (Math.abs(area-cell.area)>.001) fail("Area mismatch on "+cell.id);
  return result;
}
