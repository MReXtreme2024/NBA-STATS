// Starting fives together (29 Dec 2026, Nate: "each players averages when playing together this season. So you only
// count the games all starting players started together"): tonight's five starters, over only the team's games
// before tip-off that all five of them started.

// five: player ids; players: a team log's players ({ id: { log: [[game index, starter, min, pts, reb, ast, …]] } });
// before: the indexes of the team's games before tip-off.
// → { games: [indexes], rows: { id: { total: [min, pts, reb, ast] } } }
export function together(five, players, before) {
  const lines = five.map((id) => new Map((players[id]?.log ?? []).map((r) => [r[0], r])));
  const games = before.filter((i) => five.length === 5 && lines.every((m) => m.get(i)?.[1]));
  return {
    games,
    rows: Object.fromEntries(five.map((id, k) => [id, {
      total: [2, 3, 4, 5].map((c) => games.reduce((t, i) => t + lines[k].get(i)[c], 0)),
    }])),
  };
}
