// ============================================================
// TOYBOX: LAST WATCH — model pipeline.
//
// Lifted, deliberately, from the Age of Toys model loader: the GLB prep
// chain in here represents a lot of hard-won fixes (glass-shell stripping,
// skinned-mesh bounds, low-poly re-tessellation, seam-normal averaging) that
// there is no reason to rediscover. What is NOT lifted is the coupling — this
// module knows nothing about that game's data tables. You hand it a manifest,
// it hands you a registry.
// ============================================================

import * as THREE from 'three';
import { GLTFLoader } from '../assets/lib/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from '../assets/lib/jsm/loaders/DRACOLoader.js';
import { mergeVertices } from '../assets/lib/jsm/utils/BufferGeometryUtils.js';

// all GLBs ship Draco-compressed; one shared decoder serves every loader
let _draco = null;
function makeGLTFLoader() {
  if (!_draco) {
    _draco = new DRACOLoader();
    _draco.setDecoderPath('assets/lib/draco/');
  }
  const loader = new GLTFLoader();
  loader.setDRACOLoader(_draco);
  return loader;
}

// Smoothing pass: mergeVertices + computeVertexNormals, skinning-safe
// (skinIndex/skinWeight ride along through mergeVertices; identical
// co-located vertices collapse so normals average across faces).
function smoothGeometry(geo) {
  geo.deleteAttribute('normal');
  let merged = mergeVertices(geo, 1e-4);
  // legacy generations are extremely low-poly (~500 tris): tessellate and
  // round them so silhouettes read as molded plastic instead of polygons
  const tris = merged.index ? merged.index.count / 3 : merged.attributes.position.count / 3;
  if (tris > 0 && tris < 900) {
    merged = subdivideOnce(subdivideOnce(merged));
    taubinRound(merged, 4);
  } else if (tris < 3000) {
    merged = subdivideOnce(merged);
    taubinRound(merged, 3);
  }
  merged.computeVertexNormals();
  // mergeVertices can't collapse vertices split by UV seams, which leaves
  // hard triangular facets ("cut diamond" look). Average normals across all
  // vertices sharing a position, respecting a crease angle for real edges.
  smoothSeamNormals(merged, 62);
  return merged;
}

// 1:4 linear subdivision â€” every attribute interpolated; skin influences of
// edge midpoints are merged and renormalized so animation doesn't tear
function subdivideOnce(geo) {
  const index = geo.index.array;
  const attrs = geo.attributes;
  const vCount = attrs.position.count;
  const names = Object.keys(attrs);
  const hasSkin = names.includes('skinIndex') && names.includes('skinWeight');
  const out = {};
  for (const n of names) {
    const a = attrs[n];
    out[n] = { itemSize: a.itemSize, data: Array.from(a.array), Type: a.array.constructor, normalized: a.normalized };
  }
  const edgeMid = new Map();
  const midpoint = (i0, i1) => {
    const key = i0 < i1 ? i0 * vCount + i1 : i1 * vCount + i0;
    let m = edgeMid.get(key);
    if (m !== undefined) return m;
    m = out.position.data.length / 3;
    for (const n of names) {
      if (n === 'skinIndex' || n === 'skinWeight') continue;
      const o = out[n], sz = o.itemSize;
      for (let k = 0; k < sz; k++) o.data.push((o.data[i0 * sz + k] + o.data[i1 * sz + k]) / 2);
    }
    if (hasSkin) {
      const si = out.skinIndex, sw = out.skinWeight;
      const infl = new Map();
      for (const i of [i0, i1]) {
        for (let k = 0; k < 4; k++) {
          const w = sw.data[i * 4 + k] * 0.5;
          if (w > 0) {
            const bone = si.data[i * 4 + k];
            infl.set(bone, (infl.get(bone) || 0) + w);
          }
        }
      }
      const top = [...infl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const tw = top.reduce((s, e) => s + e[1], 0) || 1;
      for (let k = 0; k < 4; k++) {
        si.data.push(top[k] ? top[k][0] : 0);
        sw.data.push(top[k] ? top[k][1] / tw : 0);
      }
    }
    edgeMid.set(key, m);
    return m;
  };
  const newIndex = [];
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
    newIndex.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  const g2 = new THREE.BufferGeometry();
  for (const n of names) {
    const o = out[n];
    g2.setAttribute(n, new THREE.BufferAttribute(new o.Type(o.data), o.itemSize, o.normalized));
  }
  g2.setIndex(newIndex);
  return g2;
}

// Taubin Î»/Î¼ smoothing (rounds without shrinking). Vertices that share a
// position (UV-seam splits) are fused into one smoothing node â€” no cracks.
function taubinRound(geo, iterations = 4, lambda = 0.5, mu = -0.53) {
  const pos = geo.attributes.position;
  const idx = geo.index.array;
  const n = pos.count;
  // group co-located vertices
  const groupOf = new Int32Array(n);
  const groups = [];
  {
    const seen = new Map();
    for (let i = 0; i < n; i++) {
      const k = `${(pos.getX(i) * 1e4) | 0}_${(pos.getY(i) * 1e4) | 0}_${(pos.getZ(i) * 1e4) | 0}`;
      let g = seen.get(k);
      if (g === undefined) { g = groups.length; groups.push([]); seen.set(k, g); }
      groupOf[i] = g;
      groups[g].push(i);
    }
  }
  const gN = groups.length;
  const adj = Array.from({ length: gN }, () => new Set());
  for (let t = 0; t < idx.length; t += 3) {
    const a = groupOf[idx[t]], b = groupOf[idx[t + 1]], c = groupOf[idx[t + 2]];
    if (a !== b) { adj[a].add(b); adj[b].add(a); }
    if (b !== c) { adj[b].add(c); adj[c].add(b); }
    if (a !== c) { adj[a].add(c); adj[c].add(a); }
  }
  let cur = new Float32Array(gN * 3);
  let nxt = new Float32Array(gN * 3);
  for (let g = 0; g < gN; g++) {
    const i = groups[g][0];
    cur[g * 3] = pos.getX(i); cur[g * 3 + 1] = pos.getY(i); cur[g * 3 + 2] = pos.getZ(i);
  }
  const pass = (from, to, f) => {
    for (let g = 0; g < gN; g++) {
      const nb = adj[g];
      if (!nb.size) {
        to[g * 3] = from[g * 3]; to[g * 3 + 1] = from[g * 3 + 1]; to[g * 3 + 2] = from[g * 3 + 2];
        continue;
      }
      let ax = 0, ay = 0, az = 0;
      for (const j of nb) { ax += from[j * 3]; ay += from[j * 3 + 1]; az += from[j * 3 + 2]; }
      ax /= nb.size; ay /= nb.size; az /= nb.size;
      to[g * 3] = from[g * 3] + f * (ax - from[g * 3]);
      to[g * 3 + 1] = from[g * 3 + 1] + f * (ay - from[g * 3 + 1]);
      to[g * 3 + 2] = from[g * 3 + 2] + f * (az - from[g * 3 + 2]);
    }
  };
  for (let it = 0; it < iterations; it++) {
    pass(cur, nxt, lambda); [cur, nxt] = [nxt, cur];
    pass(cur, nxt, mu); [cur, nxt] = [nxt, cur];
  }
  for (let g = 0; g < gN; g++) {
    for (const i of groups[g]) pos.setXYZ(i, cur[g * 3], cur[g * 3 + 1], cur[g * 3 + 2]);
  }
  pos.needsUpdate = true;
}

function smoothSeamNormals(geo, creaseDeg = 62) {
  const pos = geo.attributes.position, norm = geo.attributes.normal;
  if (!pos || !norm) return;
  const cosCrease = Math.cos((creaseDeg * Math.PI) / 180);
  const groups = new Map();
  const keyOf = (i) =>
    `${(pos.getX(i) * 1e4) | 0}_${(pos.getY(i) * 1e4) | 0}_${(pos.getZ(i) * 1e4) | 0}`;
  for (let i = 0; i < pos.count; i++) {
    const k = keyOf(i);
    let g = groups.get(k);
    if (!g) groups.set(k, (g = []));
    g.push(i);
  }
  const nx = new Float32Array(pos.count), ny = new Float32Array(pos.count), nz = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) { nx[i] = norm.getX(i); ny[i] = norm.getY(i); nz[i] = norm.getZ(i); }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    for (const i of g) {
      let ax = 0, ay = 0, az = 0;
      for (const j of g) {
        const dot = nx[i] * nx[j] + ny[i] * ny[j] + nz[i] * nz[j];
        if (dot >= cosCrease) { ax += nx[j]; ay += ny[j]; az += nz[j]; } // same smoothing group
      }
      const l = Math.hypot(ax, ay, az) || 1;
      norm.setXYZ(i, ax / l, ay / l, az / l);
    }
  }
  norm.needsUpdate = true;
}

function prepareScene(scene) {
  // some generated models ship with a glassy transmissive shell around the
  // painted figure â€” that's the "made of diamonds" look. If an opaque core
  // exists, strip the shell; if the whole model is glass, solidify it.
  const meshes = [];
  scene.traverse((n) => { if (n.isMesh) meshes.push(n); });
  const isGlassy = (n) => {
    const mats = Array.isArray(n.material) ? n.material : [n.material];
    return mats.every((m) => (m.transmission || 0) > 0.4 || m.opacity < 0.55 || m.transparent === true && m.opacity < 0.85);
  };
  const shells = meshes.filter(isGlassy);
  if (shells.length && shells.length < meshes.length) {
    for (const s of shells) s.removeFromParent();
  } else if (shells.length) {
    for (const s of shells) {
      const mats = Array.isArray(s.material) ? s.material : [s.material];
      for (const m of mats) {
        if (m.transmission !== undefined) m.transmission = 0;
        m.transparent = false;
        m.opacity = 1;
        m.needsUpdate = true;
      }
    }
  }

  scene.traverse((n) => {
    if (n.isMesh) {
      n.geometry = smoothGeometry(n.geometry);
      n.castShadow = true;
      n.frustumCulled = false; // skinned meshes pop out of stale bounds otherwise
      const mats = Array.isArray(n.material) ? n.material : [n.material];
      for (const m of mats) {
        // toys are plastic, not gemstones: kill metalness, soften gloss,
        // and mute the baked emissive glow (models arrive self-illuminated)
        if (m.transmission !== undefined && m.transmission > 0) { m.transmission = 0; m.transparent = false; m.opacity = 1; }
        if (m.metalness !== undefined) m.metalness = Math.min(m.metalness, 0.12);
        if (m.roughness !== undefined) m.roughness = Math.max(m.roughness, 0.42);
        if (m.emissive) m.emissiveIntensity = Math.min(m.emissiveIntensity ?? 1, 0.18);
        m.envMapIntensity = 0.55;
        m.needsUpdate = true;
      }
    }
  });
}

// Skinned-aware bounds: rigged exports often scale the skeleton relative to
// the bind geometry, so plain setFromObject under- or over-measures. Use the
// bone-aware SkinnedMesh bounding box instead.
function measureBounds(scene) {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  scene.traverse((n) => {
    if (n.isSkinnedMesh) {
      n.computeBoundingBox(); // bone-aware, lands on the mesh itself
      tmp.copy(n.boundingBox).applyMatrix4(n.matrixWorld);
      box.union(tmp);
    } else if (n.isMesh) {
      if (!n.geometry.boundingBox) n.geometry.computeBoundingBox();
      tmp.copy(n.geometry.boundingBox).applyMatrix4(n.matrixWorld);
      box.union(tmp);
    }
  });
  return box;
}

// Normalize to target height and ground at y=0: wrap in a group scaled so
// bounding height == targetHeight, then lift so bbox min sits on the floor.
function normalizeToHeight(scene, targetHeight) {
  const box = measureBounds(scene);
  const size = new THREE.Vector3();
  box.getSize(size);
  const s = targetHeight / Math.max(size.y, 1e-6);
  const wrap = new THREE.Group();
  wrap.add(scene);
  scene.scale.setScalar(s);
  scene.position.set(
    -(box.min.x + size.x / 2) * s,
    -box.min.y * s,
    -(box.min.z + size.z / 2) * s
  );
  return wrap;
}

// ---------------- moulded base-disc removal ----------------
// The knights GLBs were baked standing on toy display discs. Real toys have
// them; toys that have COME TO LIFE should not — the disc reads as feet welded
// to a stand (Kyle's call). The disc is baked into the one merged mesh, so we
// cut it out: drop every triangle whose three corners all sit inside the
// bottom slab of the model, then let normalizeToHeight re-ground the feet.
// Cut heights were measured per model from vertex-density profiles (the disc
// shows as a full-width band at the very bottom; feet are narrow columns above
// it). Fractions are of total geometry height above bbox.min.y.
// ⚠️ dragon has NO disc (it flies; its bottom band is tail/claw geometry) —
// deliberately absent from this table. Verify visually before ever adding it.
const BASE_DISC_CUT = {
  knight: 0.032, crossbow: 0.062, charger: 0.036, paladin: 0.046,
  // the plains bakes: the brave stood on a clear plate (bottom face at 0, top
  // face at 0.04 full-width, legs at 24% width above), the worker on a low oval
  brave: 0.055, 'worker-plains': 0.048,
};
function pruneBaseDisc(scene, frac) {
  scene.traverse((n) => {
    if (!n.isMesh || !n.geometry || n.geometry.attributes.position.count < 1000) return;
    const geo = n.geometry;
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const cutY = bb.min.y + (bb.max.y - bb.min.y) * frac;
    const pos = geo.attributes.position;
    const idx = geo.index;
    const below = (vi) => pos.getY(vi) < cutY;
    if (idx) {
      const keep = [];
      for (let t = 0; t < idx.count; t += 3) {
        const a = idx.getX(t), b = idx.getX(t + 1), c = idx.getX(t + 2);
        if (below(a) && below(b) && below(c)) continue; // disc slab triangle
        keep.push(a, b, c);
      }
      geo.setIndex(keep);
    } else {
      // non-indexed: rebuild every attribute skipping slab triangles
      const attrs = Object.entries(geo.attributes);
      const keepIdx = [];
      for (let t = 0; t < pos.count; t += 3) {
        if (below(t) && below(t + 1) && below(t + 2)) continue;
        keepIdx.push(t, t + 1, t + 2);
      }
      for (const [name, attr] of attrs) {
        const out = new Float32Array(keepIdx.length * attr.itemSize);
        keepIdx.forEach((vi, k) => {
          for (let c = 0; c < attr.itemSize; c++) out[k * attr.itemSize + c] = attr.array[vi * attr.itemSize + c];
        });
        geo.setAttribute(name, new THREE.BufferAttribute(out, attr.itemSize));
      }
    }
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  });
}


// ---------------- public loading API ----------------
//
// Manifest entries come in two shapes, matching how the source art was made:
//   { dir, model: 'model.glb', targetHeight }            static mesh
//   { dir, clips: ['idle','walk',...], targetHeight }    one GLB per clip,
//                                                        same rig in each
// A failed load is never fatal: the caller gets a `failures` list and the
// view layer substitutes a labelled placeholder, so a missing file costs you
// one toy rather than the whole session.
export async function loadModels(manifest, onProgress) {
  const loader = makeGLTFLoader();
  const registry = {};
  const failures = [];
  const jobs = [];
  let done = 0, total = 0;
  const tick = (label) => { done++; onProgress && onProgress(done, total, label); };

  for (const [key, man] of Object.entries(manifest)) {
    if (man.model) {
      total++;
      jobs.push((async () => {
        try {
          const gltf = await loader.loadAsync(`${man.dir}/${man.model}`);
          prepareScene(gltf.scene);
          if (BASE_DISC_CUT[key]) pruneBaseDisc(gltf.scene, BASE_DISC_CUT[key]);
          registry[key] = {
            proto: normalizeToHeight(gltf.scene, man.targetHeight),
            clips: {}, rigless: true, height: man.targetHeight,
          };
        } catch (e) {
          console.warn(`[lib] ${key}/${man.model} failed`, e);
          failures.push(key);
        }
        tick(key);
      })());
      continue;
    }
    total += man.clips.length;
    jobs.push((async () => {
      const clips = {};
      let base = null;
      await Promise.all(man.clips.map(async (clipName) => {
        try {
          const gltf = await loader.loadAsync(`${man.dir}/${clipName}.glb`);
          if (gltf.animations && gltf.animations.length) {
            const c = gltf.animations[0];
            c.name = clipName;
            clips[clipName] = c;
          }
          if (clipName === 'idle' || !base) base = gltf.scene;
        } catch (e) {
          console.warn(`[lib] ${key}/${clipName}.glb failed`, e);
          failures.push(`${key}/${clipName}`);
        }
        tick(`${key}/${clipName}`);
      }));
      if (base && clips.idle) {
        prepareScene(base);
        registry[key] = {
          proto: normalizeToHeight(base, man.targetHeight),
          clips, rigless: false, height: man.targetHeight,
        };
      } else {
        failures.push(key);
      }
    })());
  }
  await Promise.all(jobs);
  return { registry, failures };
}

// Buildings are single static GLBs sized by ground footprint rather than
// height — a tower and a chest want to agree on how much mat they occupy,
// not on how tall they are.
export async function loadProps(manifest, onProgress) {
  const loader = makeGLTFLoader();
  const registry = {};
  const failures = [];
  let done = 0;
  const total = Object.keys(manifest).length;
  await Promise.all(Object.entries(manifest).map(async ([key, man]) => {
    try {
      const gltf = await loader.loadAsync(man.file);
      prepareScene(gltf.scene);
      registry[key] = { proto: normalizeToFootprint(gltf.scene, man.footprint), footprint: man.footprint };
    } catch (e) {
      console.warn(`[lib] prop ${key} failed`, e);
      failures.push(key);
    }
    done++; onProgress && onProgress(done, total, key);
  }));
  return { registry, failures };
}

// Footprint normalisation: scale so the larger ground dimension matches, base
// grounded at y=0, centred on its own footprint so it can be dropped straight
// onto a pad position.
export function normalizeToFootprint(scene, footprint) {
  const box = measureBounds(scene);
  const size = new THREE.Vector3();
  box.getSize(size);
  const s = footprint / Math.max(size.x, size.z, 1e-6);
  const wrap = new THREE.Group();
  wrap.add(scene);
  scene.scale.setScalar(s);
  scene.position.set(
    -(box.min.x + size.x / 2) * s,
    -box.min.y * s,
    -(box.min.z + size.z / 2) * s
  );
  wrap.userData.height = size.y * s;
  return wrap;
}

// SkeletonUtils.clone equivalent: clone the hierarchy and rebind skeletons to
// the cloned bones. Geometry and materials stay shared, so a 30-figure squad
// costs one geometry upload, not thirty.
export function cloneSkinned(source) {
  const cloneLookup = new Map();
  const clone = source.clone(true);
  (function parallel(a, b) {
    cloneLookup.set(a, b);
    for (let i = 0; i < a.children.length; i++) parallel(a.children[i], b.children[i]);
  })(source, clone);
  clone.traverse((node) => {
    if (!node.isSkinnedMesh) return;
    let srcMesh = null;
    for (const [s, c] of cloneLookup) if (c === node) { srcMesh = s; break; }
    if (!srcMesh) return;
    const skeleton = srcMesh.skeleton;
    node.skeleton = skeleton.clone();
    node.skeleton.bones = skeleton.bones.map((b) => cloneLookup.get(b) || b);
    node.bind(node.skeleton, srcMesh.bindMatrix.clone());
  });
  return clone;
}

export { measureBounds, normalizeToHeight, prepareScene };
