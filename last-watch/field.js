// ============================================================
// TOYBOX: LAST WATCH — the playmat.
//
// The single idea in this file: the road the enemies walk and the road printed
// on the mat are generated from the same spline in the same pass. There is no
// alignment step because there is nothing to align. Retune PATH in data.js and
// the print, the build pads, the rally chevrons and the walkable lane all move
// together.
// ============================================================

import * as THREE from 'three';
import { MAT, ROAD_WIDTH, PADS, POSTS } from './data.js';
import { buildPath, postPositions } from './path.js';
export { buildPath, postPositions };

// Matching the authored Age of Toys playmat art, sampled straight off the
// texture so a new mat sits in the same world as the old ones.
const FELT_BASE      = '#84b04c';
const FELT_DARK_BASE = '#6f9a3d';
// darken/lighten a 0xRRGGBB by a fraction, for per-map felt
function shade(hex, f) {
  const r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
  const m = (v) => Math.max(0, Math.min(255, Math.round(v * (1 + f))));
  return '#' + ((m(r) << 16) | (m(g) << 8) | m(b)).toString(16).padStart(6, '0');
}
const ROAD      = '#f5e6ca';
const ROAD_EDGE = '#d9c49c';
const POND      = '#71afd6';
const INK       = '#4a5c2c';

const TEX = 2048;
const PPU = TEX / MAT;
const cx = (x) => (x + MAT / 2) * PPU;
const cy = (z) => (z + MAT / 2) * PPU;

// ---------------- the printed mat ----------------
function feltNoise(ctx, rnd) {
  // Woven felt, not flat colour. Two passes: a fine speckle for fibre and a
  // coarse blotch for the way dye takes unevenly on cheap fabric. Without the
  // coarse pass the mat reads as vinyl under the tilt-shift.
  const img = ctx.getImageData(0, 0, TEX, TEX);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rnd() - 0.5) * 16;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  ctx.save();
  ctx.globalAlpha = 0.05;
  for (let i = 0; i < 260; i++) {
    const r = 60 + rnd() * 220;
    ctx.beginPath();
    ctx.fillStyle = rnd() < 0.5 ? '#ffffff' : '#000000';
    ctx.arc(rnd() * TEX, rnd() * TEX, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function strokeSpline(ctx, path, widthUnits, style, dash = null) {
  ctx.save();
  ctx.beginPath();
  const step = path.total / 600;
  for (let d = 0; d <= path.total; d += step) {
    const p = path.at(d);
    if (d === 0) ctx.moveTo(cx(p.x), cy(p.z)); else ctx.lineTo(cx(p.x), cy(p.z));
  }
  ctx.lineWidth = widthUnits * PPU;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = style;
  if (dash) ctx.setLineDash(dash.map((v) => v * PPU));
  ctx.stroke();
  ctx.restore();
}

function flower(ctx, x, y, s, col) {
  ctx.save();
  ctx.translate(x, y);
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    const a = (i / 5) * Math.PI * 2;
    ctx.fillStyle = col;
    ctx.arc(Math.cos(a) * s * 0.62, Math.sin(a) * s * 0.62, s * 0.46, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.fillStyle = '#ffe066';
  ctx.arc(0, 0, s * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function grassTuft(ctx, x, y, s) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = '#3f5a22';
  ctx.lineWidth = Math.max(2, s * 0.16);
  ctx.lineCap = 'round';
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath();
    ctx.moveTo(i * s * 0.34, s * 0.5);
    ctx.quadraticCurveTo(i * s * 0.5, -s * 0.1, i * s * 0.95 + (i === 0 ? 0 : 0), -s * 0.6);
    ctx.stroke();
  }
  ctx.restore();
}

function pond(ctx, x, z, rx, rz, seed) {
  ctx.save();
  ctx.beginPath();
  const n = 22;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const w = 1 + 0.22 * Math.sin(a * 3 + seed) + 0.13 * Math.sin(a * 5 - seed * 2);
    const px = cx(x + Math.cos(a) * rx * w);
    const py = cy(z + Math.sin(a) * rz * w);
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = POND;
  ctx.fill();
  ctx.strokeStyle = '#4d8ab5';
  ctx.lineWidth = 5;
  ctx.stroke();
  // two printed ripples, the way these mats always have
  ctx.strokeStyle = '#4d8ab5';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  for (let i = 0; i < 2; i++) {
    ctx.beginPath();
    const yy = cy(z + (i - 0.5) * rz * 0.7);
    ctx.moveTo(cx(x - rx * 0.4), yy);
    ctx.quadraticCurveTo(cx(x), yy - 14, cx(x + rx * 0.4), yy);
    ctx.stroke();
  }
  ctx.restore();
}

// Deterministic scatter so the mat is identical every run — a decorative
// flower that moves between sessions makes screenshots impossible to compare.
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// cfg = a MAPS entry: { pads, posts, felt }. Defaults keep every old call
// site (and the playmat) behaving exactly as before there were three mats.
export function makeMatTexture(path, cfg = {}) {
  const pads = cfg.pads || PADS;
  const postFracs = cfg.posts || POSTS;
  const FELT = cfg.felt !== undefined ? '#' + cfg.felt.toString(16).padStart(6, '0') : FELT_BASE;
  const FELT_DARK = cfg.felt !== undefined ? shade(cfg.felt, -0.16) : FELT_DARK_BASE;
  const cv = document.createElement('canvas');
  cv.width = cv.height = TEX;
  const ctx = cv.getContext('2d');
  const rnd = mulberry(20260812);

  // felt
  ctx.fillStyle = FELT;
  ctx.fillRect(0, 0, TEX, TEX);
  feltNoise(ctx, rnd);

  // a faint printed grid — the fold lines a mat picks up living in a cupboard
  ctx.save();
  ctx.globalAlpha = 0.055;
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 9;
  for (const f of [0.5]) {
    ctx.beginPath(); ctx.moveTo(TEX * f, 0); ctx.lineTo(TEX * f, TEX); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, TEX * f); ctx.lineTo(TEX, TEX * f); ctx.stroke();
  }
  ctx.restore();

  // ponds, kept clear of the lane by hand
  pond(ctx, -13.2, 10.6, 2.6, 1.9, 1.3);
  pond(ctx, 13.6, 11.2, 2.2, 1.6, 3.7);

  // the road: dark under-print, cream surface, dashed centre line
  strokeSpline(ctx, path, ROAD_WIDTH + 0.34, ROAD_EDGE);
  strokeSpline(ctx, path, ROAD_WIDTH, ROAD);
  ctx.save();
  ctx.globalAlpha = 0.9;
  strokeSpline(ctx, path, 0.10, '#ffffff', [0.62, 0.52]);
  ctx.restore();

  // printed build pads: a dashed ring with a cross-hair, like a instruction
  // diagram telling a child where the buildings go
  for (const [x, z] of pads) {
    ctx.save();
    ctx.translate(cx(x), cy(z));
    ctx.strokeStyle = 'rgba(255,255,255,0.38)';
    ctx.lineWidth = 5;
    ctx.setLineDash([13, 12]);
    ctx.beginPath();
    ctx.arc(0, 0, 0.98 * PPU, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.13;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, 0.98 * PPU, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.3;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + Math.PI / 4;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 0.62 * PPU, Math.sin(a) * 0.62 * PPU);
      ctx.lineTo(Math.cos(a) * 0.95 * PPU, Math.sin(a) * 0.95 * PPU);
      ctx.stroke();
    }
    ctx.restore();
  }

  // rally chevrons printed into the road surface
  for (const t of postFracs) {
    const p = path.at(t * path.total);
    ctx.save();
    ctx.translate(cx(p.x), cy(p.z));
    ctx.rotate(-p.ang);
    ctx.strokeStyle = 'rgba(74,92,44,0.34)';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(-0.5 * PPU, (i * 0.34 + 0.24) * PPU);
      ctx.lineTo(0, (i * 0.34 - 0.06) * PPU);
      ctx.lineTo(0.5 * PPU, (i * 0.34 + 0.24) * PPU);
      ctx.stroke();
    }
    ctx.restore();
  }

  // scatter: flowers and grass, never on the road or a pad
  const FLOWER_COLS = ['#f26d6d', '#e86ab8', '#8f7ae8', '#f2a03d', '#ffffff'];
  const onRoad = (x, z) => {
    for (let d = 0; d < path.total; d += 0.55) {
      const p = path.at(d);
      if ((p.x - x) ** 2 + (p.z - z) ** 2 < (ROAD_WIDTH * 0.75 + 0.7) ** 2) return true;
    }
    return false;
  };
  const onPad = (x, z) => pads.some(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 < 2.4 ** 2);
  let placed = 0, guard = 0;
  while (placed < 46 && guard++ < 4000) {
    const x = (rnd() - 0.5) * (MAT - 3.4);
    const z = (rnd() - 0.5) * (MAT - 3.4);
    if (onRoad(x, z) || onPad(x, z)) continue;
    if (rnd() < 0.62) flower(ctx, cx(x), cy(z), 11 + rnd() * 7, FLOWER_COLS[(rnd() * 5) | 0]);
    else grassTuft(ctx, cx(x), cy(z), 24 + rnd() * 12);
    placed++;
  }

  // stitched border
  ctx.save();
  const inset = 0.72 * PPU;
  ctx.strokeStyle = FELT_DARK;
  ctx.lineWidth = 10;
  ctx.setLineDash([26, 20]);
  ctx.strokeRect(inset, inset, TEX - inset * 2, TEX - inset * 2);
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(0,0,0,0.20)';
  ctx.lineWidth = 16;
  ctx.strokeRect(6, 6, TEX - 12, TEX - 12);
  ctx.restore();

  // wear: the mat is old, and it is darkest where it has been knelt on
  ctx.save();
  const vg = ctx.createRadialGradient(TEX / 2, TEX / 2, TEX * 0.22, TEX / 2, TEX / 2, TEX * 0.72);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.16)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, TEX, TEX);
  ctx.restore();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  return tex;
}

// ---------------- assembled field ----------------
export function makeField(path, renderer, cfg = {}) {
  const group = new THREE.Group();

  const tex = makeMatTexture(path, cfg);
  if (renderer) tex.anisotropy = renderer.capabilities.getMaxAnisotropy();

  // A mat is fabric: rough, no specular, and it should take shadow crisply.
  const mat = new THREE.Mesh(
    new THREE.PlaneGeometry(MAT, MAT, 1, 1),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.96, metalness: 0 })
  );
  mat.rotation.x = -Math.PI / 2;
  mat.receiveShadow = true;
  group.add(mat);

  // the mat has thickness — a 12mm foam edge you can see at low camera angles
  const edge = new THREE.Mesh(
    new THREE.BoxGeometry(MAT, 0.16, MAT),
    new THREE.MeshStandardMaterial({ color: 0x5d7f36, roughness: 1 })
  );
  edge.position.y = -0.081;
  edge.receiveShadow = true;
  group.add(edge);

  // the bedroom floor the mat is lying on, so the frame isn't void at the edges
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(MAT * 5, MAT * 5),
    new THREE.MeshStandardMaterial({ color: 0x4a3a2e, roughness: 0.9 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.17;
  floor.receiveShadow = true;
  group.add(floor);

  // ---- the bed the Forgotten crawl out from under ----
  // Not decoration: it is the spawn point, and it needs to read as a place
  // things come FROM. A real bed silhouette — mattress, blanket with a hanging
  // flap, pillow, headboard — over a pool of shadow the enemies walk out of.
  const spawn = path.at(0);
  const bed = new THREE.Group();
  const bx = spawn.x - 4.4, bz = spawn.z - 4.2;
  const mattress = new THREE.Mesh(
    new THREE.BoxGeometry(15, 1.7, 9),
    new THREE.MeshStandardMaterial({ color: 0x4a4066, roughness: 0.95 })
  );
  mattress.position.set(bx, 3.8, bz);
  mattress.castShadow = true;
  bed.add(mattress);
  const blanketMat = new THREE.MeshStandardMaterial({ color: 0x6a5a8e, roughness: 1 });
  const blanket = new THREE.Mesh(new THREE.BoxGeometry(15.5, 0.55, 9.4), blanketMat);
  blanket.position.set(bx, 4.85, bz);
  blanket.castShadow = true;
  bed.add(blanket);
  // the flap hanging over the near edge — the thing a kid actually sees
  const flap = new THREE.Mesh(new THREE.BoxGeometry(15.5, 2.6, 0.5), blanketMat);
  flap.position.set(bx, 3.7, bz + 4.75);
  flap.rotation.x = 0.06;
  flap.castShadow = true;
  bed.add(flap);
  const pillow = new THREE.Mesh(
    new THREE.CapsuleGeometry(1.05, 3.4, 6, 10),
    new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 1 })
  );
  pillow.rotation.z = Math.PI / 2;
  pillow.position.set(bx - 4.6, 5.45, bz - 2.6);
  pillow.castShadow = true;
  bed.add(pillow);
  const headboard = new THREE.Mesh(
    new THREE.BoxGeometry(1.0, 6.5, 9.6),
    new THREE.MeshStandardMaterial({ color: 0x2a2238, roughness: 0.9 })
  );
  headboard.position.set(bx - 7.9, 3.25, bz);
  headboard.castShadow = true;
  bed.add(headboard);
  const legMat = new THREE.MeshStandardMaterial({ color: 0x2a2238, roughness: 0.9 });
  for (const [lx, lz] of [[-6.6, -3.8], [6.6, -3.8], [-6.6, 3.8], [6.6, 3.8]]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.75, 3.0, 0.75), legMat);
    leg.position.set(bx + lx, 1.5, bz + lz);
    leg.castShadow = true;
    bed.add(leg);
  }
  group.add(bed);

  // the dark under the bed: an additive-free shadow decal on the mat
  const shadeCv = document.createElement('canvas');
  shadeCv.width = shadeCv.height = 256;
  const sctx = shadeCv.getContext('2d');
  const sg = sctx.createRadialGradient(128, 128, 10, 128, 128, 128);
  sg.addColorStop(0, 'rgba(6,4,16,0.92)');
  sg.addColorStop(0.55, 'rgba(6,4,16,0.55)');
  sg.addColorStop(1, 'rgba(6,4,16,0)');
  sctx.fillStyle = sg;
  sctx.fillRect(0, 0, 256, 256);
  const shade = new THREE.Mesh(
    new THREE.PlaneGeometry(13, 10),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(shadeCv), transparent: true, depthWrite: false,
    })
  );
  shade.rotation.x = -Math.PI / 2;
  shade.position.set(spawn.x - 2.0, 0.012, spawn.z - 2.4);
  shade.renderOrder = 1;
  group.add(shade);

  return { group, mat, bedShade: shade };
}

// Pad world positions, resolved once. (postPositions lives in path.js.)
export function padPositions() { return PADS.map(([x, z]) => ({ x, z })); }
