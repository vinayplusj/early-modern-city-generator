import {containsPolygon} from "../../geom/polygon_ops.js";
import {streetFaces} from "../roads/street_faces.js";
import {blockBoundary,boundarySources} from "./block_boundary.js";

const EPS=1e-5;
const fail=msg=>{ throw Error("[blockFaces] "+msg); };

// Intersect actual kerb measurements with the final atomic edges.
// Distances on a base path increase in source order, even for reversed edges.
function trace(g,walk,face,f,frontageIndex,byEdge) {
  const base=f.planEdgeId==null;
  const path=base ? g.basePaths[f.edgeId] : null;
  const ids=base ? path.edgeIds : [f.planEdgeId];
  let d=0,covered=0;
  for (const [i,edgeId] of ids.entries()) {
    const e=g.edges[edgeId];
    if (!e || (base ? e.baseEdgeId!==f.edgeId : e.planId!==f.pathId))
      fail("Inactive frontage on "+face.id);
    const forward=!base || e.a===path.nodeIds[i];
    const side=forward ? f.side : -f.side;
    const halfEdgeId=2*edgeId+Number(side<0);
    for (const {lo,hi,ringIndex,segmentIndex} of f.segments) {
      const a=Math.max(0,lo-d), b=Math.min(e.length,hi-d);
      if (b<=a) continue;
      const streetFaceId=walk.halfEdges[halfEdgeId].faceId;
      if (streetFaceId===walk.outerFaceId ||
          (face.streetFaceId!=null && face.streetFaceId!==streetFaceId))
        fail("Inconsistent street face on "+face.id);
      face.streetFaceId=streetFaceId;
      const u0=forward ? a/e.length : 1-b/e.length;
      const u1=forward ? b/e.length : 1-a/e.length;
      const contact={frontageIndex,edgeId,halfEdgeId,u0,u1};
      face.rings[ringIndex].segments[segmentIndex].contacts.push(contact);
      if (!byEdge.has(edgeId)) byEdge.set(edgeId,[]);
      byEdge.get(edgeId).push({cellId:face.id,side,u0,u1});
      covered+=b-a;
    }
    d+=e.length;
  }
  if (!covered || Math.abs(covered-f.length)>EPS*f.segments.length)
    fail("Incomplete kerb on "+face.id);
}

function neighbours(g,faces,byEdge) {
  const pairs=new Map();
  for (const edgeId of g.edgeIds) {
    const row=byEdge.get(edgeId);
    if (!row) continue;
    const left=row.filter(s=>s.side===1), right=row.filter(s=>s.side===-1);
    for (const a of left) for (const b of right) {
      if (a.cellId===b.cellId) continue;
      const u0=Math.max(a.u0,b.u0), u1=Math.min(a.u1,b.u1);
      const length=(u1-u0)*g.edges[edgeId].length;
      if (length<=EPS) continue;
      const [first,second]=[a.cellId,b.cellId].sort(), key=first+"|"+second;
      if (!pairs.has(key)) {
        pairs.set(key,{first,second,spans:[]});
        faces[first].neighbourIds.push(second);
        faces[second].neighbourIds.push(first);
      }
      pairs.get(key).spans.push({edgeId,u0,u1,length,leftId:a.cellId,rightId:b.cellId});
    }
  }
  for (const f of Object.values(faces)) f.neighbourIds.sort();
  return [...pairs.values()];
}

// Street faces follow centrelines. A clipped land cell keeps its own rings.
export function blockFaces(model,g,cells,accepted) {
  const walk=streetFaces(g), faces={}, byEdge=new Map(), sources=new Map();
  const bounded=new Map();
  for (const f of walk.streetFaces) if (f.id!==walk.outerFaceId) {
    const outer=f.halfEdgeIds.map(k=>g.nodes[walk.halfEdges[k].from]);
    bounded.set(f.id,[{outer,holes:[]}]);
  }
  for (const c of cells) {
    const {id,wardId,pieceId,status}=c;
    if (faces[id]) fail("Duplicate cell "+id);
    const piece=model.buildable.byWard[wardId].pieces[pieceId];
    if (!sources.has(piece)) {
      const rows=accepted.filter(r=>r.path.wardId===wardId && r.path.pieceId===pieceId);
      sources.set(piece,boundarySources(piece,rows));
    }
    const rings=blockBoundary(c,sources.get(piece));
    const face=faces[id]={id,wardId,pieceId,status,rings,streetFaceId:null,neighbourIds:[]};
    for (const [i,f] of c.frontage.entries()) trace(g,walk,face,f,i,byEdge);
    // Test an inset vertex. A centroid can be outside concave land or in a hole.
    const inside=poly=>containsPolygon(poly,c.polygon.outer[0]);
    if (face.streetFaceId==null) {
      if (status!=="pending") fail("Missing frontage on "+id);
      for (const [k,poly] of bounded) if (inside(poly)) {
        if (face.streetFaceId!=null) fail("Ambiguous face on "+id);
        face.streetFaceId=k;
      }
    } else if (!inside(bounded.get(face.streetFaceId))) fail("Outside face on "+id);
    if (face.streetFaceId!=null) walk.streetFaces[face.streetFaceId].cellIds.push(id);
  }
  const links=neighbours(g,faces,byEdge);
  const blockPairs=links.filter(p=>faces[p.first].status==="block" &&
    faces[p.second].status==="block").length;
  const audit={ok:true,cellCount:cells.length,boundedCount:bounded.size,
    pairCount:links.length,blockPairs};
  return {...walk,faces,links,audit};
}
