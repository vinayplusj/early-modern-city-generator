import {containsPolygon} from "../../geom/polygon_ops.js";
import {pointSegmentDistance} from "../../geom/poly.js";

// Cache only model coordinates. The zoom and the selected ward can change.
const cache=new WeakMap();

function candidates(w,pieces) {
  const saved=cache.get(w);
  if (saved?.pieces===pieces) return saved.points;
  const points=[];
  const land=pieces.length ? pieces.map(p=>p.polygon) : w.polygons;
  for (const poly of land) {
    const rings=[poly.outer,...poly.holes];
    const ys=poly.outer.map(p=>p.y), lo=Math.min(...ys), hi=Math.max(...ys);
    const edges=rings.flatMap(r=>r.map((a,i)=>[a,r[(i+1)%r.length]]));
    for (let i=0;i<17;i++) {
      const y=lo+(hi-lo)*(i+.5)/17, xs=[];
      for (const [a,b] of edges) if ((a.y>y)!==(b.y>y))
        xs.push(a.x+(b.x-a.x)*(y-a.y)/(b.y-a.y));
      xs.sort((a,b)=>a-b);
      for (let j=1;j<xs.length;j+=2) {
        const left=xs[j-1], width=xs[j]-left;
        for (const t of [.5,.3,.7,.16,.84]) {
          const p={x:left+width*t,y};
          if (!containsPolygon([poly],p)) continue;
          let room=width*Math.min(t,1-t)/2;
          for (const [a,b] of edges) room=Math.min(room,pointSegmentDistance(p,a,b));
          points.push({...p,room});
        }
      }
    }
  }
  points.sort((a,b)=>b.room-a.room || a.y-b.y || a.x-b.x);
  cache.set(w,{pieces,points});
  return points;
}

const font=size=>"bold "+size+"px Carlito, Arial, sans-serif";
const overlaps=(a,b)=>Math.abs(a.x-b.x)<a.rx+b.rx && Math.abs(a.y-b.y)<a.ry+b.ry;

// Work in CSS pixels so a high-density canvas does not shrink the type.
export function drawWardIds(ctx,model) {
  const {a,e,f}=ctx.getTransform(), v=model.viewport;
  const sx=v?.sx ?? 1, sy=v?.sy ?? 1;
  const right=ctx.canvas.width/sx;
  const top=v ? (v.cy-v.clear/2)/sy : 0;
  const bottom=v ? (v.cy+v.clear/2)/sy : ctx.canvas.height/sy;
  const project=p=>({x:(a*p.x+e)/sx,y:(a*p.y+f)/sy,anchor:p});
  const visible=p=>p.x>=0 && p.x<=right && p.y>=top && p.y<=bottom;
  const map=model.activeMap, busy=[], labels=[];
  function avoid(p,r) {
    if (p) busy.push({...project(p),rx:r*a/sx+1,ry:r*a/sy+1});
  }
  avoid(model.anchors.market,6);
  avoid(map.dock,7);
  for (const g of map.gates) avoid(g,8);
  const rows=model.wards.map(w=>({
    id:w.id, focus:w.id===model.focusWardId,
    spots:candidates(w,model.buildable.byWard[w.id].pieces).map(project).filter(visible)
  })).filter(r=>r.spots.length);
  rows.sort((x,y)=>Number(y.focus)-Number(x.focus) ||
    x.spots[0].anchor.room-y.spots[0].anchor.room || (x.id<y.id ? -1 : 1));

  ctx.save();
  try {
    ctx.setTransform(sx,0,0,sy,0,0);
    ctx.textAlign="center";
    ctx.textBaseline="middle";
    ctx.lineJoin="round";
    function fit(row,size,spots,leader=false) {
      ctx.font=font(size);
      const width=Math.min(ctx.measureText(row.id).width,(size<=9 ? 2.95 : 3.55)*size);
      for (const p of spots) {
        const box={...p,rx:width/2+1.5,ry:size/2+1};
        if (p.x-box.rx<0 || p.x+box.rx>right || p.y-box.ry<top ||
            p.y+box.ry>bottom || busy.some(b=>overlaps(box,b))) continue;
        busy.push(box);
        labels.push({...box,id:row.id,focus:row.focus,size,width,leader});
        return true;
      }
      return false;
    }
    // Give a crowded ward another turn before using an offset.
    const obstacles=busy.length;
    function arrange(order) {
      busy.length=obstacles;
      labels.length=0;
      const waiting=[];
      for (const row of order) {
        const room=row.spots[0].anchor.room*a/sx;
        const size=row.focus ? 12 : Math.max(9,Math.min(13,Math.round(7+room*.32)));
        if (![size,8.5,8].some(px=>fit(row,px,row.spots))) waiting.push(row);
      }
      return waiting;
    }
    let waiting=arrange(rows);
    if (waiting.length) {
      const first=labels.slice();
      const retry=arrange([...rows.filter(r=>r.focus),...waiting.filter(r=>!r.focus),
        ...rows.filter(r=>!r.focus && !waiting.includes(r))]);
      if (retry.length<waiting.length) waiting=retry;
      else {
        busy.length=obstacles;
        busy.push(...first);
        labels.splice(0,labels.length,...first);
      }
    }
    // Use a leader only after all direct placements have had a turn.
    for (const row of waiting) {
      const p=row.spots[0], options=[];
      for (let r=12;r<=180;r+=6) for (let k=0;k<24;k++) {
        const t=k*Math.PI/12;
        options.push({...p,x:p.x+r*Math.cos(t),y:p.y+r*Math.sin(t)});
      }
      fit(row,10,options,true);
    }
    for (const l of labels) if (l.leader) {
      const p=project(l.anchor);
      ctx.beginPath();
      ctx.moveTo(p.x,p.y);
      ctx.lineTo(l.x,l.y);
      ctx.strokeStyle="#24372f";
      ctx.lineWidth=1;
      ctx.stroke();
      ctx.fillStyle="#24372f";
      ctx.beginPath();
      ctx.arc(p.x,p.y,1.8,0,2*Math.PI);
      ctx.fill();
    }
    for (const l of labels) {
      ctx.font=font(l.size);
      ctx.lineWidth=l.focus ? 3.5 : 2.5;
      ctx.strokeStyle=l.focus ? "#123d40" : "#fffaf0";
      ctx.fillStyle=l.focus ? "#ffffff" : "#152d32";
      ctx.strokeText(l.id,l.x,l.y,l.width);
      ctx.fillText(l.id,l.x,l.y,l.width);
    }
  } finally {
    ctx.restore();
  }
  return labels;
}
