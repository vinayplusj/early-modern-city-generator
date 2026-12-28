// Provisional area shares for land left after the market and exclusions.
const MIXED = Object.freeze({
  commercial:11, wealthyResidential:7, ordinaryResidential:29, poorResidential:15,
  crafts:10, industrial:6, educational:4, religious:6, administrative:6, military:6
});
const EMPHASIS = {
  Mixed: {},
  "Military headquarters": { military:25, administrative:12 },
  Government: { administrative:22, wealthyResidential:14 },
  Manufacture: { crafts:30, industrial:12, ordinaryResidential:31 },
  Education: { educational:21, ordinaryResidential:33 },
  Religion: { religious:23, ordinaryResidential:32 },
  "Inland trade": { commercial:28, crafts:15 },
  "Maritime trade": { commercial:26, crafts:16, industrial:10 },
  "Perishable trade": { commercial:27, ordinaryResidential:34 },
  "Non-perishable trade": { commercial:26, industrial:17 },
  Finance: { commercial:22, administrative:13, wealthyResidential:17 }
};
export const CITY_PURPOSES = Object.freeze(Object.keys(EMPHASIS));
export const PRIMARY_WEIGHT = 2;
const uses = Object.keys(MIXED);
function shares(name) {
  if (!CITY_PURPOSES.includes(name)) throw new RangeError("Unknown city purpose "+name);
  const fixed = EMPHASIS[name];
  const free = uses.filter(u=>fixed[u] == null);
  const left = 100 - Object.values(fixed).reduce((a,b)=>a+b,0);
  const base = free.reduce((n,u)=>n+MIXED[u],0);
  return Object.fromEntries(uses.map(u=>[u,(fixed[u] ?? MIXED[u]*left/base)/100]));
}

export function cityProfile({primary="Mixed",secondary=null}={}, waterfront=true) {
  if (primary===secondary) throw new RangeError("Choose two different purposes.");
  const a=shares(primary), b=secondary===null ? null : shares(secondary);
  const demand = Object.fromEntries(uses.map(u=>[u,b ?
    (PRIMARY_WEIGHT*a[u]+b[u])/(PRIMARY_WEIGHT+1) : a[u]]));
  const total = Object.values(demand).reduce((sum,n)=>sum+n,0);
  if (Math.abs(total-1)>1e-10 || !uses.every(u=>demand[u]>0 && demand[u]<1)) {
    throw Error("Invalid demand shares");
  }
  const warning = !waterfront && [primary,secondary].includes("Maritime trade")
    ? "Maritime trade has no reachable waterfront." : null;
  return {primary,secondary,weights:b?[PRIMARY_WEIGHT,1]:[1,0],demand,warning};
}
