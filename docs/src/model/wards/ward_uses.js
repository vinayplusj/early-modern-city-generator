// Assign each eligible ward as a unit. The market has its own budget.
const byId = (a,b) => a.id<b.id ? -1 : a.id>b.id ? 1 : 0;
const near = d => d==null ? 0 : 1/(1+d/100);
const sum = (items,key) => items.reduce((n,w)=>n+w[key],0);

export function permitted(w,use) {
  if (!(w.eligibleArea>0) || w.reserved || w.reservationReason) return false;
  if (use==="industrial") return w.wallClass==="extramural";
  if (use==="military") return [w.travel.gate,w.travel.citadel].some(d=>d!=null && d<=120);
  return true;
}

function suitability(w,use,placed,profile,largest) {
  const t=w.travel, water=Number(w.waterFrontage>0), centre=near(t.plaza);
  const road=Math.min(1,w.streetFrontage/100), size=w.eligibleArea/largest;
  const gate=near(t.gate), trade=near(t.market)+Number(w.marketNeighbour);
  const harbour=near(t.dock)+water, junction=gate+near(t.bridge);
  const neighbours=Object.keys(w.neighbours).map(id=>placed.get(id));
  const quiet=neighbours.includes("industrial") ? 0 : 1;
  const weights={
    commercial: trade+junction+road,
    wealthyResidential: centre+quiet+near(t.market),
    ordinaryResidential: road+near(t.exit)+Number(w.newTown),
    poorResidential: road+near(t.market)+gate,
    crafts: size+road+water+Number(neighbours.includes("commercial")),
    industrial: size+harbour+road,
    educational: 2*centre+quiet,
    religious: centre+gate+road,
    administrative: 2*centre+gate,
    military: gate+near(t.citadel)+road
  };
  let score=weights[use];
  if (["commercial","crafts","industrial"].includes(use)) {
    const bonus=name=>({
      "Maritime trade":harbour, "Inland trade":junction,
      "Perishable trade":near(t.exit)+near(t.market),
      "Non-perishable trade":size+near(t.dock), Manufacture:size+water
    })[name] ?? 0;
    score+=bonus(profile.primary)+.5*bonus(profile.secondary);
  }
  return score;
}

export function assignWardUses(land,market,profile) {
  const records=land.records;
  const sites=records.filter(w=>w.eligibleArea>0 && w.id!==market.wardId).sort(byId);
  const budget=sum(sites,"eligibleArea"), largest=Math.max(1,...sites.map(w=>w.eligibleArea));
  const placed=new Map(), why=new Map();
  if (market.wardId) {
    placed.set(market.wardId,"market");
    why.set(market.wardId,"The selected market has a clear walk to the plaza.");
  }
  const rows=Object.entries(profile.demand).map(([use,share])=>({
    use,share,target:share*budget,assigned:0,
    candidates:sites.filter(w=>permitted(w,use)).length
  }));
  function merit(w,row) {
    const a=w.eligibleArea, need=row.target-row.assigned;
    // Reduction in squared area error, with a smaller siting preference.
    const fit=(2*need-a)/largest;
    return fit+.16*suitability(w,row.use,placed,profile,largest);
  }
  function give(w,row) {
    placed.set(w.id,row.use);
    why.set(w.id,"The remaining target was "+Math.round(row.target-row.assigned)+
      " square units. The ward qualified on available land and location.");
    row.assigned+=w.eligibleArea;
  }
  // Give scarce choices a first pass when a whole ward improves the fit.
  const scarce=rows.filter(r=>r.candidates>0 && r.candidates<sites.length)
    .sort((a,b)=>a.candidates-b.candidates || b.target-a.target);
  for (const r of scarce) {
    const candidates=sites.filter(w=>!placed.has(w.id) && permitted(w,r.use) &&
      w.eligibleArea<2*r.target);
    candidates.sort((a,b)=>merit(b,r)-merit(a,r) || byId(a,b));
    if (candidates.length) give(candidates[0],r);
  }
  for (const w of sites.sort((a,b)=>b.eligibleArea-a.eligibleArea || byId(a,b))) {
    if (placed.has(w.id)) continue;
    const options=rows.filter(r=>permitted(w,r.use));
    options.sort((a,b)=>merit(w,b)-merit(w,a) || a.use.localeCompare(b.use,"en"));
    if (!options.length) throw Error("Unassigned eligible ward "+w.id);
    give(w,options[0]);
  }
  const wards=records.map(w=>({...w,urbanUse:placed.get(w.id) ?? null,
    useReason:w.reservationReason ?? why.get(w.id)}));
  for (const row of rows) {
    row.difference=row.assigned-row.target;
    row.shortfall=Math.max(0,-row.difference);
    row.reason=!budget ? "No area remains for demand."
      : !row.candidates ? "No ward meets the location rule."
      : Math.abs(row.difference)<1e-6 ? "Target met."
      : row.shortfall ? "Whole wards and competing uses limit the allocation."
      : "A whole ward exceeds the target.";
  }
  const allocation={rows,budget,dryArea:sum(wards,"dryArea"),
    excludedArea:sum(wards,"excludedArea"),reserveArea:sum(wards,"reservedArea"),
    marketArea:wards.find(w=>w.id===market.wardId)?.eligibleArea ?? 0,
    reservations:wards.filter(w=>w.reservationReason).map(w=>({
      id:w.id,area:w.dryArea,reason:w.reservationReason
    }))};
  return {wards,allocation};
}
