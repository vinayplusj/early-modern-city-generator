// Optional defences are fitted once, after growth and all road repairs.
// Coordinates run across the front and away from the fortress.
import {polygon,polygonArea,intersection,containsPolygon} from "../../geom/polygon_ops.js";
import {areaQuery} from "../terrain/natural_clearance.js";
import {pointSegmentDistance} from "../../geom/poly.js";
import {OUTWORK_FORMS} from "./outwork_forms.js";

const MIN_GAP_AREA=1050, CLEARANCE=2.5, STEP=4;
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

// Project onto the closed curtain. The first segment wins an exact tie.
function front(p,curtain,centre) {
  let d=Infinity,point=centre,index=null;
  for (const [i,a] of curtain.entries()) {
    const b=curtain[(i+1)%curtain.length],x=b.x-a.x,y=b.y-a.y;
    if (x*x+y*y<1e-12) continue;
    const t=Math.max(0,Math.min(1,((p.x-a.x)*x+(p.y-a.y)*y)/(x*x+y*y)));
    const q={x:a.x+t*x,y:a.y+t*y},gap=Math.hypot(p.x-q.x,p.y-q.y);
    if (gap<d) { d=gap; point=q; index=i; }
  }
  return {angle:Math.atan2(p.y-point.y,p.x-point.x),index};
}

export function fitGap(piece,centre,approaches=[],gates=[],curtain=[]) {
  const available=polygonArea([piece]);
  if (available<MIN_GAP_AREA) return null;
  const {sites,test}=anchors(piece);
  // A secondary gate gets at most one preferred ravelin. It still
  // has to pass the same complete footprint and approach tests.
  const ravelin=OUTWORK_FORMS.find(([kind])=>kind==="ravelin");
  const choices=[...gates.map(g=>[...ravelin,g]),...OUTWORK_FORMS];
  for (const [kind,shape,width,depth,gate] of choices) {
    for (const p of sites) {
      if (gate) {
        const x=p.x-gate.x,y=p.y-gate.y;
        if (Math.hypot(x,y)>85 || x*gate.normal.x+y*gate.normal.y<=0) continue;
      }
      const facesWall=!gate && (kind==="ravelin" || kind==="tenaille");
      const nearest=facesWall ? (p.front ??= front(p,curtain,centre)) : null;
      const radial=gate ? Math.atan2(gate.normal.y,gate.normal.x)
        : nearest?.angle ?? Math.atan2(p.y-centre.y,p.x-centre.x);
      for (const turn of [0,.22,-.22,.44,-.44]) {
        const angle=radial+turn, c=Math.cos(angle),s=Math.sin(angle);
        const polygons=polygon(shape.map(([u,v])=>({
          x:p.x-s*width*u+c*depth*v,y:p.y+c*width*u+s*depth*v
        })));
        if (!fits(polygons,piece,test)) continue;
        const testWork=areaQuery(polygons);
        if (approaches.some(([a,b])=>!testWork.outside(a,b,CLEARANCE))) continue;
        return {kind,gateId:gate?.gateId ?? null,curtainIndex:nearest?.index ?? null,
          width,depth,angle,polygons,area:polygonArea(polygons)};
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
  const map=model.activeMap;
  let gates=map.gates.filter(g=>g.gateId!==map.primaryGate.gateId)
    .sort((a,b)=>a.gateId-b.gateId);
  while (queue.length) {
    queue.sort((a,b)=>b.area-a.area);
    const job=queue.shift();
    if (job.area<MIN_GAP_AREA) break;
    const {w,i}=job,piece=w.openPolygons[i];
    const work=fitGap(piece,map.centre,model.split.fort.approaches,gates,model.wallCurtain);
    if (!work) continue;
    if (work.gateId!=null) gates=gates.filter(g=>g.gateId!==work.gateId);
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
