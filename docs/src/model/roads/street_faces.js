import {ringArea} from "../../geom/polygon_ops.js";

const fail=msg=>{ throw Error("[streetFaces] "+msg); };

// Even IDs follow edge.a to edge.b. Odd IDs take the reverse direction.
export function streetFaces(g) {
  const halfEdges=Array(2*g.edges.length).fill(null);
  const fans=g.nodes.map(()=>[]);
  function add(id,edgeId,from,to,twin) {
    const a=g.nodes[from], b=g.nodes[to];
    halfEdges[id]={id,edgeId,from,to,twin,next:null,prev:null,faceId:null};
    fans[from].push({id,angle:Math.atan2(b.y-a.y,b.x-a.x)});
  }
  for (const edgeId of g.edgeIds) {
    const {a,b}=g.edges[edgeId], k=2*edgeId;
    add(k,edgeId,a,b,k+1);
    add(k+1,edgeId,b,a,k);
  }
  for (const v of g.nodeIds) {
    const row=fans[v].sort((a,b)=>a.angle-b.angle || a.id-b.id);
    // The clockwise predecessor of the reverse direction keeps land on the left.
    for (let i=0;i<row.length;i++) {
      const incoming=halfEdges[halfEdges[row[i].id].twin];
      const outgoing=halfEdges[row[(i+row.length-1)%row.length].id];
      incoming.next=outgoing.id;
      outgoing.prev=incoming.id;
    }
  }
  const faces=[];
  let count=0;
  for (const start of halfEdges) {
    if (!start || start.faceId!=null) continue;
    const id=faces.length, halfEdgeIds=[];
    let h=start;
    do {
      const next=halfEdges[h.next];
      if (h.faceId!=null || next?.prev!==h.id || h.to!==next.from ||
          halfEdges[h.twin].twin!==h.id) fail("Invalid walk at "+h.id);
      h.faceId=id;
      halfEdgeIds.push(h.id);
      count++;
      h=next;
    } while (h!==start);
    const area=ringArea(halfEdgeIds.map(k=>g.nodes[halfEdges[k].from]));
    faces.push({id,halfEdgeIds,area,cellIds:[]});
  }
  // A bridge contributes both directions to a single walk.
  const outer=faces.filter(f=>f.area<=0);
  if (outer.length!==1 || count!==2*g.edgeIds.length ||
      g.nodeIds.length-g.edgeIds.length+faces.length!==2) fail("Invalid planar faces");
  return {halfEdges,streetFaces:faces,outerFaceId:outer[0].id};
}
