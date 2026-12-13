// One-off (13 Dec 2026, Nate: "what the bet was before tip off for every game"): rebuild each started game's frozen copy
// (data/pregame) from the app as published just before its tip-off (git history): its calibration and players' shortfall
// records (or, before 11 Dec when the app had none, the records saved at that time). Usage: node updater/pregame-history.js
import fs from 'node:fs';
import { execSync } from 'node:child_process';
const R = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
process.chdir(R);
const { loadGames, teamFigures } = await import(`${R}/updater/build.js`);
const { shortfalls } = await import(`${R}/updater/calibrate.js`);
const games = loadGames(`${R}/data/games/2026-27`);
const snapshots = loadGames(`${R}/data/projections/2026-27`);
const app = JSON.parse(fs.readFileSync(`${R}/docs/data/app-data.json`, 'utf8'));
const allIds = app.teams.map((t) => t.id);
const cache = new Map();
const show = (c, f) => { const k = c + f; if (!cache.has(k)) { try { cache.set(k, JSON.parse(execSync(`git show ${c}:${f}`, { maxBuffer: 1 << 30 }).toString())); } catch { cache.set(k, null); } } return cache.get(k); };
const dir = `${R}/data/pregame/2026-27`;
let n = 0; const how = {};
for (const f of fs.readdirSync(`${R}/data/earlier/2026-27`)) {
  const g = JSON.parse(fs.readFileSync(`${R}/data/earlier/2026-27/${f}`, 'utf8'));
  if (!g.claude?.home || g.start < '2026-12-01T13:00') continue;
  const out = `${dir}/${g.id}.json`;
  if (fs.existsSync(out) && !JSON.parse(fs.readFileSync(out, 'utf8')).rebuilt) continue; // saved live before tip-off
  const commit = execSync(`git log -1 --before=${g.start} --format=%H -- docs/data/app-data.json`).toString().trim();
  const then = show(commit, 'docs/data/app-data.json');
  const ids = new Set([...g.claude.home.players, ...g.claude.away.players].map((p) => p.id));
  let rows = then.shortfall; let src = 'app';
  if (!rows) { rows = shortfalls(show(commit, 'data/calibration/2026-27-results.json'), snapshots, app.teams); src = 'store'; }
  const short = Object.fromEntries(rows.filter((r) => ids.has(r.id)).map((r) => [r.id, [r.pts[1], r.reb[1], r.ast[1], r.g]]));
  const cal = Object.fromEntries(['pts', 'reb', 'ast'].map((k) => [k, then.calibration[k]]));
  const committed = execSync(`git log -1 --format=%cI ${commit}`).toString().trim();
  const before = games.filter((x) => new Date(x.start) < new Date(committed) && x.start < g.start);
  const all = teamFigures(before, allIds);
  fs.writeFileSync(out, JSON.stringify({ gameId: g.id, start: g.start, made: new Date().toISOString(), rebuilt: true, from: { commit: commit.slice(0, 7), published: committed, records: src }, short, cal, teams: { [g.homeId]: all[g.homeId], [g.awayId]: all[g.awayId] } }) + '\n');
  n++; how[src] = (how[src] ?? 0) + 1;
}
console.log('rebuilt', n, how);
