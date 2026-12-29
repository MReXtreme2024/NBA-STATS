// Nightly entry point.
//   node updater/update.js                    last 3 US dates (first run backfills from season start)
//   node updater/update.js --from 2026-11-01  re-check every US date from then until today

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getTeams, getScoreboard, getSummary, getRoster, gameExtras, isCountedGame, isUpcomingGame, trimGame, trimUpcoming,
} from './espn.js';
import { checkGame } from './checks.js';
import { build, buildAppData, loadGames } from './build.js';
import { MODEL, blendMarket, projectGame } from './model.js';
import { loadPriors } from './priors.js';
import { readLineup, lineupState } from './lineups.js';
import { snapshot } from './results.js';
import { fetchEventProps, findEvent, hasKey, listEvents, marketMedians, sportsbetLadders, summarise, summariseLadders } from './odds.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const DATA_DIR = path.join(ROOT, 'data');
const GAMES_DIR = path.join(DATA_DIR, 'games', config.season);

const LOOK_BACK_DAYS = 3; // nightly window of US dates
const REFETCH_DAYS = 2; // saved games this recent are re-fetched for stat corrections

// Plain-date helpers on "YYYY-MM-DD" strings.
const addDays = (d, n) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const todayIn = (timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

function parseArgs(argv) {
  const i = argv.indexOf('--from');
  if (i === -1) return {};
  const from = argv[i + 1];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? '')) throw new Error('Use --from YYYY-MM-DD');
  return { from };
}

// Write only when the content changed, so unchanged games don't show up as edits.
function writeJson(file, value) {
  const text = JSON.stringify(value, null, 2) + '\n';
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return true;
}

async function main() {
  const { from } = parseArgs(process.argv.slice(2));
  const today = todayIn('America/New_York');
  fs.mkdirSync(GAMES_DIR, { recursive: true });
  const firstRun = fs.readdirSync(GAMES_DIR).filter((f) => f.endsWith('.json')).length === 0;

  let start = from ?? (firstRun ? config.seasonStart : addDays(today, -(LOOK_BACK_DAYS - 1)));
  let end = today;
  if (start < config.seasonStart) start = config.seasonStart;
  if (end > config.seasonEnd) end = config.seasonEnd;
  const refetchFrom = from ?? addDays(today, -REFETCH_DAYS);

  console.log(`Teams list`);
  const teams = await getTeams();
  writeJson(path.join(DATA_DIR, 'teams.json'), teams);

  let saved = 0;
  let unchanged = 0;
  let upcoming = [];
  for (let date = start; date <= end; date = addDays(date, 1)) {
    const events = await getScoreboard(date);
    if (date === today) upcoming = events.filter((e) => isUpcomingGame(e, config.espnSeasonYear)).map(trimUpcoming);
    const kept = events.filter((e) => isCountedGame(e, config.espnSeasonYear));
    console.log(`${date}: ${events.length} games listed, ${kept.length} finished regular-season`);
    for (const event of kept) {
      const file = path.join(GAMES_DIR, `${event.id}.json`);
      if (fs.existsSync(file) && date < refetchFrom) continue;
      const game = trimGame(await getSummary(event.id), date);
      checkGame(game);
      const [a, b] = game.teams;
      if (writeJson(file, game)) {
        saved++;
        console.log(`  saved ${event.id}  ${a.code} ${a.score} - ${b.score} ${b.code}`);
      } else {
        unchanged++;
      }
    }
  }
  console.log(`Done: ${saved} game files saved or updated, ${unchanged} unchanged.`);

  // Current rosters, so upcoming-game projections leave out players who have moved on.
  console.log('Rosters');
  const rosters = {};
  // Positions (G, F, C) are kept for players who leave a roster, like the saved games are.
  const positionsFile = path.join(DATA_DIR, 'positions.json');
  const positions = fs.existsSync(positionsFile) ? JSON.parse(fs.readFileSync(positionsFile, 'utf8')) : {};
  for (const t of teams) {
    const roster = await getRoster(t.id);
    rosters[t.id] = roster.ids;
    Object.assign(positions, roster.positions);
  }
  writeJson(path.join(DATA_DIR, 'rosters.json'), rosters);
  writeJson(positionsFile, Object.fromEntries(Object.entries(positions).sort(([a], [b]) => a.localeCompare(b))));

  // Claude's formula for each upcoming game: needs the betting line and injury report
  // (from the game's summary) and last season's averages for the players involved.
  const allGames = loadGames(GAMES_DIR);
  const playing = new Set(upcoming.flatMap((g) => [g.homeId, g.awayId]));
  const playerIds = allGames.flatMap((g) => g.teams.filter((t) => playing.has(t.id))
    .flatMap((t) => t.players.filter((p) => p.played).map((p) => p.id)));
  const prior = await loadPriors(DATA_DIR, config.priorSeason, playerIds);
  // Both formulas' projections are also saved per game, to be scored once the game is played.
  const appTeams = buildAppData(allGames, teams, config, new Date()).teams;
  const gameExtrasById = new Map();
  for (const g of upcoming) {
    const extras = gameExtras(await getSummary(g.id));
    gameExtrasById.set(g.id, extras);
    // A lineup from RotoWire before tip-off (updater/lineups.js; confirmed, or since 11 Dec 2026 expected)
    // replaces the injury report. g.lineup.confirmed = a lineup is in use; status says which kind each team's is.
    const lineup = readLineup(g.id);
    const state = lineupState(lineup);
    if (state) extras.lineups = { [g.homeId]: lineup.home, [g.awayId]: lineup.away };
    g.claude = projectGame(allGames, g, { extras, prior, rosters, positions });
    g.lineup = state ? { confirmed: true, at: state.at, changedAt: state.changedAt, status: state.status } : { confirmed: false };
  }

  // Bookmakers' player lines (7 Dec 2026): fetched once per game, after its lineup is confirmed (The Odds API,
  // ODDS_API_KEY). A failure here never stops the update.
  let events = null;
  for (const g of upcoming) {
    const file = path.join(DATA_DIR, 'odds', config.season, `${g.id}.json`);
    const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    // Fetched again only when the lineup's players change (not when it just goes from expected to confirmed),
    // or when Sportsbet had no player lines yet (games read early, 11 Dec 2026), at most every 30 minutes.
    const empty = saved && !Object.keys(saved.props ?? {}).length && !Object.keys(saved.sportsbet ?? {}).length;
    const fresh = saved && (!g.lineup.confirmed || saved.at >= (g.lineup.changedAt ?? g.lineup.at ?? ''))
      && !(empty && Date.now() - Date.parse(saved.at) > 30 * 60 * 1000);
    const useSaved = () => { if (saved) { g.props = saved.props; g.market = saved.market; if (saved.sportsbet) g.sportsbet = saved.sportsbet; if (saved.source) g.oddsSource = saved.source; } };
    if (fresh || !g.lineup.confirmed || !hasKey()) { useSaved(); continue; }
    try {
      events ??= await listEvents();
      const name = (id) => teams.find((t) => t.id === id)?.name ?? '';
      const ev = findEvent(events, g.start, name(g.homeId), name(g.awayId));
      if (!ev) { console.log(`Bookmaker lines: no Odds API event for ${g.id}`); useSaved(); continue; }
      const { json, remaining } = await fetchEventProps(ev.id);
      const players = [...g.claude.home.players, ...g.claude.away.players].map(({ id, name: n }) => ({ id, name: n }));
      const props = summarise(json, players);
      // Read again close to tip-off (actual lineups, 29 Dec 2026): never swap saved lines for an empty answer.
      if (saved && !empty && !Object.keys(props).length) { console.log(`Bookmaker lines for ${g.id}: none now, keeping the saved ones`); useSaved(); continue; }
      g.props = props;
      g.market = marketMedians(json, players);
      g.sportsbet = sportsbetLadders(json, players);
      g.oddsSource = 'sportsbet';
      writeJson(file, { at: new Date().toISOString(), eventId: ev.id, source: 'sportsbet', props: g.props, market: g.market, sportsbet: g.sportsbet, ladders: summariseLadders(json, players) });
      console.log(`Bookmaker lines for ${g.id}: ${Object.keys(g.props).length} players (${remaining} credits left)`);
    } catch (err) {
      console.log(`Bookmaker lines skipped for ${g.id}: ${err.message}`);
      useSaved();
    }
  }

  // The bookmakers' figures mixed into the projections (8 Dec 2026, MODEL.marketBlend): each player's 50/50
  // point from the ladders, or the middle of the main lines for files saved before ladders' points were kept.
  // Then both formulas' projections are saved per game, to be scored once the game is played.
  for (const g of upcoming) {
    // No Sportsbet line on a bench player (8 Dec 2026): he's less likely to play (MODEL.noLinePlayRate), so the
    // projection is re-run with those players marked in the confirmed lineup.
    const extras = gameExtrasById.get(g.id);
    if (MODEL.noLinePlayRate !== 1 && g.lineup.confirmed && g.oddsSource === 'sportsbet' && extras?.lineups) {
      const named = new Set([g.props, g.market, g.sportsbet].flatMap((x) => Object.keys(x ?? {})));
      if (named.size) {
        for (const side of [g.claude.home, g.claude.away]) {
          const lu = extras.lineups[side.teamId];
          if (lu) lu.noLine = side.players.filter((p) => !named.has(p.id) && !lu.starters?.includes(p.id)).map((p) => p.id);
        }
        g.claude = projectGame(allGames, g, { extras, prior, rosters, positions });
      }
    }
    if (g.lineup.confirmed && (g.market || g.props)) {
      const market = {};
      for (const [id, stats] of Object.entries(g.props ?? {})) for (const [stat, pr] of Object.entries(stats)) if (pr.books >= (g.oddsSource === 'sportsbet' ? 1 : 2)) (market[id] ??= {})[stat] = pr.line;
      for (const [id, stats] of Object.entries(g.market ?? {})) Object.assign((market[id] ??= {}), stats);
      blendMarket(g.claude, market);
    }
    delete g.market;
    writeJson(path.join(DATA_DIR, 'projections', config.season, `${g.id}.json`),
      snapshot(g, g.claude, appTeams, new Date().toISOString()));
  }

  // Today's (US date) games that haven't started, for the Upcoming games screen. Every game that has started
  // is kept for the rest of the season (10 Dec 2026, Nate: "Keep everything from 2 December for the rest of
  // the season"): its saved copy, with the pre-game projections and Sportsbet lines, goes to
  // data/earlier/<season>/<id>.json, which build.js publishes from config.earlierFrom on. upcoming.json keeps
  // only the last 48 hours of them as "earlier" (lineups.js uses those to wait for same-day results).
  const upcomingFile = path.join(DATA_DIR, 'upcoming.json');
  const prev = fs.existsSync(upcomingFile) ? JSON.parse(fs.readFileSync(upcomingFile, 'utf8')) : null;
  const since = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  const earlier = [];
  const seen = new Set(upcoming.map((u) => u.id));
  for (const g of [...(prev?.earlier ?? []), ...(prev?.games ?? [])]) {
    if (seen.has(g.id)) continue;
    seen.add(g.id);
    writeJson(path.join(DATA_DIR, 'earlier', config.season, `${g.id}.json`), g);
    if (g.start >= since) earlier.push(g);
  }
  writeJson(upcomingFile, { usDate: today, games: upcoming, earlier });
  console.log(`Upcoming: ${upcoming.length} games on ${today}`);

  const data = build();
  console.log(`Built app-data.json: ${data.teams.length} teams, checked ${data.checked}`);
}

main().catch((err) => {
  console.error(`FAILED: ${err.message}`);
  process.exit(1);
});
