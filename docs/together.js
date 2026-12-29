// Starting fives together (29 Dec 2026, Nate: "each players averages when playing together this season. So you only
// count the games all starting players started together"): tonight's five starters, over only the team's games
// before tip-off that all five of them started, each in the same position as tonight (30 Dec 2026, Nate: "only games
// it counts are the games where they played the exact same positions").

// five: player ids; players: a team log's players ({ id: { log: [[game index, starter, min, pts, reb, ast, …]] } });
// before: the indexes of the team's games before tip-off.
// positions(game index): { id: position } for that game's five; tonight: the same for tonight. Left out = any position.
// → { games: [indexes], moved: games all five started but not all in tonight's positions, rows: { id: { total: [min, pts, reb, ast] } } }
export function together(five, players, before, positions, tonight) {
  const lines = five.map((id) => new Map((players[id]?.log ?? []).map((r) => [r[0], r])));
  const all = before.filter((i) => five.length === 5 && lines.every((m) => m.get(i)?.[1]));
  const games = positions ? all.filter((i) => { const at = positions(i); return five.every((id) => at[id] === tonight[id]); }) : all;
  return {
    games,
    moved: all.length - games.length,
    rows: Object.fromEntries(five.map((id, k) => [id, {
      total: [2, 3, 4, 5].map((c) => games.reduce((t, i) => t + lines[k].get(i)[c], 0)),
    }])),
  };
}
