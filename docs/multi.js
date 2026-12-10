// Safe same game multi (10 Dec 2026, Nate: "make each one of those games a safe same game multi"; price "between
// $1.50 and $3", legs up to Claude). From Sportsbet's saved ladder rungs for points, rebounds and assists: three legs,
// three different players projected 15+ minutes, whose prices multiplied come to $1.50–$3.00, chosen so Claude's
// chance that all three land is as high as possible (each leg's chance from tonight's projection and the nightly
// calibration, legs treated as independent). Sportsbet's real same game multi price is usually a little lower than
// the legs multiplied, so the price shown is an estimate.
import { chanceOver } from './slips.js';
import { MIN_LADDER_MINUTES } from './ladders.js';

export const MULTI_STATS = ['pts', 'reb', 'ast'];
export const MULTI_LEGS = 3;
export const MULTI_PRICE = [1.5, 3];
const MIN_LEG_CHANCE = 0.6; // weaker legs can't be part of the safest multi in the price range

export function safeMulti(g, calibration) {
  if (!g.sportsbet || !g.claude?.home) return null;
  const legs = [];
  for (const side of [g.claude.away, g.claude.home]) {
    for (const p of side.players) {
      if (p.min < MIN_LADDER_MINUTES || !g.sportsbet[p.id]) continue;
      for (const stat of MULTI_STATS) {
        const cal = calibration?.[stat];
        for (const r of g.sportsbet[p.id][stat] ?? []) {
          if (!(r.price > 1)) continue;
          const chance = chanceOver(p[stat], r.n - 0.5, cal);
          if (chance === null || chance < MIN_LEG_CHANCE) continue;
          legs.push({ id: p.id, name: p.name, teamId: side.teamId, stat, n: r.n, price: r.price, chance, proj: p[stat] });
        }
      }
    }
  }
  let best = null;
  const better = (chance, price) => !best || chance > best.chance + 1e-12 || (Math.abs(chance - best.chance) <= 1e-12 && price > best.price);
  const [lo, hi] = MULTI_PRICE;
  for (let i = 0; i < legs.length; i++) {
    const a = legs[i];
    for (let j = i + 1; j < legs.length; j++) {
      const b = legs[j];
      if (b.id === a.id) continue;
      const pab = a.price * b.price;
      const cab = a.chance * b.chance;
      if (pab > hi || (best && cab <= best.chance - 1e-12)) continue;
      for (let k = j + 1; k < legs.length; k++) {
        const c = legs[k];
        if (c.id === a.id || c.id === b.id) continue;
        const price = pab * c.price;
        if (price < lo || price > hi) continue;
        const chance = cab * c.chance;
        if (better(chance, price)) best = { legs: [a, b, c], price, chance };
      }
    }
  }
  if (!best) return null;
  const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
  return {
    price: round(best.price, 2),
    chance: round(best.chance, 4),
    legs: best.legs.map((l) => ({ ...l, chance: round(l.chance, 4), proj: round(l.proj, 1) })),
  };
}

// Result once the box score is in: 'W' all legs reached, 'L' any leg missed, 'V' a leg's player didn't play (void).
export function multiResult(multi, actual) {
  if (!multi || !actual) return null;
  const idx = { pts: 0, reb: 1, ast: 2 };
  let lost = false;
  for (const l of multi.legs) {
    const a = actual[l.id];
    if (!a) return 'V';
    if (a[idx[l.stat]] < l.n) lost = true;
  }
  return lost ? 'L' : 'W';
}
