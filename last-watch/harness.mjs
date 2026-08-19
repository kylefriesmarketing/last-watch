// ============================================================
// TOYBOX: LAST WATCH — the balance referee.
//
//   node harness.mjs                 → 3 profiles × 6 seeds, summary + histograms
//   node harness.mjs mid 7           → one verbose run, per-wave table
//   node harness.mjs sweep           → the tuning matrix (profiles × seeds), CSV-ish
//
// House law: single-seed balance data is noise. Every tuning conclusion in the
// bible cites the AVG block this file prints, n ≥ 4.
//
// The harness plays WITHOUT the Hand. The Hand is juice on top (bible §6) —
// tuning to scripted no-Hand play means a human's Hand covers a human's
// imperfect build order. If scripted play only wins WITH the Hand modeled,
// the wave is mistuned. That asymmetry is deliberate.
// ============================================================

import { Sim } from './sim.js';
import { PADS, WAVES } from './data.js';
import { buildPath, postPositions, coverage } from './path.js';

// THE REAL ROAD. The harness measures the same geometry the game ships:
// same spline, same pads, same posts. (v1 used a straight-line stub, which
// silently put half the pads out of range and made timid collapse at wave 2
// for reasons that had nothing to do with tuning. Geometry is not a detail.)
const path = buildPath();
const posts = postPositions(path);

// Geometry audit, runs on every sweep: no pad may crowd the lane. This caught
// five bad pads on 2026-08-16 (one visibly ON the road in a capture). Fail
// loudly — a bad pad invalidates every balance number after it.
{
  const NEED = 2.60;
  const bad = [];
  PADS.forEach(([x, z], i) => {
    let min = 1e9;
    for (let d = 0; d < path.total; d += 0.15) {
      const p = path.at(d);
      min = Math.min(min, Math.hypot(p.x - x, p.z - z));
    }
    if (min < NEED) bad.push(`pad ${i} (${x},${z}) clearance ${min.toFixed(2)}`);
  });
  if (bad.length) { console.error('⚠️ PAD AUDIT FAILED:\n  ' + bad.join('\n  ')); process.exit(1); }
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
};
// each run gets a fresh copy — the preview logic mutates the tower queue
const PROFILES = PROFILE_DEFS;
const freshProfile = (name) => ({ ...PROFILE_DEFS[name], towers: [...PROFILE_DEFS[name].towers], squads: [...PROFILE_DEFS[name].squads] });

function runOne(profileName, seed, verbose = false, difficulty = 'lights') {
  const P = freshProfile(profileName);
  const sim = new Sim(path, { seed, difficulty });
  let bi = 0, si = 0, nextPad = 0, nextPost = 2;

  // Does the NEXT wave contain flyers? The real HUD shows the incoming wave
  // (bible: research 1b) — mid and greedy read it; timid does not. That is
  // exactly the skill difference the profiles are supposed to model.
  const nextWaveFlies = () => (WAVES[sim.wave] || []).some((g) => g.t === 'drone');
  const ownsAir = () => sim.towers.some((t) => t.key === 'roost' || t.key === 'tesla');

  const act = () => {
    // preview-reading: an air wave is coming and we have no real answer —
    // jump the roost to the front of the queue
    if (P.readsPreview && nextWaveFlies() && !ownsAir() && nextPad < PADS.length) {
      if (sim.marbles >= sim.towerCost('roost') && sim.build(nextPad, 'roost')) {
        const qi = P.towers.indexOf('roost', bi);
        if (qi >= 0) P.towers.splice(qi, 1); // consumed from the queue
        nextPad++; return;
      }
    }
    // interleave: real players alternate — keep towers ahead of squads ~2:1
    const wantSquad = si < P.squads.length && nextPost < posts.length
      && sim.squads.length * 2 < sim.towers.length + 1;
    if (wantSquad) {
      const key = P.squads[si];
      if (sim.marbles >= sim.squadCost(key) + P.cushion) {
        if (sim.deploy(nextPost, key, posts)) { si++; nextPost++; return; }
      }
    }
    if (bi < P.towers.length && nextPad < PADS.length) {
      const key = P.towers[bi];
      if (sim.marbles >= sim.towerCost(key) + P.cushion) {
        if (sim.build(nextPad, key)) { bi++; nextPad++; return; }
      }
    }
    // squads again if the tower queue is exhausted or unaffordable
    if (si < P.squads.length && nextPost < posts.length) {
      const key = P.squads[si];
      if (sim.marbles >= sim.squadCost(key) + P.cushion) {
        if (sim.deploy(nextPost, key, posts)) { si++; nextPost++; return; }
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
  while (sim.phase !== 'won' && sim.phase !== 'lost' && simSeconds < 3600) {
    if (sim.phase === 'draft') sim.takeCard(P.draft(sim.offer));
    if (sim.phase === 'build') { act(); act(); sim.phaseT = Math.min(sim.phaseT, 0.5); }
    sim.update(1 / 30);
    simSeconds += 1 / 30;
    for (const e of sim.events) {
      if (e.type === 'wavestart') { waveNow = e.wave; }
      if (e.type === 'leak') {
        leaksAt[waveNow] = (leaksAt[waveNow] || 0) + e.cost;
      }
      if (e.type === 'waveend') {
        waves.push({ wave: e.wave, chest: sim.chestHp, marbles: sim.marbles, towers: sim.towers.length, squads: sim.squads.length });
        prevChest = sim.chestHp;
      }
    }
    sim.events.length = 0;
  }
  const out = {
    profile: profileName, seed, phase: sim.phase, wavesCleared: sim.wave,
    chest: sim.chestHp, chestMax: sim.chestMax, kills: sim.kills,
    leaked: sim.leaked, leaksAt, endMarbles: sim.marbles, cards: sim.cards,
    simSeconds: Math.round(simSeconds), waves,
  };
  if (verbose) {
    console.log(`\n${profileName} seed ${seed} → ${out.phase.toUpperCase()} · waves ${out.wavesCleared}/${WAVES.length} · chest ${out.chest}/${out.chestMax} · kills ${out.kills}`);
    for (const w of waves) console.log(`  w${String(w.wave).padStart(2)} chest=${String(w.chest).padStart(2)} marbles=${String(w.marbles).padStart(4)} towers=${w.towers} squads=${w.squads}${leaksAt[w.wave] ? `  ⚠ -${leaksAt[w.wave]}` : ''}`);
    console.log(`  cards: ${out.cards.join(', ') || 'none'}`);
  }
  return out;
}

function avg(profileName, seeds, difficulty = 'lights') {
  const runs = seeds.map((s) => runOne(profileName, s, false, difficulty));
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
  console.log('usage: node harness.mjs [timid|mid|greedy seed] | [sweep]');
}
