# TOYBOX: LAST WATCH

**A toy-soldier tower defense on the Age of Toys shelf.** The Forgotten crawl out from under the bed and follow the road to the toy chest. Towers on the printed pads, squads standing IN the lane, and your own kid-hand — flick, wind, dominoes, marble. One mat, one night, twenty waves.

**Play:** double-click `PLAY-LAST-WATCH.bat` at the workspace root (starts `serve.mjs` on the portable node, opens the game). Or serve the workspace root any other way and open `last-watch.html`. Needs a server — browsers block GLB loads from `file://`.

**Controls:** click pads → towers · click road chevrons → squads · click a built tower → upgrade/sell/targeting · F flick a toy · K wind a tower's key · D stand dominoes on the road · M roll the marble · space pause · X 2× · W send the wave early (pays marbles) · esc close/disarm.

**Difficulties:** early bedtime / lights out (default) / the longest night — numbers profiles in `data.js`, each shipped with a 12-seed harness gate (`node last-watch/harness.mjs all`).

**Three mats:** the playmat (the baseline), the hallway runner (long straights — kinder) and the patchwork quilt (switchbacks — mean). Pick the floor, then the bedtime, on the title screen. Each ships with its own gate: `node last-watch/harness.mjs maps`.

**Every tower tells you what it would actually watch.** Open any pad and each option reads "watches N% of the road · ≈Ns under fire", computed for that circle from the same geometry the balance harness uses. That number, not the damage, is usually the decision.

**12 towers, 11 squads.** Two towers are *pulse* towers — no projectile, a periodic effect on everything in range: Jack-in-the-Box knocks them back down the road, the Music Box sits them down. They buy seconds instead of damage.

**Saves:** `lw-save` (run snapshot, written at every build phase and draft pick; cleared when the night ends) · `lw-prefs` (mute, per-difficulty bests). Resume from the title screen.

**Share it live:** double-click `DEPLOY-LAST-WATCH.bat` at the workspace root after any update — it assembles `last-watch-deploy\`, pushes to `github.com/kylefriesmarketing/last-watch`, and enables Pages. The permanent link is **https://kylefriesmarketing.github.io/last-watch/**. (Connect GitHub to Claude in Settings → Connectors and future sessions can push updates themselves — zero clicks.)

**The authority for everything else** — design, tech contract, iron invariants, measured balance bands — is `LAST-WATCH-HANDOFF.md` at the workspace root. Read it before changing anything.

**Tests:**
```
node last-watch/harness.mjs all      # 3 difficulties × 4 players × 12 seeds + pad audit (all maps)
node last-watch/harness.mjs maps     # every map × every profile, each with its own gate
node last-watch/harness.mjs hand     # Invariant #6: what THE HAND is actually worth
node last-watch/harness.mjs det      # determinism: same seed ⇒ identical run (108 pairs)
node last-watch/harness.mjs gate     # regression: fingerprints vs baseline.json, fails on drift
node last-watch/harness.mjs bless    # re-record baseline.json after an INTENDED tuning change
node last-watch/qa.mjs               # headless UI drive-through (needs playwright)
node last-watch/qa-full.mjs 1        # full 20-wave campaign in the real browser build
```

**Traps (hard-won, do not re-learn):**
- `last-watch.html` must sit at the workspace root and `last-watch/` must be its direct child — DRACO's decoder path is page-relative and the modules reach the shared libs as `../assets/…`.
- `assets/` is shared with other games. Read-only, always.
- The sim (`sim.js` + `path.js` + `data.js`) is deterministic and DOM-free. `Math.random` is view-only. Any sim change ships with a same-seed determinism proof and the 3×12 sweep table.
- Every model warm-compiles during the boot screen ("warming up the lamp…"). Without it, each enemy type's debut hitches the game. `?nowarm=1` skips it for software-GL test rigs only.
- Sounds requested before the first user gesture must be silence, never a crash — every synth entry point in `sfx.js` guards on `this.ctx`.
- A leak that ends the run outranks "field empty" — the sim once declared victory over an empty chest.
- **You CAN look at this game.** The Browser pane never composites it, so its canvas is 0×0 and screenshot tools time out. `__lw.resize(1280,720)` sizes the renderer (and the post targets) itself, and `__lw.step(n)` ends in a render — so `__lw.shot()` called in the **same** JS evaluation returns real pixels (a WebGL buffer is only cleared on composite). POST that dataURL to `tools-shot-receiver.mjs` at the workspace root (port 8399) and read the PNG. Never pipe base64 back through a tool result.
- The ending (§15) is a ~14s staged sequence, all view-side. To see it: step a few hundred sim-seconds, then `__lw.sim.phase='won'; __lw.step(0.02)` to trigger it and `step()` through.

*a DIRTY BOY DEVS game · the bedroom after lights-out · nobody gets left under the bed*
