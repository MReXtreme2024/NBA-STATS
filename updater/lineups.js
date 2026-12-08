// Confirmed lineups before tip-off (2 Dec 2026, Nate: "check the lineups 15 minutes before the game starts…
// I don't want projections at all for a game until the lineup is confirmed. Can you use rotowire").
//
// Run by .github/workflows/lineups.yml. Waits until 30 minutes before the next of today's games, then reads
// RotoWire every 5 minutes until both teams' lineups are confirmed (or the game starts). A confirmed lineup is
// saved to data/lineups/<season>/<gameId>.json; update.js then re-projects that game with it (confirmed
// starters, RotoWire's Out list) and the app shows its projections. Exits as soon as something is saved (so the
// workflow can update and publish, then start this again), when no games are left, or after 5 hours (GitHub
// stops a job at 6). Writes changed=… and pending=… to $GITHUB_OUTPUT.
//
// Same-day results (8 Dec 2026, Nate: "All of it"): it also waits until 3 hours after each of today's tip-offs
// and, if that game's box score isn't saved yet, exits with changed=true so the workflow runs update.js (which
// saves finished games from the last 3 US dates) and publishes: final scores and ✓/✗ the same afternoon, not
// after the nightly run. A game still not finished is tried again every 20 minutes, until 8 hours after tip-off.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchLineups, toLineup } from './rotowire.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
export const LINEUP_DIR = path.join(ROOT, 'data', 'lineups', config.season);
export const LEAD_MS = 30 * 60 * 1000; // start checking 30 minutes before tip-off (Nate, 2 Dec 2026)
const POLL_MS = 5 * 60 * 1000; // then every 5 minutes until both teams are confirmed
const MAX_RUN_MS = 5 * 3600 * 1000;
export const RESULT_AFTER_MS = 3 * 3600 * 1000; // a game is usually over 2½ hours after tip-off
const RESULT_RETRY_MS = 20 * 60 * 1000;
const RESULT_GIVE_UP_MS = 8 * 3600 * 1000;
const GAMES_DIR = path.join(ROOT, 'data', 'games', config.season);
const TRIES_FILE = path.join(ROOT, 'data', 'results-checks.json'); // { gameId: last try (ISO) }

// When each of today's started-but-unsaved games next needs a results check (ms), or none.
export function resultsDue(games, now, saved, tries) {
  return games.filter((g) => !saved(g.id) && Date.parse(g.start) + RESULT_GIVE_UP_MS > now).map((g) => {
    const first = Date.parse(g.start) + RESULT_AFTER_MS;
    const last = tries[g.id] ? Date.parse(tries[g.id]) : 0;
    return { id: g.id, due: Math.max(first, last + RESULT_RETRY_MS) };
  });
}

export const readLineup = (gameId) => {
  const f = path.join(LINEUP_DIR, `${gameId}.json`);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (msg) => console.log(`${new Date().toISOString().slice(11, 16)}Z ${msg}`);

function output(changed, pending) {
  console.log(`changed=${changed} pending=${pending}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\npending=${pending}\n`);
}

async function main() {
  const began = Date.now();
  const upFile = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'upcoming.json'), 'utf8'));
  const upcoming = upFile.games ?? [];
  const today = [...upcoming, ...(upFile.earlier ?? [])];
  const saved = (id) => fs.existsSync(path.join(GAMES_DIR, `${id}.json`));
  const tries = fs.existsSync(TRIES_FILE) ? JSON.parse(fs.readFileSync(TRIES_FILE, 'utf8')) : {};
  const appData = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'data', 'app-data.json'), 'utf8'));
  const code = (id) => appData.teams.find((t) => t.id === id)?.code;
  let changed = false;
  for (;;) {
    const now = Date.now();
    const pending = upcoming.filter((g) => Date.parse(g.start) > now && !readLineup(g.id)?.confirmed);
    const results = resultsDue(today, now, saved, tries);
    if ((!pending.length && !results.length) || changed) return output(changed, pending.length > 0 || results.length > 0);
    const resultsReady = results.filter((r) => r.due <= now);
    if (resultsReady.length) {
      for (const r of resultsReady) tries[r.id] = new Date(now).toISOString();
      fs.writeFileSync(TRIES_FILE, JSON.stringify(tries, null, 1) + '\n');
      log(`results due for ${resultsReady.map((r) => r.id).join(', ')}: updating`);
      return output(true, true);
    }
    const due = Math.min(...pending.map((g) => Date.parse(g.start) - LEAD_MS), ...results.map((r) => r.due));
    if (due > now) {
      // A job can run 6 hours: wait at most until 5 hours in, then hand over to a fresh run (pending=true).
      // (Never exit straight away when the wait is long: that made the job restart itself every 30 seconds.)
      const until = Math.min(due, began + MAX_RUN_MS);
      log(`waiting until ${new Date(until).toISOString().slice(11, 16)}Z (${until === due ? 'the next lineup or results check' : 'then a fresh run takes over'})`);
      await sleep(until - now);
      if (until < due) return output(false, true);
      continue;
    }
    let games;
    try {
      games = await fetchLineups();
    } catch (err) {
      log(`RotoWire unavailable: ${err.message}`);
      games = [];
    }
    for (const g of pending.filter((x) => Date.parse(x.start) - LEAD_MS <= Date.now())) {
      const rw = games.find((x) => x.visit === code(g.awayId) && x.home === code(g.homeId));
      if (!rw) { log(`${code(g.awayId)} @ ${code(g.homeId)}: not on RotoWire's page`); continue; }
      if (!rw.away.confirmed || !rw.homeList.confirmed) { log(`${code(g.awayId)} @ ${code(g.homeId)}: lineups not confirmed yet`); continue; }
      const lineup = {
        gameId: g.id,
        confirmedAt: new Date().toISOString(),
        confirmed: true,
        source: 'RotoWire',
        away: toLineup(rw.away, g.claude?.away?.inputs?.candidates ?? []),
        home: toLineup(rw.homeList, g.claude?.home?.inputs?.candidates ?? []),
      };
      fs.mkdirSync(LINEUP_DIR, { recursive: true });
      fs.writeFileSync(path.join(LINEUP_DIR, `${g.id}.json`), JSON.stringify(lineup, null, 1) + '\n');
      log(`${code(g.awayId)} @ ${code(g.homeId)}: confirmed (out: ${lineup.away.out.length} + ${lineup.home.out.length})`);
      changed = true;
    }
    if (!changed) await sleep(POLL_MS);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`FAILED: ${err.message}`);
    process.exit(1);
  });
}
