// Local coordinates use u along the shore and positive v towards the sea.
export const COAST_SHAPES=Object.freeze({
  open:"Open shore", bay:"Bay", lagoon:"Lagoon",
  island:"Island", tied_island:"Tied Island"
});

export function coastShapeFor(kind,value="open") {
  if (typeof value!=="string" || !Object.hasOwn(COAST_SHAPES,value)) {
    throw new RangeError("Unknown coast shape. Choose a listed shape.");
  }
  if (value!=="open" && kind!=="coast" && kind!=="river_mouth") {
    throw new RangeError("Choose Coast or River mouth before selecting a coast shape.");
  }
  return value;
}

export const islandShape=s=>s==="island" || s==="tied_island";

// Keep the original fine sampling near the city. Round the distant
// headlands with quadratic curves through successive midpoints.
function round(points) {
  const mid=([a,b],[c,d])=>[(a+c)/2,(b+d)/2];
  const out=[points[0]];
  for (let i=1;i<points.length-1;i++) {
    const a=out.at(-1), b=points[i];
    const c=i===points.length-2 ? points.at(-1) : mid(b,points[i+1]);
    const count=12;
    for (let j=1;j<=count;j++) {
      const t=j/count,s=1-t;
      out.push([0,1].map(k=>s*s*a[k]+2*s*t*b[k]+t*t*c[k]));
    }
  }
  return out;
}

export function shapedShore(spec,pt,sample,wave) {
  const {coastShape:shape,extent:E,centre,shoreBase,shoreWave}=spec;
  const isBay=shape==="bay", isLagoon=shape==="lagoon";
  const edge=isBay ? E : 640;
  const height=u=>{
    const a=wave(u,shoreWave);
    if (isBay) {
      const arms=235*(1-Math.exp(-((u/330)**2)))*Math.exp(-((u/990)**4));
      return shoreBase+.48*a+arms;
    }
    return shoreBase+.7*a+(isLagoon ? 80 : -130)*(u/640)**2;
  };
  const front=sample(u=>pt(u,height(u)),-edge,edge,Math.ceil(edge/20),centre);
  if (isBay) return front;

  const corner=sign=>[sign*edge,height(sign*edge)];
  const bend=shoreWave.a*.7;
  // Perturb only distant island slopes. Keep the front joins and
  // mainland endpoints fixed. Reuse the same seed on both island types.
  function distant([u,v]) {
    if (isLagoon || Math.abs(u)>=E) return pt(u,v);
    const t=Math.min(1,Math.max(0,Math.abs(u)-640,-v-320)/300);
    const k=t*Math.min(1,Math.max(0,(Math.abs(u)-150)/260));
    const {phase:p,phase2:q}=shoreWave;
    // Deflect both banks together. This keeps the isthmus continuous.
    const neck=shape==="tied_island" ?
      13*Math.sin((v+1540)/105+p)*Math.max(0,1-Math.abs(u)/220) : 0;
    return pt(u+neck+k*(67*Math.sin(v/160+p)+23*Math.sin((u+v)/68+q)),
              v+k*(54*Math.sin(u/156+q)+21*Math.cos((u-v)/66+p)));
  }
  function side(sign) {
    const k=sign*bend;
    const path=isLagoon ? [
      [E,640],[1220,675+k],[725,645],[390,700-k],[110,645],
      [75,565],[240,510],[480,560+k],[660,490],[715,315]
    ] : [
      [E,-1770],[1130,-1740+k],[710,-1850],[320,-1770],
      [105,-1760],[53,-1710],[45,-1640],[39,-1540],[45,-1430],
      [50,-1370],[105,-1320],[390,-1310+k],[815,-1120],
      [1090,-670+k],[985,-300],[785,-35]
    ];
    return round([...path.map(([u,v])=>[sign*u,v]),corner(sign)])
      .slice(0,-1).map(distant);
  }
  if (shape==="island") {
    const back=round([corner(1),[810,-40],[1030,-275],[1120,-695+bend],
      [870,-1170],[465,-1420],[100,-1500],[-250,-1450+bend],
      [-820,-1250],[-1090,-775],[-1000,-315-bend],[-760,-40],corner(-1)]);
    return [...front,...back.slice(1,-1).map(distant),front[0]];
  }
  return [...side(-1),...front,...side(1).reverse()];
}
