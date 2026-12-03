// Test Claude's formula on a past season downloaded by updater/history.js (3 Dec 2026).
// The same fair test as backtest.js: each game projected from only the earlier games of that season, players
// who had been playing but missed it counted as Out, with the game's betting line. Last season's averages
// come from the season before in history/ (when downloaded).
//   node updater/history-backtest.js 2025-26

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGames } from './build.js';
import { lineOf } from './model.js';
import { score } from './backtest.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Every player's per-game averages in a season ({ gp, min, pts, reb, ast, tpm }), like data/prior/*.json.
export function seasonAverages(games) {
  const tot = {};
  for (const g of games) {
    for (const t of g.teams) {
      for (const p of t.players) {
        if (!p.played) continue;
        const l = lineOf(p.stats);
        const s = (tot[p.id] ??= { gp: 0, min: 0, pts: 0, reb: 0, ast: 0, tpm: 0 });
        s.gp++;
        for (const k of ['min', 'pts', 'reb', 'ast', 'tpm']) s[k] += l[k];
      }
    }
  }
  return Object.fromEntries(Object.entries(tot).map(([id, s]) => [id, {
    gp: s.gp, ...Object.fromEntries(['min', 'pts', 'reb', 'ast', 'tpm'].map((k) => [k, Math.round((s[k] / s.gp) * 10) / 10])),
  }]));
}

export const previousLabel = (label) => {
  const y = Number(label.slice(0, 4)) - 1;
  return `${y}-${String(y + 1).slice(2)}`;
};

// Cases for a past season, in the shape backtest.js `score` expects. `limit` keeps every n-th game for speed.
export function historyCases(label, { every = 1 } = {}) {
  const games = loadGames(path.join(ROOT, 'history', label)).sort((a, b) => a.start.localeCompare(b.start));
  const prevDir = path.join(ROOT, 'history', previousLabel(label));
  const prior = fs.existsSync(prevDir) ? seasonAverages(loadGames(prevDir)) : {};
  const cases = [];
  games.forEach((g, i) => {
    if (i % every) return;
    const prev = games.slice(0, i).filter((x) => x.start < g.start);
    const home = g.teams.find((t) => t.homeAway === 'home');
    const away = g.teams.find((t) => t.homeAway === 'away');
    const before = (id) => prev.filter((x) => x.teams.some((s) => s.id === id));
    if (!before(home.id).length || !before(away.id).length) return;
    const injuries = {};
    for (const side of [home, away]) {
      const playedNow = new Set(side.players.filter((p) => p.played).map((p) => p.id));
      injuries[side.id] = {};
      for (const x of before(side.id)) {
        for (const p of x.teams.find((t) => t.id === side.id).players) {
          if (p.played && !playedNow.has(p.id)) injuries[side.id][p.id] = 'Out';
        }
      }
    }
    cases.push({ g, prev, home, away, line: g.line ?? null, injuries, teamGames: { [home.id]: before(home.id), [away.id]: before(away.id) } });
  });
  return { cases, prior, positions: {}, games };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const label = process.argv[2];
  const every = Number(process.argv[3] ?? 1);
  const data = historyCases(label, { every });
  console.log(`${label}: ${data.games.length} games saved, ${data.cases.length} tested, last season's averages for ${Object.keys(data.prior).length} players`);
  const t0 = Date.now();
  const result = score(data);
  for (const [k, { avg, n }] of Object.entries(result)) console.log(`  ${k.padEnd(32)} ${avg.toFixed(3)}  (${n})`);
  console.log(`(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
