// Rebuild the over / under records from the start of the season (14 Dec 2026, Nate: "rebuild the over and under
// percentages from the start of the season until now"). Every finished game before 2 Dec (REBUILD_BEFORE) is
// projected again with today's formula, from only the games before its tip-off: the season-before averages, its
// betting line, Sportsbet's lines where saved (bookmaker mix), and that game's real starters as the confirmed lineup
// with everyone who didn't play listed Out (the "confirmed-lineup test"; live, RotoWire's lineup plays this part).
// Games from 2 Dec on already have pre-game projections made with the current formula (re-projected on 10 Dec, or
// live since), so they keep those. Writes data/calibration/<season>-rebuilt.json { gameId: [{ id, stat, mu, x, min }] },
// which build.js uses instead of the saved records when it works out `shortfall` (red / green / % under / % over),
// and saves each of those games to data/earlier/<season>/<id>.json (marked rebuilt) so the app lists them.
//   node updater/rebuild-shortfall.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGames } from './build.js';
import { blendMarket, projectGame, lineOf } from './model.js';
import { loadPriors } from './priors.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const STATS = ['pts', 'reb', 'ast', 'tpm'];
// Games from here on keep their own pre-game projections (re-projected 10 Dec 2026 or made live).
const REBUILD_BEFORE = '2026-12-01T13:00:00Z';
const MIN_MINUTES = 15;

export async function rebuild() {
  const config = read(path.join(ROOT, 'config.json'));
  const season = config.season;
  const positions = read(path.join(DATA, 'positions.json'));
  const linesF = path.join(DATA, 'backtest-lines.json');
  const lines = fs.existsSync(linesF) ? read(linesF) : {};
  const all = loadGames(path.join(DATA, 'games', season)).sort((a, b) => a.start.localeCompare(b.start));
  const out = {};
  let skipped = 0;
  for (const g of all) {
    if (g.start >= REBUILD_BEFORE) continue;
    const before = all.filter((x) => x.start < g.start);
    const home = g.teams.find((t) => t.homeAway === 'home');
    const away = g.teams.find((t) => t.homeAway === 'away');
    const rosters = {}; const lineups = {};
    for (const side of [home, away]) {
      rosters[side.id] = side.players.map((p) => p.id);
      lineups[side.id] = { starters: side.players.filter((p) => p.starter).map((p) => p.id), out: side.players.filter((p) => !p.played).map((p) => p.id) };
    }
    const pids = before.flatMap((x) => x.teams.filter((t) => t.id === home.id || t.id === away.id).flatMap((t) => t.players.filter((p) => p.played).map((p) => p.id)));
    const prior = await loadPriors(DATA, config.priorSeason, [...new Set([...pids, ...rosters[home.id], ...rosters[away.id]])]);
    let claude;
    try {
      claude = projectGame(before, { homeId: home.id, awayId: away.id, start: g.start }, { extras: { line: lines[g.id] ?? null, lineups }, prior, rosters, positions });
    } catch { skipped++; continue; }
    const oddsF = path.join(DATA, 'odds', season, `${g.id}.json`);
    const odds = fs.existsSync(oddsF) ? read(oddsF) : null;
    if (odds) {
      const market = {};
      for (const [id, stats] of Object.entries(odds.props ?? {})) for (const [stat, pr] of Object.entries(stats)) if (pr.books >= (odds.source === 'sportsbet' ? 1 : 2)) (market[id] ??= {})[stat] = pr.line;
      for (const [id, stats] of Object.entries(odds.market ?? {})) Object.assign((market[id] ??= {}), stats);
      blendMarket(claude, market);
    }
    const recs = [];
    for (const side of [home, away]) {
      const ps = claude.home.teamId === side.id ? claude.home : claude.away;
      for (const p of side.players) {
        const m = ps.players.find((x) => x.id === p.id);
        if (!p.played || !m || m.min < MIN_MINUTES) continue;
        const a = lineOf(p.stats);
        for (const s of STATS) if (Number.isFinite(m[s])) recs.push({ id: p.id, stat: s, mu: Math.round(m[s] * 100) / 100, x: a[s], min: Math.round(m.min * 10) / 10 });
      }
    }
    out[g.id] = recs;
    // The game itself, for the Games list and its game page (14 Dec 2026, Nate: "rebuild each of these games… from
    // start until now"), saved like the games update.js archives, marked rebuilt.
    const saved = {
      id: g.id, start: g.start, homeId: home.id, awayId: away.id, claude,
      lineup: { confirmed: true, at: g.start, status: { away: 'confirmed', home: 'confirmed' }, rebuilt: true },
      ...(odds ? { props: odds.props, market: odds.market, ...(odds.sportsbet ? { sportsbet: odds.sportsbet } : {}), ...(odds.source ? { oddsSource: odds.source } : {}) } : {}),
      rebuilt: true,
    };
    fs.writeFileSync(path.join(DATA, 'earlier', season, `${g.id}.json`), JSON.stringify(saved, null, 2) + '\n');
  }
  fs.writeFileSync(path.join(DATA, 'calibration', `${season}-rebuilt.json`), JSON.stringify(out) + '\n');
  return { games: Object.keys(out).length, skipped };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const r = await rebuild();
  console.log('rebuilt', r.games, 'games; skipped', r.skipped);
}
