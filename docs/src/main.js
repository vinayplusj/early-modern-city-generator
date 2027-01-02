import { BIOME_NAMES } from "./model/biomes/regions.js";
import {createCitySession} from "./model/city_session.js";
import { MODEL_SPACE } from "./model/generate.js";
import {COAST_SHAPES} from "./model/terrain/coast_shapes.js";
import { CITY_PURPOSES } from "./model/wards/city_profile.js";
import {createMapView} from "./view/map_view.js";
import { BIOME_COLOURS } from "./render/stages/biomes.js";
import {STREET_COLOURS,FIELD_COLOURS,WARD_KEY,wardKey,pieceKey,interiorView,wardSwatch} from "./render/stages/natural_map.js";

if (window.__EMCG_BOOTED__) {
  console.warn("main.js loaded twice");
  // Prevent duplicate listeners and double rendering loops.
  throw new Error("main.js loaded twice");
}
window.__EMCG_BOOTED__ = 1;

console.log("BOOT COUNT", window.__EMCG_BOOTED__);
const canvas = document.getElementById("c");
const controls = document.getElementById("controls");
const legend = document.getElementById("biomeLegend");

const mapView = createMapView(canvas, controls, legend, MODEL_SPACE);

// Both panels sit outside the measured height of the map controls.
const switches=[...controls.querySelectorAll("button[aria-controls]")];
function selectPanel(active) {
  for (const button of switches) {
    const open=button===active;
    const panel=document.getElementById(button.getAttribute("aria-controls"));
    button.setAttribute("aria-expanded",String(open));
    panel.hidden=!open;
  }
}
for (const button of switches) {
  button.addEventListener("click",()=>{
    selectPanel(button.getAttribute("aria-expanded")==="true" ? null : button);
  });
}
controls.addEventListener("keydown",event=>{
  if (event.key!=="Escape") return;
  const active=switches.find(b=>b.getAttribute("aria-expanded")==="true");
  if (active) {
    selectPanel(null);
    active.focus();
  }
});
document.addEventListener("pointerdown",event=>{
  if (!controls.contains(event.target)) selectPanel(null);
});

function computeBastionTargetN({ density }) {
  const w = MODEL_SPACE.width;
  const h = MODEL_SPACE.height;

  // Generation dimensions are canonical model-space dimensions,
  // never browser or canvas dimensions.
  const baseR = Math.min(w, h) * 0.33;

  const approxCurtainLen = 2 * Math.PI * baseR;
  const baseSpacing = Math.max(60, baseR * 0.75);

  let N0 = Math.round(approxCurtainLen / baseSpacing);

  let mult = 1.0;
  if (density === "low") mult = 0.75;
  else if (density === "high") mult = 1.25;

  let N = Math.round(N0 * mult);

  N = Math.max(5, Math.min(14, N));
  return N;
}

const coastShape=document.getElementById("coastShape");
const coastView=document.getElementById("coastView");
coastShape.replaceChildren(...Object.entries(COAST_SHAPES).map(([value,label])=>{
  const option=document.createElement("option");
  option.value=value;
  option.textContent=label;
  return option;
}));
coastShape.value="open";
let overview=false;

function setOverview(on) {
  overview=on;
  coastView.setAttribute("aria-pressed",String(on));
  coastView.textContent=on ? "Show city" : "Show coast";
}

const biomeBoxes=["biome","biome2","biome3"].map(id=>document.getElementById(id));
for (const [i,box] of biomeBoxes.entries()) {
  const choices=Object.entries(BIOME_NAMES);
  if (i>0) choices.unshift(["","None"]);
  box.replaceChildren(...choices.map(([value,label])=>{
    const option=document.createElement("option");
    option.value=value;
    option.textContent=label;
    return option;
  }));
}
function showBiomes(value) {
  const list=Array.isArray(value) ? value : [value];
  for (const [i,box] of biomeBoxes.entries()) {
    box.value=list[i] ?? "";
    box.disabled=i>0 && !list[i-1];
    for (const option of box.options) {
      option.disabled=option.value!==box.value && list.includes(option.value);
    }
  }
}
function readBiomes() {
  const list=biomeBoxes.map(box=>box.value).filter(Boolean);
  return list.length===1 ? list[0] : list;
}
showBiomes("broadleaf_forest");

function getInputs() {
  const water = String(
    document.getElementById("water").value || "none"
  );

  const bastionDensity = String(
    document.getElementById("bastionDensity").value || "medium"
  );

  const gateDensity = String(
    document.getElementById("gateDensity").value || "medium"
  );

  return {
    seed: Number(document.getElementById("seed").value) || 1331,
    bastionDensity,
    gateDensity,

    site: {
      profile: readProfile(),
      water, coastShape:coastShape.value,
      biome: readBiomes(),
      bridges: ["river", "river_mouth", "confluence"].includes(water),
    },
  };
}

function syncWaterControls() {
  const water = String(document.getElementById("water").value || "none");
  const coastal=water==="coast" || water==="river_mouth";
  coastShape.disabled=!coastal;
  coastView.hidden=!coastal;
  if (!coastal) {
    coastShape.value="open";
  }
}

const loadCity=createCitySession();
let model = null;

const primaryPurpose=document.getElementById("primaryPurpose");
const secondaryPurpose=document.getElementById("secondaryPurpose");
function fillPurposes(select,values) {
  select.replaceChildren(...values.map(value=>{
    const option=document.createElement("option");
    option.value=value;
    option.textContent=value || "None";
    return option;
  }));
}
fillPurposes(primaryPurpose,CITY_PURPOSES);
fillPurposes(secondaryPurpose,["",...CITY_PURPOSES]);
function readProfile() {
  const primary=primaryPurpose.value;
  if (secondaryPurpose.value===primary) secondaryPurpose.value="";
  for (const option of secondaryPurpose.options) option.disabled=option.value===primary;
  return {primary,secondary:secondaryPurpose.value || null};
}
function changeProfile() {
  const profile=readProfile();
  if (!model) return;
  model=loadCity.update({profile});
  displayModel();
}
function showProfile() {
  const {market,cityProfile:profile}=model;
  const notice=market.point ? "The market is in "+market.wardId+"." : market.reason;
  const weight=profile.secondary ? " The demand ratio is "+profile.weights.join(" to ")+"." : "";
  const status=document.getElementById("marketStatus");
  status.toggleAttribute("data-empty",!market.point);
  status.textContent=notice+weight+(profile.warning ? " "+profile.warning : "");
  const {rows,budget,marketArea,reserveArea}=model.wardAllocation;
  document.getElementById("routeStatus").textContent=model.activeMap.ruralStyle.warning ?? "";
  const list=document.getElementById("demandShares");
  const summary=document.createElement("strong");
  summary.textContent="Square model units. Available for demand "+units(budget)+
    ". Market "+units(marketArea)+". Fortworks reserve "+units(reserveArea)+".";
  const {audit}=model.wardLand.outworks;
  summary.textContent+=" Within the reserve, works cover "+units(audit.existing+audit.added)+
    ", other exclusions cover "+units(audit.other)+
    " and "+units(audit.remaining)+" remains open.";
  const {island,totalArea}=model.activeMap.agriculture;
  if (island) {
    const pct=a=>(100*a/island.dryArea).toFixed(2)+"%";
    summary.textContent+=" Dry island land covers "+units(island.dryArea)+
      " square model units. The city occupies "+pct(island.cityArea)+
      ", farmland "+pct(totalArea)+" and access roads "+pct(island.accessArea)+".";
  }
  list.replaceChildren(summary,...rows.map(r=>{
    const row=document.createElement("span");
    row.textContent=WARD_KEY[r.use][0]+" · "+(100*r.share).toFixed(1)+
      "% · Target "+units(r.target)+" · Assigned "+units(r.assigned)+
      " · Difference "+units(r.difference)+" · Shortfall "+units(r.shortfall)+". "+r.reason;
    return row;
  }));
}

const units=n=>n.toLocaleString("en-CA",{maximumFractionDigits:1});
const wardView=document.getElementById("wardView");
const wardPick=document.getElementById("wardPick");
function showSizes() {
  const output=document.getElementById("sizeStatus");
  if (wardView.value==="blocks") {
    const {totals:t,rejected,topology}=model.blockPlan;
    const {pathIds,paths,sharedJunctions}=model.acceptedGraph;
    const {boundedCount,cellCount,blockPairs}=topology.audit;
    output.textContent=pathIds.length+" accepted paths and "+rejected.length+" declined. "+
      "Accepted waterfront cuts "+pathIds.filter(id=>paths[id].kind==="cross").length+
      ". Shared ward junctions "+sharedJunctions.length+". "+
      boundedCount+" bounded street faces, "+cellCount+" land cells and "+
      blockPairs+" neighbouring block pairs. "+
      "Added streets use "+units(t.addedArea)+" square units. "+
      t.blockCount+" block candidates, "+t.reviewCount+" for review and "+
      t.pendingCount+" needing access. Newly connected pieces "+t.connectedPieces+". "+
      "Select a ward to inspect its frontage and block limits.";
    return;
  }
  if (wardView.value==="streets") {
    const {pathCount,junctionCount,linkedCount}=model.streetPlan.audit;
    const pending=model.buildable.audit.pieceCount-model.buildable.audit.servedCount;
    output.textContent=pathCount+" proposed paths with "+junctionCount+" junctions. "+
      "Proposed junctions shared by wards "+model.streetPlan.sharedJunctions.length+". "+
      linkedCount+" of "+pending+" pieces needing access have a proposed link. "+
      "Select a ward to inspect its junctions. Colours show access before the cuts.";
    return;
  }
  if (wardView.value==="buildable") {
    const {totals:t,audit:a}=model.buildable;
    output.textContent="Net interior "+units(t.netArea)+" square units. "+
      units(t.servedArea)+" served and "+units(t.pendingArea)+" needing access. "+
      a.servedCount+" of "+a.pieceCount+" pieces have frontage. "+
      (a.clearedWardIds.length ? "No interior remains in "+a.clearedWardIds.join(", ")+". " : "")+
      "Select a ward to highlight its measured frontage.";
    return;
  }
  if (wardView.value!=="size") { output.textContent=""; return; }
  const s=model.wardSizes;
  const text=s.bandSize
    ? "Median dry areas in square units. Nearest "+s.bandSize+" wards, "+units(s.nearMedian)+
      ". Farthest "+s.bandSize+" wards, "+units(s.farMedian)+
      ". Far to near ratio "+s.ratio.toFixed(2)+"."
    : "At least three outer wards on the fortress landmass are needed.";
  const t=model.activeMap.newTown;
  const method={roadRiver:"spans a primary road and the river",river:"spans the river",
    nearRoad:"stays on the near bank and spans a primary road",
    nearBank:"stays on the near bank",road:"spans a primary road",none:"is unassigned"};
  output.textContent=text+" Fortress landmass, "+s.home.length+
    " outer wards. Other landmasses, "+s.detached.length+
    ". Split fragments across all landmasses, "+s.fragments.length+
    ". New Town "+method[t.kind]+". Wards "+t.wardIds.join(", ")+
    (t.nearWardId==null ? "" : ". Near landing outer:"+t.nearWardId)+
    (t.spansRiver ? ". Far landing outer:"+t.farWardId : "")+".";
}
function showMouth() {
  const output=document.getElementById("mouthStatus");
  const report=model.mouthLand;
  output.hidden=!report;
  output.textContent="";
  if (!report) return;
  const {angles:a,banks,areas,assignments,notes}=report;
  const parts=["River mouth"];
  if (a) {
    parts.push("Opposite "+a.opposite.toFixed(2)+"°");
    for (const side of ["left","right"]) {
      const id=banks[side]?.wardId ?? "no ward";
      parts.push(side+" "+a[side].angle.toFixed(2)+"° ("+id+")");
    }
  }
  for (const key of ["delta","beach"]) {
    const ids=Object.keys(assignments).filter(id=>assignments[id]===key);
    if (ids.length) parts.push(WARD_KEY[key][0]+" in "+ids.join(" and ")+
      ", "+units(areas[key])+" square units");
  }
  if (!Object.keys(assignments).length) parts.push("No mouth land reserved");
  output.textContent=[parts.join(" · ")+".",...notes].join(" ");
}

function blockChecks(r) {
  const {minWidth,maxSpan,minArea,maxArea}=r.limits;
  // Keep a borderline measurement distinct from its limit.
  const show=(n,limit)=>Math.abs(n-limit)<.05
    ? n.toLocaleString("en-CA",{maximumFractionDigits:5}) : units(n);
  const lines=["Minimum width "+units(minWidth),"Maximum span "+units(maxSpan),
    "Area range "+units(minArea)+" to "+units(maxArea)+" square units"];
  for (const c of r.cells) {
    if (c.status!=="review") continue;
    const {width,span,reasons}=c.size;
    const text={
      narrow:"width "+show(width,minWidth)+" below minimum",
      long:"span "+show(span,maxSpan)+" above maximum",
      small:"area "+show(c.area,minArea)+" below minimum",
      large:"area "+show(c.area,maxArea)+" above maximum",
      noFit:"no clear fit at the sampled points"
    };
    lines.push(c.id+" ("+reasons.map(key=>text[key]).join(", ")+")");
  }
  return lines;
}

function blockDetails(w,source) {
  if (!source.pieces.length)
    return w.eligibleArea>0 ? ["No interior remains after clearance."] : [];
  const b=model.blockPlan, r=b.byWard[w.id], plan=model.streetPlan;
  const rejected=b.rejected.filter(item=>plan.paths[item.pathId].wardId===w.id);
  const length=r.cells.reduce((n,c)=>n+c.frontage.reduce((s,f)=>s+f.length,0),0);
  const links=plan.byWard[w.id].filter(p=>p.linkId!=null && b.pathIds.includes(p.linkId));
  return ["Starting interior "+units(source.netArea),
    "Accepted paths "+r.pathIds.length,"Declined paths "+rejected.length,
    ...b.sharedJunctions.filter(j=>j.wardIds.includes(w.id)).map(j=>
      "Shared junction "+j.nodeId+" with "+j.wardIds.find(id=>id!==w.id)),
    "Added street area "+units(r.addedArea),
    "Block candidates "+r.blockCount+" ("+units(r.blockArea)+" square units)",
    "For review "+r.reviewCount+" ("+units(r.reviewArea)+" square units)",
    "Area needing access "+units(r.pendingArea),
    "Measured frontage "+units(length),
    ...r.cells.filter(c=>c.status==="block").map(c=>{
      const faces=b.topology.faces;
      const ids=faces[c.id].neighbourIds.filter(id=>faces[id].status==="block");
      return "Block "+c.id+" faces "+(ids.length ? ids.join(", ") : "no other block");
    }),
    ...blockChecks(r),
    ...links.map(p=>"Access link through "+plan.paths[p.linkId].wardId+
      (p.via ? " and existing streets" : "")),
    "Newly connected pieces "+r.connectedPieces];
}

function inspectWard() {
  const w=model.wardFacts[wardPick.value];
  const text=document.getElementById("wardStatus");
  if (!w) { text.textContent=""; return; }
  const size=model.wardSizes.byId[w.id];
  const graph = model.mesh.streetGraph;
  const ids = new Set(w.faceIds.flatMap(face => graph.byFace[face]));
  const length = [...ids].reduce((s, id) => {
    const e = graph.edges[id];
    return s + (e.role === "secondary" ? e.length : 0);
  }, 0);
  const r = model.buildable.byWard[w.id];
  const interior = w.eligibleArea>0 ? [
    ...(!r.pieces.length ? ["No interior remains after clearance."] : []),
    "Secondary street area "+units(r.streetArea),
    "Extra bank setback area "+units(r.bankArea),
    "Net interior "+units(r.netArea),
    "Served area "+units(r.servedArea),
    "Area needing access "+units(r.pendingArea),
    "Primary frontage "+units(r.primaryFrontage),
    "Secondary frontage "+units(r.secondaryFrontage)
  ] : [];
  const detail=size ? [WARD_KEY[size.band][0],"Distance to wall "+units(size.distance),
    ...(size.fragment ? ["Split fragment"] : [])] : [];
  const lines=wardView.value==="streets" ? model.streetPlan.byWard[w.id].map(r=>{
    if (!r.pattern) return r.linkId==null ? "No safe access link found" :
      "Proposed access via "+model.streetPlan.paths[r.linkId].wardId+
      (r.via ? " and existing secondary streets" : "");
    const links=r.pathIds.map(i=>model.streetPlan.paths[i]).filter(p=>p.target);
    const count=r.pathIds.length-links.length;
    const pattern=r.pattern.kind+" · "+count+" proposed paths";
    return [pattern,...links.map(p=>"Proposed link to "+p.target.wardId)].join(" · ");
  }) : [];
  const position=w.reserved ? "fortworks" : w.wallClass;
  text.textContent=[w.id,WARD_KEY[w.role][0],WARD_KEY[position][0],...detail,
    w.specialTerrain ? WARD_KEY[w.specialTerrain][0]+" · Net area "+units(w.terrainArea)
      : w.urbanUse ? WARD_KEY[w.urbanUse][0] : "No urban use",
    "Dry "+units(w.dryArea),"Eligible "+units(w.eligibleArea),
    "Excluded "+units(w.excludedArea),
    ...(w.reserved ? ["Works area "+units(w.existingWorkArea+w.outworkArea),
      "Open defence reserve "+units(w.openArea)] : []),
    "Primary boundary length "+units(w.streetFrontage),
    "Secondary boundary length "+units(length),
    ...(wardView.value==="blocks" ? blockDetails(w,r) : interior),
    ...lines,"Water frontage "+units(w.waterFrontage),
    ...(w.reserved ? [] : [w.useReason])].join(" · ");
}

wardView.addEventListener("change",()=>{ if (model) displayModel(); });
wardPick.addEventListener("change",()=>{
  if (!model) return;
  if (wardView.value==="buildable" || wardView.value==="blocks") displayModel();
  else { inspectWard(); renderCurrentModel(); }
});

primaryPurpose.addEventListener("change",changeProfile);
secondaryPurpose.addEventListener("change",changeProfile);

function renderCurrentModel() {
  if (!model) return;
  mapView.show({...model, wardView: wardView.value, focusWardId: wardPick.value}, overview);
}

function updateBiomeLegend(layer, counts) {
  function swatch(label, colour) {
    const item = document.createElement("span");
    item.style.setProperty("--swatch", colour);
    item.textContent = label;
    return item;
  }

  const dry=layer.regions.reduce((n,r)=>n+r.area,0);
  const biomes=layer.regions.map(({kind,area})=>
    swatch(BIOME_NAMES[kind]+" "+(100*area/dry).toFixed(1)+"%",BIOME_COLOURS[kind])
  );
  const labels = { cropland: "Cropland", pasture: "Pasture", orchard: "Orchards" };
  const farms = Object.entries(labels).map(([use, label]) => {
    const present = (counts?.[use] ?? 0) > 0;
    const item = swatch(present ? label : label + " (none)", FIELD_COLOURS[use]);
    item.className = "farm";
    return item;
  });
  const keys=new Set(model.wards.map(w=>wardKey(w,wardView.value,model.wardSizes)));
  if (wardView.value==="blocks") {
    for (const r of Object.values(model.blockPlan.byWard))
      for (const c of r.cells) keys.add(c.status);
    if (model.blockPlan.pathIds.length) keys.add("carved");
    if (model.blockPlan.byWard[wardPick.value]?.cells.some(c=>c.frontage.length))
      keys.add("kerb");
  } else if (interiorView(wardView.value)) {
    for (const r of Object.values(model.buildable.byWard))
      for (const p of r.pieces) keys.add(pieceKey(p));
    if (wardView.value==="buildable" && model.buildable.byWard[wardPick.value]?.servedArea>0)
      keys.add("kerb");
  }
  if ((wardView.value==="use" || interiorView(wardView.value)) && model.wards.some(w=>
      (w.urbanUse && w.excludedArea>1e-5) ||
      (w.specialTerrain && w.dryArea-w.terrainArea>1e-5))) keys.add("excluded");
  if (model.wards.some(w=>w.openArea>0)) keys.add("open");
  keys.add("fortworks");
  if (model.activeMap.dock) keys.add("dock");
  if (model.wards.some(w=>w.newTown)) keys.add("outline");
  const districts=Object.keys(WARD_KEY).filter(k=>keys.has(k)).map(k=>{
    const item=swatch(...wardSwatch(k,layer));
    item.className="district "+k;
    return item;
  });
  const roads = [
    swatch("Primary road", STREET_COLOURS.primary),
    swatch("Secondary road", STREET_COLOURS.secondary),
    swatch("Country road", STREET_COLOURS.country)
  ];
  if (wardView.value==="streets") {
    if (model.streetPlan.paths.some(p=>p.kind!=="access"))
      roads.push(swatch("Proposed street",STREET_COLOURS.proposal));
    if (model.streetPlan.audit.linkCount)
      roads.push(swatch("Proposed access link",STREET_COLOURS.link));
  }
  legend.replaceChildren(...roads, ...districts, ...biomes, ...farms);
}

function regenerate() {
  syncWaterControls();

  const {
    seed,
    bastionDensity,
    gateDensity,
    site,
  } = getInputs();

  const bastions = computeBastionTargetN({
    density: bastionDensity,
  });

  console.log("REGEN", {
    seed,
    bastionDensity,
    bastions,
    modelSpace: MODEL_SPACE,
  });

  try {
    const next=loadCity(seed,bastionDensity,bastions,0,gateDensity,site);
    if (next===model && !wardPick.value && !document.getElementById("bridgeStatus").textContent) {
      document.getElementById("routeStatus").textContent=model.activeMap.ruralStyle.warning ?? "";
      return;
    }
    model=next;
    if (coastView.hidden) setOverview(false);
  } catch (error) {
    console.error(error);
    if (model) {
      document.getElementById("water").value=model.site.water;
      coastShape.value=model.site.coastShape ?? "open";
      syncWaterControls();
    }
    document.getElementById("bridgeStatus").textContent =
      "City generation failed. "+(model?"Previous map retained. ":"")+error.message;
    return;
  }
  fillPurposes(wardPick,["",...model.wards.map(w=>w.id)]);
  wardPick.value="";
  const warnings = [];
  for (const { wardId, anchor } of model.wardAudit.conflicts) {
    warnings.push("Layout conflict. The " + anchor + " is in " + wardId +
      ". This ward remains reserved for Fortworks.");
  }  
  if (model.growth?.status==="fallback") warnings.push("Growth retained the original city: "+model.growth.reason+".");
  const { newTown, audit } = model.activeMap;
  if (newTown.status !== "classified") {
    warnings.push("No connected New Town met the frontage rules on the tested sites and routes.");
  }
  const { blockedExitIds, shortExitIds } = audit;
  if (blockedExitIds.length) {
    warnings.push("No safe exterior road at gate " + blockedExitIds.join(", ") + ".");
  }
  if (shortExitIds.length) {
    warnings.push("Exterior road ends within farmland at gate " + shortExitIds.join(", ") + ".");
  }
  document.getElementById("bridgeStatus").textContent = warnings.join(" ");
  displayModel();
}

function displayModel() {
  showBiomes(model.site.biome);
  showProfile();
  showSizes();
  showMouth();
  inspectWard();
  const geography = model.activeMap;
  updateBiomeLegend(geography.biomes, geography.agriculture.areas);
  window.model = model;
  renderCurrentModel();
}

// Wire events ONCE
document.getElementById("regen").addEventListener("click", regenerate);
document.getElementById("seed").addEventListener("change", regenerate);
document.getElementById("bastionDensity").addEventListener("change", () => {
  regenerate();
});
document.getElementById("gateDensity")
  .addEventListener("change", regenerate);

document.getElementById("water").addEventListener("change", regenerate);
coastShape.addEventListener("change",regenerate);
coastView.addEventListener("click",()=>{
  if (!model || coastView.hidden) return;
  setOverview(!overview);
  renderCurrentModel();
});
for (const box of biomeBoxes) box.addEventListener("change",()=>{
  if (!model) return;
  try {
    model=loadCity.update({biome:readBiomes()});
  } catch (error) {
    showBiomes(model.site.biome);
    document.getElementById("routeStatus").textContent="Biome unchanged. "+error.message;
    console.error(error);
    return;
  }
  displayModel();
});

// Initial render
regenerate();
