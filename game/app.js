// BotArena app — five screens, all driven by the real duel engine.
// renderArena (live duel, play/pause/step), renderReplay (from seed,
// why won/lost), renderLeaderboard (round-robin), renderCompare
// (version X vs Y), renderDeveloper (bot interface + exportDuelLog /
// importDuelLog). No network, no mock data: every number on screen is
// computed by engine.js from the seed in the URL / controls.
import {
  runDuel, roundRobinLeaderboard, compareBotVersions,
  exportDuelLog, importDuelLog, ORDERS_PER_DUEL, START_CAPACITY,
} from './engine.js';
import { BUILTIN_BOTS, botById, botInterface } from './bots.js';

const params = new URLSearchParams(location.search);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LEAGUE_SEEDS = ['harbor-7', 'manifest-42', 'dock-2026', 'arena-1'];
const COMPARE_SEEDS = ['harbor-7', 'manifest-42', 'dock-2026'];

const state = {
  screen: params.get('screen') || 'arena',
  botA: params.get('a') || 'taktik',
  botB: params.get('b') || 'densita',
  seed: params.get('seed') || 'harbor-7',
  step: Math.min(60, Math.max(0, Number(params.get('step') ?? 46))), // orders revealed, 0..60
  playing: false,
  timer: null,
  cmpX: params.get('x') || 'taktik',
  cmpY: params.get('y') || 'densita',
  imported: null,
  importMsg: '',
};

const screenEl = document.getElementById('screen');
const tabsEl = document.getElementById('tabs');

function botOptions(selected) {
  return BUILTIN_BOTS.map((b) =>
    `<option value="${b.id}"${b.id === selected ? ' selected' : ''}>${esc(b.name)}</option>`).join('');
}

function duelControls(prefix) {
  return `<div class="controls">
    <label>Bot A <select id="${prefix}-a">${botOptions(state.botA)}</select></label>
    <label>Bot B <select id="${prefix}-b">${botOptions(state.botB)}</select></label>
    <label>Seed <input type="text" id="${prefix}-seed" value="${esc(state.seed)}" size="14"></label>
    <button class="act" id="${prefix}-load">Load duel</button>
  </div>`;
}

function bindDuelControls(prefix) {
  document.getElementById(`${prefix}-load`).onclick = () => {
    state.botA = document.getElementById(`${prefix}-a`).value;
    state.botB = document.getElementById(`${prefix}-b`).value;
    state.seed = document.getElementById(`${prefix}-seed`).value.trim() || 'harbor-7';
    state.step = 0; stopPlay(); render();
  };
}

/** Running totals {A, B} (both legs) after `step` revealed orders. */
function totalsAt(duel, step) {
  const totals = { A: 0, B: 0 };
  let seen = 0;
  duel.legs.forEach((leg, legIdx) => {
    for (const e of leg.entries) {
      if (seen >= step) return;
      if (e.winnerSeat) {
        // Leg 1: seat 1 is bot A. Leg 2 (seats swapped): seat 1 is bot B.
        const isA = legIdx === 0 ? e.winnerSeat === 1 : e.winnerSeat === 2;
        totals[isA ? 'A' : 'B'] += e.profit;
      }
      seen++;
    }
  });
  return totals;
}

function crates(capacityLeft, colour) {
  let html = '<div class="crates" title="capacity crates">';
  for (let i = 0; i < START_CAPACITY; i++) {
    html += `<div class="crate${i < capacityLeft ? '' : ' spent'}"${i < capacityLeft ? ` style="background:${colour}"` : ''}></div>`;
  }
  return html + '</div>';
}

function botCard(bot, seat, bidInfo, capacityLeft, score, isWinner, decided, profit = 0, tied = false) {
  const bidHtml = bidInfo.bid === null
    ? '<div class="bid pass">pass</div>'
    : `<div class="bid">${bidInfo.bid}</div>`;
  const verdict = !decided ? 'sealed bid…' :
    isWinner ? `wins · earns +${profit} (bid − cost)` :
    tied ? 'equal bid — seat 1 priority decides' :
    bidInfo.valid ? 'valid, but not the lowest' : `no valid bid — ${esc(bidInfo.reason)}`;
  return `<section class="botcard${decided && isWinner ? ' winner' : ''}">
    ${decided ? `<div class="stamp${isWinner ? '' : ' lost'}">${isWinner ? '★ WINS ORDER' : 'OUTBID'}</div>` : ''}
    <div class="seat" style="color:${bot.colour}">Seat ${seat}${seat === 1 ? ' · tie priority' : ''}</div>
    <h2>${esc(bot.name)}</h2>
    <p class="tag">${esc(bot.tagline)}</p>
    <div class="bidslip"><div class="lbl">Sealed bid</div>${bidHtml}<div class="verdict">${verdict}</div></div>
    <div class="scoreRow"><div><div class="lbl">Running score</div><div class="score">${score}</div></div>
    <div style="text-align:right"><div class="lbl">Capacity left</div><div class="capnum">${capacityLeft} / ${START_CAPACITY} crates</div></div></div>
    ${crates(capacityLeft, bot.colour)}
  </section>`;
}

function orderStrip(duel, step) {
  let html = '';
  duel.legs.forEach((leg, li) => {
    html += `<div class="strip"><span class="slbl">LEG ${li + 1}</span>`;
    leg.entries.forEach((e, k) => {
      const pos = li * ORDERS_PER_DUEL + k + 1;
      const done = pos <= step;
      const winner = done && e.winnerBotId ? botById(e.winnerBotId) : null;
      const cls = ['dot', done ? 'done' : '', pos === step ? 'now' : '', done && !e.winnerBotId ? 'nobody' : ''].join(' ');
      const style = winner ? ` style="background:${winner.colour}"` : '';
      const label = done ? (e.winnerBotId ? `+${e.profit}` : '—') : `${k + 1}`;
      html += `<div class="${cls}"${style} title="Leg ${li + 1} order ${k + 1}: size ${e.size}, ceiling ${e.ceiling}${done ? `, ${esc(e.why)}` : ''}">${label}</div>`;
    });
    html += '</div>';
  });
  return html;
}

function seedBar(duel, step, huge = false) {
  const leg = step <= ORDERS_PER_DUEL ? 1 : 2;
  const orderNo = step === 0 ? 0 : ((step - 1) % ORDERS_PER_DUEL) + 1;
  return `<div class="seedbar">
    <div><div class="lbl">Seed</div><div class="${huge ? 'huge' : 'big'}">${esc(duel.seed)}</div></div>
    <div><div class="lbl">Duel-log hash</div><div class="${huge ? 'huge' : 'big'}">${duel.hash}</div></div>
    <div class="leg"><span class="legbadge">${step === 0 ? 'READY' : step >= 60 ? 'DUEL COMPLETE' : `LEG ${leg} · ORDER ${orderNo}/30${leg === 2 ? ' · SEATS SWAPPED' : ''}`}</span>
    <div style="margin-top:6px;font-family:ui-monospace,monospace;font-size:13px">${esc(botById(duel.botA).name)} vs ${esc(botById(duel.botB).name)} · same seed + bots = same log</div></div>
  </div>`;
}

/** The duel board shared by Arena and Replay at a given step. */
function duelBoard(duel, step) {
  const totals = totalsAt(duel, step);
  if (step === 0) {
    const leg = duel.legs[0];
    const first = leg.entries[0];
    return `<div class="duelgrid">
      ${botCard(botById(leg.seat1BotId), 1, { bid: null, valid: false, reason: '' }, START_CAPACITY, 0, false, false)}
      <section class="ordercard"><div class="ono">First order of 30</div>
        <div class="crates-big">${'📦'.repeat(first.size)}</div>
        <div class="ordernums"><div><div class="n">${first.size}</div><div class="lbl">capacity units</div></div>
        <div><div class="n">${first.ceiling}</div><div class="lbl">ceiling (pts)</div></div>
        <div><div class="n">${first.cost}</div><div class="lbl">cost 3/unit</div></div></div>
        <div class="why">Press <b>▶ Play</b> or <b>Step →</b>. Both bots bid in secret; the lowest valid bid wins.</div>
      </section>
      ${botCard(botById(leg.seat2BotId), 2, { bid: null, valid: false, reason: '' }, START_CAPACITY, 0, false, false)}
    </div>${orderStrip(duel, step)}`;
  }
  const legIdx = step > ORDERS_PER_DUEL ? 1 : 0;
  const entry = duel.legs[legIdx].entries[step - 1 - legIdx * ORDERS_PER_DUEL];
  const leg = duel.legs[legIdx];
  const seatBot = (seat) => botById(seat === 1 ? leg.seat1BotId : leg.seat2BotId);
  const finalNote = step >= 60
    ? `<div class="why">🏁 <b>${duel.winnerBotId ? `${esc(botById(duel.winnerBotId).name)} wins the duel` : 'Draw'}</b> — final totals ${esc(botById(duel.botA).name)} <b>${duel.totalA}</b> : <b>${duel.totalB}</b> ${esc(botById(duel.botB).name)}. Replay it any time from seed <b>${esc(duel.seed)}</b>, hash <b>${duel.hash}</b>.</div>`
    : '';
  return `<div class="duelgrid">
    ${botCard(seatBot(1), 1, entry.bids[0], entry.capacityAfter[0], legIdx === 0 ? totals.A : totals.B, entry.winnerSeat === 1, true, entry.profit, entry.bids[0].valid && entry.bids[1].valid && entry.bids[0].bid === entry.bids[1].bid)}
    <section class="ordercard">
      <div class="ono">Leg ${entry.leg} · Order ${entry.index + 1} of 30 ${entry.leg === 2 ? '· seats swapped' : ''}</div>
      <div class="crates-big">${'📦'.repeat(entry.size)}</div>
      <div class="ordernums">
        <div><div class="n">${entry.size}</div><div class="lbl">capacity units</div></div>
        <div><div class="n">${entry.ceiling}</div><div class="lbl">ceiling (pts)</div></div>
        <div><div class="n">${entry.cost}</div><div class="lbl">cost 3/unit</div></div>
      </div>
      <div class="why"><b>Why:</b> ${esc(entry.why)}${entry.winnerBotId ? ` Profit <b>+${entry.profit}</b> (bid − cost), capacity spent <b>${entry.size}</b>.` : ''}</div>
      ${finalNote}
    </section>
    ${botCard(seatBot(2), 2, entry.bids[1], entry.capacityAfter[1], legIdx === 0 ? totals.B : totals.A, entry.winnerSeat === 2, true, entry.profit, entry.bids[0].valid && entry.bids[1].valid && entry.bids[0].bid === entry.bids[1].bid)}
  </div>${orderStrip(duel, step)}`;
}

function transport(step) {
  return `<div class="transport">
    <button class="act secondary" id="t-start">⏮ Start</button>
    <button class="act secondary" id="t-back">← Step back</button>
    <button class="act" id="t-play">${state.playing ? '⏸ Pause' : '▶ Play'}</button>
    <button class="act secondary" id="t-fwd">Step forward →</button>
    <input type="range" id="t-slider" min="0" max="60" value="${step}" aria-label="Order">
    <span class="pos">order ${step} / 60</span>
  </div>`;
}

function bindTransport() {
  const go = (s) => { state.step = Math.min(60, Math.max(0, s)); render(); };
  document.getElementById('t-start').onclick = () => { stopPlay(); go(0); };
  document.getElementById('t-back').onclick = () => { stopPlay(); go(state.step - 1); };
  document.getElementById('t-fwd').onclick = () => { stopPlay(); go(state.step + 1); };
  document.getElementById('t-slider').oninput = (e) => { stopPlay(); go(Number(e.target.value)); };
  document.getElementById('t-play').onclick = () => {
    if (state.playing) { stopPlay(); render(); return; }
    if (state.step >= 60) state.step = 0;
    state.playing = true;
    state.timer = setInterval(() => {
      state.step++;
      if (state.step >= 60) stopPlay();
      render();
    }, 900);
    render();
  };
}

function stopPlay() {
  state.playing = false;
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
}

/** Screen 1 — Arena: live duel, order by order. */
export function renderArena() {
  const duel = runDuel(botById(state.botA), botById(state.botB), state.seed);
  screenEl.innerHTML = `${duelControls('arena')}${seedBar(duel, state.step)}${duelBoard(duel, state.step)}${transport(state.step)}`;
  bindDuelControls('arena'); bindTransport();
}

/** Screen 2 — Replay: reopen any finished duel from its seed. */
export function renderReplay() {
  const duel = state.imported ?? runDuel(botById(state.botA), botById(state.botB), state.seed);
  screenEl.innerHTML = `<h2 class="screen">Replay from seed</h2>
    <p class="sub">Any finished duel reopens from its seed alone — step through all 60 orders and read why each was won or lost.</p>
    ${duelControls('replay')}${seedBar(duel, state.step, true)}${duelBoard(duel, state.step)}${transport(state.step)}`;
  bindDuelControls('replay'); bindTransport();
}

/** Screen 3 — Leaderboard: round-robin, both seat orders. */
export function renderLeaderboard() {
  const { rows, matches } = roundRobinLeaderboard(BUILTIN_BOTS, LEAGUE_SEEDS);
  const body = rows.map((r, i) => {
    const bot = botById(r.botId);
    return `<tr><td>${i + 1}. <span class="chip" style="background:${bot.colour}"></span>${esc(r.name)}
      <div style="font-size:13.5px;font-style:italic;font-weight:400;color:var(--ink2)">${esc(bot.tagline)}</div></td>
      <td>${r.played}</td><td>${r.wins}</td><td>${r.draws}</td><td>${r.losses}</td>
      <td class="pts">${r.points}</td><td>${r.avgScore.toFixed(1)}</td></tr>`;
  }).join('');
  screenEl.innerHTML = `<h2 class="screen">Leaderboard — round-robin league</h2>
    <p class="sub">Every pair of the ${BUILTIN_BOTS.length} built-in bots, both seat orders, on seeds ${LEAGUE_SEEDS.join(' · ')} — ${matches.length} duels, each 30 orders twice with seats swapped. League points: 3 per win, 1 per draw.</p>
    <table class="ledger"><thead><tr><th>Bot</th><th>Played</th><th>W</th><th>D</th><th>L</th><th>League pts</th><th>Avg score</th></tr></thead>
    <tbody>${body}</tbody></table>
    <div class="devstrip"><span>⚙ Developer:</span><span>bot interface <code>bid(state) → bid | null</code> in <code>game/bots.js</code> · <code>exportDuelLog()</code> / <code>importDuelLog()</code> in <code>game/engine.js</code> — full page under tab 5.</span></div>`;
}

/** Screen 4 — Version comparison: X vs Y, same opponents, same seeds. */
export function renderCompare() {
  const opponents = ['sprint', 'marge', 'sniper'].map(botById);
  const cmp = compareBotVersions(botById(state.cmpX), botById(state.cmpY), opponents, COMPARE_SEEDS);
  const nameX = botById(state.cmpX).name, nameY = botById(state.cmpY).name;
  const maxScore = Math.max(...cmp.perOpponent.flatMap((p) => [p.scoreX, p.scoreY]), 1);
  const bars = cmp.perOpponent.map((p) => `
    <div class="diffbar"><span class="name">vs ${esc(p.opponentName)} · ${esc(nameX)}</span>
      <div class="bar" style="width:${Math.round(420 * p.scoreX / maxScore)}px;background:${botById(state.cmpX).colour}"></div><b>${p.scoreX}</b></div>
    <div class="diffbar"><span class="name">vs ${esc(p.opponentName)} · ${esc(nameY)}</span>
      <div class="bar" style="width:${Math.round(420 * p.scoreY / maxScore)}px;background:${botById(state.cmpY).colour}"></div><b>${p.scoreY}</b>
      <span class="${p.diff >= 0 ? 'pos' : 'neg'}">${p.diff >= 0 ? '+' : ''}${p.diff}</span></div>`).join('');
  const changed = [...cmp.changedOrders].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 14);
  const rows = changed.map((c) => `<tr><td>${esc(botById(c.opponentId).name)} · ${esc(c.seed)} · L${c.leg} #${c.index + 1}</td>
    <td>${c.size} ≤${c.ceiling}</td><td>${c.xBid ?? 'pass'}</td><td>${c.yBid ?? 'pass'}</td>
    <td>+${c.xProfit}</td><td>+${c.yProfit}</td><td class="${c.delta >= 0 ? 'pos' : 'neg'}">${c.delta >= 0 ? '+' : ''}${c.delta}</td></tr>`).join('');
  screenEl.innerHTML = `<h2 class="screen">Version comparison</h2>
    <p class="sub">Version X and version Y against the same three opponents (${opponents.map((o) => o.name).join(', ')}) on the same seeds (${COMPARE_SEEDS.join(' · ')}). Only the bot changes — every order sequence is identical.</p>
    <div class="controls">
      <label>Version X <select id="cmp-x">${botOptions(state.cmpX)}</select></label>
      <label>Version Y <select id="cmp-y">${botOptions(state.cmpY)}</select></label>
      <button class="act" id="cmp-run">Compare</button>
    </div>
    <div class="two">
      <section class="panel"><h3>${esc(nameX)} → ${esc(nameY)}: total difference</h3>
        <div class="bigdiff" style="color:${cmp.diff >= 0 ? 'var(--teal)' : 'var(--red)'}">${cmp.diff >= 0 ? '+' : ''}${cmp.diff} pts</div>
        <p style="font-size:17px">${esc(nameX)} scored <b>${cmp.totalX}</b> (${cmp.winsX} duel wins) · ${esc(nameY)} scored <b>${cmp.totalY}</b> (${cmp.winsY} duel wins), over ${opponents.length * COMPARE_SEEDS.length} duels each.</p>
        ${bars}</section>
      <section class="panel"><h3>Orders where the result changed (${cmp.changedOrders.length})</h3>
        <div class="changed"><table><thead><tr><th>Order</th><th>Size/ceil</th><th>X bid</th><th>Y bid</th><th>X +</th><th>Y +</th><th>Δ</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
        <p style="font-style:italic;color:var(--ink2)">Largest swings first; the full list is computed live by <code>compareBotVersions()</code>.</p></section>
    </div>
    <div class="devstrip"><span>⚙ Developer:</span><span>export any duel as JSON with <code>exportDuelLog(duel)</code>, re-import &amp; hash-verify with <code>importDuelLog(json)</code> — try it on tab 5.</span></div>`;
  document.getElementById('cmp-run').onclick = () => {
    state.cmpX = document.getElementById('cmp-x').value;
    state.cmpY = document.getElementById('cmp-y').value;
    render();
  };
}

/** Screen 5 — Developer: bot interface + JSON export/import of a duel log. */
export function renderDeveloper() {
  const duel = runDuel(botById(state.botA), botById(state.botB), state.seed);
  const iface = `// A bot is a plain object (game/bots.js):
export const myBot = {
  id: 'my-bot', name: 'MyBot', colour: '#336699',
  tagline: 'What it does, in one line.',
  bid(state) {           // -> whole-number bid, or null to pass
    // state.size         1-5 capacity units
    // state.ceiling      8-28 points   state.cost = size * 3
    // state.capacityLeft your crates (24 at leg start)
    // state.ordersLeft   30..1         state.seat 1|2 (1 wins ties)
    // state.leg          1|2           state.rng seeded [0,1)
    if (state.capacityLeft < state.size) return null;
    return state.cost + 2;  // valid: above cost, at/below ceiling
  },
};
// Add it: BUILTIN_BOTS.push(myBot) — arena, league and
// comparison pick it up with no engine changes.`;
  screenEl.innerHTML = `<h2 class="screen">Developer page</h2>
    <p class="sub">Write a bot as one <code>bid(state)</code> function, then export/import full duel logs as JSON. Interface: <code>${esc(botInterface.bid)}</code> · valid bid: ${esc(botInterface.validBid)} · winner: ${esc(botInterface.winner)}.</p>
    <div class="two">
      <section class="panel"><h3>Bot interface — game/bots.js</h3><pre class="code">${esc(iface)}</pre></section>
      <section class="panel"><h3>Duel-log JSON — export / import</h3>
        ${duelControls('dev')}
        <p style="margin:4px 0 8px">Current duel: <b>${esc(botById(duel.botA).name)} vs ${esc(botById(duel.botB).name)}</b>, seed <b>${esc(duel.seed)}</b>, hash <b style="font-family:ui-monospace,monospace">${duel.hash}</b></p>
        <textarea class="log" id="dev-json" aria-label="Duel log JSON">${esc(exportDuelLog(duel))}</textarea>
        <div class="transport">
          <button class="act teal" id="dev-export">⬇ Export JSON</button>
          <button class="act" id="dev-import">Import &amp; verify hash</button>
          <span class="pos" id="dev-msg">${esc(state.importMsg)}</span>
        </div>
        <p style="font-style:italic;color:var(--ink2)">Import re-hashes the log (<code>importDuelLog</code> in game/engine.js); a tampered log is rejected. A verified import opens on the Replay tab.</p>
      </section>
    </div>`;
  bindDuelControls('dev');
  document.getElementById('dev-export').onclick = () => {
    const text = exportDuelLog(duel);
    document.getElementById('dev-json').value = text;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = `botarena-${duel.seed}-${duel.hash}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  document.getElementById('dev-import').onclick = () => {
    try {
      state.imported = importDuelLog(document.getElementById('dev-json').value);
      state.importMsg = `✓ verified, hash ${state.imported.hash}`;
      state.screen = 'replay'; state.step = 60;
    } catch (err) {
      state.importMsg = `✗ ${err.message}`;
    }
    render();
  };
}

const RENDERERS = {
  arena: renderArena, replay: renderReplay, leaderboard: renderLeaderboard,
  compare: renderCompare, developer: renderDeveloper,
};

function render() {
  for (const tab of tabsEl.querySelectorAll('.tab')) {
    tab.classList.toggle('active', tab.dataset.screen === state.screen);
  }
  (RENDERERS[state.screen] ?? renderArena)();
}

tabsEl.addEventListener('click', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  stopPlay();
  state.screen = tab.dataset.screen;
  render();
});

render();
