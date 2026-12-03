// Past seasons for testing and improving Claude's formula (3 Dec 2026, Nate: "use all of it and make a better
// model"). Downloads one whole regular season from ESPN (same calls, pauses and trimming as the nightly update)
// into history/<season>/<gameId>.json, each game with its betting line. Resumes where it stopped.
//   node updater/history.js 2026        (ESPN's year: 2026 = the 2025-26 season)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getScoreboard, getSummary, gameExtras, trimGame } from './espn.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const espnYear = Number(process.argv[2]);
if (!espnYear) throw new Error('usage: node updater/history.js <ESPN season year, e.g. 2026>');
const label = `${espnYear - 1}-${String(espnYear).slice(2)}`;
const dir = path.join(ROOT, 'history', label);
fs.mkdirSync(dir, { recursive: true });

const day = (d) => d.toISOString().slice(0, 10);
let saved = 0;
let skipped = 0;
for (let d = new Date(Date.UTC(espnYear - 1, 9, 1)); d <= new Date(Date.UTC(espnYear, 3, 30)); d.setUTCDate(d.getUTCDate() + 1)) {
  const usDate = day(d);
  const events = (await getScoreboard(usDate)).filter((e) => e.season?.year === espnYear && e.season?.type === 2 && e.status?.type?.completed);
  for (const e of events) {
    const file = path.join(dir, `${e.id}.json`);
    if (fs.existsSync(file)) { skipped++; continue; }
    try {
      const summary = await getSummary(e.id);
      const game = trimGame(summary, usDate);
      game.line = gameExtras(summary).line ?? null;
      fs.writeFileSync(file, JSON.stringify(game));
      saved++;
    } catch (err) {
      console.warn(`${usDate} ${e.id}: ${err.message}`);
    }
  }
  if (events.length) console.log(`${usDate}: ${events.length} games (saved ${saved}, already had ${skipped})`);
}
console.log(`Done ${label}: ${saved} new games, ${skipped} already saved, ${fs.readdirSync(dir).length} in ${dir}`);
