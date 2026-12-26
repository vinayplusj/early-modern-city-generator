// The construction frame encloses natural land; it is not the dry city boundary.
import {worldFrame} from "./world_water.js";
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const fail=msg=>{throw new Error("[outerEnvelope] "+msg);};
const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
function hull(points){
  const sorted=points.slice().sort((a,b)=>a.x-b.x||a.y-b.y);
  function chain(ps){
    const h=[];
    for(const p of ps){
      while(h.length>=2&&cross(h.at(-2),h.at(-1),p)<=1e-9)h.pop();
      h.push(p);
    }
    return h.slice(0,-1);
  }
  return [...chain(sorted),...chain(sorted.reverse())];
}

// Build a convex *construction* envelope before subtracting sea and channels.
// Growth takes the hull of the old/new construction frames, never the hull of
// the already-cut geographic land polygons.
export function buildOuterEnvelope({worldWater:world,centre=world.spec.centre,protectedLoop,previousEnvelope,growthExit}){
  const frame=worldFrame(world.spec);
  const reach=Math.max(...protectedLoop.map(p=>dist(p,centre)));
  const near=world.features.map(f=>Math.min(...f.points.map(p=>dist(p,centre))));
  const joints=world.junctions.map(j=>dist(j.point,centre));
  const R=Math.max(245,reach+80,...near.map(v=>v+65),...joints.map(v=>v+55));
  if(R>world.spec.extent*.75)fail("envelope exceeds world extent");
  const shape=t=>Math.sign(t)*Math.sqrt(Math.abs(t));
  let rim=Array.from({length:56},(_,i)=>{
    const a=2*Math.PI*(i+.5)/56;
    return frame.point(R*shape(Math.cos(a)),R*shape(Math.sin(a)));
  });
  if(previousEnvelope){
    if(!growthExit)fail("missing growth exit");
    const direction={x:growthExit.x-centre.x,y:growthExit.y-centre.y},L=Math.hypot(direction.x,direction.y);
    if(!L)fail("invalid growth exit");
    const support=Math.max(...previousEnvelope.map(p=>((p.x-centre.x)*direction.x+(p.y-centre.y)*direction.y)/L));
    // Extend the frame near the dry exit rather than the entire map.
    const target={x:centre.x+direction.x/L*(support+35),y:centre.y+direction.y/L*(support+35)};
    rim=hull([...previousEnvelope,...rim,target]);
  }
  return rim;
}export function buildOuterEnvelope({
  centre,
  protectedLoop,
  previousEnvelope,
  growthExit
}) {
  // Construct the initial envelope.
  // Apply deterministic growth when required.

  return envelope;
}
