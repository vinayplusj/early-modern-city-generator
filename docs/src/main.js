import { BIOME_NAMES } from "./model/biomes/regions.js";
import {createCitySession} from "./model/city_session.js";
import { MODEL_SPACE } from "./model/generate.js";
import {COAST_SHAPES} from "./model/terrain/coast_shapes.js";
import {worldFrame} from "./model/terrain/world_water.js";
import { CITY_PURPOSES } from "./model/wards/city_profile.js";
import { render } from "./render/render.js";
import { BIOME_COLOURS } from "./render/stages/biomes.js";
import { FIELD_COLOURS, WARD_KEY, wardKey } from "./render/stages/natural_map.js";

if (window.__EMCG_BOOTED__) {
  console.warn("main.js loaded twice");
  // Prevent duplicate listeners and double rendering loops.
  throw new Error("main.js loaded twice");
}
window.__EMCG_BOOTED__ = 1;

console.log("BOOT COUNT", window.__EMCG_BOOTED__);
const canvas = document.getElementById("c");
const ctx = canvas.getContext("2d");
const controls = document.getElementById("controls");
const legend = document.getElementById("biomeLegend");

function resizeCanvasToDevicePixels() {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;

  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));

  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return { w, h };
}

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
  const extra=i===0 ? ["auto","Automatic"] : ["","None"];
  box.replaceChildren(...[extra,...Object.entries(BIOME_NAMES)].map(([value,label])=>{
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
    box.disabled=i>0 && (list[0]==="auto" || !list[i-1]);
    for (const option of box.options) {
      option.disabled=option.value!==box.value && list.includes(option.value);
    }
  }
}
function readBiomes() {
  if (biomeBoxes[0].value==="auto") return "auto";
  const list=biomeBoxes.map(b=>b.value).filter(Boolean);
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
    setOverview(false);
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
    ". Market "+units(marketArea)+". Bastions / Outworks "+units(reserveArea)+".";
  const {items,audit}=model.wardLand.outworks;
  summary.textContent+=" Within the reserve, existing works cover "+units(audit.existing)+
    ", "+items.length+" new works cover "+units(audit.added)+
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

function inspectWard() {
  const w=model.wardFacts[wardPick.value];
  const text=document.getElementById("wardStatus");
  if (!w) { text.textContent=""; return; }
  const size=model.wardSizes.byId[w.id];
  const plan=model.mesh.roadLinks.secondary;
  const ids=new Set(w.faceIds.flatMap(face=>plan.byFace[face]));
  const length=[...ids].reduce((n,i)=>n+plan.intervals[i].length,0);
  const access={primary:"Current street access",mixed:"Some pieces await secondary roads",
    planned:"Access planned for Milestone 7"};
  const detail=size ? [WARD_KEY[size.band][0],"Distance to wall "+units(size.distance),
    ...(size.fragment ? ["Split fragment"] : [])] : [];
  text.textContent=[w.id,WARD_KEY[w.role][0],WARD_KEY[w.wallClass][0],...detail,
    w.specialTerrain ? WARD_KEY[w.specialTerrain][0]+" · Net area "+units(w.terrainArea)
      : w.urbanUse ? WARD_KEY[w.urbanUse][0] : "No urban use",
                    "Dry "+units(w.dryArea),"Eligible "+units(w.eligibleArea),
    "Excluded "+units(w.excludedArea),"Open reserve "+units(w.openArea),
    ...(w.reserved ? ["New works "+units(w.outworkArea),
      ...w.outworkIds.map(id=>WARD_KEY[model.wardLand.outworks.items[id].kind][0])] : []),
    "Selected road frontage "+units(w.streetFrontage),
    "Planned secondary boundary "+units(length),
    ...(w.accessKind ? [access[w.accessKind],"Area awaiting access "+units(w.pendingArea)] : []),
    "Water frontage "+units(w.waterFrontage),
                    w.useReason].join(" · ");
}
wardView.addEventListener("change",()=>{ if (model) displayModel(); });
wardPick.addEventListener("change",()=>{
  if (model) { inspectWard(); renderCurrentModel(); }
});

primaryPurpose.addEventListener("change",changeProfile);
secondaryPurpose.addEventListener("change",changeProfile);

function computeViewTransform(
  canvasW,
    canvasH,
    boundary
  ) {
    const pad = 48;
  
    let left = 0;
    let top = 0;
  
    let right = MODEL_SPACE.width;
    let bottom = MODEL_SPACE.height;
  
    for (const p of boundary) {
      left = Math.min(left, p.x - pad);
      top = Math.min(top, p.y - pad);
  
      right = Math.max(right, p.x + pad);
      bottom = Math.max(bottom, p.y + pad);
    }
  
    const scale = Math.min(
      canvasW / (right - left),
      canvasH / (bottom - top)
    );
  
    return {
      scale,
      tx: (canvasW - (left + right) * scale) / 2,
      ty: (canvasH - (top + bottom) * scale) / 2,
  };
}

function renderCurrentModel() {
  if (!model) return;

  const { w, h } = resizeCanvasToDevicePixels();
  // Fit the city and fields in the clear space. Terrain fills the entire canvas.
  const ratio = h / Math.max(1, canvas.getBoundingClientRect().height);
  const above = Math.ceil(controls.getBoundingClientRect().height * ratio);
  const below = Math.ceil(legend.getBoundingClientRect().height * ratio);
  const geography = model.activeMap;
  const extent = geography.outerBoundary.concat(geography.agriculture.envelope);
  if (overview) {
    const world=geography.worldWater, frame=worldFrame(world.spec);
    const shore=world.features.find(f=>f.id==="shoreline");
    if (shore) {
      // Fit the coast near the city, not the remote edges of the sea.
      for (const p of shore.points) {
        if (Math.abs(frame.local(p).u)<(geography.agriculture.island ? 540 : 1150)) extent.push(p);
      }
      extent.push(frame.point(0,geography.agriculture.island ? 310 : 910));
      if (world.spec.coastShape==="tied_island") extent.push(frame.point(0,-1080));
    }
  }
  const view = computeViewTransform(w, Math.max(1, h - above - below), extent);
  view.ty += above;
  ctx.save();

  ctx.setTransform(
    view.scale,
    0,
    0,
    view.scale,
    view.tx,
    view.ty
  );

  render(ctx, {...model,wardView:wardView.value,focusWardId:wardPick.value});

  ctx.restore();

  if (overview) {
    // Outside the finite landscape frame, leave a neutral margin.
    const [a,,b]=geography.frame;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0,0,w,h);
    ctx.rect(view.tx+a.x*view.scale,view.ty+a.y*view.scale,
      (b.x-a.x)*view.scale,(b.y-a.y)*view.scale);
    ctx.fillStyle="#152932";
    ctx.fill("evenodd");
    ctx.restore();
  }

  // Debug only. This is render state, not model state.
    window.__EMCG_VIEW__ = {
    ...view,
    canvasWidth: w,
    canvasHeight: h,
    modelWidth: MODEL_SPACE.width,
    modelHeight: MODEL_SPACE.height,
  };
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
  if (wardView.value==="use" && model.wards.some(w=>
      (w.urbanUse && w.excludedArea>1e-5) ||
      (w.specialTerrain && w.dryArea-w.terrainArea>1e-5))) keys.add("excluded");
  if (model.wards.some(w=>w.openArea>0)) keys.add("open");
  keys.add("works");
  for (const work of model.wardLand.outworks.items) keys.add(work.kind);
  if (model.activeMap.dock) keys.add("dock");
  if (model.wards.some(w=>w.newTown)) keys.add("outline");
  const districts=Object.keys(WARD_KEY).filter(k=>keys.has(k)).map(k=>{
    const item=swatch(...WARD_KEY[k]);
    item.className="district "+k;
    return item;
  });
  legend.replaceChildren(...districts, ...biomes, ...farms);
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
      ". This ward remains reserved for Bastions / Outworks.");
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

// A warning, a wrapped legend or a font change can resize just one panel.
let resizeTimer;
function scheduleRender() {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(renderCurrentModel, 80);
}
window.addEventListener("resize", scheduleRender);
if (typeof ResizeObserver === "function") {
  const observer = new ResizeObserver(scheduleRender);
  for (const element of [canvas, controls, legend]) observer.observe(element);
}

// Initial render
regenerate();
