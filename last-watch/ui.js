// ============================================================
// TOYBOX: LAST WATCH — the DOM layer.
//
// Everything the player clicks that isn't the mat itself. ui.js owns the DOM;
// view.js owns the scene; the sim owns the truth. Every number shown here is
// read from the same objects the sim reads (Iron Invariant #2) — there is no
// second copy of any stat anywhere in this file.
// ============================================================

import { TOWERS, SQUADS, TOWER_ORDER, SQUAD_ORDER, LEVEL_SCALE, WAVES, FACTIONS, DRAFT_AFTER, DIFFICULTY, HAND } from './data.js';

const $ = (id) => document.getElementById(id);
const hx = (c) => '#' + c.toString(16).padStart(6, '0');

export const uiState = { paused: false, speed: 1, armed: null };

// ---------------- persistence ----------------
export const PREFS_KEY = 'lw-prefs';
export const SAVE_KEY = 'lw-save';
export function readPrefs() {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; }
}
export function writePrefs(patch) {
  const p = { ...readPrefs(), ...patch };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* storage may be denied */ }
  return p;
}
export function readSave() {
  try { const s = JSON.parse(localStorage.getItem(SAVE_KEY)); return s && s.v === 1 ? s : null; } catch { return null; }
}
export function writeSave(snap) {
  try { snap ? localStorage.setItem(SAVE_KEY, JSON.stringify(snap)) : localStorage.removeItem(SAVE_KEY); } catch { /* best effort */ }
}

// ---------------- the title screen ----------------
// Lives before the sim exists — it's where the sim's difficulty comes from.
export function initTitle({ onStart, onResume }) {
  const prefs = readPrefs();
  const save = readSave();
  const diffs = $('diffs');
  diffs.innerHTML = '';
  for (const [key, d] of Object.entries(DIFFICULTY)) {
    const el = document.createElement('button');
    el.className = 'diffcard';
    const best = (prefs.bests || {})[key];
    el.innerHTML = `<h4>${d.name}</h4><p>${d.blurb}</p>` +
      (best ? `<div class="best">${best.won ? '★ the night was won' : `best: wave ${best.wave}`}</div>` : '');
    el.onclick = () => { $('title').classList.add('off'); onStart(key); };
    diffs.appendChild(el);
  }
  if (save) {
    const btn = $('resume-btn');
    btn.classList.add('on');
    btn.textContent = `resume the night — wave ${save.wave + 1}, ${DIFFICULTY[save.difficulty].name}`;
    btn.onclick = () => { $('title').classList.add('off'); onResume(save); };
  }
  $('howto-btn').onclick = () => $('howto').classList.add('on');
  $('howto-close').onclick = () => $('howto').classList.remove('on');
  const mt = $('mute-title');
  const setMt = () => { mt.textContent = 'sound: ' + (readPrefs().muted ? 'off' : 'on'); };
  setMt();
  mt.onclick = () => { writePrefs({ muted: !readPrefs().muted }); setMt(); };
}

export function initUI(ctx) {
  // ctx: { sim, posts, sfx, showRange(x,z,r,color)/hideRange, onBuild(pad,key),
  //        onDeploy(post,key), refreshTowerView(t) } — view.js supplies these.
  const { sim, posts, sfx } = ctx;
  const panel = $('panel');
  let panelFor = null; // {kind:'pad'|'post'|'tower'|'squad', ...}

  // ---------------- HUD ----------------
  const MODES = ['first', 'last', 'strong', 'close'];
  function refreshHUD() {
    $('wave').textContent = Math.min(sim.wave + 1, WAVES.length);
    $('hearts').textContent = '♥'.repeat(Math.max(0, sim.chestHp)) || '—';
    $('marbles').textContent = sim.marbles;
    const nxt = (WAVES[sim.wave] || []);
    $('preview').textContent = sim.phase === 'build' && nxt.length
      ? 'next: ' + nxt.map((g) => `${g.n}×${g.t}${g.t === 'drone' ? ' ✈' : ''}`).join('  ')
      : (sim.phase === 'fight' ? `${sim.enemies.length} on the road` : '');
    $('btn-wave').disabled = sim.phase !== 'build';
    $('btn-wave').textContent = sim.phase === 'build'
      ? `send the wave (+${Math.round(sim.phaseT * 1.5)})` : 'wave running';
    // THE HAND bar — four verbs, cooldown fills, armed states
    const verbs = [
      ['flick', sim.flickReady(), sim.hand.flick, HAND.flick.cd * sim.diff.handCd],
      ['wind', sim.windReady(), sim.hand.wind, HAND.wind.cd * sim.diff.handCd],
      ['dominoes', sim.dominoesReady(), sim.hand.dominoes, HAND.dominoes.cd * sim.diff.handCd],
      ['marble', sim.marbleReady(), 0, 1],
    ];
    for (const [key, ready, cd, max] of verbs) {
      const el = $('v-' + key);
      el.classList.toggle('ready', ready);
      el.classList.toggle('armed', uiState.armed === key);
      el.querySelector('.cool').style.width = ready ? '0%' : `${Math.min(100, (cd / max) * 100)}%`;
      if (key === 'marble' && !ready && sim.hand.marbleUsed) el.querySelector('.cool').style.width = '100%';
    }
  }

  // ---------------- contextual panel ----------------
  function openPanel(html, sx, sy) {
    panel.innerHTML = '<button class="close">×</button>' + html;
    panel.querySelector('.close').onclick = closePanel;
    panel.classList.add('on');
    const w = 252, h = panel.offsetHeight || 300;
    panel.style.left = Math.min(innerWidth - w - 10, Math.max(10, sx - w / 2)) + 'px';
    panel.style.top = Math.min(innerHeight - h - 10, Math.max(58, sy + 18)) + 'px';
  }
  function closePanel() {
    panel.classList.remove('on');
    panelFor = null;
    ctx.hideRange();
  }

  const statLine = (d) =>
    (d.dmg ? `${d.dmg} dmg · ${d.rate}/s · range ${d.range}` :
      d.aura ? `slows ${Math.round(d.aura.slow * 100)}% · range ${d.range}` :
      d.boost ? `+${Math.round(d.boost.rate * 100)}% rate nearby` :
      d.income ? `pays ${d.income}/wave` : '');

  const airBadge = (d) =>
    d.air === 'only' ? '<span class="badge">AIR ONLY</span>'
      : d.air ? '<span class="badge">AIR OK</span>'
      : '<span class="badge g">GROUND</span>';

  function showPadMenu(padIndex, sx, sy) {
    panelFor = { kind: 'pad', padIndex };
    let html = `<h3>empty pad</h3><div class="sub">a printed circle on the mat. build something on it.</div>`;
    for (const key of TOWER_ORDER) {
      const d = TOWERS[key];
      const cost = sim.towerCost(key);
      const can = sim.marbles >= cost;
      html += `<button class="opt" data-key="${key}" ${can ? '' : 'disabled'}>
        <span class="dot" style="background:${hx(d.tint)}"></span>
        <span><span class="nm">${d.name}</span> ${airBadge(d)}<br><span class="st">${statLine(d)}</span></span>
        <span class="cost">${cost}</span></button>`;
    }
    openPanel(html, sx, sy);
    for (const b of panel.querySelectorAll('.opt')) {
      const key = b.dataset.key;
      b.onmouseenter = () => {
        const d = TOWERS[key];
        if (d.range) ctx.showRange(padIndex, d.range, d.tint);
      };
      b.onmouseleave = ctx.hideRange;
      b.onclick = () => {
        if (ctx.onBuild(padIndex, key)) closePanel();
        else sfx.play('error');
      };
    }
  }

  function showTowerMenu(t, sx, sy) {
    panelFor = { kind: 'tower', id: t.id };
    const d = TOWERS[t.key];
    const L = LEVEL_SCALE[t.level - 1];
    const up = sim.upgradeCost(t);
    const stats = d.dmg
      ? `${Math.round(d.dmg * L.dmg * sim.mods.towerDmg)} dmg · ${(d.rate * L.rate * sim.mods.towerRate).toFixed(2)}/s · range ${(d.range * L.range).toFixed(1)}`
      : statLine(d);
    let html = `<h3>${d.name} · lv ${t.level}</h3>
      <div class="sub">${d.blurb}<br><b style="color:var(--paper)">${stats}</b>${t.downT > 0 ? '<br>⚠ tipped over — back up soon' : ''}</div>
      <div class="rowb">
        <button id="p-up" ${t.level >= 3 || sim.marbles < up ? 'disabled' : ''}>${t.level >= 3 ? 'MAX' : `upgrade · ${up}`}</button>
        <button id="p-sell">sell · 60%</button>
      </div>`;
    if (d.dmg) html += `<div class="rowb"><button id="p-mode">targets: ${t.mode}</button></div>`;
    openPanel(html, sx, sy);
    if (d.range) ctx.showRangeAt(t.x, t.z, d.range * L.range, d.tint);
    $('p-up') && ($('p-up').onclick = () => {
      if (sim.upgrade(t.id)) { sfx.play('research'); ctx.refreshTowerView(t); showTowerMenu(t, sx, sy); }
      else sfx.play('error');
    });
    $('p-sell').onclick = () => { sim.sell(t.id); sfx.play('jingle'); closePanel(); };
    const mb = $('p-mode');
    if (mb) mb.onclick = () => {
      t.mode = MODES[(MODES.indexOf(t.mode) + 1) % MODES.length];
      mb.textContent = 'targets: ' + t.mode;
      sfx.play('select');
    };
  }

  function showPostMenu(postIndex, sx, sy) {
    panelFor = { kind: 'post', postIndex };
    let html = `<h3>rally post</h3><div class="sub">a chevron printed on the road. a squad deployed here stands IN the lane — blockers hold the line, the fallen stand back up between waves.</div>`;
    for (const key of SQUAD_ORDER) {
      const d = SQUADS[key];
      const cost = sim.squadCost(key);
      const taken = d.unique && sim.squads.some((s) => s.key === key);
      const can = sim.marbles >= cost && !taken;
      const role = d.blocks ? `blocks ${d.blocks}` : d.heal ? 'heals' : 'ranged';
      html += `<button class="opt" data-key="${key}" ${can ? '' : 'disabled'}>
        <span class="dot" style="background:${hx(d.tint)}"></span>
        <span><span class="nm">${d.name}</span> <span class="badge g">${role.toUpperCase()}</span><br>
        <span class="st">${d.n}× · ${d.hp} hp${d.dps ? ` · ${d.dps} dps` : ''}${taken ? ' · already out' : ''}</span></span>
        <span class="cost">${cost}</span></button>`;
    }
    openPanel(html, sx, sy);
    for (const b of panel.querySelectorAll('.opt')) {
      b.onclick = () => {
        if (ctx.onDeploy(postIndex, b.dataset.key)) closePanel();
        else sfx.play('error');
      };
    }
  }

  function showSquadInfo(s, sx, sy) {
    panelFor = { kind: 'squad', id: s.id };
    const d = SQUADS[s.key];
    const alive = s.figs.filter((f) => !f.dead).length;
    openPanel(`<h3>${d.name}</h3><div class="sub">${d.blurb}<br>
      <b style="color:var(--paper)">${alive}/${d.n} standing</b> · the fallen stand back up between waves.</div>`, sx, sy);
  }

  // ---------------- the draft ----------------
  function showDraft(offer) {
    const facKeys = Object.keys(FACTIONS);
    const idx = Math.max(0, DRAFT_AFTER.indexOf(sim.wave)) % facKeys.length;
    const fac = FACTIONS[facKeys[idx]];
    $('draft-title').textContent = `the ${fac.name.toLowerCase()} creaks open`;
    $('draft-sub').textContent = 'take one. the chest closes when you choose.';
    const wrap = $('draft-cards');
    wrap.innerHTML = '';
    for (const c of offer) {
      const cardFac = FACTIONS[c.fac];
      const el = document.createElement('button');
      el.className = 'card';
      el.style.setProperty('--fam', hx(cardFac.color));
      el.innerHTML = `<div class="fam">${cardFac.name.toUpperCase()}</div><h4>${c.name}</h4><p>${c.desc}</p>`;
      el.onclick = () => {
        sim.takeCard(c.id);
        $('draft').classList.remove('on');
        sfx.play('trade');
        ctx.onCardTaken && ctx.onCardTaken(); // save NOW — a quit right after a draft pick must not lose the wave
      };
      wrap.appendChild(el);
    }
    $('draft').classList.add('on');
    sfx.play('squeak');
  }

  // ---------------- endings (§15, text versions) ----------------
  function showEnd(won) {
    writeSave(null);
    const prefs = readPrefs();
    const bests = prefs.bests || {};
    const prev = bests[sim.difficulty] || { wave: 0, won: false };
    bests[sim.difficulty] = { wave: Math.max(prev.wave, sim.wave), won: prev.won || won };
    writePrefs({ bests });
    $('end-title').textContent = won ? 'the night is over' : 'the chest is empty';
    $('end-story').textContent = won
      ? 'the king stops, the way toys do when a grown-up opens the door. the lamp comes on. two hands gather the forgotten from the road and set them on the shelf beside the loved toys — the king in the middle.\n“nobody gets left under the bed. not tonight.”'
      : 'the room from the floor: the chest open and empty, toys scattered, first light under the curtains. the night was longer than the watch. wind up and try again.';
    $('end').classList.add('on');
    sfx.play(won ? 'victory' : 'defeat');
  }

  // ---------------- buttons + keys ----------------
  $('btn-wave').onclick = () => { if (sim.callWave()) sfx.play('charge'); };
  $('btn-pause').onclick = () => {
    uiState.paused = !uiState.paused;
    $('btn-pause').classList.toggle('on', uiState.paused);
    sfx.play('select');
  };
  $('btn-fast').onclick = () => {
    uiState.speed = uiState.speed === 1 ? 2 : 1;
    $('btn-fast').classList.toggle('on', uiState.speed === 2);
    sfx.play('select');
  };
  $('btn-mute').onclick = () => {
    sfx.setMuted(!sfx.muted);
    writePrefs({ muted: sfx.muted });
    $('btn-mute').classList.toggle('on', sfx.muted);
  };
  if (readPrefs().muted) { sfx.setMuted(true); $('btn-mute').classList.add('on'); }
  const arm = (verb, ready) => {
    if (!ready()) return;
    if (verb === 'marble') { ctx.onMarble && ctx.onMarble(); return; } // fires instantly
    uiState.armed = uiState.armed === verb ? null : verb;
  };
  $('v-flick').onclick = () => arm('flick', () => sim.flickReady());
  $('v-wind').onclick = () => arm('wind', () => sim.windReady());
  $('v-dominoes').onclick = () => arm('dominoes', () => sim.dominoesReady());
  $('v-marble').onclick = () => arm('marble', () => sim.marbleReady());
  addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'Space') { e.preventDefault(); $('btn-pause').click(); }
    else if (e.key === 'x' || e.key === 'X') $('btn-fast').click();
    else if (e.key === 'w' || e.key === 'W') $('btn-wave').click();
    else if (e.key === 'f' || e.key === 'F') $('v-flick').click();
    else if (e.key === 'k' || e.key === 'K') $('v-wind').click();
    else if (e.key === 'd' || e.key === 'D') $('v-dominoes').click();
    else if (e.key === 'm' || e.key === 'M') $('v-marble').click();
    else if (e.key === 'Escape') { uiState.armed = null; closePanel(); }
  });
  $('hint').textContent = 'pads build towers · chevrons deploy squads · the hand: F flick · K wind · D dominoes · M marble · space pause · x speed · w send wave';

  return { refreshHUD, showPadMenu, showTowerMenu, showPostMenu, showSquadInfo, showDraft, showEnd, closePanel, panelOpen: () => panel.classList.contains('on') };
}
