// ============================================================
// TOYBOX: LAST WATCH — the balance referee.
//
//   node harness.mjs                 → 3 profiles × 6 seeds, summary + histograms
//   node harness.mjs mid 7           → one verbose run, per-wave table
//   node harness.mjs sweep           → the tuning matrix (profiles × seeds), CSV-ish
//   node harness.mjs all             → all 3 difficulties + their §14 gates
//   node harness.mjs maps            → every map swept and gated (geometry ships measured)
//   node harness.mjs det             → determinism: same seed ⇒ identical run
//   node harness.mjs gate            → regression: fingerprints vs baseline.json
//   node harness.mjs bless           → re-record the baseline after an intended change
//
// House law: single-seed balance data is noise. Every tuning conclusion in the
// bible cites the AVG block this file prints, n ≥ 4.
//
// The harness plays WITHOUT the Hand. The Hand is juice on top (bible §6) —
// tuning to scripted no-Hand play means a human's Hand covers a human's
// imperfect build order. If scripted play only wins WITH the Hand modeled,
// the wave is mistuned. That asymmetry is deliberate.
// ============================================================

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Sim } from './sim.js';
import { PADS, WAVES, MAPS, MAP_ORDER, HAND } from './data.js';
import { buildPath, postPositions, coverage } from './path.js';

// THE REAL ROADS. The harness measures the same geometry the game ships:
// same splines, same pads, same posts. (v1 used a straight-line stub, which
// silently put half the pads out of range and made timid collapse at wave 2
// for reasons that had nothing to do with tuning. Geometry is not a detail.)
const MAPCACHE = {};
function mapOf(key) {
  if (!MAPCACHE[key]) {
    const cfg = MAPS[key];
    const p = buildPath(cfg.path);
    MAPCACHE[key] = { key, cfg, path: p, posts: postPositions(p, cfg.posts), pads: cfg.pads };
  }
  return MAPCACHE[key];
}
const path = mapOf('playmat').path;   // kept: the §8 bands were measured here
const posts = mapOf('playmat').posts;

// Geometry audit, runs on every sweep: no pad may crowd the lane. This caught
// five bad pads on 2026-08-16 (one visibly ON the road in a capture). Fail
// loudly — a bad pad invalidates every balance number after it.
{
  const NEED = 2.60;
  const bad = [];
  for (const key of MAP_ORDER) {
    const M = mapOf(key);
    M.pads.forEach(([x, z], i) => {
      let min = 1e9;
      for (let d = 0; d < M.path.total; d += 0.15) {
        const p = M.path.at(d);
        min = Math.min(min, Math.hypot(p.x - x, p.z - z));
      }
      if (min < NEED) bad.push(`${key} pad ${i} (${x},${z}) clearance ${min.toFixed(2)}`);
    });
  }
  if (bad.length) { console.error('⚠️ PAD AUDIT FAILED:\n  ' + bad.join('\n  ')); process.exit(1); }
}

// ---------------- FINGERPRINTS (§11's "next tools to add") ----------------
// A run's fingerprint is a rolling 32-bit hash of everything the sim can be
// OBSERVED to do: entity positions, hp, cooldowns, the bank, the chest. Two
// runs of one seed must produce the same number, or the sim stopped being
// deterministic (Invariant #1) and every balance number in the bible is void.
//
// Why observable state and not the RNG cursor: `rand` is a closure and its
// counter is private, and a divergence that never reaches state is not a
// divergence that matters. The happy consequence is that this needed ZERO
// changes inside sim.js — the referee stays outside the thing it referees.
const H0 = 2166136261;
const hnum = (h, v) => {
  const n = ((v || 0) * 4096) | 0;   // quantise to an int; ints stay exact
  h = Math.imul(h ^ (n & 0xffff), 16777619) >>> 0;
  return Math.imul(h ^ ((n >>> 16) & 0xffff), 16777619) >>> 0;
};
const hstr = (h, v) => {
  const t = String(v == null ? '' : v);
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619) >>> 0;
  return h;
};
const hex = (h) => (h >>> 0).toString(16).padStart(8, '0');

// Fold one snapshot of the whole board into the rolling hash. Array order is
// the sim's own and therefore deterministic — do not sort here, sorting would
// HIDE an ordering bug, which is exactly the kind this tool exists to catch.
function fold(h, sim) {
  h = hstr(h, sim.phase);
  h = hnum(h, sim.wave); h = hnum(h, sim.chestHp); h = hnum(h, sim.marbles);
  h = hnum(h, sim.kills); h = hnum(h, sim.leaked); h = hnum(h, sim.nextId);
  h = hnum(h, sim.hand.flick); h = hnum(h, sim.hand.wind); h = hnum(h, sim.hand.dominoes);
  for (const t of sim.towers) {
    h = hstr(h, t.key); h = hnum(h, t.id); h = hnum(h, t.level); h = hnum(h, t.cd);
    h = hnum(h, t.aim); h = hnum(h, t.downT); h = hstr(h, t.mode);
  }
  for (const q of sim.squads) {
    h = hstr(h, q.key); h = hnum(h, q.id); h = hnum(h, q.post);
    for (const f of q.figs) {
      h = hnum(h, f.id); h = hnum(h, f.hp); h = hnum(h, f.x); h = hnum(h, f.z);
      h = hnum(h, f.cd); h = hnum(h, f.sleep); h = hstr(h, f.state); h = hnum(h, f.dead ? 1 : 0);
    }
  }
  for (const e of sim.enemies) {
    h = hstr(h, e.key); h = hnum(h, e.id); h = hnum(h, e.d); h = hnum(h, e.lat);
    h = hnum(h, e.hp); h = hnum(h, e.x); h = hnum(h, e.z); h = hnum(h, e.y);
    h = hnum(h, e.cd); h = hnum(h, e.slow); h = hnum(h, e.vuln); h = hnum(h, e.haste);
    h = hnum(h, e.daze); h = hnum(h, e.blocker ? e.blocker.id : 0); h = hnum(h, e.dead ? 1 : 0);
  }
  for (const p of sim.shots) {
    h = hnum(h, p.x); h = hnum(h, p.y); h = hnum(h, p.z);
    h = hnum(h, p.dmg); h = hnum(h, p.target ? p.target.id : 0);
  }
  for (const c of sim.cards) h = hstr(h, c);
  return h;
}

// Source stamp — when a fingerprint moves, this says WHICH file moved it.
// (fileURLToPath, never URL.pathname: the workspace path has a space. §9.)
function sourceStamp() {
  const out = {};
  for (const f of ['sim.js', 'data.js', 'path.js']) {
    try { out[f] = hex(hstr(H0, readFileSync(fileURLToPath(new URL('./' + f, import.meta.url)), 'utf8'))); }
    catch { out[f] = 'missing'; }
  }
  return out;
}

// ---------------- the three players ----------------
// timid  — under-spends, hoards, no upgrades until very flush, forgets air
//          until it hurts. Should LOSE most runs: the game must be losable.
// mid    — sensible order, banks a cushion, drafts front card. The tuning
//          target: wins most runs with a scratched chest.
// greedy — spends every marble instantly, upgrades early, perfect air prep.
//          Should win comfortably but not untouched.
const PROFILE_DEFS = {
  timid: {
    cushion: 160, upgradeCushion: 400, readsPreview: false,
    towers: ['poptower', 'poptower', 'ballista', 'bunker', 'roost', 'poptower', 'ballista'],
    squads: ['knights', 'archers'],
    draft: (offer) => offer[offer.length - 1].id, // takes whatever's last
  },
  mid: {
    cushion: 60, upgradeCushion: 140, readsPreview: true,
    towers: ['poptower', 'ballista', 'poptower', 'roost', 'bunker', 'tesla', 'ballista', 'glue', 'tinker', 'bunker', 'tesla', 'poptower', 'ballista', 'roost'],
    squads: ['knights', 'archers', 'bruiser', 'spears', 'rifles', 'medic', 'hero'],
    draft: (offer) => offer[0].id,
  },
  greedy: {
    cushion: 0, upgradeCushion: 40, readsPreview: true,
    towers: ['poptower', 'roost', 'ballista', 'tesla', 'bunker', 'ballista', 'tesla', 'tinker', 'glue', 'bunker', 'ballista', 'poptower', 'roost', 'tesla', 'bunker', 'ballista'],
    squads: ['knights', 'bruiser', 'archers', 'spears', 'hero', 'rifles', 'medic'],
    // greedy drafts for damage: prefers a rules card if offered, else first
    draft: (offer) => (offer.find((c) => ['flak', 'overclock', 'firesupport'].includes(c.id)) || offer[0]).id,
  },
  // `mid` with hands. Same shopping list, same cushions, same draft — the ONLY
  // difference is that this one reaches into the room. Any gap between the two
  // is the Hand's actual worth (Invariant #6).
  handy: {
    cushion: 60, upgradeCushion: 140, readsPreview: true, hand: true,
    towers: ['poptower', 'ballista', 'poptower', 'roost', 'bunker', 'tesla', 'ballista', 'glue', 'tinker', 'bunker', 'tesla', 'poptower', 'ballista', 'roost'],
    squads: ['knights', 'archers', 'bruiser', 'spears', 'rifles', 'medic', 'hero'],
    draft: (offer) => offer[0].id,
  },
  // Added with the second shelf of towers. Its ONLY job is to keep the new
  // content honest: same skill tier as `mid`, different roster. If it wins far
  // more than mid the new towers are underpriced; far less and they are traps.
  // The three original profiles are deliberately untouched, so the §8 bands
  // stay comparable to every battery ever run.
  newtoys: {
    cushion: 60, upgradeCushion: 140, readsPreview: true,
    // ⚠️ the first draft of this list bought NO bank and NO tinker, and then
    // 'proved' the new towers were weak (4/12 on longest, where income is cut).
    // It was measuring a roster with no economy, not the towers. A fair test of
    // new content still has to play the game properly.
    towers: ['poptower', 'nest', 'bank', 'shredder', 'roost', 'jack', 'tinker', 'musicbox',
      'nest', 'shredder', 'poptower', 'jack', 'musicbox', 'nest'],
    squads: ['scouts', 'crossbows', 'paladin', 'grenadiers', 'archers', 'knights', 'hero'],
    draft: (offer) => offer[0].id,
  },
};
// each run gets a fresh copy — the preview logic mutates the tower queue
const PROFILES = PROFILE_DEFS;
const freshProfile = (name) => ({ ...PROFILE_DEFS[name], towers: [...PROFILE_DEFS[name].towers], squads: [...PROFILE_DEFS[name].squads] });

// A PLAUSIBLE hand, not a perfect one. Invariant #6 is about what the Hand is
// WORTH, and a frame-perfect robot would answer a question nobody is asking —
// no human flicks the optimal toy 0.2s after the cooldown returns. This one
// checks in a few times a second, flicks whatever is furthest along the road
// (the thing about to leak), winds the tower with the most work in front of it,
// drops dominoes when something is deep, and rolls the marble once the wave is
// actually crowded. It can only reach the first two thirds, like the player.
function playHand(sim) {
  const reach = sim.path.total * HAND.reach;
  const live = sim.enemies.filter((e) => !e.dead && e.d < reach);
  if (!live.length) return;
  // furthest along = closest to the chest = the one that matters
  let lead = live[0];
  for (const e of live) if (e.d > lead.d) lead = e;

  if (sim.flickReady()) sim.flick(lead.id);
  if (sim.windReady() && sim.towers.length) {
    // wind whatever is nearest the leader — that is where the work is
    let best = null, bd = 1e9;
    for (const t of sim.towers) {
      const d = (t.x - lead.x) ** 2 + (t.z - lead.z) ** 2;
      if (d < bd) { bd = d; best = t; }
    }
    if (best) sim.wind(best.id);
  }
  if (sim.dominoesReady() && lead.d > sim.path.total * 0.45) sim.dominoes(lead.d / sim.path.total + 0.04);
  if (sim.marbleReady() && live.length >= 5) sim.marble();
}

function runOne(profileName, seed, verbose = false, difficulty = 'lights', mapKey = 'playmat') {
  const P = freshProfile(profileName);
  const M = mapOf(mapKey);
  const sim = new Sim(M.path, { seed, difficulty, map: mapKey });
  let bi = 0, si = 0, nextPad = 0, nextPost = 2;

  // Does the NEXT wave contain flyers? The real HUD shows the incoming wave
  // (bible: research 1b) — mid and greedy read it; timid does not. That is
  // exactly the skill difference the profiles are supposed to model.
  const nextWaveFlies = () => (WAVES[sim.wave] || []).some((g) => g.t === 'drone');
  const ownsAir = () => sim.towers.some((t) => t.key === 'roost' || t.key === 'tesla');

  const act = () => {
    // preview-reading: an air wave is coming and we have no real answer —
    // jump the roost to the front of the queue
    if (P.readsPreview && nextWaveFlies() && !ownsAir() && nextPad < M.pads.length) {
      if (sim.marbles >= sim.towerCost('roost') && sim.build(nextPad, 'roost')) {
        const qi = P.towers.indexOf('roost', bi);
        if (qi >= 0) P.towers.splice(qi, 1); // consumed from the queue
        nextPad++; return;
      }
    }
    // interleave: real players alternate — keep towers ahead of squads ~2:1
    const wantSquad = si < P.squads.length && nextPost < M.posts.length
      && sim.squads.length * 2 < sim.towers.length + 1;
    if (wantSquad) {
      const key = P.squads[si];
      if (sim.marbles >= sim.squadCost(key) + P.cushion) {
        if (sim.deploy(nextPost, key, M.posts)) { si++; nextPost++; return; }
      }
    }
    if (bi < P.towers.length && nextPad < M.pads.length) {
      const key = P.towers[bi];
      if (sim.marbles >= sim.towerCost(key) + P.cushion) {
        if (sim.build(nextPad, key)) { bi++; nextPad++; return; }
      }
    }
    // squads again if the tower queue is exhausted or unaffordable
    if (si < P.squads.length && nextPost < M.posts.length) {
      const key = P.squads[si];
      if (sim.marbles >= sim.squadCost(key) + P.cushion) {
        if (sim.deploy(nextPost, key, M.posts)) { si++; nextPost++; return; }
      }
    }
    for (const t of sim.towers) {
      if (t.level < 3 && sim.marbles >= sim.upgradeCost(t) + P.upgradeCushion) { sim.upgrade(t.id); return; }
    }
  };

  let simSeconds = 0;
  const waves = [];
  const leaksAt = {}; // wave -> hearts lost that wave
  let prevChest = sim.chestHp;
  let waveNow = 1;
  let fp = H0, fpTick = 0;
  const waveFp = {};
  while (sim.phase !== 'won' && sim.phase !== 'lost' && simSeconds < 3600) {
    if (sim.phase === 'draft') sim.takeCard(P.draft(sim.offer));
    if (sim.phase === 'build') { act(); act(); sim.phaseT = Math.min(sim.phaseT, 0.5); }
    if (P.hand && sim.phase === 'fight') playHand(sim);
    sim.update(1 / 30);
    simSeconds += 1 / 30;
    // 5 Hz sampling is plenty: a divergence persists, so it is caught within
    // 0.2 sim-seconds of appearing, and the sweep pays under a second for it.
    if (++fpTick % 6 === 0) fp = fold(fp, sim);
    for (const e of sim.events) {
      if (e.type === 'wavestart') { waveNow = e.wave; }
      if (e.type === 'leak') {
        leaksAt[waveNow] = (leaksAt[waveNow] || 0) + e.cost;
      }
      if (e.type === 'waveend') {
        waveFp[e.wave] = hex(fold(fp, sim));   // per-wave, so a mismatch names the wave
        waves.push({ wave: e.wave, chest: sim.chestHp, marbles: sim.marbles, towers: sim.towers.length, squads: sim.squads.length });
        prevChest = sim.chestHp;
      }
    }
    sim.events.length = 0;
  }
  const out = {
    profile: profileName, seed, map: mapKey, phase: sim.phase, wavesCleared: sim.wave,
    chest: sim.chestHp, chestMax: sim.chestMax, kills: sim.kills,
    leaked: sim.leaked, leaksAt, endMarbles: sim.marbles, cards: sim.cards,
    dmgTotal: sim.stats.dmgTotal, dmgHand: sim.stats.dmgHand,
    handShare: sim.stats.dmgTotal ? sim.stats.dmgHand / sim.stats.dmgTotal : 0,
    fp: hex(fp), waveFp,
    simSeconds: Math.round(simSeconds), waves,
  };
  if (verbose) {
    console.log(`\n${profileName} seed ${seed} → ${out.phase.toUpperCase()} · waves ${out.wavesCleared}/${WAVES.length} · chest ${out.chest}/${out.chestMax} · kills ${out.kills}`);
    for (const w of waves) console.log(`  w${String(w.wave).padStart(2)} chest=${String(w.chest).padStart(2)} marbles=${String(w.marbles).padStart(4)} towers=${w.towers} squads=${w.squads}${leaksAt[w.wave] ? `  ⚠ -${leaksAt[w.wave]}` : ''}`);
    console.log(`  cards: ${out.cards.join(', ') || 'none'}`);
  }
  return out;
}

function avg(profileName, seeds, difficulty = 'lights', mapKey = 'playmat') {
  const runs = seeds.map((s) => runOne(profileName, s, false, difficulty, mapKey));
  const wins = runs.filter((r) => r.phase === 'won');
  const hist = {};
  for (const r of runs) for (const [w, n] of Object.entries(r.leaksAt)) hist[w] = (hist[w] || 0) + n;
  const chests = wins.map((r) => r.chest);
  const clears = runs.map((r) => r.wavesCleared);
  const money = runs.map((r) => r.endMarbles);
  const mean = (a) => (a.length ? (a.reduce((x, y) => x + y, 0) / a.length) : 0);
  return {
    profile: profileName, n: runs.length, wins: wins.length,
    winRate: wins.length / runs.length,
    chestMean: mean(chests).toFixed(1), chestMin: Math.min(...(chests.length ? chests : [0])), chestMax: Math.max(...(chests.length ? chests : [0])),
    clearMean: mean(clears).toFixed(1),
    endMarblesMean: Math.round(mean(money)),
    leakHist: hist, runs,
  };
}

// ---------------- entry ----------------
const [, , a, b] = process.argv;
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

if (a && PROFILES[a] && b) {
  runOne(a, parseInt(b, 10), true);
} else if (a === 'hand') {
  // INVARIANT #6, MEASURED. "The Hand is juice, not the win condition: ~10-15%
  // of a wave's damage budget, never the majority." That number has been in the
  // bible since the beginning and nothing ever checked it, because the harness
  // deliberately plays without hands. `handy` is `mid` with hands — same list,
  // same cushions, same draft — so the difference between them IS the Hand.
  const t0 = Date.now();
  console.log(`LAST WATCH · the Hand, measured · ${SEEDS.length} seeds × 3 difficulties\n`);
  let worst = 0, allPass = true;
  for (const d of ['early', 'lights', 'longest']) {
    const off = avg('mid', SEEDS, d);
    const on = avg('handy', SEEDS, d);
    const shares = on.runs.map((r) => r.handShare);
    const mean = shares.reduce((a, b) => a + b, 0) / shares.length;
    const max = Math.max(...shares);
    worst = Math.max(worst, max);
    const dChest = parseFloat(on.chestMean) - parseFloat(off.chestMean);
    console.log(`— ${d.toUpperCase()} —`);
    console.log(`  no hands  ${off.wins}/${off.n} wins · chest μ${off.chestMean}`);
    console.log(`  with hands ${on.wins}/${on.n} wins · chest μ${on.chestMean}  (${dChest >= 0 ? '+' : ''}${dChest.toFixed(1)} chest)`);
    console.log(`  hand share of all damage: mean ${(mean * 100).toFixed(1)}%  worst run ${(max * 100).toFixed(1)}%`);
    // #6 is a ceiling, not a target: juice may be small, never the majority.
    const ok = max < 0.5;
    allPass = allPass && ok;
    console.log(`  gate (never the majority — worst run under 50%): ${ok ? '✅ PASS' : '❌ FAIL'}\n`);
  }
  console.log(`bible §6 says ~10-15% of a wave's damage budget. worst single run: ${(worst * 100).toFixed(1)}%`);
  console.log(`wall: ${Date.now() - t0}ms`);
  if (!allPass) process.exitCode = 1;

} else if (a === 'maps') {
  // Every map ships with its own sweep or it does not ship (§14's law, applied
  // to geometry instead of difficulty). playmat is the measured baseline; a new
  // floor has to be winnable by a competent player and losable by a timid one,
  // or it is decoration.
  const t0 = Date.now();
  console.log(`LAST WATCH map sweep · ${MAP_ORDER.length} maps × ${Object.keys(PROFILES).length} profiles × ${SEEDS.length} seeds · lights-out\n`);
  let allPass = true;
  for (const key of MAP_ORDER) {
    const M = mapOf(key);
    console.log(`— ${key.toUpperCase()} — "${M.cfg.name}" · road ${M.path.total.toFixed(0)} long · ${M.pads.length} pads`);
    const rs = {};
    for (const p of Object.keys(PROFILES)) {
      const r = avg(p, SEEDS, 'lights', key);
      rs[p] = r;
      const hist = Object.entries(r.leakHist).map(([w, n]) => `w${w}:-${n}`).join(' ') || 'clean';
      console.log(`${p.padEnd(8)} winrate ${r.wins}/${r.n}  chest μ${r.chestMean} [${r.chestMin}–${r.chestMax}]  clears μ${r.clearMean}`);
      console.log(`         leaks: ${hist}`);
    }
    // the floor has to argue with the player in both directions
    const ok = rs.timid.wins <= 3 && rs.mid.wins >= 9 && rs.greedy.wins >= 9;
    allPass = allPass && ok;
    console.log(`  gate (timid struggles · mid and greedy win): ${ok ? '✅ PASS' : '❌ FAIL'}\n`);
  }
  console.log(`wall: ${Date.now() - t0}ms`);
  if (!allPass) process.exitCode = 1;

} else if (a === 'det') {
  // ---- DETERMINISM PROOF (Invariant #1) ----
  // The bible's standing law is "any sim change ships with same seed => identical
  // run". Until now that was an honour system: nothing could actually check it.
  // This runs every (difficulty x profile x seed) TWICE and compares fingerprints.
  const t0 = Date.now();
  const seeds = b ? [parseInt(b, 10)] : SEEDS;
  let pairs = 0, bad = 0;
  console.log(`LAST WATCH determinism · ${seeds.length} seeds × 3 profiles × 3 difficulties, each run twice
`);
  for (const d of ['early', 'lights', 'longest']) {
    for (const p of Object.keys(PROFILES)) {
      const marks = [];
      for (const seed of seeds) {
        const A = runOne(p, seed, false, d), B = runOne(p, seed, false, d);
        pairs++;
        if (A.fp === B.fp) { marks.push('·'); continue; }
        bad++; marks.push('✗');
        const w = Object.keys(A.waveFp).find((k) => A.waveFp[k] !== B.waveFp[k]);
        console.log(`  ❌ ${d}/${p} seed ${seed}: ${A.fp} ≠ ${B.fp}` +
          (w ? ` — first diverged at wave ${w}` : ' — diverged before wave 1'));
      }
      console.log(`  ${d.padEnd(7)} ${p.padEnd(7)} ${marks.join('')}`);
    }
  }
  console.log(`
${pairs} pairs · ${bad === 0 ? '✅ DETERMINISTIC — same seed ⇒ identical run'
    : `❌ ${bad} NON-DETERMINISTIC`} · ${Date.now() - t0}ms`);
  if (bad) process.exitCode = 1;

} else if (a === 'gate' || a === 'bless') {
  // ---- THE REGRESSION GATE (§11) ----
  // The sweep's gates prove the game is still PLAYABLE. This proves it is still
  // THE SAME GAME. Fingerprints are exact, so an unintended tuning edit cannot
  // hide inside a band that happens to still pass — the w12 leak histogram can
  // double while "mid 12/12" stays green. When a change IS intended: read the
  // diff this prints, then bless it.
  const BASE = fileURLToPath(new URL('./baseline.json', import.meta.url));
  const t0 = Date.now();
  const now = { stamped: new Date().toISOString().slice(0, 10), seeds: SEEDS, source: sourceStamp(), runs: {} };
  for (const d of ['early', 'lights', 'longest']) {
    for (const p of Object.keys(PROFILES)) {
      const r = avg(p, SEEDS, d);
      now.runs[`${d}/${p}`] = {
        wins: r.wins, n: r.n, chestMean: r.chestMean, clearMean: r.clearMean,
        leakHist: r.leakHist, fps: r.runs.map((x) => x.fp),
      };
    }
  }
  const cells = Object.keys(now.runs);
  if (a === 'bless') {
    writeFileSync(BASE, JSON.stringify(now, null, 1));
    console.log(`baseline blessed → last-watch/baseline.json · ${cells.length} cells × ${SEEDS.length} seeds`);
    console.log(`source: ${Object.entries(now.source).map(([f, h]) => f + ' ' + h).join(' · ')}`);
    console.log(`
this is now the thing "node harness.mjs gate" defends. bless only what you meant.`);
  } else {
    let base = null;
    try { base = JSON.parse(readFileSync(BASE, 'utf8')); } catch { }
    if (!base) {
      console.error('no baseline on disk — run:  node last-watch/harness.mjs bless');
      process.exitCode = 1;
    } else {
      console.log(`LAST WATCH regression gate · vs baseline of ${base.stamped} · ${cells.length} cells
`);
      const srcMoved = Object.keys(now.source).filter((f) => now.source[f] !== (base.source || {})[f]);
      let drift = 0;
      for (const k of cells) {
        const A = base.runs[k], B = now.runs[k];
        if (!A) { console.log(`  ＋ ${k}: new cell, no baseline`); drift++; continue; }
        if (A.fps.join() === B.fps.join()) continue;
        drift++;
        const moved = B.fps.filter((f, i) => f !== A.fps[i]).length;
        const dw = B.wins - A.wins, dc = parseFloat(B.chestMean) - parseFloat(A.chestMean);
        console.log(`  ⚠ ${k}: ${moved}/${B.fps.length} seeds changed · wins ${A.wins}→${B.wins}` +
          (dw ? ` (${dw > 0 ? '+' : ''}${dw})` : '') + ` · chest μ${A.chestMean}→μ${B.chestMean}` +
          (Math.abs(dc) >= 0.05 ? ` (${dc > 0 ? '+' : ''}${dc.toFixed(1)})` : ''));
        const lw = [...new Set([...Object.keys(A.leakHist), ...Object.keys(B.leakHist)])].sort((x, y) => x - y);
        const leaks = lw.map((w) => ((A.leakHist[w] || 0) === (B.leakHist[w] || 0)
          ? null : `w${w} ${A.leakHist[w] || 0}→${B.leakHist[w] || 0}`)).filter(Boolean);
        if (leaks.length) console.log(`      leaks: ${leaks.join(' · ')}`);
      }
      if (!drift) {
        console.log(`✅ NO DRIFT — all ${cells.length} cells fingerprint-identical to the baseline`);
      } else {
        console.log(`
❌ ${drift}/${cells.length} cells drifted.`);
        console.log(srcMoved.length
          ? `   changed since blessed: ${srcMoved.join(', ')}`
          : `   ⚠ NO source file changed — drift with identical sim/data/path is a REAL
` +
            `     determinism bug, not a tuning edit. run: node last-watch/harness.mjs det`);
        console.log(`   if you meant it: node last-watch/harness.mjs bless`);
        process.exitCode = 1;
      }
      console.log(`
wall: ${Date.now() - t0}ms`);
    }
  }

} else if (a === 'sweep' || a === 'all' || !a) {
  const t0 = Date.now();
  const DIFFS = a === 'all' ? ['early', 'lights', 'longest'] : ['lights'];
  console.log(`LAST WATCH balance sweep · ${SEEDS.length} seeds × 3 profiles × [${DIFFS}] · ${WAVES.length} waves\n`);
  // gates (§14): every difficulty ships with a green line here or it doesn't ship
  const GATES = {
    early:   { desc: 'timid CLEARS it scarred',            check: (rs) => rs.timid.wins >= 9 },
    lights:  { desc: 'timid dies late · mid wins scarred · greedy comfortable',
               check: (rs) => rs.timid.wins <= 2 && rs.mid.wins >= 10 && rs.greedy.wins >= 10 },
    // §14's written gate: greedy ≥8/12 or it's not hard, it's broken. Plus a
    // bleed check: mid must hurt more here than on lights-out (μ16.1 locked).
    // (An earlier draft demanded mid ≤9 wins — that sat on a seed-noise cliff,
    // flipping 7↔11 across a 0.008 slope change. Gates must not be noise.)
    longest: { desc: 'greedy ≥8/12 (§14) · mid bleeds harder than lights-out', check: (rs) => rs.greedy.wins >= 8 && parseFloat(rs.mid.chestMean) < 15.5 },
  };
  let allPass = true;
  for (const d of DIFFS) {
    console.log(`— ${d.toUpperCase()} —`);
    const rs = {};
    for (const p of Object.keys(PROFILES)) {
      const r = avg(p, SEEDS, d);
      rs[p] = r;
      const hist = Object.entries(r.leakHist).map(([w, n]) => `w${w}:-${n}`).join(' ') || 'clean';
      console.log(`${p.padEnd(7)} winrate ${r.wins}/${r.n}  chest μ${r.chestMean} [${r.chestMin}–${r.chestMax}]  clears μ${r.clearMean}  end-marbles μ${r.endMarblesMean}`);
      console.log(`         leaks: ${hist}`);
    }
    const ok = GATES[d].check(rs);
    allPass = allPass && ok;
    console.log(`  gate (${GATES[d].desc}): ${ok ? '✅ PASS' : '❌ FAIL'}\n`);
  }
  if (a === 'all' && !allPass) process.exitCode = 1;
  console.log(`\nwall: ${Date.now() - t0}ms`);
  console.log(`bands (locked 2026-08-16, n=12): timid 0/12 — dies at the King, clears μ19 · mid 12/12, chest μ16 [13–20] · greedy 12/12, chest μ17 [14–22]`);
  console.log(`known-and-accepted: mid/greedy scars concentrate at w12 (the second air wave) — human error + the Hand will spread them; revisit only after the graybox playtest.`);
  console.log(`end-marble pileups are a scripted-player artifact (finite shopping lists); judge economy by winrate bands, not bank totals.`);
} else {
  console.log('usage: node harness.mjs [timid|mid|greedy seed] | [sweep] | [all]');
  console.log('       node harness.mjs maps         — every map × every profile, with its own gate');
  console.log('       node harness.mjs hand         — Invariant #6: what the Hand is actually worth');
  console.log('       node harness.mjs det [seed]   — same seed ⇒ identical run (Invariant #1)');
  console.log('       node harness.mjs gate         — fingerprint vs baseline.json, fails on drift');
  console.log('       node harness.mjs bless        — re-record baseline.json after an INTENDED change');
}
