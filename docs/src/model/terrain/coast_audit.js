// Test the finished land and water after applying the full shore width.
import {NECK} from "./coast_shapes.js";
import {containsPolygon} from "../../geom/polygon_ops.js";
import {worldFrame} from "./world_water.js";
import {areaQuery} from "./natural_clearance.js";

// Measure the finished dry land, after the shoreline stroke and clipping.
// A transect must cross just one strip of land between the two water sides.
function dryWidth(home,local,v) {
  const cuts=[];
  for (const ring of [home.outer,...home.holes]) {
    let a=local(ring.at(-1));
    for (const p of ring) {
      const b=local(p);
      if ((a.v>v)!==(b.v>v)) cuts.push(a.u+(b.u-a.u)*(v-a.v)/(b.v-a.v));
      a=b;
    }
  }
  cuts.sort((a,b)=>a-b);
  return cuts.length===2 && cuts[0]<0 && cuts[1]>0 ? cuts[1]-cuts[0] : 0;
}

export function auditCoast(world,wet,dry,frame) {
  const shape=world.spec.coastShape;
  if (!shape || shape==="open") return null;
  const pt=worldFrame(world.spec).point;
  const home=dry.find(piece=>containsPolygon([piece],world.spec.centre));
  if (!home) throw Error("[coast] The city has no dry land.");
  const land=areaQuery(dry), water=areaQuery(wet);
  const check=(ok,reason)=>{
    if (!ok) throw Error("[coast] "+shape+" failed. "+reason);
  };
  const waterway=(a,b,r)=>water.inside(pt(...a),pt(...b),r);
  const landway=(a,b,r)=>land.inside(pt(...a),pt(...b),r);
  const touchesFrame=home.outer.some(p=>
    Math.abs(p.x-world.spec.centre.x)>=Math.abs(frame[0].x-world.spec.centre.x)-1e-5 ||
    Math.abs(p.y-world.spec.centre.y)>=Math.abs(frame[0].y-world.spec.centre.y)-1e-5);
  if (shape==="bay") {
    check(waterway([0,260],[0,810],28),"The bay has no open approach.");
    for (const sign of [-1,1]) {
      check(landway([sign*500,215],[sign*500,260],18),"A headland is missing.");
    }
  } else if (shape==="lagoon") {
    check(waterway([-435,350],[435,350],40),"The lagoon is too small.");
    check(waterway([0,350],[0,850],42),"The inlet is blocked.");
    for (const sign of [-1,1]) {
      check(landway([sign*240,600],[sign*495,600],16),"A barrier is missing.");
    }
  } else if (shape==="island") {
    check(!touchesFrame && dry.length===1,"The island must be surrounded by water.");
  } else if (shape==="tied_island") {
    const levels=[0,60,120,180,240].map(d=>NECK-d);
    const local=worldFrame(world.spec).local;
    const widths=levels.map(v=>dryWidth(home,local,v));
    check(touchesFrame && areaQuery([home]).inside(pt(0,NECK+115),pt(0,NECK-480),10),
      "The isthmus does not reach the mainland.");
    check(widths.every(w=>w>=38 && w<=95),"The isthmus is too wide or pinched.");
    for (const sign of [-1,1]) {
      check(waterway([sign*83,NECK],[sign*83,NECK-240],10),
        "The isthmus needs water on both sides.");
    }
       return {
      ok: true,
      shape,
      touchesFrame,
      isthmus: { levels, widths }
    };
  }
  return { ok: true, shape, touchesFrame };
}
