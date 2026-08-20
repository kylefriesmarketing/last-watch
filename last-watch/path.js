// ============================================================
// TOYBOX: LAST WATCH — the road, as pure math.
//
// No THREE, no DOM. This module is the single source of truth for where the
// road IS: the sim walks it, the harness measures it, field.js prints it onto
// the mat, and the view spawns things on it. One Catmull-Rom implementation,
// arc-length parameterized, shared by all four so they can never disagree.
//
// (It used to live inside field.js using THREE.CatmullRomCurve3 — which made
// the headless harness fall back to a straight-line stub, which made half the
// build pads unreachable, which made every balance number a lie. Never again:
// geometry that the sim depends on is not allowed to need a renderer.)
// ============================================================

import { PATH, POSTS } from './data.js';

// Uniform Catmull-Rom (tension 0.5), clamped ends — same curve family
// THREE.CatmullRomCurve3 produces for curveType 'catmullrom'.
function crPoint(p0, p1, p2, p3, t, tension = 0.5) {
  const t2 = t * t, t3 = t2 * t;
  const out = [0, 0];
  for (let i = 0; i < 2; i++) {
    const v0 = (p2[i] - p0[i]) * tension;
    const v1 = (p3[i] - p1[i]) * tension;
    out[i] = (2 * p1[i] - 2 * p2[i] + v0 + v1) * t3
           + (-3 * p1[i] + 3 * p2[i] - 2 * v0 - v1) * t2
           + v0 * t + p1[i];
  }
  return out;
}

export function buildPath(waypoints = PATH, samplesPerSeg = 60) {
  const P = waypoints;
  const pts = [];
  for (let s = 0; s < P.length - 1; s++) {
    const p0 = P[Math.max(0, s - 1)];
    const p3 = P[Math.min(P.length - 1, s + 2)];
    for (let i = 0; i < samplesPerSeg; i++) {
      pts.push(crPoint(p0, P[s], P[s + 1], p3, i / samplesPerSeg));
    }
  }
  pts.push([...P[P.length - 1]]);

  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0];
    const dz = pts[i][1] - pts[i - 1][1];
    cum.push(cum[i - 1] + Math.hypot(dx, dz));
  }
  const total = cum[cum.length - 1];

  // binary search + lerp: what a hundred marching toys per frame can afford
  function at(d) {
    const dd = Math.max(0, Math.min(total, d));
    let lo = 0, hi = cum.length - 1;
    while (lo < hi - 1) { const m = (lo + hi) >> 1; if (cum[m] <= dd) lo = m; else hi = m; }
    const span = cum[hi] - cum[lo] || 1;
    const f = (dd - cum[lo]) / span;
    const a = pts[lo], b = pts[hi];
    return {
      x: a[0] + (b[0] - a[0]) * f,
      z: a[1] + (b[1] - a[1]) * f,
      ang: Math.atan2(b[0] - a[0], b[1] - a[1]),
    };
  }
  return { total, at, pts };
}

// Rally post world positions, resolved once against a built path.
export function postPositions(path, posts = POSTS) {
  return posts.map((t) => {
    const p = path.at(t * path.total);
    return { x: p.x, z: p.z, ang: p.ang, t };
  });
}

// How much of the path a circle (a tower) covers, in path-length units.
// This is the number the whole genre's arithmetic runs on (bible §8):
// DPS × coverage-seconds is what a tower actually sells you.
export function coverage(path, x, z, range, step = 0.4) {
  let covered = 0;
  const r2 = range * range;
  for (let d = 0; d < path.total; d += step) {
    const p = path.at(d);
    if ((p.x - x) ** 2 + (p.z - z) ** 2 <= r2) covered += step;
  }
  return covered;
}
