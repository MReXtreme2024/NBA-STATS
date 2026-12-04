// Player prop ladders (20 Nov 2026, Nate's request): for each player and stat, the chance of clearing every rung
// (5+, 10+, 15+ points…), and the highest rung he clears at least 90%, 80% and 70% of the time. The chances come
// from Claude's projection and the nightly calibration (how far real results land from projections, re-learned
// from every finished game). Tested on every game so far: rungs picked at 90% were cleared 90–96% of the time
// (3PM 89–90%); a player's own hit rate, on its own or blended in, was less accurate.

import { chanceOver } from './slips.js';

export const LADDERS = {
  pts: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50],
  reb: [4, 6, 8, 10, 12, 14, 16, 18, 20],
  ast: [2, 4, 6, 8, 10, 12, 14, 16, 18, 20],
  tpm: [1, 2, 3, 4, 5],
};
export const LADDER_STATS = ['pts', 'reb', 'ast', 'tpm'];
export const SAFETY = [0.9, 0.8, 0.7];
export const MIN_LADDER_MINUTES = 15; // the calibration is learned from players projected 15+ minutes

// Every rung's chance: "N+" = more than N − 0.5. null if that stat isn't learned yet.
export function rungChances(mu, stat, cal) {
  if (!cal?.[stat]?.shape) return null;
  return LADDERS[stat].map((n) => ({ n, chance: chanceOver(mu, n - 0.5, cal[stat]) }));
}

// The highest rung cleared at least `level` of the time, or null if not even the first rung is.
export function pickRung(chances, level) {
  if (!chances) return null;
  let pick = null;
  for (const r of chances) if (r.chance >= level) pick = r;
  return pick;
}

// A player's picks: { pts: { 0.9: { n, chance } | null, 0.8: …, 0.7: … }, … }.
export function ladderPicks(player, cal) {
  return Object.fromEntries(LADDER_STATS.map((s) => {
    const chances = rungChances(player[s], s, cal);
    return [s, Object.fromEntries(SAFETY.map((lv) => [lv, pickRung(chances, lv)]))];
  }));
}

// Over rates (2 Dec 2026, Nate: "how many times a player has gone over your projection… the 90% mark of your
// projection, then 80%, 75%, 70%, 60% and 50%", instead of the ladders). For every finished game, each player's
// projection from before it and what he got (data/calibration, real pre-game projections where saved, else made
// from only the earlier games). "Over" = at least that share of that game's projection, decimals dropped (overLine).
export const OVER_LEVELS = [1, 0.9, 0.8, 0.75, 0.7, 0.6, 0.5];
// The figure for a level, as a whole number with the decimals dropped (5 Dec 2026, Nate: "if your projection is 15.8
// and the player scores 15 points that is over… I don't want the decimal point"): reaching it counts as over.
export const overLine = (lv, mu) => Math.floor(lv * mu + 1e-9);
// records: [{ id, stat, mu, x }] → { playerId: { stat: [games, over at 100%, 90%, …, 50%] } }
export function overRates(records) {
  const out = {};
  for (const r of records) {
    if (!Number.isFinite(r.mu) || !Number.isFinite(r.x)) continue;
    const row = ((out[r.id] ??= {})[r.stat] ??= Array(OVER_LEVELS.length + 1).fill(0));
    row[0]++;
    OVER_LEVELS.forEach((lv, i) => { if (r.x >= overLine(lv, r.mu)) row[i + 1]++; });
  }
  return out;
}

// The likely over rate (3 Dec 2026, Nate: "tune for what I bet on"). A player's own record flatters him: tested on
// two past seasons (first half of the season → second half), the best guide to how often he'll go over next was
// his record pulled toward the league's rate as if he'd had 40 more league-average games (Brier, every level and
// stat; his raw record alone was worse than the league rate alone).
export const LIKELY_GAMES = 40;
// The league's over rate at each level, from every player's counted games: { stat: [rate at 100%, 90%, …] }.
export function leagueOverRates(rates) {
  const out = {};
  for (const byStat of Object.values(rates ?? {})) {
    for (const [s, row] of Object.entries(byStat)) {
      const t = (out[s] ??= Array(row.length).fill(0));
      row.forEach((v, i) => { t[i] += v; });
    }
  }
  return Object.fromEntries(Object.entries(out).map(([s, t]) => [s, t.slice(1).map((h) => (t[0] ? h / t[0] : 0))]));
}
export const likelyRate = (hits, games, league) => (hits + LIKELY_GAMES * league) / (games + LIKELY_GAMES);
