// BotArena built-in bots + the bot interface every bot implements.
// Exports: botInterface (the documented contract), BUILTIN_BOTS (6 bots),
// botById. Add your own bot by pushing one object like these into a copy
// of BUILTIN_BOTS — the engine needs nothing else.

/**
 * THE BOT INTERFACE
 * -----------------
 * A bot is a plain object:
 *   { id, name, tagline, colour, bid(state) -> integer bid | null }
 *
 * bid(state) is called once per order. It sees only what the rules allow:
 *   state.size          order size in capacity units (1-5)
 *   state.ceiling       price ceiling in points (8-28)
 *   state.cost          your cost: 3 points per unit (size * 3)
 *   state.capacityLeft  your remaining capacity this leg (starts at 24)
 *   state.orderIndex    0..29, and state.ordersLeft (30 down to 1)
 *   state.seat          1 or 2 (seat 1 wins equal bids)
 *   state.leg           1 or 2 (leg 2 replays the orders, seats swapped)
 *   state.rng           seeded pseudo-random function in [0,1) — use this,
 *                       never Math.random, so replays stay deterministic
 *
 * Return a whole-number bid, or null to pass. A bid only counts if it is
 * above cost, at or below the ceiling, and you have capacity for the order.
 * The lowest valid bid wins; the winner earns bid minus cost.
 */
export const botInterface = {
  bid: 'bid(state) -> integer bid | null (pass)',
  stateFields: ['size', 'ceiling', 'cost', 'capacityLeft', 'orderIndex', 'ordersLeft', 'seat', 'leg', 'rng'],
  validBid: 'integer, above cost (3/unit), at or below ceiling, capacityLeft >= size',
  winner: 'lowest valid bid; equal bids go to seat 1 (fixed seat priority)',
};

const clampBid = (bid, s) => {
  if (s.capacityLeft < s.size) return null;
  const b = Math.round(bid);
  if (b <= s.cost || b > s.ceiling) return null;
  return b;
};

/** Sprint — bids the minimum valid price to win volume. */
export const sprintBot = {
  id: 'sprint', name: 'Sprint', colour: '#d9481c',
  tagline: 'Volume-low: always the cheapest valid bid, cost + 1.',
  bid(s) { return clampBid(s.cost + 1, s); },
};

/** Marge — holds out for margin, passes on thin orders. */
export const margeBot = {
  id: 'marge', name: 'Marge', colour: '#0e7c6b',
  tagline: 'Margin: passes unless the ceiling leaves 6+ profit, then bids for most of it.',
  bid(s) {
    const room = s.ceiling - s.cost;
    if (room < 6) return null;
    return clampBid(s.cost + Math.ceil(room * 0.65), s);
  },
};

/** Taktik — adapts price to remaining capacity versus orders left. */
export const taktikBot = {
  id: 'taktik', name: 'Taktik', colour: '#1d4e89',
  tagline: 'Adaptive: prices by capacity left vs orders left; guards early, spends late.',
  bid(s) {
    if (s.capacityLeft < s.size) return null;
    const room = s.ceiling - s.cost;
    if (room <= 0) return null;
    // Skip thin orders while there is still time to find fatter ones.
    if (room < 4 && s.ordersLeft > 8 && s.capacityLeft < 20) return null;
    // Capacity pressure: >1 means more capacity than the remaining orders
    // can absorb, so bid low; scarce capacity bids for margin.
    const pressure = s.capacityLeft / Math.max(1, s.ordersLeft * 1.6);
    let fraction;
    if (pressure > 1.1) fraction = 0.05;
    else if (pressure > 0.7) fraction = 0.18;
    else if (pressure > 0.45) fraction = 0.35;
    else fraction = 0.55;
    if (s.ordersLeft <= 4) fraction = Math.min(fraction, 0.15);
    return clampBid(s.cost + Math.max(1, Math.round(room * fraction)), s);
  },
};

/** Zufall-fix — seeded pseudo-random bids (deterministic per seed). */
export const zufallBot = {
  id: 'zufall-fix', name: 'Zufall-fix', colour: '#8a5aa8',
  tagline: 'Seeded pseudo-random: passes 1 in 5, else a random valid bid.',
  bid(s) {
    if (s.capacityLeft < s.size || s.ceiling <= s.cost) return null;
    if (s.rng() < 0.2) return null;
    const span = s.ceiling - s.cost;
    return clampBid(s.cost + 1 + Math.floor(s.rng() * span), s);
  },
};

/** Sniper — waits for fat ceilings early, sweeps the endgame. */
export const sniperBot = {
  id: 'sniper', name: 'Sniper', colour: '#9a6b00',
  tagline: 'Endgame sniper: ignores thin orders early, sweeps the last 8 cheap.',
  bid(s) {
    if (s.capacityLeft < s.size) return null;
    const room = s.ceiling - s.cost;
    if (room <= 0) return null;
    if (s.ordersLeft <= 8) return clampBid(s.cost + 1, s);
    if (room >= 10) return clampBid(s.cost + 2, s);
    if (room >= 7 && s.capacityLeft >= 14) return clampBid(s.cost + 3, s);
    return null;
  },
};

/** Densita — bids for a target profit per capacity unit. */
export const densitaBot = {
  id: 'densita', name: 'Densita', colour: '#c2185b',
  tagline: 'Value-density: wants about 1.5 profit per unit; small orders priced keener.',
  bid(s) {
    if (s.capacityLeft < s.size) return null;
    const perUnit = s.size <= 2 ? 1.2 : 1.7;
    const target = s.cost + Math.ceil(perUnit * s.size);
    if (target > s.ceiling) {
      // Take it at the ceiling only if density still clears 1/unit.
      return s.ceiling - s.cost >= s.size ? clampBid(s.ceiling, s) : null;
    }
    return clampBid(target, s);
  },
};

export const BUILTIN_BOTS = [sprintBot, margeBot, taktikBot, zufallBot, sniperBot, densitaBot];

export function botById(id) {
  return BUILTIN_BOTS.find((b) => b.id === id) ?? BUILTIN_BOTS[0];
}
