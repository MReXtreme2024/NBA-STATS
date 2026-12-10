// Saved games -> docs/data/app-data.json. Every team figure is built from player lines
// (never ESPN's team totals), so player shares always add up to 100%.
//   node updater/build.js   rebuild from the saved games without fetching

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAppData, checkGame } from './checks.js';
import { scoreResults } from './results.js';
import { playerRatings, lineOf } from './model.js';
import { updateCalibration } from './calibrate.js';
import { LADDER_STATS, MIN_LADDER_MINUTES, SAFETY, ladderPicks } from '../docs/ladders.js';
import { safeMulti, multiResult } from '../docs/multi.js';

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

// Safe same game multis (10 Dec 2026, Nate: "make each one of those games a safe same game multi"): picked from
// Sportsbet's saved ladders (docs/multi.js) for every confirmed-lineup game until tip-off and saved in
// data/multis/<season>/<id>.json; an earlier game without a saved one is picked once (marked `after`, picked after
// tip-off with the calibration of that day) and kept. Each game gets `multi` (with `result` once final), and the
// record (won / lost / void, $1 a multi at the legs' prices multiplied) is returned for app-data.
export function recordMultis(dir, data, now, timeZone) {
  fs.mkdirSync(dir, { recursive: true });
  const file = (id) => path.join(dir, `${id}.json`);
  const read = (id) => (fs.existsSync(file(id)) ? JSON.parse(fs.readFileSync(file(id), 'utf8')) : null);
  const save = (id, m) => fs.writeFileSync(file(id), JSON.stringify(m) + '\n');
  for (const g of data.upcoming.games) {
    if (!g.lineup?.confirmed || new Date(g.start) <= now) continue;
    const m = safeMulti(g, data.calibration);
    if (m) { save(g.id, { ...m, made: now.toISOString() }); g.multi = m; }
  }
  const blank = () => ({ multis: 0, won: 0, lost: 0, void: 0, returned: 0, said: 0 });
  const season = blank();
  const days = new Map();
  for (const g of data.upcoming.earlier) {
    let m = read(g.id);
    if (!m) {
      const picked = safeMulti(g, data.calibration);
      if (!picked) continue;
      m = { ...picked, made: now.toISOString(), after: true };
      save(g.id, m);
    }
    const result = multiResult(m, g.final?.actual);
    g.multi = result ? { ...m, result } : m;
    if (!result) continue;
    const day = dateIn(g.start, timeZone);
    if (!days.has(day)) days.set(day, blank());
    for (const r of [season, days.get(day)]) {
      if (result === 'V') { r.void++; continue; }
      r.multis++; r.said += m.chance;
      if (result === 'W') { r.won++; r.returned += m.price; } else r.lost++;
    }
  }
  const tidy = (r) => ({ ...r, returned: Math.round(r.returned * 100) / 100, said: r.multis ? Math.round((1000 * r.said) / r.multis) / 1000 : null });
  const lastDate = [...days.keys()].sort().at(-1) ?? null;
  return { season: tidy(season), lastDate, lastDay: lastDate ? tidy(days.get(lastDate)) : null };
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
  const summary = ({ id, start, homeId, awayId, final, multi }) => ({
    id, start, homeId, awayId, started: true, ...(final ? { final: { score: final.score } } : {}),
    ...(multi?.result ? { multiResult: multi.result } : {}), split: true,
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
  data.multiRecord = recordMultis(path.join(ROOT, 'data', 'multis', config.season), data, now, config.timeZone);
  data.ladderRecord = recordLadders(path.join(ROOT, 'data', 'ladders', config.season), data, games, now, config.timeZone);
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
