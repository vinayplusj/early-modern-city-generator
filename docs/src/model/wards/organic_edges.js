const mix = (a,b,t) => ({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
const length = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
function chordDistance(p,a,b) {
  const dx=b.x-a.x,dy=b.y-a.y,L=length(a,b);
  if (!L) return length(p,a);
  return Math.abs(dx*(p.y-a.y)-dy*(p.x-a.x))/L;
}
export function sampleOrganicEdge(a,b,h1,h2,{error=.25,step=3}={}) {
  const L=length(a,b);
  if (!L || ![L,h1,h2,error,step].every(Number.isFinite) ||
      error<=0 || step<=0) throw new Error("Invalid organic edge");
  if (h1===0 && h2===0) return {controls:null,points:[a,b],length:L};
  const nx=-(b.y-a.y)/L,ny=(b.x-a.x)/L;
  const offset=(p,h)=>({x:p.x+nx*h,y:p.y+ny*h});
  const c1=offset(mix(a,b,1/3),h1);
  const c2=offset(mix(a,b,2/3),h2);
  const points=[a];
  function subdivide(p,q,r,s,depth) {
    const flat=Math.max(chordDistance(q,p,s),chordDistance(r,p,s));
    if (flat<=error && length(p,s)<=step) {
      points.push(s);
      return;
    }
    if (depth>=24) throw new Error("Curve subdivision exceeded limit");
    const pq=mix(p,q,.5),qr=mix(q,r,.5),rs=mix(r,s,.5);
    const pqr=mix(pq,qr,.5),qrs=mix(qr,rs,.5);
    const m=mix(pqr,qrs,.5);
    subdivide(p,pq,pqr,m,depth+1);
    subdivide(m,qrs,rs,s,depth+1);
  }
  subdivide(a,c1,c2,b,0);
  return {
    controls:[c1,c2],points,
    length:points.slice(1).reduce((sum,p,i)=>sum+length(points[i],p),0)
  };
}
