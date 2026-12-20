// docs/src/model/debug/fortwarp_audit.js
//
// Debug helpers for auditing radial clamp results in FortWarp.
// Behaviour must remain identical to the legacy inline helpers in generate.js.
import {
  pointInPolyOrOn,
  signedArea,
} from "../../geom/poly.js";

function sampleOnRing(thetas, values, theta) {
  const n = thetas.length;
  if (!n) return null;
  const twoPi = Math.PI * 2;

  let a = theta % twoPi;
  if (a < 0) a += twoPi;

  const step = twoPi / n;
  const i0 = Math.floor(a / step) % n;
  const i1 = (i0 + 1) % n;
  const t0 = i0 * step;
  const u = (a - t0) / step;

  const v0 = values[i0];
  const v1 = values[i1];
  if (!Number.isFinite(v0) && !Number.isFinite(v1)) return null;
  if (!Number.isFinite(v0)) return v1;
  if (!Number.isFinite(v1)) return v0;
  return v0 + (v1 - v0) * u;
}

/**
 * Audit whether points in polys violate radial clamp targets.
 *
 * @param {object} args
 * @param {string} args.name
 * @param {Array<Array<{x:number,y:number}>>} args.polys
 * @param {object|null} args.minField
 * @param {object|null} args.maxField
 * @param {number} args.cx
 * @param {number} args.cy
 * @param {number} [args.minMargin]
 * @param {number} [args.maxMargin]
 * @param {boolean} args.debugEnabled
 */
export function auditRadialClamp({
  name,
  polys,
  minField,
  maxField,
  cx,
  cy,
  minMargin,
  maxMargin,
  debugEnabled,
}) {
  if (!debugEnabled) return;
  if ((!minField && !maxField) || !Array.isArray(polys)) return;
  if (polys.length === 0) {
    console.info("[FortWarp Audit]", name, "SKIP (no polys)");
    return;
  }

  let belowMin = 0;
  let aboveMax = 0;
  let total = 0;

  const offendersAbove = [];
  const maxShow = 8;
  let polyIdx = 0;

  for (const poly of polys) {
    if (!Array.isArray(poly)) { polyIdx += 1; continue; }

    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;

      const dx = p.x - cx;
      const dy = p.y - cy;
      const r = Math.hypot(dx, dy);
      if (r < 1e-6) continue;

      const theta = Math.atan2(dy, dx);

      const rMinRaw = minField ? sampleOnRing(minField.thetas, minField.rTarget, theta) : null;
      const rMaxRaw = maxField ? sampleOnRing(maxField.thetas, maxField.rTarget, theta) : null;

      const rMin = Number.isFinite(rMinRaw) ? (rMinRaw + (minMargin || 0)) : null;
      const rMax = Number.isFinite(rMaxRaw) ? (rMaxRaw - (maxMargin || 0)) : null;

      if (Number.isFinite(rMin) && r < rMin - 1e-6) belowMin += 1;
      if (Number.isFinite(rMax) && r > rMax + 1e-6) aboveMax += 1;

      if (
        name === "BASTIONS" &&
        Number.isFinite(rMax) &&
        r > rMax + 1e-6 &&
        offendersAbove.length < maxShow
      ) {
        offendersAbove.push({
          polyIdx,
          ptIdx: i,
          excess: +(r - rMax).toFixed(3),
          r: +r.toFixed(3),
          rMax: +rMax.toFixed(3),
          x: +p.x.toFixed(2),
          y: +p.y.toFixed(2),
          theta: +theta.toFixed(4),
        });
      }

      total += 1;
    }

    polyIdx += 1;
  }

  if (offendersAbove.length) {
    const sampleLabel = (name === "BASTIONS" && maxField)
      ? "BASTIONS radialMaxMismatch"
      : name;
    
    console.warn("[FortWarp Audit]", sampleLabel, "aboveMax sample", offendersAbove);

  }

  const label = (name === "BASTIONS" && maxField)
    ? "BASTIONS radialMaxMismatch"
    : name;
  
  if (belowMin || aboveMax) {
    console.warn("[FortWarp Audit]", label, { belowMin, aboveMax, total });
  } else {
    console.info("[FortWarp Audit]", label, "OK", { total });
  }
}

export function auditPolyContainment({
  name,
  polys,
  containerPoly,
  eps = 1e-6,
  debugEnabled,
}) {
  if (!debugEnabled) return;
  if (!Array.isArray(polys) || !Array.isArray(containerPoly) || containerPoly.length < 3) return;

  let outside = 0;
  let total = 0;

  const offenders = [];
  const maxShow = 8;

  let polyIdx = 0;
  for (const poly of polys) {
    if (!Array.isArray(poly)) { polyIdx += 1; continue; }

    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;

      const inside = pointInPolyOrOn(p, containerPoly, eps);
      if (!inside) {
        outside += 1;
        if (offenders.length < maxShow) {
          offenders.push({
            polyIdx,
            ptIdx: i,
            x: +p.x.toFixed(2),
            y: +p.y.toFixed(2),
          });
        }
      }
      total += 1;
    }

    polyIdx += 1;
  }

  if (offenders.length) {
    console.warn("[FortWarp Audit]", name, "outside container sample", offenders);
  }

  if (outside) {
    console.warn("[FortWarp Audit]", name, "POLY CONTAINMENT FAIL", { outside, total });
  } else {
    console.info("[FortWarp Audit]", name, "POLY CONTAINMENT OK", { total });
  }
}

export {
  buildBastionHull,
} from "../generate_helpers/bastion_geom.js";
export function runFortWarpAudits({
  warpDebugEnabled,
  auditWallDeterministicOutsideInnerHull,
  wallCurtainForDraw,
  innerHull,
  cx,
  cy,
  warpWall,
  bastionPolysWarpedSafe,
  warpOutworks,
  outerHullLoop,
  bastionPlacement,
}) {
  if (!warpDebugEnabled) return;

  auditWallDeterministicOutsideInnerHull({
    debugEnabled: warpDebugEnabled,
    wallCurtainForDraw,
    innerHull,
    centre: { x: cx, y: cy },
    margin: Number.isFinite(warpWall?.clampMinMargin) ? warpWall.clampMinMargin : 2,
  });

  auditRadialClamp({
    name: "BASTIONS",
    polys: bastionPolysWarpedSafe,
    minField: warpOutworks?.minField,
    maxField: warpOutworks?.maxField,
    cx,
    cy,
    minMargin: warpOutworks?.clampMinMargin,
    maxMargin: warpOutworks?.clampMaxMargin,
    debugEnabled: true,
  });

  auditPolyContainment({
    name: "BASTIONS",
    polys: bastionPolysWarpedSafe,
    containerPoly: outerHullLoop,
    debugEnabled: true,
  });

  if (bastionPlacement) {
    console.log("[bastionPlacement]", {
      want: bastionPlacement.want,
      minSpacing: bastionPlacement.minSpacing,
      top3: bastionPlacement.maxima.slice(0, 3),
    });
  }
}

export function logSlideRepairDiagnostics(
  ctx,
  bastionPolysWarpedSafe,
  wantCCW
) {

		if (ctx?.params?.warpFort?.debug) {
		  const polys = Array.isArray(bastionPolysWarpedSafe) ? bastionPolysWarpedSafe : [];
		
		  function d(a, b) {
		    if (!a || !b) return NaN;
		    return Math.hypot(b.x - a.x, b.y - a.y);
		  }
		
		  function cross(ax, ay, bx, by) { return ax * by - ay * bx; }
		
		  function isStrictConvex5(p, wantCCW, eps = 1e-9) {
		    if (!Array.isArray(p) || p.length !== 5) return { ok: false, why: "not_5" };
		    let sign = 0;
		    for (let i = 0; i < 5; i++) {
		      const a = p[i];
		      const b = p[(i + 1) % 5];
		      const c = p[(i + 2) % 5];
		      const abx = b.x - a.x, aby = b.y - a.y;
		      const bcx = c.x - b.x, bcy = c.y - b.y;
		      const z = cross(abx, aby, bcx, bcy);
		      if (!Number.isFinite(z) || Math.abs(z) < eps) return { ok: false, why: "collinear_turn", i };
		      const s = z > 0 ? 1 : -1;
		      if (sign === 0) sign = s;
		      else if (s !== sign) return { ok: false, why: "non_convex", i };
		    }
		    if (wantCCW && sign < 0) return { ok: false, why: "wrong_winding" };
		    if (!wantCCW && sign > 0) return { ok: false, why: "wrong_winding" };
		    return { ok: true };
		  }
		
		  const eps = Number.isFinite(ctx?.params?.warpFort?.bastionTriEps) ? ctx.params.warpFort.bastionTriEps : 1.0;
		
		  for (let i = 0; i < polys.length; i++) {
		    const p = polys[i];
		    if (!Array.isArray(p)) {
		      console.warn("[Warp110] bastion diag", { i, kind: "not_array" });
		      continue;
		    }
		
		    const n = p.length;
		    const a = (typeof signedArea === "function" && n >= 3) ? signedArea(p) : null;
		
		    // Only meaningful for 5-point bastions.
		    let shoulderGap = null;
		    let baseGap = null;
		    let tipShoulder0 = null;
		    let tipShoulder1 = null;
		
		    if (n === 5) {
		      // Expected layout: [B0, S0, T, S1, B1]
		      baseGap = d(p[0], p[4]);
		      shoulderGap = d(p[1], p[3]);
		      tipShoulder0 = d(p[2], p[1]);
		      tipShoulder1 = d(p[2], p[3]);
		    }
		
		    const convex = isStrictConvex5(p, wantCCW);
		
		    // Triangle-like heuristics (pure diagnostics, no behaviour change)
		    const triFlags = [];
		    if (n === 5 && Number.isFinite(shoulderGap) && shoulderGap < eps) triFlags.push("shoulders_collapsed");
		    if (n === 5 && Number.isFinite(baseGap) && baseGap < eps) triFlags.push("base_collapsed");
		    if (n === 5 && convex.ok === false) triFlags.push(`convex_fail:${convex.why}`);
		
		    if (triFlags.length) {
		      console.warn("[Warp110] bastion TRIANGLE-LIKE", {
		        i,
		        n,
		        areaSigned: a,
		        baseGap,
		        shoulderGap,
		        tipShoulder0,
		        tipShoulder1,
		        triFlags,
		      });
		    } else {
		      console.info("[Warp110] bastion ok", { i, n, areaSigned: a, baseGap, shoulderGap });
		    }
		  }
		}

		if (ctx?.params?.warpFort?.debug) {
		  const arr = Array.isArray(bastionPolysWarpedSafe) ? bastionPolysWarpedSafe : [];
		  const nonNull = arr.filter(p => Array.isArray(p) && p.length >= 3).length;
		  console.info("[Warp110] bastions AFTER slide repair", { n: arr.length, nonNull });
		}
}
