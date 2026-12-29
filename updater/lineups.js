// Lineups before tip-off (2 Dec 2026, Nate: "check the lineups 15 minutes before the game starts… I don't want
// projections at all for a game until the lineup is confirmed. Can you use rotowire").
//
// Changed 11 Dec 2026 (Nate: "Seeing that you missed 2 11am games can we change confirmed starters to projected
// starters as well. And can you get these 15 minutes before the first game"): 15 minutes before the day's first
// Changed the same day (Nate: "Change the expected lineups to an hour before the first game"): LEAD_MS 60 minutes.
// game, every game's lineup is read from RotoWire, confirmed or expected, and saved to
// data/lineups/<season>/<gameId>.json; update.js then projects each game with it (starters, RotoWire's Out list)
// and the app shows its projections. Each game's lineup is taken once (Nate: "You don't need to recheck every
// 5 mins just get the expected line up"); only a game RotoWire has no lineup for yet is tried again every 5
// minutes until it has one (or starts). Run by .github/workflows/lineups.yml. Exits as soon as something is saved
// (so the workflow can update and publish, then start this again), when no games are left, or after 5 hours
// (GitHub stops a job at 6). Writes changed=… and pending=… to $GITHUB_OUTPUT.
//
// Actual lineups (29 Dec 2026, Nate: "get the actual starting line ups 20 minutes before the game starts. Then can
// you check every 2 minutes if the line up isn't available yet"): on top of the morning read above, each game is
// read again from 20 minutes before its own tip-off, every 2 minutes, until RotoWire has both teams confirmed (or 5
// minutes after the listed tip-off: games really start a little later). A team's lineup is saved, and the game
// projected again, as soon as that team is confirmed.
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
export const LEAD_MS = 60 * 60 * 1000; // every game's lineup an hour before the day's first game (15 min on 11 Dec 2026; an hour from 11 Dec, Nate)
const POLL_MS = 5 * 60 * 1000; // games RotoWire has no lineup for yet: tried again every 5 minutes
export const CONFIRM_LEAD_MS = 20 * 60 * 1000; // the actual lineups: from 20 minutes before each game…
const CONFIRM_POLL_MS = 2 * 60 * 1000; // …every 2 minutes until both teams are confirmed…
export const CONFIRM_UNTIL_MS = 5 * 60 * 1000; // …or 5 minutes after the listed tip-off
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

// A saved lineup in use (confirmed or expected), with when it was saved and when its players last changed.
// Files saved before 11 Dec 2026 were always confirmed and carry only confirmedAt.
export function lineupState(lineup) {
  if (!lineup) return null;
  const at = lineup.at ?? lineup.confirmedAt;
  const status = { away: lineup.away?.status ?? 'confirmed', home: lineup.home?.status ?? 'confirmed' };
  return { at, changedAt: lineup.changedAt ?? at, status, allConfirmed: status.away === 'confirmed' && status.home === 'confirmed' };
}

// The US (New York) date of a tip-off.
const usDate = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso));

// A Melbourne date and clock time ("2026-12-13", "08:15") as a UTC timestamp.
export function melbourneTime(date, hhmm) {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Australia/Melbourne', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const shown = Date.UTC(+parts.year, parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return guess - (shown - guess);
}
const melbDate = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(new Date(ms));

// When lineups are first read: an hour before the first of the day's games (null if none), unless Nate gave a
// time for that Melbourne day in config.json lineupChecks (12 Dec 2026, Nate sends the week's times each Saturday).
export function firstCheck(games, day, checks = config.lineupChecks ?? {}) {
  const starts = games.filter((g) => usDate(g.start) === day).map((g) => Date.parse(g.start));
  if (!starts.length) return null;
  const first = Math.min(...starts);
  const set = checks[melbDate(first)];
  return set ? melbourneTime(melbDate(first), set) : first - LEAD_MS;
}

// When each game next needs its lineup read: [{ g, due, confirm }]. No lineup saved: at the day's first check
// (morning), and from 20 minutes before its tip-off at the latest. Saved but not confirmed for both teams: from 20
// minutes before its tip-off. Both confirmed, or 5 minutes past the listed tip-off: nothing more.
export function lineupsDue(games, now, first, read) {
  const out = [];
  for (const g of games) {
    const tip = Date.parse(g.start);
    if (tip + CONFIRM_UNTIL_MS <= now) continue;
    const state = lineupState(read(g.id));
    if (state?.allConfirmed) continue;
    const near = tip - CONFIRM_LEAD_MS;
    out.push({ g, due: state ? near : Math.min(first ?? near, near), confirm: now >= near });
  }
  return out;
}

// The lineup to save after reading RotoWire (fresh), given the saved one (or null): null when there is nothing new.
// With a saved lineup, only a team going from expected to confirmed is news; a confirmed team is never replaced.
// changedAt moves only when someone's in or out status changes (Sportsbet's lines are fetched again then).
export function nextLineup(saved, fresh) {
  if (!saved) return fresh;
  const isC = (l) => (l.status ?? 'confirmed') === 'confirmed';
  if (!['away', 'home'].some((k) => !isC(saved[k]) && isC(fresh[k]))) return null;
  const next = { ...fresh };
  for (const k of ['away', 'home']) if (isC(saved[k])) next[k] = saved[k];
  const key = (l) => JSON.stringify([[...l.starters].sort(), [...l.out].sort()]);
  const same = ['away', 'home'].every((k) => key(saved[k]) === key(next[k]));
  return { ...next, changedAt: same ? saved.changedAt ?? saved.at : fresh.at };
}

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
    const pending = lineupsDue(upcoming, now, firstCheck(today, upFile.usDate), readLineup);
    const results = resultsDue(today, now, saved, tries);
    if ((!pending.length && !results.length) || changed) return output(changed, pending.length > 0 || results.length > 0);
    const resultsReady = results.filter((r) => r.due <= now);
    if (resultsReady.length) {
      for (const r of resultsReady) tries[r.id] = new Date(now).toISOString();
      fs.writeFileSync(TRIES_FILE, JSON.stringify(tries, null, 1) + '\n');
      log(`results due for ${resultsReady.map((r) => r.id).join(', ')}: updating`);
      return output(true, true);
    }
    const due = Math.min(...pending.map((p) => p.due), ...results.map((r) => r.due));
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
    const ready = pending.filter((p) => p.due <= now);
    for (const { g } of ready) {
      const rw = games.find((x) => x.visit === code(g.awayId) && x.home === code(g.homeId));
      const name = `${code(g.awayId)} @ ${code(g.homeId)}`;
      if (!rw) { log(`${name}: not on RotoWire's page`); continue; }
      const status = (l) => (l.confirmed ? 'confirmed' : l.expected ? 'expected' : null);
      if (!status(rw.away) || !status(rw.homeList) || rw.away.starters.length < 5 || rw.homeList.starters.length < 5) {
        log(`${name}: no lineup on RotoWire yet`);
        continue;
      }
      const side = (l, cands) => ({ status: status(l), ...toLineup(l, cands) });
      const at = new Date().toISOString();
      const lineup = nextLineup(readLineup(g.id), {
        gameId: g.id,
        at,
        changedAt: at,
        confirmed: true, // a lineup is in use (each team's status says confirmed or expected)
        source: 'RotoWire',
        away: side(rw.away, g.claude?.away?.inputs?.candidates ?? []),
        home: side(rw.homeList, g.claude?.home?.inputs?.candidates ?? []),
      });
      if (!lineup) { log(`${name}: not confirmed yet`); continue; }
      fs.mkdirSync(LINEUP_DIR, { recursive: true });
      fs.writeFileSync(path.join(LINEUP_DIR, `${g.id}.json`), JSON.stringify(lineup, null, 1) + '\n');
      log(`${name}: ${code(g.awayId)} ${lineup.away.status}, ${code(g.homeId)} ${lineup.home.status} (out: ${lineup.away.out.length} + ${lineup.home.out.length})`);
      changed = true;
    }
    if (!changed) await sleep(ready.some((p) => p.confirm) ? CONFIRM_POLL_MS : Math.max(1000, Math.min(POLL_MS, ...pending.filter((p) => p.due > now).map((p) => p.due - now))));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`FAILED: ${err.message}`);
    process.exit(1);
  });
}
