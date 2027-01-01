import {convexHull} from "../../geom/hull.js";

// Provisional design values in model units. Keep them independent of zoom.
// Allow up to four typical blocks by area or four typical sides in span.
function limits(minWidth,typicalSide) {
  return Object.freeze({minWidth,maxSpan:4*typicalSide,
    minArea:minWidth**2,maxArea:4*typicalSide**2});
}

const byUse={
  poorResidential:     limits(7,23),
  commercial:          limits(8,23),
  crafts:              limits(9,23),
  market:              limits(8,29),
  ordinaryResidential: limits(9,29),
  religious:           limits(10,29),
  wealthyResidential:  limits(12,29),
  administrative:      limits(12,29),
  military:            limits(10,36),
  educational:         limits(12,36),
  industrial:          limits(14,36)
};

export function blockLimits(use) {
  if (!Object.hasOwn(byUse,use)) throw Error("[blocks] Unknown urban use "+use);
  return byUse[use];
}

// Width is the least distance between parallel lines enclosing the hull.
// Span is the greatest distance between two vertices. Both ignore rotation.
// The caller supplies net polygon area including the deductions for holes.
export function blockSize(polygon,area,rule) {
  const hull=convexHull(polygon.outer);
  let width=Infinity, span2=0;
  for (let i=0;i<hull.length;i++) {
    const a=hull[i], b=hull[(i+1)%hull.length];
    const dx=b.x-a.x, dy=b.y-a.y, length=Math.hypot(dx,dy);
    if (!length) continue;
    let far=0;
    for (const p of hull) {
      const x=p.x-a.x, y=p.y-a.y;
      far=Math.max(far,Math.abs(dx*y-dy*x));
      span2=Math.max(span2,x*x+y*y);
    }
    width=Math.min(width,far/length);
  }
  const span=Math.sqrt(span2);
  if (![width,span,area].every(v=>Number.isFinite(v) && v>0))
    throw Error("[blocks] Invalid cell dimensions");

  const reasons=[];
  if (width<rule.minWidth-1e-5) reasons.push("narrow");
  if (span>rule.maxSpan+1e-5) reasons.push("long");
  if (area<rule.minArea-.001) reasons.push("small");
  if (area>rule.maxArea+.001) reasons.push("large");
  return {width,span,reasons};
}
