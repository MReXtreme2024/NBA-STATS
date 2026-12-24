// Same-situation formula (24 Dec 2026, Nate: "The average of the player if he is playing at home or away, back to
// back, 1 day rest or two days rest… if he is playing back to back and it's a home game you only use those games.
// Also I want this for the teams"). Whole-number maths; kept apart from Claude's projections.
import { cut } from './calc.js';

// Days off before a game: 0 back-to-back, 1, 2, 3 = three or more; null = the team's first game.
export const restGroup = (rest) => (rest === null || rest === undefined ? null : Math.max(0, Math.min(3, rest)));
const REST_TEXT = ['back-to-back', '1 day rest', '2 days rest', '3+ days rest'];
export const spotText = (spot) => `${spot.home ? 'Home' : 'Away'} · ${spot.rest === null ? 'first game' : REST_TEXT[spot.rest]}`;

// games: the team's games before tip-off, each { i, home, rest }. Keeps only the ones like tonight.
export const matchingGames = (games, spot) => (spot.rest === null ? [] : games.filter((x) => x.home === spot.home && restGroup(x.rest) === spot.rest));

// log rows are [game index, starter, minutes, points, rebounds, assists, …].
const sums = (rows) => rows.reduce((t, r) => [t[0] + r[3], t[1] + r[4], t[2] + r[5]], [0, 0, 0]);
const average = (rows, n) => (n ? { n, avg: sums(rows).map((x) => cut(x, n)) } : { n: 0, avg: null });
// His average over his own games in `games` (games he didn't play don't count).
export function playerSpot(log, games) {
  const ok = new Set(games.map((x) => x.i));
  const rows = (log ?? []).filter((r) => ok.has(r[0]));
  return { ...average(rows, rows.length), rows };
}
// The team's average over `games`: every player's line added up.
export function teamSpot(players, games) {
  const ok = new Set(games.map((x) => x.i));
  return average(Object.values(players).flatMap((p) => p.log ?? []).filter((r) => ok.has(r[0])), games.length);
}
