// One record per uncovered interval in the direction of the mesh edge.
// These are future road references. They grant no travel cost or street width.
export function planSecondaryBoundaries(mesh,graph,byBoundary) {
  const EPS=1e-6; // Same model-space tolerance as the active road graph.
  const intervals=[],byEdge={},byFace=mesh.faces.map(()=>[]);
  const audit={ok:true,total:0,primary:0,secondary:0,partialEdges:0};
  for (const edge of mesh.edges) {
    const id=edge.id,L=edge.length;
    if (!(L>0) || !Number.isFinite(L)) throw Error("Bad mesh edge "+id);
    const spans=(byBoundary[id]??[]).map(i=>{
      const ref=graph.edges[i]?.boundary;
      if (ref?.sourceEdgeId!==id || ![ref.t0,ref.t1].every(t=>
          Number.isFinite(t) && t>=0 && t<=1) || ref.t0===ref.t1)
        throw Error("Bad primary interval "+id);
      return [Math.min(ref.t0,ref.t1),Math.max(ref.t0,ref.t1)];
    }).sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
    const faces=edge.halfEdges.map(h=>mesh.halfEdges[h].face);
    let cursor=0,primary=0,secondary=0;
    function gap(t0,t1) {
      if (t1<=t0) return;
      const index=intervals.length,length=(t1-t0)*L;
      intervals.push({id:index,sourceEdgeId:id,kind:edge.kind,t0,t1,length});
      (byEdge[id]??=[]).push(index);
      for (const face of faces) byFace[face].push(index);
      secondary+=length;
    }
    for (const [start,end] of spans) {
      // A projected endpoint can differ from the mesh vertex by round-off.
      const lo=start>cursor && (start-cursor)*L<=EPS ? cursor : start;
      const hi=(1-end)*L<=EPS ? 1 : end;
      gap(cursor,lo);
      primary+=Math.max(0,hi-Math.max(cursor,lo))*L;
      cursor=Math.max(cursor,hi);
    }
    gap(cursor,1);
    if (Math.abs(primary+secondary-L)>Math.max(1e-7,1e-9*L))
      throw Error("Boundary length mismatch "+id);
    if (primary>0 && secondary>0) audit.partialEdges++;
    audit.total+=L;
    audit.primary+=primary;
    audit.secondary+=secondary;
  }
  return {intervals,byEdge,byFace,audit};
}
