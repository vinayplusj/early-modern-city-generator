import {clientToCanvas} from "./camera.js";

export function bindNavigation(canvas, read, move, fit) {
  const pointers = new Map();

  function zoomBy(factor) {
    const v = read();
    if (!v) return;
    const centre = {x: v.cx, y: v.cy};
    move(v, centre, centre, factor);
  }
  document.getElementById("zoomIn").addEventListener("click", () => zoomBy(2));
  document.getElementById("zoomOut").addEventListener("click", () => zoomBy(0.5));
  document.getElementById("fitMap").addEventListener("click", fit);

  canvas.addEventListener("wheel", e => {
    if (e.ctrlKey || e.metaKey || !e.deltaY) return;
    const v = read();
    if (!v) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? v.clear / v.sy : 1;
    const steps = Math.max(-1, Math.min(1, -e.deltaY * unit / 300));
    const p = clientToCanvas(v, e);
    move(v, p, p, 2 ** steps);
  }, {passive: false});

  canvas.addEventListener("keydown", e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const v = read();
    if (!v) return;
    const arrows = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]
    };
    if (Object.hasOwn(arrows, e.key)) {
      const [dx, dy] = arrows[e.key];
      move(v, {x: v.cx, y: v.cy},
        {x: v.cx - 64 * dx * v.sx, y: v.cy - 64 * dy * v.sy}, 1);
    } else if (e.key === "+" || e.key === "=") zoomBy(2);
    else if (e.key === "-") zoomBy(0.5);
    else if (e.key === "Home" || e.key === "0") fit();
    else return;
    e.preventDefault();
  });

  function remember(e) {
    pointers.set(e.pointerId, {clientX: e.clientX, clientY: e.clientY});
  }
  function gesture(v) {
    const [a, b] = [...pointers.values()].map(p => clientToCanvas(v, p));
    if (!b) return {point: a, span: 0};
    return {
      point: {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2},
      span: Math.hypot(a.x - b.x, a.y - b.y)
    };
  }
  canvas.addEventListener("pointerdown", e => {
    if (e.button !== 0 || pointers.size >= 2 || !read()) return;
    canvas.focus({preventScroll: true});
    canvas.setPointerCapture(e.pointerId);
    remember(e);
    canvas.classList.add("dragging");
  });
  canvas.addEventListener("pointermove", e => {
    if (!pointers.has(e.pointerId)) return;
    const v = read();
    if (!v) return;
    const before = gesture(v);
    remember(e);
    const after = gesture(v);
    const factor = Math.min(before.span, after.span) > 1 ? after.span / before.span : 1;
    move(v, before.point, after.point, factor);
  });

  function release(id) {
    if (!pointers.delete(id)) return;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    if (!pointers.size) canvas.classList.remove("dragging");
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    canvas.addEventListener(type, e => release(e.pointerId));
  }
  function stop() {
    for (const id of [...pointers.keys()]) release(id);
  }
  window.addEventListener("blur", stop);
  return stop;
}
