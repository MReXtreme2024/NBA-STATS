// Team leader tags on player cards (26 Dec 2026, Nate: "highlighted or tagged that this player is the teams highest
// scorer, rebounder, or assister. I would also like a tag for the team player who averages the most").
const STATS = ['pts', 'reb', 'ast'];

// players: everyone projected for one team tonight; logs: playerId → his log rows for this team before tip-off
// ([game index, starter, minutes, points, rebounds, assists, …]); teamGp: the team's games before tip-off.
// → { proj: { pts: [ids], … }, avg: { pts: [ids], … } }. Ties all count.
// For the averages a player needs 5 games for the team (half its games early in the season).
export function teamLeaders(players, logs, teamGp) {
  const need = Math.min(5, Math.max(1, Math.ceil(teamGp / 2)));
  const out = { proj: {}, avg: {} };
  STATS.forEach((s, k) => {
    const top = Math.max(0, ...players.map((p) => p[s] ?? 0));
    out.proj[s] = top > 0 ? players.filter((p) => p[s] === top).map((p) => p.id) : [];
    const rows = players.map((p) => ({ id: p.id, log: logs[p.id] ?? [] })).filter((x) => x.log.length >= need)
      .map((x) => ({ id: x.id, n: x.log.length, total: x.log.reduce((t, r) => t + r[3 + k], 0) }));
    // whole numbers: a.total ÷ a.n against b.total ÷ b.n, cross-multiplied
    out.avg[s] = rows.filter((a) => a.total > 0 && rows.every((b) => a.total * b.n >= b.total * a.n)).map((a) => a.id);
  });
  return out;
}
