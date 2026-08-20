// ============================================================
// TOYBOX: LAST WATCH — the view.
//
// Renders whatever the sim says, and never talks back. State flows one way:
// sim state is read each frame; sim.events are drained for one-shot moments.
// The lighting rig, tone mapping and post pass are the Toybox Tactics numbers
// verbatim — this game must look like it lives on the same shelf.
//
// ui.js owns the DOM. This file owns the scene, the picking, THE HAND, the
// cinematics, and the sfx/vfx wiring. The sim owns the truth. The sim is
// constructed AFTER the title screen — that's where difficulty comes from.
// ============================================================

import * as THREE from 'three';
import { Sim } from './sim.js';
import { buildPath, coverage } from './path.js';
import { makeField, padPositions } from './field.js';
import { loadModels, loadProps, cloneSkinned } from './lib.js';
import { UNIT_MANIFEST, PROP_MANIFEST, TOWERS, SQUADS, PADS, WAVES, POSTS, POSTS_EXTRA, HAND, MAPS } from './data.js';
import { Post } from './post.js';
import { VFX } from './vfx.js';
import { SFX } from './sfx.js';
import { initUI, initTitle, uiState, writeSave, readPrefs } from './ui.js';

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------- renderer (Toybox numbers) ----------------
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.getElementById('view').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a1430);
scene.fog = new THREE.Fog(0x1a1430, 60, 140);

const hemi = new THREE.HemisphereLight(0xfff2dd, 0x3a3560, 0.75);
scene.add(hemi);
const lamp = new THREE.DirectionalLight(0xffdfae, 1.6);
lamp.position.set(-30, 42, -18);
lamp.castShadow = true;
lamp.shadow.mapSize.set(2048, 2048);
lamp.shadow.camera.left = -30; lamp.shadow.camera.right = 30;
lamp.shadow.camera.top = 30; lamp.shadow.camera.bottom = -30;
lamp.shadow.camera.far = 130;
lamp.shadow.bias = -0.0005;
scene.add(lamp);
const moon = new THREE.DirectionalLight(0x7fa0ff, 0.35);
moon.position.set(35, 25, 30);
scene.add(moon);
// ⚠️ keep the rim LOW (0.22) — at 0.5 it flattens the whole board (Toybox capture)
const rim = new THREE.DirectionalLight(0xbfd8ff, 0.22);
rim.position.set(18, 16, -34);
scene.add(rim);

// PMREM "bedroom" environment — plastic gets soft reflections, not gem glints
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = new THREE.Scene();
  const room = new THREE.Mesh(
    new THREE.BoxGeometry(20, 12, 20),
    new THREE.MeshBasicMaterial({ color: 0x271f47, side: THREE.BackSide })
  );
  room.position.y = 5;
  env.add(room);
  const lampBall = new THREE.Mesh(new THREE.SphereGeometry(2.2, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffdfae }));
  lampBall.position.set(-6, 8, -4);
  env.add(lampBall);
  const moonPanel = new THREE.Mesh(new THREE.PlaneGeometry(6, 5), new THREE.MeshBasicMaterial({ color: 0x6f90e8 }));
  moonPanel.position.set(8, 6, 7);
  moonPanel.lookAt(0, 4, 0);
  env.add(moonPanel);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshBasicMaterial({ color: 0x5c8f46 }));
  floor.rotation.x = -Math.PI / 2;
  env.add(floor);
  scene.environment = pmrem.fromScene(env, 0.04).texture;
  pmrem.dispose();
}

// Telephoto miniature framing: long lens + high angle is what makes a
// tilt-shifted board read as a real toy table instead of a video game map.
const camera = new THREE.PerspectiveCamera(27, innerWidth / innerHeight, 0.5, 500);
camera.position.set(0, 31, 37);
camera.lookAt(0, 0, 1.8);
const post = new Post(renderer, scene, camera);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  post.resize && post.resize();
});

// ---------------- world ----------------
// There are three floors now, so the world is REBUILDABLE. It is built once at
// module load (the playmat, so boot and the title screen have a room to stand
// in) and rebuilt by useMap() the moment the player picks a different one.
// These are `let` on purpose: every closure below reads the binding, not a
// captured object, so a rebuild is seen everywhere without rewiring.
let MAPKEY = 'playmat';
let path = buildPath(MAPS.playmat.path);
let pads = MAPS.playmat.pads.map(([x, z]) => ({ x, z }));
let field = makeField(path, renderer, MAPS.playmat);
scene.add(field.group);

// posts are MUTABLE: the Forward Post card reveals real spots (POSTS_EXTRA)
let posts = MAPS.playmat.posts.map((t) => {
  const p = path.at(t * path.total);
  return { x: p.x, z: p.z, ang: p.ang, t };
});

function useMap(key) {
  const k = MAPS[key] ? key : 'playmat';
  MAPKEY = k;
  const cfg = MAPS[k];
  path = buildPath(cfg.path);
  pads = cfg.pads.map(([x, z]) => ({ x, z }));
  posts = cfg.posts.map((t) => {
    const p = path.at(t * path.total);
    return { x: p.x, z: p.z, ang: p.ang, t };
  });
  scene.remove(field.group);
  field = makeField(path, renderer, cfg);
  scene.add(field.group);
  // the chest is placed during boot, before a map is chosen — move it
  if (chestMesh) { const e = path.at(path.total); chestMesh.position.set(e.x, 0, e.z + 1.2); }
}
const extraPostMarkers = [];

const params = new URLSearchParams(location.search);
const AUTO = params.get('auto') === '1';

const fx = new VFX(scene);
const sfx = new SFX();
sfx.setListener(0, 0);

let sim = null;
let ui = null;
let registry = null;
let props = null;
let chestMesh = null;
let chestPulse = 0;
let cine = null; // { mode: 'win'|'loss', t }

// ---------------- view pools ----------------
const enemyViews = new Map();
const towerViews = new Map();
const squadViews = new Map();
const shotViews = new Map();
const dying = [];
const fallen = [];   // where the Forgotten went down -- the ending gathers them
const zaps = [];
const windKeys = new Map(); // tower id -> { group, t }
let marbleMesh = null;

const shotGeo = new THREE.SphereGeometry(1, 10, 8);
function shotMesh(s) {
  const m = new THREE.Mesh(shotGeo, new THREE.MeshBasicMaterial({ color: s.color }));
  m.scale.setScalar((s.size || 0.1) * 1.6);
  return m;
}

// a toy domino: white slab, black band, standing on end
const dominoGeo = new THREE.BoxGeometry(0.5, 0.72, 0.16);
const dominoMat = new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.35 });
const dominoBand = new THREE.MeshStandardMaterial({ color: 0x2a2430, roughness: 0.4 });
function dominoView() {
  const wrap = new THREE.Group();
  const body = new THREE.Mesh(dominoGeo, dominoMat);
  body.position.y = 0.36;
  body.castShadow = true;
  wrap.add(body);
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.06, 0.17), dominoBand);
  band.position.y = 0.36;
  wrap.add(band);
  return { root: wrap, mixer: null, actions: {}, playing: 'idle' };
}

function unitView(key, scale = 1) {
  if (key === 'domino') return dominoView();
  const rec = registry[key];
  const wrap = new THREE.Group();
  if (!rec) {
    const mi = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.16, 0.3, 4, 8),
      new THREE.MeshStandardMaterial({ color: 0xb0a8d8, roughness: 0.8 })
    );
    mi.position.y = 0.3; mi.castShadow = true;
    wrap.add(mi);
    return { root: wrap, mixer: null, actions: {}, playing: 'idle' };
  }
  const inst = cloneSkinned(rec.proto);
  inst.scale.multiplyScalar(scale);
  wrap.add(inst);
  let mixer = null; const actions = {};
  const clipNames = Object.keys(rec.clips);
  if (clipNames.length) {
    mixer = new THREE.AnimationMixer(inst);
    for (const n of clipNames) {
      actions[n] = mixer.clipAction(rec.clips[n]);
      if (n === 'idle' || n === 'walk') actions[n].setLoop(THREE.LoopRepeat);
      else { actions[n].setLoop(THREE.LoopOnce); actions[n].clampWhenFinished = true; }
    }
    (actions.idle || actions[clipNames[0]]).play();
  }
  return { root: wrap, mixer, actions, playing: 'idle' };
}

function play(v, name) {
  if (!v.mixer || v.playing === name || !v.actions[name]) return;
  const prev = v.actions[v.playing];
  const next = v.actions[name];
  next.reset().fadeIn(0.12).play();
  if (prev) prev.fadeOut(0.12);
  v.playing = name;
}

function towerView(t) {
  const old = towerViews.get(t.id);
  if (old) scene.remove(old.root);
  const def = TOWERS[t.key];
  const root = new THREE.Group();
  const rec = props[t.key];
  if (rec) {
    const inst = cloneSkinned(rec.proto);
    inst.scale.multiplyScalar(1 + (t.level - 1) * 0.09);
    root.add(inst);
  } else {
    const mi = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 1.2, 1.4),
      new THREE.MeshStandardMaterial({ color: def.tint, roughness: 0.8 })
    );
    mi.position.y = 0.6; mi.castShadow = true;
    root.add(mi);
  }
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.95, 1.15, 28),
    new THREE.MeshBasicMaterial({ color: def.tint, transparent: true, opacity: 0.55, depthWrite: false })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.02;
  root.add(ring);
  for (let i = 1; i < t.level; i++) {
    const pip = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 8, 6),
      new THREE.MeshBasicMaterial({ color: def.tint })
    );
    pip.position.set(-0.45 + i * 0.3, 0.12, 1.05);
    root.add(pip);
  }
  root.position.set(t.x, 0, t.z);
  scene.add(root);
  towerViews.set(t.id, { root, level: t.level });
  return root;
}

// ---------------- rings, reach line ----------------
const hoverRing = new THREE.Mesh(
  new THREE.RingGeometry(0.85, 1.0, 48),
  new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false })
);
hoverRing.rotation.x = -Math.PI / 2;
hoverRing.position.y = 0.03;
hoverRing.visible = false;
scene.add(hoverRing);

const rangeRing = new THREE.Mesh(
  new THREE.RingGeometry(0.96, 1.0, 64),
  new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false })
);
rangeRing.rotation.x = -Math.PI / 2;
rangeRing.position.y = 0.04;
rangeRing.visible = false;
scene.add(rangeRing);
function showRangeAt(x, z, r, color) {
  rangeRing.position.x = x; rangeRing.position.z = z;
  rangeRing.scale.setScalar(r);
  rangeRing.material.color.set(color);
  rangeRing.visible = true;
}
function hideRange() { rangeRing.visible = false; }

// the bed-frame line: where the hand's reach ends, shown while a verb is armed
const reachLine = (() => {
  const p = path.at(HAND.reach * path.total);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(3.6, 0.22),
    new THREE.MeshBasicMaterial({ color: 0xff8a7a, transparent: true, opacity: 0.65, depthWrite: false })
  );
  m.rotation.x = -Math.PI / 2;
  m.rotation.z = -p.ang + Math.PI / 2;
  m.position.set(p.x, 0.045, p.z);
  m.visible = false;
  scene.add(m);
  return m;
})();

// ---------------- THE HAND (placeholder art, real foley — §6) ----------------
function makeHand() {
  const hand = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xe8b890, roughness: 0.6 });
  const palm = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.42, 1.4), skin);
  palm.castShadow = true;
  hand.add(palm);
  const finger = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.9, 4, 10), skin);
  finger.rotation.x = Math.PI / 2;
  finger.position.set(-0.28, -0.05, 1.05);
  finger.castShadow = true;
  hand.add(finger);
  const cuff = new THREE.Mesh(
    new THREE.CylinderGeometry(0.62, 0.7, 0.8, 12),
    new THREE.MeshStandardMaterial({ color: 0x7a9ac9, roughness: 0.9 })
  );
  cuff.rotation.x = Math.PI / 2.6;
  cuff.position.set(0.1, 0.45, -1.15);
  hand.add(cuff);
  hand.visible = false;
  scene.add(hand);
  return hand;
}
const hand = makeHand();
const hand2 = makeHand(); // the ending needs both hands
let handAnim = null;
function strikeHand(x, z) {
  handAnim = { x, z, t: 0 };
  hand.visible = true;
}

// ---------------- event wiring (sfx §13 + vfx) ----------------
const SHOT_SOUND = { dart: 'pop', bolt: 'twang', arrow: 'twang', shell: 'thud', zap: 'whir' };
function onEvent(e) {
  switch (e.type) {
    case 'build': {
      fx.buildDust(e.x, e.z);
      sfx.playAt('place', e.x, e.z);
      const t = sim.towers.find((v) => v.x === e.x && v.z === e.z);
      if (t) towerView(t);
      break;
    }
    case 'upgrade': {
      fx.promote(e.x, e.z);
      const t = sim.towers.find((v) => v.x === e.x && v.z === e.z);
      if (t) towerView(t);
      break;
    }
    case 'sell':
      for (const [id, v] of towerViews) if (!sim.towers.some((t) => t.id === id)) { scene.remove(v.root); towerViews.delete(id); }
      fx.puff(e.x, 0.5, e.z);
      break;
    case 'deploy': case 'dominoes': {
      // ⚠️ this used to take sim.squads[last] and hope. It holds for one click per
      // frame, which is all the UI can do — but deploy TWO in a single frame and
      // the last squad got every view while the others rendered nothing at all
      // (seen while testing four squads in one tick). The event names its squad.
      const s = e.sid != null ? sim.squads.find((q) => q.id === e.sid) : sim.squads[sim.squads.length - 1];
      if (!s) break;
      for (const f of s.figs) {
        const v = unitView(SQUADS[s.key].model);
        v.root.position.set(f.x, 0, f.z);
        v.root.rotation.y = f.ang;
        scene.add(v.root);
        squadViews.set(f.id, { ...v, f, key: s.key });
        fx.spawnPop(f.x, f.z, SQUADS[s.key].tint);
      }
      sfx.playAt('place', e.x, e.z);
      if (e.type === 'dominoes') { sfx.playAt('clatter', e.x, e.z); }
      break;
    }
    case 'revive': {
      const s = sim.squads.find((x) => x.post === e.post);
      if (!s) break;
      for (const f of s.figs) {
        if (squadViews.has(f.id)) continue;
        const v = unitView(SQUADS[s.key].model);
        v.root.position.set(f.x, 0, f.z);
        scene.add(v.root);
        squadViews.set(f.id, { ...v, f, key: s.key });
        fx.heal(f.x, f.z);
      }
      sfx.play('whump');
      break;
    }
    case 'shoot':
      if (e.tower) fx.muzzle(e.x, e.y, e.z, e.color);
      sfx.playAt(SHOT_SOUND[e.kind] || 'pop', e.x, e.z, 90);
      break;
    case 'hit':
      fx.hit(e.x, e.y, e.z, e.color, e.dmg >= 30 ? 9 : 5);
      if (!REDUCED && e.dmg >= 30) fx.damageNumber(e.x, e.y + 0.35, e.z, Math.round(e.dmg), e.color);
      break;
    case 'melee':
      sfx.playAt('bonk', e.x, e.z, 110);
      break;
    case 'boom':
      fx.explosion(e.x, e.z, e.r);
      sfx.playAt('thud', e.x, e.z);
      break;
    case 'impact':
      fx.hit(e.x, e.y, e.z, e.color, 4);
      break;
    case 'zap': {
      const pts = e.pts.map((p) => new THREE.Vector3(p.x, p.y, p.z));
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: e.color, transparent: true, opacity: 0.9 })
      );
      scene.add(line);
      zaps.push({ line, t: 0 });
      sfx.playAt('whir', e.pts[0].x, e.pts[0].z, 140);
      break;
    }
    case 'death':
      fx.death(e.x, e.z, { shapes: ['brick', 'cube'], colors: [0xb8b0c8, 0x8a80a8, 0xd8c49a] });
      sfx.playAt('clatter', e.x, e.z, 70);
      if (e.boss) { fx.shockwave(e.x, e.z, 4, 0xffe0b0, 0.7); sfx.play('crash'); }
      break;
    case 'figdeath':
      fx.puff(e.x, 0.4, e.z, 0xcfc8e8, 7);
      sfx.playAt('whump', e.x, e.z, 90);
      break;
    case 'leak': {
      // one music-box note, flat — something small being lost (§13)
      fx.shockwave(e.x, e.z, 3.2, 0xff8a7a, 0.7);
      sfx.pluck(311, { gain: 0.22, dur: 1.6 });
      chestPulse = 1;
      const fl = document.getElementById('flash');
      fl.classList.remove('on'); void fl.offsetWidth; fl.classList.add('on');
      break;
    }
    case 'flick':
      strikeHand(e.x, e.z);
      fx.hit(e.x, 0.5, e.z, 0xffe0b0, 12);
      fx.shockwave(e.x, e.z, 2.2, 0xffe0b0, 0.45);
      sfx.play('thud');
      setTimeout(() => sfx.playAt('clatter', e.x, e.z), 160);
      break;
    case 'wind': {
      // a golden wind-up key spins above the tower for the duration
      const g = new THREE.Group();
      const gold = new THREE.MeshStandardMaterial({ color: 0xf7d06a, roughness: 0.3, metalness: 0.35 });
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 8), gold);
      g.add(stem);
      const bow = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.055, 8, 16), gold);
      bow.position.y = 0.42;
      g.add(bow);
      g.position.set(e.x, 2.1, e.z);
      scene.add(g);
      windKeys.set(e.id, { group: g, t: HAND.wind.dur });
      sfx.play('whir'); sfx.play('research');
      break;
    }
    case 'marblestart': {
      marbleMesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.55, 20, 14),
        new THREE.MeshStandardMaterial({ color: 0x9fd0e8, roughness: 0.08, metalness: 0.1, envMapIntensity: 1.2 })
      );
      marbleMesh.castShadow = true;
      scene.add(marbleMesh);
      sfx.thunder(); // glass rumble, more felt than heard
      break;
    }
    case 'marbleend':
      if (marbleMesh) { fx.shockwave(sim.chest.x, sim.chest.z, 2.4, 0x9fd0e8, 0.5); scene.remove(marbleMesh); marbleMesh = null; }
      sfx.playAt('jingle', sim.chest.x, sim.chest.z);
      break;
    case 'sleep':
      fx.puff(e.x, 0.5, e.z, 0xc9a0ff, 5);
      sfx.playAt('squeak', e.x, e.z, 200);
      break;
    case 'wake':
      fx.puff(e.x, 0.4, e.z, 0xfff0c8, 3);
      break;
    case 'siege':
      fx.shockwave(e.x, e.z, 2.6, 0x9fb0c8, 0.6);
      sfx.playAt('crash', e.x, e.z);
      break;
    case 'summon':
      fx.puff(e.x, 0.4, e.z, 0x8a80a8, 8);
      break;
    case 'heal':
      fx.heal(e.x, e.z);
      break;
    case 'wavestart': {
      sfx.play('charge');
      const w = e.wave;
      sfx.setAge(w <= 5 ? 1 : w <= 12 ? 2 : w <= 19 ? 3 : 4); // the soundtrack thickens
      break;
    }
    case 'waveend':
      sfx.play('trade');
      break;
    case 'callearly':
      sfx.play('command');
      break;
    case 'card':
      if (e.id === 'extrapost' || (sim.cards.filter((c) => c === 'extrapost').length > extraPostMarkers.length)) addExtraPosts();
      break;
    case 'draft':
      if (!AUTO && ui) ui.showDraft(e.offer);
      break;
  }
}

// Forward Post: reveal the next hidden rally spot, with a printed-look marker
function addExtraPosts() {
  while (extraPostMarkers.length < Math.min(sim.mods.extraPosts, POSTS_EXTRA.length)) {
    const t = POSTS_EXTRA[extraPostMarkers.length];
    const p = path.at(t * path.total);
    posts.push({ x: p.x, z: p.z, ang: p.ang, t });
    const marker = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.72, 6),
      new THREE.MeshBasicMaterial({ color: 0xa0e8b4, transparent: true, opacity: 0.7, depthWrite: false })
    );
    marker.rotation.x = -Math.PI / 2;
    marker.position.set(p.x, 0.035, p.z);
    scene.add(marker);
    extraPostMarkers.push(marker);
    fx.confetti && !REDUCED && fx.confetti(p.x, p.z);
  }
}

// ---------------- per-frame sync ----------------
function sync(dt) {
  for (const e of sim.enemies) {
    if (e.dead || enemyViews.has(e.id)) continue;
    const v = unitView(e.key, e.def.scale || 1);
    v.e = e; v.bob = e.id % 7;
    scene.add(v.root);
    enemyViews.set(e.id, v);
    play(v, 'walk');
  }
  for (const [id, v] of enemyViews) {
    const e = v.e;
    if (e.dead) {
      enemyViews.delete(id);
      // §15 needs Forgotten ON THE ROAD to gather at the end. Their views are
      // recycled seconds after they fall, so remember where each one went down.
      fallen.push({ key: e.key, x: e.x, z: e.z });
      if (fallen.length > 40) fallen.shift();
      dying.push({ root: v.root, t: 0, spin: ((id % 5) - 2) * 1.2 });
      continue;
    }
    let y = e.y || 0;
    if (!v.mixer) {
      v.bob += dt * (e.def.wheels ? 14 : 7);
      y += Math.abs(Math.sin(v.bob)) * (e.def.wheels ? 0.02 : 0.05);
      if (e.def.spin) v.root.rotation.y += dt * 6;
    }
    v.root.rotation.z = e.daze > 0 ? Math.sin(e.daze * 12) * 0.35 : 0;
    v.root.position.set(e.x, y, e.z);
    if (!e.def.spin) v.root.rotation.y = e.ang;
    if (v.mixer) { play(v, e.blocker ? 'attack' : 'walk'); v.mixer.update(dt); }
  }
  // squads — including cleanup of figs whose squad is gone (dominoes at waveend)
  const liveFigs = new Set();
  for (const s of sim.squads) for (const f of s.figs) liveFigs.add(f.id);
  for (const [id, v] of squadViews) {
    const f = v.f;
    if (!liveFigs.has(id) && !f.dead) {
      squadViews.delete(id);
      dying.push({ root: v.root, t: 0.3, spin: 0.6 });
      continue;
    }
    if (f.dead) {
      if (v.actions.death) {
        play(v, 'death');
        v.mixer && v.mixer.update(dt);
        if ((v.deadT = (v.deadT || 0) + dt) > 1.3) { scene.remove(v.root); squadViews.delete(id); }
      } else {
        squadViews.delete(id);
        dying.push({ root: v.root, t: 0.35, spin: 1 });
      }
      continue;
    }
    v.root.position.set(f.x, 0, f.z);
    v.root.rotation.y = f.ang;
    if (f.sleep > 0) { v.root.rotation.z = 1.35; continue; }
    v.root.rotation.z = 0;
    if (v.mixer) {
      play(v, f.state === 'attack' ? 'attack' : 'idle');
      v.mixer.update(dt);
    } else if (f.state === 'attack') {
      v.root.position.y = Math.abs(Math.sin(performance.now() / 90)) * 0.04;
    }
  }
  for (const t of sim.towers) {
    const v = towerViews.get(t.id);
    if (!v) continue;
    v.root.rotation.z = t.downT > 0 ? 0.42 : 0;
    v.root.scale.setScalar(t.recoil > 0 ? 1 + t.recoil * 0.03 : 1);
  }
  // wind-up keys spin down
  for (const [id, k] of windKeys) {
    k.t -= dt;
    k.group.rotation.y += dt * 9;
    if (k.t <= 0) { scene.remove(k.group); windKeys.delete(id); }
  }
  // the marble rolls
  if (marbleMesh && sim.marbleObj) {
    const m = sim.marbleObj;
    marbleMesh.position.set(m.x ?? sim.spawnPt.x, 0.55, m.z ?? sim.spawnPt.z);
    marbleMesh.rotation.x += dt * HAND.marble.speed / 0.55;
    if (!REDUCED) fx.wheelDust(m.x ?? 0, m.z ?? 0);
  } else if (marbleMesh && !sim.marbleObj) {
    scene.remove(marbleMesh); marbleMesh = null;
  }
  // shots + trails
  const live = new Set();
  for (const s of sim.shots) {
    live.add(s);
    let m = shotViews.get(s);
    if (!m) { m = shotMesh(s); scene.add(m); shotViews.set(s, m); }
    m.position.set(s.x, s.y + (s.lift || 0), s.z);
    if (!REDUCED && (s.kind === 'bolt' || s.kind === 'shell')) fx.trail(s.x, s.y + (s.lift || 0), s.z, s.color);
  }
  for (const [s, m] of shotViews) if (!live.has(s)) { scene.remove(m); shotViews.delete(s); }
  for (let i = dying.length - 1; i >= 0; i--) {
    const d = dying[i];
    d.t += dt;
    d.root.rotation.z = Math.min(Math.PI / 2, d.t * 3.5);
    d.root.rotation.y += d.spin * dt;
    d.root.position.y = -d.t * 0.25;
    if (d.t > 1.2) { scene.remove(d.root); dying.splice(i, 1); }
  }
  for (let i = zaps.length - 1; i >= 0; i--) {
    const z = zaps[i];
    z.t += dt;
    z.line.material.opacity = Math.max(0, 0.9 - z.t * 6);
    if (z.t > 0.16) { scene.remove(z.line); zaps.splice(i, 1); }
  }
  if (handAnim) {
    handAnim.t += dt;
    const t = handAnim.t;
    const drop = t < 0.22 ? 1 - (t / 0.22) ** 2 : t < 0.34 ? 0 : Math.min(1, ((t - 0.34) / 0.5) ** 1.5);
    hand.position.set(handAnim.x + 0.28, 0.55 + drop * 9, handAnim.z - 1.05);
    hand.rotation.y = 0.2;
    if (t > 0.9) { hand.visible = false; handAnim = null; }
  }
  // the chest flinches when a heart is lost
  if (chestMesh) {
    if (chestPulse > 0) {
      chestPulse = Math.max(0, chestPulse - dt * 2.2);
      chestMesh.scale.setScalar(1 + Math.sin(chestPulse * Math.PI) * 0.07);
    }
  }
  reachLine.visible = !!uiState.armed;
  fx.update(dt);
}

// ---------------- THE SHELF (§15) ----------------
// "set them on the shelf beside the loved toys. The King goes in the middle."
// A plank on the far wall, clear of the bed (which sits around -20,-18).
// Built once and hidden; the lamp coming on is what reveals it.
const SHELF = { x: 11, y: 5.0, z: -19, len: 13, top: 5.28 };
const LOVED = ['knight', 'bear', 'archer', 'soldier'];   // the toys that were kept
let shelfGroup = null;
function makeShelf() {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0xc99a5b, roughness: 0.85 });
  const plank = new THREE.Mesh(new THREE.BoxGeometry(SHELF.len, 0.42, 2.4), wood);
  plank.castShadow = true; plank.receiveShadow = true;
  g.add(plank);
  for (const s of [-1, 1]) {
    const br = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.5, 2.4), wood);
    br.position.set(s * (SHELF.len / 2 - 1.2), -0.95, 0);
    br.castShadow = true;
    g.add(br);
  }
  // the loved toys are already up there -- they were never in doubt
  LOVED.forEach((key, i) => {
    const v = unitView(key, 1);
    v.root.position.set(-5.4 + i * 1.3, 0.21, 0);
    v.root.rotation.y = Math.PI;          // facing the room
    g.add(v.root);
  });
  const wall = new THREE.Mesh(
    new THREE.PlaneGeometry(74, 30),
    // the lamp sits BEHIND this wall (z -18), so it never lights the face the
    // camera sees — the colour has to carry it, or the shelf hangs in a void.
    new THREE.MeshStandardMaterial({ color: 0x7f6f89, roughness: 1 })
  );
  wall.position.set(-SHELF.x, 30 / 2 - SHELF.y, -1.5);  // stands on the floor
  wall.receiveShadow = true;
  g.add(wall);
  g.position.set(SHELF.x, SHELF.y, SHELF.z);
  g.visible = false;
  scene.add(g);
  return g;
}
// world position of a shelf slot (dx = offset along the plank)
const shelfSlot = (dx) => new THREE.Vector3(SHELF.x + dx, SHELF.top, SHELF.z);

// ---------------- the endings (§15, staged) ----------------
// The win is the whole point of the game, so it is a real sequence and not a
// caption: they stop -> the lamp comes on -> the shelf -> both hands carry the
// Forgotten up out of the road -> the King goes in the middle -> the music box
// finally resolves. Everything here is VIEW-ONLY; the sim is already over.
const CAM_HOME = new THREE.Vector3(0, 31, 37);
const CAM_LOOK_HOME = new THREE.Vector3(0, 0, 1.8);
const CAM_END = new THREE.Vector3(7, 15.5, 13);        // the slow pull
const CAM_LOOK_END = new THREE.Vector3(9.5, 4.7, -14);  // ...settling on the shelf
const CAM_FLOOR = new THREE.Vector3(0, 5.5, 27);     // the loss: from the floor
const CAM_LOOK_FLOOR = new THREE.Vector3(0, 1.2, 6);
const ease = (u) => u * u * (3 - 2 * u);              // smoothstep
const camLook = new THREE.Vector3();

// Build the procession: who gets carried up, in what order, by which hand.
// The King is always last and always goes to the middle.
function buildGather() {
  const seen = new Set();
  const picks = [];
  for (let i = fallen.length - 1; i >= 0 && picks.length < 5; i--) {
    const f = fallen[i];
    if (f.key === 'forgottenking' || seen.has(f.key)) continue;
    seen.add(f.key); picks.push(f);
  }
  // a clean run may not have left five bodies in reach -- the road is never
  // empty at the end, so top up along it. (§15 gathers the Forgotten, plural.)
  while (picks.length < 5) {
    const p = path.at(path.total * (0.24 + picks.length * 0.11));
    picks.push({ key: 'forgotten', x: p.x, z: p.z });
  }
  const kp = path.at(path.total * 0.78);
  picks.push({ key: 'forgottenking', x: kp.x, z: kp.z });

  const LAST = picks.length - 1;
  return picks.map((f, i) => {
    const king = i === LAST;
    const v = unitView(f.key, king ? 1.15 : 1);
    v.root.position.set(f.x, 0, f.z);
    v.root.rotation.z = (Math.PI / 2) * (i % 2 ? 1 : -1);  // toppled where it fell
    v.root.rotation.y = i * 1.1;
    scene.add(v.root);
    // loved toys hold -8.6..-3.5; the King takes the middle; the rest fan right
    const dx = king ? 0 : 1.5 + (i % 5) * 1.05;
    return { v, from: v.root.position.clone(), slot: shelfSlot(dx), king, tilt: v.root.rotation.z, t0: 2.4 + i * 1.55 };
  });
}

function startCine(mode) {
  cine = { mode, t: 0, gather: null, resolved: false, shown: false };
  uiState.armed = null;
  camera.position.copy(CAM_HOME);
  camLook.copy(CAM_LOOK_HOME);
  if (mode === 'win') {
    if (!shelfGroup) shelfGroup = makeShelf();
    cine.gather = buildGather();
    hand.scale.setScalar(2.3); hand2.scale.setScalar(2.3);
    // they stop, all at once, the way toys do when a grown-up opens the door
    for (const [, v] of enemyViews) if (v.mixer) v.mixer.timeScale = 0;
  }
}

// the music box resolves its tune for the first time all night (§13/§15)
function musicResolve() {
  const N = { G3: 196.00, B3: 246.94, D4: 293.66, C4: 261.63, E4: 329.63, G4: 392.00, C5: 523.25 };
  const seq = [[N.G3, 0.0, 0.13], [N.B3, 0.42, 0.12], [N.D4, 0.84, 0.12],
  [N.C4, 1.35, 0.16], [N.E4, 1.62, 0.14], [N.G4, 1.89, 0.13], [N.C5, 2.20, 0.17]];
  for (const [f, when, gain] of seq) sfx.pluck(f, { gain, when, dur: f > 300 ? 2.6 : 3.4 });
}
function stepCine(dt) {
  cine.t += dt;
  const t = cine.t;
  if (cine.mode === 'win') {
    // the lamp comes on
    const k = Math.min(1, t / 1.8);
    lamp.intensity = 1.6 + k * 1.0;
    hemi.intensity = 0.75 + k * 0.4;
    scene.fog.color.lerpColors(new THREE.Color(0x1a1430), new THREE.Color(0x584f74), k);
    scene.background = scene.fog.color;
    if (shelfGroup) shelfGroup.visible = t > 1.4;

    // one slow camera pull, running under the whole gathering
    const cu = ease(Math.min(1, Math.max(0, (t - 0.8) / 9.5)));
    camera.position.lerpVectors(CAM_HOME, CAM_END, cu);
    camLook.lerpVectors(CAM_LOOK_HOME, CAM_LOOK_END, cu);
    camera.lookAt(camLook);

    // both hands -- the only time you see two -- carry them up to the shelf
    hand.visible = hand2.visible = false;
    for (let i = 0; i < cine.gather.length; i++) {
      const g = cine.gather[i];
      const u = t - g.t0;
      if (u < 0) continue;
      const h = i % 2 ? hand2 : hand;         // hands alternate down the line
      const toy = g.v.root;
      if (u > 3.0) {                          // set down, and left there
        toy.position.copy(g.slot); toy.rotation.set(0, Math.PI, 0);
        continue;
      }
      const reach = g.from.clone(); reach.y += 0.75;
      if (u < 0.75) {                         // descend to the fallen toy
        const f = ease(u / 0.75);
        h.visible = true;
        h.position.set(reach.x, 13 - f * (13 - reach.y), reach.z);
        h.rotation.y = i % 2 ? Math.PI : 0.2;
      } else if (u < 2.35) {                  // lift and carry to the slot
        const f = ease((u - 0.75) / 1.6);
        const arc = Math.sin(f * Math.PI) * 3.2;   // a gentle lift, not a crane
        h.visible = true;
        h.position.set(
          reach.x + (g.slot.x - reach.x) * f,
          reach.y + (g.slot.y + 0.75 - reach.y) * f + arc,
          reach.z + (g.slot.z - reach.z) * f
        );
        toy.position.set(h.position.x, h.position.y - 0.72, h.position.z);
        // it rights itself on the way up -- nothing goes on the shelf sideways
        toy.rotation.z = g.tilt * (1 - f);
        toy.rotation.y += (Math.PI - toy.rotation.y) * f * 0.35;
      } else {                                // let go, withdraw
        const f = ease((u - 2.35) / 0.65);
        toy.position.copy(g.slot); toy.rotation.set(0, Math.PI, 0);
        h.visible = f < 0.98;
        h.position.set(g.slot.x, g.slot.y + 0.75 + f * 9, g.slot.z);
      }
    }

    if (!cine.resolved && t > 11.6) { cine.resolved = true; musicResolve(); }
    if (!cine.shown && t > 13.6) { cine.shown = true; hand.visible = hand2.visible = false; ui.showEnd(true); cine = null; }
  } else {
    if (shelfGroup) shelfGroup.visible = false;   // the shelf belongs to the win
    // the same room, from the floor: first light under the curtains
    const k = Math.min(1, t / 2.4);
    lamp.intensity = 1.6 - k * 1.15;
    moon.intensity = 0.35 + k * 0.4;
    scene.fog.color.lerpColors(new THREE.Color(0x1a1430), new THREE.Color(0x2a3448), k);
    scene.background = scene.fog.color;
    const cu = ease(Math.min(1, t / 3.4));
    camera.position.lerpVectors(CAM_HOME, CAM_FLOOR, cu);
    camLook.lerpVectors(CAM_LOOK_HOME, CAM_LOOK_FLOOR, cu);
    camera.lookAt(camLook);
    if (t > 4.0) { ui.showEnd(false); cine = null; }
  }
}

// ---------------- picking ----------------
const raycaster = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const ndc = new THREE.Vector2();
function rayAt(px, py) {
  ndc.set((px / innerWidth) * 2 - 1, -(py / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const p = new THREE.Vector3();
  return raycaster.ray.intersectPlane(groundPlane, p) ? p : null;
}
function nearestEnemy(px, py, maxDist) {
  ndc.set((px / innerWidth) * 2 - 1, -(py / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  let best = null, bd = maxDist;
  const v = new THREE.Vector3();
  for (const e of sim.enemies) {
    if (e.dead) continue;
    v.set(e.x, (e.y || 0) + 0.3, e.z);
    const d = raycaster.ray.distanceToPoint(v);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}
const near = (p, list, r) => {
  let best = -1, bd = r * r;
  list.forEach((q, i) => {
    const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
    if (d < bd) { bd = d; best = i; }
  });
  return best;
};
// nearest point ON the path to a clicked world point → path fraction
function pathFracAt(p, maxDist = 1.6) {
  let bd = maxDist * maxDist, bestD = -1;
  for (let d = 0; d < path.total; d += 0.25) {
    const q = path.at(d);
    const dd = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
    if (dd < bd) { bd = dd; bestD = d; }
  }
  return bestD < 0 ? null : bestD / path.total;
}

function onClick(ev) {
  if (!ui || !sim || cine) return;
  const p = rayAt(ev.clientX, ev.clientY);
  if (!p) return;

  // armed verbs take the click first
  if (uiState.armed === 'wind') {
    const ti = near(p, sim.towers, 1.6);
    if (ti >= 0 && sim.wind(sim.towers[ti].id)) { uiState.armed = null; return; }
    uiState.armed = null; return;
  }
  if (uiState.armed === 'dominoes') {
    const frac = pathFracAt(p);
    if (frac !== null && sim.dominoes(frac)) { uiState.armed = null; return; }
    sfx.play('error');
    uiState.armed = null; return;
  }
  // flick: armed, or ready + clicked straight on a toy
  const e = nearestEnemy(ev.clientX, ev.clientY, uiState.armed === 'flick' ? 1.6 : 0.8);
  if (sim.flickReady() && e && sim.canFlick(e)) {
    if (sim.flick(e.id)) { uiState.armed = null; return; }
  }
  if (uiState.armed === 'flick') { uiState.armed = null; return; }

  const ti = near(p, sim.towers, 1.5);
  if (ti >= 0) { ui.showTowerMenu(sim.towers[ti], ev.clientX, ev.clientY); return; }
  const poi = near(p, posts, 1.5);
  if (poi >= 0) {
    const s = sim.squads.find((q) => q.post === poi);
    if (s) ui.showSquadInfo(s, ev.clientX, ev.clientY);
    else ui.showPostMenu(poi, ev.clientX, ev.clientY);
    return;
  }
  const pi = near(p, pads, 1.7);
  if (pi >= 0 && !sim.padOccupied(pi)) { ui.showPadMenu(pi, ev.clientX, ev.clientY); return; }
  ui.closePanel();
}

function onMove(ev) {
  if (!sim) return;
  const p = rayAt(ev.clientX, ev.clientY);
  if (!p) { hoverRing.visible = false; return; }
  const poi = near(p, posts, 1.5);
  const pi = near(p, pads, 1.7);
  if (poi >= 0) {
    hoverRing.position.set(posts[poi].x, 0.03, posts[poi].z);
    hoverRing.material.color.set(0xa0e8b4);
    hoverRing.visible = true;
  } else if (pi >= 0 && !sim.padOccupied(pi)) {
    hoverRing.position.set(pads[pi].x, 0.03, pads[pi].z);
    hoverRing.material.color.set(0xffffff);
    hoverRing.visible = true;
  } else hoverRing.visible = false;
  document.body.style.cursor = uiState.armed ? 'crosshair' : (hoverRing.visible ? 'pointer' : 'default');
}

// ---------------- auto brain (demo/QA: ?auto=1) ----------------
const brain = {
  towers: ['poptower', 'ballista', 'poptower', 'roost', 'bunker', 'tesla', 'ballista', 'glue', 'tinker', 'bunker', 'tesla', 'poptower', 'ballista', 'roost'],
  squads: ['knights', 'archers', 'bruiser', 'spears', 'rifles', 'medic', 'hero'],
  bi: 0, si: 0, nextPad: 0, nextPost: 2,
};
function autoAct() {
  const nextWaveFlies = (WAVES[sim.wave] || []).some((g) => g.t === 'drone');
  const ownsAir = sim.towers.some((t) => t.key === 'roost' || t.key === 'tesla');
  if (nextWaveFlies && !ownsAir && brain.nextPad < PADS.length) {
    if (sim.build(brain.nextPad, 'roost')) {
      const qi = brain.towers.indexOf('roost', brain.bi);
      if (qi >= 0) brain.towers.splice(qi, 1);
      brain.nextPad++; return;
    }
  }
  const wantSquad = brain.si < brain.squads.length && brain.nextPost < posts.length
    && sim.squads.length * 2 < sim.towers.length + 1;
  if (wantSquad && sim.marbles >= sim.squadCost(brain.squads[brain.si]) + 60) {
    if (sim.deploy(brain.nextPost, brain.squads[brain.si], posts)) { brain.si++; brain.nextPost++; return; }
  }
  if (brain.bi < brain.towers.length && brain.nextPad < PADS.length
      && sim.marbles >= sim.towerCost(brain.towers[brain.bi]) + 60) {
    if (sim.build(brain.nextPad, brain.towers[brain.bi])) { brain.bi++; brain.nextPad++; return; }
  }
  if (brain.si < brain.squads.length && brain.nextPost < posts.length
      && sim.marbles >= sim.squadCost(brain.squads[brain.si]) + 60) {
    if (sim.deploy(brain.nextPost, brain.squads[brain.si], posts)) { brain.si++; brain.nextPost++; return; }
  }
  for (const t of sim.towers) {
    if (t.level < 3 && sim.marbles >= sim.upgradeCost(t) + 140) { sim.upgrade(t.id); return; }
  }
}

// ---------------- the game proper ----------------
function startGame(diffKey, mapKey = 'playmat', resumeSnap = null) {
  useMap(resumeSnap ? (resumeSnap.map || 'playmat') : mapKey);
  sim = resumeSnap
    ? Sim.restore(path, resumeSnap, posts)
    : new Sim(path, {
        seed: parseInt(params.get('seed') || String(1 + Math.floor(Math.random() * 999983)), 10),
        difficulty: diffKey,
        map: MAPKEY,
      });
  if (resumeSnap) addExtraPosts(); // restored cards may include Forward Post

  ui = initUI({
    sim, posts, sfx,
    showRange: (padIndex, r, tint) => showRangeAt(pads[padIndex].x, pads[padIndex].z, r, tint),
    showRangeAt, hideRange,
    // §8's arithmetic, made visible. The whole genre runs on DPS × seconds-in-range,
    // and until now the player could see dmg, rate and range but NOT the number that
    // actually decides a pad's worth: how much road it watches. Same `coverage()`
    // the harness balances with — the UI and the referee cannot disagree.
    coverageAt: (padIndex, range) => coverage(path, pads[padIndex].x, pads[padIndex].z, range),
    coverageXZ: (x, z, range) => coverage(path, x, z, range),
    roadLength: () => path.total,
    onBuild: (pad, key) => sim.build(pad, key),
    onDeploy: (post_, key) => sim.deploy(post_, key, posts),
    onMarble: () => sim.marble(),
    onCardTaken: () => writeSave(sim.snapshot()),
    refreshTowerView: (t) => towerView(t),
  });

  renderer.domElement.addEventListener('pointerdown', onClick);
  renderer.domElement.addEventListener('pointermove', onMove);
  addEventListener('pointerdown', () => { sfx.init(); sfx.startAmbience('night'); }, { once: true });

  let lastPhase = sim.phase;
  const watchPhase = () => {
    if (sim.phase === lastPhase) return;
    if (sim.phase === 'won') startCine('win');
    else if (sim.phase === 'lost') startCine('loss');
    else if (sim.phase === 'build') writeSave(sim.snapshot()); // resume point
    lastPhase = sim.phase;
  };
  let last = performance.now();
  const frame = (dtReal) => {
    const dt = Math.min(0.05, dtReal) * uiState.speed;
    if (cine) { stepCine(dtReal); sync(dt * 0.2); post.render(); ui.refreshHUD(); return; }
    if (!uiState.paused) {
      if (AUTO) {
        if (sim.phase === 'draft') sim.takeCard(sim.offer[0].id);
        if (sim.phase === 'build') { autoAct(); autoAct(); sim.phaseT = Math.min(sim.phaseT, 1.2); }
      }
      sim.update(dt);
      for (const e of sim.events) onEvent(e);
      sim.events.length = 0;
      sync(dt);
      watchPhase();
    }
    ui.refreshHUD();
    post.render();
  };
  const loop = () => {
    const now = performance.now();
    frame((now - last) / 1000);
    last = now;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  // ⚠️ hidden-tab twin: verification runs with document.hidden = true
  setInterval(() => {
    if (!document.hidden) return;
    const now = performance.now();
    frame((now - last) / 1000);
    last = now;
  }, 100);

  window.__lw = {
    sim, path, posts, ui, uiState,
    state: () => ({
      phase: sim.phase, wave: sim.wave, chest: sim.chestHp, marbles: sim.marbles,
      enemies: sim.enemies.length, towers: sim.towers.length,
      squadFigs: sim.squads.reduce((n, s) => n + s.figs.filter((f) => !f.dead).length, 0),
      hand: { f: Math.round(sim.hand.flick), k: Math.round(sim.hand.wind), d: Math.round(sim.hand.dominoes), m: sim.hand.marbleUsed },
      difficulty: sim.difficulty, cine: !!cine,
    }),
    step: (sec) => {
      const dt = 1 / 60;
      for (let t = 0; t < sec; t += dt) {
        if (cine) { stepCine(dt); continue; }
        if (AUTO) {
          if (sim.phase === 'draft') sim.takeCard(sim.offer[0].id);
          if (sim.phase === 'build') { autoAct(); autoAct(); sim.phaseT = Math.min(sim.phaseT, 0.5); }
        }
        sim.update(dt);
        for (const e of sim.events) onEvent(e);
        sim.events.length = 0;
        sync(dt);
        watchPhase();
      }
      ui.refreshHUD();
      post.render();
    },
    build: (pad, key) => sim.build(pad, key),
    deploy: (post_, key) => sim.deploy(post_, key, posts),
    wave: () => sim.callWave(),
    flick: (id) => sim.flick(id),
    wind: (id) => sim.wind(id),
    dominoes: (f) => sim.dominoes(f),
    marble: () => sim.marble(),
    click: (x, y) => onClick({ clientX: x, clientY: y }),
    screenXY: (wx, wz) => {
      const v = new THREE.Vector3(wx, 0, wz).project(camera);
      return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
    },
    shot: () => renderer.domElement.toDataURL('image/jpeg', 0.85),
    // The Browser pane never composites this page, so its canvas is 0x0 and the
    // built-in screenshot tools time out. This handle lets a session size the
    // renderer itself, render, and toDataURL IN ONE TASK (a WebGL buffer is only
    // cleared on composite) — the one way to actually LOOK at this game.
    gl: () => ({ renderer, camera, scene, post, THREE }),
    resize: (w, h) => {
      renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
      post.setSize();
      return { w: renderer.domElement.width, h: renderer.domElement.height };
    },
  };
  window.__lwReady = true;
}

// ---------------- boot ----------------
const bootEl = document.getElementById('boot');
const bootMsg = document.getElementById('boot-msg');
(async () => {
  document.getElementById('title').classList.add('off'); // hidden until loaded
  bootMsg.textContent = 'unpacking the toys…';
  const [units, buildings] = await Promise.all([
    loadModels(UNIT_MANIFEST, (d, t) => { bootMsg.textContent = `unpacking the toys… ${d}/${t}`; }),
    loadProps(PROP_MANIFEST),
  ]);
  registry = units.registry;
  props = buildings.registry;
  if (units.failures.length) console.warn('[view] unit failures:', units.failures);
  if (buildings.failures.length) console.warn('[view] prop failures:', buildings.failures);

  if (props.chest) {
    chestMesh = cloneSkinned(props.chest.proto);
    const end = path.at(path.total);
    chestMesh.position.set(end.x, 0, end.z + 1.2);
    chestMesh.rotation.y = Math.PI;
    scene.add(chestMesh);
  }

  // shader warm-up (chunked; ?nowarm=1 for software-GL test rigs — §10)
  if (!params.get('nowarm')) {
    const keys = [...Object.keys(registry).map((k) => ['u', k]), ...Object.keys(props).map((k) => ['p', k])];
    hand.visible = true;
    for (let i = 0; i < keys.length; i++) {
      const [kind, key] = keys[i];
      bootMsg.textContent = `warming up the lamp… ${i + 1}/${keys.length}`;
      const rec = kind === 'u' ? registry[key] : props[key];
      const inst = cloneSkinned(rec.proto);
      inst.position.set(0, -40, 0);
      scene.add(inst);
      renderer.compile(scene, camera);
      scene.remove(inst);
      await new Promise((r) => requestAnimationFrame(r));
    }
    renderer.render(scene, camera);
    hand.visible = false;
  }

  bootEl.style.display = 'none';

  if (AUTO) {
    startGame(params.get('diff') || 'lights');
  } else {
    document.getElementById('title').classList.remove('off');
    initTitle({
      onStart: (diffKey, mapKey) => startGame(diffKey, mapKey),
      onResume: (snap) => startGame(snap.difficulty, snap.map || 'playmat', snap),
    });
  }
})().catch((err) => {
  bootMsg.textContent = 'BOOT FAILED: ' + err.message;
  console.error(err);
});
