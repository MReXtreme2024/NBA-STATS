// Positions in a starting five (29 Dec 2026, Nate: "which positions in the team get the most points, rebounds, and
// assists. Then label the players positions"). ESPN only lists guard, forward or centre, so each starting five is
// split into one PG, SG, SF, PF and C: C = the centre with the most rebounds minus assists a minute, PG = the guard
// with the most assists a minute (no centre / guard: the best of the others), and the other three go guards,
// forwards, centres, fewest rebounds minus assists a minute first (rebounds alone had Donovan Mitchell at SF).
export const POSITIONS = ['PG', 'SG', 'SF', 'PF', 'C'];
const SIZE = { G: 0, F: 1, C: 2 };

// five: [{ id, group: 'G' | 'F' | 'C', min, reb, ast }] (his totals) → { id: position }, {} unless there are five
export function assignPositions(five) {
  if (five.length !== 5) return {};
  const xs = five.map((p) => ({ id: p.id, size: SIZE[p.group] ?? 1, big: p.min ? (p.reb - p.ast) / p.min : 0, ast: p.min ? p.ast / p.min : 0 }));
  const take = (sort) => xs.splice(xs.indexOf([...xs].sort(sort)[0]), 1)[0];
  const c = take((a, b) => b.size - a.size || b.big - a.big);
  const pg = take((a, b) => a.size - b.size || b.ast - a.ast);
  xs.sort((a, b) => a.size - b.size || a.big - b.big);
  return Object.fromEntries([pg, ...xs, c].map((p, i) => [p.id, POSITIONS[i]]));
}

// players: a team log's players ({ id: { pos, log: [[game index, starter, min, pts, reb, ast, …]] } });
// before: indexes of the team's games before tip-off.
// → { of(ids): positions of a five, games, total: { PG: [pts, reb, ast], … } } (whoever started there, each game)
export function startingPositions(players, before) {
  const use = new Set(before);
  const info = new Map();
  const starters = new Map();
  for (const [id, p] of Object.entries(players)) {
    const t = { id, group: p.pos, min: 0, reb: 0, ast: 0 };
    for (const r of p.log) {
      if (!use.has(r[0])) continue;
      t.min += r[2]; t.reb += r[4]; t.ast += r[5];
      if (r[1]) { if (!starters.has(r[0])) starters.set(r[0], []); starters.get(r[0]).push([id, r]); }
    }
    info.set(id, t);
  }
  const of = (ids) => assignPositions(ids.map((id) => info.get(id) ?? { id, min: 0, reb: 0, ast: 0 }));
  const total = Object.fromEntries(POSITIONS.map((k) => [k, [0, 0, 0]]));
  let games = 0;
  for (const list of starters.values()) {
    if (list.length !== 5) continue;
    games++;
    const at = of(list.map(([id]) => id));
    for (const [id, r] of list) [3, 4, 5].forEach((c, i) => { total[at[id]][i] += r[c]; });
  }
  return { of, games, total };
}
