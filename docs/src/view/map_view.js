import {render} from "../render/render.js";
import {mapBounds, makeView, reframe, MIN_ZOOM, MAX_ZOOM} from "./camera.js";
import {bindNavigation} from "./navigation.js";

export function createMapView(canvas, controls, legend, space) {
  const ctx = canvas.getContext("2d");
  const tools = document.getElementById("mapTools");
  const label = document.getElementById("zoomLevel");
  const plus = document.getElementById("zoomIn");
  const minus = document.getElementById("zoomOut");
  let scene = null, overview = false, bounds = null, camera = null;
  let queued = null, settle = null, last = null, snapshot = null;

  function read() {
    if (!scene) return null;
    return makeView(bounds, camera, canvas.getBoundingClientRect(),
      controls.getBoundingClientRect().height, legend.getBoundingClientRect().height,
      window.devicePixelRatio || 1);
  }
  function queue() {
    if (queued === null) queued = requestAnimationFrame(paint);
  }
  function finish() {
    clearTimeout(settle);
    settle = null;
    queue();
  }
  function fit() {
    stop();
    camera = null;
    finish();
  }
  function move(v, from, to, factor) {
    const next = reframe(v, scene.activeMap.frame, from, to, factor);
    if (!next) return;
    camera = next;
    clearTimeout(settle);
    settle = setTimeout(finish, 120);
    queue();
  }

  // Reproject a single completed frame. Never resample a previous preview.
  function preview(v) {
    if (!last || v.w !== last.w || v.h !== last.h) return false;
    const k = v.scale / last.scale;
    const x = v.tx - k * last.tx, y = v.ty - k * last.ty;
    const width = Math.min(v.w, x + k * v.w) - Math.max(0, x);
    const height = Math.min(v.h, y + k * v.h) - Math.max(0, y);
    if (width < 0.5 * v.w || height < 0.5 * v.h) return false;
    if (!snapshot) {
      snapshot = document.createElement("canvas");
      snapshot.width = v.w;
      snapshot.height = v.h;
      snapshot.getContext("2d").drawImage(canvas, 0, 0);
    }
    ctx.fillStyle = "#152932";
    ctx.fillRect(0, 0, v.w, v.h);
    ctx.drawImage(snapshot, x, y, k * v.w, k * v.h);
    return true;
  }

  function paint() {
    queued = null;
    const v = read();
    if (!v) return;
    const {w, h, scale, tx, ty} = v;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const quick = settle !== null && preview(v);
    if (!quick) {
      clearTimeout(settle);
      settle = null;
      snapshot = null;
      ctx.save();
      try {
        ctx.setTransform(scale, 0, 0, scale, tx, ty);
        render(ctx,{...scene,viewport:v});
      } finally {
        ctx.restore();
      }
      // The finite world can be exposed in either view after a pan.
      const [a, , b] = scene.activeMap.frame;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.rect(tx + a.x * scale, ty + a.y * scale,
        (b.x - a.x) * scale, (b.y - a.y) * scale);
      ctx.fillStyle = "#152932";
      ctx.fill("evenodd");
      ctx.restore();
      last = v;
    }
    tools.style.bottom = (legend.getBoundingClientRect().height + 8) + "px";
    tools.hidden = false;
    label.textContent = Math.round(100 * v.zoom) + "%";
    minus.disabled = v.zoom <= MIN_ZOOM;
    plus.disabled = v.zoom >= MAX_ZOOM;
    window.__EMCG_VIEW__ = {
      ...v, overview, preview: quick, canvasWidth: w, canvasHeight: h,
      modelWidth: space.width, modelHeight: space.height
    };
  }

  const stop = bindNavigation(canvas, read, move, fit);
  window.addEventListener("resize", finish);
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(finish);
    for (const element of [canvas, controls, legend]) observer.observe(element);
  }

  function show(next, coast) {
    if (next.activeMap.outerBoundary !== scene?.activeMap.outerBoundary || coast !== overview) {
      stop();
      camera = null;
    }
    scene = next;
    overview = coast;
    bounds = mapBounds(scene.activeMap, overview, space);
    last = null;
    snapshot = null;
    finish();
  }
  return {show};
}
