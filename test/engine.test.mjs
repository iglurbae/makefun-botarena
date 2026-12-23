// BotArena engine tests: the duel rules, determinism, league and log IO.
// Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateOrders, validateBid, runDuel, duelLogHash, exportDuelLog,
  importDuelLog, roundRobinLeaderboard, compareBotVersions,
  ORDERS_PER_DUEL, START_CAPACITY,
} from '../game/engine.js';
import { BUILTIN_BOTS, botById } from '../game/bots.js';

test('exactly 30 orders, size 1-5, ceiling 8-28', () => {
  for (const seed of ['harbor-7', 'x', '12345', '']) {
    const orders = generateOrders(seed);
    assert.equal(orders.length, 30);
    for (const o of orders) {
      assert.ok(o.size >= 1 && o.size <= 5, `size ${o.size}`);
      assert.ok(o.ceiling >= 8 && o.ceiling <= 28, `ceiling ${o.ceiling}`);
    }
  }
});

test('bid validation: above cost, at/below ceiling, capacity, integer', () => {
  const order = { index: 0, size: 3, ceiling: 20 }; // cost 9
  assert.equal(validateBid(10, order, 24).valid, true);
  assert.equal(validateBid(20, order, 24).valid, true);
  assert.equal(validateBid(9, order, 24).valid, false);   // not above cost
  assert.equal(validateBid(21, order, 24).valid, false);  // above ceiling
  assert.equal(validateBid(10, order, 2).valid, false);   // not enough capacity
  assert.equal(validateBid(10.5, order, 24).valid, false);
  assert.equal(validateBid(null, order, 24).valid, false); // pass
});

test('capacity never negative, scores and profit consistent, all bot pairs', () => {
  for (const a of BUILTIN_BOTS) {
    for (const b of BUILTIN_BOTS) {
      const duel = runDuel(a, b, 'harbor-7');
      assert.equal(duel.legs.length, 2);
      // seats swapped in leg 2
      assert.equal(duel.legs[0].seat1BotId, a.id);
      assert.equal(duel.legs[1].seat1BotId, b.id);
      let sumA = 0, sumB = 0;
      duel.legs.forEach((leg, legIdx) => {
        assert.equal(leg.entries.length, ORDERS_PER_DUEL);
        for (const e of leg.entries) {
          assert.ok(e.capacityAfter[0] >= 0 && e.capacityAfter[1] >= 0);
          assert.ok(e.capacityAfter[0] <= START_CAPACITY && e.capacityAfter[1] <= START_CAPACITY);
          if (e.winnerBotId) {
            const winBid = e.bids[e.winnerSeat - 1];
            assert.equal(winBid.valid, true);
            assert.equal(e.profit, winBid.bid - e.cost);
            assert.ok(e.profit > 0);
            const winnerIsA = legIdx === 0 ? e.winnerSeat === 1 : e.winnerSeat === 2;
            if (winnerIsA) sumA += e.profit; else sumB += e.profit;
          } else {
            assert.equal(e.profit, 0);
            assert.ok(e.bids.every((x) => !x.valid), 'nobody wins only with no valid bid');
          }
          // lowest valid bid wins; equal bids go to seat 1
          const valid = e.bids.filter((x) => x.valid);
          if (valid.length === 2) {
            const expectSeat = e.bids[0].bid <= e.bids[1].bid ? 1 : 2;
            assert.equal(e.winnerSeat, expectSeat);
          }
        }
      });
      assert.equal(duel.totalA, sumA);
      assert.equal(duel.totalB, sumB);
      if (a.id !== b.id) {
        assert.equal(duel.totals[a.id], sumA);
        assert.equal(duel.totals[b.id], sumB);
      }
      const expectWinner = sumA === sumB ? null : sumA > sumB ? a.id : b.id;
      assert.equal(duel.winnerBotId, expectWinner);
    }
  }
});

test('determinism: same seed + bots = identical log and hash', () => {
  const d1 = runDuel(botById('taktik'), botById('zufall-fix'), 'manifest-42');
  const d2 = runDuel(botById('taktik'), botById('zufall-fix'), 'manifest-42');
  assert.deepEqual(d1, d2);
  assert.equal(d1.hash, d2.hash);
  assert.equal(d1.hash, duelLogHash(d1));
  const d3 = runDuel(botById('taktik'), botById('zufall-fix'), 'other-seed');
  assert.notEqual(d1.hash, d3.hash);
});

test('export/import round-trip, tampered log rejected', () => {
  const duel = runDuel(botById('densita'), botById('sniper'), 'dock-2026');
  const back = importDuelLog(exportDuelLog(duel));
  assert.deepEqual(back, duel);
  const tampered = JSON.parse(exportDuelLog(duel));
  tampered.totals[duel.botA] += 100;
  assert.throws(() => importDuelLog(JSON.stringify(tampered)), /hash mismatch/);
  assert.throws(() => importDuelLog('{"format":"nope"}'), /botarena-duel/);
});

test('leaderboard: both seat orders, W/D/L and points sum correctly', () => {
  const seeds = ['harbor-7', 'manifest-42', 'dock-2026', 'arena-1'];
  const { rows, matches } = roundRobinLeaderboard(BUILTIN_BOTS, seeds);
  const n = BUILTIN_BOTS.length;
  assert.equal(matches.length, (n * (n - 1) / 2) * 2 * seeds.length);
  for (const row of rows) {
    assert.equal(row.played, (n - 1) * 2 * seeds.length);
    assert.equal(row.wins + row.draws + row.losses, row.played);
    assert.equal(row.points, row.wins * 3 + row.draws);
    assert.ok(row.avgScore > 0);
  }
  const totalWins = rows.reduce((s, r) => s + r.wins, 0);
  const totalLosses = rows.reduce((s, r) => s + r.losses, 0);
  assert.equal(totalWins, totalLosses);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].points >= rows[i].points);
});

test('version comparison: same opponents/seeds, diff and changed orders', () => {
  const opponents = ['sprint', 'marge', 'sniper'].map(botById);
  const seeds = ['harbor-7', 'manifest-42', 'dock-2026'];
  const cmp = compareBotVersions(botById('taktik'), botById('densita'), opponents, seeds);
  assert.equal(cmp.perOpponent.length, 3);
  assert.equal(cmp.diff, cmp.totalY - cmp.totalX);
  assert.equal(cmp.perOpponent.reduce((s, p) => s + p.scoreX, 0), cmp.totalX);
  assert.equal(cmp.perOpponent.reduce((s, p) => s + p.scoreY, 0), cmp.totalY);
  assert.ok(cmp.changedOrders.length > 0);
  for (const c of cmp.changedOrders) assert.equal(c.delta, c.yProfit - c.xProfit);
  // identical versions change nothing
  const same = compareBotVersions(botById('taktik'), botById('taktik'), opponents, seeds);
  assert.equal(same.diff, 0);
  assert.equal(same.changedOrders.length, 0);
});
