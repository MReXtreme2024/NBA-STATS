// Saved games -> docs/data/app-data.json. Every team figure is built from player lines
// (never ESPN's team totals), so player shares always add up to 100%.
//   node updater/build.js   rebuild from the saved games without fetching

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAppData, checkGame } from './checks.js';
import { scoreResults } from './results.js';
import { playerRatings, lineOf, teamRatings } from './model.js';
import { learn, updateCalibration, shortfalls } from './calibrate.js';
import { recordSuggestions } from './suggest.js';
import { LADDER_STATS, MIN_LADDER_MINUTES, SAFETY, ladderPicks } from '../docs/ladders.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const STATS = ['pts', 'reb', 'ast', 'tpm', 'blk', 'stl'];

// ESPN's non-standard codes -> NBA codes, for display.
const NBA_CODES = { NY: 'NYK', GS: 'GSW', SA: 'SAS', NO: 'NOP', UTAH: 'UTA', WSH: 'WAS' };
export const nbaCode = (espnCode) => NBA_CODES[espnCode] ?? espnCode;

const zeroTotals = () => Object.fromEntries(STATS.map((s) => [s, 0]));

const whole = (value, what) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new Error(`Unexpected ${what} value "${value}"`);
  return n;
};

// One played player's ESPN stat line -> our six stats. 3PM comes from text like "2-6".
export function lineToStats(stats) {
  return {
    pts: whole(stats.points, 'points'),
    reb: whole(stats.rebounds, 'rebounds'),
    ast: whole(stats.assists, 'assists'),
    tpm: whole(String(stats['threePointFieldGoalsMade-threePointFieldGoalsAttempted']).split('-')[0], '3PM'),
    blk: whole(stats.blocks, 'blocks'),
    stl: whole(stats.steals, 'steals'),
  };
}

const addInto = (target, add) => STATS.forEach((s) => (target[s] += add[s]));

// Black or white text, whichever has more contrast on the colour (WCAG luminance).
export function textColourFor(hex) {
  const channels = [0, 2, 4].map((i) => parseInt(hex.slice(1).slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (lum + 0.05) / 0.05 > 1.05 / (lum + 0.05) ? '#000000' : '#ffffff';
}

const normaliseHex = (c) => `#${String(c).replace(/^#/, '').toLowerCase()}`;

// Calendar date in a time zone, e.g. "2026-10-21".
const dateIn = (iso, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(iso));

// ISO timestamp with the zone's offset, e.g. "2026-10-22T00:04:00+11:00".
export function isoIn(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'longOffset',
    }).formatToParts(date).map((p) => [p.type, p.value]),
  );
  const offset = parts.timeZoneName === 'GMT' ? '+00:00' : parts.timeZoneName.replace('GMT', '');
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
}

// games: trimmed game objects; teams: ESPN's 30-team list; now: the check time.
// upcoming: { usDate, games } not yet played; rosters: { teamId: [playerId] } current rosters.
export function buildAppData(games, teams, config, now, { upcoming = null, rosters = {}, earlier = null } = {}) {
  const byId = new Map(
    teams.map((t) => {
      const code = nbaCode(t.code);
      const colour = normaliseHex(config.colourOverrides?.[code] ?? t.color);
      return [t.id, {
        id: t.id, code, name: t.name, colour, textColour: textColourFor(colour),
        gp: 0, totals: zeroTotals(), allowed: zeroTotals(), games: [], playersById: new Map(), roster: rosters[t.id] ?? null,
      }];
    }),
  );

  const sorted = [...games].sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  for (const game of sorted) {
    for (const side of game.teams) {
      const team = byId.get(side.id);
      if (!team) throw new Error(`Game ${game.id}: unknown team id ${side.id}`);
      const opp = game.teams.find((t) => t !== side);

      // This game's team line, summed from its players.
      const gameTotals = zeroTotals();
      const lines = side.players.map((p) => ({ p, stats: p.played ? lineToStats(p.stats) : null }));
      lines.forEach(({ stats }) => stats && addInto(gameTotals, stats));

      team.gp++;
      addInto(team.totals, gameTotals);
      // What the opponent scored in this game (from its player lines): the team's "allowed" totals.
      for (const p of opp.players) if (p.played) addInto(team.allowed, lineToStats(p.stats));
      team.games.push({
        id: game.id,
        date: dateIn(game.start, config.timeZone),
        opp: nbaCode(opp.code),
        home: side.homeAway === 'home',
        ...gameTotals,
      });

      for (const { p, stats } of lines) {
        let player = team.playersById.get(p.id);
        if (!player) {
          player = { id: p.id, name: p.name, gp: 0, totals: zeroTotals(), teamTotalsInHisGames: zeroTotals(), qGp: 0, qt: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]] };
          team.playersById.set(p.id, player);
        }
        player.name = p.name; // latest spelling wins
        if (stats) {
          player.gp++;
          addInto(player.totals, stats);
          addInto(player.teamTotalsInHisGames, gameTotals);
          // Quarter totals (points, rebounds, assists in Q1–Q4, from the play-by-play; overtime left out).
          if (p.quarters) { player.qGp++; for (let q = 0; q < 4; q++) for (let k = 0; k < 3; k++) player.qt[q][k] += p.quarters[q][k]; }
        }
      }
    }
  }

  const out = [...byId.values()]
    .map(({ playersById, games: teamGames, ...team }) => ({
      ...team,
      games: teamGames.reverse(), // newest first
      players: [...playersById.values()].sort(
        (a, b) => b.totals.pts - a.totals.pts || b.gp - a.gp || a.name.localeCompare(b.name),
      ),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const upcomingGames = (upcoming?.games ?? [])
    .filter((g) => byId.has(g.homeId) && byId.has(g.awayId))
    .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));

  // Games that have started, from config.earlierFrom on (kept all season since 10 Dec 2026, Nate: "Keep
  // everything from 2 December for the rest of the season"): their pre-game projections, plus each player's
  // points, rebounds, assists and 3PM once the game is finished (so the over rates can be checked). Each one's
  // full details go to docs/data/games/<id>.json, opened by the app only when that game is viewed, so
  // app-data.json carries just a line per game for the list and stays small.
  const finished = new Map(games.map((g) => [g.id, g]));
  const earlierGames = (earlier ?? upcoming?.earlier ?? [])
    .filter((g) => g.start >= (config.earlierFrom ?? '') && byId.has(g.homeId) && byId.has(g.awayId))
    .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id))
    .map((g) => {
      const done = finished.get(g.id);
      // the ladder picks saved before tip-off (the ones the Ladder record scores)
      const saved = path.join(ROOT, 'data', 'ladders', config.season, `${g.id}.json`);
      const picks = fs.existsSync(saved)
        ? Object.fromEntries(JSON.parse(fs.readFileSync(saved, 'utf8')).players.map((pl) => [pl.id, pl.picks])) : null;
      if (picks) g = { ...g, savedPicks: picks };
      if (!done) return { ...g, started: true };
      const score = Object.fromEntries(done.teams.map((t) => [t.id, t.score]));
      const actual = Object.fromEntries(done.teams.flatMap((t) => t.players.filter((p) => p.played).map((p) => {
        const l = lineToStats(p.stats);
        return [p.id, [l.pts, l.reb, l.ast, l.tpm]];
      })));
      return { ...g, started: true, final: { score, actual } };
    });

  return {
    season: config.season,
    checked: isoIn(now, config.timeZone),
    upcoming: { usDate: upcoming?.usDate ?? null, games: upcomingGames, earlier: earlierGames },
    lineupChecks: config.lineupChecks ?? {}, // Nate's lineup check times by Melbourne day (12 Dec 2026)
    teams: out,
  };
}

// Ladder picks (20 Nov 2026): for every upcoming game each run (until tip-off), each player projected 15+
// minutes gets his 90%, 80% and 70% rungs for points, rebounds, assists and 3PM, kept in
// data/ladders/<season>/<gameId>.json; once the game is finished each pick is scored (cleared or not; a
// player who didn't play is left out). Published: the season record per stat and safety level, and the last
// day's games.
export function recordLadders(dir, data, games, now, timeZone) {
  const code = (id) => data.teams.find((t) => t.id === id)?.code ?? '';
  fs.mkdirSync(dir, { recursive: true });
  for (const g of data.upcoming.games) {
    if (!g.claude?.home || new Date(g.start) <= now || !data.calibration?.tpm) continue;
    const players = [g.claude.away, g.claude.home].flatMap((side) => side.players
      .filter((p) => p.min >= MIN_LADDER_MINUTES)
      .map((p) => ({ id: p.id, name: p.name, teamId: side.teamId, picks: ladderPicks(p, data.calibration) })));
    const entry = { gameId: g.id, start: g.start, game: `${code(g.awayId)} @ ${code(g.homeId)}`, made: now.toISOString(), players };
    fs.writeFileSync(path.join(dir, `${g.id}.json`), JSON.stringify(entry) + '\n');
  }
  const byId = new Map(games.map((g) => [g.id, g]));
  const blank = () => Object.fromEntries(LADDER_STATS.map((s) => [s, Object.fromEntries(SAFETY.map((lv) => [lv, { picks: 0, hits: 0 }]))]));
  const season = blank();
  const days = new Map();
  for (const entry of loadGames(dir)) {
    const g = byId.get(entry.gameId);
    if (!g) continue;
    const day = dateIn(g.start, timeZone);
    if (!days.has(day)) days.set(day, { games: 0, record: blank() });
    const d = days.get(day);
    d.games++;
    const actual = new Map(g.teams.flatMap((t) => t.players.filter((p) => p.played).map((p) => [p.id, lineOf(p.stats)])));
    for (const pl of entry.players) {
      const a = actual.get(pl.id);
      if (!a) continue; // didn't play
      for (const s of LADDER_STATS) for (const lv of SAFETY) {
        const pick = pl.picks[s]?.[lv];
        if (!pick) continue;
        for (const rec of [season, d.record]) { rec[s][lv].picks++; if (a[s] >= pick.n) rec[s][lv].hits++; }
      }
    }
  }
  const lastDate = [...days.keys()].sort().at(-1) ?? null;
  return { season, games: [...days.values()].reduce((t, d) => t + d.games, 0), lastDate, lastDay: lastDate ? days.get(lastDate) : null };
}

// More stats (10 Dec 2026, Nate: "I want more stats": player form, player splits, team stats, projection record).
// One file per team, docs/data/logs/<teamId>.json, opened by the app with a game or player page:
//   games: [gameId, start, oppId, home 1/0, score, oppScore] for each finished game, oldest first
//   players: { id: { name, log: [game index, starter 1/0, minutes, pts, reb, ast, tpm] (games he played),
//              proj: [gameId, stat, Claude's pre-game projection, result, Sportsbet's main line or null] } }
// Projections are the saved pre-game ones where there is one, otherwise a replay from earlier games (the same
// records the over rates use). Season-so-far team ratings (pace, offence, defence, net, league ranks) go in app-data.
export function writeTeamLogs(dir, games, data, season) {
  const sorted = [...games].sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  const logs = new Map(data.teams.map((t) => [t.id, { games: [], players: {} }]));
  const where = new Map(); // `${gameId}:${playerId}` -> team id
  for (const g of sorted) {
    for (const side of g.teams) {
      const L = logs.get(side.id);
      if (!L) continue;
      const opp = g.teams.find((t) => t !== side);
      const gi = L.games.push([g.id, g.start, opp.id, side.homeAway === 'home' ? 1 : 0, side.score, opp.score]) - 1;
      for (const p of side.players) {
        where.set(`${g.id}:${p.id}`, side.id);
        if (!p.played) continue;
        const l = lineToStats(p.stats);
        const pl = (L.players[p.id] ??= { name: p.name, log: [], proj: [] });
        pl.name = p.name;
        pl.log.push([gi, p.starter ? 1 : 0, Number.parseInt(p.stats.minutes, 10) || 0, l.pts, l.reb, l.ast, l.tpm]);
      }
    }
  }
  const resultsFile = path.join(ROOT, 'data', 'calibration', `${season}-results.json`);
  const results = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')) : {};
  const oddsDir = path.join(ROOT, 'data', 'odds', season);
  for (const [gameId, entry] of Object.entries(results)) {
    const oddsFile = path.join(oddsDir, `${gameId}.json`);
    const props = fs.existsSync(oddsFile) ? JSON.parse(fs.readFileSync(oddsFile, 'utf8')).props ?? {} : {};
    for (const r of entry.records ?? []) {
      const pl = logs.get(where.get(`${gameId}:${r.id}`))?.players[r.id];
      if (!pl) continue;
      pl.proj.push([gameId, r.stat, Math.round(r.mu * 10) / 10, r.x, props[r.id]?.[r.stat]?.line ?? null]);
    }
  }
  fs.mkdirSync(dir, { recursive: true });
  for (const [id, L] of logs) {
    const f = path.join(dir, `${id}.json`);
    const text = JSON.stringify(L) + '\n';
    if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== text) fs.writeFileSync(f, text);
  }
  // season-so-far team ratings with league ranks (1 = best: highest offence, lowest defence, highest net, fastest pace)
  const tr = teamRatings(games);
  const rows = data.teams.map((t) => { const r = tr.team(t.id).raw; return r ? { t, pace: r.pace, off: r.ortg, def: r.drtg, net: r.ortg - r.drtg } : null; }).filter(Boolean);
  const rank = (key, high) => { const s = [...rows].sort((a, b) => (high ? b[key] - a[key] : a[key] - b[key])); return (row) => s.indexOf(row) + 1; };
  const rk = { pace: rank('pace', true), off: rank('off', true), def: rank('def', false), net: rank('net', true) };
  const r1 = (x) => Math.round(x * 10) / 10;
  for (const row of rows) {
    row.t.ratings = Object.fromEntries(['pace', 'off', 'def', 'net'].map((k) => [k, [r1(row[k]), rk[k](row)]]));
  }
}

export function loadGames(gamesDir) {
  if (!fs.existsSync(gamesDir)) return [];
  return fs.readdirSync(gamesDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(gamesDir, f), 'utf8')));
}

// Earlier games are kept all season, so each one's full details (projections, Sportsbet lines, results) go to
// games/<id>.json beside app-data.json, which keeps only what the Games list shows; the app opens a game's
// file when that game is viewed. Files are rewritten only when they change; ones no longer listed are removed.
function splitEarlier(data, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const keep = new Set();
  for (const g of data.upcoming.earlier) {
    const f = path.join(dir, `${g.id}.json`);
    const text = JSON.stringify(g) + '\n';
    keep.add(`${g.id}.json`);
    if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== text) fs.writeFileSync(f, text);
  }
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.json') && !keep.has(f)) fs.unlinkSync(path.join(dir, f));
  const summary = ({ id, start, homeId, awayId, final }) => ({
    id, start, homeId, awayId, started: true, ...(final ? { final: { score: final.score } } : {}), split: true,
  });
  return { ...data, upcoming: { ...data.upcoming, earlier: data.upcoming.earlier.map(summary) } };
}

// Rebuild app-data.json from everything saved, after the checks pass; returns the built data.
export function build(now = new Date()) {
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  const teams = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'teams.json'), 'utf8'));
  const games = loadGames(path.join(ROOT, 'data', 'games', config.season));
  games.forEach(checkGame);
  const readOptional = (name) => {
    const f = path.join(ROOT, 'data', name);
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : undefined;
  };
  // every game that has started this season (update.js archives them), not just upcoming.json's last 48 hours
  const archive = path.join(ROOT, 'data', 'earlier', config.season);
  const earlier = fs.existsSync(archive)
    ? fs.readdirSync(archive).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(archive, f), 'utf8')))
    : null;
  const data = buildAppData(games, teams, config, now, {
    upcoming: readOptional('upcoming.json'), rosters: readOptional('rosters.json'), earlier,
  });
  // Players' on-court ratings for the Player page (the same ones Claude's formula uses).
  const pr = playerRatings(games);
  for (const t of data.teams) for (const p of t.players) if (pr[p.id]) p.rating = pr[p.id];
  const snapshots = loadGames(path.join(ROOT, 'data', 'projections', config.season));
  data.results = scoreResults(snapshots, games, config.timeZone);

  // Ladders: re-learn the chances from every result so far (a history is kept to show the learning),
  // and publish the last two weeks of players' points, rebounds and assists so the phone can settle slips.
  const { calibration, overRates, added } = updateCalibration(path.join(ROOT, 'data'), config.season, games, snapshots, {
    prior: readOptional(path.join('prior', `${config.priorSeason}.json`)) ?? {},
    positions: readOptional('positions.json') ?? {},
    lines: readOptional('backtest-lines.json') ?? {},
  });
  const historyFile = path.join(ROOT, 'data', 'calibration', `${config.season}-history.json`);
  const history = fs.existsSync(historyFile) ? JSON.parse(fs.readFileSync(historyFile, 'utf8')) : [];
  if (added || !history.length) {
    const summary = (c) => (c ? { n: c.n, lean: c.bias, spread: c.k } : null);
    const date = dateIn(now.toISOString(), config.timeZone);
    if (history.at(-1)?.date === date) history.pop(); // one row a night: the latest run wins
    history.push({ date, games: calibration.games, pts: summary(calibration.pts), reb: summary(calibration.reb), ast: summary(calibration.ast), tpm: summary(calibration.tpm) });
    fs.writeFileSync(historyFile, JSON.stringify(history, null, 1) + '\n');
  }
  data.calibration = { ...calibration, history: history.slice(-30) };
  // How often each player has gone over his projection, and over 90% … 50% of it, in every finished game.
  data.overRates = overRates;
  writeTeamLogs(path.join(ROOT, 'docs', 'data', 'logs'), games, data, config.season);
  data.ladderRecord = recordLadders(path.join(ROOT, 'data', 'ladders', config.season), data, games, now, config.timeZone);
  // Suggested player props (10 Dec 2026): saved before tip-off, scored once finished. A game that started before
  // it was ever saved gets the calibration learned only from earlier days' results.
  const store = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'calibration', `${config.season}-results.json`), 'utf8'));
  const calByDay = new Map();
  const calFor = (g) => {
    if (new Date(g.start) > now) return data.calibration;
    const day = g.start.slice(0, 10);
    if (!calByDay.has(day)) calByDay.set(day, learn(Object.values(store).filter((e) => e.start.slice(0, 10) < day).flatMap((e) => e.records)));
    return calByDay.get(day);
  };
  // How far each player falls short of his projection when he goes under (11 Dec 2026, Nate's request).
  data.shortfall = shortfalls(store, snapshots, data.teams);
  recordPregame(path.join(ROOT, 'data', 'pregame', config.season), data, now, store, snapshots, calFor, games);
  data.suggestRecord = recordSuggestions(path.join(ROOT, 'data', 'suggest', config.season), data, games, now, config.timeZone, calFor);
  const file = path.join(ROOT, 'docs', 'data', 'app-data.json');
  const previous = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  checkAppData(data, previous);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(splitEarlier(data, path.join(path.dirname(file), 'games'))) + '\n');
  return data;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const data = build();
  console.log(`Built app-data.json: ${data.teams.length} teams, checked ${data.checked}`);
}

// Frozen at tip-off (13 Dec 2026, Nate: "Yes freeze them and rebuild the earlier games"): each game's safe numbers
// and Claude % depend on the players' shortfall records and the calibration, which change after every finished game.
// Until tip-off every run saves the game's players' records and the calibration in data/pregame/<season>/<id>.json;
// the app uses the saved copy (g.frozen) instead of today's figures, so finished games keep what they showed before
// the game. A started game with no saved copy is rebuilt once from the games that finished before it (results from
// games that started at least 3 hours earlier) and the calibration learned from earlier days, marked `rebuilt`.
const PREGAME_RESULT_LAG_MS = 3 * 3600 * 1000;
// Each team's season-so-far figures for the Team averages box and Team stats card (gp, totals, allowed, ratings
// with league ranks), from the games before a cut-off (rebuilt games) or as built now (upcoming games).
export function teamFigures(games, teamIds) {
  const out = Object.fromEntries(teamIds.map((id) => [id, { gp: 0, totals: zeroTotals(), allowed: zeroTotals() }]));
  for (const g of games) {
    for (const side of g.teams) {
      const t = out[side.id];
      if (!t) continue;
      const opp = g.teams.find((x) => x !== side);
      t.gp++;
      for (const p of side.players) if (p.played) addInto(t.totals, lineToStats(p.stats));
      for (const p of opp.players) if (p.played) addInto(t.allowed, lineToStats(p.stats));
    }
  }
  const tr = teamRatings(games);
  const rows = teamIds.map((id) => { const r = tr.team(id).raw; return r ? { id, pace: r.pace, off: r.ortg, def: r.drtg, net: r.ortg - r.drtg } : null; }).filter(Boolean);
  const rank = (key, high) => { const s2 = [...rows].sort((a, b) => (high ? b[key] - a[key] : a[key] - b[key])); return (row) => s2.indexOf(row) + 1; };
  const rk = { pace: rank('pace', true), off: rank('off', true), def: rank('def', false), net: rank('net', true) };
  for (const row of rows) out[row.id].ratings = Object.fromEntries(['pace', 'off', 'def', 'net'].map((k) => [k, [Math.round(row[k] * 10) / 10, rk[k](row)]]));
  return out;
}
export function recordPregame(dir, data, now, store, snapshots, calFor, games) {
  const allIds = data.teams.map((t) => t.id);
  const liveTeams = (g) => Object.fromEntries([g.homeId, g.awayId].map((id) => {
    const t = data.teams.find((x) => x.id === id);
    return [id, { gp: t.gp, totals: t.totals, allowed: t.allowed, ...(t.ratings ? { ratings: t.ratings } : {}) }];
  }));
  fs.mkdirSync(dir, { recursive: true });
  const pick = (cal) => cal && Object.fromEntries(['pts', 'reb', 'ast'].map((k) => [k, cal[k]]));
  const shortFor = (rows, g) => {
    const ids = new Set([...(g.claude.home?.players ?? []), ...(g.claude.away?.players ?? [])].map((p) => p.id));
    return Object.fromEntries(rows.filter((r) => ids.has(r.id)).map((r) => [r.id, [r.pts[1], r.reb[1], r.ast[1], r.g]]));
  };
  for (const g of [...data.upcoming.games, ...data.upcoming.earlier]) {
    if (!g.claude?.home) continue;
    const file = path.join(dir, `${g.id}.json`);
    const started = new Date(g.start) <= now;
    if (!started) {
      fs.writeFileSync(file, JSON.stringify({ gameId: g.id, start: g.start, made: now.toISOString(), short: shortFor(data.shortfall, g), cal: pick(data.calibration), teams: liveTeams(g) }) + '\n');
    } else if (!fs.existsSync(file)) {
      const cut = new Date(g.start).getTime() - PREGAME_RESULT_LAG_MS;
      const earlier = Object.fromEntries(Object.entries(store).filter(([, e]) => new Date(e.start).getTime() <= cut));
      const cal = pick(calFor(g));
      if (!cal?.pts) continue;
      const all = teamFigures(games.filter((x) => new Date(x.start).getTime() <= cut), allIds);
      const teams = { [g.homeId]: all[g.homeId], [g.awayId]: all[g.awayId] };
      fs.writeFileSync(file, JSON.stringify({ gameId: g.id, start: g.start, made: now.toISOString(), rebuilt: true, short: shortFor(shortfalls(earlier, snapshots, data.teams), g), cal, teams }) + '\n');
    }
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      g.frozen = { short: saved.short, cal: saved.cal, ...(saved.teams ? { teams: saved.teams } : {}), ...(saved.rebuilt ? { rebuilt: true } : {}) };
    }
  }
}
