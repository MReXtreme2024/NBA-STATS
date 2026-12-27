// Who is on when someone sits (27 Dec 2026, Nate: "When Player A is on is Player B generally on the bench"; he
// approved adding it). When a regular is missing, the teammates who usually play while he is off the court get a
// little more of his minutes, and those who usually play alongside him a little less. The step itself is in
// docs/claude.js (allocate, MODEL.coverShare); this works out what it needs from each saved game's `fives`.

const RECENT = 10; // a regular = 15+ minutes a game who played in the team's last 10 games
const HALF = 0.8; // each older of those games counts this much of the next newer one
const SHARED = 30; // patterns come from the last 30 games the missing player played in
const pair = (a, b) => (a < b ? `${a} ${b}` : `${b} ${a}`);
const round = (x) => Math.round(x * 100) / 100;

// One team's saved `fives` ("id id id id id seconds;…") -> minutes on court per player and per pair, or null.
function onCourtTogether(fives) {
  if (!fives) return null;
  const min = new Map();
  const both = new Map();
  for (const row of fives.split(';')) {
    const ids = row.split(' ');
    const m = Number(ids.pop()) / 60;
    ids.forEach((a, i) => {
      min.set(a, (min.get(a) ?? 0) + m);
      for (const b of ids.slice(i + 1)) both.set(pair(a, b), (both.get(pair(a, b)) ?? 0) + m);
    });
  }
  return { min, both };
}

// games: the team's earlier games, newest first. Returns one entry per regular:
//   { id, min (his average), here (how much of the recent games he played in, 0–1),
//     change: { teammateId: his minutes over a full game at the rate he plays while the regular is off − his usual minutes } }
export function coverage(games, teamId) {
  const G = games.map((g) => onCourtTogether(g.teams.find((s) => s.id === teamId)?.fives)).filter(Boolean);
  const recent = G.slice(0, RECENT);
  const wSum = recent.reduce((t, _, i) => t + HALF ** i, 0);
  const res = [];
  for (const id of new Set(recent.flatMap((g) => [...g.min.keys()]))) {
    const his = G.filter((g) => g.min.has(id));
    const min = his.reduce((t, g) => t + g.min.get(id), 0) / his.length;
    const here = recent.reduce((t, g, i) => t + (g.min.has(id) ? HALF ** i : 0), 0) / wSum;
    if (min < 15 || here <= 0.05) continue;
    const change = {};
    const last = his.slice(0, SHARED);
    for (const mate of new Set(last.flatMap((g) => [...g.min.keys()]))) {
      if (mate === id) continue;
      const shared = last.filter((g) => g.min.has(mate));
      const off = shared.reduce((t, g) => t + 48 - g.min.get(id), 0);
      const without = shared.reduce((t, g) => t + g.min.get(mate) - (g.both.get(pair(id, mate)) ?? 0), 0);
      const usual = shared.reduce((t, g) => t + g.min.get(mate), 0) / shared.length;
      change[mate] = round((48 * without) / Math.max(off, 1) - usual);
    }
    res.push({ id, min: round(min), here: round(here), change });
  }
  return res;
}
