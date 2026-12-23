if (window.__EMCG_BOOTED__) {
  console.warn("main.js loaded twice");
  // Prevent duplicate listeners and double rendering loops.
  throw new Error("main.js loaded twice");
}
window.__EMCG_BOOTED__ = 1;

console.log("BOOT COUNT", window.__EMCG_BOOTED__);

import {
  generate,
  MODEL_SPACE,
} from "./model/generate.js";
import { render } from "./render/render.js";

const canvas = document.getElementById("c");
const ctx = canvas.getContext("2d");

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

function getInputs() {
  const water = String(
    document.getElementById("water").value || "none"
  );

  const dock = Boolean(
    document.getElementById("dock").checked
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
      water,
      hasDock: water !== "none" && dock,
      agriculture: document.getElementById("agriculture").checked,
      bridges: document.getElementById("bridges").checked,
    },
  };
}

function syncWaterControls() {
  const water = String(document.getElementById("water").value || "none");
  const dockEl = document.getElementById("dock");

  const enabled = water !== "none";
  dockEl.disabled = !enabled;
  document.getElementById("bridges").disabled =
    !["river", "river_mouth", "confluence"].includes(water);
  // If there is no water, docks cannot exist.
  if (!enabled) dockEl.checked = false;
}

let model = null;

function computeViewTransform(
    canvasW,
    canvasH,
    boundary
  ) {
    const pad = 12;
  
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
  // Only change the view. Field coordinates are independent of the canvas.
  const extent = model.agriculture
    ? model.outerBoundary.concat(model.agriculture.envelope)
    : model.outerBoundary;
  const view = computeViewTransform(w, h, extent);
  ctx.save();

  ctx.setTransform(
    view.scale,
    0,
    0,
    view.scale,
    view.tx,
    view.ty
  );

  render(ctx, model);

  ctx.restore();

  // Debug only. This is render state, not model state.
  window.__EMCG_VIEW__ = {
    ...view,
    canvasWidth: w,
    canvasHeight: h,
    modelWidth: MODEL_SPACE.width,
    modelHeight: MODEL_SPACE.height,
  };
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

  model = generate(
    seed,
    bastionDensity,
    bastions,
    0,
    gateDensity,
    site
  );

  const { ok, built, expected } = model.debug.bridges;
  document.getElementById("bridgeStatus").textContent = ok ? "" :
    `Placed ${built} of ${expected} bridges. No further safe crossing was found.`;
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
document.getElementById("agriculture").addEventListener("change", regenerate);
document.getElementById("bridges").addEventListener("change", regenerate);
document.getElementById("dock").addEventListener("change", () => {
  regenerate();
});

// Debounced resize (prevents 3–5 regen calls during layout settle)
let resizeTimer = null;

window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);

  resizeTimer = setTimeout(() => {
    // Resize is a rendering event only.
    // Never regenerate city geometry here.
    renderCurrentModel();
  }, 100);
});

// Initial render
regenerate();
