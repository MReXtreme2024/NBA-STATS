// Positions in a starting five (29 Dec 2026, Nate: "which positions in the team get the most points, rebounds, and
// assists. Then label the players positions"). ESPN only lists guard, forward or centre, so each starting five is
// split into one PG, SG, SF, PF and C: C = the centre with the most rebounds minus assists a minute, PG = the guard
// with the most assists a minute (no centre / guard: the best of the others), and the other three go guards,
// forwards, centres, fewest rebounds minus assists a minute first (rebounds alone had Donovan Mitchell at SF).
// Since 29 Dec 2026 (Nate: Williamson and Porter Jr. were swapped) that split is only the last resort: RotoWire
// lists each lineup as PG, SG, SF, PF, C, so its own order is used for games it covers, and each player's usual
// place in it (`slot`, 0 = PG … 4 = C) for the others.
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

// The five in order of each player's usual slot; anyone without one takes his place in the split above.
export function bySlot(ids, slot, guess) {
  if (ids.length !== 5) return {};
  const at = (id) => slot(id) ?? POSITIONS.indexOf(guess[id]);
  const order = [...ids].sort((a, b) => at(a) - at(b) || POSITIONS.indexOf(guess[a]) - POSITIONS.indexOf(guess[b]));
  return Object.fromEntries(order.map((id, i) => [id, POSITIONS[i]]));
}

// players: a team log's players ({ id: { pos, log: [[game index, starter, min, pts, reb, ast, …]] } });
// before: indexes of the team's games before tip-off.
// lineups: { game id: RotoWire's five in order }, gameIds: the team's game ids by index.
// → { of(ids, gameId): positions of a five, games, total: { PG: [pts, reb, ast], … } } (whoever started there, each game)
export function startingPositions(players, before, lineups = {}, gameIds = []) {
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
  const of = (ids, gameId) => {
    const listed = lineups[gameId];
    if (ids.length === 5 && listed?.length === 5 && ids.every((id) => listed.includes(id))) {
      return Object.fromEntries(listed.map((id, i) => [id, POSITIONS[i]]));
    }
    return bySlot(ids, (id) => players[id]?.slot, assignPositions(ids.map((id) => info.get(id) ?? { id, min: 0, reb: 0, ast: 0 })));
  };
  const total = Object.fromEntries(POSITIONS.map((k) => [k, [0, 0, 0]]));
  let games = 0;
  for (const [i, list] of starters) {
    if (list.length !== 5) continue;
    games++;
    const at = of(list.map(([id]) => id), gameIds[i]);
    for (const [id, r] of list) [3, 4, 5].forEach((c, k) => { total[at[id]][k] += r[c]; });
  }
  return { of, games, total };
}
