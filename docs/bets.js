// Claude's best bets from the bookmakers' ladders (7 Dec 2026, Nate: "use the lines and suggest the best bets
// based on ladders"). For every player projected 15+ minutes and every ladder rung the Australian bookmakers
// offer (e.g. 20+ points), Claude's chance he reaches it (the same projection and nightly calibration as the
// over rates) against the best price on offer: value = chance × price − 1 (the expected return on $1). Each
// player and stat keeps only his best-value rung; a rung needs at least MIN_BOOKS bookmakers (one bookmaker's
// odd price is more likely a stale line than a real chance) and at least MIN_VALUE value.

import { chanceOver } from './slips.js';

export const MIN_VALUE = 0.05;
export const MIN_BOOKS = 2;
export const BET_MINUTES = 15;
export const BET_STATS = ['pts', 'reb', 'ast', 'tpm'];

// players: Claude's projected players [{ id, name, min, pts, … }]; ladders: { playerId: { stat: [{ n, price, book, books }] } }.
export function bestBets(players, ladders, cal, { minValue = MIN_VALUE, minBooks = MIN_BOOKS } = {}) {
  const out = [];
  for (const p of players) {
    if (p.min < BET_MINUTES || !ladders?.[p.id]) continue;
    for (const stat of BET_STATS) {
      if (!cal?.[stat]?.shape?.length) continue;
      let best = null;
      for (const r of ladders[p.id][stat] ?? []) {
        if (r.books < minBooks) continue;
        const chance = chanceOver(p[stat], r.n - 0.5, cal[stat]);
        const value = chance * r.price - 1;
        if (!best || value > best.value) best = { id: p.id, name: p.name, stat, n: r.n, price: r.price, book: r.book, books: r.books, proj: p[stat], chance, value };
      }
      if (best && best.value >= minValue) out.push(best);
    }
  }
  return out.sort((a, b) => b.value - a.value);
}

// A bet's result: 'W' (reached the rung), 'L', or 'V' (void: he didn't play). actual = his figure or null.
export const settle = (bet, actual) => (actual === null || actual === undefined ? 'V' : actual >= bet.n ? 'W' : 'L');
