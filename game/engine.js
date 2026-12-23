// BotArena duel engine — sealed-bid delivery orders, fully deterministic.
// Exports: generateOrders, validateBid, runDuel, duelLogHash,
// exportDuelLog, importDuelLog, roundRobinLeaderboard, compareBotVersions.
// Rules: 30 orders (size 1-5, ceiling 8-28), each bot starts each leg with
// 24 capacity, cost is 3/unit, a valid bid is an integer above cost and at
// or below the ceiling with enough capacity left, the lowest valid bid wins
// (equal bids: seat 1 has fixed priority), the winner spends the capacity
// and earns bid minus cost, and the same 30 orders are played twice with
// the seats swapped. Higher total wins the duel; equal totals draw. An
// order with no valid bid goes to nobody.

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const SEAT_PRIORITY = 1; // seat 1 wins equal bids, in both legs

/** Deterministic string seed -> 32-bit integer (FNV-1a). */
export function seedToInt(seed) {
  const s = String(seed);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: small deterministic PRNG, same stream on every machine. */
export function makeRng(seed) {
  let a = seedToInt(seed);
  return function rng() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The 30 delivery orders for a seed: size 1-5 units, ceiling 8-28 points. */
export function generateOrders(seed) {
  const rng = makeRng(`orders:${seed}`);
  const orders = [];
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    orders.push({
      index: i,
      size: 1 + Math.floor(rng() * 5),
      ceiling: 8 + Math.floor(rng() * 21),
    });
  }
  return orders;
}

export const orderCost = (order) => COST_PER_UNIT * order.size;

/**
 * Why a bid is valid or not. Returns { valid, reason } — reason is shown in
 * the replay ("bid 9 is not above cost 9", "passed", ...).
 */
export function validateBid(bid, order, capacityLeft) {
  if (bid === null || bid === undefined) return { valid: false, reason: 'passed' };
  if (!Number.isInteger(bid)) return { valid: false, reason: `bid ${bid} is not a whole number` };
  if (capacityLeft < order.size)
    return { valid: false, reason: `needs ${order.size} capacity, only ${capacityLeft} left` };
  if (bid <= orderCost(order))
    return { valid: false, reason: `bid ${bid} is not above cost ${orderCost(order)}` };
  if (bid > order.ceiling)
    return { valid: false, reason: `bid ${bid} is above ceiling ${order.ceiling}` };
  return { valid: true, reason: 'valid bid' };
}

/**
 * One leg: both bots bid on all 30 orders. seat1Bot sits in seat 1 (wins
 * ties), seat2Bot in seat 2. Each bot only sees the order size, the ceiling
 * and its own remaining capacity (plus orders left, its seat and a seeded
 * rng for pseudo-random bots) — see botInterface in bots.js.
 */
export function playLeg(orders, seat1Bot, seat2Bot, leg, seed) {
  const seats = [
    { bot: seat1Bot, seat: 1, capacity: START_CAPACITY, score: 0, rng: makeRng(`bot:${seed}:${seat1Bot.id}`) },
    { bot: seat2Bot, seat: 2, capacity: START_CAPACITY, score: 0, rng: makeRng(`bot:${seed}:${seat2Bot.id}`) },
  ];
  const entries = [];
  for (const order of orders) {
    const bids = seats.map((s) => {
      const state = {
        orderIndex: order.index,
        ordersLeft: ORDERS_PER_DUEL - order.index,
        size: order.size,
        ceiling: order.ceiling,
        cost: orderCost(order),
        capacityLeft: s.capacity,
        seat: s.seat,
        leg,
        rng: s.rng,
      };
      let bid = null;
      try { bid = s.bot.bid(state); } catch { bid = null; }
      const check = validateBid(bid, order, s.capacity);
      return { botId: s.bot.id, seat: s.seat, bid: bid ?? null, valid: check.valid, reason: check.reason };
    });
    const valid = bids.filter((b) => b.valid);
    let winner = null;
    let why;
    if (valid.length === 0) {
      why = 'No valid bid — the order goes to nobody.';
    } else if (valid.length === 1) {
      winner = valid[0];
      why = `Only ${winner.botId} bid validly (${winner.bid}); the other ${bids[1 - (winner.seat - 1)].reason}.`;
    } else if (bids[0].bid === bids[1].bid) {
      winner = bids[0]; // fixed seat priority: seat 1
      why = `Equal bids at ${bids[0].bid} — seat 1 (${winner.botId}) wins on fixed seat priority.`;
    } else {
      winner = bids[0].bid < bids[1].bid ? bids[0] : bids[1];
      const loser = bids[1 - (winner.seat - 1)];
      why = `${winner.botId} bid lower (${winner.bid} < ${loser.bid}) and takes the order.`;
    }
    let profit = 0;
    if (winner) {
      const s = seats[winner.seat - 1];
      profit = winner.bid - orderCost(order);
      s.capacity -= order.size;
      s.score += profit;
    }
    entries.push({
      leg,
      index: order.index,
      size: order.size,
      ceiling: order.ceiling,
      cost: orderCost(order),
      bids,
      winnerBotId: winner ? winner.botId : null,
      winnerSeat: winner ? winner.seat : null,
      profit,
      capacityAfter: seats.map((s) => s.capacity),
      scoreAfter: seats.map((s) => s.score),
      why,
    });
  }
  return {
    leg,
    seat1BotId: seat1Bot.id,
    seat2BotId: seat2Bot.id,
    entries,
    scores: seats.map((s) => s.score),
    capacityLeft: seats.map((s) => s.capacity),
  };
}

/**
 * A full duel: the same 30 orders twice, seats swapped for leg 2, each bot
 * back to 24 capacity. Same seed + same two bots = identical log, always.
 */
export function runDuel(botA, botB, seed) {
  const orders = generateOrders(seed);
  const leg1 = playLeg(orders, botA, botB, 1, seed);
  const leg2 = playLeg(orders, botB, botA, 2, seed); // seats swapped
  const totalA = leg1.scores[0] + leg2.scores[1];
  const totalB = leg1.scores[1] + leg2.scores[0];
  const duel = {
    format: 'botarena-duel/v1',
    seed: String(seed),
    botA: botA.id,
    botB: botB.id,
    orders,
    legs: [leg1, leg2],
    totalA,
    totalB,
    totals: { [botA.id]: totalA, [botB.id]: totalB },
    winnerBotId: totalA === totalB ? null : totalA > totalB ? botA.id : botB.id,
    seatPriority: SEAT_PRIORITY,
  };
  duel.hash = duelLogHash(duel);
  return duel;
}

/** Short hash of the whole duel log (cyrb53 over its canonical JSON). */
export function duelLogHash(duel) {
  const { hash, ...rest } = duel;
  const text = JSON.stringify(rest);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

/** Export a full duel log as JSON text (seed, orders, every bid, hash). */
export function exportDuelLog(duel) {
  return JSON.stringify(duel, null, 2);
}

/** Import a duel log exported by exportDuelLog; verifies its hash. */
export function importDuelLog(jsonText) {
  const duel = JSON.parse(jsonText);
  if (duel.format !== 'botarena-duel/v1') throw new Error('not a botarena-duel/v1 log');
  if (!Array.isArray(duel.orders) || duel.orders.length !== ORDERS_PER_DUEL)
    throw new Error('duel log must hold exactly 30 orders');
  if (!Array.isArray(duel.legs) || duel.legs.length !== 2) throw new Error('duel log must hold 2 legs');
  const recomputed = duelLogHash(duel);
  if (duel.hash && duel.hash !== recomputed)
    throw new Error(`hash mismatch: log says ${duel.hash}, contents hash to ${recomputed}`);
  duel.hash = recomputed;
  return duel;
}

/**
 * Round-robin leaderboard: every pair of bots, both seat orders, over the
 * same seed set. League points 3 per win, 1 per draw; average duel score.
 */
export function roundRobinLeaderboard(bots, seeds) {
  const table = new Map(bots.map((b) => [b.id, {
    botId: b.id, name: b.name, played: 0, wins: 0, draws: 0, losses: 0,
    points: 0, scoreSum: 0, avgScore: 0,
  }]));
  const matches = [];
  for (let i = 0; i < bots.length; i++) {
    for (let j = i + 1; j < bots.length; j++) {
      for (const [a, b] of [[bots[i], bots[j]], [bots[j], bots[i]]]) { // both seat orders
        for (const seed of seeds) {
          const duel = runDuel(a, b, seed);
          matches.push({ botA: a.id, botB: b.id, seed: String(seed), totals: duel.totals, winnerBotId: duel.winnerBotId, hash: duel.hash });
          for (const bot of [a, b]) {
            const row = table.get(bot.id);
            row.played++;
            row.scoreSum += duel.totals[bot.id];
            if (duel.winnerBotId === null) { row.draws++; row.points += 1; }
            else if (duel.winnerBotId === bot.id) { row.wins++; row.points += 3; }
            else row.losses++;
          }
        }
      }
    }
  }
  const rows = [...table.values()];
  for (const row of rows) row.avgScore = row.played ? row.scoreSum / row.played : 0;
  rows.sort((x, y) => y.points - x.points || y.avgScore - x.avgScore || x.name.localeCompare(y.name));
  return { rows, matches, seeds: seeds.map(String) };
}

/**
 * Version comparison: bot X and bot Y against the same opponents on the
 * same seeds. Returns per-opponent totals, the overall difference, and
 * every order where the result (winner or profit) changed between X and Y.
 */
export function compareBotVersions(botX, botY, opponents, seeds) {
  const perOpponent = [];
  const changedOrders = [];
  let totalX = 0, totalY = 0, winsX = 0, winsY = 0, drawsX = 0, drawsY = 0;
  for (const opponent of opponents) {
    let scoreX = 0, scoreY = 0, oppVsX = 0, oppVsY = 0;
    for (const seed of seeds) {
      const duelX = runDuel(botX, opponent, seed);
      const duelY = runDuel(botY, opponent, seed);
      scoreX += duelX.totals[botX.id]; oppVsX += duelX.totals[opponent.id];
      scoreY += duelY.totals[botY.id]; oppVsY += duelY.totals[opponent.id];
      if (duelX.winnerBotId === botX.id) winsX++; else if (duelX.winnerBotId === null) drawsX++;
      if (duelY.winnerBotId === botY.id) winsY++; else if (duelY.winnerBotId === null) drawsY++;
      for (let leg = 0; leg < 2; leg++) {
        for (let k = 0; k < ORDERS_PER_DUEL; k++) {
          const ex = duelX.legs[leg].entries[k];
          const ey = duelY.legs[leg].entries[k];
          const xWon = ex.winnerBotId === botX.id, yWon = ey.winnerBotId === botY.id;
          const xProfit = xWon ? ex.profit : 0, yProfit = yWon ? ey.profit : 0;
          if (xWon !== yWon || xProfit !== yProfit) {
            changedOrders.push({
              opponentId: opponent.id, seed: String(seed), leg: leg + 1, index: k,
              size: ex.size, ceiling: ex.ceiling,
              xBid: ex.bids.find((b) => b.botId === botX.id)?.bid ?? null,
              yBid: ey.bids.find((b) => b.botId === botY.id)?.bid ?? null,
              xProfit, yProfit, delta: yProfit - xProfit,
            });
          }
        }
      }
    }
    totalX += scoreX; totalY += scoreY;
    perOpponent.push({ opponentId: opponent.id, opponentName: opponent.name, scoreX, scoreY, oppVsX, oppVsY, diff: scoreY - scoreX });
  }
  return {
    botX: botX.id, botY: botY.id, opponents: opponents.map((o) => o.id), seeds: seeds.map(String),
    perOpponent, totalX, totalY, diff: totalY - totalX, winsX, winsY, drawsX, drawsY, changedOrders,
  };
}
