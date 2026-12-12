// Daily roster check (12 Dec 2026, Nate: "everyday please make sure to check and make sure that the teams list is
// correct because we are entering the trade period"). Reads every team's roster from ESPN now and compares it with
// the rosters the app is using (data/rosters.json, saved by each update run, and docs/data/app-data.json teams[].roster).
// Reports: players who moved (and between which teams), arrivals and departures, anyone listed on two teams,
// roster sizes outside 13–19 (15 standard + 3 two-way, plus hardship signings), arrivals with no game for their new team yet (Claude's formula only projects players
// who have played for the team), and whether the saved rosters are out of date (then an update run refreshes them).
// Read-only: changes nothing. Run with: node updater/roster-check.js
import { MODEL } from '../docs/claude.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchJson, getTeams } from './espn.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEAMS_URL = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams';
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const saved = read('data/rosters.json');
const app = read('docs/data/app-data.json');
const code = (id) => app.teams.find((t) => t.id === id)?.code ?? id;
const appRoster = Object.fromEntries(app.teams.map((t) => [t.id, t.roster ?? []]));
const playedFor = (teamId, pid) => (app.teams.find((t) => t.id === teamId)?.players ?? []).some((p) => p.id === pid && p.gp > 0);

const teams = await getTeams();
const live = {};
const names = {};
for (const t of teams) {
  const data = await fetchJson(`${TEAMS_URL}/${t.id}/roster`);
  live[t.id] = (data.athletes ?? []).map((a) => { names[a.id] = a.displayName ?? a.fullName ?? a.id; return a.id; });
  await sleep(500);
}
const nameOf = (id) => names[id] ?? app.teams.flatMap((t) => t.players ?? []).find((p) => p.id === id)?.name ?? id;

const lines = [];
if (teams.length !== 30) lines.push(`PROBLEM: ESPN lists ${teams.length} teams, not 30.`);
const where = {};
for (const [tid, ids] of Object.entries(live)) for (const id of ids) (where[id] ??= []).push(tid);
for (const [id, tids] of Object.entries(where)) if (tids.length > 1) lines.push(`PROBLEM: ${nameOf(id)} is on ${tids.map(code).join(' and ')}.`);
for (const [tid, ids] of Object.entries(live)) if (ids.length < 13 || ids.length > 19) lines.push(`Note: ${code(tid)} has ${ids.length} players on ESPN's roster.`);

const savedTeam = {};
for (const [tid, ids] of Object.entries(saved)) for (const id of ids) savedTeam[id] = tid;
const moves = [];
const arrivals = [];
const departures = [];
for (const [tid, ids] of Object.entries(live)) {
  for (const id of ids) {
    const from = savedTeam[id];
    if (from && from !== tid) moves.push(`${nameOf(id)}: ${code(from)} → ${code(tid)}`);
    else if (!from) arrivals.push(`${nameOf(id)} joined ${code(tid)}`);
  }
}
for (const [id, tid] of Object.entries(savedTeam)) if (!where[id]) departures.push(`${nameOf(id)} left ${code(tid)} (no NBA roster now)`);
const stale = Object.keys(live).some((tid) => [...(saved[tid] ?? [])].sort().join() !== [...live[tid]].sort().join());
const appStale = Object.keys(live).some((tid) => [...(appRoster[tid] ?? [])].sort().join() !== [...live[tid]].sort().join());

// Players new to a team: Claude's formula leaves them out until they have MODEL.tradedMinGames (3) games for it.
const noGames = [];
for (const [tid, ids] of Object.entries(live)) {
  for (const id of ids) {
    const gp = app.teams.find((t) => t.id === tid)?.players?.find((p) => p.id === id)?.gp ?? 0;
    if (gp >= (MODEL.tradedMinGames ?? 1)) continue;
    const before = app.teams.find((t) => t.id !== tid && (t.players ?? []).some((p) => p.id === id && p.gp > 0));
    if (before) noGames.push(`${nameOf(id)} (${code(tid)}, ${gp} of ${MODEL.tradedMinGames} games; played for ${before.code} this season)`);
  }
}

console.log(`Roster check ${new Date().toISOString().slice(0, 16)}Z: ${teams.length} teams, ${Object.values(live).flat().length} players on ESPN's rosters.`);
console.log(stale ? 'Saved rosters (data/rosters.json) differ from ESPN now: an update run will refresh them.' : 'Saved rosters match ESPN.');
console.log(appStale ? 'The live app\'s rosters differ from ESPN now.' : 'The live app\'s rosters match ESPN.');
for (const [title, list] of [['Moved since the last update', moves], ['Joined', arrivals], ['Left', departures], ['New to his team, not projected until he has 3 games for it', noGames]]) {
  if (list.length) console.log(`${title}:\n  ${list.join('\n  ')}`);
}
if (lines.length) console.log(lines.join('\n'));
if (!stale && !lines.length && !noGames.length) console.log('All teams look correct.');
