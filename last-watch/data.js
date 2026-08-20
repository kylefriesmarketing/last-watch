// ============================================================
// TOYBOX: LAST WATCH — every tunable number in the game.
//
// Nothing in here imports anything. The sim reads it, the view reads it, the
// UI reads it, and a balance pass never has to open another file.
// ============================================================

// ---------------- world scale ----------------
// Toys are authored at real toy scale (a knight is 0.52 units tall). The mat
// is sized to THEM rather than the other way round: 34 units across is about
// 65 knight-heights, which from the default camera puts a figure at a
// comfortable ~28px — big enough to read a pose, small enough that a 40-figure
// wave still looks like a battle rather than a traffic jam.
export const MAT = 34;
export const CHEST_HP = 20;
export const START_MARBLES = 260;
export const BUILD_SECONDS = 25;

// ---------------- the road ----------------
// The lane is not an abstraction laid over the art — the mat texture is baked
// FROM this spline at load time, so the printed road and the walkable path are
// the same object by construction. Move a waypoint and the print moves with it.
// Coordinates are mat-space, origin at centre, +z toward the camera.
export const PATH = [
  [-15.5, -14.0],  // the gap under the bed
  [-11.0, -12.6],
  [-7.0, -10.0],
  [-6.2, -5.5],
  [-9.0, -2.0],
  [-11.5, 1.5],
  [-9.5, 5.0],
  [-5.0, 6.6],
  [-0.5, 6.0],
  [3.0, 3.4],
  [4.0, -0.6],
  [2.4, -4.6],
  [-0.6, -7.2],
  [0.6, -10.4],
  [4.6, -11.6],
  [9.0, -10.2],
  [11.6, -6.6],
  [12.0, -2.0],
  [11.0, 2.6],
  [8.4, 6.4],
  [4.4, 9.2],
  [0.0, 10.6],   // the toy chest sits here
];
export const ROAD_WIDTH = 2.5;

// Build pads: printed circles on the mat beside the road. Hand-placed rather
// than generated — a pad that covers three lane segments at a pinch point is
// the whole decision space of a tower defense, and that is authorship, not math.
// ⚠️ Every pad must clear the lane by ≥ 2.60 (road half-width + biggest tower
// half-footprint + margin). AUDITED 2026-08-16 with path.js — five original
// pads failed and were re-spotted (old pad 7 sat between two arms where no
// tower fits; it moved to guard the chest approach). Re-run the audit in
// harness.mjs any time PATH or PADS changes.
export const PADS = [
  [-11.4, -8.6], [-3.4, -8.2], [-13.6, -4.4], [-6.4, 1.2], [-13.4, 4.6],
  [-6.0, 9.6], [-1.6, 2.4], [-2.8, 12.8], [5.7, 5.1], [7.4, 0.4],
  [7.8, -6.2], [4.0, -8.0], [-3.0, -12.4], [1.1, -13.8], [14.6, -9.0],
  [15.0, 1.0], [11.4, 9.2], [-9.6, 9.4], [-2.0, -2.4], [1.1, -1.1],
];

// Rally posts sit ON the road — a squad deployed here physically stands in the
// lane. Stored as a fraction along the path so they stay put if the spline is
// retuned. Two lanes' worth of standing room per post (left file / right file).
export const POSTS = [0.09, 0.19, 0.30, 0.41, 0.52, 0.63, 0.74, 0.85];

// ---------------- the mats ----------------
// Three rooms' worth of floor, one night each. A map is nothing but geometry:
// a spline, a set of build pads and the rally fractions — the sim, the harness,
// the mat bake and the view all read the SAME object, exactly as PATH/PADS/POSTS
// were read before there were three of them.
//
// ⚠️ Every pad in every map must clear the lane by >= 2.60. These were not
// eyeballed: candidates were measured against the real spline, filtered by
// clearance AND by how much lane a mid-range tower would actually cover from
// them, then thinned so none crowd each other. Worst clearances as authored:
// playmat 2.66 · runner 2.81 · quilt 2.75. `harness.mjs` audits ALL THREE and
// exits nonzero on a violation — if you retune a spline, that is the law.
//
// The three shapes are meant to argue with each other (bible §1d — a run should
// develop a SHAPE), and the path length is the tuning dial that does it:
//   playmat 94  — the baseline S. Balanced; every band in §8 was measured here.
//   runner  112 — long straights, few bends. Towers overlap badly, so range and
//                 blocking carry it; the lane is long enough to bleed things dry.
//   quilt   126 — tight switchbacks. Enormous overlap: one pad can cover three
//                 passes, so splash and short-range monsters eat, and a single
//                 good corner is worth more than three mediocre pads.
export const MAPS = {
  playmat: {
    name: 'the playmat', blurb: 'the green one with the road printed on it. where it started.',
    path: PATH, pads: PADS, posts: POSTS, felt: 0x7bb661,
  },
  runner: {
    name: 'the hallway runner', blurb: 'long, narrow, and it goes on. they get a good run-up.',
    felt: 0x8a7fb5,
    path: [
      [-15.0, -15.0], [-8.0, -15.2], [0.0, -14.6], [8.0, -13.6], [13.5, -11.0],
      [14.8, -6.5], [11.0, -3.4], [4.0, -2.8], [-4.0, -2.6], [-11.0, -2.0],
      [-14.6, 1.2], [-12.5, 5.4], [-6.0, 6.9], [2.0, 7.3], [9.0, 8.2],
      [13.2, 10.6], [7.5, 13.2], [0.0, 13.6],
    ],
    pads: [
      [-7.4, 2.2], [7.8, -9], [3, 10.2], [8.6, -5.8], [-10.6, 2.2],
      [-4.2, 2.2], [11, -8.2], [-1, 1.4], [2.2, 2.2], [4.6, -9],
      [5.4, 2.2], [-0.2, 10.2], [1.4, -9], [8.6, 2.2], [-2.6, -9],
      [9.4, 5.4], [-6.6, -9], [-3.4, 10.2], [-9.8, -9], [11.8, 15],
    ],
    posts: POSTS,
  },
  quilt: {
    name: 'the patchwork quilt', blurb: 'folded into squares. the road doubles back on itself, twice.',
    felt: 0xb5766a,
    path: [
      [-16.0, -13.0], [-10.5, -12.2], [-10.0, -6.2], [-15.0, -4.2], [-15.0, 2.0],
      [-9.2, 3.6], [-9.0, 9.2], [-3.2, 10.2], [-3.0, 3.2], [2.0, 1.6],
      [2.2, -5.0], [-3.4, -6.6], [-3.4, -12.0], [3.0, -13.0], [9.0, -11.4],
      [9.2, -5.0], [14.0, -3.4], [14.0, 3.0], [8.6, 4.6], [8.4, 10.6],
      [2.5, 12.2], [0.0, 13.6],
    ],
    pads: [
      [3, -8.2], [3, 6.2], [7.8, -1], [-4.2, -2.6], [6.2, -6.6],
      [-9, -2.6], [1.4, 9.4], [-0.2, -9], [-0.2, 6.2], [6.2, -9.8],
      [-11.4, -0.2], [-6.6, -6.6], [-1, -1.8], [7, 2.2], [-8.2, 0.6],
      [-7.4, -12.2], [11, -1], [-15.4, -7.4], [-5, 0.6], [-13, -9.8],
    ],
    posts: POSTS,
  },
};
export const MAP_ORDER = ['playmat', 'runner', 'quilt'];

// ---------------- art manifest ----------------
export const UNIT_MANIFEST = {
  // player squads — the rigged five carry real animation clips
  knight:  { dir: 'assets/units/knight',  model: 'model.glb', targetHeight: 0.52 },
  spear:   { dir: 'assets/units/spear',   model: 'model.glb', targetHeight: 0.55 },
  archer:  { dir: 'assets/units/archer',  clips: ['idle', 'walk', 'attack', 'death'], targetHeight: 0.50 },
  soldier: { dir: 'assets/units/soldier', clips: ['idle', 'walk', 'attack', 'death'], targetHeight: 0.50 },
  medic:   { dir: 'assets/units/medic',   clips: ['idle', 'walk', 'attack', 'death'], targetHeight: 0.52 },
  bear:    { dir: 'assets/units/bear',    clips: ['idle', 'walk', 'attack', 'death'], targetHeight: 0.85 },
  hero:    { dir: 'assets/units/hero',    clips: ['idle', 'walk', 'attack', 'death'], targetHeight: 0.64 },
  paladin:  { dir: 'assets/units/paladin',  model: 'model.glb', targetHeight: 0.60 },
  crossbow: { dir: 'assets/units/crossbow', model: 'model.glb', targetHeight: 0.52 },
  grenadier:{ dir: 'assets/units/grenadier',clips: ['idle', 'walk', 'attack', 'death'], targetHeight: 0.54 },
  scout:    { dir: 'assets/units/scout',    clips: ['idle', 'walk', 'attack', 'death'], targetHeight: 0.48 },
  // the Forgotten
  forgotten:     { dir: 'assets/units/forgotten',     model: 'model.glb', targetHeight: 0.60 },
  sockpuppet:    { dir: 'assets/units/sockpuppet',    model: 'model.glb', targetHeight: 0.50 },
  dragster:      { dir: 'assets/units/dragster',      model: 'model.glb', targetHeight: 0.42 },
  raider:        { dir: 'assets/units/raider',        model: 'model.glb', targetHeight: 0.50 },
  charger:       { dir: 'assets/units/charger',       model: 'model.glb', targetHeight: 0.62 },
  zapbot:        { dir: 'assets/units/zapbot',        model: 'model.glb', targetHeight: 0.55 },
  golem:         { dir: 'assets/units/golem',         model: 'model.glb', targetHeight: 0.70 },
  ram:           { dir: 'assets/units/ram',           model: 'model.glb', targetHeight: 0.60 },
  hypno:         { dir: 'assets/units/hypno',         model: 'model.glb', targetHeight: 0.50 },
  drone:         { dir: 'assets/units/drone',         model: 'model.glb', targetHeight: 0.35 },
  catapult:      { dir: 'assets/units/catapult',      model: 'model.glb', targetHeight: 0.65 },
  titanbot:      { dir: 'assets/units/titanbot',      model: 'model.glb', targetHeight: 0.90 },
  monster:       { dir: 'assets/units/monster',       model: 'model.glb', targetHeight: 0.75 },
  mecha:         { dir: 'assets/units/mecha',         model: 'model.glb', targetHeight: 1.15 },
  colossus:      { dir: 'assets/units/colossus',      model: 'model.glb', targetHeight: 1.10 },
  forgottenking: { dir: 'assets/units/forgottenking', model: 'model.glb', targetHeight: 1.10 },
};

export const PROP_MANIFEST = {
  poptower: { file: 'assets/buildings/pentower.glb',      footprint: 1.9 },
  ballista: { file: 'assets/buildings/tower-knights.glb', footprint: 2.2 },
  bunker:   { file: 'assets/buildings/fort.glb',          footprint: 2.4 },
  tesla:    { file: 'assets/buildings/robolab.glb',       footprint: 2.1 },
  glue:     { file: 'assets/buildings/brickshop.glb',     footprint: 2.1 },
  bank:     { file: 'assets/buildings/market.glb',        footprint: 2.2 },
  roost:    { file: 'assets/buildings/roost.glb',         footprint: 2.3 },
  tinker:   { file: 'assets/buildings/tinker.glb',        footprint: 2.0 },
  nest:     { file: 'assets/buildings/nest.glb',          footprint: 2.0 },
  shredder: { file: 'assets/buildings/garage.glb',        footprint: 2.2 },
  jack:     { file: 'assets/buildings/pitstop.glb',       footprint: 2.1 },
  musicbox: { file: 'assets/buildings/workshop.glb',      footprint: 2.1 },
  chest:    { file: 'assets/buildings/chest.glb',         footprint: 3.2 },
  'chest-classic': { file: 'assets/buildings/chest-classic.glb', footprint: 3.0 },
  'chest-knights': { file: 'assets/buildings/chest-knights.glb', footprint: 3.0 },
  'chest-bricks':  { file: 'assets/buildings/chest-bricks.glb',  footprint: 3.0 },
  'chest-bots':    { file: 'assets/buildings/chest-bots.glb',    footprint: 3.0 },
  'chest-plush':   { file: 'assets/buildings/chest-plush.glb',   footprint: 3.0 },
  'chest-racers':  { file: 'assets/buildings/chest-racers.glb',  footprint: 3.0 },
};

// ---------------- towers ----------------
// dmg/rate/range are level-1 values; LEVEL_SCALE applies per upgrade.
// `air: 'only' | true | false` decides what a tower is allowed to shoot at,
// and it is the single most important readability knob in the roster — a
// player needs to know at a glance which of their towers just went useless.
export const TOWERS = {
  poptower: {
    name: 'Pop Tower', blurb: 'Spring-loaded darts. Cheap, fast, never useless.',
    cost: 55, dmg: 14, rate: 1.7, range: 7.5, pierce: 0, air: true,
    shot: { kind: 'dart', color: 0xffe08a, speed: 26, size: 0.10 },
    tint: 0xffd76a,
  },
  ballista: {
    name: 'Ballista Keep', blurb: 'One heavy bolt at a time. Punches straight through plate.',
    cost: 110, dmg: 62, rate: 0.55, range: 10, pierce: 6, air: false,
    shot: { kind: 'bolt', color: 0xd8c49a, speed: 34, size: 0.16 },
    tint: 0x9ec7ff,
  },
  bunker: {
    name: 'Bunker', blurb: 'Lobs a marble mortar. Slow, but it lands on the whole file.',
    cost: 130, dmg: 38, rate: 0.5, range: 9, pierce: 2, air: false,
    splash: 2.4, arc: true,
    shot: { kind: 'shell', color: 0x9fb0c8, speed: 16, size: 0.20 },
    tint: 0xa0e8b4,
  },
  tesla: {
    name: 'Tesla Lab', blurb: 'Static hop between wind-up parts. Chains, and it can reach up.',
    cost: 120, dmg: 22, rate: 1.1, range: 6.5, pierce: 3, air: true,
    chain: 3, chainFalloff: 0.7, instant: true,
    shot: { kind: 'zap', color: 0x9ff0ff, speed: 0, size: 0 },
    tint: 0x9ff0ff,
  },
  glue: {
    name: 'Glue Works', blurb: 'No teeth at all. Everything in range walks like it is in syrup.',
    cost: 70, dmg: 0, rate: 0, range: 6, pierce: 0, air: true,
    aura: { slow: 0.45, vuln: 0.18 },
    tint: 0xffa8d8,
  },
  tinker: {
    name: 'Tinker Shed', blurb: 'Winds the neighbours tighter. Towers in range fire faster.',
    cost: 100, dmg: 0, rate: 0, range: 7, pierce: 0, air: false,
    boost: { rate: 0.25 },
    tint: 0xffc27a,
  },
  bank: {
    name: 'Marble Bank', blurb: 'Shoots nothing. Pays out every time the road goes quiet.',
    cost: 90, dmg: 0, rate: 0, range: 0, pierce: 0, air: false,
    income: 22,
    tint: 0xf7e06a,
  },
  roost: {
    name: 'The Roost', blurb: 'Wind-up interceptors. Only looks up — but it looks a long way up.',
    cost: 140, dmg: 30, rate: 1.0, range: 12, pierce: 2, air: 'only',
    shot: { kind: 'dart', color: 0xcfe8ff, speed: 30, size: 0.12 },
    tint: 0xcfe8ff,
  },
  // ---- the second shelf of the toybox ----
  // Added after the kill-gate passed. Each one had to answer "what can this do
  // that the first eight cannot", or it would just be a stat card (§1d).
  nest: {
    name: 'Slingshot Nest', blurb: 'One long shot, taken slowly, from up where it can see everything.',
    // ⚠️ shipped at range 15 / dmg 92 and measured: the newtoys profile went
    // CLEAN (zero leaks, chest 21.7) on the long-sightline runner while sitting
    // BELOW mid on the playmat. A sniper that never misses on open ground is a
    // map-picker, not a choice — trimmed until it swings less by geometry.
    cost: 150, dmg: 84, rate: 0.36, range: 13, pierce: 8, air: true,
    shot: { kind: 'bolt', color: 0xffcf9a, speed: 40, size: 0.15 },
    tint: 0xd8b4ff,
  },
  shredder: {
    name: 'Windup Shredder', blurb: 'Chews anything that comes within arm-length. Nothing further.',
    cost: 120, dmg: 12, rate: 5.4, range: 3.2, pierce: 1, air: false,
    shot: { kind: 'dart', color: 0xff9a6a, speed: 30, size: 0.08 },
    tint: 0xff9a6a,
  },
  // The two PULSE towers buy the other currency (§3): seconds, not damage.
  jack: {
    name: 'Jack-in-the-Box', blurb: 'Pops the lid. Everything close stumbles back the way it came.',
    cost: 115, dmg: 0, rate: 0.42, range: 5.4, pierce: 0, air: false,
    pulse: { knock: 2.8, daze: 0.45, dmg: 5 },
    tint: 0xffe08a,
  },
  musicbox: {
    name: 'Music Box', blurb: 'The room\'s own lullaby. They slow down. Every so often, one sits down.',
    cost: 140, dmg: 0, rate: 0.42, range: 6.2, pierce: 0, air: true,
    aura: { slow: 0.28, vuln: 0.06 },
    pulse: { daze: 1.1 },
    tint: 0xa0e8b4,
  },
};
// ⚠️ ORDER IS GROUPED, not historical: the build menu prints a header when the
// group changes, so guns must stay together, then control, then support.
export const TOWER_ORDER = ['poptower', 'ballista', 'bunker', 'tesla', 'roost', 'nest', 'shredder',
  'glue', 'jack', 'musicbox', 'tinker', 'bank'];
// per-level multipliers, index 0 = level 1
export const LEVEL_SCALE = [
  { dmg: 1.00, range: 1.00, rate: 1.00, cost: 0 },
  { dmg: 1.65, range: 1.12, rate: 1.10, cost: 0.85 },
  { dmg: 2.60, range: 1.24, rate: 1.22, cost: 1.55 },
];

// ---------------- squads ----------------
// `blocks` is the number of enemies one figure can hold in place. A squad that
// blocks is the difference between a tower defense and a shooting gallery:
// it converts distance-travelled into time-spent-in-range, which is the only
// currency your towers actually spend.
export const SQUADS = {
  knights: {
    name: 'Knight Guard', model: 'knight', blurb: 'Three plastic knights who do not move.',
    cost: 70, n: 3, hp: 130, dps: 16, range: 0.9, blocks: 1, melee: true,
    tint: 0x9ec7ff,
  },
  spears: {
    name: 'Spear Line', model: 'spear', blurb: 'Reach weapons. Finds the seams in armour.',
    cost: 85, n: 3, hp: 95, dps: 14, range: 1.6, blocks: 1, melee: true,
    vsArmor: { min: 4, mult: 2.2 },
    tint: 0xc9a0ff,
  },
  bruiser: {
    name: 'Teddy Bruiser', model: 'bear', blurb: 'One very large bear. Holds two, swats the rest.',
    cost: 150, n: 1, hp: 480, dps: 42, range: 1.2, blocks: 2, melee: true,
    knockback: 1.1,
    tint: 0xffb07a,
  },
  archers: {
    name: 'Archers', model: 'archer', blurb: 'Stands behind the line and never steps forward.',
    cost: 75, n: 3, hp: 60, dps: 12, range: 5.5, blocks: 0, melee: false,
    shot: { kind: 'arrow', color: 0xd8c49a, speed: 24, size: 0.09 },
    tint: 0xa0e8b4,
  },
  rifles: {
    name: 'Riflemen', model: 'soldier', blurb: 'Cap-gun volleys. Loud, quick, thin-skinned.',
    cost: 100, n: 3, hp: 70, dps: 20, range: 4.5, blocks: 0, melee: false,
    shot: { kind: 'dart', color: 0xffe08a, speed: 30, size: 0.08 },
    tint: 0xffd76a,
  },
  medic: {
    name: 'Field Medic', model: 'medic', blurb: 'Patches stitches mid-fight. Cannot fight at all.',
    cost: 90, n: 1, hp: 80, dps: 0, range: 0, blocks: 0, melee: false,
    heal: { rate: 14, radius: 5 },
    tint: 0xffa8d8,
  },
  hero: {
    name: 'The Hero', model: 'hero', blurb: 'There is only one. Everything near them hits harder.',
    cost: 200, n: 1, hp: 400, dps: 55, range: 1.4, blocks: 2, melee: true,
    unique: true, aura: { dmg: 0.18, radius: 6 },
    tint: 0xffe08a,
  },
  // ---- the rest of the toy box ----
  scouts: {
    name: 'Scout Pack', model: 'scout', blurb: 'Four small ones. Cheap, and there are four of them.',
    cost: 45, n: 4, hp: 50, dps: 8, range: 0.9, blocks: 1, melee: true,
    tint: 0xa0e8b4,
  },
  paladin: {
    name: 'The Paladin', model: 'paladin', blurb: 'One knight who has decided this is where it happens.',
    cost: 175, n: 1, hp: 620, dps: 30, range: 1.2, blocks: 2, melee: true,
    tint: 0xffe08a,
  },
  crossbows: {
    name: 'Crossbow Line', model: 'crossbow', blurb: 'Winds slowly. Goes through plate like it is not there.',
    cost: 115, n: 3, hp: 75, dps: 15, range: 5.2, blocks: 0, melee: false,
    vsArmor: { min: 4, mult: 2.0 },
    shot: { kind: 'bolt', color: 0xd8c49a, speed: 28, size: 0.10 },
    tint: 0x9ec7ff,
  },
  grenadiers: {
    name: 'Grenadiers', model: 'grenadier', blurb: 'Lobs a jack into the middle of the crowd. Hits the crowd.',
    cost: 135, n: 2, hp: 80, dps: 16, range: 4.4, blocks: 0, melee: false,
    splash: 1.8,
    shot: { kind: 'shell', color: 0x9fb0c8, speed: 18, size: 0.14 },
    tint: 0xffb07a,
  },
};
// grouped the same way: blockers, then the back rank, then support
export const SQUAD_ORDER = ['scouts', 'knights', 'spears', 'bruiser', 'paladin', 'hero',
  'archers', 'rifles', 'crossbows', 'grenadiers', 'medic'];
// Not in SQUAD_ORDER on purpose: dominoes are a Hand verb, not a purchase.
// They block like bodies, never fight, never revive, and clear at wave end.
SQUADS.dominoes = {
  name: 'Domino Wall', model: 'domino', blurb: 'three dominoes, standing where you drew them.',
  cost: 0, n: 3, hp: 60, dps: 0, range: 0, blocks: 1, melee: true, tint: 0xf0eee8, dominoes: true,
};

// ---------------- the Forgotten ----------------
// armor is flat reduction, floored by MIN_DAMAGE_FRAC so nothing is ever
// literally immune — being unable to scratch something reads as a bug, even
// when it is the correct answer to a badly built lane.
export const MIN_DAMAGE_FRAC = 0.15;
export const ENEMIES = {
  forgotten:  { name: 'Forgotten',   hp: 60,   spd: 1.6,  armor: 0,  bounty: 6, dmg: 9,   scale: 1.0 },
  sockpuppet: { name: 'Sock Puppet', hp: 32,   spd: 2.1,  armor: 0,  bounty: 4, dmg: 5,   scale: 1.0 },
  dragster:   { name: 'Dragster',    hp: 45,   spd: 4.2,  armor: 0,  bounty: 7, dmg: 8,   scale: 1.0, wheels: true },
  raider:     { name: 'Raider',      hp: 110,  spd: 2.6,  armor: 1,  bounty: 10, dmg: 14,  scale: 1.0, wheels: true },
  charger:    { name: 'Charger',     hp: 190,  spd: 2.2,  armor: 2,  bounty: 14, dmg: 22,  scale: 1.0,
                charge: { range: 3.5, mult: 2.6, knock: 0.8 } },
  zapbot:     { name: 'Zapbot',      hp: 95,   spd: 1.5,  armor: 1,  bounty: 12, dmg: 16,  scale: 1.0,
                ranged: { range: 4.5, dps: 16 } },
  golem:      { name: 'Brick Golem', hp: 380,  spd: 1.1,  armor: 5,  bounty: 22, dmg: 30,  scale: 1.05 },
  ram:        { name: 'Batter Ram',  hp: 300,  spd: 1.4,  armor: 3,  bounty: 20, dmg: 18,  scale: 1.0, vsSquad: 3.0 },
  hypno:      { name: 'Hypno Top',   hp: 140,  spd: 1.7,  armor: 0,  bounty: 18, dmg: 6,  scale: 1.0, spin: true,
                aura: { haste: 0.25, radius: 5 }, sleep: { every: 6, radius: 3.5, dur: 2.2 } },
  drone:      { name: 'Buzz Drone',  hp: 70,   spd: 3.0,  armor: 0,  bounty: 12, dmg: 0,  scale: 1.1, flying: 2.6 },
  catapult:   { name: 'Catapult',    hp: 220,  spd: 1.2,  armor: 2,  bounty: 24, dmg: 12,  scale: 1.0,
                siege: { range: 9, dmg: 55, every: 4.5 } },
  titanbot:   { name: 'Titanbot',    hp: 620,  spd: 1.3,  armor: 7,  bounty: 40, dmg: 38,  scale: 1.0 },
  monster:    { name: 'Closet Beast',hp: 700,  spd: 1.6,  armor: 4,  bounty: 45, dmg: 44,  scale: 1.0, lifesteal: 0.35 },
  mecha:      { name: 'MECHA-9',     hp: 1600, spd: 1.1,  armor: 8,  bounty: 120, dmg: 70, scale: 1.0, boss: 3 },
  colossus:   { name: 'The Colossus',hp: 2600, spd: 0.95, armor: 10, bounty: 180, dmg: 95, scale: 1.0, boss: 5 },
  forgottenking: {
    name: 'The Forgotten King', hp: 6000, spd: 0.9, armor: 12, bounty: 400, dmg: 130, scale: 1.0, boss: 20,
    summon: { type: 'forgotten', every: 7, count: 3 },
  },
};

// ---------------- waves ----------------
// Each wave is a list of groups: { t: enemy key, n: count, gap: seconds between
// spawns, at: seconds after wave start }. Read a row top to bottom and you can
// hear the wave: a trickle, then the thing the trickle was hiding.
export const WAVES = [
  /*  1 */[{ t: 'forgotten', n: 6, gap: 1.3, at: 0 }],
  /*  2 */[{ t: 'forgotten', n: 8, gap: 1.1, at: 0 }, { t: 'sockpuppet', n: 5, gap: 0.5, at: 7 }],
  /*  3 */[{ t: 'sockpuppet', n: 12, gap: 0.45, at: 0 }, { t: 'dragster', n: 3, gap: 1.6, at: 8 }],
  /*  4 */[{ t: 'forgotten', n: 8, gap: 0.9, at: 0 }, { t: 'raider', n: 4, gap: 1.4, at: 5 }],
  /*  5 */[{ t: 'drone', n: 5, gap: 1.2, at: 0 }, { t: 'forgotten', n: 8, gap: 0.9, at: 3 }],
  /*  6 */[{ t: 'charger', n: 4, gap: 2.0, at: 0 }, { t: 'sockpuppet', n: 14, gap: 0.4, at: 4 }],
  /*  7 */[{ t: 'zapbot', n: 5, gap: 1.5, at: 0 }, { t: 'forgotten', n: 10, gap: 0.7, at: 2 }],
  /*  8 */[{ t: 'golem', n: 3, gap: 3.0, at: 0 }, { t: 'raider', n: 6, gap: 1.0, at: 4 }, { t: 'drone', n: 4, gap: 1.0, at: 12 }],
  /*  9 */[{ t: 'ram', n: 3, gap: 2.6, at: 0 }, { t: 'charger', n: 5, gap: 1.6, at: 5 }, { t: 'sockpuppet', n: 16, gap: 0.35, at: 10 }],
  /* 10 */[{ t: 'mecha', n: 1, gap: 0, at: 0 }, { t: 'zapbot', n: 6, gap: 1.2, at: 3 }, { t: 'forgotten', n: 12, gap: 0.6, at: 8 }],
  /* 11 */[{ t: 'hypno', n: 2, gap: 4.0, at: 0 }, { t: 'golem', n: 4, gap: 2.2, at: 2 }, { t: 'dragster', n: 8, gap: 0.7, at: 9 }],
  /* 12 */[{ t: 'catapult', n: 3, gap: 3.2, at: 0 }, { t: 'raider', n: 8, gap: 0.9, at: 4 }, { t: 'drone', n: 7, gap: 0.9, at: 11 }],
  /* 13 */[{ t: 'titanbot', n: 3, gap: 3.4, at: 0 }, { t: 'zapbot', n: 8, gap: 1.0, at: 5 }, { t: 'charger', n: 6, gap: 1.3, at: 12 }],
  /* 14 */[{ t: 'monster', n: 2, gap: 4.0, at: 0 }, { t: 'hypno', n: 3, gap: 2.4, at: 3 }, { t: 'sockpuppet', n: 22, gap: 0.3, at: 8 }],
  /* 15 */[{ t: 'colossus', n: 1, gap: 0, at: 0 }, { t: 'golem', n: 5, gap: 1.8, at: 4 }, { t: 'drone', n: 8, gap: 0.8, at: 10 }],
  /* 16 */[{ t: 'catapult', n: 4, gap: 2.6, at: 0 }, { t: 'ram', n: 6, gap: 1.5, at: 4 }, { t: 'titanbot', n: 3, gap: 2.4, at: 12 }],
  /* 17 */[{ t: 'monster', n: 3, gap: 3.0, at: 0 }, { t: 'hypno', n: 4, gap: 2.0, at: 2 }, { t: 'dragster', n: 14, gap: 0.5, at: 8 }],
  /* 18 */[{ t: 'mecha', n: 2, gap: 6.0, at: 0 }, { t: 'zapbot', n: 10, gap: 0.8, at: 4 }, { t: 'drone', n: 12, gap: 0.6, at: 10 }],
  /* 19 */[{ t: 'colossus', n: 2, gap: 8.0, at: 0 }, { t: 'titanbot', n: 5, gap: 2.0, at: 4 }, { t: 'golem', n: 8, gap: 1.4, at: 14 }],
  /* 20 */[{ t: 'forgottenking', n: 1, gap: 0, at: 0 }, { t: 'monster', n: 4, gap: 3.0, at: 6 },
           { t: 'catapult', n: 4, gap: 2.4, at: 14 }, { t: 'forgotten', n: 20, gap: 0.5, at: 20 }],
];
export const DRAFT_AFTER = [3, 6, 9, 12, 15, 18];
export const WAVE_BONUS = (w) => 18 + 4 * w;

// Global enemy HP ramp, on top of the hand-authored wave table. The table
// authors the RHYTHM (what shows up, in what order, hiding behind what);
// this curve authors the PRESSURE. The slope is the difficulty dial.
export const HP_RAMP = (w, slope = 0.075) => 1 + slope * (w - 1);

// ---------------- difficulty (§14: three bedtimes, one game) ----------------
// A difficulty is a numbers profile and nothing else — same waves, same draft,
// same King. Every profile ships with its own 12-seed harness gate.
export const DIFFICULTY = {
  early: {
    name: 'early bedtime', blurb: 'a gentler night. the chest is deeper, the bosses hit softer.',
    chest: 26, slope: 0.044, bonus: (w) => Math.round((18 + 4 * w) * 1.3), handCd: 1,
    bossLeak: 0.5, bounty: 1,
  },
  lights: {
    name: 'lights out', blurb: 'the real night. winnable scarred, losable at the king.',
    chest: 20, slope: 0.075, bonus: (w) => 18 + 4 * w, handCd: 1,
    bossLeak: 1, bounty: 1,
  },
  longest: {
    name: 'the longest night', blurb: 'the forgotten remember everything. the hand gets tired.',
    chest: 20, slope: 0.102, bonus: (w) => 14 + 3 * w, handCd: 1.25,
    bossLeak: 1, bounty: 0.95,
  },
};

// ---------------- THE HAND (§6) — all four verbs, every number here ----------------
export const HAND = {
  flick:    { cd: 12, dmg: 90, knockMin: 3, knockMax: 5, daze: 1.0 },
  wind:     { cd: 25, dur: 5, mult: 2 },
  dominoes: { cd: 40, n: 3, hp: 60, blocks: 1 },
  marble:   { dmg: 55, speed: 7.5, radius: 1.15 }, // once per wave
  reach: 2 / 3, // the hand cannot touch the last third of the road
};

// Forward Post (the draft card) reveals real spots on the road, in order.
export const POSTS_EXTRA = [0.145, 0.475];

// ---------------- the chest draft ----------------
// Six chests, six identities. The chest you open biases nothing mechanically —
// the offer is drawn from the whole pool — but each card is written to belong
// to a family so that a run develops a recognisable shape instead of a pile
// of percentages.
export const FACTIONS = {
  classic: { name: 'Green Army',   prop: 'chest-classic', color: 0x7fa05a },
  knights: { name: 'Castle Set',   prop: 'chest-knights', color: 0x9ec7ff },
  bricks:  { name: 'Brick Bin',    prop: 'chest-bricks',  color: 0xf94144 },
  bots:    { name: 'Tin Bots',     prop: 'chest-bots',    color: 0x9ff0ff },
  plush:   { name: 'Plush Pile',   prop: 'chest-plush',   color: 0xffa8d8 },
  racers:  { name: 'Racer Case',   prop: 'chest-racers',  color: 0xffc27a },
};

export const CARDS = [
  { id: 'firesupport', fac: 'classic', name: 'Fire Support',   desc: 'All towers deal +12% damage.' },
  { id: 'extrapost',   fac: 'classic', name: 'Forward Post',   desc: 'Unlock one more rally post on the road.' },
  { id: 'dugin',       fac: 'classic', name: 'Dug In',         desc: 'Squad figures have +20% health.' },

  { id: 'pierce',      fac: 'knights', name: 'Armour Piercing',desc: 'All towers gain +3 pierce.' },
  { id: 'shieldwall',  fac: 'knights', name: 'Shield Wall',    desc: 'Blocking figures take 20% less damage.' },
  { id: 'sharpened',   fac: 'knights', name: 'Sharpened',      desc: 'Melee squads deal +25% damage.' },

  { id: 'splash',      fac: 'bricks',  name: 'Wider Splash',   desc: 'Splash radius +35%.' },
  { id: 'barricade',   fac: 'bricks',  name: 'Barricade',      desc: 'The last third of the road slows enemies 20%.' },
  { id: 'cheapbricks', fac: 'bricks',  name: 'Bulk Bricks',    desc: 'Towers cost 15% less to build.' },

  { id: 'overclock',   fac: 'bots',    name: 'Overclock',      desc: 'All towers fire 15% faster.' },
  { id: 'chainplus',   fac: 'bots',    name: 'Longer Arc',     desc: 'Tesla chains to 2 more targets.' },
  { id: 'flak',        fac: 'bots',    name: 'Flak Rounds',    desc: 'Every tower can shoot flyers.' },

  { id: 'fieldkit',    fac: 'plush',   name: 'Field Kit',      desc: 'Squads heal 8 hp/s while out of combat.' },
  { id: 'secondwind',  fac: 'plush',   name: 'Second Wind',    desc: 'A wiped squad revives once at half strength.' },
  { id: 'cozy',        fac: 'plush',   name: 'Cosy Lining',    desc: 'The chest gains +4 health.' },

  { id: 'fastcash',    fac: 'racers',  name: 'Fast Cash',      desc: 'Kills pay +25% marbles.' },
  { id: 'rushorder',   fac: 'racers',  name: 'Rush Order',     desc: 'Squads cost 20% less to deploy.' },
  { id: 'nitro',       fac: 'racers',  name: 'Nitro Springs',  desc: 'Ranged squads fire 20% faster.' },
];

// Default modifier state. The sim never branches on card ids — it reads these
// numbers — so a new card is one entry here plus one line in applyCard().
export const BASE_MODS = () => ({
  towerDmg: 1, towerRate: 1, towerCost: 1, pierce: 0, splash: 1,
  squadHp: 1, squadCost: 1, meleeDmg: 1, rangedRate: 1,
  blockerDR: 0, bounty: 1, chainBonus: 0, allFlak: false,
  regen: 0, revive: false, barricade: 0, extraPosts: 0,
});

export function applyCard(mods, id) {
  switch (id) {
    case 'firesupport': mods.towerDmg *= 1.12; break;
    case 'extrapost':   mods.extraPosts += 1; break;
    case 'dugin':       mods.squadHp *= 1.20; break;
    case 'pierce':      mods.pierce += 3; break;
    case 'shieldwall':  mods.blockerDR = 1 - (1 - mods.blockerDR) * 0.8; break;
    case 'sharpened':   mods.meleeDmg *= 1.25; break;
    case 'splash':      mods.splash *= 1.35; break;
    case 'barricade':   mods.barricade = Math.max(mods.barricade, 0.20); break;
    case 'cheapbricks': mods.towerCost *= 0.85; break;
    case 'overclock':   mods.towerRate *= 1.15; break;
    case 'chainplus':   mods.chainBonus += 2; break;
    case 'flak':        mods.allFlak = true; break;
    case 'fieldkit':    mods.regen += 8; break;
    case 'secondwind':  mods.revive = true; break;
    case 'cozy':        break; // handled by the sim (chest hp is state, not a modifier)
    case 'fastcash':    mods.bounty *= 1.25; break;
    case 'rushorder':   mods.squadCost *= 0.80; break;
    case 'nitro':       mods.rangedRate *= 1.20; break;
  }
  return mods;
}
