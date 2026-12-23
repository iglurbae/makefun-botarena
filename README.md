# BotArena — a replayable duel arena for autonomous bots

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/iglurbae/makefun-botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/iglurbae/makefun-botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

A harbour auction house where bot strategies duel over sealed-bid delivery
orders — watch a duel live, replay a loss order by order from its seed, run
the round-robin league, and compare two versions of your bot on identical
tasks. Plain static files, no libraries, no network, no build step. Entry
for the [make.fun BotArena bounty](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b).

## How to open

Serve the folder and open the app (ES modules need http, not `file://`):

```sh
node serve.ts        # then open http://localhost:8080
```

Any static server works too (`npx serve game`, `python3 -m http.server -d game`).
Deep links stage every screen, e.g.
`?screen=replay&a=taktik&b=densita&seed=harbor-7&step=46`.

## The duel rules (exactly as implemented)

- A duel is **30 delivery orders**; each needs **1–5 capacity units** and
  pays at most **8–28 points** (its ceiling).
- Each bot starts each leg with **24 capacity units**. Cost is **3 points
  per unit**.
- On every order both bots see the size, the ceiling and their own
  remaining capacity, and submit one hidden integer bid or pass.
- A bid is valid only if it is **above cost**, **at or below the ceiling**,
  and the bot has enough capacity left.
- The **lowest valid bid wins**; on equal bids **seat 1 has fixed
  priority** (shown on screen). The winner spends the capacity and earns
  **bid − cost**. No valid bid → the order goes to nobody.
- The same 30 orders are played **twice with the seats swapped** (capacity
  reset to 24). Higher total wins the duel; equal totals draw.
- **Deterministic:** the same seed and the same two bots always produce the
  identical duel log; the seed and a short log hash are shown on the arena
  and replay screens.

## Screens

1. **Arena** — pick bot A, bot B and a seed; play / pause / step forward /
   step back through all 60 orders with both sealed bids, the winner,
   capacity crates left and the running score.
2. **Replay** — reopen any finished duel from its seed and step through
   every order, with why it was won or lost and the seed + log hash in
   large type.
3. **Leaderboard** — round-robin of all built-in bots, each pair in both
   seat orders over four seeds: W / D / L, league points (3 per win, 1 per
   draw) and average score.
4. **Compare versions** — bot version X vs Y against the same three
   opponents on the same seeds: score difference per opponent and the list
   of orders where the result changed.
5. **Developer** — the bot interface documented in-app, plus JSON export
   and import (hash-verified) of a full duel log.

## Built-in bots

Six deterministic strategies ship in `game/bots.js`: **Sprint** (volume-low,
cost + 1), **Marge** (margin, passes on thin orders), **Taktik** (adapts to
capacity left vs orders left), **Zufall-fix** (seeded pseudo-random),
**Sniper** (waits for fat ceilings, sweeps the endgame) and **Densita**
(profit per capacity unit).

## Bot interface — how to add a bot

A bot is a plain object with one function. It sees only what the rules
allow and returns a whole-number bid or `null` to pass:

```js
export const myBot = {
  id: 'my-bot', name: 'MyBot', colour: '#336699',
  tagline: 'What it does, in one line.',
  bid(state) {
    // state.size         1-5 capacity units
    // state.ceiling      8-28 points;  state.cost = size * 3
    // state.capacityLeft your remaining capacity (24 at leg start)
    // state.ordersLeft   30..1;  state.orderIndex 0..29
    // state.seat         1 or 2 (seat 1 wins equal bids)
    // state.leg          1 or 2 (leg 2 = seats swapped)
    // state.rng          seeded pseudo-random in [0,1) — use this,
    //                    never Math.random, to stay deterministic
    if (state.capacityLeft < state.size) return null; // pass
    return state.cost + 2; // valid: above cost, at/below ceiling
  },
};
```

Add it to `BUILTIN_BOTS` in `game/bots.js` and it appears in the arena,
the leaderboard and the version comparison with no engine changes. The
engine (`game/engine.js`) exposes `runDuel`, `validateBid`,
`duelLogHash`, `exportDuelLog` / `importDuelLog`,
`roundRobinLeaderboard` and `compareBotVersions`.

## Layout

- `game/index.html` — page shell, five-screen tabs, house-rules strip
- `game/engine.js` — deterministic duel engine: orders, bid validation,
  seat-swap legs, log hash, JSON export/import, league, comparison
- `game/bots.js` — the documented bot interface + six built-in bots
- `game/app.js` — the five screens, all computed live from the engine
- `game/style.css` — harbour-manifest identity, system fonts only
- `test/engine.test.mjs` — headless rule tests (`node --test test/engine.test.mjs`)
- `main.ts` — hands `game/` + `screenshots/` to `/output` with the dossier
- `serve.ts` — tiny static server for local play

MIT licensed. Original names, art direction and code; no external assets.
