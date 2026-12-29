// Measure the finished wards once. A bridge does not merge dry components.
import {pointSegmentDistance} from "../../geom/poly.js";

function median(rows) {
  if (!rows.length) return null;
  const areas=rows.map(r=>r.area).sort((a,b)=>a-b);
  const i=Math.floor(areas.length/2);
  return areas.length%2 ? areas[i] : (areas[i-1]+areas[i])/2;
}

export function measureWardSizes(model) {
  const {wall,split,wardFacts}=model;
  const homeComponentId=split.landPartitionAudit.homeComponentId;
  if (!Number.isInteger(homeComponentId) || wall.length<3) {
    throw Error("Missing home component or fortress wall");
  }
  const segments=wall.map((a,i)=>[a,wall[(i+1)%wall.length]]);
  const home=[], detached=[], fragments=[], byId={};
  for (const w of split.naturalPartition.wards) {
    const id="outer:"+w.id, area=wardFacts[id]?.dryArea;
    if (!(area>0) || !Number.isFinite(area) || byId[id]) throw Error("Check "+id);
    let distance=Infinity;
    for (const [a,b] of segments) {
      distance=Math.min(distance,pointSegmentDistance(w.site,a,b));
    }
    if (!Number.isFinite(distance)) throw Error("Invalid wall distance for "+id);
    const fragment=w.sourceSite.x!==w.site.x || w.sourceSite.y!==w.site.y;
    const row={id,area,distance,componentId:w.componentId,fragment,band:"detached"};
    byId[id]=row;
    if (fragment) fragments.push(id);
    if (w.componentId===homeComponentId) home.push(row);
    else detached.push(row);
  }
  home.sort((a,b)=>a.distance-b.distance || (a.id<b.id ? -1 : a.id>b.id ? 1 : 0));
  const bandSize=Math.floor(home.length/3);
  const near=home.slice(0,bandSize);
  const far=home.slice(home.length-bandSize);
  for (const r of home) r.band="middle";
  for (const r of near) r.band="near";
  for (const r of far) r.band="far";
  const nearMedian=median(near), farMedian=median(far);
  return {homeComponentId,byId,home,detached,fragments,bandSize,
    nearMedian,farMedian,ratio:bandSize ? farMedian/nearMedian : null};
}
