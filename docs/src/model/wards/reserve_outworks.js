// Optional defences are fitted once, after growth and all road repairs.
// Coordinates run across the front and away from the fortress.
import {polygon,polygonArea,intersection,containsPolygon} from "../../geom/polygon_ops.js";
import {areaQuery} from "../terrain/natural_clearance.js";
import {pointSegmentDistance} from "../../geom/poly.js";

const MIN_GAP_AREA=1050, CLEARANCE=2.5, STEP=4;
const horn=[[-.46,-.46],[-.35,.03],[-.5,.2],[-.32,.54],[-.15,.24],
  [-.15,.1],[.15,.1],[.15,.24],[.32,.54],[.5,.2],[.35,.03],[.46,-.46]];
const crescent=[[-.5,-.06],[0,.62],[.5,-.06],
  ...Array.from({length:11},(_,i)=>{
    const a=(i+1)*Math.PI/12;
    return [.5*Math.cos(a),-.06-.32*Math.sin(a)];
  })];
const arrow=[[-.5,-.38],[0,.62],[.5,-.38],[0,-.22]];
const forms=[
  ["hornwork",horn,58,30],["hornwork",horn,46,24],
  ["demilune",crescent,40,21],["ravelin",arrow,32,19]
];

function anchors(piece) {
  const region=[piece],test=areaQuery(region),sites=[];
  const rings=[piece.outer,...piece.holes];
  const xs=piece.outer.map(p=>p.x),ys=piece.outer.map(p=>p.y);
  const left=Math.min(...xs),right=Math.max(...xs);
  const top=Math.min(...ys),bottom=Math.max(...ys);
  for (let x=left+7;x<right-6;x+=STEP) for (let y=top+7;y<bottom-6;y+=STEP) {
    const p={x,y};
    if (!test.has(p)) continue;
    let room=Infinity;
    for (const r of rings) for (let i=0;i<r.length;i++) {
      room=Math.min(room,pointSegmentDistance(p,r[i],r[(i+1)%r.length]));
    }
    if (room>=6) sites.push({x,y,room});
  }
  return {test,sites:sites.sort((a,b)=>b.room-a.room || a.x-b.x || a.y-b.y)};
}

function fits(poly,piece,test) {
  const r=poly[0].outer;
  // Check every edge, including the back of a concave work. Also reject
  // any footprint surrounding a hole without crossing its boundary.
  return r.every((a,i)=>test.inside(a,r[(i+1)%r.length],CLEARANCE)) &&
    !piece.holes.some(h=>containsPolygon(poly,h[0],{boundary:true}));
}

export function fitGap(piece,centre,approaches=[]) {
  const available=polygonArea([piece]);
  if (available<MIN_GAP_AREA) return null;
  const {sites,test}=anchors(piece);
  for (const [kind,shape,width,depth] of forms) {
    for (const p of sites) {
      const radial=Math.atan2(p.y-centre.y,p.x-centre.x);
      for (const turn of [0,.22,-.22,.44,-.44]) {
        const angle=radial+turn, c=Math.cos(angle),s=Math.sin(angle);
        const polygons=polygon(shape.map(([u,v])=>({
          x:p.x-s*width*u+c*depth*v,y:p.y+c*width*u+s*depth*v
        })));
        if (!fits(polygons,piece,test)) continue;
        const testWork=areaQuery(polygons);
        if (approaches.some(([a,b])=>!testWork.outside(a,b,CLEARANCE))) continue;
        return {kind,width,depth,angle,polygons,area:polygonArea(polygons)};
      }
    }
  }
  return null;
}

export function addReserveOutworks(model,land) {
  const items=[],queue=[],records=land.records.map(w=>{
    if (!w.reserved) return w;
    const openPolygons=w.openPolygons.slice();
    const updated={...w,openPolygons,initialOpenArea:w.openArea,
      existingWorkArea:polygonArea(intersection(w.polygons,land.works)),
      outworkArea:0,outworkIds:[]};
    openPolygons.forEach((p,i)=>queue.push({w:updated,i,area:polygonArea([p])}));
    return updated;
  });
  while (queue.length) {
    queue.sort((a,b)=>b.area-a.area);
    const job=queue.shift();
    if (job.area<MIN_GAP_AREA) break;
    const {w,i}=job,piece=w.openPolygons[i];
    const work=fitGap(piece,model.activeMap.centre,model.split.fort.approaches);
    if (!work) continue;
    const id=items.length;
    items.push({...work,id,wardId:w.id});
    w.outworkIds.push(id);
    w.outworkArea+=work.area;
    // A strictly interior CCW ring becomes a clockwise hole. The room
    // left for the next work is exact and needs no polygon union.
    const next={outer:piece.outer,holes:[...piece.holes,
      work.polygons[0].outer.slice().reverse()]};
    w.openPolygons[i]=next;
    job.area=polygonArea([next]);
    if (job.area>=MIN_GAP_AREA) queue.push(job);
  }
  const audit={ok:true,reserve:0,existing:0,other:0,initial:0,added:0,remaining:0};
  for (const w of records) if (w.reserved) {
    w.openArea=polygonArea(w.openPolygons);
    const other=w.reservedArea-w.existingWorkArea-w.initialOpenArea;
    if (other<-.001 || Math.abs(w.openArea+w.outworkArea-w.initialOpenArea)>.001 ||
        w.eligibleArea!==0) throw Error("[outworks] Reserve balance "+w.id);
    audit.reserve+=w.reservedArea;
    audit.existing+=w.existingWorkArea;
    audit.other+=other;
    audit.initial+=w.initialOpenArea;
    audit.added+=w.outworkArea;
    audit.remaining+=w.openArea;
  }
  return {...land,records,outworks:{items,audit}};
}
