// ============================================================
// TOYBOX: LAST WATCH — the simulation.
//
// Headless on purpose. This module imports data.js and nothing else: no THREE,
// no DOM, no audio. That is what lets the balance harness run twenty waves in
// a few milliseconds with no renderer attached, and it is why the sim can be
// trusted — if a number is wrong you can prove it in a loop instead of
// watching for it.
//
// The view layer reads `sim.enemies` / `sim.towers` / `sim.squads` for state
// and drains `sim.events` for the things that happen between frames (a hit, a
// death, a shot leaving a barrel). The sim never reaches back.
// ============================================================

import {
  TOWERS, SQUADS, ENEMIES, WAVES, LEVEL_SCALE, MIN_DAMAGE_FRAC,
  CHEST_HP, START_MARBLES, BUILD_SECONDS, DRAFT_AFTER,
  BASE_MODS, applyCard, CARDS, PADS, MAPS, HP_RAMP, DIFFICULTY, HAND,
} from './data.js';

const TICK = 1 / 60;

// Blocking is the load-bearing mechanic, so its constants live together and
// are named: ENGAGE is how close an enemy must get to be caught by a blocker,
// RELEASE is how far it must be dragged before the grip breaks (hysteresis —
// without the gap, an enemy on the boundary flickers in and out of combat and
// every animation in the fight stutters).
const ENGAGE = 1.05;
const RELEASE = 1.9;
const REENGAGE_DELAY = 0.35;
const SWING = 1.0; // seconds between melee swings, both sides

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dist2 = (ax, az, bx, bz) => (ax - bx) ** 2 + (az - bz) ** 2;

export class Sim {
  constructor(path, opts = {}) {
    this.path = path;
    this.seed = opts.seed ?? 1337;
    this.rand = rng(this.seed);
    this.mods = BASE_MODS();
    this.marbles = START_MARBLES;
    this.chestMax = CHEST_HP;
    this.chestHp = CHEST_HP;
    this.wave = 0;               // waves cleared
    this.phase = 'build';
    this.phaseT = BUILD_SECONDS;
    this.towers = [];
    this.squads = [];
    this.enemies = [];
    this.shots = [];
    this.events = [];
    this.cards = [];
    this.offer = null;
    this.spawnQueue = [];
    this.waveT = 0;
    this.nextId = 1;
    this.kills = 0;
    this.leaked = 0;
    this.acc = 0;
    this.chest = path.at(path.total);
    this.spawnPt = path.at(0);
    // Which floor we are fighting on. The path is handed in already built
    // (the sim never touches geometry code); the pads come from the same map
    // object so the two can never disagree.
    this.mapKey = opts.map && MAPS[opts.map] ? opts.map : 'playmat';
    this.pads = MAPS[this.mapKey].pads;
    this.difficulty = opts.difficulty || 'lights';
    this.diff = DIFFICULTY[this.difficulty] || DIFFICULTY.lights;
    this.chestMax = this.diff.chest;
    this.chestHp = this.diff.chest;
    // THE HAND (§6) — per-verb cooldowns, marble is once per wave
    this.hand = { flick: 0, wind: 0, dominoes: 0, marbleUsed: false };
    this.marbleObj = null;
    this.speed = 1;           // view-set time scale; the sim itself stays fixed-tick
    // Invariant #6 names a NUMBER — the Hand is ~10-15% of a wave's damage budget
    // and never the majority — and nothing has ever checked it. These two counters
    // are the check. Pure accounting: written by hurtEnemy, read by the harness,
    // never read back by the sim, never hashed. They cannot change a single tick.
    this.stats = { spent: 0, earned: 0, dmgTotal: 0, dmgHand: 0 };
  }

  // ---------------- queries the UI asks ----------------
  padOccupied(i) { return this.towers.some((t) => t.pad === i); }
  postOccupied(i) { return this.squads.some((s) => s.post === i); }
  towerCost(key) { return Math.round(TOWERS[key].cost * this.mods.towerCost); }
  squadCost(key) { return Math.round(SQUADS[key].cost * this.mods.squadCost); }
  upgradeCost(t) {
    const s = LEVEL_SCALE[t.level];
    return s ? Math.round(TOWERS[t.key].cost * s.cost * this.mods.towerCost) : 0;
  }
  postCount(base) { return base + this.mods.extraPosts; }
  heroAlive() { return this.squads.some((s) => s.key === 'hero'); }

  emit(e) { this.events.push(e); }

  // ---------------- player actions ----------------
  build(padIndex, key) {
    const cost = this.towerCost(key);
    if (this.marbles < cost || this.padOccupied(padIndex)) return false;
    const [x, z] = this.pads[padIndex];
    this.marbles -= cost;
    this.stats.spent += cost;
    this.towers.push({
      id: this.nextId++, key, pad: padIndex, x, z, level: 1,
      cd: 0, aim: 0, mode: 'first', downT: 0, recoil: 0,
    });
    this.emit({ type: 'build', x, z, key });
    return true;
  }

  upgrade(towerId) {
    const t = this.towers.find((v) => v.id === towerId);
    if (!t || t.level >= 3) return false;
    const cost = this.upgradeCost(t);
    if (this.marbles < cost) return false;
    this.marbles -= cost;
    this.stats.spent += cost;
    t.level++;
    this.emit({ type: 'upgrade', x: t.x, z: t.z, level: t.level });
    return true;
  }

  sell(towerId) {
    const i = this.towers.findIndex((v) => v.id === towerId);
    if (i < 0) return false;
    const t = this.towers[i];
    let paid = TOWERS[t.key].cost * this.mods.towerCost;
    for (let l = 1; l < t.level; l++) paid += TOWERS[t.key].cost * LEVEL_SCALE[l].cost * this.mods.towerCost;
    const back = Math.round(paid * 0.6);
    this.marbles += back;
    this.emit({ type: 'sell', x: t.x, z: t.z, amount: back });
    this.towers.splice(i, 1);
    return true;
  }

  // Calling the wave early pays the remaining build time out as marbles —
  // the anti-passivity lever from research 1b: confidence is rewarded, but
  // never required.
  callWave() {
    if (this.phase !== 'build') return 0;
    const bonus = Math.round(this.phaseT * 1.5);
    this.marbles += bonus;
    this.stats.earned += bonus;
    this.emit({ type: 'callearly', bonus });
    this.phaseT = 0;
    this.startWave();
    return bonus;
  }

  // ---------------- THE HAND (§6) — all four verbs ----------------
  // Every verb resolves entirely in the sim: deterministic, replayable, and
  // the harness can model any of them. Cooldowns scale with difficulty
  // (the longest night: the hand gets tired).
  flickReady() { return this.hand.flick <= 0; }
  windReady() { return this.hand.wind <= 0; }
  dominoesReady() { return this.hand.dominoes <= 0; }
  marbleReady() { return !this.hand.marbleUsed && this.phase === 'fight'; }
  inReach(d, flying, flyLen) { return d <= (flying ? flyLen : this.path.total) * HAND.reach; }
  canFlick(e) { return !e.dead && this.inReach(e.d, e.flying, e.flyLen); }

  // FLICK: a finger does not care about armor; the toy tumbles back, dazed.
  flick(enemyId) {
    if (!this.flickReady()) return false;
    const e = this.enemies.find((x) => x.id === enemyId);
    if (!e || !this.canFlick(e)) return false;
    this.hand.flick = HAND.flick.cd * this.diff.handCd;
    const kb = (HAND.flick.knockMin + this.rand() * (HAND.flick.knockMax - HAND.flick.knockMin)) * (e.flying ? 0.6 : 1);
    e.d = Math.max(0, e.d - kb);
    if (e.blocker) this.releaseFrom(e);
    e.reengage = 1.0;
    e.daze = HAND.flick.daze;
    this.emit({ type: 'flick', x: e.x, y: e.y || 0, z: e.z, id: e.id });
    this.hurtEnemy(e, HAND.flick.dmg, 999, { color: 0xffe0b0, kind: 'flick', handFrac: 1 });
    return true;
  }

  // WIND THE KEY: a tower runs double-speed for a few seconds.
  wind(towerId) {
    if (!this.windReady()) return false;
    const t = this.towers.find((v) => v.id === towerId);
    if (!t || !TOWERS[t.key].dmg || t.downT > 0) return false;
    this.hand.wind = HAND.wind.cd * this.diff.handCd;
    t.windT = HAND.wind.dur;
    this.emit({ type: 'wind', x: t.x, z: t.z, id: t.id });
    return true;
  }

  // DOMINO WALL: three standing dominoes that block like bodies. They never
  // fight, never revive, and are cleared from the mat when the wave ends.
  dominoes(tFrac) {
    if (!this.dominoesReady()) return false;
    if (tFrac < 0.02 || tFrac > HAND.reach) return false;
    this.hand.dominoes = HAND.dominoes.cd * this.diff.handCd;
    const post = this.path.at(tFrac * this.path.total);
    const s = this.makeSquad(-1, 'dominoes', post);
    this.squads.push(s);
    this.emit({ type: 'dominoes', x: post.x, z: post.z });
    return true;
  }

  // THE MARBLE: rolls the whole road from the bed, once per wave.
  marble() {
    if (!this.marbleReady()) return false;
    this.hand.marbleUsed = true;
    this.marbleObj = { d: 0, hit: new Set() };
    this.emit({ type: 'marblestart' });
    return true;
  }

  stepMarble(dt) {
    const m = this.marbleObj;
    if (!m) return;
    m.d += HAND.marble.speed * dt;
    if (m.d >= this.path.total) {
      this.marbleObj = null;
      this.emit({ type: 'marbleend' });
      return;
    }
    const p = this.path.at(m.d);
    m.x = p.x; m.z = p.z; m.ang = p.ang;
    const r2 = HAND.marble.radius ** 2;
    for (const e of this.enemies) {
      if (e.dead || e.flying || m.hit.has(e.id)) continue;
      if (dist2(e.x, e.z, p.x, p.z) > r2) continue;
      m.hit.add(e.id);
      this.hurtEnemy(e, HAND.marble.dmg, 3, { color: 0xcfe8ff, kind: 'marble', handFrac: 1 });
      if (!e.dead && e.def.scale <= 1 && !e.def.boss) { e.daze = Math.max(e.daze, 0.5); }
    }
  }

  deploy(postIndex, key, posts) {
    const def = SQUADS[key];
    const cost = this.squadCost(key);
    if (this.marbles < cost || this.postOccupied(postIndex)) return false;
    if (def.unique && this.squads.some((s) => s.key === key)) return false;
    this.marbles -= cost;
    this.stats.spent += cost;
    const sq = this.makeSquad(postIndex, key, posts[postIndex]);
    this.squads.push(sq);
    this.emit({ type: 'deploy', x: posts[postIndex].x, z: posts[postIndex].z, key, sid: sq.id });
    return true;
  }

  makeSquad(postIndex, key, post, strength = 1) {
    const def = SQUADS[key];
    const figs = [];
    const n = def.n;
    // Formation: melee stand abreast across the lane, ranged fall in behind and
    // to the side so their line of fire is never the reason they died.
    const home = [];
    for (let i = 0; i < n; i++) {
      const lat = n === 1 ? 0 : (i / (n - 1) - 0.5) * 1.5;
      const back = def.melee ? 0 : -1.35;
      const px = post.x + Math.cos(post.ang) * lat + Math.sin(post.ang) * back;
      const pz = post.z - Math.sin(post.ang) * lat + Math.cos(post.ang) * back;
      const hp = Math.round(def.hp * this.mods.squadHp * strength);
      home.push({ x: px, z: pz });
      figs.push({
        id: this.nextId++, hp, maxHp: hp, x: px, z: pz, hx: px, hz: pz,
        ang: post.ang + Math.PI, cd: this.rand() * SWING, engaged: [],
        sleep: 0, state: 'idle', hitT: 0, dead: false, deathT: 0,
      });
    }
    return { id: this.nextId++, key, post: postIndex, figs, home, revived: strength < 1, ang: post.ang };
  }

  // ---------------- waves ----------------
  startWave() {
    if (this.phase !== 'build') return;
    const w = WAVES[this.wave];
    if (!w) return;
    this.spawnQueue = [];
    for (const g of w) {
      for (let i = 0; i < g.n; i++) this.spawnQueue.push({ t: g.t, at: g.at + i * g.gap });
    }
    this.spawnQueue.sort((a, b) => a.at - b.at);
    this.waveT = 0;
    this.hand.marbleUsed = false;
    this.phase = 'fight';
    this.emit({ type: 'wavestart', wave: this.wave + 1 });
  }

  spawn(key) {
    const def = ENEMIES[key];
    const flying = !!def.flying;
    const hp = Math.round(def.hp * HP_RAMP(this.wave + 1, this.diff.slope));
    const e = {
      id: this.nextId++, key, def,
      d: 0, lat: (this.rand() - 0.5) * 1.25,
      hp, maxHp: hp,
      x: this.spawnPt.x, z: this.spawnPt.z, y: flying ? def.flying : 0, ang: this.spawnPt.ang,
      flying, blocker: null, reengage: 0, cd: this.rand() * SWING,
      slow: 0, vuln: 0, haste: 0, hitT: 0, siegeT: def.siege ? def.siege.every : 0,
      summonT: def.summon ? def.summon.every : 0, sleepT: def.sleep ? def.sleep.every : 0,
      charging: 0, spinT: 0, daze: 0, dead: false,
    };
    if (flying) {
      // Flyers ignore the road entirely — that is the whole threat. Straight
      // line from the gap under the bed to the chest, and only a tower that
      // can look up gets a say.
      const dx = this.chest.x - this.spawnPt.x, dz = this.chest.z - this.spawnPt.z;
      e.flyLen = Math.hypot(dx, dz);
      e.flyDx = dx / e.flyLen; e.flyDz = dz / e.flyLen;
      e.ang = Math.atan2(dx, dz);
    }
    this.enemies.push(e);
    this.emit({ type: 'spawn', x: e.x, z: e.z, key });
    return e;
  }

  // ---------------- damage ----------------
  hurtEnemy(e, raw, pierce, opts = {}) {
    if (e.dead) return 0;
    const armor = Math.max(0, (e.def.armor || 0) - pierce);
    let dmg = Math.max(raw * MIN_DAMAGE_FRAC, raw - armor);
    dmg *= 1 + e.vuln;
    this.stats.dmgTotal += dmg;
    // handFrac: 1 for a flick or the marble (the kid did all of it), and for a
    // WOUND tower the share of its fire that only exists because the key was
    // turned — (mult-1)/mult, not the whole shot, which would flatter the Hand.
    if (opts.handFrac) this.stats.dmgHand += dmg * opts.handFrac;
    e.hp -= dmg;
    e.hitT = 0.14;
    if (opts.quiet !== true) {
      this.emit({ type: 'hit', x: e.x, y: e.y + e.def.scale * 0.3, z: e.z, dmg, color: opts.color ?? 0xffe28a, kind: opts.kind });
    }
    if (e.hp <= 0) this.killEnemy(e, opts);
    return dmg;
  }

  killEnemy(e, opts = {}) {
    if (e.dead) return;
    e.dead = true;
    this.kills++;
    const pay = Math.round(e.def.bounty * this.mods.bounty * this.diff.bounty);
    this.marbles += pay;
    this.stats.earned += pay;
    if (e.blocker) this.releaseFrom(e);
    this.emit({ type: 'death', x: e.x, y: e.y, z: e.z, key: e.key, pay, boss: !!e.def.boss });
  }

  hurtFigure(f, raw, squad) {
    if (f.dead) return;
    const def = SQUADS[squad.key];
    let dmg = raw;
    if (def.blocks > 0) dmg *= 1 - this.mods.blockerDR;
    f.hp -= dmg;
    f.hitT = 0.12;
    if (f.hp <= 0) {
      f.dead = true; f.deathT = 0;
      // free everything that was holding onto this figure
      for (const e of f.engaged) { e.blocker = null; e.reengage = REENGAGE_DELAY; }
      f.engaged.length = 0;
      this.emit({ type: 'figdeath', x: f.x, z: f.z, key: def.model });
    }
  }

  releaseFrom(e) {
    const f = e.blocker;
    if (!f) return;
    const i = f.engaged.indexOf(e);
    if (i >= 0) f.engaged.splice(i, 1);
    e.blocker = null;
  }

  // ---------------- snapshot / restore ----------------
  // A run is resumable only at a build phase, which is the trick that keeps
  // this trivial: no enemies, no shots, no engagements — just the shop state.
  // Written to localStorage by the view at every build-phase start.
  snapshot() {
    if (this.phase !== 'build' && this.phase !== 'draft') return null;
    return {
      v: 1, seed: this.seed, difficulty: this.difficulty, map: this.mapKey, wave: this.wave,
      chestHp: this.chestHp, chestMax: this.chestMax, marbles: this.marbles,
      cards: [...this.cards], kills: this.kills, leaked: this.leaked,
      towers: this.towers.map((t) => ({ key: t.key, pad: t.pad, level: t.level, mode: t.mode })),
      squads: this.squads.filter((s) => !SQUADS[s.key].dominoes && s.post >= 0)
        .map((s) => ({ key: s.key, post: s.post, revived: s.revived })),
    };
  }

  static restore(path, snap, posts) {
    const sim = new Sim(path, { seed: (snap.seed ?? 1) + snap.wave * 7919, difficulty: snap.difficulty, map: snap.map });
    for (const id of snap.cards) { sim.cards.push(id); applyCard(sim.mods, id); }
    sim.chestMax = snap.chestMax;
    sim.chestHp = snap.chestHp;
    sim.wave = snap.wave;
    sim.kills = snap.kills || 0;
    sim.leaked = snap.leaked || 0;
    for (const t of snap.towers) {
      const [x, z] = this.pads[t.pad];
      sim.towers.push({ id: sim.nextId++, key: t.key, pad: t.pad, x, z, level: t.level, cd: 0, aim: 0, mode: t.mode || 'first', downT: 0, recoil: 0, windT: 0 });
    }
    for (const q of snap.squads) {
      const s = sim.makeSquad(q.post, q.key, posts[q.post]);
      s.revived = !!q.revived;
      sim.squads.push(s);
    }
    sim.marbles = snap.marbles;
    sim.phase = 'build';
    sim.phaseT = BUILD_SECONDS;
    return sim;
  }

  // ---------------- main step ----------------
  update(dtReal) {
    // Fixed timestep. Real dt is accumulated and spent in whole ticks so the
    // sim produces identical results at 30fps and 144fps, and so a tab that
    // was backgrounded for four seconds does not teleport a boss into the chest.
    this.acc = Math.min(this.acc + dtReal, 0.25);
    while (this.acc >= TICK) { this.step(TICK); this.acc -= TICK; }
  }

  step(dt) {
    this.hand.flick = Math.max(0, this.hand.flick - dt);
    this.hand.wind = Math.max(0, this.hand.wind - dt);
    this.hand.dominoes = Math.max(0, this.hand.dominoes - dt);
    if (this.phase === 'won' || this.phase === 'lost' || this.phase === 'draft') return;

    if (this.phase === 'build') {
      this.phaseT -= dt;
      this.regenSquads(dt, true);
      if (this.phaseT <= 0) this.startWave();
      return;
    }

    this.waveT += dt;
    while (this.spawnQueue.length && this.spawnQueue[0].at <= this.waveT) {
      this.spawn(this.spawnQueue.shift().t);
    }

    this.applyAuras(dt);
    this.stepMarble(dt);
    this.stepEnemies(dt);
    this.stepSquads(dt);
    this.stepTowers(dt);
    this.stepShots(dt);

    this.enemies = this.enemies.filter((e) => !e.dead);
    for (const s of this.squads) s.figs = s.figs.filter((f) => !f.dead || (f.deathT += dt) < 1.4);
    this.reapSquads();

    if (!this.spawnQueue.length && this.enemies.length === 0) this.endWave();
  }

  endWave() {
    // A leak this tick may already have ended the run — the King walking into
    // the chest also empties the field, and "field empty" must never outrank
    // "you just lost". (Caught by the harness: WON with chest 0/20.)
    if (this.phase !== 'fight') return;
    this.wave++;
    const bonus = this.diff.bonus(this.wave);
    let income = 0;
    for (const t of this.towers) if (TOWERS[t.key].income) income += TOWERS[t.key].income * t.level;
    this.marbles += bonus + income;
    this.stats.earned += bonus + income;
    this.emit({ type: 'waveend', wave: this.wave, bonus, income });
    for (const t of this.towers) { t.downT = 0; t.windT = 0; }
    this.marbleObj = null;
    // dominoes are a wave-scoped gift: the hand tidies them away
    for (let i = this.squads.length - 1; i >= 0; i--) {
      if (SQUADS[this.squads[i].key].dominoes) {
        this.emit({ type: 'squadwipe', key: 'dominoes', post: -1 });
        this.squads.splice(i, 1);
      }
    }
    if (this.wave >= WAVES.length) { this.phase = 'won'; return; }
    if (DRAFT_AFTER.includes(this.wave)) { this.openDraft(); return; }
    this.phase = 'build';
    this.phaseT = BUILD_SECONDS;
  }

  openDraft() {
    // Three cards, never a duplicate of one already held, never two from the
    // same chest in one offer — an offer of three racer cards is technically a
    // choice and practically a coin flip.
    const held = new Set(this.cards);
    const pool = CARDS.filter((c) => !held.has(c.id));
    const pick = [];
    const facs = new Set();
    const bag = pool.slice();
    while (pick.length < 3 && bag.length) {
      const i = (this.rand() * bag.length) | 0;
      const c = bag.splice(i, 1)[0];
      if (facs.has(c.fac) && bag.length > 3 - pick.length) continue;
      facs.add(c.fac);
      pick.push(c);
    }
    this.offer = pick;
    this.phase = 'draft';
    this.emit({ type: 'draft', offer: pick });
  }

  takeCard(id) {
    if (this.phase !== 'draft') return;
    this.cards.push(id);
    applyCard(this.mods, id);
    if (id === 'cozy') { this.chestMax += 4; this.chestHp += 4; }
    if (id === 'dugin' || id === 'cozy') {
      for (const s of this.squads) for (const f of s.figs) {
        const def = SQUADS[s.key];
        const nu = Math.round(def.hp * this.mods.squadHp);
        f.hp += nu - f.maxHp; f.maxHp = nu;
      }
    }
    this.offer = null;
    this.phase = 'build';
    this.phaseT = BUILD_SECONDS;
    this.emit({ type: 'card', id });
  }

  // ---------------- auras ----------------
  applyAuras(dt) {
    const glue = this.towers.filter((t) => TOWERS[t.key].aura && t.downT <= 0);
    const hypnos = this.enemies.filter((e) => e.def.aura && !e.dead);
    for (const e of this.enemies) {
      let slow = 0, vuln = 0, haste = 0;
      for (const g of glue) {
        const a = TOWERS[g.key].aura;
        const r = TOWERS[g.key].range * LEVEL_SCALE[g.level - 1].range;
        if (dist2(e.x, e.z, g.x, g.z) <= r * r) { slow = Math.max(slow, a.slow); vuln = Math.max(vuln, a.vuln); }
      }
      if (this.mods.barricade && e.d > this.path.total * 0.667) slow = Math.max(slow, this.mods.barricade);
      for (const h of hypnos) {
        if (h === e) continue;
        if (dist2(e.x, e.z, h.x, h.z) <= h.def.aura.radius ** 2) haste = Math.max(haste, h.def.aura.haste);
      }
      e.slow = slow; e.vuln = vuln; e.haste = haste;
    }
  }

  heroBonus(x, z) {
    const h = this.squads.find((s) => s.key === 'hero');
    if (!h) return 1;
    const a = SQUADS.hero.aura;
    for (const f of h.figs) {
      if (f.dead) continue;
      if (dist2(x, z, f.x, f.z) <= a.radius * a.radius) return 1 + a.dmg;
    }
    return 1;
  }

  // ---------------- enemies ----------------
  stepEnemies(dt) {
    for (const e of this.enemies) {
      if (e.dead) continue;
      if (e.hitT > 0) e.hitT -= dt;
      if (e.reengage > 0) e.reengage -= dt;
      if (e.def.spin) e.spinT += dt;
      if (e.daze > 0) { e.daze -= dt; continue; } // flicked flat on its back

      // hypno's nap gas: takes a figure out of the fight without killing it,
      // which is far more annoying and far more interesting than damage
      if (e.def.sleep) {
        e.sleepT -= dt;
        if (e.sleepT <= 0) {
          e.sleepT = e.def.sleep.every;
          for (const s of this.squads) for (const f of s.figs) {
            if (!f.dead && dist2(f.x, f.z, e.x, e.z) <= e.def.sleep.radius ** 2) {
              f.sleep = e.def.sleep.dur;
              this.emit({ type: 'sleep', x: f.x, z: f.z });
            }
          }
        }
      }

      // the King keeps calling up the ones nobody came back for
      if (e.def.summon) {
        e.summonT -= dt;
        if (e.summonT <= 0) {
          e.summonT = e.def.summon.every;
          for (let i = 0; i < e.def.summon.count; i++) {
            const m = this.spawn(e.def.summon.type);
            m.d = Math.max(0, e.d - 1.2 - i * 0.5);
          }
          this.emit({ type: 'summon', x: e.x, z: e.z });
        }
      }

      // catapults tip towers over instead of destroying them: you lose the
      // tower's output for six seconds, not the marbles you spent on it
      if (e.def.siege) {
        e.siegeT -= dt;
        if (e.siegeT <= 0) {
          const r2 = e.def.siege.range ** 2;
          const up = this.towers.filter((t) => t.downT <= 0 && dist2(t.x, t.z, e.x, e.z) <= r2);
          if (up.length) {
            const t = up[(this.rand() * up.length) | 0];
            t.downT = 6;
            e.siegeT = e.def.siege.every;
            this.emit({ type: 'siege', fx: e.x, fz: e.z, x: t.x, z: t.z });
          } else e.siegeT = 0.6;
        }
      }

      if (e.flying) { this.stepFlyer(e, dt); continue; }

      // ---- blocking ----
      if (e.blocker && (e.blocker.dead || dist2(e.x, e.z, e.blocker.x, e.blocker.z) > RELEASE * RELEASE)) {
        this.releaseFrom(e);
        e.reengage = REENGAGE_DELAY;
      }
      if (!e.blocker && e.reengage <= 0) {
        let best = null, bestD = ENGAGE * ENGAGE;
        for (const s of this.squads) {
          const def = SQUADS[s.key];
          if (!def.blocks) continue;
          for (const f of s.figs) {
            if (f.dead || f.engaged.length >= def.blocks) continue;
            const d2 = dist2(e.x, e.z, f.x, f.z);
            if (d2 < bestD) { bestD = d2; best = f; }
          }
        }
        if (best) { e.blocker = best; best.engaged.push(e); }
      }

      if (e.blocker) {
        // engaged: stand and fight
        e.ang = Math.atan2(e.blocker.x - e.x, e.blocker.z - e.z);
        e.cd -= dt;
        if (e.def.charge && e.charging <= 0) {
          e.charging = 1; // a charger's first blow is the one that hurts
        }
        if (e.cd <= 0) {
          e.cd = SWING;
          let dmg = e.def.dmg * (e.def.vsSquad || 1);
          if (e.def.charge && e.charging === 1) { dmg *= e.def.charge.mult; e.charging = 2; }
          const f = e.blocker;
          const sq = this.squads.find((s) => s.figs.includes(f));
          if (sq) {
            const before = f.hp;
            this.hurtFigure(f, dmg, sq);
            this.emit({ type: 'melee', x: f.x, z: f.z, from: 'enemy', key: e.key });
            if (f.dead && e.def.lifesteal) {
              e.hp = Math.min(e.maxHp, e.hp + before * e.def.lifesteal);
              this.emit({ type: 'heal', x: e.x, z: e.z });
            }
          }
        }
        continue;
      }

      e.charging = 0;
      // ---- march ----
      const spd = e.def.spd * (1 - e.slow) * (1 + e.haste);
      e.d += spd * dt;
      if (e.d >= this.path.total) { this.leak(e); continue; }
      const p = this.path.at(e.d);
      const nx = Math.cos(p.ang), nz = -Math.sin(p.ang); // lane normal
      e.x = p.x + nx * e.lat;
      e.z = p.z + nz * e.lat;
      e.ang = p.ang;
    }
  }

  stepFlyer(e, dt) {
    const spd = e.def.spd * (1 - e.slow) * (1 + e.haste);
    e.d += spd * dt;
    if (e.d >= e.flyLen) { this.leak(e); return; }
    e.x = this.spawnPt.x + e.flyDx * e.d;
    e.z = this.spawnPt.z + e.flyDz * e.d;
    e.y = e.def.flying + Math.sin(e.d * 2.4) * 0.12;
  }

  leak(e) {
    const cost = e.def.boss ? Math.ceil(e.def.boss * this.diff.bossLeak) : 1;
    this.chestHp -= cost;
    this.leaked++;
    e.dead = true;
    if (e.blocker) this.releaseFrom(e);
    this.emit({ type: 'leak', x: this.chest.x, z: this.chest.z, cost, key: e.key });
    if (this.chestHp <= 0) { this.chestHp = 0; this.phase = 'lost'; this.emit({ type: 'lost' }); }
  }

  // ---------------- squads ----------------
  regenSquads(dt, buildPhase) {
    const rate = buildPhase ? 9999 : this.mods.regen;
    if (!rate) return;
    for (const s of this.squads) {
      for (const f of s.figs) {
        if (f.dead) continue;
        if (!buildPhase && f.engaged.length) continue;
        f.hp = Math.min(f.maxHp, f.hp + rate * dt);
      }
    }
    // between waves the line reforms: anyone who fell gets picked back up
    if (buildPhase) {
      for (const s of this.squads) {
        if (SQUADS[s.key].dominoes) continue;
        for (const f of s.figs) if (f.dead) { f.dead = false; f.hp = f.maxHp; f.engaged.length = 0; }
      }
    }
  }

  stepSquads(dt) {
    const heroDmg = this.mods.meleeDmg;
    for (const s of this.squads) {
      const def = SQUADS[s.key];
      for (const f of s.figs) {
        if (f.dead) continue;
        if (f.hitT > 0) f.hitT -= dt;
        if (f.sleep > 0) {
          f.sleep -= dt; f.state = 'sleep';
          if (f.sleep <= 0) this.emit({ type: 'wake', x: f.x, z: f.z });
          continue;
        }

        // medics never fight; they top up whoever is closest to falling over
        if (def.heal) {
          f.state = 'heal';
          const r2 = def.heal.radius ** 2;
          let target = null, worst = 1;
          for (const o of this.squads) for (const g of o.figs) {
            if (g.dead || g === f) continue;
            const frac = g.hp / g.maxHp;
            if (frac < worst && dist2(f.x, f.z, g.x, g.z) <= r2) { worst = frac; target = g; }
          }
          if (target) {
            target.hp = Math.min(target.maxHp, target.hp + def.heal.rate * dt);
            f.ang = Math.atan2(target.x - f.x, target.z - f.z);
            f.state = 'attack';
            if ((f.cd -= dt) <= 0) { f.cd = 1.1; this.emit({ type: 'heal', x: target.x, z: target.z }); }
          }
          continue;
        }

        const mult = (def.melee ? heroDmg : 1) * this.heroBonus(f.x, f.z);

        if (def.melee) {
          const foe = f.engaged[0];
          if (!foe || foe.dead) { f.state = 'idle'; f.ang = s.ang + Math.PI; continue; }
          if (!def.dps) { f.state = 'idle'; continue; } // dominoes hold, never swing
          f.state = 'attack';
          f.ang = Math.atan2(foe.x - f.x, foe.z - f.z);
          f.cd -= dt;
          if (f.cd <= 0) {
            f.cd = SWING;
            let raw = def.dps * mult;
            if (def.vsArmor && (foe.def.armor || 0) >= def.vsArmor.min) raw *= def.vsArmor.mult;
            this.hurtEnemy(foe, raw, this.mods.pierce, { color: def.tint, kind: 'melee' });
            this.emit({ type: 'melee', x: foe.x, z: foe.z, from: 'squad', key: def.model });
            if (def.knockback && !foe.dead && !foe.flying) {
              foe.d = Math.max(0, foe.d - def.knockback);
              this.releaseFrom(foe); foe.reengage = REENGAGE_DELAY;
            }
          }
          continue;
        }

        // ranged: nearest living enemy in range, ignore flyers unless we can
        // actually elevate (nobody in the squad roster can, by design — that is
        // what the Roost is for)
        const r2 = def.range ** 2;
        let best = null, bd = r2;
        for (const e of this.enemies) {
          if (e.dead || e.flying) continue;
          const d2 = dist2(f.x, f.z, e.x, e.z);
          if (d2 < bd) { bd = d2; best = e; }
        }
        if (!best) { f.state = 'idle'; f.ang = s.ang + Math.PI; continue; }
        f.state = 'attack';
        f.ang = Math.atan2(best.x - f.x, best.z - f.z);
        f.cd -= dt;
        if (f.cd <= 0) {
          f.cd = 1 / this.mods.rangedRate;
          this.shots.push({
            x: f.x, y: 0.42, z: f.z, target: best, dmg: def.dps * mult, pierce: this.mods.pierce,
            speed: def.shot.speed, splash: (def.splash || 0) * this.mods.splash, arc: !!def.splash, color: def.shot.color,
            kind: def.shot.kind, size: def.shot.size,
          });
          this.emit({ type: 'shoot', x: f.x, y: 0.42, z: f.z, ang: f.ang, kind: def.shot.kind, color: def.shot.color });
        }
      }
    }
  }

  reapSquads() {
    for (let i = this.squads.length - 1; i >= 0; i--) {
      const s = this.squads[i];
      if (s.figs.some((f) => !f.dead)) continue;
      if (s.figs.length) continue; // still playing out death animations
      // Second Wind: the plush chest stitches the squad back together, once —
      // half health, same post, same footprints on the mat
      if (this.mods.revive && !s.revived && !SQUADS[s.key].dominoes) {
        s.revived = true;
        const def = SQUADS[s.key];
        for (const h of s.home) {
          const hp = Math.max(1, Math.round(def.hp * this.mods.squadHp * 0.5));
          s.figs.push({
            id: this.nextId++, hp, maxHp: Math.round(def.hp * this.mods.squadHp),
            x: h.x, z: h.z, hx: h.x, hz: h.z,
            ang: s.ang + Math.PI, cd: this.rand() * SWING, engaged: [],
            sleep: 0, state: 'idle', hitT: 0, dead: false, deathT: 0,
          });
        }
        this.emit({ type: 'revive', key: s.key, post: s.post });
        continue;
      }
      this.squads.splice(i, 1);
      this.emit({ type: 'squadwipe', key: s.key, post: s.post });
    }
  }

  // ---------------- towers ----------------
  pickTarget(t, def, range) {
    const r2 = range * range;
    let best = null, bestScore = -Infinity;
    for (const e of this.enemies) {
      if (e.dead) continue;
      const canHit = def.air === 'only' ? e.flying : (e.flying ? (def.air === true || this.mods.allFlak) : true);
      if (!canHit) continue;
      if (dist2(t.x, t.z, e.x, e.z) > r2) continue;
      let score;
      switch (t.mode) {
        case 'last':     score = -e.d; break;
        case 'strong':   score = e.hp; break;
        case 'close':    score = -dist2(t.x, t.z, e.x, e.z); break;
        default:         score = e.d; break; // 'first'
      }
      if (score > bestScore) { bestScore = score; best = e; }
    }
    return best;
  }

  stepTowers(dt) {
    // Tinker sheds are resolved first: a boosted tower needs to know its rate
    // before it decides whether it may fire this tick.
    const boosters = this.towers.filter((t) => TOWERS[t.key].boost && t.downT <= 0);

    for (const t of this.towers) {
      if (t.recoil > 0) t.recoil = Math.max(0, t.recoil - dt * 5);
      if (t.downT > 0) { t.downT -= dt; continue; }
      const def = TOWERS[t.key];

      // PULSE towers buy the OTHER currency (§3): seconds, not damage. No
      // projectile and no chosen target — a periodic effect on everything in
      // range. Jack shoves them back down the road they already walked; the
      // Music Box sits them down where they stand (§12.7: sleep, not death).
      if (def.pulse) {
        const LP = LEVEL_SCALE[t.level - 1];
        t.cd -= dt;
        if (t.cd > 0) continue;
        t.cd = 1 / (def.rate * LP.rate * this.mods.towerRate);
        t.recoil = 1;
        const pr = def.range * LP.range;
        let hit = 0;
        for (const e of this.enemies) {
          if (e.dead || (e.flying && def.air !== true)) continue;
          if (dist2(e.x, e.z, t.x, t.z) > pr * pr) continue;
          hit++;
          if (def.pulse.knock) {
            // a boss shuffles; everything else gets shoved a real distance
            e.d = Math.max(0, e.d - def.pulse.knock * LP.dmg * (e.def.boss ? 0.25 : 1));
            if (e.blocker) this.releaseFrom(e);
            e.reengage = Math.max(e.reengage, 0.5);
          }
          if (def.pulse.daze) e.daze = Math.max(e.daze, def.pulse.daze * (e.def.boss ? 0.3 : 1));
          if (def.pulse.dmg) this.hurtEnemy(e, def.pulse.dmg * LP.dmg, 99, { color: def.tint, kind: 'pulse' });
        }
        if (hit) this.emit({ type: 'pulse', x: t.x, z: t.z, r: pr, key: t.key, color: def.tint });
        continue;
      }
      if (!def.dmg) continue;

      const L = LEVEL_SCALE[t.level - 1];
      const range = def.range * L.range;
      let rate = def.rate * L.rate * this.mods.towerRate;
      for (const b of boosters) {
        if (b === t) continue;
        const br = TOWERS[b.key].range * LEVEL_SCALE[b.level - 1].range;
        if (dist2(t.x, t.z, b.x, b.z) <= br * br) { rate *= 1 + TOWERS[b.key].boost.rate; break; }
      }

      let handFrac = 0;
      if (t.windT > 0) {
        t.windT -= dt; rate *= HAND.wind.mult;
        handFrac = 1 - 1 / HAND.wind.mult;   // the share of this fire the kid bought
      }
      t.cd -= dt;
      const target = this.pickTarget(t, def, range);
      if (target) t.aim = Math.atan2(target.x - t.x, target.z - t.z);
      if (!target || t.cd > 0) continue;

      t.cd = 1 / rate;
      t.recoil = 1;
      const dmg = def.dmg * L.dmg * this.mods.towerDmg;
      const pierce = def.pierce + this.mods.pierce;
      const muzzleY = 0.9 + t.level * 0.12;

      if (def.instant) {
        // tesla: resolve the whole chain now, hand the view a polyline
        const hops = [target];
        let cur = target;
        const links = (def.chain + this.mods.chainBonus) - 1;
        const used = new Set([target.id]);
        for (let i = 0; i < links; i++) {
          let nxt = null, nd = 3.2 * 3.2;
          for (const e of this.enemies) {
            if (e.dead || used.has(e.id)) continue;
            if (e.flying && !(def.air === true || def.air === 'only' || this.mods.allFlak)) continue;
            const d2 = dist2(cur.x, cur.z, e.x, e.z);
            if (d2 < nd) { nd = d2; nxt = e; }
          }
          if (!nxt) break;
          used.add(nxt.id); hops.push(nxt); cur = nxt;
        }
        let mult = 1;
        for (const h of hops) {
          this.hurtEnemy(h, dmg * mult, pierce, { color: def.shot.color, kind: 'zap', handFrac });
          mult *= def.chainFalloff;
        }
        this.emit({
          type: 'zap', color: def.shot.color,
          pts: [{ x: t.x, y: muzzleY, z: t.z }, ...hops.map((h) => ({ x: h.x, y: h.y + 0.25, z: h.z }))],
        });
        continue;
      }

      this.shots.push({
        x: t.x, y: muzzleY, z: t.z, target, dmg, pierce,
        speed: def.shot.speed, splash: (def.splash || 0) * this.mods.splash,
        arc: !!def.arc, color: def.shot.color, kind: def.shot.kind, size: def.shot.size,
        t: 0, sx: t.x, sy: muzzleY, sz: t.z, hand: handFrac,
      });
      this.emit({ type: 'shoot', x: t.x, y: muzzleY, z: t.z, ang: t.aim, kind: def.shot.kind, color: def.shot.color, tower: true });
    }
  }

  // ---------------- projectiles ----------------
  stepShots(dt) {
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      const tgt = s.target;
      // A shot whose target died mid-flight keeps going to where it was aimed
      // rather than vanishing — a dart that evaporates in mid-air is the kind
      // of small wrongness players feel without being able to name.
      const tx = tgt && !tgt.dead ? tgt.x : s.lx ?? s.x;
      const ty = tgt && !tgt.dead ? tgt.y + 0.25 : s.ly ?? s.y;
      const tz = tgt && !tgt.dead ? tgt.z : s.lz ?? s.z;
      s.lx = tx; s.ly = ty; s.lz = tz;

      const dx = tx - s.x, dy = ty - s.y, dz = tz - s.z;
      const d = Math.hypot(dx, dy, dz);
      const stepLen = s.speed * dt;

      if (d <= stepLen || d < 0.001) {
        this.impact(s, tx, ty, tz);
        this.shots.splice(i, 1);
        continue;
      }
      s.x += (dx / d) * stepLen;
      s.y += (dy / d) * stepLen;
      s.z += (dz / d) * stepLen;
      s.ang = Math.atan2(dx, dz);
      s.pitch = Math.asin(Math.max(-1, Math.min(1, dy / d)));
      if (s.arc) {
        // a mortar should look like a mortar: lift the shell off the straight
        // line by a parabola in flight-progress, purely visual
        s.t = (s.t || 0) + dt;
        s.lift = Math.sin(Math.min(1, s.t / (Math.hypot(tx - s.sx, tz - s.sz) / s.speed)) * Math.PI) * 1.9;
      }
    }
  }

  impact(s, x, y, z) {
    if (s.splash > 0) {
      const r2 = s.splash * s.splash;
      for (const e of this.enemies) {
        if (e.dead) continue;
        if (dist2(e.x, e.z, x, z) > r2) continue;
        this.hurtEnemy(e, s.dmg, s.pierce, { color: s.color, kind: 'splash', quiet: true, handFrac: s.hand });
      }
      this.emit({ type: 'boom', x, y: 0, z, r: s.splash, color: s.color });
      return;
    }
    if (s.target && !s.target.dead) {
      this.hurtEnemy(s.target, s.dmg, s.pierce, { color: s.color, kind: s.kind, handFrac: s.hand });
    }
    this.emit({ type: 'impact', x, y, z, color: s.color, kind: s.kind });
  }
}
