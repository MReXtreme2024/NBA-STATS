import { MODES, cut, hundredths, playerStat, show, teamAverage, working } from './calc.js';
import { chanceOver } from './slips.js';
import { MODEL } from './claude.js';
import { LADDERS, LADDER_STATS, MIN_LADDER_MINUTES } from './ladders.js';
import { PICK_TIERS, SIGNS } from './picks.js';
import { SIGNALS } from './signals.js';
import { together } from './together.js';
import { POSITIONS, startingPositions } from './positions.js';
import { matchingGames, playerSpot, restGroup, spotText, teamSpot } from './spot.js';
import { leaderPool, teamLeaders } from './leaders.js';

const app = document.getElementById('app');
const TZ = 'Australia/Melbourne';
const STATS = ['pts', 'reb', 'ast', 'blk', 'stl']; // no 3PM anywhere (10 Dec 2026, Nate)
const SHORT = { pts: 'PTS', reb: 'REB', ast: 'AST', blk: 'BLK', stl: 'STL' };
const LONG = { pts: 'Points', reb: 'Rebounds', ast: 'Assists', blk: 'Blocks', stl: 'Steals' };
const PROJ_STATS = ['pts', 'reb', 'ast']; // the Projections page shows only these
const MODE_KEY = 'playerMode';
const FORMULA_KEY = 'upcomingFormula';
const D = { decimals: true };

let data;
let playerSort = 'pts';
let projectionSort = 'pts';

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const colours = (team) => `background:${team.colour};color:${team.textColour}`;

// "Checked 12:04am Thu 22 Oct" in Melbourne time.
function checkedText(iso) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-AU', {
      timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true, weekday: 'short', day: 'numeric', month: 'short',
    }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]),
  );
  return `Checked ${p.hour}:${p.minute}${p.dayPeriod.toLowerCase()} ${p.weekday} ${p.day} ${p.month}`;
}

// "2026-10-21" (already a Melbourne date) -> "Wed 21 Oct"
function dateText(ymd) {
  return new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
    .format(new Date(`${ymd}T00:00:00Z`)).replace(',', '');
}

// "2026-10-22T23:30Z" -> "Fri 23 Oct · 10:30am" in Melbourne time.
// Projections show only once RotoWire has both lineups (2 Dec 2026, Nate's request; expected lineups count too
// since 11 Dec 2026). Every game's lineup is read an hour before the day's first game (a game with no
// lineup on RotoWire yet is tried again every 5 minutes), then again from 20 minutes before its own tip-off until
// both teams are confirmed (29 Dec 2026). Games that have started show what was saved before tip-off.
// g.lineup.confirmed = a lineup is in use; g.lineup.status = { away, home }: 'confirmed' or 'expected'.
const lineupReady = (g) => Boolean(g.started || g.lineup?.confirmed);
const clockText = (iso) => startText(iso).split(' · ')[1];
const nyDate = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso));
const checkFrom = (g) => {
  const day = nyDate(g.start);
  const starts = [...(data.upcoming?.earlier ?? []), ...(data.upcoming?.games ?? [])].filter((x) => nyDate(x.start) === day).map((x) => Date.parse(x.start));
  const first = Math.min(Date.parse(g.start), ...starts);
  // Nate's check time for that Melbourne day (config.json lineupChecks, 12 Dec 2026), else an hour before.
  const melb = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(first));
  const set = data.lineupChecks?.[melb];
  if (set) { const [h, m] = set.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`; }
  return clockText(new Date(first - 60 * 60 * 1000).toISOString());
};
// Label for each team's five (29 Dec 2026, Nate: 'a label for "expected line up" and "confirmed line up"').
// Confirmed = RotoWire showed it confirmed, or the game is finished and these are the players who started.
function lineupTag(g, side) {
  if (!g.lineup?.confirmed && !g.final) return '';
  const L = logFiles.get(side.teamId);
  const gi = g.final && L ? L.games.findIndex((x) => x[0] === g.id) : -1;
  const five = side.players.filter((p) => p.starter);
  const really = gi >= 0 && five.length > 0 && five.every((p) => L.players[p.id]?.log.some((r) => r[0] === gi && r[1]));
  const where = side.teamId === g.homeId ? 'home' : 'away';
  const expected = g.lineup?.status?.[where] === 'expected' && !g.lineup.corrected && !really;
  return `<span class="lineup-tag ${expected ? 'exp' : 'conf'}">${expected ? 'Expected' : 'Confirmed'} line up</span>`;
}
// "Lineups confirmed" or, while RotoWire still shows a team's lineup as expected, which teams are expected.
function lineupText(g, away, home) {
  if (g.lineup?.rebuilt) return '<b>Rebuilt game</b>: projected after the event with today\'s formula, from only the games before it, using its real starting fives (there was no RotoWire check then).';
  if (g.lineup?.corrected) return `<b>Lineup corrected after the game</b>: projected again with the five who really started, from only the games before it (${esc(g.lineup.corrected)} had been expected to start).`;
  const st = g.lineup?.status;
  const exp = !st ? [] : [[away, st.away], [home, st.home]].filter(([, s]) => s === 'expected').map(([t]) => t.code);
  if (!exp.length) return `<b>Lineups confirmed</b> (RotoWire, ${clockText(g.lineup.at)}). Projections use the confirmed starters and who's out.`;
  return `<b>Expected lineup${exp.length > 1 ? 's' : ''}: ${exp.map(esc).join(' and ')}</b> (RotoWire, ${clockText(g.lineup.at)}; ${exp.length > 1 ? 'not confirmed at the time' : 'the other team was confirmed'}). Projections use RotoWire's expected starters and who's out.${g.started ? '' : ' The actual lineups are read from 20 minutes before the game.'}`;
}

function startText(iso) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-AU', {
      timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true, weekday: 'short', day: 'numeric', month: 'short',
    }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]),
  );
  return `${p.weekday} ${p.day} ${p.month} · ${p.hour}:${p.minute}${p.dayPeriod.toLowerCase()}`;
}

function bar(title, backHref, sub = '') {
  const back = backHref ? `<a class="back" href="${backHref}" aria-label="Back">‹</a>` : '';
  return `<header class="bar">${back}<h1>${esc(title)}${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</h1></header>`;
}

function readMode() {
  try { return localStorage.getItem(MODE_KEY) === MODES.PLAYED ? MODES.PLAYED : MODES.ALL; } catch { return MODES.ALL; }
}
function readFormula() {
  try { return localStorage.getItem(FORMULA_KEY) === 'claude' ? 'claude' : 'nate'; } catch { return 'nate'; }
}
function saveFormula(f) {
  try { localStorage.setItem(FORMULA_KEY, f); } catch { /* private mode: just don't remember */ }
}

// The Upcoming games page: Games or Differences (Over rates tab removed 10 Dec 2026, Nate).
const VIEW_KEY = 'upcomingView';
const readStored = (key, allowed, fallback) => {
  try { const v = localStorage.getItem(key); return allowed.includes(v) ? v : fallback; } catch { return fallback; }
};
const store = (key, v) => { try { localStorage.setItem(key, v); } catch { /* private mode: not remembered */ } };
function viewTabs(view) {
  const btn = (v, label) => `<button data-view="${v}" aria-pressed="${view === v}">${label}</button>`;
  return `<div class="switch tabs" role="group" aria-label="View">${btn('games', 'Games')}${btn('diffs', 'Differences')}</div>`;
}

// Team averages at the top of a game page (14 Nov 2026, Nate's request, replacing the ratings box): each
// team's points, rebounds and assists a game, and what it gives up a game. In each table the better team
// in each stat (higher scored, lower allowed) is coloured by how many of the three it wins: green all 3,
// yellow 2, red 1. Whole-number maths like Nate's formula: averages cut to 2 decimals.
const WIN_CLASS = { 3: 'c3', 2: 'c2', 1: 'c1' };
// Expected tonight in hundredths: (his average + what the opponent gives up) ÷ 2, in whole numbers.
const expectedTonight = (t, o, s) => cut(100 * (t.totals[s] * o.gp + o.allowed[s] * t.gp), 2 * t.gp * o.gp);
// The team that is higher per game AND gives up less in each stat (whole numbers), else null. Shared by the
// Team averages box and the SB 90% page.
function bothWinners(away, home) {
  const whole = (t, key, s) => cut(t[key][s], t.gp);
  const better = (key, lowerWins, s) => {
    const a = whole(away, key, s);
    const h = whole(home, key, s);
    return a === h ? null : (lowerWins ? a < h : a > h) ? away : home;
  };
  return Object.fromEntries(['pts', 'reb', 'ast'].map((s) => {
    const t = better('totals', false, s);
    return [s, t && better('allowed', true, s) === t ? t : null];
  }));
}
const BOTH_STATS = [['pts', 'Points'], ['reb', 'Rebounds'], ['ast', 'Assists']];
const bothBoxHtml = (win) => `<h4 class="avg-title">Gets the most and gives up the least</h4>
      <div class="table-wrap"><table class="results team-avgs both-box"><tbody>${BOTH_STATS.map(([s, label]) => `<tr><th scope="row">${label}</th><td class="${win[s] ? 'best c3' : 'noteam'}">${win[s] ? pill(win[s]) : 'No team'}</td></tr>`).join('')}</tbody></table></div>`;
function teamAveragesBox(away, home) {
  if (!away.gp || !home.gp) return '';
  // Points, rebounds and assists only; Per game and Given up shown as whole numbers, decimals dropped, and
  // the better team is decided on those whole numbers (10 Dec 2026, Nate: 3PM, steals and blocks taken away,
  // "in the highest and gives up the least I don't want the decimal").
  const stats = [['pts', 'Points'], ['reb', 'Rebounds'], ['ast', 'Assists']];
  const whole = (t, key, s) => cut(t[key][s], t.gp);
  const better = (key, lowerWins, s) => {
    const a = whole(away, key, s);
    const h = whole(home, key, s);
    return a === h ? null : (lowerWins ? a < h : a > h) ? away : home;
  };
  const table = (title, key, lowerWins, note) => {
    const winner = Object.fromEntries(stats.map(([s]) => [s, better(key, lowerWins, s)]));
    const wins = (t) => stats.filter(([s]) => winner[s] === t).length;
    const cls = { [away.id]: WIN_CLASS[wins(away)] ?? '', [home.id]: WIN_CLASS[wins(home)] ?? '' };
    const lead = [away, home].map((t) => ({ t, n: wins(t) })).sort((x, y) => y.n - x.n)[0];
    const line = lead.n ? `<b>${esc(lead.t.code)}</b> ${lowerWins ? 'gives up less' : 'is higher'} in ${lead.n} of 3` : 'Level in all three';
    const cell = (t, s) => `<td class="${winner[s] === t ? `best ${cls[t.id]}` : ''}">${whole(t, key, s)}</td>`;
    return `<h4 class="avg-title">${title}<span class="mins">${note}</span></h4>
      <div class="table-wrap"><table class="results team-avgs"><thead><tr><th></th><th scope="col">${pill(away)}</th><th scope="col">${pill(home)}</th></tr></thead><tbody>${stats.map(([s, label]) => `<tr><th scope="row">${label}</th>${cell(away, s)}${cell(home, s)}</tr>`).join('')}</tbody></table></div>
      <p class="working">${line}.</p>`;
  };
  // Gets the most and gives up the least (10 Dec 2026, Nate): the team that is higher per game AND gives up
  // less in that stat, else "No team".
  const both = bothBoxHtml(bothWinners(away, home));
  // Expected tonight (14 Nov 2026, Nate's request): meet in the middle, (his average + what the opponent
  // gives up) ÷ 2, worked in whole numbers: cut(100 × (total × oppGP + oppAllowed × GP), 2 × GP × oppGP).
  const tonight = `<h4 class="avg-title">Expected tonight<span class="mins">(average + opponent gives up) ÷ 2</span></h4>
      <div class="table-wrap"><table class="results team-avgs"><thead><tr><th></th><th scope="col">${pill(away)}</th><th scope="col">${pill(home)}</th></tr></thead><tbody>${stats.map(([s, label]) => `<tr><th scope="row">${label}</th><td>${cut(expectedTonight(away, home, s), 100)}</td><td>${cut(expectedTonight(home, away, s), 100)}</td></tr>`).join('')}</tbody></table></div>
      <p class="working">e.g. ${esc(away.code)} points: (${hundredths(teamAverage(away.totals.pts, away.gp))} + ${hundredths(teamAverage(home.allowed.pts, home.gp))}) ÷ 2 = ${hundredths(expectedTonight(away, home, 'pts'))}, shown ${cut(expectedTonight(away, home, 'pts'), 100)} (decimals dropped). Tested on this season's games, this beat a team's own average for points, rebounds and assists.</p>`;
  return `<section class="stat team-box"><h3>Team averages</h3>
    ${both}
    ${tonight}
    ${table('Per game', 'totals', false, 'higher is better')}
    ${table('Given up per game', 'allowed', true, 'lower is better')}
    <p class="legend"><span class="chip c3">3 of 3</span><span class="chip c2">2 of 3</span><span class="chip c1">1 of 3</span> how many of the three the team is better in. Given up = what opponents average against them. Season averages over ${away.gp} (${esc(away.code)}) and ${home.gp} (${esc(home.code)}) games, decimals dropped.</p></section>`;
}

// The Your formula / Claude's formula tabs on the results page.
function formulaTabs(formula) {
  const btn = (f, label) => `<button data-formula="${f}" aria-pressed="${formula === f}">${label}</button>`;
  return `<div class="switch tabs" role="group" aria-label="Formula">${btn('nate', 'Your formula')}${btn('claude', "Claude's formula")}</div>`;
}

// Claude's formula figures are decimals, shown cut to one decimal: 24.19 -> "24.1".
const one = (x) => (Math.floor(x * 10 + 1e-9) / 10).toFixed(1);
// The change between two shown figures, as shown: 118.67 -> 118.43 is "−0.2" (blank if none).
const changeText = (now, was) => {
  const d = Math.round((Number(one(now)) - Number(one(was))) * 10) / 10;
  return d ? `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}` : '';
};

function saveMode(mode) {
  try { localStorage.setItem(MODE_KEY, mode); } catch { /* private mode: just don't remember */ }
}

// 1. Teams (home)
function teamsPage() {
  const rows = data.teams.map((t) => `
    <li><a class="row" href="#/team/${t.id}" style="${colours(t)}">
      <span>${esc(t.name)}</span><span class="gp">${t.gp} played</span>
    </a></li>`).join('');
  const count = data.upcoming?.games.length ?? 0;
  const upcoming = `<a class="upcoming-link" href="#/upcoming"><span>Upcoming games</span><span class="gp">${count} ${count === 1 ? 'game' : 'games'} ›</span></a>`;
  const leaders = `<a class="upcoming-link" href="#/leaders"><span>Team leaders</span><span class="gp">tagged players ›</span></a>`;
  const fives = `<a class="upcoming-link" href="#/together"><span>Starting fives together</span><span class="gp">averages ›</span></a>`;
  const positions = `<a class="upcoming-link" href="#/positions"><span>By position</span><span class="gp">gives up / gets ›</span></a>`;
  return `${bar('NBA 2026-27', null, checkedText(data.checked))}${upcoming}${leaders}${fives}${positions}<ul class="teams">${rows}</ul>`;
}

// 2. Team page, in Nate's wording
function teamPage(t) {
  const avg = (s) => show(teamAverage(t.totals[s], t.gp), D);
  const lines = [
    `Total points ${t.totals.pts} (average ${avg('pts')} points)`,
    `Total rebounds ${t.totals.reb} (average ${avg('reb')} rebounds)`,
    `Total assists ${t.totals.ast} (average ${avg('ast')} assists)`,
    `Total blocks made ${t.totals.blk} (average ${avg('blk')} blocks)`,
    `Total steals ${t.totals.stl} (average ${avg('stl')} steals)`,
  ];
  return `${bar('', '#/')}
    <section class="panel" style="${colours(t)}">
      <h2>${esc(t.name)}</h2>
      <p>Games played ${t.gp}</p>
      <div class="lines">${lines.map((l) => `<p>${l}</p>`).join('')}</div>
      <div class="buttons">
        <a class="button" href="#/team/${t.id}/games">Games</a>
        <a class="button" href="#/team/${t.id}/players">Players</a>
        <a class="button wide" href="#/team/${t.id}/projections">Projections</a>
      </div>
    </section>`;
}

// 3. Games, newest first
function gamesPage(t) {
  const heads = ['Opponent', 'Points', 'Rebounds', 'Assists', 'Blocks', 'Steals'];
  const rows = t.games.map((g) => `
    <tr><td><span class="opp">${g.home ? 'vs' : '@'} ${esc(g.opp)}</span><span class="date">${dateText(g.date)}</span></td>
    ${STATS.map((s) => `<td>${g[s]}</td>`).join('')}</tr>`).join('');
  const body = t.games.length
    ? `<div class="table-wrap"><table><thead><tr>${heads.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead>
       <tbody>${rows}</tbody></table></div>`
    : '<p class="message">No games yet.</p>';
  return `${bar(`${t.name} games`, `#/team/${t.id}`)}${body}`;
}

// 4. Players, sortable, Player column stays put
function playersPage(t) {
  const players = [...t.players].sort((a, b) => {
    if (playerSort === 'name') return a.name.localeCompare(b.name);
    const av = playerSort === 'gp' ? a.gp : a.totals[playerSort];
    const bv = playerSort === 'gp' ? b.gp : b.totals[playerSort];
    return bv - av || b.totals.pts - a.totals.pts || a.name.localeCompare(b.name);
  });
  const cols = [['name', 'Player'], ['gp', 'GP'], ...STATS.map((s) => [s, SHORT[s]])];
  const head = cols.map(([key, label]) =>
    `<th scope="col"${key === playerSort ? ' aria-sort="descending"' : ''}><button data-sort="${key}">${label}</button></th>`).join('');
  const rows = players.map((p) => {
    const href = `#/team/${t.id}/player/${p.id}`;
    return `<tr data-href="${href}"><td><a href="${href}">${esc(p.name)}</a></td><td>${p.gp}</td>
      ${STATS.map((s) => `<td>${p.totals[s]}</td>`).join('')}</tr>`;
  }).join('');
  const body = t.players.length
    ? `<div class="table-wrap sticky"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`
    : '<p class="message">No players yet.</p>';
  return `${bar(`${t.name} players`, `#/team/${t.id}`)}${body}`;
}

// The All team games / Games he played switch, shared by the Projections and Player pages.
function modeSwitch(mode) {
  const btn = (m, label) => `<button data-mode="${m}" aria-pressed="${mode === m}">${label}</button>`;
  return `<div class="switch" role="group" aria-label="Share based on">
      ${btn(MODES.ALL, 'All team games')}${btn(MODES.PLAYED, 'Games he played')}
    </div>`;
}

const statFor = (t, p, s, mode) => playerStat({
  teamTotal: t.totals[s], teamGP: t.gp, playerTotal: p.totals[s],
  teamTotalInHisGames: p.teamTotalsInHisGames[s], playerGP: p.gp,
}, mode);

// 4b. Projections: players with a projection of 1 or more in Points, Rebounds or Assists.
// Projections below 1 are left blank.
function projectionsPage(t) {
  const mode = readMode();
  const rows = t.players
    .map((p) => ({ p, proj: Object.fromEntries(PROJ_STATS.map((s) => [s, statFor(t, p, s, mode).projection ?? 0])) }))
    .filter(({ proj }) => PROJ_STATS.some((s) => proj[s] >= 1))
    .sort((a, b) => {
      if (projectionSort === 'name') return a.p.name.localeCompare(b.p.name);
      if (projectionSort === 'gp') return b.p.gp - a.p.gp || a.p.name.localeCompare(b.p.name);
      return b.proj[projectionSort] - a.proj[projectionSort] || b.proj.pts - a.proj.pts || a.p.name.localeCompare(b.p.name);
    });
  const cols = [['name', 'Player'], ['gp', 'GP'], ...PROJ_STATS.map((s) => [s, SHORT[s]])];
  const head = cols.map(([key, label]) =>
    `<th scope="col"${key === projectionSort ? ' aria-sort="descending"' : ''}><button data-psort="${key}">${label}</button></th>`).join('');
  const body = rows.map(({ p, proj }) => {
    const href = `#/team/${t.id}/player/${p.id}`;
    return `<tr data-href="${href}"><td><a href="${href}">${esc(p.name)}</a></td><td>${p.gp}</td>
      ${PROJ_STATS.map((s) => `<td>${proj[s] >= 1 ? proj[s] : ''}</td>`).join('')}</tr>`;
  }).join('');
  const table = rows.length
    ? `<div class="table-wrap sticky"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
    : '<p class="message">No projections yet.</p>';
  return `${bar(`${t.name} projections`, `#/team/${t.id}`)}${modeSwitch(mode)}${table}`;
}

const teamById = (id) => data.teams.find((t) => t.id === id);
// Games that have started (kept all season from 2 Dec 2026, with their pre-game projections), then those still to come.
// app-data.json lists earlier games in brief; a game's full details (data/games/<id>.json) are opened when it is viewed.
const gameFiles = new Map();
const fullGame = (g) => gameFiles.get(g.id) || g;
const todaysGames = () => [...(data.upcoming?.earlier ?? []).map(fullGame), ...(data.upcoming?.games ?? [])];
async function loadGame(id) {
  try {
    const res = await fetch(`data/games/${id}.json`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    gameFiles.set(id, await res.json());
  } catch {
    gameFiles.set(id, null);
  }
}
const pill = (t) => `<span class="pill" style="${colours(t)}">${esc(t.code)}</span>`;

// 6. Upcoming games: today's (US date) games not yet started, from the nightly update.
// The day-by-day games list, shared by Upcoming games and Team leaders: rows open #/<page>/<game id>, and
// links(day, games) gives the buttons shown above each day.
function gamesList(page, links) {
  const games = data.upcoming?.games ?? [];
  const rows = games.map((g) => {
    const away = teamById(g.awayId);
    const home = teamById(g.homeId);
    const note = g.note ? `<span class="note">${esc(g.note)}</span>` : '';
    const score = !g.claude ? '' : lineupReady(g)
      ? `<span class="proj-score">${one(g.claude.away.score)} – ${one(g.claude.home.score)}</span>`
      : `<span class="proj-score waiting">Lineup from ${checkFrom(g)}</span>`;
    return `<li><a class="game-row" href="#/${page}/${g.id}">
      <span class="teams-line">${pill(away)}<span class="at">@</span>${pill(home)}</span>
      <span class="when">${score}${startText(g.start)}${note}</span></a></li>`;
  }).join('');
  // Earlier games (kept all season from 2 Dec 2026): newest day first, under a heading for each Melbourne day.
  const dayOf = (iso) => new Intl.DateTimeFormat('en-AU', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso));
  const days = new Map();
  for (const g of [...(data.upcoming?.earlier ?? [])].reverse()) {
    const day = dayOf(g.start);
    if (!days.has(day)) days.set(day, []);
    days.get(day).unshift(g); // within a day, earliest tip-off first
  }
  const earlier = [...days].map(([day, list]) => `<h3 class="day">${esc(day)}</h3>${links(dayKey(list[0].start), dayGames(dayKey(list[0].start)).length)}<ul class="games-list">${list.map((g) => {
    const away = teamById(g.awayId);
    const home = teamById(g.homeId);
    const status = g.final ? `<span class="proj-score">Final ${g.final.score[g.awayId]} – ${g.final.score[g.homeId]}</span>` : '<span class="proj-score">Started</span>';
    return `<li><a class="game-row" href="#/${page}/${g.id}">
      <span class="teams-line">${pill(away)}<span class="at">@</span>${pill(home)}</span>
      <span class="when">${status}${startText(g.start)}</span></a></li>`;
  }).join('')}</ul>`).join('');
  const earlierList = earlier ? `<h2 class="group">Earlier games <small>pre-game projections${data.upcoming.earlier.some((g) => g.final) ? ', checked' : ''}</small></h2>${earlier}` : '';
  if (!games.length && !earlier) return null;
  return `${games.length ? `${links(dayKey(games[0].start), dayGames(dayKey(games[0].start)).length)}<ul class="games-list">${rows}</ul>` : ''}${earlierList}`;
}
function upcomingPage() {
  const view = readStored(VIEW_KEY, ['games', 'diffs'], 'games');
  const list = gamesList('game', dayLink);
  const body = list !== null && view === 'diffs' ? differences(data.upcoming?.games ?? []) : list;
  const shown = body !== null
    ? body
    : '<p class="message">No upcoming games right now. The list refreshes with each nightly update.</p>';
  const results = data.results?.games
    ? `<a class="upcoming-link" href="#/results"><span>How did the projections go?</span><span class="gp">${data.results.games} games scored ›</span></a>` : '';
  const accuracy = '<a class="upcoming-link" href="#/accuracy"><span>How accurate is it?</span><span class="gp">new minutes model ›</span></a>';
  const short = data.shortfall?.length ? '<a class="upcoming-link" href="#/short"><span>How far players fall short</span><span class="gp">by team ›</span></a>' : '';
  return `${bar('Upcoming games', '#/', 'Melbourne times · tap a game for over rates')}${viewTabs(view)}${shown}${results}${short}${accuracy}`;
}

// Over rates (2 Dec 2026, Nate's request, replacing the ladders): for each player projected 15+ minutes, how many
// of his finished games he went over his projection for that game, and over 90%, 80%, 75%, 70%, 60% and 50% of
// it (app-data overRates, worked out nightly), next to tonight's figure for each.
const LADDER_NAMES = { pts: 'Points', reb: 'Rebounds', ast: 'Assists' };
const pct = (x) => `${Math.floor(x * 100)}%`;
const overPlayers = (side) => side.players.filter((p) => p.min >= MIN_LADDER_MINUTES);
const tagOf = (p) => (p.status ? ` <span class="tag">${esc(p.status === 'Day-To-Day' ? 'GTD' : p.status)}</span>` : '');

// 8. Results: both formulas' real pre-game projections against what happened.
function resultsPage() {
  const r = data.results;
  const back = '#/upcoming';
  if (!r?.games) return `${bar('How did the projections go?', back)}<p class="message">No finished games with saved projections yet.</p>`;
  const formula = readFormula();
  const fig = (v) => (v === null ? '—' : v.toFixed(2));
  const row = (label, k) => {
    const c = r.claude[k];
    const n = r.nate[k];
    return `<tr><th scope="row">${label}</th><td class="${c <= n ? 'win' : ''}">${fig(c)}</td><td class="${n < c ? 'win' : ''}">${fig(n)}</td></tr>`;
  };
  const summary = `<section class="stat"><h3>Season so far · average miss (lower is better)</h3>
    <div class="table-wrap"><table class="results"><thead><tr><th></th><th scope="col">Claude</th><th scope="col">Yours</th></tr></thead>
    <tbody>${row('Points', 'pts')}${row('Rebounds', 'reb')}${row('Assists', 'ast')}${row('P+R+A', 'pra')}</tbody></table></div>
    <p class="working">${r.games} games, ${r.players} player performances. Projections were made before tip-off with that day's injury report.</p></section>`;
  const shown = (v) => (formula === 'claude' ? one(v) : String(v));
  const cell = (proj, actual) => `<td><b>${actual}</b><span class="proj">${shown(proj)}</span></td>`;
  const games = r.lastDay.map((g) => {
    const away = teamById(g.away.id);
    const home = teamById(g.home.id);
    const proj = (t) => (formula === 'claude' && t.projected !== null ? ` <span class="proj">(${one(t.projected)})</span>` : '');
    const rows = g.players.map((p) => {
      const f = p[formula];
      return `<tr><td><a href="#/team/${p.teamId}/player/${p.id}">${esc(p.name)}</a><span class="date">${esc(teamById(p.teamId).code)}</span></td>
        ${cell(f.pts, p.actual.pts)}${cell(f.reb, p.actual.reb)}${cell(f.ast, p.actual.ast)}</tr>`;
    }).join('');
    return `<section class="stat"><h3>${pill(away)} ${g.away.actual}${proj(g.away)} @ ${pill(home)} ${g.home.actual}${proj(g.home)}</h3>
      <div class="table-wrap sticky"><table class="results"><thead><tr><th scope="col">Player</th><th scope="col">PTS</th><th scope="col">REB</th><th scope="col">AST</th></tr></thead>
      <tbody>${rows}</tbody></table></div></section>`;
  }).join('');
  return `${bar('How did the projections go?', back, `Last day: ${dateText(r.lastDate)} · actual in bold, projection below`)}
    ${summary}${formulaTabs(formula)}<div class="stats">${games}</div>`;
}

const claudeFor = (g) => g.claude;

// Upcoming games → Differences (14 Nov 2026, Nate's request): each game's gap between the two teams'
// Expected tonight figures (e.g. NYK 112.13 v IND 107.51 points = NYK +4.62), ranked biggest first, per stat.
const DIFF_KEY = 'diffStat';
const DIFF_STATS = [['pts', 'Points'], ['reb', 'Rebounds'], ['ast', 'Assists']];
function differences(games) {
  const stat = readStored(DIFF_KEY, DIFF_STATS.map(([k]) => k), 'pts');
  const rows = games.map((g) => {
    const away = teamById(g.awayId);
    const home = teamById(g.homeId);
    if (!away.gp || !home.gp) return null;
    const a = expectedTonight(away, home, stat);
    const h = expectedTonight(home, away, stat);
    const [top, other, topV, otherV] = a >= h ? [away, home, a, h] : [home, away, h, a];
    return { g, top, other, topV, otherV, gap: topV - otherV };
  }).filter(Boolean).sort((x, y) => y.gap - x.gap);
  const items = rows.map(({ g, top, other, topV, otherV, gap }, i) => `<li><a href="#/game/${g.id}"><span class="rank">${i + 1}</span><span class="name">${pill(top)} over ${esc(other.code)}<span class="mins">${esc(top.code)} ${hundredths(topV)} – ${esc(other.code)} ${hundredths(otherV)} · ${top.id === g.homeId ? 'home' : 'away'} · ${startText(g.start)}</span></span><b>+${hundredths(gap)}</b></a></li>`).join('');
  const name = Object.fromEntries(DIFF_STATS)[stat];
  return `<div class="switch three" role="group" aria-label="Stat">${DIFF_STATS.map(([k, label]) => `<button data-diff="${k}" aria-pressed="${stat === k}">${label}</button>`).join('')}</div>
    <section class="stat"><h3>${name} · biggest Expected tonight gap first · ${rows.length} games</h3>${items ? `<ul class="ranking">${items}</ul>` : '<p class="none">No games yet</p>'}</section>
    <p class="working">For each game: both teams' Expected tonight ${name.toLowerCase()} ((team's average + what the opponent gives up) ÷ 2), and how far ahead the higher team is. Tap a game to open it. Whole-number maths, cut to 2 decimals.</p>`;
}

// "Back from injury" (7 Dec 2026, Nate's laptop designs): a player who missed the team's last 3+ games before this one.
const BACK_GAMES = 3;
const isBack = (p) => (p.missed ?? 0) >= BACK_GAMES;
const backTag = (p) => (isBack(p) ? ` <span class="tag back">Back from injury · missed ${p.missed}</span>` : '');
const roleTag = (p) => (p.starter ? 'Starter' : 'Bench');
const sideOf = (g, teamId) => (g.claude?.home.teamId === teamId ? g.claude.home : g.claude?.away);

// Likely range (10 Dec 2026, Nate: "your likely gives too much variance from now on you get 1 point either side"):
// the projection with its decimals dropped, 1 either side (never below 0). On the season's records (players
// projected 15+ min) results landed inside it 20% of the time for points, 51% rebounds, 63% assists.
function likelyRange(mu) {
  if (!Number.isFinite(mu)) return null;
  const n = Math.floor(mu);
  return [Math.max(0, n - 1), n + 1];
}
// Opponent defence rank beside each projection (10 Dec 2026, Nate: "Add each player's opponent defence rank to
// their projection"): points = the opponent's defensive rating rank (points allowed per 100 possessions); rebounds
// and assists = its rank for rebounds / assists given up per game. 1st = gives up the least (hardest), 30th = the
// most (easiest). Season so far.
function defRank(opp, stat) {
  if (!opp) return null;
  if (stat === 'pts') return opp.ratings?.def?.[1] ?? null;
  const per = (t) => (t.gp && t.allowed ? t.allowed[stat] / t.gp : null);
  const mine = per(opp);
  if (mine === null) return null;
  return 1 + data.teams.filter((t) => { const v = per(t); return v !== null && v < mine; }).length;
}
const defRankHtml = (opp, stat, cls) => { const r = defRank(opp, stat); return r ? `<span class="${cls}">${esc(opp.code)} def ${ordinal(r)}</span>` : ''; };
// Each player's own offence and defence scores (10 Dec 2026, Nate: "add each players individual offence and defense
// score"): his on-court ratings from the play-by-play, points per 100 possessions his team scores / allows with him
// on court against its usual (pulled toward 0 until he has played enough; for defence minus is good). Taken from
// the game's projection inputs (as known before tip-off), else his season figure in app-data.
function ratingOf(g, side, pid) {
  const c = side?.inputs?.candidates?.find((x) => x.id === pid)?.rating;
  const ap = teamById(side?.teamId)?.players?.find((x) => x.id === pid)?.rating;
  const r = c ?? ap;
  return r ? { off: r.off, def: r.def, poss: ap?.poss ?? null } : null;
}
const signed1 = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
// Defence is shown flipped so plus is good for both (10 Dec 2026, Nate: "Yes please" to plus always good):
// Def +2 = his team gives up 2 fewer points per 100 possessions with him on court.
const defScore = (r) => -r.def;
const ratingLine = (r) => (r ? `<span class="prate">Off ${signed1(r.off)} · Def ${signed1(defScore(r))} · Net ${signed1(r.off + defScore(r))}</span>` : '');
// Player projections are shown as whole numbers, decimals dropped (10 Dec 2026, Nate: "Please remove the decimals").
const whole = (x) => String(Math.floor(x + 1e-9));
// Bookmakers' line for a player and stat (7 Dec 2026, The Odds API, saved once the lineup is confirmed).
const propOf = (g, id, stat) => g.props?.[id]?.[stat] ?? null;
// The game being shown: an earlier game carries the calibration and over / under records as they stood before
// its tip-off (14 Dec 2026), so its chances, red / green / gold numbers and % are the ones known then.
let ctxGame = null;
const withGame = (g, fn) => { const was = ctxGame; ctxGame = g; try { return fn(); } finally { ctxGame = was; } };
const chanceOverLine = (mu, stat, line) => { const cal = (ctxGame?.cal ?? data.calibration)?.[stat]; return cal?.shape?.length ? chanceOver(mu, line, cal) : null; };
// The projection's ladder rung (8 Dec 2026, Nate: "18.6 points is 15+ points", then "the ladders are 5+ points,
// 10+, 15+ … Rebounds start at 4+ and go up by 2 until 20+. Assists start at 2+ and go up by 2 … until 20+"): the
// highest rung of LADDERS (docs/ladders.js) at or below the projection (the lowest rung if he's projected under it),
// Claude's chance he reaches it (chanceOverLine(projection, N − 0.5)) and Sportsbet's price for that rung when it
// offers it. Points, rebounds and assists only.
const RUNG_STATS = ['pts', 'reb', 'ast'];
const SHOWN_STATS = RUNG_STATS; // the stats shown on game pages (no 3PM, 10 Dec 2026)
function projRung(g, id, stat, mu) {
  const rungs = LADDERS[stat];
  if (!rungs) return null;
  const below = rungs.filter((n) => n <= mu);
  const n = below.length ? below[below.length - 1] : rungs[0];
  const sb = g.sportsbet?.[id]?.[stat]?.find((r) => r.n === n);
  return { n, chance: chanceOverLine(mu, stat, n - 0.5), price: sb?.price ?? null, hasSb: Boolean(g.sportsbet) };
}
// Players view order (9 Dec 2026, Nate: "sort by highest Claude % in all three categories"; 10 Dec: "sort points,
// rebounds, assists by Claude % and highest projection"): projected minutes (default); 'pts'/'reb'/'ast' = Claude's
// chance of reaching that rung, highest first (ties: higher rung, then minutes); 'pts-proj' etc. = highest projection
// (ties: minutes).
const PSORT_KEY = 'playerSort';
// Over % / under % (14 Dec 2026, Nate: "I want this gone. I want to be able to sort by highest % of going over for
// that stat and highest going under % for that stat"): replaces Minutes, PTS/REB/AST %, proj, Offence, Defence, Net.
// Highest share of his games over (or under) Claude's projection first; players without a record last; ties by minutes.
// Third row (15 Dec 2026, Nate: "highest projection for each stat"): PTS / REB / AST proj, highest projection first.
// Over % / under % buttons removed (15 Dec 2026, Nate): projection order only.
// Reach % order (15 Dec 2026, Nate: "sort this by highest safe percentage (red), highest projection percentage,
// highest safe percentage (green)"): by the (N%) beside the safe number, the projection or the high number.
// Replaced (15 Dec 2026, Nate: "delete these and make them sort buttons for highest safe projection (red) and highest
// safe projection (green)"): by the gold safe number (red row) or the gold high number (green row) itself, biggest first.
const REACH_SORTS = ['safe', 'high', 'prjp', 'safep', 'highp', 'all'];
// 'all' = the blue 100% number (22 Dec 2026, Nate: "sort in both games and all starters by 100%"), biggest first.
// Reach % rows back (15 Dec 2026, Nate: "add sort buttons for highest projection percentage, highest safe projection
// percentage, highest max projection percentage"): by the (N%) beside the projection, the safe or the high number.
const PSORT_VALUES = ['pts-proj', 'reb-proj', 'ast-proj', ...REACH_SORTS.flatMap((w) => ['pts', 'reb', 'ast'].map((s) => `${s}-${w}`))];
// Max miss and safe number (11 Dec 2026, Nate: "have the big projection number and then a red number which is the
// maximum you have missed by on this player with a gold number being projection - max miss = safe number"):
// red = how far he finishes under Claude's projection on average when he goes under, this season (app-data
// `shortfall`, rounded up; the maximum until Nate's change the same day: "can it be average miss"),
// gold = tonight's projection (decimals dropped) minus that, never below 0; ✓/✗ on finished games (reached it or not).
// Players without a record (fewer than 5 counted games) show "no record".
function safeParts(pid, stat, mu) {
  const rec = ctxGame?.shortfall ? ctxGame.shortfall[pid] : (data.shortfall ?? []).find((r) => r.id === pid);
  if (!rec) return null;
  const miss = rec[stat][1]; // average short when under (rounded up); the maximum until Nate changed it
  // Average over (14 Dec 2026, Nate: "a green line with their avg over… then give me that as another gold number"):
  // how far he finishes above the projection on average when he goes over (rounded up); high = projection + that.
  const over = rec[stat][4] ?? null;
  // Share of his games under / over the projection (14 Dec 2026, Nate: "a percentage… how many times they've gone
  // over your projection and how many times they've gone under"), whole %, decimals dropped.
  const share = (n) => (rec.g ? Math.floor((100 * n) / rec.g) : null);
  return { miss, safe: Math.max(0, Math.floor(mu + 1e-9) - miss), over, high: over === null ? null : Math.floor(mu + 1e-9) + over, games: rec.g, underPct: share(rec[stat][0]), overPct: rec[stat][3] === undefined ? null : share(rec[stat][3]) };
}
// How often he has reached n this season (15 Dec 2026, Nate: "in brackets next to both of each safe numbers… the
// percentage these players have scored that number or higher"): his games for this team before tip-off (team log),
// whole %, decimals dropped; null without a log.
function reachPct(g, teamId, pid, stat, n) {
  const gs = g && teamGames(teamId, g.start);
  const L = logFiles.get(teamId);
  if (!gs || !L) return null;
  const ok = new Set(gs.map((x) => x.i));
  const k = 3 + ['pts', 'reb', 'ast'].indexOf(stat);
  const rows = (L.players[pid]?.log ?? []).filter((r) => ok.has(r[0]));
  return rows.length ? cut(100 * rows.filter((r) => r[k] >= n).length, rows.length) : null;
}
// The 100% number (22 Dec 2026, Nate: "add a 100% number that he will go over"): the fewest he has had in any of his
// games for this team before tip-off, so he reached it in every one ([number, games]). His record, not a promise.
function everyGame(g, teamId, pid, stat) {
  const gs = g && teamGames(teamId, g.start);
  const L = logFiles.get(teamId);
  if (!gs || !L) return null;
  const ok = new Set(gs.map((x) => x.i));
  const v = (L.players[pid]?.log ?? []).filter((r) => ok.has(r[0])).map((r) => r[3 + ['pts', 'reb', 'ast'].indexOf(stat)]);
  return v.length ? [Math.min(...v), v.length] : null;
}
// Minutes formula (17 Dec 2026, Nate: "100 / 30 (your projected minutes) x Avg minutes"): 100 ÷ projected minutes
// (whole number, as shown) × his average minutes for this team before tip-off (team log), as hundredths of a %
// in whole numbers: cut(10000 × total minutes, projected × games). Also returns the average (hundredths).
function minutesPct(g, teamId, p) {
  const gs = g && teamGames(teamId, g.start);
  const L = logFiles.get(teamId);
  const m = Math.floor(p.min);
  if (!gs || !L || m < 1) return null;
  const ok = new Set(gs.map((x) => x.i));
  const rows = (L.players[p.id]?.log ?? []).filter((r) => ok.has(r[0]));
  if (!rows.length) return null;
  const total = rows.reduce((a, r) => a + r[2], 0);
  // Whole numbers (17 Dec 2026, Nate: "Avg 33 (not 33.36) 89%"): average cut to a whole number, then
  // 100 × that ÷ projected minutes, cut to a whole %.
  const avg = cut(total, rows.length);
  return { avg, pct: cut(100 * avg, m) };
}
const hund2 = (h) => `${Math.floor(h / 100)}.${String(h % 100).padStart(2, '0')}`;
const minutesPctHtml = (x) => !x ? '' : `<span class="minpct" title="100 ÷ projected minutes × his average minutes">Avg ${x.avg} · ${x.pct}%</span>`;
// Projection in the middle row (15 Dec 2026, Nate: "move your projection next to the middle and have a bracket with
// what percentage this player has scored your projection or higher… get rid of the red and green under/over
// percentage"): −miss safe, then the projection (reach %), then +over high.
function safeHtml(pid, stat, mu, actual, reach) {
  const x = safeParts(pid, stat, mu);
  const n0 = Number(whole(mu));
  const rp0 = reach ? reach(n0) : null;
  const proj = `<span class="srow prj"><b class="projnum">${n0}</b>${rp0 === null ? '' : ` <span class="reach" title="Share of his games this season reaching ${n0}">(${rp0}%)</span>`}</span>`;
  if (!x) return `<span class="sgrp">${proj}<span class="rng">no record</span></span>`;
  const rp = (n) => { const v = reach ? reach(n) : null; return v === null ? '' : ` <span class="reach" title="Share of his games this season reaching ${n}">(${v}%)</span>`; };
  // ✓/✗ removed from the boxes (15 Dec 2026, Nate: "take away the ✅ and ❌ and make it fit in the screen").
  const tick = (n) => rp(n);
  const minus = `<span class="srow"><span class="maxmiss" title="How far he finishes under Claude's projection on average when he goes under">−${x.miss}</span><span class="safenum" title="Safe number">${x.safe}</span>${tick(x.safe)}</span>`;
  const plus = x.over === null ? '' : `<span class="srow"><span class="avgover" title="How far he finishes over Claude's projection on average when he goes over">+${x.over}</span><span class="safenum" title="Projection plus his average over">${x.high}</span>${tick(x.high)}</span>`;
  return `<span class="sgrp">${minus}${proj}${plus}</span>`;
}

// Projected score card: both teams' scores (whole numbers), the total and the margin, with the betting line.
function scoreCard(g, away, home) {
  const c = g.claude;
  const a = Math.floor(c.away.score);
  const h = Math.floor(c.home.score);
  const line = c.line;
  const book = Number.isFinite(line?.overUnder) && Number.isFinite(line?.spread);
  const fav = (x) => (x > 0 ? home.code : x < 0 ? away.code : null);
  const margin = h === a ? 'Level' : `${esc(fav(h - a))} by ${Math.abs(h - a)}`;
  const bookMargin = !book ? '' : line.spread === 0 ? ' (book even)' : ` (book ${esc(line.spread < 0 ? home.code : away.code)} −${Math.abs(line.spread)})`;
  const box = (t, side, v) => `<div class="score-box" style="${colours(t)}"><span>${esc(t.code)} · ${side}</span><b>${v}</b></div>`;
  const parts = [`Stats model ${one(c.away.model)} – ${one(c.home.model)}`];
  if (c.away.market !== null) parts.push(`betting market ${one(c.away.market)} – ${one(c.home.market)}`);
  return `<section class="card"><h3 class="card-h">Projected score</h3>
    <div class="score-pair">${box(away, 'away', a)}${box(home, 'home', h)}</div>
    <p class="card-line">Total ${a + h}${book ? ` (book ${line.overUnder})` : ''} · ${margin}${bookMargin}</p>
    <p class="card-small">${parts.join(' · ')}</p></section>`;
}

// Changes tonight: players back from injury, and who's out.
function changesCard(g, away, home) {
  const c = g.claude;
  const back = [[away, c.away], [home, c.home]].flatMap(([t, side]) => side.players.filter(isBack).map((p) => `<span class="chip back">Back: ${esc(p.name)} · ${esc(t.code)} · missed ${p.missed}</span>`));
  const outs = [[away, c.away], [home, c.home]].filter(([, side]) => side.out.length).map(([t, side]) => `<span class="chip">Out ${esc(t.code)}: ${side.out.map((o) => esc(o.name)).join(', ')}</span>`);
  const chips = [...back, ...outs];
  return chips.length ? `<section class="card"><h3 class="card-h">Changes tonight</h3><div class="chips">${chips.join('')}</div></section>` : '';
}

// Players view (7 Dec 2026): each team's players projected 15+ minutes, by projected minutes, with PTS/REB/AST and
// the likely range; tapping one opens his projection page.
// Starters / Bench switch (10 Dec 2026, Nate: "get rid of the bench players. They still get projections I just
// don't want to see them. Maybe have a bench button instead"): the Players view shows one group at a time.
const GROUP_KEY = 'playerGroup';
// Every player in the game (both teams) in the Players view's order; used by the view and by swiping.
// Each entry carries `v`, the figure it is ordered by (highest first, players without one last, ties by minutes).
const byOrder = (a, b) => b.v - a.v || b.tie - a.tie || b.p.min - a.p.min;
function mixedPlayers(g, away, home, how, players = byMinutes) {
  const [st, by] = how.split('-');
  // % ties go to the bigger number (23 Dec 2026, Nate: "if there is a tie it ranks it by the highest safe stat"), then minutes.
  const tie = ({ p }) => {
    if (by === 'prjp') return Number(whole(p[st]));
    if (by !== 'safep' && by !== 'highp') return 0;
    const x = safeParts(p.id, st, p[st]);
    return (by === 'safep' ? x?.safe : x?.high) ?? -1;
  };
  const value = ({ p, t, side }) => {
    if (how === 'min') return p.min;
    if (['avgmin', 'minhi', 'minlo'].includes(how)) { const m = minutesPct(g, t.id, p); return !m ? -Infinity : how === 'avgmin' ? m.avg : how === 'minhi' ? m.pct : -m.pct; }
    if (how === 'off' || how === 'net') { const r = ratingOf(g, side, p.id); return r ? (how === 'off' ? r.off : r.off + defScore(r)) : -Infinity; }
    if (by === 'proj') return p[st];
    if (by === 'all') return everyGame(g, t.id, p.id, st)?.[0] ?? -1;
    const x = safeParts(p.id, st, p[st]);
    const n = by === 'prjp' ? Number(whole(p[st])) : !x ? null : by.startsWith('safe') ? x.safe : x.high;
    if (n === null || n === undefined) return -1;
    return by === 'safe' || by === 'high' ? n : reachPct(g, t.id, p.id, st, n) ?? -1;
  };
  return withGame(g, () => [[away, g.claude.away], [home, g.claude.home]]
    .flatMap(([t, side]) => players(side).map((p) => ({ p, t, side })))
    .map((x) => ({ ...x, v: value(x), tie: tie(x) }))
    .sort(byOrder));
}
const ORDER_NAMES = { proj: 'proj', safe: 'safe', high: 'high', prjp: 'proj %', safep: 'safe %', highp: 'high %', all: '100%' };
// All starters also sorts by minutes, offence and net (22 Dec 2026, Nate: "sort by highest minutes, and sort by highest +
// offense, and highest + net here"); game pages keep their own order (first projected points) when one of these is chosen.
const DAY_ORDERS = [['min', 'Minutes'], ['off', 'Offence'], ['net', 'Net'],
  // 22 Dec 2026, Nate: "highest avg minutes, highest minute %, lowest minute percentage" (the "Avg N · X%" under the minutes)
  ['avgmin', 'Avg min'], ['minhi', 'Min % high'], ['minlo', 'Min % low']];
const orderSwitch = (how, rows, extra = []) => `<div class="switch three psort" role="group" aria-label="Order">${extra.map(([k, name]) => `<button data-plsort="${k}" aria-pressed="${how === k}">${name}</button>`).join('')}${rows.map((w) => ['pts', 'reb', 'ast'].map((st) => `<button data-plsort="${st}-${w}" aria-pressed="${how === `${st}-${w}`}">${SHORT[st]} ${ORDER_NAMES[w]}</button>`).join('')).join('')}</div>`;
// One player's card, on a game's Players view and on All starters (which also names the opponent).
// Team leader tags (26 Dec 2026, Nate's request): worked out once per team and game, then kept.
const leaderCache = new WeakMap();
function leadersOf(g, teamId, side) {
  if (leaderCache.has(side)) return leaderCache.get(side);
  const gs = teamGames(teamId, g.start);
  if (!gs) return teamLeaders(side.players, {}, 0);
  const ok = new Set(gs.map((x) => x.i));
  const all = Object.fromEntries(Object.entries(logFiles.get(teamId).players).map(([id, x]) => [id, x.log ?? []]));
  const pool = leaderPool(side.players, all, ok, teamById(teamId).roster);
  const logs = Object.fromEntries(Object.entries(all).map(([id, log]) => [id, log.filter((r) => ok.has(r[0]))]));
  const l = { ...teamLeaders(pool, logs, gs.length), logs };
  leaderCache.set(side, l);
  return l;
}
function leaderTags(g, teamId, side, pid) {
  const l = leadersOf(g, teamId, side);
  // his actual season total or average beside each stat (26 Dec 2026, Nate's request), averages cut to 2 decimals
  const rows = l.logs?.[pid] ?? [];
  const figure = (kind, s) => { const n = rows.reduce((x, r) => x + r[3 + ['pts', 'reb', 'ast'].indexOf(s)], 0); return kind === 'total' ? n : hundredths(cut(100 * n, rows.length)); };
  const tag = (kind, label) => { const got = ['pts', 'reb', 'ast'].filter((s) => l[kind][s].includes(pid)); return got.length ? `<span class="lead ${kind}">${label} ${got.map((s) => `${SHORT[s]} ${figure(kind, s)}` + (l[kind][s].length > 1 ? ' (tie)' : '')).join(' · ')}</span>` : ''; };
  const html = tag('total', 'Team\'s most this season') + tag('avg', 'Team\'s best average');
  return html ? `<span class="leads">${html}</span>` : '';
}
function playerCard(g, { p, t, side }, showOpp = false) {
  return withGame(g, () => {
    const actual = g.final ? g.final.actual[p.id] : undefined;
    const every = (s) => { const e = everyGame(g, t.id, p.id, s); return e ? `<span class="every" title="He reached this in all ${e[1]} of his games this season"><span class="evnum">${e[0]}</span> <span class="reach">${e[1]}/${e[1]}</span></span>` : ''; };
    const stat = (s) => `<span class="pstat"><small>${SHORT[s]}</small>${every(s)}${safeHtml(p.id, s, p[s], actual?.[LADDER_STATS.indexOf(s)], (n) => reachPct(g, t.id, p.id, s, n))}</span>`;
    const got = !g.final ? '' : actual ? `<p class="pgot">Got ${actual[0]} pts · ${actual[1]} reb · ${actual[2]} ast</p>` : '<p class="pgot">Didn\'t play</p>';
    const opp = !showOpp ? '' : `${t.id === g.homeId ? 'v' : '@'} ${esc(teamById(t.id === g.homeId ? g.awayId : g.homeId).code)} · `;
    return `<a class="pcard" href="#/game/${g.id}/player/${p.id}"><span class="ptop"><span class="pname">${pill(t)} ${esc(p.name)}<span class="prole">${opp}${roleTag(p)}${tagOf(p)}${backTag(p)}</span>${ratingLine(ratingOf(g, side, p.id))}</span><span class="pmin"><span><b>${Math.floor(p.min)}</b> MIN</span>${minutesPctHtml(minutesPct(g, t.id, p))}</span></span>${leaderTags(g, t.id, side, p.id)}<span class="pstats">${stat('pts')}${stat('reb')}${stat('ast')}</span>${spotLine(g, t.id, p.id)}${got}</a>`;
  });
}
const CARD_LEGEND = `<p class="legend notes"><span>Purple tag = the starter with the most points, rebounds or assists in total for his team this season before this game. Teal tag = the starter with the best average (5+ games for the team). The number beside each stat is his actual total or average for this team, before this game. Bench players don\'t count. If the real leader is out of this game, nobody gets the tag; (tie) = level with another starter</span><span>Big number = projected minutes</span><span>Blue = the 100% number: he reached it in every game for his team this season before this one (25/25 = all 25 games). It isn\'t a promise; fewer games means less to go on</span><span>Red = how far he finishes under Claude\'s projection on average when he goes under; gold = the safe number (projection minus red)</span><span>Green = how far he finishes over Claude\'s projection on average when he goes over; the second gold number = projection plus green</span><span>Middle number = Claude\'s projection; (N%) = share of his games this season he reached that number</span><span>Proj = highest projection; safe = highest gold safe number (red row); high = highest gold high number (green row); proj % / safe % / high % = highest (N%) beside the projection, the safe number or the high number; 100% = highest blue number</span><span>Home / Away line = his average in only the games like this one: same home or away, same rest for his team (back-to-back, 1, 2 or 3+ days), with how many games that is</span><span>Off / Def = his offence and defence scores (points per 100 possessions v his team\'s usual with him on court); plus is good for both</span></p>`;
function playersView(g, away, home) {
  const c = g.claude;
  const how = readStored(PSORT_KEY, PSORT_VALUES, 'pts-proj');
  const group = readStored(GROUP_KEY, ['starters', 'quarters', 'signals'], 'starters');
  // Both teams in one list (15 Dec 2026, Nate: "I don't want the teams separated… sort the highest percentage of
  // overs and unders and all players in the game"): every player in the game in the chosen order, team tag on each card.
  // Bench players hidden (15 Dec 2026, Nate: "make the bench players disappear. Make sure to give them projections but
  // I don't want to see them"): only starters are listed; bench players are still projected (team totals, Quarters).
  const cards = mixedPlayers(g, away, home, how).filter(({ p }) => p.starter).map((x) => playerCard(g, x)).join('');
  const both = `<section class="team-card"><h3 class="team-head"><span>${esc(away.code)} @ ${esc(home.code)}</span><small>${esc(away.code)} ${Math.floor(c.away.score)} · ${esc(home.code)} ${Math.floor(c.home.score)}</small></h3>${cards || '<p class="none">No players projected 15+ minutes</p>'}</section>`;
  return `
    <div class="switch three" role="group" aria-label="Players shown"><button data-group="starters" aria-pressed="${group === 'starters'}">Players</button><button data-group="quarters" aria-pressed="${group === 'quarters'}">Quarters</button><button data-group="signals" aria-pressed="${group === 'signals'}">90%</button></div>
    ${group === 'quarters' ? quartersView(g, away, home) : group === 'signals' ? signalsView(g) : `${orderSwitch(how, ['proj', ...REACH_SORTS])}${both}`}
    ${group !== 'starters' ? '' : CARD_LEGEND}
    ${g.lineup?.confirmed && Object.keys(g.props ?? {}).length ? '<p class="working">Points, rebounds and assists mix Claude\'s formula with Sportsbet\'s figure for each player (the point its ladder makes 50/50, where it has one): 75% Sportsbet for points and assists, 60% for rebounds. Tested on 320 games this season: misses about 4% smaller for points and 2–3% for rebounds and assists.</p>' : ''}
    <a class="upcoming-link" href="#/accuracy"><span>How accurate is it?</span><span class="gp">›</span></a>`;
}


// Quarters (15 Dec 2026, Nate: "for every player go back until the start of the season and write in how many points,
// rebounds, and assists they get in every quarter. Lowest amount in red and highest amount in green avg in gold"):
// every player in the game (projected 15+ min, by projected minutes), each quarter's lowest, average and highest
// for PTS/REB/AST from his games for this team before this tip-off (play-by-play quarter lines). Average =
// cut(100 × total, games), 2 decimals.
function quarterLines(g, teamId, pid) {
  const L = logFiles.get(teamId);
  const gs = teamGames(teamId, g.start);
  if (!L || !gs) return [];
  const ok = new Set(gs.map((x) => x.i));
  return (L.players[pid]?.log ?? []).filter((r) => ok.has(r[0]) && r[7]).map((r) => r[7]);
}
// Order buttons (15 Dec 2026, Nate: "Add sort buttons for highest total in each stat"): Minutes (default) or the
// highest gold Total for PTS / REB / AST, within each team; players with no quarter records last.
const QSORT_KEY = 'quarterTotalSort';
const QSORT_VALUES = ['min', 'pts', 'reb', 'ast'];
const quarterTotal = (qs, k) => [0, 1, 2, 3].reduce((a, q) => a + cut(100 * qs.reduce((b, x) => b + x[q][k], 0), qs.length), 0);
function quartersView(g, away, home) {
  const qsort = readStored(QSORT_KEY, QSORT_VALUES, 'min');
  const hund = (h) => `${Math.floor(h / 100)}.${String(h % 100).padStart(2, '0')}`;
  const card = ({ p, t }) => {
    const qs = quarterLines(g, t.id, p.id);
    const head = `<span class="ptop"><span class="pname">${pill(t)} ${esc(p.name)}<span class="prole">${roleTag(p)}</span></span><span class="pmin"><b>${qs.length}</b> games</span></span>`;
    if (!qs.length) return `<a class="pcard" href="#/game/${g.id}/player/${p.id}">${head}<p class="pgot">No quarter records for this team yet</p></a>`;
    const rows = [0, 1, 2, 3].map((q) => `<tr><th>Q${q + 1}</th>${[0, 1, 2].map((k) => {
      const v = qs.map((x) => x[q][k]);
      const tot = v.reduce((a, b) => a + b, 0);
      return `<td><span class="qlo">${Math.min(...v)}</span> <span class="qav">${hund(cut(100 * tot, v.length))}</span> <span class="qhi">${Math.max(...v)}</span></td>`;
    }).join('')}</tr>`).join('');
    // Total row (15 Dec 2026, Nate: "an extra row after Q4 that is the total for all the averages"): gold = the four
    // gold averages added up; red / green = his lowest / highest Q1–Q4 game total.
    const total = `<tr class="qtot"><th>Total</th>${[0, 1, 2].map((k) => {
      const games = qs.map((x) => [0, 1, 2, 3].reduce((a, q) => a + x[q][k], 0));
      const avgSum = quarterTotal(qs, k);
      return `<td><span class="qlo">${Math.min(...games)}</span> <span class="qav">${hund(avgSum)}</span> <span class="qhi">${Math.max(...games)}</span></td>`;
    }).join('')}</tr>`;
    // Got row (15 Dec 2026, Nate: "add what they actually got under the total avg"): finished games only, his
    // points, rebounds and assists in the game (box score, overtime included).
    const act = g.final ? g.final.actual[p.id] : undefined;
    const gotRow = !g.final ? '' : `<tr class="qgot"><th>Got</th>${act ? [0, 1, 2].map((k) => `<td><b>${act[k]}</b></td>`).join('') : '<td colspan="3">Didn\'t play</td>'}</tr>`;
    return `<a class="pcard" href="#/game/${g.id}/player/${p.id}">${head}<table class="qtab"><thead><tr><th></th><th>PTS</th><th>REB</th><th>AST</th></tr></thead><tbody>${rows}${total}${gotRow}</tbody></table></a>`;
  };
  // Separated by team (15 Dec 2026, Nate): away team first, then home, each by projected minutes.
  const teamCard = (t, side) => {
    let ps = byMinutes(side);
    if (qsort !== 'min') {
      const k = ['pts', 'reb', 'ast'].indexOf(qsort);
      const val = (p) => { const qs = quarterLines(g, t.id, p.id); return qs.length ? quarterTotal(qs, k) : -1; };
      ps = ps.map((p) => ({ p, v: val(p) })).sort((a, b) => b.v - a.v || b.p.min - a.p.min).map((x) => x.p);
    }
    const cards = ps.map((p) => card({ p, t })).join('');
    return `<section class="team-card"><h3 class="team-head"><span>${pill(t)} ${esc(t.name ?? t.code)}</span><small>By quarter</small></h3>${cards || '<p class="none">No players projected 15+ minutes</p>'}</section>`;
  };
  const btns = `<div class="switch four psort" role="group" aria-label="Order">${QSORT_VALUES.map((v) => `<button data-qtsort="${v}" aria-pressed="${qsort === v}">${v === 'min' ? 'Minutes' : `${SHORT[v]} total`}</button>`).join('')}</div>`;
  return `${btns}${teamCard(away, g.claude.away)}${teamCard(home, g.claude.home)}
    <p class="legend notes"><span><b class="qlo">Red</b> = his lowest in that quarter this season</span><span><b class="qav">Gold</b> = his average in that quarter (2 decimals, cut)</span><span><b class="qhi">Green</b> = his highest in that quarter</span><span>Total = Q1 to Q4: gold is the four averages added up, red / green his lowest / highest whole game (overtime left out)</span><span>Got = what he actually had in this game (finished games, overtime included)</span><span>Minutes = by projected minutes; PTS / REB / AST total = highest gold Total first</span><span>From his games for this team before this game's tip-off (overtime left out). Big number = games counted.</span></p>`;
}

// All starters (22 Dec 2026, Nate: "get rid of sb 90% and odds… the daily tables and all bets tables. I want it replaced
// with a button that allows me to sort every game and starting player mixed"): one page per Melbourne day with every
// starter from every game of that day in one list, the Players view's cards and its order (same remembered choice).
// One formatter, and each date worked out once: making them again for every player took seconds per tap.
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const dayKeys = new Map();
function dayKey(iso) {
  if (!dayKeys.has(iso)) dayKeys.set(iso, dayFmt.format(new Date(iso)));
  return dayKeys.get(iso);
}
const dayGames = (key) => todaysGames().filter((g) => dayKey(g.start) === key).sort((a, b) => a.start.localeCompare(b.start));
const dayLink = (key, n) => `<a class="upcoming-link day-link" href="#/day/${key}"><span>All starters</span><span class="gp">${n} game${n === 1 ? '' : 's'} mixed · sortable ›</span></a><a class="upcoming-link day-link" href="#/best/${key}"><span>Best players</span><span class="gp">tagged ladders ›</span></a><a class="upcoming-link day-link" href="#/signals/${key}"><span>90% signals</span><span class="gp">5+ to 30+ points, rebounds, assists ›</span></a><a class="upcoming-link day-link" href="#/matchups/${key}"><span>By position</span><span class="gp">form, matchups and best bets ›</span></a>`;
// Team leaders (26 Dec 2026, Nate: "a separate page… just the players with the tags", then "like it like this
// [the Upcoming games list] for all games and the tags don't drop off"): every game of the season by day; a game
// opens with only the starters who hold a leader tag, and each day has one page with all its games' tagged players.
const tagsLink = (key, n) => `<a class="upcoming-link day-link" href="#/tags/${key}"><span>All tagged players</span><span class="gp">${n} game${n === 1 ? '' : 's'} ›</span></a>`;
function leadersPage() {
  return `${bar('Team leaders', '#/', 'Tap a game for its tagged players')}${gamesList('leaders', tagsLink)
    ?? '<p class="message">No games yet. The list refreshes with each nightly update.</p>'}`;
}
// One game's tagged starters, away team first, then by projected minutes.
function leadersSection(g) {
  const away = teamById(g.awayId);
  const home = teamById(g.homeId);
  const head = `<h3 class="team-head"><a href="#/game/${g.id}">${esc(away.code)} @ ${esc(home.code)} ›</a><small>${g.final ? `Final ${g.final.score[g.awayId]} – ${g.final.score[g.homeId]}` : g.started ? 'Started' : startText(g.start)}</small></h3>`;
  const none = (text) => `<section class="team-card">${head}<p class="none">${text}</p></section>`;
  if (g.split) return none('Couldn\'t load this game');
  if (!g.claude || !lineupReady(g)) return none(`Tags show once the lineup is in${g.claude ? `, from ${checkFrom(g)}` : ''}.`);
  const cards = [[away, g.claude.away], [home, g.claude.home]].flatMap(([t, side]) => startersOf(side)
    .filter((p) => leaderTags(g, t.id, side, p.id)).sort((a, b) => b.min - a.min).map((p) => playerCard(g, { p, t, side })));
  return cards.length ? `<section class="team-card">${head}${cards.join('')}</section>` : none('Nobody has a tag in this game');
}
function leadersGamePage(g) {
  return `${bar(`Team leaders · ${teamById(g.awayId).code} @ ${teamById(g.homeId).code}`, '#/leaders', startText(g.start))}${gameNav(g, 'leaders')}${leadersSection(g)}${CARD_LEGEND}`;
}
// Starting fives together (29 Dec 2026, Nate: "I want a separate page… each players averages when playing together
// this season. So you only count the games all starting players started together"): the season's games by day; a game
// shows each team's five starters with their averages (2 decimals, cut), and the assists they give each other, over
// only the games before it that all five started (docs/together.js).
function togetherPage() {
  return `${bar('Starting fives together', '#/', 'Tap a game for each starting five')}${gamesList('together', () => '')
    ?? '<p class="message">No games yet. The list refreshes with each nightly update.</p>'}`;
}
function lastName(name) {
  const w = name.split(' ');
  return esc(/^(jr\.?|sr\.?|i{2,3}|iv)$/i.test(w.at(-1)) && w.length > 2 ? w.slice(-2).join(' ') : w.slice(1).join(' ') || name);
}
function togetherGamePage(g) {
  const hund = (n, d) => { const h = cut(100 * n, d); return `${Math.floor(h / 100)}.${String(h % 100).padStart(2, '0')}`; };
  const section = (t, side) => {
    const label = lineupTag(g, side);
    const head = (small) => `<h3 class="team-head"><span>${pill(t)} ${esc(t.name ?? t.code)}${label && `<br>${label}`}</span><small>${small}</small></h3>`;
    const five = side.players.filter((p) => p.starter).sort((a, b) => b.min - a.min);
    const L = logFiles.get(t.id);
    const before = teamGames(t.id, g.start);
    const sp = L && before ? startingPositions(L.players, before.map((x) => x.i), L.lineups, L.games.map((x) => x[0])) : null;
    const pos = sp?.of(five.map((p) => p.id), g.id) ?? {};
    const tag = (p) => (pos[p.id] ? `<span class="postag">${pos[p.id]}</span>` : '');
    const names = five.map((p) => `${lastName(p.name)}${pos[p.id] ? ` (${pos[p.id]})` : ''}`).join(', ');
    // Which starting positions get the most points, rebounds and assists (29 Dec 2026, Nate), docs/positions.js
    const byPos = sp?.games ? `<h4 class="passhead">Most by position, a game</h4><div class="posrank">${['Points', 'Rebounds', 'Assists'].map((label, c) => {
      const list = POSITIONS.map((k) => ({ k, v: sp.total[k][c] })).sort((a, b) => b.v - a.v);
      return `<div><small>${label}</small>${list.map((x) => `<span class="${x.v === list[0].v ? 'top' : ''}"><b>${x.k}</b>${hund(x.v, sp.games)}</span>`).join('')}</div>`;
    }).join('')}</div><p class="none few">Whoever started there, over ${sp.games} game${sp.games === 1 ? '' : 's'} this season.</p>` : '';
    if (!L || !before) return `<section class="team-card">${head('')}<p class="none">Couldn't load this team's games</p></section>`;
    if (five.length !== 5) return `<section class="team-card">${head('')}${byPos}<p class="none">Only ${five.length} of the five starters are known to the app for this game (${names}). The other is usually a player who has just joined the team.</p></section>`;
    const r = together(five.map((p) => p.id), L.players, before.map((x) => x.i), (i) => sp.of(five.map((p) => p.id), L.games[i][0]), pos);
    const movedNote = r.moved ? `<p class="none few">${r.moved} other game${r.moved === 1 ? '' : 's'} they started together ${r.moved === 1 ? "isn't" : "aren't"} counted: not everyone was in tonight's position.</p>` : '';
    const n = r.games.length;
    if (!n) return `<section class="team-card">${head('0 games together')}${byPos}<p class="none">${r.moved ? `These five hadn't started a game in these exact positions this season before this one: ${names}.` : `These five hadn't started a game together this season before this one: ${names}.`}</p>${movedNote}</section>`;
    const wins = before.filter((x) => r.games.includes(x.i) && x.won).length;
    // Green when his average with this five is below his position's number at the top (29 Dec 2026, Nate: "a green
    // tag for when a player goes under the number at the top"), on the figures as shown: these tend to go up.
    const under = (p, v, c) => c > 0 && sp.games > 0 && pos[p.id] && cut(100 * v, n) < cut(100 * sp.total[pos[p.id]][c - 1], sp.games);
    const rows = five.map((p) => `<tr><th>${tag(p)}<a href="#/game/${g.id}/player/${p.id}">${lastName(p.name)}</a></th>${r.rows[p.id].total.map((v, c) => c === 0 ? '' : `<td>${under(p, v, c) ? `<span class="beat">${hund(v, n)}</span>` : hund(v, n)}</td>`).join('')}</tr>`).join('');
    return `<section class="team-card">${head(`${n} game${n === 1 ? '' : 's'} together<br>won ${wins}, lost ${n - wins}`)}${byPos}
      <h4 class="passhead">Tonight's five together, a game</h4>
      ${n < 5 ? `<p class="none few">Only ${n} game${n === 1 ? '' : 's'}, so these averages can be a long way off.</p>` : ''}${movedNote}
      <table class="qtab fivetab"><thead><tr><th></th><th>PTS</th><th>REB</th><th>AST</th></tr></thead><tbody>${rows}</tbody></table></section>`;
  };
  const top = `${bar(`${teamById(g.awayId).code} @ ${teamById(g.homeId).code} · fives together`, '#/together', startText(g.start))}${gameNav(g, 'together')}`;
  if (!g.claude?.home) return `${top}<p class="message">No starting fives are saved for this game.</p>`;
  if (!lineupReady(g)) return `${top}<p class="message">The starting fives show once the lineups are in, from ${checkFrom(g)}.</p>`;
  return `${top}${section(teamById(g.awayId), g.claude.away)}${section(teamById(g.homeId), g.claude.home)}
    <p class="legend notes"><span>Every number is an average over only the games this season, before this one, that all five of these players started together, each in the same position as in this game (2 decimals, cut).</span><span>If one starter is different, or two players swap positions, it's a different five with its own games.</span><span>Positions come from RotoWire's lineup for the game. Where it has none (before December), the app goes by where each player usually lines up. "Most by position" counts starters only, in every game this season before this one.</span><span><b class="beat">Green</b> = with this five he averages less than his position's number at the top, so he has room to go up. This season green numbers were beaten about 56% of the time and the others 32%.</span></p>
    <a class="upcoming-link" href="#/game/${g.id}"><span>Open the full game</span><span class="gp">›</span></a>`;
}
// By position (2 Jan 2027, Nate: "what teams give up the most points, rebounds, and assists to point guards, shooting
// guards, small forwards, power forwards, and centers. Then also the other way around"): all 30 teams, what the other
// team's starter at each position averages against them, or what their own starter there averages (docs/positions.js).
const POS_KEYS = { side: 'positionSide', stat: 'positionStat', sort: 'positionSort' };
const POS_NAMES = { PG: 'Point guards', SG: 'Shooting guards', SF: 'Small forwards', PF: 'Power forwards', C: 'Centers' };
function positionsPage() {
  const side = readStored(POS_KEYS.side, ['gives', 'gets'], 'gives');
  const stat = readStored(POS_KEYS.stat, PROJ_STATS, 'pts');
  const [by, dir] = readStored(POS_KEYS.sort, POSITIONS.flatMap((k) => [`${k}-high`, `${k}-low`]), 'PG-high').split('-');
  const c = PROJ_STATS.indexOf(stat);
  const head = bar('By position', '#/', 'What each team gives up and gets');
  const rows = data.teams.filter((t) => t.byPosition?.[side]?.games).map((t) => {
    const { games, total } = t.byPosition[side];
    return { t, games, v: Object.fromEntries(POSITIONS.map((k) => [k, cut(100 * total[k][c], games)])) };
  });
  if (!rows.length) return `${head}<p class="message">These figures appear after the next nightly update.</p>`;
  const num = (h) => `${Math.floor(h / 100)}.${String(h % 100).padStart(2, '0')}`;
  const ends = Object.fromEntries(POSITIONS.map((k) => [k, [Math.max(...rows.map((r) => r.v[k])), Math.min(...rows.map((r) => r.v[k]))]]));
  const who = (k, v) => `${rows.filter((r) => r.v[k] === v).map((r) => pill(r.t)).join(' ')} <b>${num(v)}</b>`;
  const button = (key, v, label, now) => `<button data-posset="${key}:${v}" aria-pressed="${now === v}">${label}</button>`;
  rows.sort((a, b) => (dir === 'low' ? a.v[by] - b.v[by] : b.v[by] - a.v[by]) || a.t.code.localeCompare(b.t.code));
  const verb = side === 'gives' ? 'Gives up' : 'Gets';
  const name = LONG[stat].toLowerCase();
  return `${head}
    <div class="switch" role="group" aria-label="Side">${button('side', 'gives', 'Teams give up', side)}${button('side', 'gets', 'Teams get', side)}</div>
    <div class="switch three" role="group" aria-label="Stat">${PROJ_STATS.map((s) => button('stat', s, LONG[s], stat)).join('')}</div>
    <section class="stat posfirst"><h3>${side === 'gives' ? `Who gives up the most ${name}` : `Who gets the most ${name}`}</h3>
      <table class="short postab posends"><thead><tr><th>${side === 'gives' ? 'Gives up to' : 'Gets from its'}</th><th>Most</th><th>Least</th></tr></thead>
      <tbody>${POSITIONS.map((k) => `<tr><th scope="row">${POS_NAMES[k]}</th><td>${who(k, ends[k][0])}</td><td>${who(k, ends[k][1])}</td></tr>`).join('')}</tbody></table></section>
    <section class="stat"><h3>All teams, ${name} a game</h3>
      <table class="short postab"><thead><tr><th>${verb}</th>${POSITIONS.map((k) => `<th scope="col" data-posset="sort:${k}-${by === k && dir === 'high' ? 'low' : 'high'}" aria-sort="${by !== k ? 'none' : dir === 'high' ? 'descending' : 'ascending'}">${k}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r) => `<tr><th scope="row"><a href="#/team/${r.t.id}">${pill(r.t)}</a></th>${POSITIONS.map((k) => `<td class="${k === by ? 'avg' : ''}"><span class="${r.v[k] === ends[k][0] ? 'pmost' : r.v[k] === ends[k][1] ? 'pleast' : ''}">${num(r.v[k])}</span></td>`).join('')}</tr>`).join('')}</tbody></table></section>
    <p class="legend notes"><span>${side === 'gives' ? "<b>Teams give up</b> = what the other team's starter in that position averages against them." : '<b>Teams get</b> = what their own starter in that position averages, whoever started there.'} Starters only, every game this season, 2 decimals, cut.</span><span>Tap PG, SG, SF, PF or C to sort by it, highest first. Tap it again for lowest first.</span><span><b class="pmost">Gold</b> = the most in that position, <b class="pleast">blue</b> = the least.</span><span>Positions come from RotoWire's lineups. For games before December, the app goes by where each player usually lines up. Updated every night.</span></p>`;
}
// By position for one day's games (2 Jan 2027, Nate: "make this a page in upcoming games", then "add that to this
// page. But I want the games to be swipable not just one big list"): one game at a time, each starter with his
// averages over his last 5, 10 and 20 games, Claude's projection, Sportsbet's line and what the team he faces gives
// up to his position (g.form, g.posGives, all from before the game), under the day's best bets (data.formBets).
const POS_MIN_GAMES = 5; // no soft / tough colours until the opponent has this many games
const dec1 = (h) => `${Math.floor(h / 100)}.${Math.floor((h % 100) / 10)}`;
// One suggested bet: over Sportsbet's line, then its two ladder versions. g = its game; link = where a tap goes.
function betRow(b, label, g, link) {
  const got = b.got ?? g?.final?.actual?.[b.id]?.[RUNG_STATS.indexOf(b.stat)];
  const done = b.result || g?.final;
  const mark = (hit) => (got === undefined ? '' : `<b class="${hit ? 'hit' : 'miss'}">${hit ? '✓' : '✗'}</b>`);
  const out = g && !g.split && !done && g.claude && !startersOf(g.claude[b.teamId === g.homeId ? 'home' : 'away']).some((p) => p.id === b.id);
  const won = got > b.line;
  const res = done ? (got === undefined ? 'Didn\'t play' : `<b class="${won ? 'hit' : 'miss'}">Got ${got} ${won ? '✓' : '✗'}</b>`) : out ? '<b class="miss">Not starting now</b>' : '';
  const alt = [['safer', 'Safer'], ['bigger', 'Pays more']].filter(([k]) => b[k]).map(([k, n]) => `<span>${n}: <b>${b[k].n}+</b> $${b[k].price.toFixed(2)} ${done ? mark(got >= b[k].n) : ''}</span>`).join('');
  return `<li><a href="${link}"${link.startsWith('#/matchups') ? ' data-replace' : ''}>${pill(teamById(b.teamId))}<span><small>${label}</small><b>${esc(b.name)}</b> over ${b.line} ${LONG[b.stat].toLowerCase()}</span><span class="fprice">$${b.price.toFixed(2)}${res && `<br>${res}`}</span></a>${alt ? `<div class="falt">${alt}</div>` : ''}</li>`;
}
const statLabel = (b) => `Best ${LONG[b.stat].toLowerCase()} bet${b.clear ? '' : ' · next closest'}`;
function gameBetsCard(g) {
  const why = !lineupReady(g) ? (g.started ? '' : `Picked once the line up and Sportsbet's lines are in, from ${checkFrom(g)}.`)
    : !Object.keys(g.props ?? {}).length ? 'No Sportsbet lines for this game.' : 'No bets for this game: every line is in a red matchup or the players are too new.';
  if (!g.gameBets?.length && !why) return '';
  return `<section class="team-card"><h3 class="team-head"><span>Best 3 bets in this game</span></h3>${g.gameBets?.length
    ? `<ul class="fbets">${g.gameBets.map((b, i) => betRow(b, `${i + 1}${b.clear ? ' · clearly over the line' : ' · next closest'}`, g, `#/game/${g.id}/player/${b.id}`)).join('')}</ul>${g.statBets?.length ? `<h4 class="fsub">Best points, rebounds and assists bet</h4><ul class="fbets">${g.statBets.map((b) => betRow(b, statLabel(b), g, `#/game/${g.id}/player/${b.id}`)).join('')}</ul>` : ''}` : `<p class="none few">${why}</p>`}</section>`;
}
function formCard(key, games) {
  const m = data.formBets?.days?.[key];
  const card = (small, body) => `<section class="team-card"><h3 class="team-head"><span>Best bets of the day</span><small>${small}</small></h3>${body}</section>`;
  if (!m) {
    const why = games.every((g) => g.started) ? 'None for this day: it needs Sportsbet\'s lines.'
      : 2 * games.filter((g) => lineupReady(g) && Object.keys(g.props ?? {}).length).length >= games.length ? 'No bets so far today.'
        : `Picked once the line ups and Sportsbet's lines are in${games.some((g) => !g.started && !lineupReady(g)) ? `, from ${checkFrom(games.find((g) => !g.started && !lineupReady(g)))}` : ''}.`;
    return card('', `<p class="none few">${why}</p>`);
  }
  const rows = m.picks.map((b, i) => betRow(b, i ? `Backup ${i}` : 'Best bet', games.find((x) => x.id === b.game), `#/matchups/${key}/${b.game}`)).join('');
  const { best, three, game, dayStat, gameStat } = data.formBets.record;
  const back = (r) => `$${Math.floor(r.back / r.n / 100)}.${String(Math.floor(r.back / r.n) % 100).padStart(2, '0')}`;
  const cell = (r) => (r.n ? `<td>${r.won}/${r.n}<small>back ${back(r)}</small></td>` : '<td>—</td>');
  const table = best.main.n ? `<table class="qtab fivetab posmatch"><thead><tr><th>Record so far</th><th>The line</th><th>Safer</th><th>Pays more</th></tr></thead><tbody>
    ${[['Best bet', best], ['All three', three], ['Each game\'s 3', game], ...RUNG_STATS.map((s) => [`Day\'s ${LONG[s].toLowerCase()}`, dayStat[s]]), ...RUNG_STATS.map((s) => [`Game\'s ${LONG[s].toLowerCase()}`, gameStat[s]])].map(([n, r]) => `<tr><th>${n}</th>${['main', 'safer', 'bigger'].map((k) => cell(r[k])).join('')}</tr>`).join('')}</tbody></table>` : '';
  const byStat = m.stats?.length ? `<h4 class="fsub">Best points, rebounds and assists bet of the day</h4><ul class="fbets">${m.stats.map((b) => betRow(b, statLabel(b), games.find((x) => x.id === b.game), `#/matchups/${key}/${b.game}`)).join('')}</ul>` : '';
  return card(m.backfilled ? 'worked out afterwards' : `🔒 ${new Intl.DateTimeFormat('en-AU', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(m.at)).replace(' ', '')}`, `<ul class="fbets">${rows}</ul>${byStat}${table}`);
}
function matchupsPage(key, id) {
  const games = dayGames(key);
  const g = games.find((x) => x.id === id) ?? games[0];
  const dayName = games.length ? new Intl.DateTimeFormat('en-AU', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'long' }).format(new Date(games[0].start)) : key;
  const head = bar(`By position · ${dayName}`, '#/upcoming');
  if (!g) return `${head}<p class="message">No games on this day.</p>`;
  if (g.split) return `${head}<p class="message">Couldn't load this game. Check your connection and try again.</p>`;
  const i = games.indexOf(g);
  const nav = games.length < 2 ? '' : `<nav class="game-nav" aria-label="Other games">
    <a href="#/matchups/${key}/${games.at(i - 1).id}" data-replace aria-label="Previous game">‹</a>
    <span>Game ${i + 1} of ${games.length} · swipe for more</span>
    <a href="#/matchups/${key}/${games[(i + 1) % games.length].id}" data-replace aria-label="Next game">›</a></nav>`;
  const side = (me, them) => {
    const t = teamById(g[`${me}Id`]);
    const opp = teamById(g[`${them}Id`]);
    const gives = g.posGives?.[them];
    const top = `<h4 class="passhead">${pill(t)} against ${pill(opp)} ${g.claude ? lineupTag(g, g.claude[me]) : ''}</h4>`;
    const five = g.claude && lineupReady(g) ? startersOf(g.claude[me]) : [];
    const pos = g.starterPos ?? {};
    const few = gives && gives.n < POS_MIN_GAMES ? `Only ${gives.n} ${opp.code} game${gives.n === 1 ? '' : 's'} so far. ` : '';
    const cell = ([v, rank]) => `<td><span class="${few ? '' : rank <= 5 ? 'soft' : rank >= 26 ? 'tough' : ''}">${cut(v, 100)}</span><small>${ordinal(rank)}</small></td>`;
    if (!five.length) {
      if (!gives) return `<div class="posside">${top}<p class="none">${opp.code} hadn't played a game before this one.</p></div>`;
      return `<div class="posside">${top}<table class="qtab fivetab posmatch"><thead><tr><th>${opp.code} gives up</th><th>PTS</th><th>REB</th><th>AST</th></tr></thead>
        <tbody>${POSITIONS.map((k) => `<tr><th><span class="postag">${k}</span></th>${gives[k].map(cell).join('')}</tr>`).join('')}</tbody></table>
        <p class="none few">${few}${g.started ? '' : `Players show once the line up is in, from ${checkFrom(g)}.`}</p></div>`;
    }
    const order = [...five].sort((a, b) => (POSITIONS.indexOf(pos[a.id]) - POSITIONS.indexOf(pos[b.id])) || b.min - a.min);
    const body = order.map((p) => {
      const f = g.form?.[p.id];
      const got = g.final?.actual?.[p.id];
      return `<tbody><tr class="fname"><th colspan="${g.final ? 8 : 7}">${pos[p.id] ? `<span class="postag">${pos[p.id]}</span>` : ''}<a href="#/game/${g.id}/player/${p.id}">${esc(p.name)}</a>${f && f.n < 20 ? ` <small>${f.n} game${f.n === 1 ? '' : 's'} so far</small>` : ''}</th></tr>
        ${RUNG_STATS.map((s, k) => {
          const line = g.props?.[p.id]?.[s]?.line;
          const fits = g.formBets?.some(([a, b]) => a === p.id && b === s);
          return `<tr${fits ? ' class="fits"' : ''}><th>${s.toUpperCase()}</th>${[0, 1, 2].map((c) => `<td>${f ? cut(f[s][c], 100) : '—'}</td>`).join('')}<td>${whole(p[s])}</td><td>${line ?? '—'}</td>${gives && pos[p.id] ? cell(gives[pos[p.id]][k]) : '<td>—</td>'}${g.final ? `<td class="fgot">${got ? got[k] : '—'}</td>` : ''}</tr>`;
        }).join('')}</tbody>`;
    }).join('');
    return `<div class="posside">${top}<table class="qtab fivetab posmatch formtab"><thead><tr><th></th><th>Last 5</th><th>Last 10</th><th>Last 20</th><th>Proj</th><th>SB</th><th>${opp.code} gives</th>${g.final ? '<th>Got</th>' : ''}</tr></thead>${body}</table>${few ? `<p class="none few">${few}</p>` : ''}</div>`;
  };
  // One whole number for each stat from the five things (g.form call), both teams' starters in one list.
  const inOrder = (me) => startersOf(g.claude[me]).sort((a, b) => (POSITIONS.indexOf(g.starterPos?.[a.id]) - POSITIONS.indexOf(g.starterPos?.[b.id])) || b.min - a.min);
  const calls = !g.claude || !lineupReady(g) ? '' : `<section class="team-card"><h3 class="team-head"><span>What each starter should get</span></h3>
    <table class="qtab fivetab calltab"><thead><tr><th></th><th>PTS</th><th>REB</th><th>AST</th></tr></thead>${['away', 'home'].map((me) => `<tbody>${inOrder(me).map((p, n) => {
      const got = g.final?.actual?.[p.id];
      const f = g.form?.[p.id];
      return `<tr${n ? '' : ' class="cteam"'}><th>${pill(teamById(g[`${me}Id`]))}<a href="#/game/${g.id}/player/${p.id}">${lastName(p.name)}</a></th>${RUNG_STATS.map((s, k) => `<td><b>${f?.call?.[k] ?? whole(p[s])}</b>${g.final ? `<small>${got ? `got ${got[k]}` : '—'}</small>` : ''}</td>`).join('')}</tr>`;
    }).join('')}</tbody>`).join('')}</table></section>`;
  return `${head}${nav}${calls}${gameBetsCard(g)}${formCard(key, games)}
    <section class="team-card"><h3 class="team-head"><a href="#/game/${g.id}">${teamById(g.awayId).code} @ ${teamById(g.homeId).code} ›</a><small>${g.final ? `Final ${g.final.score[g.awayId]} – ${g.final.score[g.homeId]}` : startText(g.start)}</small></h3>${side('away', 'home')}${side('home', 'away')}</section>
    <a class="upcoming-link" href="#/positions"><span>All 30 teams by position</span><span class="gp">gives up / gets ›</span></a>
    <p class="legend notes"><span><b>What each starter should get</b> = five things, decimals dropped: Claude's projection (half of it), his last 5, last 10 and last 20 averages (a tenth each), and the projection moved up or down by how much more or less than usual his opponent gives up to his position (a fifth).</span><span><b>Last 5, 10, 20</b> = his averages over that many of his games before this one. <b>Proj</b> = Claude's projection. <b>SB</b> = Sportsbet's line. All but Sportsbet's line have their decimals dropped; the gold rows and bets still use the full figures, so 4.6 shows as 4 but is over a 4.5 line.</span><span><b>Gives</b> = what the team he faces gives up a game to starters in his position, with its rank: 1st gives up the most. <b class="soft">Green</b> = one of the 5 softest, <b class="tough">red</b> = one of the 5 toughest.</span><span><b class="fitkey">Gold row</b> = Claude's projection is clearly over Sportsbet's line, and the matchup isn't red. Clearly means about 1 over a 10.5 line, 1.4 over a 20.5 line or 0.6 over a 3.5 line. On the first 29 days with lines these went over 6 times in 10; every line together went over a bit under half the time.</span><span><b>Best 3 bets in this game</b> = the overs where Claude's projection is furthest over the line for its size, one per player. If fewer than three are gold rows, "next closest" ones fill up the three. They can change until tip-off; the best points, rebounds and assists bets are the furthest over in each stat, so a player can be in both lists. The day's best bet is the player whose averages and projection are all over the line by the most; its two backups are the furthest projections over. The day's bets lock when the line ups and lines first come in.</span><span><b>Safer</b> = a lower ladder number for the same player. <b>Pays more</b> = the next one over his line. <b>Back</b> = what $1 on each returned: under $1.00 means they lost money.</span></p>`;
}
function leadersDayPage(key) {
  const games = dayGames(key);
  const dayName = games.length ? new Intl.DateTimeFormat('en-AU', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(games[0].start)) : key;
  return `${bar(`Team leaders · ${dayName}`, '#/leaders')}${dayNav(key, 'tags')}${games.map(leadersSection).join('') || '<p class="message">No games on this day.</p>'}${games.length ? CARD_LEGEND : ''}`;
}
// Swiping between daily tables (13 Dec 2026, Nate: "I also want to be able to swipe between daily tables"): every
// Melbourne day on the Games list, oldest to newest, wrapping round; replaces the history entry like game pages.
const allDays = () => [...new Set(todaysGames().map((g) => dayKey(g.start)))].sort();
function neighbourDay(key, step) {
  const days = allDays();
  const i = days.indexOf(key);
  return i === -1 || days.length < 2 ? null : days[(i + step + days.length) % days.length];
}
function dayNav(key, page = 'day') {
  const days = allDays();
  const i = days.indexOf(key);
  if (i === -1 || days.length < 2) return '';
  return `<nav class="game-nav" aria-label="Other days">
    <a href="#/${page}/${neighbourDay(key, -1)}" data-replace aria-label="Previous day">‹</a>
    <span>Day ${i + 1} of ${days.length} · swipe for more</span>
    <a href="#/${page}/${neighbourDay(key, 1)}" data-replace aria-label="Next day">›</a></nav>`;
}
// Every starter, including the few projected under 15 minutes (the game page's list leaves those off).
const startersOf = (side) => side.players.filter((p) => p.starter);
function dayPage(key) {
  const games = dayGames(key);
  const dayName = games.length ? new Intl.DateTimeFormat('en-AU', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(games[0].start)) : key;
  const ready = games.filter((g) => !g.split && g.claude && lineupReady(g));
  const how = readStored(PSORT_KEY, [...DAY_ORDERS.map(([k]) => k), ...PSORT_VALUES], 'pts-proj');
  const waiting = games.length - ready.length;
  const note = waiting ? `<p class="working">${waiting} game${waiting === 1 ? '' : 's'} not in the list ${ready.length ? 'yet ' : ''}(projections show once the lineup is in).</p>` : '';
  const list = ready.flatMap((g) => mixedPlayers(g, teamById(g.awayId), teamById(g.homeId), how, startersOf).map((x) => ({ ...x, g })))
    .sort(byOrder);
  const head = `${bar(`All starters · ${dayName}`, '#/upcoming')}${dayNav(key)}`;
  if (!list.length) return `${head}<p class="message">No projections for this day yet.</p>${note}`;
  return `${head}${orderSwitch(how, ['safe', 'proj', 'high', 'safep', 'prjp', 'highp', 'all'], DAY_ORDERS)}${note}
    <section class="team-card"><h3 class="team-head"><span>${list.length} starters</span><small>${ready.length} game${ready.length === 1 ? '' : 's'}</small></h3>${list.map((x) => playerCard(x.g, x, true)).join('')}</section>
    ${CARD_LEGEND}`;
}

// Best players (23 Dec 2026, Nate: "a separate page on the app that list only the best players and ladders based on
// report. Maybe a tag system"): for each Melbourne day, only the starters with a tagged ladder (Elite, Strong or
// Rising: docs/picks.js), worked out by updater/signs.js from games before tip-off. One card per player: his tagged
// ladders, then the report's good signs and warnings for this game. Opens on Elite and Strong; Rising has its own button.
const BEST_STAT_KEY = 'bestStat';
const BEST_TAG_KEY = 'bestTag';
const tierRank = (key) => PICK_TIERS.findIndex((x) => x.key === key);
function bestCards(g, stat, tag) {
  const cards = [];
  for (const side of [g.claude.away, g.claude.home]) {
    const t = teamById(side.teamId);
    for (const p of side.players) {
      const picks = (g.picks ?? []).filter((x) => x.id === p.id && (stat === 'all' || x.stat === stat)
        && (tag === 'best' ? x.tier !== 'rising' : x.tier === tag))
        .sort((a, b) => tierRank(a.tier) - tierRank(b.tier) || b.avg / b.mark - a.avg / a.mark);
      if (picks.length) cards.push({ g, p, t, picks });
    }
  }
  return cards;
}
function signTags(picks) {
  const seen = new Set();
  return picks.flatMap((x) => x.signs.map((k) => ({ ...SIGNS[k], label: SIGNS[k].text + (SIGNS[k].perStat ? ` · ${SHORT[x.stat]}` : '') })))
    .filter((x) => !seen.has(x.label) && seen.add(x.label))
    .sort((a, b) => b.good - a.good)
    .map((x) => `<span class="sign ${x.good ? 'good' : 'bad'}">${x.good ? '+' : '−'} ${esc(x.label)}</span>`).join('');
}
function bestCard({ g, p, t, picks }) {
  const actual = g.final?.actual[p.id];
  const opp = teamById(t.id === g.homeId ? g.awayId : g.homeId);
  const rows = picks.map((x) => {
    const got = actual?.[RUNG_STATS.indexOf(x.stat)];
    const result = !g.final ? '' : got === undefined ? '<span class="bgot">Didn\'t play</span>'
      : `<span class="bgot ${got >= x.mark ? 'hit' : 'miss'}">Got ${got} ${got >= x.mark ? '✓' : '✗'}</span>`;
    return `<span class="brow"><span class="tier ${x.tier}">${PICK_TIERS[tierRank(x.tier)].name}</span><b>${x.mark}+ ${LONG[x.stat].toLowerCase()}</b>${result}
      <small>${x.hits} of his last ${x.of} · averages ${Math.floor(x.avg)} · Claude projects ${whole(p[x.stat])}</small></span>`;
  }).join('');
  const signs = signTags(picks);
  return `<a class="pcard bcard" href="#/game/${g.id}/player/${p.id}"><span class="pname">${pill(t)} ${esc(p.name)}<span class="prole">${t.id === g.homeId ? 'v' : '@'} ${esc(opp.code)} · ${Math.floor(p.min)} min${tagOf(p)}</span></span>${rows}${signs ? `<span class="signs">${signs}</span>` : ''}</a>`;
}
function bestPage(key) {
  const games = dayGames(key);
  const dayName = games.length ? new Intl.DateTimeFormat('en-AU', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(games[0].start)) : key;
  const ready = games.filter((g) => !g.split && g.claude && lineupReady(g));
  const stat = readStored(BEST_STAT_KEY, ['all', ...RUNG_STATS], 'all');
  const tag = readStored(BEST_TAG_KEY, ['best', ...PICK_TIERS.map((x) => x.key)], 'best');
  const waiting = games.length - ready.length;
  const note = waiting ? `<p class="working">${waiting} game${waiting === 1 ? '' : 's'} not in the list ${ready.length ? 'yet ' : ''}(tags show once the lineup is in${!ready.length && !games[0].started ? `, from ${checkFrom(games[0])}` : ''}).</p>` : '';
  const head = `${bar(`Best players · ${dayName}`, '#/upcoming')}${dayNav(key, 'best')}`;
  const list = ready.flatMap((g) => bestCards(g, stat, tag))
    .sort((a, b) => tierRank(a.picks[0].tier) - tierRank(b.picks[0].tier) || b.picks[0].avg / b.picks[0].mark - a.picks[0].avg / a.picks[0].mark);
  const button = (attr, k, name, on) => `<button data-${attr}="${k}" aria-pressed="${on === k}">${name}</button>`;
  const rec = data.pickRecord ?? {};
  const key2 = PICK_TIERS.map((x) => {
    const r = rec[x.key];
    return `<li><span class="tier ${x.key}">${x.name}</span> He ${x.rule}. Reached <b>${x.rate}%</b> of the time over four seasons${r?.n ? `; this season ${r.hit} of ${r.n} (${cut(100 * r.hit, r.n)}%)` : ''}.</li>`;
  }).join('');
  const checked = list.flatMap((c) => (c.g.final?.actual[c.p.id] ? c.picks.map((x) => c.g.final.actual[c.p.id][RUNG_STATS.indexOf(x.stat)] >= x.mark) : []));
  const score = checked.length ? `${checked.filter(Boolean).length} of ${checked.length} reached` : `${ready.length} game${ready.length === 1 ? '' : 's'}`;
  return `${head}
    <div class="switch four" role="group" aria-label="Stat">${button('beststat', 'all', 'All', stat)}${RUNG_STATS.map((s) => button('beststat', s, LONG[s], stat)).join('')}</div>
    <div class="switch four" role="group" aria-label="Tag">${button('besttag', 'best', 'Best', tag)}${PICK_TIERS.map((x) => button('besttag', x.key, x.name, tag)).join('')}</div>${note}
    ${ready.length ? `<section class="team-card"><h3 class="team-head"><span>${list.length} player${list.length === 1 ? '' : 's'}</span><small>${score}</small></h3>${list.map(bestCard).join('') || '<p class="none">No players with this tag</p>'}</section>` : ''}
    <section class="card"><h3 class="card-h">What the tags mean</h3><ul class="tiers">${key2}</ul>
    <p class="card-small">Best = Elite and Strong together. Starters only. "Averages" is his season average as a starter, from games before this one. Even an Elite ladder misses about 1 time in 7.</p>
    <p class="card-small"><span class="sign good">+ green</span> = a good sign for this game, <span class="sign bad">− red</span> = a warning. They move the chance a little: Strong ladders reached 75% with no more warnings than good signs, 69% with more warnings.</p></section>`;
}

// 90% signals (27 Dec 2026, Nate: "a separate page for these signals"): for each Melbourne day, the starters who
// meet a mark's rule (docs/signals.js), worked out by updater/signs.js. One section per mark, highest first. "Highest"
// lists each player once per stat, under his highest mark; a mark's own button lists everyone who meets it.
const SIG_STAT_KEY = 'signalStat';
const SIG_MARK_KEY = 'signalMark';
const ruleText = (r) => `Claude projects ${r.proj}+${r.share ? ` and he got there in ${Math.round(20 * r.share)} or more of his last 20 (or the same share if he has played fewer)` : ''}`;
// Sportsbet's price for each step from the signal's mark up to Claude's projection (27 Dec 2026, Nate: "for this
// player 5+ 10+ and 15+ as the projection is 5+ but Claude's is 15+"); — = Sportsbet doesn't offer that number.
function signalOdds(g, p, x) {
  const lad = g.sportsbet?.[p.id]?.[x.stat];
  if (!lad) return '';
  const steps = LADDERS[x.stat].filter((n) => n >= x.mark && n <= Math.max(x.mark, p[x.stat]));
  const price = (n) => { const o = lad.find((v) => v.n === n); return o ? `$${o.price.toFixed(2)}` : '—'; };
  return `<span class="sigodds${steps.length > 3 ? ' two' : ''}">${steps.map((n) => `<span>${n}+ <b>${price(n)}</b></span>`).join('')}</span>`;
}
function signalRow({ g, p, t, x }) {
  const got = g.final?.actual[p.id]?.[RUNG_STATS.indexOf(x.stat)];
  const result = !g.final ? '' : got === undefined ? '<span class="bgot">Didn\'t play</span>'
    : `<span class="bgot ${got >= x.mark ? 'hit' : 'miss'}">Got ${got} ${got >= x.mark ? '✓' : '✗'}</span>`;
  return `<a class="pcard bcard" href="#/game/${g.id}/player/${p.id}"><span class="sigtop"><span class="pname">${pill(t)} ${esc(p.name)}<span class="prole">${t.id === g.homeId ? 'v' : '@'} ${esc(teamById(t.id === g.homeId ? g.awayId : g.homeId).code)} · ${Math.floor(p.min)} min${tagOf(p)}</span></span>${signalOdds(g, p, x)}</span>
    <span class="brow"><b>Projected ${whole(p[x.stat])}</b><span>${x.mark}+ in ${x.hits} of his last ${x.of}</span>${result}</span></a>`;
}
// The day's $2+ multi (28 Dec 2026, Nate: "a $2+ multi at the bottom you can combine all three stats and if your
// confident enough you can move them up one ladder"): picked and locked by updater/multi.js, all stats together.
function signalMulti(key, games, nate = false) {
  const all = nate ? data.nateMulti : data.signalMulti;
  const m = all?.days?.[key];
  const card = (small, body) => `<section class="team-card"><h3 class="team-head"><span>${nate ? 'Nate\'s multi' : '$2+ multi'}</span><small>${small}</small></h3>${body}</section>`;
  if (!m) {
    const why = games.every((g) => g.started) ? `No multi for this day: it needs Sportsbet's odds and ${nate ? 'a player in the 20+ or 25+ points ladder, plus enough others for $2 to $3' : 'up to 4 signal legs that reach $2'}.`
      : 2 * games.filter((g) => lineupReady(g) && Object.keys(g.sportsbet ?? {}).length).length >= games.length
        ? `No multi so far today: ${nate ? 'nobody Sportsbet prices is in the 20+ or 25+ points ladder, or the others can\'t make it $2 to $3' : 'the signals can\'t reach $2 in 4 legs'}.`
        : 'Picked once the day\'s lineups and Sportsbet\'s odds are in, then locked.';
    return card('', `<p class="signote">${why}</p>`);
  }
  const live = m.legs.filter((l) => l.result !== 'void');
  const price = live.reduce((t, l) => t * l.price, 1);
  const chance = live.reduce((t, l) => t * l.chance, 1);
  const oneEach = new Set(m.legs.map((l) => l.game)).size === m.legs.length;
  const status = { won: '<span class="bgot hit">Won ✓</span>', lost: '<span class="bgot miss">Lost ✗</span>', void: 'Void' }[m.result] ?? '🔒 Locked';
  const legs = m.legs.map((l) => {
    const g = games.find((x) => x.id === l.game);
    const opp = g ? `${l.teamId === g.homeId ? 'v' : '@'} ${esc(teamById(l.teamId === g.homeId ? g.awayId : g.homeId).code)} · ` : '';
    const got = !l.result ? '' : l.result === 'void' ? '<span class="bgot">Didn\'t play (void)</span>'
      : `<span class="bgot ${l.result === 'won' ? 'hit' : 'miss'}">Got ${l.got} ${l.result === 'won' ? '✓' : '✗'}</span>`;
    return `<a class="pcard bcard" href="#/game/${l.game}/player/${l.id}"><span class="sigtop"><span class="pname">${pill(teamById(l.teamId))} ${esc(l.name)}<span class="prole">${opp}projected ${l.proj}</span></span><span class="sigodds"><span><b>$${l.price.toFixed(2)}</b></span></span></span>
      <span class="brow"><b>${l.n}+ ${LONG[l.stat].toLowerCase()}</b>${l.up ? '<span class="stepup">↑ one ladder up</span>' : l.down ? '<span class="stepup">↓ one ladder down</span>' : ''}${got}</span></a>`;
  }).join('');
  const { live: a, backfilled: b } = all.record;
  const rec = [a.n ? `Locked multis: won ${a.won} of ${a.n}.` : '', b.n ? `Worked out afterwards on earlier days: won ${b.won} of ${b.n}.` : ''].filter(Boolean).join(' ');
  return card(status, `<p class="signote"><b>$${(cut(Math.round(price * 10000), 100) / 100).toFixed(2)}</b> · Claude gives it <b>${Math.floor(100 * chance)}%</b>. ${price > 1 ? `At this price it needs to win ${Math.ceil(100 / price)}% of the time to break even.` : ''}${m.backfilled ? ' This day\'s multi was worked out afterwards, from what was known before the games.' : ''}</p>${legs}
    <p class="signote">${rec}<br>${oneEach ? 'One player per game, so the prices multiply in full.' : 'Some legs share a game, so Sportsbet\'s same game price will be lower than this.'} Odds are from when the multi was locked and may have moved.</p>`);
}
// The buttons and sections for some games: a whole day on the 90% signals page, or one game on its own page's 90%
// button (28 Dec 2026, Nate: "add the 90% page to all individual games… next to the quarters page"), where "Highest"
// leaves out the numbers nobody in that game has.
function signalList(games, oneGame = false) {
  const ready = games.filter((g) => !g.split && g.claude && lineupReady(g));
  const stat = readStored(SIG_STAT_KEY, RUNG_STATS, 'pts');
  const rules = SIGNALS.filter((r) => r.stat === stat);
  const mark = readStored(SIG_MARK_KEY, ['top', ...rules.map((r) => String(r.mark))], 'top');
  const waiting = games.length - ready.length;
  const note = waiting ? `<p class="working">${waiting} game${waiting === 1 ? '' : 's'} not in the list ${ready.length ? 'yet ' : ''}(signals show once the lineup is in${!ready.length && !games[0].started ? `, from ${checkFrom(games[0])}` : ''}).</p>` : '';
  // Only numbers Sportsbet prices (27 Dec 2026, Nate: "if a player doesn't have that Sb odds then I want you not list
  // that player"). Finished games from before its prices were saved have none at all, so those still list everyone.
  const hasSb = (g) => Object.keys(g.sportsbet ?? {}).length > 0;
  const priced = (g, x) => (hasSb(g) ? g.sportsbet[x.id]?.[x.stat]?.some((o) => o.n === x.mark) : Boolean(g.final));
  const noSb = ready.filter((g) => !hasSb(g));
  const old = noSb.filter((g) => g.final).length;
  const late = noSb.length - old;
  const sbNote = oneGame && noSb.length ? `<p class="working">${late ? 'Waiting for Sportsbet\'s odds: only numbers it prices are listed.' : 'Sportsbet\'s odds weren\'t saved for this game, so everyone with a signal is shown.'}</p>`
    : (late ? `<p class="working">${late} game${late === 1 ? ' is' : 's are'} waiting for Sportsbet's odds, so nobody from ${late === 1 ? 'it' : 'them'} is listed yet.</p>` : '')
    + (old ? `<p class="working">Sportsbet's odds weren't saved for ${old} of these games, so everyone with a signal is shown for ${old === 1 ? 'it' : 'them'}.</p>` : '');
  const all = ready.flatMap((g) => [g.claude.away, g.claude.home].flatMap((side) => side.players.flatMap((p) => (g.signals ?? [])
    .filter((x) => x.id === p.id && x.stat === stat && priced(g, x)).map((x) => ({ g, p, t: teamById(side.teamId), x })))));
  const shown = mark === 'top' ? all.filter((r) => !all.some((o) => o.p.id === r.p.id && o.x.mark > r.x.mark)) : all.filter((r) => r.x.mark === Number(mark));
  const button = (attr, k, name, on) => `<button data-${attr}="${k}" aria-pressed="${on === k}">${name}</button>`;
  const section = (r) => {
    const head = `${r.mark}+ ${LONG[stat].toLowerCase()}`;
    if (r.none) return `<section class="team-card"><h3 class="team-head"><span>${head}</span><small>no 90% signal</small></h3><p class="signote">Nothing tested reaches 90%. The best found: ${r.none.charAt(0).toLowerCase()}${r.none.slice(1)}.</p></section>`;
    const list = shown.filter((o) => o.x.mark === r.mark).sort((a, b) => b.p[stat] - a.p[stat] || b.p.min - a.p.min);
    const done = list.map((o) => o.g.final?.actual[o.p.id]?.[RUNG_STATS.indexOf(stat)]).filter((v) => v !== undefined);
    const rec = data.pickRecord?.signals?.[stat + r.mark];
    const score = done.length ? `${done.filter((v) => v >= r.mark).length} of ${done.length} reached` : `${list.length} player${list.length === 1 ? '' : 's'}`;
    return `<section class="team-card"><h3 class="team-head"><span>${head}</span><small>${score}</small></h3>
      <p class="signote"><b>${r.rate}%</b> over four seasons (${r.games.toLocaleString('en-AU')} games)${rec ? ` · this season <b>${cut(100 * rec.hit, rec.n)}%</b> (${rec.hit} of ${rec.n})` : ''}<br>${ruleText(r)}.${r.thin ? ` <b>Less proven:</b> few games, and about ${r.thin}% on seasons it wasn't picked from.` : ''}</p>
      ${ready.length ? list.map(signalRow).join('') || `<p class="signote">${mark === 'top' ? 'Nobody has this as his highest' : 'Nobody has this signal'}</p>` : ''}</section>`;
  };
  // marks with players first (highest mark first), then the empty ones and those without a 90% rule
  const order = (r) => (r.none ? 2 : shown.some((o) => o.x.mark === r.mark) ? 0 : 1);
  const sections = rules.filter((r) => (mark === 'top' ? !oneGame || order(r) === 0 : r.mark === Number(mark))).sort((a, b) => order(a) - order(b) || b.mark - a.mark);
  return `
    <div class="switch three" role="group" aria-label="Stat">${RUNG_STATS.map((s) => button('sigstat', s, LONG[s], stat)).join('')}</div>
    <div class="switch four" role="group" aria-label="Mark">${button('sigmark', 'top', 'Highest', mark)}${[...rules].reverse().map((r) => button('sigmark', String(r.mark), `${r.mark}+`, mark)).join('')}</div>${note}${sbNote}
    ${sections.map(section).join('') || late ? sections.map(section).join('') : `<p class="message">Nobody in this game has a 90% signal for ${LONG[stat].toLowerCase()}.</p>`}`;
}
const SIGNAL_NOTES = `<p class="card-small"><b>Highest</b> shows each player once, under the biggest number he has a signal for. Tap a number to see everyone who has that signal.</p>
    <p class="card-small">A player is only listed for a number if Sportsbet has odds for that exact number. The season percentages count everyone with the signal, with or without odds.</p>
    <p class="card-small">The prices on the right are Sportsbet's, for each step from the signal up to Claude's projection (— = not offered). Only the signal's own number has the 90% record: the higher steps miss much more often.</p>
    <p class="card-small">Starters only, with 8 or more games this season and 15 or more minutes a game, using only games before this one. 90% still means about 1 in 10 misses, so in a list of 20 expect about 2 to fall short.</p>`;
const signalsView = (g) => `${signalList([g], true)}
    <a class="upcoming-link" href="#/signals/${dayKey(g.start)}"><span>90% signals for every game that day</span><span class="gp">with the multis ›</span></a>
    <section class="card"><h3 class="card-h">How it works</h3>${SIGNAL_NOTES}</section>`;
function signalsPage(key) {
  const games = dayGames(key);
  const dayName = games.length ? new Intl.DateTimeFormat('en-AU', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(games[0].start)) : key;
  return `${bar(`90% signals · ${dayName}`, '#/upcoming')}${dayNav(key, 'signals')}${signalList(games)}
    ${signalMulti(key, games, true)}
    ${signalMulti(key, games)}
    <section class="card"><h3 class="card-h">How it works</h3>
    <p class="card-small"><b>Nate's multi</b>: the two highest projected players in the 20+ or 25+ points ladders (20+ moves up to 25+, 25+ moves down to 20+), then the highest projected rebounder (6+ moves to 8, 8+ and 10+ stay), then the highest projected assister (4+ moves to 6, 6+ moves to 8 when Claude projects more than 8), then the next rebounder and so on. It stops as soon as it pays $2, and never pays more than $3.</p>
    <p class="card-small"><b>$2+ multi</b>: up to 4 players with a 90% signal, points, rebounds and assists together, picked for the best chance of all landing at $2 or more. A player can go up one ladder when Claude projects at least 1.2 times that number (36 or more for 30+).</p>
    ${SIGNAL_NOTES}</section>`;
}

const GAME_VIEW_KEY = 'gameView';
// Suggested props (10 Dec 2026, Nate: "a button where you suggest the best player props for the game with a brief
// explanation as to why"): up to 3 Sportsbet bets (one per player) where Claude's chance is 60%+ and worth at
// least the price, best value first, picked by updater/suggest.js and saved before tip-off; each with its
// reasons, ✓/✗ once finished, and the season record above.
function propsView(g, away, home) {
  const rec = data.suggestRecord?.season;
  const pl = rec ? rec.back - rec.picks : 0;
  const money = `${pl >= 0 ? '+' : '−'}$${Math.abs(pl).toFixed(2)}`;
  const record = rec?.picks ? `<section class="stat sug-rec"><h3>Record so far</h3><p>Won <b>${rec.won} of ${rec.picks}</b> (${pct(rec.won / rec.picks)}) where Claude said ${pct(rec.said / rec.picks)} on average. $1 on each: <b>${money}</b> (${pl >= 0 ? '+' : '−'}${Math.abs(Math.round((100 * pl) / rec.picks))}%).</p></section>` : '';
  const picks = g.suggest;
  if (!picks) return `${record}<p class="message">Suggestions appear once RotoWire's lineups are in and Sportsbet's lines are in.</p>`;
  if (!picks.length) return `${record}<p class="message">No Sportsbet bet in this game reaches Claude's bar (60%+ and worth at least the price), so no suggestions.</p>`;
  const team = (id) => (id === home.id ? home : away);
  const cards = picks.map((pk) => {
    const res = !pk.result ? '' : pk.result === 'void' ? '<p class="sug-res">Didn\'t play (void)</p>' : `<p class="sug-res ${pk.result === 'won' ? 'ok' : 'no'}">Got ${pk.got} ${pk.result === 'won' ? '✓ won' : '✗ lost'}</p>`;
    return `<section class="stat sug"><a href="#/game/${g.id}/player/${pk.id}" class="sug-top"><span class="sug-name">${pill(team(pk.teamId))} ${esc(pk.name)}<span class="sug-bet">${esc(pk.label)}</span></span><span class="sug-fig"><b>$${pk.price.toFixed(2)}</b><small>Claude ${pct(pk.chance)}</small></span></a>
      <ul class="sug-why">${pk.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>${res}</section>`;
  }).join('');
  return `${record}${cards}
    <p class="working">Picked from every Sportsbet line and ladder rung on players projected 15+ minutes: Claude's chance has to be at least 60% and Claude's chance × the price at least 1 (worth the price by Claude's numbers); the best 3 by that, one per player. Saved before tip-off. Points, rebounds and assists only. Tested on the 39 games of 2–9 Dec: won 60% where Claude said 70%, average price $1.51, −10%. That's too few games to judge, but it hasn't made money so far, so treat these as suggestions, not a sure profit.</p>`;
}
// More stats (10 Dec 2026, Nate: "I want more stats"; he chose player form, player splits, team stats and the
// projection record). Each team's game log (data/logs/<teamId>.json, built nightly) is opened with a game page.
// Everything is worked out from games before this game's tip-off, so earlier games show what was known then.
const logFiles = new Map();
async function loadLogs(id) {
  try {
    const res = await fetch(`data/logs/${id}.json`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    logFiles.set(id, await res.json());
  } catch {
    logFiles.set(id, null);
  }
}
const dayGap = (a, b) => Math.round((Date.parse(dayKey(b)) - Date.parse(dayKey(a))) / 86400000);
// averages to one decimal, decimals dropped (whole-number maths)
const avg1 = (total, n) => (n ? (cut(10 * total, n) / 10).toFixed(1) : '—');
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
// The team's finished games before this tip-off, each with rest days before it (0 = back-to-back).
function teamGames(teamId, before) {
  const L = logFiles.get(teamId);
  if (!L) return null;
  const gs = L.games.map(([id, start, oppId, home, score, oppScore], i) => ({ i, id, start, oppId, home: home === 1, score, oppScore, won: score > oppScore }))
    .filter((x) => x.start < before);
  gs.forEach((x, k) => { x.rest = k ? dayGap(gs[k - 1].start, x.start) - 1 : null; });
  return gs;
}
const wl = (gs) => `${gs.filter((x) => x.won).length}–${gs.filter((x) => !x.won).length}`;
// Win % beside a record (10 Dec 2026, Nate: "put the percentages next to these"): whole-number maths, 2 decimals cut.
const wlPct = (gs) => {
  const w = gs.filter((x) => x.won).length;
  if (!gs.length) return wl(gs);
  const h = (10000 * w - ((10000 * w) % gs.length)) / gs.length;
  return `${wl(gs)} <small>${Math.floor(h / 100)}.${String(h % 100).padStart(2, '0')}%</small>`;
};

// Team stats card on game pages: record, home/away, last 10, rest, and season ratings with league ranks.
// Same situation (24 Dec 2026, Nate's request): the team's earlier games with tonight's home/away and rest.
function spotOf(g, teamId) {
  const games = teamGames(teamId, g.start);
  if (!games) return null;
  const spot = { home: teamId === g.homeId, rest: games.length ? restGroup(dayGap(games.at(-1).start, g.start) - 1) : null };
  return { ...spot, games, matches: matchingGames(games, spot) };
}
const gamesText = (n) => `${n} game${n === 1 ? '' : 's'}`;
// One line on a player's card.
function spotLine(g, teamId, pid) {
  const spot = spotOf(g, teamId);
  if (!spot) return '';
  const s = playerSpot(logFiles.get(teamId).players[pid]?.log, spot.matches);
  return `<span class="spot"><span>${spotText(spot)} <small>${s.n ? gamesText(s.n) : ''}</small></span>${s.n ? `<span><b>${s.avg[0]}</b> pts <b>${s.avg[1]}</b> reb <b>${s.avg[2]}</b> ast</span>` : '<span>no games like this yet</span>'}</span>`;
}
const SPOT_NOTE = 'Only games this season, before this one, with the same home or away and the same rest are used. Rest = the team\'s days off before the game (back-to-back = it played the day before). Averages, decimals dropped. This is separate from Claude\'s projection. With only a few games behind it, one big or quiet night moves it a lot.';
// Game player page: his average in games like tonight's, beside all his games, and the games used.
function playerSpotCard(g, teamId, pid) {
  const spot = spotOf(g, teamId);
  if (!spot) return '';
  const log = logFiles.get(teamId).players[pid]?.log;
  const s = playerSpot(log, spot.matches);
  const all = playerSpot(log, spot.games);
  const line = (label, x) => `<tr><th>${label} <small>${gamesText(x.n)}</small></th>${(x.avg ?? ['—', '—', '—']).map((v) => `<td>${v}</td>`).join('')}</tr>`;
  const byI = new Map(spot.games.map((x) => [x.i, x]));
  const short = (iso) => new Intl.DateTimeFormat('en-AU', { timeZone: TZ, day: 'numeric', month: 'short' }).format(new Date(iso));
  const used = [...s.rows].reverse().map((r) => { const x = byI.get(r[0]); return `<tr><th>${short(x.start)} <small>${x.home ? 'v' : '@'} ${esc(teamById(x.oppId)?.code ?? '')}</small></th><td>${r[3]}</td><td>${r[4]}</td><td>${r[5]}</td></tr>`; }).join('');
  const head = '<thead><tr><th></th><th>PTS</th><th>REB</th><th>AST</th></tr></thead>';
  return `<section class="card"><h3 class="card-h">Same situation</h3><table class="fst">${head}<tbody>${line(spotText(spot), s)}${line('All games', all)}</tbody></table>
    ${used ? `<h4 class="sb-h">Games used</h4><table class="fst">${head}<tbody>${used}</tbody></table>` : '<p class="card-line">He has no games like this one yet this season.</p>'}
    <p class="card-small">${SPOT_NOTE}</p></section>`;
}
// Game page: both teams, each in its own situation.
function teamSpotCard(g, away, home) {
  const sides = [away, home].map((t) => {
    const spot = spotOf(g, t.id);
    if (!spot) return null;
    const { players } = logFiles.get(t.id);
    return { t, spot, s: teamSpot(players, spot.matches), all: teamSpot(players, spot.games) };
  });
  if (sides.includes(null)) return '';
  const cells = (f) => sides.map((x) => `<td>${f(x)}</td>`).join('');
  const stat = (label, k) => `<tr><th>${label}</th>${cells((x) => `<b>${x.s.avg?.[k] ?? '—'}</b> <small>all ${x.all.avg?.[k] ?? '—'}</small>`)}</tr>`;
  return `<section class="card tstats"><h3 class="card-h">Teams in the same situation</h3><table class="tst"><thead><tr><th></th><th>${pill(away)}</th><th>${pill(home)}</th></tr></thead>
    <tbody><tr><th>Tonight</th>${cells((x) => spotText(x.spot).replace(' · ', '<br>'))}</tr><tr><th>Games like it</th>${cells((x) => x.s.n)}</tr>${stat('Points', 0)}${stat('Rebounds', 1)}${stat('Assists', 2)}</tbody></table>
    <p class="card-small">${SPOT_NOTE} "All" = the team's average over all its games so far.</p></section>`;
}
function teamStatsCard(g, away, home) {
  const A = teamGames(away.id, g.start);
  const H = teamGames(home.id, g.start);
  if (!A || !H) return '';
  const restText = (gs) => {
    if (!gs.length) return '—';
    const d = dayGap(gs.at(-1).start, g.start) - 1;
    return d <= 0 ? '<b class="b2b">Back-to-back</b>' : `${d} day${d === 1 ? '' : 's'}`;
  };
  const last10 = (gs) => gs.slice(-10);
  const ptsFor = (gs) => avg1(gs.reduce((t, x) => t + x.score, 0), gs.length);
  const ptsAg = (gs) => avg1(gs.reduce((t, x) => t + x.oppScore, 0), gs.length);
  const streak = (gs) => { if (!gs.length) return '—'; const w = gs.at(-1).won; let n = 0; for (let k = gs.length - 1; k >= 0 && gs[k].won === w; k--) n++; return `${w ? 'W' : 'L'}${n}`; };
  const rating = (t, k) => (t.ratings?.[k] ? `${Number(t.ratings[k][0]).toFixed(1)} <small>${ordinal(t.ratings[k][1])}</small>` : '—');
  const rows = [
    ['Record', wlPct(A), wlPct(H)],
    ['Home', wlPct(A.filter((x) => x.home)), wlPct(H.filter((x) => x.home))],
    ['Away', wlPct(A.filter((x) => !x.home)), wlPct(H.filter((x) => !x.home))],
    ['Last 10', wlPct(last10(A)), wlPct(last10(H))],
    ['Streak', streak(A), streak(H)],
    ['Points (last 10)', ptsFor(last10(A)), ptsFor(last10(H))],
    ['Allowed (last 10)', ptsAg(last10(A)), ptsAg(last10(H))],
    ['Rest', restText(A), restText(H)],
    ['Offence', rating(away, 'off'), rating(home, 'off')],
    ['Defence', rating(away, 'def'), rating(home, 'def')],
    ['Net', rating(away, 'net'), rating(home, 'net')],
    ['Pace', rating(away, 'pace'), rating(home, 'pace')],
  ];
  return `<section class="card tstats"><h3 class="card-h">Team stats</h3><table class="tst"><thead><tr><th></th><th>${pill(away)}</th><th>${pill(home)}</th></tr></thead>
    <tbody>${rows.map(([k, a, h]) => `<tr><th>${k}</th><td>${a}</td><td>${h}</td></tr>`).join('')}</tbody></table>
    <p class="card-small">Before this game's tip-off. Records show the share of games won (decimals cut). Points and allowed: averages over the last 10 games. Rest: days off before this game. Offence / defence = points scored / allowed per 100 possessions, net = the difference, pace = possessions a game, with the league rank (1st = best offence, best defence, best net, fastest pace); these four are for the season so far.</p></section>`;
}

// Player form, splits, ladder reach and projection record on a game's player page.
const FORM_STATS = [['min', 2, 'MIN'], ['pts', 3, 'PTS'], ['reb', 4, 'REB'], ['ast', 5, 'AST']];
function playerStatsCards(g, p, teamId, oppId) {
  const L = logFiles.get(teamId);
  const gs = teamGames(teamId, g.start);
  if (!L || !gs) return '';
  const pl = L.players[p.id];
  const byI = new Map(gs.map((x) => [x.i, x]));
  const log = (pl?.log ?? []).filter((r) => byI.has(r[0])).map((r) => ({ r, game: byI.get(r[0]) }));
  if (!log.length) return '<section class="card"><h3 class="card-h">Form</h3><p class="card-line">No games for this team before this one.</p></section>';
  const avgRow = (label, rows) => `<tr><th>${label} <small>${rows.length}</small></th>${FORM_STATS.map(([, k]) => `<td>${avg1(rows.reduce((t, x) => t + x.r[k], 0), rows.length)}</td>`).join('')}</tr>`;
  const head = `<thead><tr><th></th>${FORM_STATS.map(([, , h]) => `<th>${h}</th>`).join('')}</tr></thead>`;
  const short = (iso) => new Intl.DateTimeFormat('en-AU', { timeZone: TZ, day: 'numeric', month: 'short' }).format(new Date(iso));
  const recent = log.slice(-5).reverse().map(({ r, game }) => `<tr><th>${short(game.start)} <small>${game.home ? 'v' : '@'} ${esc(teamById(game.oppId)?.code ?? '')}${r[1] ? '' : ' · bench'}</small></th>${FORM_STATS.map(([, k]) => `<td>${r[k]}</td>`).join('')}</tr>`).join('');
  const form = `<section class="card"><h3 class="card-h">Form</h3><table class="fst">${head}<tbody>${avgRow('Last 5', log.slice(-5))}${avgRow('Last 10', log.slice(-10))}${avgRow('Season', log)}</tbody></table>
    <h4 class="sb-h">Last 5 games</h4><table class="fst">${head}<tbody>${recent}</tbody></table>
    <p class="card-small">Averages in games he played for ${esc(teamById(teamId)?.code ?? '')} before this game (small number = games), decimals dropped.</p></section>`;
  const splitDefs = [
    ['Home', (x) => x.game.home], ['Away', (x) => !x.game.home],
    ['Starter', (x) => x.r[1] === 1], ['Bench', (x) => x.r[1] === 0],
    ['Back-to-back', (x) => x.game.rest === 0], ['1+ days rest', (x) => x.game.rest !== null && x.game.rest > 0],
    [`v ${esc(teamById(oppId)?.code ?? '')}`, (x) => x.game.oppId === oppId],
  ];
  const splits = `<section class="card"><h3 class="card-h">Splits</h3><table class="fst">${head}<tbody>${splitDefs.map(([label, f]) => { const rows = log.filter(f); return rows.length ? avgRow(label, rows) : `<tr><th>${label} <small>0</small></th>${FORM_STATS.map(() => '<td>—</td>').join('')}</tr>`; }).join('')}</tbody></table>
    <p class="card-small">His averages in each kind of game this season (small number = games). Back-to-back = his team played the day before.</p></section>`;
  const reachRow = (stat, k, name) => {
    const rungs = LADDERS[stat];
    const counts = rungs.map((n) => [n, log.filter((x) => x.r[k] >= n).length]);
    const last = counts.findIndex(([, c]) => c === 0);
    const shown = counts.slice(0, last === -1 ? counts.length : last + 1);
    return `<p class="reach"><b>${name}</b>${shown.map(([n, c]) => `<span>${n}+ <b>${c}/${log.length}</b> <small>${pct(c / log.length)}</small></span>`).join('')}</p>`;
  };
  const reach = `<section class="card"><h3 class="card-h">Ladder reached this season</h3>${reachRow('pts', 3, 'Points')}${reachRow('reb', 4, 'Rebounds')}${reachRow('ast', 5, 'Assists')}
    <p class="card-small">How many of his games he reached each ladder rung (all games he played for this team before this one).</p></section>`;
  const before = new Set(gs.map((x) => x.id));
  const proj = (pl?.proj ?? []).filter((r) => before.has(r[0]));
  const projRows = SHOWN_STATS.map((s) => {
    const rows = proj.filter((r) => r[1] === s);
    if (!rows.length) return '';
    const miss = rows.reduce((t, r) => t + Math.abs(r[3] - r[2]), 0) / rows.length;
    const over = rows.filter((r) => r[3] > r[2]).length;
    const lined = rows.filter((r) => r[4] !== null);
    const sbOver = lined.filter((r) => r[3] > r[4]).length;
    return `<tr><th>${LADDER_NAMES[s]}</th><td>${rows.length}</td><td>${(Math.floor(miss * 10) / 10).toFixed(1)}</td><td>${over}/${rows.length} <small>${pct(over / rows.length)}</small></td><td>${lined.length ? `${sbOver}/${lined.length} <small>${pct(sbOver / lined.length)}</small>` : '—'}</td></tr>`;
  }).join('');
  const record = projRows ? `<section class="card"><h3 class="card-h">Projection record</h3><table class="fst prec"><thead><tr><th></th><th>Games</th><th>Avg miss</th><th>Over Claude</th><th>Over SB line</th></tr></thead><tbody>${projRows}</tbody></table>
    <p class="card-small">His games this season before this one where Claude projected him 15+ minutes. Avg miss = how far the result was from Claude's projection on average. Over Claude = games he went over Claude's projection. Over SB line = games he went over Sportsbet's main line (games with a saved line only).</p></section>` : '';
  return `<h2 class="group">More stats</h2>${form}${splits}${reach}${record}`;
}

function ladderMatchup(g, away, home) {
  const c = g.claude;
  if (!c) return '<p class="message">Claude\'s projections aren\'t ready for this game yet. They appear after the next nightly update.</p>';
  if (!lineupReady(g)) {
    return `${teamSpotCard(g, away, home)}${teamAveragesBox(away, home)}${teamStatsCard(g, away, home)}<p class="message">Projections for this game appear once RotoWire has both lineups (confirmed or expected). Every game's lineups are read at ${checkFrom(g)} (an hour before the day's first game); a game with no lineup on RotoWire then is tried again every 5 minutes. Each game's actual lineup is then read from 20 minutes before it starts. Close and reopen the app after that time to see them.</p>`;
  }
  const lineupNote = g.lineup?.confirmed ? `<p class="out-line">${lineupText(g, away, home)}</p>` : '';
  const startedNote = !g.started ? '' : g.final
    ? `<p class="out-line"><b>Final: ${esc(away.code)} ${g.final.score[g.awayId]} – ${esc(home.code)} ${g.final.score[g.homeId]}.</b> Figures are from Claude's projection before tip-off: ✓ = he went over it, ✗ = he didn't.</p>`
    : '<p class="out-line"><b>This game has started.</b> Figures are from Claude\'s projection before tip-off; each is ticked or crossed once the result is in (after the next update).</p>';
  // The players table comes first (15 Dec 2026, Nate: "make this table the first thing I see on the page"); the notes
  // and team cards follow it.
  // Best props, Biggest +, Minutes and Top in 6 min buttons removed (15 Dec 2026, Nate): the Players view only.
  const tags = [[away, c.away], [home, c.home]].map(([t, side]) => { const x = side ? lineupTag(g, side) : ''; return x && `<span>${pill(t)} ${x}</span>`; }).join('');
  return `${tags ? `<div class="lineup-tags">${tags}</div>` : ''}${playersView(g, away, home)}
    ${startedNote}${lineupNote}${teamSpotCard(g, away, home)}${teamAveragesBox(away, home)}${teamStatsCard(g, away, home)}${scoreCard(g, away, home)}${changesCard(g, away, home)}`;
}

// Players in the Players view's order (both teams mixed, 15 Dec 2026), for swiping between them.
const byMinutes = (side) => overPlayers(side).sort((x, y) => y.min - x.min || y.pts - x.pts);
// Swiping stays within the group the Players view shows (starters or bench), unless he isn't in it.
const gamePlayers = (g, pid) => {
  const all = mixedPlayers(g, teamById(g.awayId), teamById(g.homeId), readStored(PSORT_KEY, PSORT_VALUES, 'pts-proj')).map((x) => x.p);
  const starters = all.filter((p) => p.starter); // the Players view lists starters only (15 Dec 2026)
  return starters.some((p) => p.id === pid) ? starters : all;
};
function neighbourPlayer(g, pid, step) {
  const list = gamePlayers(g, pid);
  const i = list.findIndex((p) => p.id === pid);
  return i === -1 || list.length < 2 ? null : list[(i + step + list.length) % list.length];
}
function playerNav(g, p) {
  const list = gamePlayers(g, p.id);
  const i = list.findIndex((x) => x.id === p.id);
  if (i === -1 || list.length < 2) return '';
  const prev = neighbourPlayer(g, p.id, -1);
  const next = neighbourPlayer(g, p.id, 1);
  return `<nav class="game-nav" aria-label="Other players">
    <a href="#/game/${g.id}/player/${prev.id}" data-replace aria-label="Previous player">‹</a>
    <span>Player ${i + 1} of ${list.length} · swipe for more</span>
    <a href="#/game/${g.id}/player/${next.id}" data-replace aria-label="Next player">›</a></nav>`;
}

// A player's projection page (7 Dec 2026, Nate's laptop designs): projected minutes, PTS/REB/AST with the likely
// range on a bar, why he gets those minutes, his offence/defence and more stats.
// Sportsbet's ladder (8 Dec 2026, Nate: "only sportsbet's ladders… what probability you give each player"):
// each rung with Sportsbet's price and the chance it implies (1 ÷ price), Claude's chance from tonight's
// projection (bookmakers mixed in) and the nightly calibration, and Claude's fair price (1 ÷ his chance).
// Tested on 320 games: Claude's chances matched what happened (58% v 57.5%, 77% v 77%, 88% v 88%);
// Sportsbet's implied chances ran ~10% high (their margin). Betting where the price beat fair only broke even.
// Top in 6 minutes view (10 Dec 2026, Nate: "a second minutes page that only shows the highest from both teams that
// will score in 6 minutes, rebound in 6 minutes, assist in 6 minutes… If they are tied it shows nothing"): per stat,
// the one player (either team, projected 15+ min) with the highest 6-minute figure as shown (decimals dropped);
// nobody if two or more share the top figure.
function top6View(g, away, home) {
  const c = g.claude;
  const all = [...byMinutes(c.away).map((p) => ({ p, t: away })), ...byMinutes(c.home).map((p) => ({ p, t: home }))].filter(({ p }) => p.min > 0);
  const rows = SHOWN_STATS.map((s) => {
    const list = all.map((x) => ({ ...x, v: Math.floor((x.p[s] / x.p.min) * 6 + 1e-9) })).sort((a, b) => b.v - a.v);
    const best = list[0];
    const tied = !best || (list[1] && list[1].v === best.v);
    const body = tied
      ? `<p class="none">${best ? `Tied at ${best.v} (${list.filter((x) => x.v === best.v).length} players), so nobody is shown` : 'No players'}</p>`
      : `<a class="sug-top" href="#/game/${g.id}/player/${best.p.id}"><span class="sug-name">${pill(best.t)} ${esc(best.p.name)}<span class="sug-bet">${Math.floor(best.p.min)} min · proj ${whole(best.p[s])}</span></span><span class="sug-fig"><b>${best.v}</b><small>in 6 min · next best ${list[1] ? list[1].v : '—'}</small></span></a>`;
    return `<section class="stat sug"><h3>${LADDER_NAMES[s]}</h3>${body}</section>`;
  }).join('');
  return `${rows}<p class="working">Of every player projected 15+ minutes in this game (both teams), the one on track for the most in his first 6 minutes on court: tonight's projection ÷ his projected minutes × 6, decimals dropped. If two or more players share the top figure, nobody is shown.</p>`;
}

// By minutes view (10 Dec 2026, Nate: "the same thing but for minutes… how many points, rebounds, assists with 9
// minutes of game time, 18 minutes, 27 minutes, 36 minutes"): tonight's projection per minute (projection ÷
// projected minutes) × each mark, decimals dropped; per team and stat, biggest at 30 first.
const MINUTE_MARKS = [6, 12, 18, 24, 30]; // 10 Dec 2026, Nate: "6 minute intervals", "just the 6 12 18 24", then "add 30 mins in as well"
function minutesView(g, away, home) {
  const c = g.claude;
  const team = (t, side) => {
    const players = byMinutes(side).filter((p) => p.min > 0);
    const blocks = SHOWN_STATS.map((s) => {
      const list = players.map((p) => ({ p, rate: p[s] / p.min })).sort((a, b) => b.rate - a.rate || b.p.min - a.p.min);
      const rows = list.map(({ p, rate }) => `<tr><td><a href="#/game/${g.id}/player/${p.id}">${esc(p.name)}</a> <small>${Math.floor(p.min)} min · proj ${whole(p[s])}</small></td>${MINUTE_MARKS.map((m) => `<td>${whole(rate * m)}</td>`).join('')}</tr>`).join('');
      return `<h4 class="sb-h">${LADDER_NAMES[s]}</h4><table class="sb gaps mins"><thead><tr><th>Player</th>${MINUTE_MARKS.map((m) => `<th>${m}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
    }).join('');
    return `<section class="card"><h3 class="team-head" style="${colours(t)}"><span>${esc(t.name)}</span></h3>${players.length ? blocks : '<p class="none">No players projected 15+ minutes</p>'}</section>`;
  };
  return `${team(away, c.away)}${team(home, c.home)}
    <p class="working">What each player is on track for after 6, 12, 18, 24 and 30 minutes on court: tonight's projection divided by his projected minutes (so the same matchup, opponent and Sportsbet mix), times those minutes, decimals dropped. Players projected 15+ minutes, those scoring fastest first. Tap a name for his page.</p>`;
}

// Fair minus Sportsbet's price for each saved ladder rung, in whole cents from the two shown prices, and the
// biggest plus among rungs at or below his projection (decimals dropped). (10 Dec 2026, Nate: "highlight the
// biggest + from your projections and under".)
function ladderGaps(g, p, s) {
  const proj = Math.floor(p[s] + 1e-9);
  const info = (g.sportsbet?.[p.id]?.[s] ?? []).map((r) => {
    const c = chanceOverLine(p[s], s, r.n - 0.5);
    if (c === null || c < 0.03) return null;
    const fair = c >= 0.995 ? null : 1 / c;
    const dc = fair === null ? null : Math.round(fair * 100) - Math.round(r.price * 100);
    return { r, c, fair, dc };
  });
  const top = Math.max(0, ...info.filter((x) => x && x.dc !== null && x.r.n <= proj).map((x) => x.dc));
  return { info, top, proj };
}
const centsText = (dc) => `${dc > 0 ? '+' : dc < 0 ? '−' : ''}${(Math.abs(dc) / 100).toFixed(2)}`;

// Biggest + view (10 Dec 2026, Nate: "highlight the biggest one for all players in the team red. Have this show on a
// separate page"): for each team and stat, every player's highlighted rung (his biggest plus at or below his
// projection), biggest first; the team's biggest in red (ties all red).
function gapsView(g, away, home) {
  const c = g.claude;
  if (!g.sportsbet || !Object.keys(g.sportsbet).length) return '<p class="message">This appears once Sportsbet\'s ladders are in (when RotoWire\'s lineups are in).</p>';
  const team = (t, side) => {
    const blocks = SHOWN_STATS.map((s) => {
      const list = byMinutes(side).map((p) => {
        const { info, top, proj } = ladderGaps(g, p, s);
        if (!(top > 0)) return null;
        const best = info.filter((x) => x && x.dc === top && x.r.n <= proj).sort((a, b) => b.r.n - a.r.n)[0];
        return { p, ...best };
      }).filter(Boolean).sort((a, b) => b.dc - a.dc || b.r.n - a.r.n);
      if (!list.length) return `<h4 class="sb-h">${LADDER_NAMES[s]}</h4><p class="none">No player has a plus at or below his projection</p>`;
      const red = list[0].dc;
      const rows = list.map(({ p, r, c: ch, fair, dc }) => {
        const a = g.final ? g.final.actual[p.id]?.[LADDER_STATS.indexOf(s)] : undefined;
        const res = !g.final ? '' : a === undefined || a === null ? '<td class="res">–</td>' : `<td class="res">${a >= r.n ? '<b class="ok">✓</b>' : '<b class="no">✗</b>'}</td>`;
        return `<tr><td><a href="#/game/${g.id}/player/${p.id}">${esc(p.name)}</a> <small>proj ${whole(p[s])}</small></td><td>${r.n}+</td><td><b>$${r.price.toFixed(2)}</b></td><td>${pct(ch)}</td><td>$${fair.toFixed(2)}</td><td class="dif ${dc === red ? 'red' : 'ten'}">${centsText(dc)}</td>${res}</tr>`;
      }).join('');
      return `<h4 class="sb-h">${LADDER_NAMES[s]}</h4><table class="sb gaps"><thead><tr><th>Player</th><th>Rung</th><th>SB</th><th>Claude</th><th>Fair</th><th>Diff</th>${g.final ? '<th></th>' : ''}</tr></thead><tbody>${rows}</tbody></table>`;
    }).join('');
    return `<section class="card"><h3 class="team-head" style="${colours(t)}"><span>${esc(t.name)}</span></h3>${blocks}</section>`;
  };
  return `${team(away, c.away)}${team(home, c.home)}
    <p class="working">Each player's yellow figure from his Sportsbet ladder: of the rungs at or below his projection, the one where fair (1 ÷ Claude's chance) minus Sportsbet's price is the biggest plus. Red = the biggest in the team for that stat. Plus means Sportsbet pays less than fair. Players projected 15+ minutes; tap a name for his full ladder.</p>`;
}

function sportsbetCard(g, p) {
  const lad = g.sportsbet?.[p.id];
  if (!lad) return '';
  const actual = g.final ? g.final.actual[p.id] : undefined;
  const blocks = SHOWN_STATS.filter((s) => lad[s]?.length).map((s) => {
    const a = actual?.[LADDER_STATS.indexOf(s)];
    const { info, top, proj } = ladderGaps(g, p, s);
    const rows = info.map((x) => {
      if (!x) return '';
      const { r, c, fair, dc } = x;
      const better = fair !== null && r.price > fair;
      const res = !g.final ? '' : a === undefined || a === null ? '<td class="res">–</td>' : `<td class="res">${a >= r.n ? '<b class="ok">✓</b>' : '<b class="no">✗</b>'}</td>`;
      const diff = dc === null ? '<td class="dif">—</td>'
        : `<td class="dif${top > 0 && dc === top && r.n <= proj ? ' ten' : ''}">${centsText(dc)}</td>`;
      return `<tr${better ? ' class="above"' : ''}><td>${r.n}+</td><td><b>$${r.price.toFixed(2)}</b> <small>${pct(1 / r.price)}</small></td><td><b>${pct(c)}</b></td><td>${fair === null ? '—' : `$${fair.toFixed(2)}`}</td>${diff}${res}</tr>`;
    }).join('');
    return rows ? `<h4 class="sb-h">${LADDER_NAMES[s]} <small>projected ${whole(p[s])}${a !== undefined && a !== null ? ` · got ${a}` : ''}</small></h4>
      <table class="sb"><thead><tr><th></th><th>Sportsbet</th><th>Claude</th><th>Fair</th><th>Diff</th>${g.final ? '<th></th>' : ''}</tr></thead><tbody>${rows}</tbody></table>` : '';
  }).join('');
  if (!blocks) return '';
  return `<section class="card"><h3 class="card-h">Sportsbet ladder</h3>${blocks}
    <p class="card-small">Sportsbet = their price and the chance it implies (1 ÷ price). Claude = how often a player with tonight's projection reaches it. Fair = the price that matches Claude's chance (1 ÷ chance). Diff = fair minus Sportsbet's price: minus = Sportsbet pays more than fair, plus = it pays less; the biggest plus at or below his projection is highlighted. Green rows: Sportsbet's price is above fair. Prices taken when the lineup was confirmed. On 320 games this season Claude's chances matched what happened (e.g. said 77%, happened 77%), while Sportsbet's prices implied about 10% more than happened. Betting the green rows only broke even, so treat them as information, not a sure profit.</p></section>`;
}

function gamePlayerPage(g, p) {
  const side = g.claude.home.players.some((x) => x.id === p.id) ? g.claude.home : g.claude.away;
  const t = teamById(side.teamId);
  const opp = teamById(side.teamId === g.homeId ? g.awayId : g.homeId);
  const at = side.teamId === g.homeId ? 'vs' : '@';
  const mins = Math.floor(p.min);
  const SCALE = { pts: 35, reb: 12, ast: 12 };
  // The bookmakers' line under each bar: the line, Claude's chance he goes over it, and the best over / under prices.
  const bookLine = (pr, s) => {
    if (!pr) return '';
    const c = chanceOverLine(p[s], s, pr.line);
    const actual = g.final ? g.final.actual[p.id]?.[LADDER_STATS.indexOf(s)] : undefined;
    const res = actual === undefined || actual === null ? '' : actual > pr.line ? ' · <b class="ok">went over ✓</b>' : ' · <b class="no">stayed under ✗</b>';
    const price = (x, b) => (x ? `$${x.toFixed(2)} ${esc(b)}` : '—');
    // The line itself sits under the stat's name (21 Dec 2026, Nate: "line one: points, Line 2: Sportsbet 21.5").
    const bits = [g.oddsSource === 'sportsbet' ? '' : `${pr.books} bookmaker${pr.books === 1 ? '' : 's'}`, c === null ? '' : `Claude ${pct(c)} over`].filter(Boolean).join(' · ');
    // Claude's % and the prices sit under the line too, beside the numbers (21 Dec 2026, Nate: "move the Claude %
    // and the odds up under it").
    return `<span class="bookline">${bits ? `<span>${bits}</span>` : ''}${res ? `<span>${res.replace(' · ', '')}</span>` : ''}<span class="prices">${g.oddsSource === 'sportsbet' ? `Over ${pr.over ? `$${pr.over.toFixed(2)}` : '—'} · under ${pr.under ? `$${pr.under.toFixed(2)}` : '—'}` : `Best over ${price(pr.over, pr.overBook)} · under ${price(pr.under, pr.underBook)}`}</span></span>`;
  };
  const statRow = (s) => {
    const r = likelyRange(p[s], s);
    const pr = propOf(g, p.id, s);
    const max = Math.max(SCALE[s], Math.ceil((Math.max(r?.[1] ?? p[s], pr?.line ?? 0) * 1.2) / 5) * 5);
    const at100 = (x) => Math.min(100, (100 * x) / max);
    const band = r ? `<span class="band" style="left:${at100(r[0])}%;width:${Math.max(1, at100(r[1]) - at100(r[0]))}%"></span>` : '';
    const gotS = g.final ? g.final.actual[p.id]?.[LADDER_STATS.indexOf(s)] : undefined;
    const lineLabel = pr ? `<small class="sbline">${g.oddsSource === 'sportsbet' ? 'Sportsbet' : 'Book'} ${pr.line}</small>${bookLine(pr, s)}` : '';
    const ev = everyGame(g, t.id, p.id, s);
    const every = ev ? `<span class="srow every"><span class="evlabel">${ev[1] === 1 ? 'his 1 game' : `all ${ev[1]} games`}</span><span class="evnum">${ev[0]}</span> <span class="reach">(100%)</span></span>` : '';
    return `<div class="prow"><p><span class="plabel">${LONG[s]}${lineLabel}</span><span class="pnums">${every}${safeHtml(p.id, s, p[s], gotS, (n) => reachPct(g, t.id, p.id, s, n))}</span></p>
      <div class="track">${band}${pr ? `<span class="bookmark" style="left:${at100(pr.line)}%"></span>` : ''}<span class="mark" style="left:${at100(Math.floor(p[s]))}%"></span></div><p class="ends"><span>0</span><span>${max}</span></p></div>`;
  };
  const why = [];
  const n = p.missed ?? 0;
  if (isBack(p)) why.push(`Based on his own last games before he missed ${n}, not the team's last ${n} games without him.`);
  else if (n > 0) why.push(`Based on his own recent games (he missed the team's last ${n === 1 ? 'game' : `${n} games`}).`);
  else why.push(`Based on his recent games for ${esc(t.name)}.`);
  why.push(`Recent games count most, but older ones still count (each game back counts ${MODEL.minutesRecency} of the one after it).`);
  if (p.role === 'confirmed') why.push('Starter in RotoWire\'s lineup, so he gets a starter\'s share. The other players\' minutes are scaled so the team adds up to 240.');
  else if (p.starter) why.push('Expected starter, from his recent games. The team\'s minutes are scaled to add up to 240.');
  else why.push('Coming off the bench, so his minutes come mostly from his bench games. The team\'s minutes are scaled to add up to 240.');
  if (p.status) why.push(`Listed ${esc(p.status === 'Day-To-Day' ? 'game-time decision' : p.status)} on the injury report.`);
  const actual = g.final ? g.final.actual[p.id] : undefined;
  const got = !g.final ? '' : `<p class="card-line">${actual ? `Got ${actual[0]} points, ${actual[1]} rebounds, ${actual[2]} assists.` : 'Didn\'t play.'}</p>`;
  return `${bar(p.name, playerBack() ?? `#/game/${g.id}`, `${t.code} · ${roleTag(p)} · ${at} ${opp.code}, ${startText(g.start)}`)}${playerNav(g, p)}
    <section class="min-hero" style="${colours(t)}"><span><span class="mh-label">Projected minutes</span>${isBack(p) ? `<span class="tag back">Back from injury · missed ${n}</span>` : ''}</span><span class="pmin"><b>${mins}</b> MIN</span></section>
    <section class="card"><h3 class="card-h">Tonight's projection</h3>${['pts', 'reb', 'ast'].map(statRow).join('')}${got}
      <p class="card-small">Projections are shown without decimals. Blue (100%) = the number he has reached in every game for this team this season (his lowest). It isn't a guarantee: tested on this season's starters with 15+ games behind them, they reached it again 96% (points), 98% (rebounds) and 99% (assists) of the time, less often with fewer games. Red = how far he finishes under Claude's projection, on average, when he goes under (this season, rounded up); gold = the safe number, tonight's projection minus that (✓/✗ on finished games: whether he reached it). Green = how far he finishes over the projection, on average, when he goes over (rounded up); the second gold number = tonight's projection plus that. The middle number is tonight's projection; (N%) beside each number = the share of his games for this team this season he reached it. Likely (the shaded band) = 1 either side of the projection (the shaded band).${Object.keys(g.props?.[p.id] ?? {}).length ? (g.oddsSource === 'sportsbet' ? ' Grey line = Sportsbet\'s line, taken when the lineup was confirmed' : ' Grey line = the bookmakers\' line (the middle of the Australian bookmakers\' main lines, taken when the lineup was confirmed)') + '; "Claude N% over" = how often a player with this projection goes over it.' : ''}</p></section>
    ${playerSpotCard(g, t.id, p.id)}
    ${sportsbetCard(g, p)}
    <section class="card"><h3 class="card-h">Why ${mins} minutes?</h3><ol class="why">${why.map((x) => `<li>${x}</li>`).join('')}</ol></section>
    ${ratingsCard({ rating: ratingOf(g, side, p.id) })}
    ${playerStatsCards(g, p, t.id, opp.id)}`;
}

// How accurate is it? (7 Dec 2026): the laptop test of the new minutes model against the formula before it, 13
// seasons, each game projected only from earlier games with the real starters (a fixed snapshot of that test).
const ACCURACY = {
  tiles: [['Minutes', 5.93, 6.80, 1], ['Points', 4.76, 5.02, 2], ['Rebounds', 1.95, 2.06, 2], ['Assists', 1.36, 1.41, 2]],
  // points miss change, 1st half / 2nd half of each season (%)
  seasons: [['2014-15', 4.6, 4.1], ['2015-16', 4.6, 4.2], ['2016-17', 3.8, 4.0], ['2017-18', 3.6, 3.8], ['2018-19', 4.1, 4.4],
    ['2019-20', 3.5, 3.8], ['2020-21', 4.4, 5.1], ['2021-22', 5.1, 4.8], ['2022-23', 5.2, 5.0], ['2023-24', 5.2, 5.0],
    ['2024-25', 4.9, 4.6], ['2025-26', 4.6, 5.3], ['2026-27', 3.8, 4.8]],
};
// How far players fall short (11 Dec 2026, Nate: "break it down per player… sort them into teams… add this to the
// app"): app-data `shortfall` (built nightly by updater/calibrate.js shortfalls). Per team, each player's games
// under Claude's projection, the average and the most he was short (rounded up). Stat switch (`shortStat`),
// column sort (`shortSort`), 10+ games filter (`short10`) and a search box (filters rows as you type).
const SHORT_STAT_KEY = 'shortStat';
const SHORT_SORT_KEY = 'shortSort';
const SHORT_TEN_KEY = 'short10';
const SHORT_STATS = [['pts', 'Points'], ['reb', 'Rebounds'], ['ast', 'Assists']];
const SHORT_SORTS = [['name', 'Player'], ['under', 'Under'], ['avg', 'Avg'], ['max', 'Max']];
function shortPage() {
  const rows = data.shortfall ?? [];
  const stat = readStored(SHORT_STAT_KEY, SHORT_STATS.map(([k]) => k), 'pts');
  const sort = readStored(SHORT_SORT_KEY, SHORT_SORTS.map(([k]) => k), 'avg');
  const ten = readStored(SHORT_TEN_KEY, ['all', 'ten'], 'all') === 'ten';
  const head = bar('How far players fall short', '#/upcoming', 'When a player goes under Claude\'s projection');
  if (!rows.length) return `${head}<p class="message">These figures appear after the next nightly update.</p>`;
  const val = (p) => (sort === 'name' ? p.name : sort === 'under' ? p[stat][0] / p.g : sort === 'avg' ? p[stat][1] : p[stat][2]);
  const order = (a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : val(b) - val(a) || b[stat][2] - a[stat][2] || a.name.localeCompare(b.name));
  const shown = rows.filter((p) => !ten || p.g >= 10);
  const teams = data.teams.filter((t) => shown.some((p) => p.team === t.id)).sort((a, b) => a.code.localeCompare(b.code));
  const name = Object.fromEntries(SHORT_STATS)[stat].toLowerCase();
  const sections = teams.map((t) => {
    const group = shown.filter((p) => p.team === t.id).sort(order);
    const worst = Math.max(0, ...group.map((p) => p[stat][1]));
    const body = group.map((p) => {
      const [u, avg, max] = p[stat];
      return `<tr class="${avg === worst && avg > 0 ? 'worst' : ''}" data-q="${esc(`${p.name} ${t.code}`.toLowerCase())}"><th scope="row">${esc(p.name)}<span class="mins">${p.g} games${p.min ? ` · ~${p.min} min` : ''}</span></th><td>${u}/${p.g}</td><td class="avg">${u ? avg : '—'}</td><td>${u ? max : '—'}</td></tr>`;
    }).join('');
    return `<section class="stat short-team" data-team="${esc(t.code.toLowerCase())}"><h3>${pill(t)} <span class="count">${group.length} player${group.length > 1 ? 's' : ''}</span></h3>
      <div class="table-wrap"><table class="short"><thead><tr>${SHORT_SORTS.map(([k, label]) => `<th scope="col" data-ssort="${k}" aria-sort="${sort === k ? (k === 'name' ? 'ascending' : 'descending') : 'none'}">${label}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div></section>`;
  }).join('');
  return `${head}
    <div class="switch three" role="group" aria-label="Stat">${SHORT_STATS.map(([k, label]) => `<button data-sstat="${k}" aria-pressed="${stat === k}">${label}</button>`).join('')}</div>
    <div class="short-tools"><input id="short-q" type="search" placeholder="Search player or team" aria-label="Search player or team" autocomplete="off"><button class="chip-btn" data-sten="${ten ? 'all' : 'ten'}" aria-pressed="${ten}">10+ games only</button></div>
    ${sections}<p class="none short-empty" hidden>No players match.</p>
    <p class="working">From Claude's pre-game projections this season (players projected 15+ minutes who played; 5+ games), grouped by each player's current team. <b>Under</b> = games he finished below the projection, out of his games. <b>Avg</b> = how far short, on average, in those games; <b>Max</b> = the most he was ever short; both rounded up to a whole number. Tap a heading to sort within each team; each team's biggest average ${name} shortfall is in red. A player with only a few games, or only one or two unders, can show a big figure from a single night. Updated every night.</p>`;
}
function filterShort(q) {
  const t = q.trim().toLowerCase();
  let any = false;
  for (const sec of app.querySelectorAll('.short-team')) {
    let hits = 0;
    for (const tr of sec.querySelectorAll('tbody tr')) { const ok = !t || tr.dataset.q.includes(t) || sec.dataset.team === t; tr.hidden = !ok; if (ok) hits++; }
    sec.hidden = !hits;
    if (hits) any = true;
  }
  const empty = app.querySelector('.short-empty');
  if (empty) empty.hidden = any;
}

function accuracyPage() {
  const tile = ([name, now, was, d]) => `<div class="tile"><small>${name}</small><b>${now.toFixed(d)}</b><span>was ${was.toFixed(d)} · <em>−${Math.floor((100 * (was - now)) / was)}%</em></span></div>`;
  const top = Math.max(...ACCURACY.seasons.map(([, a, b]) => (a + b) / 2));
  const bars = ACCURACY.seasons.map(([season, a, b]) => {
    const v = (a + b) / 2;
    return `<li><span>${season}</span><span class="abar"><span style="width:${(100 * v) / top}%"></span></span><b>−${(Math.floor(v * 10) / 10).toFixed(1)}%</b></li>`;
  }).join('');
  return `${bar('How accurate is it?', '#/upcoming', 'New minutes model vs the formula before it, 13 seasons')}
    <section class="card"><h3 class="card-h">Average miss, per player per game</h3><div class="tiles">${ACCURACY.tiles.map(tile).join('')}</div>
      <p class="card-small">2025-26, second half of the season. Each game projected only from earlier games, with the real starters.</p></section>
    <section class="card"><h3 class="card-h">Points miss, how much smaller <em class="win">26 of 26 half-seasons better</em></h3><ul class="abars">${bars}</ul>
      <p class="card-small">Average of the two halves of each season. Rebounds: 3.7–5.8% smaller. Assists: 2.2–4.8% smaller. Minutes: 10–14% smaller.</p></section>
    <section class="card"><h3 class="card-h">Where it improved most</h3>
      <h4>Players back from injury</h4><p>Points miss 7.2 → 4.8. Minutes miss 13.5 → 6.8. The old formula gave them almost no minutes.</p>
      <h4>Players changing role</h4><p>A new starter or someone moved to the bench is projected closer to his new role's minutes.</p></section>
    <p class="working">Tested on Nate's laptop on 7 Dec 2026 and re-checked here on 2024-25 to 2026-27 (points 2–4% smaller, rebounds 2–5%, assists 1–3%, minutes 10–14%, better in every half).</p>`;
}

// Players to project for an upcoming game: those on the current roster (when known) who have played for this team.
const projectable = (t, out = []) => t.players.filter((p) => (t.roster?.length ? t.roster.includes(p.id) : p.gp > 0) && !out.includes(p.id));

// 7. Matchup: for each projection stat, the two teams' players side by side, highest first, 1 or more only.
// The upcoming game before or after this one (wrapping round), for swiping and the ‹ › arrows.
function neighbourGame(id, step) {
  const games = todaysGames();
  const i = games.findIndex((g) => g.id === id);
  return i === -1 || games.length < 2 ? null : games[(i + step + games.length) % games.length];
}

// "‹  3 of 9  ›" under the title of a matchup page.
function gameNav(g, page = 'game') {
  const games = todaysGames();
  if (games.length < 2) return '';
  const i = games.findIndex((x) => x.id === g.id);
  const prev = neighbourGame(g.id, -1);
  const next = neighbourGame(g.id, 1);
  return `<nav class="game-nav" aria-label="Other upcoming games">
    <a href="#/${page}/${prev.id}" data-replace aria-label="Previous game">‹</a>
    <span>Game ${i + 1} of ${games.length} · swipe for more</span>
    <a href="#/${page}/${next.id}" data-replace aria-label="Next game">›</a></nav>`;
}

function matchupPage(g) {
  const mode = readMode();
  const away = teamById(g.awayId);
  const home = teamById(g.homeId);
  if (g.claude) {
    const note = g.note ? ` · ${g.note}` : '';
    return `${bar(`${away.code} @ ${home.code}`, '#/upcoming', `${startText(g.start)}${note}`)}${gameNav(g)}${ladderMatchup(g, away, home)}`;
  }
  const column = (t, s) => {
    const items = projectable(t)
      .map((p) => ({ p, v: statFor(t, p, s, mode).projection }))
      .filter(({ v }) => v !== null && v >= 1)
      .sort((a, b) => b.v - a.v || a.p.name.localeCompare(b.p.name))
      .map(({ p, v }) => `<li><a href="#/team/${t.id}/player/${p.id}"><span class="name">${esc(p.name)}</span><b>${v}</b></a></li>`)
      .join('');
    return `<div class="side"><div class="side-head" style="${colours(t)}">${esc(t.code)}</div>
      ${items ? `<ul>${items}</ul>` : '<p class="none">No projections</p>'}</div>`;
  };
  const sections = PROJ_STATS.map((s) => `<section class="stat"><h3>${LONG[s]}</h3>
      <div class="sides">${column(away, s)}${column(home, s)}</div></section>`).join('');
  const note = g.note ? ` · ${g.note}` : '';
  return `${bar(`${away.code} @ ${home.code}`, '#/upcoming', `${startText(g.start)}${note}`)}${gameNav(g)}
    <p class="out-line">Claude's formula isn't ready for this game yet (it appears after the next nightly update), so this shows your formula.</p>
    <section class="matchup">
      <div class="panel" style="${colours(away)}"><h2>${esc(away.name)}</h2><p>Away · ${away.gp} played</p></div>
      <div class="panel" style="${colours(home)}"><h2>${esc(home.name)}</h2><p>Home · ${home.gp} played</p></div>
    </section>
    ${modeSwitch(mode)}
    <div class="stats">${sections}</div>`;
}

// On-court ratings from the play-by-play: points per 100 possessions his team scores and allows with him
// on the court, against its usual (pulled toward 0 until he has played enough).
function ratingsCard(p) {
  const r = p.rating;
  if (!r) return '';
  const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
  const net = r.off - r.def;
  return `<section class="stat"><h3>Offence and defence · points per 100 possessions vs his team</h3>
    <div class="figures">
      <div><b>${signed(r.off)}</b><span>Offence</span></div>
      <div><b>${signed(-r.def)}</b><span>Defence</span></div>
      <div><b>${signed(net)}</b><span>Net</span></div>
    </div>
    <p class="working">Plus is good for all three. Offence ${signed(r.off)}: with him on the court his team scores ${Math.abs(r.off).toFixed(1)} ${r.off >= 0 ? 'more' : 'fewer'} points per 100 possessions than usual. Defence ${signed(-r.def)}: the other team scores ${Math.abs(r.def).toFixed(1)} ${r.def <= 0 ? 'fewer' : 'more'}. Net = offence + defence, his overall effect. ${r.poss ? `Based on about ${r.poss} possessions this season; e` : 'E'}arly in the season these are pulled toward 0 until he has played enough.</p></section>`;
}

// 5. Player page: share % and projection per stat, two modes
function playerPage(t, p) {
  const mode = readMode();
  const cards = STATS.map((s) => {
    const r = statFor(t, p, s, mode);
    return `<div class="stat"><h3>${LONG[s]}</h3>
      <div class="figures">
        <div><b>${p.totals[s]}</b><span>Total</span></div>
        <div><b>${show(r.share, { ...D, suffix: '%' })}</b><span>Share</span></div>
        <div><b>${show(r.projection)}</b><span>Projection</span></div>
      </div>
      <p class="working">${working(p.totals[s], r)}</p></div>`;
  }).join('');
  return `${bar('', `#/team/${t.id}/players`)}
    <section class="panel" style="${colours(t)}">
      <h2>${esc(p.name)}</h2><p>Played ${p.gp} of ${t.gp} team games</p>
    </section>
    ${ratingsCard(p)}
    ${modeSwitch(mode)}
    <div class="stats">${cards}</div>`;
}

// Back from a player opened on All starters returns to that list (15 Dec 2026, Nate: "when I click back it takes
// me to the actual game what I want is when I click back it takes me back to the daily table"). The table and its
// scroll position are remembered for this visit only (sessionStorage); swiping between players keeps it.
const BACK_KEY = 'playerBack';
const playerBack = () => { try { return JSON.parse(sessionStorage.getItem(BACK_KEY) ?? 'null')?.hash ?? null; } catch { return null; } };
let restoreY = null;
function render() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (!(parts[0] === 'game' && parts[2] === 'player')) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(BACK_KEY) ?? 'null');
      if (saved && saved.hash === location.hash) restoreY = saved.y;
      sessionStorage.removeItem(BACK_KEY);
    } catch {}
  }
  let html;
  let title = 'NBA Team Stats';
  const team = parts[0] === 'team' ? data.teams.find((t) => t.id === parts[1]) : null;
  const list = ['leaders', 'together'].includes(parts[0]) ? `#/${parts[0]}` : '#/upcoming'; // the games list this page belongs to
  const game = parts[0] === 'game' || (['leaders', 'together'].includes(parts[0]) && parts[1]) ? todaysGames().find((g) => g.id === parts[1]) : null;
  if (game?.split && !gameFiles.has(game.id)) { // an earlier game's details aren't loaded yet: fetch, then show it
    app.innerHTML = `${bar('Loading…', list)}<p class="message">Loading the game…</p>`;
    const hash = location.hash;
    loadGame(game.id).then(() => { if (location.hash === hash) render(); });
    return;
  }
  if (game?.split) {
    html = `${bar('Not available', list)}<p class="message">Couldn't load this game. Check your connection and try again.</p>`;
    gameFiles.delete(game.id); // try again next time
    document.title = 'NBA Team Stats';
    app.innerHTML = html;
    return;
  }
  if (parts[0] === 'bets') { location.replace(`#/day/${parts[1] || ''}`); return; } // old All bets links
  if (['day', 'best', 'signals', 'tags', 'matchups'].includes(parts[0])) { // all starters, best players: open that day's earlier game files and its teams' game logs first
    const key = parts[1] || '';
    const need = [...dayGames(key).filter((g) => g.split && !gameFiles.has(g.id)).map((g) => loadGame(g.id)),
      ...[...new Set(dayGames(key).flatMap((g) => [g.awayId, g.homeId]))].filter((id) => !logFiles.has(id)).map(loadLogs)];
    if (need.length) {
      app.innerHTML = `${bar('Loading…', parts[0] === 'tags' ? '#/leaders' : '#/upcoming')}<p class="message">Loading the day's games…</p>`;
      const hash = location.hash;
      Promise.all(need).then(() => { if (location.hash === hash) render(); });
      return;
    }
    document.title = { best: 'Best players', signals: '90% signals', tags: 'Team leaders', matchups: 'By position' }[parts[0]] ?? 'All starters';
    app.innerHTML = { best: bestPage, signals: signalsPage, tags: leadersDayPage, matchups: matchupsPage }[parts[0]]?.(key, parts[2]) ?? dayPage(key);
    for (const g of dayGames(key)) if (g.split) gameFiles.delete(g.id); // a file that failed: try again next time
    return;
  }
  const needLogs = game ? [game.awayId, game.homeId].filter((id) => !logFiles.has(id)) : [];
  if (needLogs.length) { // the two teams' game logs (More stats), opened with the game page
    if (!app.innerHTML.includes('Loading')) app.innerHTML = `${bar('Loading…', list)}<p class="message">Loading the game…</p>`;
    const hash = location.hash;
    Promise.all(needLogs.map(loadLogs)).then(() => { if (location.hash === hash) render(); });
    return;
  }
  if (parts.length === 0) {
    html = teamsPage();
  } else if (parts[0] === 'results') {
    html = resultsPage(); title = 'How did the projections go?';
  } else if (parts[0] === 'upcoming') {
    html = upcomingPage(); title = 'Upcoming games';
  } else if (parts[0] === 'leaders' && (game || !parts[1])) {
    html = game ? leadersGamePage(game) : leadersPage(); title = 'Team leaders';
  } else if (parts[0] === 'together' && (game || !parts[1])) {
    html = game ? togetherGamePage(game) : togetherPage(); title = 'Starting fives together';
  } else if (parts[0] === 'positions') {
    html = positionsPage(); title = 'By position';
  } else if (parts[0] === 'short') {
    html = shortPage(); title = 'How far players fall short';
  } else if (parts[0] === 'accuracy') {
    html = accuracyPage(); title = 'How accurate is it?';
  } else if (game && parts[2] === 'player' && [game.claude?.home, game.claude?.away].some((x) => x?.players.some((p) => p.id === parts[3]))) {
    const p = [...game.claude.home.players, ...game.claude.away.players].find((x) => x.id === parts[3]);
    html = withGame(game, () => gamePlayerPage(game, p)); title = p.name;
  } else if (game) {
    html = withGame(game, () => matchupPage(game)); title = `${teamById(game.awayId).code} @ ${teamById(game.homeId).code}`;
  } else if (team && parts.length === 2) {
    html = teamPage(team); title = team.name;
  } else if (team && parts[2] === 'games') {
    html = gamesPage(team); title = `${team.name} games`;
  } else if (team && parts[2] === 'players') {
    html = playersPage(team); title = `${team.name} players`;
  } else if (team && parts[2] === 'projections') {
    html = projectionsPage(team); title = `${team.name} projections`;
  } else if (team && parts[2] === 'player' && team.players.some((p) => p.id === parts[3])) {
    const player = team.players.find((p) => p.id === parts[3]);
    html = playerPage(team, player); title = player.name;
  } else {
    html = `${bar('Not found', '#/')}<p class="message">That page doesn't exist.</p>`;
  }
  document.title = title;
  app.innerHTML = html;
}

app.addEventListener('click', (e) => {
  const sortBtn = e.target.closest('[data-sort]');
  if (sortBtn) { playerSort = sortBtn.dataset.sort; render(); return; }
  const projSortBtn = e.target.closest('[data-psort]');
  if (projSortBtn) { projectionSort = projSortBtn.dataset.psort; render(); return; }
  const gviewBtn = e.target.closest('[data-gview]');
  if (gviewBtn) { store(GAME_VIEW_KEY, gviewBtn.dataset.gview); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const groupBtn = e.target.closest('[data-group]');
  if (groupBtn) { store(GROUP_KEY, groupBtn.dataset.group); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const qtBtn = e.target.closest('[data-qtsort]');
  if (qtBtn) { store(QSORT_KEY, qtBtn.dataset.qtsort); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const psortBtn = e.target.closest('[data-plsort]');
  if (psortBtn) { store(PSORT_KEY, psortBtn.dataset.plsort); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  for (const [attr, k] of [['beststat', BEST_STAT_KEY], ['besttag', BEST_TAG_KEY], ['sigstat', SIG_STAT_KEY], ['sigmark', SIG_MARK_KEY]]) {
    const b = e.target.closest(`[data-${attr}]`);
    if (b) { store(k, b.dataset[attr]); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  }
  const posBtn = e.target.closest('[data-posset]');
  if (posBtn) {
    const [k, v] = posBtn.dataset.posset.split(':');
    store(POS_KEYS[k], v);
    const y = window.scrollY; render(); window.scrollTo(0, y); return;
  }
  const sstatBtn = e.target.closest('[data-sstat]');
  if (sstatBtn) { store(SHORT_STAT_KEY, sstatBtn.dataset.sstat); const q = app.querySelector('#short-q')?.value ?? ''; const y = window.scrollY; render(); restoreShort(q); window.scrollTo(0, y); return; }
  const ssortBtn = e.target.closest('[data-ssort]');
  if (ssortBtn) { store(SHORT_SORT_KEY, ssortBtn.dataset.ssort); const q = app.querySelector('#short-q')?.value ?? ''; const y = window.scrollY; render(); restoreShort(q); window.scrollTo(0, y); return; }
  const stenBtn = e.target.closest('[data-sten]');
  if (stenBtn) { store(SHORT_TEN_KEY, stenBtn.dataset.sten); const q = app.querySelector('#short-q')?.value ?? ''; const y = window.scrollY; render(); restoreShort(q); window.scrollTo(0, y); return; }
  const diffBtn = e.target.closest('[data-diff]');
  if (diffBtn) { store(DIFF_KEY, diffBtn.dataset.diff); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const viewBtn = e.target.closest('[data-view]');
  if (viewBtn) { store(VIEW_KEY, viewBtn.dataset.view); render(); return; }
  const formulaBtn = e.target.closest('[data-formula]');
  if (formulaBtn) { saveFormula(formulaBtn.dataset.formula); render(); return; }
  const modeBtn = e.target.closest('[data-mode]');
  if (modeBtn) { saveMode(modeBtn.dataset.mode); render(); return; }
  const toPlayer = e.target.closest('a[href*="/player/"]');
  if (toPlayer && /^#\/(day|best|signals|tags|matchups|leaders|together)\//.test(location.hash)) { try { sessionStorage.setItem(BACK_KEY, JSON.stringify({ hash: location.hash, y: window.scrollY })); } catch {} }
  const replaceLink = e.target.closest('a[data-replace]');
  if (replaceLink) { e.preventDefault(); location.replace(replaceLink.getAttribute('href')); return; }
  const row = e.target.closest('tr[data-href]');
  if (row && !e.target.closest('a')) location.hash = row.dataset.href;
});

window.addEventListener('hashchange', () => { restoreY = null; render(); window.scrollTo(0, restoreY ?? 0); restoreY = null; });
// The search box on How far players fall short filters rows as you type (no re-render, so the keyboard stays up).
app.addEventListener('input', (e) => { if (e.target.id === 'short-q') filterShort(e.target.value); });
function restoreShort(q) { const box = app.querySelector('#short-q'); if (box && q) { box.value = q; filterShort(q); } }
// Matchup pages: swipe left for the next upcoming game, right for the previous one.
// Moving between games replaces the page in history, so Back still returns to the games list.
const openGame = (g, page = 'game') => { if (g) location.replace(`#/${page}/${g.id}`); };
let touch = null;
document.addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  // Listens on the whole screen, so a short page (e.g. an empty Daily table) can be swiped below its content (15 Dec 2026).
  // ignore two-finger gestures, tables that scroll sideways, and the screen edge (the phone's own back swipe)
  touch = e.touches.length === 1 && !e.target.closest('.table-wrap') && t.clientX > 24 && t.clientX < innerWidth - 24
    ? { x: t.clientX, y: t.clientY } : null;
}, { passive: true });
document.addEventListener('touchend', (e) => {
  const m = /^#\/(game|leaders|together)\/([^/]+)$/.exec(location.hash);
  const pm = /^#\/game\/([^/]+)\/player\/([^/]+)$/.exec(location.hash);
  const dm = /^#\/(day|best|signals|tags)\/([^/]+)$/.exec(location.hash);
  const gm = /^#\/matchups\/([^/]+)(?:\/([^/]+))?$/.exec(location.hash);
  if (!touch || (!m && !pm && !dm && !gm)) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - touch.x;
  const dy = t.clientY - touch.y;
  touch = null;
  if (Math.abs(dx) < 60 || Math.abs(dx) < 2 * Math.abs(dy)) return; // not a clear sideways swipe
  if (dm) { // all starters: next / previous day (13 Dec 2026, Nate's request)
    const k = neighbourDay(dm[2], dx < 0 ? 1 : -1);
    if (k) location.replace(`#/${dm[1]}/${k}`);
    return;
  }
  if (gm) { // By position: next / previous game of that day
    const list = dayGames(gm[1]);
    const i = Math.max(0, list.findIndex((x) => x.id === gm[2]));
    if (list.length > 1) location.replace(`#/matchups/${gm[1]}/${list[(i + (dx < 0 ? 1 : -1) + list.length) % list.length].id}`);
    return;
  }
  if (pm) { // player page: next / previous player in the same game (7 Dec 2026, Nate's request)
    const g = todaysGames().find((x) => x.id === pm[1]);
    const p = g?.claude && neighbourPlayer(g, pm[2], dx < 0 ? 1 : -1);
    if (p) location.replace(`#/game/${g.id}/player/${p.id}`);
    return;
  }
  openGame(neighbourGame(m[2], dx < 0 ? 1 : -1), m[1]);
}, { passive: true });

// If a newer version of the site has been published than the one this phone is running (its saved copy of
// the page), reload once to pick it up (22 Nov 2026: phones kept showing old versions). The published copy
// tags app.js with ?v=<commit>; asking for the page "no-cache" always gets the current tag.
const runningVersion = new URL(import.meta.url).searchParams.get('v');
if (runningVersion) {
  fetch('./', { cache: 'no-cache' }).then((r) => r.text()).then((page) => {
    const live = /app\.js\?v=([a-z0-9]+)/.exec(page)?.[1];
    const key = `reloadedFor:${live}`;
    let tried = false;
    try { tried = sessionStorage.getItem(key) === '1'; sessionStorage.setItem(key, '1'); } catch { /* private mode */ }
    if (live && live !== runningVersion && !tried) location.reload();
  }).catch(() => { /* offline: keep what we have */ });
}

try {
  const res = await fetch('data/app-data.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(res.status);
  data = await res.json();
  render();
} catch {
  app.innerHTML = `<p class="message">Couldn't load the stats. Check your connection and try again.</p>`;
}
