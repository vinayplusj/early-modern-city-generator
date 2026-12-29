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

// The tied island ends at the first cross-section of the neck.
export const NECK=-540;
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
  const edge=isBay ? E : isLagoon ? 640 : 226;
  const height=u=>{
    const a=wave(u,shoreWave);
    if (isBay) {
      const arms=235*(1-Math.exp(-((u/330)**2)))*Math.exp(-((u/990)**4));
      return shoreBase+.48*a+arms;
    }
    return shoreBase+.7*a+(isLagoon ? 80 : -94)*(u/edge)**2;
  };
  const front=sample(u=>pt(u,height(u)),-edge,edge,Math.ceil(edge/20),centre);
  if (isBay) return front;

  const corner=sign=>[sign*edge,height(sign*edge)];
  const bend=shoreWave.a*.7;
  if (shape==="island") {
    const back=round([corner(1),[309,-25],[353,-160+bend],
      [315,-345],[247,-452],[110,-485],[-105,-482+bend],
      [-264,-419],[-344,-248],[-341,-86-bend],[-275,6],corner(-1)]);
    return [...front,...back.slice(1,-1).map(([u,v])=>pt(u,v)),front[0]];
  }
  function side(sign) {
    const k=sign*bend;
    const path=isLagoon ? [
      [E,640],[1220,675+k],[725,645],[390,700-k],[110,645],
      [75,565],[240,510],[480,560+k],[660,490],[715,315]
    ] : [
      [E,-890],[760,-880+k],[270,-940],[100,-900],[47,-844],
      [43,-770],[38,-655],[44,NECK],[50,-485],[115,-465],
      [227,-445+k],[326,-342],[352,-165+k],[305,-24]
    ];
    return round([...path.map(([u,v])=>[sign*u,v]),corner(sign)])
      .slice(0,-1).map(([u,v])=>pt(u,v));
  }
  return [...side(-1),...front,...side(1).reverse()];
}
