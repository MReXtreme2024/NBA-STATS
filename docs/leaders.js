// Team leader tags on player cards (26 Dec 2026, Nate: "the player that has scored the most this season. If it's a
// bench player then it doesn't count. If it's a tie then both players should have the tag but with the word tie").
const STATS = ['pts', 'reb', 'ast'];

// players: one team's players in this game (only its starters are compared); logs: playerId → his log rows for this
// team before tip-off ([game index, starter, minutes, points, rebounds, assists, …]); teamGp: the team's games so far.
// → { total: { pts: [ids], … }, avg: { pts: [ids], … } }; more than one id = a tie.
// For the averages a player needs 5 games for the team (half its games early in the season).
export function teamLeaders(players, logs, teamGp) {
  const need = Math.min(5, Math.max(1, Math.ceil(teamGp / 2)));
  const out = { total: {}, avg: {} };
  const starters = players.filter((p) => p.starter);
  STATS.forEach((s, k) => {
    const rows = starters.map((p) => { const log = logs[p.id] ?? []; return { id: p.id, n: log.length, total: log.reduce((t, r) => t + r[3 + k], 0) }; })
      .filter((x) => x.total > 0);
    const most = Math.max(0, ...rows.map((x) => x.total));
    out.total[s] = rows.filter((x) => x.total === most).map((x) => x.id);
    // whole numbers: a.total ÷ a.n against b.total ÷ b.n, cross-multiplied
    const enough = rows.filter((x) => x.n >= need);
    out.avg[s] = enough.filter((a) => enough.every((b) => a.total * b.n >= b.total * a.n)).map((a) => a.id);
  });
  return out;
}
