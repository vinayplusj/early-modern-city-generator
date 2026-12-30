import {worldFrame} from "../model/terrain/world_water.js";

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 16;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function mapBounds(map, overview, space) {
  const points = map.outerBoundary.concat(map.agriculture.envelope);
  if (overview) {
    const world = map.worldWater;
    const frame = worldFrame(world.spec);
    const shore = world.features.find(f => f.id === "shoreline");
    if (shore) {
      const island = map.agriculture.island;
      for (const p of shore.points) {
        if (Math.abs(frame.local(p).u) < (island ? 540 : 1150)) points.push(p);
      }
      points.push(frame.point(0, island ? 310 : 910));
      if (world.spec.coastShape === "tied_island") points.push(frame.point(0, -1080));
    }
  }

  let left = 0, top = 0, right = space.width, bottom = space.height;
  for (const p of points) {
    left = Math.min(left, p.x - 48);
    top = Math.min(top, p.y - 48);
    right = Math.max(right, p.x + 48);
    bottom = Math.max(bottom, p.y + 48);
  }
  return {left, top, right, bottom};
}

// All view coordinates are in canvas backing pixels unless named otherwise.
export function makeView(bounds, camera, rect, header, footer, dpr) {
  if (!(rect.width > 0 && rect.height > 0)) return null;
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  const sx = w / rect.width, sy = h / rect.height;
  const above = Math.ceil(header * sy), below = Math.ceil(footer * sy);
  const clear = Math.max(1, h - above - below);
  const cx = w / 2, cy = above + clear / 2;
  const {left, top, right, bottom} = bounds;
  const fit = Math.min(w / (right - left), clear / (bottom - top));
  const {x, y, zoom} = camera ?? {
    x: (left + right) / 2, y: (top + bottom) / 2, zoom: 1
  };
  const scale = fit * zoom;
  return {
    w, h, sx, sy, cx, cy, clear, left: rect.left, top: rect.top,
    x, y, zoom, fit, scale, tx: cx - x * scale, ty: cy - y * scale
  };
}

export function clientToCanvas(v, p) {
  return {x: (p.clientX - v.left) * v.sx, y: (p.clientY - v.top) * v.sy};
}

export function modelToCanvas(v, p) {
  return {x: p.x * v.scale + v.tx, y: p.y * v.scale + v.ty};
}

export function canvasToModel(v, p) {
  return {x: (p.x - v.tx) / v.scale, y: (p.y - v.ty) / v.scale};
}

// Keep the model point under 'from' beneath 'to' at the new scale.
export function reframe(v, frame, from, to, factor) {
  const zoom = clamp(v.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  if (zoom === v.zoom && from.x === to.x && from.y === to.y) return null;
  const anchor = canvasToModel(v, from);
  const scale = v.fit * zoom;
  const [lo, , hi] = frame;
  return {
    x: clamp(anchor.x - (to.x - v.cx) / scale, lo.x, hi.x),
    y: clamp(anchor.y - (to.y - v.cy) / scale, lo.y, hi.y),
    zoom
  };
}
