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
// → { of(ids, gameId): positions of a five, games, total: { PG: [pts, reb, ast], … } } (whoever started there, each game),
//   each: Map game index → { PG: [pts, reb, ast], … } }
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
  const each = new Map();
  for (const [i, list] of starters) {
    if (list.length !== 5) continue;
    games++;
    const at = of(list.map(([id]) => id), gameIds[i]);
    const line = {};
    for (const [id, r] of list) {
      line[at[id]] = [r[3], r[4], r[5]];
      line[at[id]].forEach((v, k) => { total[at[id]][k] += v; });
    }
    each.set(i, line);
  }
  return { of, games, total, each };
}

// What every team gets from, and gives up to, each starting position (2 Jan 2027, Nate: "what teams give up the most
// points, rebounds, and assists to point guards… Then also the other way around").
// logs: Map team id → its log ({ games: [[game id, start, opponent id, …]], players, lineups }).
// → { team id: { gets: { games, total }, gives: { games, total } } }, total = { PG: [pts, reb, ast], … }
export function positionTable(logs) {
  const own = new Map([...logs].map(([id, L]) => [id, startingPositions(L.players, L.games.map((_, i) => i), L.lineups, L.games.map((g) => g[0]))]));
  const line = (team, gameId) => own.get(team)?.each.get(logs.get(team).games.findIndex((g) => g[0] === gameId));
  return Object.fromEntries([...logs].map(([id, L]) => {
    const gives = { games: 0, total: Object.fromEntries(POSITIONS.map((k) => [k, [0, 0, 0]])) };
    for (const [gameId, , opp] of L.games) {
      const theirs = line(opp, gameId);
      if (!theirs) continue;
      gives.games++;
      for (const k of POSITIONS) theirs[k].forEach((v, c) => { gives.total[k][c] += v; });
    }
    return [id, { gets: { games: own.get(id).games, total: own.get(id).total }, gives }];
  }));
}

// The same "gives up" figures as they stood before each listed game (2 Jan 2027, By position day page).
// listed: [{ id, start, awayId, homeId }] → Map game id → { away, home }, each what that team gave up before then:
// { n: games, PG: [[average × 100, rank] for pts, reb, ast], … }, rank 1 = gives up the most; null with no games yet; and league, the same averages over all teams.
export function positionsBefore(logs, listed) {
  const own = new Map([...logs].map(([id, L]) => [id, startingPositions(L.players, L.games.map((_, i) => i), L.lineups, L.games.map((g) => g[0]))]));
  const played = [...logs].flatMap(([id, L]) => L.games.map(([, start, opp], i) => ({ start, def: opp, line: own.get(id).each.get(i) })))
    .filter((x) => x.line && logs.has(x.def)).sort((a, b) => a.start.localeCompare(b.start));
  const sum = new Map([...logs.keys()].map((id) => [id, { n: 0, total: Object.fromEntries(POSITIONS.map((k) => [k, [0, 0, 0]])) }]));
  const out = new Map();
  let i = 0;
  for (const g of [...listed].sort((a, b) => a.start.localeCompare(b.start))) {
    for (; i < played.length && played[i].start < g.start; i++) {
      const s = sum.get(played[i].def);
      s.n++;
      for (const k of POSITIONS) played[i].line[k].forEach((v, c) => { s.total[k][c] += v; });
    }
    const avg = (s, k, c) => Math.floor((100 * s.total[k][c]) / s.n);
    const teams = [...sum.values()].filter((s) => s.n);
    const side = (id) => {
      const s = sum.get(id);
      if (!s?.n) return null;
      return { n: s.n, ...Object.fromEntries(POSITIONS.map((k) => [k, [0, 1, 2].map((c) => [avg(s, k, c), 1 + teams.filter((x) => avg(x, k, c) > avg(s, k, c)).length])])) };
    };
    const all = teams.reduce((n, x) => n + x.n, 0);
    // league = the average over every team, for comparing a team's figure with (× 100, cut)
    const league = all ? Object.fromEntries(POSITIONS.map((k) => [k, [0, 1, 2].map((c) => Math.floor((100 * teams.reduce((n, x) => n + x.total[k][c], 0)) / all))])) : null;
    out.set(g.id, { away: side(g.awayId), home: side(g.homeId), league });
  }
  return out;
}
