import { MODES, cut, hundredths, playerStat, show, teamAverage, working } from './calc.js';
import { chanceOver } from './slips.js';
import { MODEL } from './claude.js';
import { LADDERS, LADDER_STATS, MIN_LADDER_MINUTES } from './ladders.js';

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
// since 11 Dec 2026). Every game's lineup is read once, an hour before the day's first game (a game with no
// lineup on RotoWire yet is tried again every 5 minutes). Games that have started show what was saved before tip-off.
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
// "Lineups confirmed" or, while RotoWire still shows a team's lineup as expected, which teams are expected.
function lineupText(g, away, home) {
  if (g.lineup?.rebuilt) return '<b>Rebuilt game</b>: projected after the event with today\'s formula, from only the games before it, using its real starting fives (there was no RotoWire check then).';
  const st = g.lineup?.status;
  const exp = !st ? [] : [[away, st.away], [home, st.home]].filter(([, s]) => s === 'expected').map(([t]) => t.code);
  if (!exp.length) return `<b>Lineups confirmed</b> (RotoWire, ${clockText(g.lineup.at)}). Projections use the confirmed starters and who's out.`;
  return `<b>Expected lineup${exp.length > 1 ? 's' : ''}: ${exp.map(esc).join(' and ')}</b> (RotoWire, ${clockText(g.lineup.at)}; ${exp.length > 1 ? 'not confirmed at the time' : 'the other team was confirmed'}). Projections use RotoWire's expected starters and who's out.`;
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
  return `${bar('NBA 2026-27', null, checkedText(data.checked))}${upcoming}<ul class="teams">${rows}</ul>`;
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
function upcomingPage() {
  const view = readStored(VIEW_KEY, ['games', 'diffs'], 'games');
  const games = data.upcoming?.games ?? [];
  const rows = games.map((g) => {
    const away = teamById(g.awayId);
    const home = teamById(g.homeId);
    const note = g.note ? `<span class="note">${esc(g.note)}</span>` : '';
    const score = !g.claude ? '' : lineupReady(g)
      ? `<span class="proj-score">${one(g.claude.away.score)} – ${one(g.claude.home.score)}</span>`
      : `<span class="proj-score waiting">Lineup from ${checkFrom(g)}</span>`;
    return `<li><a class="game-row" href="#/game/${g.id}">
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
  const earlier = [...days].map(([day, list]) => `<h3 class="day">${esc(day)}</h3>${dayLink(dayKey(list[0].start), dayGames(dayKey(list[0].start)).length)}${betsLink(dayKey(list[0].start))}<ul class="games-list">${list.map((g) => {
    const away = teamById(g.awayId);
    const home = teamById(g.homeId);
    const status = g.final ? `<span class="proj-score">Final ${g.final.score[g.awayId]} – ${g.final.score[g.homeId]}</span>` : '<span class="proj-score">Started</span>';
    return `<li><a class="game-row" href="#/game/${g.id}">
      <span class="teams-line">${pill(away)}<span class="at">@</span>${pill(home)}</span>
      <span class="when">${status}${startText(g.start)}</span></a></li>`;
  }).join('')}</ul>`).join('');
  const earlierList = earlier ? `<h2 class="group">Earlier games <small>pre-game projections${data.upcoming.earlier.some((g) => g.final) ? ', checked' : ''}</small></h2>${earlier}` : '';
  const body = !games.length && !earlier ? null : view === 'diffs' ? differences(games) : `${games.length ? `${dayLink(dayKey(games[0].start), dayGames(dayKey(games[0].start)).length)}${betsLink(dayKey(games[0].start))}<ul class="games-list">${rows}</ul>` : ''}${earlierList}`;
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
const REACH_SORTS = ['safe', 'high', 'prjp', 'safep', 'highp'];
// Reach % rows back (15 Dec 2026, Nate: "add sort buttons for highest projection percentage, highest safe projection
// percentage, highest max projection percentage"): by the (N%) beside the projection, the safe or the high number.
const PSORT_VALUES = ['pts-proj', 'reb-proj', 'ast-proj', ...REACH_SORTS.flatMap((w) => ['pts', 'reb', 'ast'].map((s) => `${s}-${w}`))];
function sortPlayers(g, list, how, side) {
  const m = /^(pts|reb|ast)-(over|under)$/.exec(how);
  if (m) {
    const v = (p) => { const x = safeParts(p.id, m[1], p[m[1]]); const pc = x && (m[2] === 'over' ? x.overPct : x.underPct); return pc ?? -1; };
    return [...list].sort((a, b) => v(b) - v(a) || b.min - a.min);
  }
  // Offence / Defence (10 Dec 2026, Nate: "one for higher offense and one for higher defense"): his on-court
  // scores, best first (defence: plus is good), players without one last, ties by minutes. Net = Off + Def
  // (10 Dec 2026, Nate: "add defense + offense").
  if (how === 'off' || how === 'def' || how === 'net') {
    const v = (p) => { const r = ratingOf(g, side, p.id); return r ? (how === 'off' ? r.off : how === 'def' ? defScore(r) : r.off + defScore(r)) : -Infinity; };
    return [...list].sort((a, b) => v(b) - v(a) || b.min - a.min);
  }
  if (how.endsWith('-proj')) {
    const s = how.slice(0, -5);
    return [...list].sort((a, b) => b[s] - a[s] || b.min - a.min);
  }
  if (!RUNG_STATS.includes(how)) return list;
  const key = (p) => projRung(g, p.id, how, p[how]);
  return list.map((p) => ({ p, r: key(p) })).sort((a, b) => (b.r.chance ?? 0) - (a.r.chance ?? 0) || b.r.n - a.r.n || b.p.min - a.p.min).map((x) => x.p);
}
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

// Odds of the safe number (11 Dec 2026, Nate: "get rid of the def… the ladder… the Sportsbet odds. What I want it
// replaced with is the odds of the safe number"): Claude's chance he reaches the gold safe number S (S+), and under it
// Sportsbet's price for that exact rung (SB — when Sportsbet doesn't offer it; nothing without a Sportsbet ladder).
function safeOddsHtml(g, pid, stat, mu, actual, cls) {
  const x = safeParts(pid, stat, mu);
  if (!x || x.safe < 1) return '';
  const chance = chanceOverLine(mu, stat, x.safe - 0.5);
  const rung = g.sportsbet?.[pid]?.[stat]?.find((r) => r.n === x.safe);
  const sb = !g.sportsbet ? '' : rung?.price ? `SB $${rung.price.toFixed(2)}` : 'SB —';
  return `<span class="${cls}"><b>${x.safe}+ · ${chance === null ? '—' : pct(chance)}</b>${sb ? `<span>${sb}</span>` : ''}</span>`;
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
function mixedPlayers(g, away, home, how) {
  const all = [[away, g.claude.away], [home, g.claude.home]].flatMap(([t, side]) => byMinutes(side).map((p) => ({ p, t, side })));
  const m = /^(pts|reb|ast)-(safe|high|prjp|safep|highp)$/.exec(how);
  if (m) {
    const v = ({ p, t }) => withGame(g, () => {
      const st = m[1];
      const x = safeParts(p.id, st, p[st]);
      const n = m[2] === 'prjp' ? Number(whole(p[st])) : !x ? null : m[2].startsWith('safe') ? x.safe : x.high;
      if (n === null || n === undefined) return -1;
      if (m[2] === 'safe' || m[2] === 'high') return n;
      return reachPct(g, t.id, p.id, st, n) ?? -1;
    });
    return all.map((x) => ({ x, v: v(x) })).sort((a, b) => b.v - a.v || b.x.p.min - a.x.p.min).map((y) => y.x);
  }
  const order = withGame(g, () => sortPlayers(g, all.map((x) => x.p), how));
  return order.map((p) => all.find((x) => x.p === p));
}
// Starters and bench combined (14 Dec 2026, Nate: "Combine starters and bench"): the first button now shows everyone.
const inGroup = () => () => true;
function playersView(g, away, home) {
  const c = g.claude;
  const how = readStored(PSORT_KEY, PSORT_VALUES, 'pts-proj');
  const group = readStored(GROUP_KEY, ['starters', 'odds', 'quarters', 'sb90'], 'starters');
  // Both teams in one list (15 Dec 2026, Nate: "I don't want the teams separated… sort the highest percentage of
  // overs and unders and all players in the game"): every player in the game in the chosen order, team tag on each card.
  // Bench players hidden (15 Dec 2026, Nate: "make the bench players disappear. Make sure to give them projections but
  // I don't want to see them"): only starters are listed; bench players are still projected (team totals, Odds).
  const cards = mixedPlayers(g, away, home, how).filter(({ p }) => p.starter).map(({ p, t, side }) => {
    const stat = (s) => `<span class="pstat"><small>${SHORT[s]}</small>${safeHtml(p.id, s, p[s], actual?.[LADDER_STATS.indexOf(s)], (n) => reachPct(g, t.id, p.id, s, n))}</span>`;
    const actual = g.final ? g.final.actual[p.id] : undefined;
    const got = !g.final ? '' : actual ? `<p class="pgot">Got ${actual[0]} pts · ${actual[1]} reb · ${actual[2]} ast</p>` : '<p class="pgot">Didn\'t play</p>';
    return `<a class="pcard" href="#/game/${g.id}/player/${p.id}"><span class="ptop"><span class="pname">${pill(t)} ${esc(p.name)}<span class="prole">${roleTag(p)}${tagOf(p)}${backTag(p)}</span>${ratingLine(ratingOf(g, side, p.id))}</span><span class="pmin"><span><b>${Math.floor(p.min)}</b> MIN</span>${minutesPctHtml(minutesPct(g, t.id, p))}</span></span><span class="pstats">${stat('pts')}${stat('reb')}${stat('ast')}</span>${got}</a>`;
  }).join('');
  const both = `<section class="team-card"><h3 class="team-head"><span>${esc(away.code)} @ ${esc(home.code)}</span><small>${esc(away.code)} ${Math.floor(c.away.score)} · ${esc(home.code)} ${Math.floor(c.home.score)}</small></h3>${cards || '<p class="none">No players projected 15+ minutes</p>'}</section>`;
  return `
    <div class="switch four" role="group" aria-label="Players shown"><button data-group="starters" aria-pressed="${group === 'starters'}">Players</button><button data-group="odds" aria-pressed="${group === 'odds'}">Odds</button><button data-group="quarters" aria-pressed="${group === 'quarters'}">Quarters</button><button data-group="sb90" aria-pressed="${group === 'sb90'}">SB 90%</button></div>
    ${group === 'quarters' ? quartersView(g, away, home) : ''}
    ${group === 'sb90' ? sb90View(g, away, home) : ''}
    ${group !== 'starters' ? '' : `<div class="switch three psort" role="group" aria-label="Order">${['proj', ...REACH_SORTS].map((w) => ['pts', 'reb', 'ast'].map((st) => `<button data-plsort="${st}-${w}" aria-pressed="${how === `${st}-${w}`}">${SHORT[st]} ${({ proj: 'proj', safe: 'safe', high: 'high', prjp: 'proj %', safep: 'safe %', highp: 'high %' })[w]}</button>`).join('')).join('')}</div>`}
    ${group === 'odds' ? oddsTables(g, away, home) : group === 'quarters' || group === 'sb90' ? '' : both}
    ${group !== 'starters' ? '' : `<p class="legend notes"><span>Big number = projected minutes</span><span>Red = how far he finishes under Claude\'s projection on average when he goes under; gold = the safe number (projection minus red)</span><span>Green = how far he finishes over Claude\'s projection on average when he goes over; the second gold number = projection plus green</span><span>Middle number = Claude\'s projection; (N%) = share of his games this season he reached that number</span><span>Proj = highest projection; safe = highest gold safe number (red row); high = highest gold high number (green row); proj % / safe % / high % = highest (N%) beside the projection, the safe number or the high number</span><span>Off / Def = his offence and defence scores (points per 100 possessions v his team\'s usual with him on court); plus is good for both</span></p>`}
    ${g.lineup?.confirmed && Object.keys(g.props ?? {}).length ? '<p class="working">Points, rebounds and assists mix Claude\'s formula with Sportsbet\'s figure for each player (the point its ladder makes 50/50, where it has one): 75% Sportsbet for points and assists, 60% for rebounds. Tested on 320 games this season: misses about 4% smaller for points and 2–3% for rebounds and assists.</p>' : ''}
    <a class="upcoming-link" href="#/accuracy"><span>How accurate is it?</span><span class="gp">›</span></a>`;
}


// SB 90% (17 Dec 2026, Nate: "any player that has gone over the SB line 90+ % or gone under the SB line 90+ %"):
// every player in the game projected 15+ min (starters and bench) whose games for this team before tip-off with a
// saved Sportsbet main line (Projection record's "Over SB line") went over it 90%+ or under it 90%+, for PTS / REB /
// AST, with at least SB90_MIN games. Whole numbers: 10 × hits ≥ 9 × games.
const SB90_MIN = 1;
const SB90_SORT_KEY = 'sb90Sort';
function sbRecord(g, teamId, pid, stat) {
  const L = logFiles.get(teamId);
  const gs = teamGames(teamId, g.start);
  if (!L || !gs) return null;
  const before = new Set(gs.map((x) => x.id));
  const rows = (L.players[pid]?.proj ?? []).filter((r) => before.has(r[0]) && r[1] === stat && r[4] !== null);
  return { n: rows.length, over: rows.filter((r) => r[3] > r[4]).length, under: rows.filter((r) => r[3] < r[4]).length };
}
function sb90View(g, away, home) {
  // Team tables (18 Dec 2026, Nate: the "Gets the most and gives up the least" box "on the top of the page and then
  // I want the tables to be the team that has the stat ie no table for points but a table of rebounds for GSW with
  // every players records in the stat"): one table per stat that has a team, with every player of that team
  // projected 15+ min: his record over and under Sportsbet's main line in that stat, tonight's line, Got.
  if (!away.gp || !home.gp) return '<section class="card"><p class="card-line">Not enough games yet.</p></section>';
  const win = bothWinners(away, home);
  const by = readStored(SB90_SORT_KEY, ['min', 'over', 'games', 'odds', 'line', 'proj'], 'min');
  const sides = { [away.id]: g.claude.away, [home.id]: g.claude.home };
  const pctOf = (h, n) => (n ? cut(100 * h, n) : -1);
  // Both teams, all three stats (18 Dec 2026, Nate: "Can you add both teams for all three stats"): a table for
  // each stat and team (away then home); the team that gets the most and gives up the least is marked ★.
  const tables = BOTH_STATS.flatMap(([st, label]) => [away, home].map((t) => [st, label, t])).map(([st, label, t]) => {
    const rows = byMinutes(sides[t.id]).map((p) => ({ p, r: sbRecord(g, t.id, p.id, st) ?? { n: 0, over: 0, under: 0 } }));
    // Odds sort (18 Dec 2026, Nate: "I also want to sort by odds"): biggest Sportsbet over price first, players
    // without one last, ties by the over record then minutes.
    const price = (p) => propOf(g, p.id, st)?.over ?? -1;
    const byRec = (x, y) => pctOf(y.r.over, y.r.n) - pctOf(x.r.over, x.r.n) || y.r.n - x.r.n;
    if (by === 'over') rows.sort((x, y) => byRec(x, y) || y.p.min - x.p.min);
    if (by === 'odds') rows.sort((x, y) => price(y.p) - price(x.p) || byRec(x, y) || y.p.min - x.p.min);
    // Most games (18 Dec 2026, Nate: "sort by highest/highest… So 3/6 is higher than 5/5"): most games with a
    // Sportsbet line first, then most overs, then minutes.
    // Line sort (18 Dec 2026, Nate: "Tonight should sort by highest line"): the Tonight heading sorts by Sportsbet's
    // line, highest first (players without one last; ties by over price, then record, then minutes).
    const lineOf = (p) => propOf(g, p.id, st)?.line ?? -1;
    if (by === 'line') rows.sort((x, y) => lineOf(y.p) - lineOf(x.p) || price(y.p) - price(x.p) || byRec(x, y) || y.p.min - x.p.min);
    // Projection sort (18 Dec 2026, Nate: "add a sort button for highest projection"): Claude's projection for
    // this stat, highest first, ties by minutes.
    if (by === 'proj') rows.sort((x, y) => (y.p[st] ?? -1) - (x.p[st] ?? -1) || y.p.min - x.p.min);
    if (by === 'games') rows.sort((x, y) => y.r.n - x.r.n || y.r.over - x.r.over || y.p.min - x.p.min);
    const rec = (h, n, dir) => (n ? `${h}/${n}<br><small${10 * h >= 9 * n ? ` class="sb90hit ${dir}"` : ''}>${cut(100 * h, n)}%</small>` : '—');
    const body = rows.map(({ p, r }) => {
      const line = propOf(g, p.id, st);
      const act = g.final ? g.final.actual[p.id] : undefined;
      const v = act?.[LADDER_STATS.indexOf(st)];
      let got = '';
      if (g.final) got = act === undefined || act === null ? '<small>Didn\'t play</small>' : `${v}${line ? ` ${v > line.line ? '✓' : '✗'}` : ''}`;
      return `<tr><td><a href="#/game/${g.id}/player/${p.id}">${esc(p.name)}</a>${p.starter ? '' : ' <small>Bench</small>'}</td><td>${rec(r.over, r.n, 'over')}</td><td>${line ? `${line.line}${line.over ? `<br><small>$${line.over.toFixed(2)}</small>` : ''}` : '—'}</td>${g.final ? `<td>${got}</td>` : ''}</tr>`;
    }).join('');
    const th = (k, name) => `<th class="sbsort"${by === k ? ' aria-sort="descending"' : ''}><button data-sb90sort="${by === k ? 'min' : k}">${name}${by === k ? ' ↓' : ''}</button></th>`;
    return `<section class="card"><h3 class="card-h">${label} · ${pill(t)}${win[st] === t ? ' ★' : ''}</h3><table class="fst sb90"><thead><tr><th>Player</th>${th('over', 'Over')}${th('line', 'Tonight')}${g.final ? '<th>Got</th>' : ''}</tr></thead><tbody>${body}</tbody></table></section>`;
  }).join('');
  const sortBtn = (k, name) => `<button data-sb90sort="${k}" aria-pressed="${by === k}">${name}</button>`;
  const sortBar = tables ? `<div class="switch three" role="group" aria-label="Order">${sortBtn('min', 'Minutes')}${sortBtn('over', 'Over %')}${sortBtn('games', 'Most games')}${sortBtn('odds', 'Odds')}${sortBtn('proj', 'Projection')}</div>` : '';
  return `<section class="card">${bothBoxHtml(win)}</section>${sortBar}${tables}
    <p class="card-small">A table for each stat and team (★ = the team that gets the most and gives up the least in that stat), with every player of that team projected 15+ min (starters and bench). Over = his games for this team before this one with a saved Sportsbet main line in that stat, and how many he went over it (90%+ highlighted). Order: Minutes (projected), Over % (highest %, then most games), Most games (most games, then most overs: 3/6 above 5/5), Odds (Sportsbet's over price, biggest first) or Projection (Claude's projection for that stat, highest first); tapping the Over heading sorts by Over %, the Tonight heading by Sportsbet's line (highest first). Tonight = Sportsbet's line with its over price; Got ✓ = he went over it. Sportsbet's main lines were only saved from late November, so records are short.</p>`;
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

// Odds page (11 Dec 2026, Nate: "Instead of the bench button I would like an odds button… Table 1: sorts by highest
// odds in points, rebounds, and assists for both teams. Table 2: … sorts by the highest odds (teams are mixed
// together and stats are mixed as well)"). Each row is a player's safe number for one stat with Claude's chance of
// reaching it and Sportsbet's price for that number; "highest odds" = Sportsbet's biggest price (Nate: "I meant
// Sportsbet odds"), ties by Claude %; rows Sportsbet doesn't price go last, by Claude %. Table 1 is each team in
// turn (away then home), Points, Rebounds, Assists within it (Nate: "Team A points then Team A rebounds then Team A
// assists then the same for Team B"). Every player projected 15+ minutes (starters and bench) with a shortfall record and a safe
// number of 1 or more.
function oddsRows(g, away, home) { return withGame(g, () => oddsRowsIn(g, away, home)); }
function oddsRowsIn(g, away, home) {
  const rows = [];
  for (const [t, side] of [[away, g.claude.away], [home, g.claude.home]]) {
    for (const p of byMinutes(side)) {
      for (const stat of ['pts', 'reb', 'ast']) {
        const x = safeParts(p.id, stat, p[stat]);
        if (!x || x.safe < 1) continue;
        const chance = chanceOverLine(p[stat], stat, x.safe - 0.5);
        if (chance === null) continue;
        const rung = g.sportsbet?.[p.id]?.[stat]?.find((r) => r.n === x.safe);
        const got = g.final ? g.final.actual[p.id]?.[LADDER_STATS.indexOf(stat)] : undefined;
        rows.push({ t, p, stat, safe: x.safe, chance, price: rung?.price ?? null, got });
      }
    }
  }
  return rows.sort((a, b) => (b.price ?? 0) - (a.price ?? 0) || b.chance - a.chance || b.safe - a.safe || b.p.min - a.p.min);
}
// "Claude" and "SB" headings sort both tables (11 Dec 2026, Nate: "The "Claude" and "SB" should be sort buttons"):
// SB = biggest Sportsbet price first (ties by Claude %); Claude = highest Claude % first (ties by bigger price).
const ODDS_SORT_KEY = 'oddsSort';
const MULTI_MIN = 1.3;
// Multi legs: starters only, safe number at least 10 points / 6 rebounds / 4 assists (13 Dec 2026, Nate: "make sure
// the multi includes no bench players. No one under 10+ points, 6+ rebounds, 4+ assists"); same rule in build.js.
const MULTI_SAFE_MIN = { pts: 10, reb: 6, ast: 4 };
// Tables 1–3 (15 Dec 2026, Nate: "must have 5+ points, 4+ rebounds, or 2+ assists and must have SB as well").
const TABLE_SAFE_MIN = { pts: 5, reb: 4, ast: 2 };
const multiLeg = (r) => r.price >= MULTI_MIN && r.p.starter && r.safe >= MULTI_SAFE_MIN[r.stat];
// Safe (11 Dec 2026, Nate: "The safe button should also sort by highest to lowest"): biggest safe number first,
// ties by Claude %, then bigger price. SB: biggest Sportsbet price first, ties by Claude % (needed again for the
// daily table, where several games' rows are joined together).
function sortOdds(rows, by) {
  if (by === 'sb') rows.sort((a, b) => (b.price ?? 0) - (a.price ?? 0) || b.chance - a.chance || b.safe - a.safe || b.p.min - a.p.min);
  if (by === 'safe') rows.sort((a, b) => b.safe - a.safe || b.chance - a.chance || (b.price ?? 0) - (a.price ?? 0) || b.p.min - a.p.min);
  if (by === 'claude') rows.sort((a, b) => b.chance - a.chance || (b.price ?? 0) - (a.price ?? 0) || b.safe - a.safe || b.p.min - a.p.min);
  return rows;
}
// Locked multi legs (13 Dec 2026, Nate: "the multi locks. Nothing can be added later or taken away"): saved by the
// update that first had the game's lineup and Sportsbet ladders (g.multiLock), shown instead of the live figures.
function lockedLegs(g, away, home) {
  return g.multiLock.legs.map((l) => {
    const t = l.teamId === home.id ? home : away;
    const got = g.final ? g.final.actual[l.id]?.[LADDER_STATS.indexOf(l.stat)] : undefined;
    return { t, p: { id: l.id, name: l.name, starter: l.starter }, stat: l.stat, safe: l.safe, chance: l.chance, price: l.price, got, g, opp: t === away ? home : away, home: t === home };
  });
}
const lockTime = (at) => new Intl.DateTimeFormat('en-AU', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(at));
function oddsTables(g, away, home) {
  const by = readStored(ODDS_SORT_KEY, ['sb', 'claude', 'safe'], 'sb');
  // Rows Sportsbet doesn't price are left off once the game has Sportsbet lines (12 Dec 2026, Nate: "I thought we
  // removed the no odds").
  const rows = sortOdds(oddsRows(g, away, home), by).filter((r) => r.price || !g.sportsbet);
  if (!rows.length) return '<p class="none">No players with a safe number yet (each needs 5+ games of Claude\'s projections).</p>';
  const sb = Boolean(g.sportsbet);
  const res = (r) => (!g.final ? '' : r.got === undefined || r.got === null ? '<td class="res">DNP</td>' : `<td class="res">${r.got} ${r.got >= r.safe ? '<b class="ok">✓</b>' : '<b class="no">✗</b>'}</td>`);
  const head = (withStat) => `<tr><th>Player</th>${withStat ? '<th>Stat</th>' : ''}<th${by === 'safe' ? ' aria-sort="descending"' : ''}><button data-osort="safe">Safe</button></th><th${by === 'claude' ? ' aria-sort="descending"' : ''}><button data-osort="claude">Claude</button></th>${sb ? `<th${by === 'sb' ? ' aria-sort="descending"' : ''}><button data-osort="sb">SB</button></th>` : ''}${g.final ? '<th>Got</th>' : ''}</tr>`;
  const row = (r, withStat) => `<tr><td class="nm">${pill(r.t)} <a href="#/game/${g.id}/player/${r.p.id}">${esc(r.p.name)}</a>${r.p.starter ? '' : ' <span class="tag">Bench</span>'}</td>${withStat ? `<td>${SHORT[r.stat]}</td>` : ''}<td><span class="safenum">${r.safe}+</span></td><td class="ch">${pct(r.chance)}</td>${sb ? `<td>${r.price ? `$${r.price.toFixed(2)}` : '—'}</td>` : ''}${res(r)}</tr>`;
  // Three tables (11 Dec 2026, Nate: "Table one: both teams points… Table 2: the same but rebounds… Table 3: the
  // same but assists"): one per stat, both teams mixed, each sorted by the chosen heading. Only safe numbers of
  // 10+ points / 6+ rebounds / 4+ assists (MULTI_SAFE_MIN; 14 Dec 2026, Nate), starters and bench.
  const tables = ['pts', 'reb', 'ast'].map((stat, n) => {
    const list = rows.filter((r) => r.stat === stat && r.safe >= TABLE_SAFE_MIN[stat] && r.price !== null);
    return `<section class="card"><h3 class="card-h">Table ${n + 1} · ${LONG[stat]}</h3>${list.length ? `<table class="odds">${head(false)}${list.map((r) => row(r, false)).join('')}</table>` : `<p class="none">No safe number of ${TABLE_SAFE_MIN[stat]}+ ${LONG[stat].toLowerCase()} with a Sportsbet price.</p>`}</section>`;
  }).join('');
  // Multi (11 Dec 2026, Nate: "at the bottom of the three tables can you add a multi with all legs paying $1.30 or
  // more"): every row above whose Sportsbet price is $1.30+ (MULTI_MIN), biggest price first; price = the legs'
  // prices multiplied, Claude's chance = theirs multiplied (as if independent). On finished games each leg gets
  // ✓/✗ (didn't play = void, left out) and the multi Won / Lost.
  const legs = g.multiLock ? lockedLegs(g, away, home) : rows.filter(multiLeg).sort((a, b) => b.price - a.price || b.chance - a.chance);
  const live = legs.filter((r) => !g.final || (r.got !== undefined && r.got !== null));
  const price = live.reduce((x, r) => x * r.price, 1);
  const chance = live.reduce((x, r) => x * r.chance, 1);
  const result = !g.final || !live.length ? '' : live.every((r) => r.got >= r.safe) ? ' <b class="ok">✓ Won</b>' : ' <b class="no">✗ Lost</b>';
  const legRow = (r) => `<tr><td class="nm">${pill(r.t)} <a href="#/game/${g.id}/player/${r.p.id}">${esc(r.p.name)}</a></td><td>${SHORT[r.stat]}</td><td><span class="safenum">${r.safe}+</span></td><td class="ch">${pct(r.chance)}</td><td>$${r.price.toFixed(2)}</td>${res(r)}</tr>`;
  const multi = `<section class="card"><h3 class="card-h">Multi · starters · legs $${MULTI_MIN.toFixed(2)}+ · 10+ pts, 6+ reb, 4+ ast</h3>${!legs.length ? `<p class="none">No starter in this game has a safe number of 10+ points, 6+ rebounds or 4+ assists paying $${MULTI_MIN.toFixed(2)} or more.</p>` : `<table class="odds"><tr><th>Player</th><th>Stat</th><th>Safe</th><th>Claude</th><th>SB</th>${g.final ? '<th>Got</th>' : ''}</tr>${legs.map(legRow).join('')}</table>
    <p class="multi-sum">${live.length} leg${live.length === 1 ? '' : 's'} · <b>$${price.toFixed(2)}</b> · Claude ${pct(chance)}${result}</p>`}
    ${g.multiLock ? `<p class="working">🔒 Locked ${esc(lockTime(g.multiLock.lockedAt))} with the morning lineup and Sportsbet's prices; nothing is added or taken away after that.</p>` : ''}<p class="working">Price = the legs' Sportsbet prices multiplied; Sportsbet's own same game multi price is usually lower. Claude's chance multiplies the legs' chances as if they were separate games; legs in one game tend to miss together, so the real chance is lower (Claude's multi chances ran 6–11 points high when tested on 320 games).</p></section>`;
  return `${multi}${tables}
    <p class="working">Safe = the gold safe number (projection minus his average miss when under). Claude = Claude's chance he reaches it. SB = Sportsbet's price for that exact number; numbers Sportsbet doesn't offer are left off. Only safe numbers of 10+ points, 6+ rebounds or 4+ assists. Players projected 15+ minutes, starters and bench. Tap Safe, Claude or SB to sort by the safe number, Claude's chance or Sportsbet's price, biggest first.</p>`;
}


// Daily table (12 Dec 2026, Nate: "Every game for every day on one sortable table… I can sort through the highest
// points, rebounds, and assists for that day. Same sort buttons as the individual games"): the Odds page's three
// tables (Points, Rebounds, Assists) with every game of one Melbourne day mixed together, sorted by the same
// Safe / Claude / SB headings (same remembered choice). Games without projections yet (lineup not in) are left out.
const dayKey = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const dayGames = (key) => todaysGames().filter((g) => dayKey(g.start) === key).sort((a, b) => a.start.localeCompare(b.start));
const dayLink = (key, n) => `<a class="upcoming-link day-link" href="#/day/${key}"><span>Daily table</span><span class="gp">${n} game${n === 1 ? '' : 's'} · points, rebounds, assists ›</span></a>`;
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
function dayPage(key) {
  const games = dayGames(key);
  const dayName = games.length ? new Intl.DateTimeFormat('en-AU', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(games[0].start)) : key;
  const ready = games.filter((g) => g && !g.split && g.claude && lineupReady(g));
  const by = readStored(ODDS_SORT_KEY, ['sb', 'claude', 'safe'], 'sb');
  const rows = sortOdds(ready.flatMap((g) => {
    const away = teamById(g.awayId);
    const home = teamById(g.homeId);
    return oddsRows(g, away, home).map((r) => ({ ...r, g, opp: r.t === away ? home : away, home: r.t === home }));
  }), by).filter((r) => r.price || !ready.some((g) => g.sportsbet));
  // Rows Sportsbet doesn't price are left off (12 Dec 2026, Nate: "if there is no SB odds please remove them…
  // it's just a waste of space"); only when no game of the day has Sportsbet lines yet are all rows shown.
  const waiting = games.length - ready.length;
  const note = waiting ? `<p class="working">${waiting} game${waiting === 1 ? '' : 's'} not in the table yet (projections show once the lineup is in).</p>` : '';
  if (!rows.length) return `${bar(`Daily table · ${dayName}`, '#/upcoming')}${dayNav(key)}<p class="message">No players with a safe number for this day yet.</p>${note}`;
  const sb = ready.some((g) => g.sportsbet);
  const fin = ready.some((g) => g.final);
  const res = (r) => (!fin ? '' : !r.g.final ? '<td class="res"></td>' : r.got === undefined || r.got === null ? '<td class="res">DNP</td>' : `<td class="res">${r.got} ${r.got >= r.safe ? '<b class="ok">✓</b>' : '<b class="no">✗</b>'}</td>`);
  const th = (k, label) => `<th${by === k ? ' aria-sort="descending"' : ''}><button data-osort="${k}">${label}</button></th>`;
  const head = `<tr><th>Player</th>${th('safe', 'Safe')}${th('claude', 'Claude')}${sb ? th('sb', 'SB') : ''}${fin ? '<th>Got</th>' : ''}</tr>`;
  const row = (r) => `<tr><td class="nm"><a href="#/game/${r.g.id}/player/${r.p.id}">${esc(r.p.name)}</a><small class="vs">${pill(r.t)} ${r.home ? 'v' : '@'} ${esc(r.opp.code)}${r.p.starter ? '' : ' · Bench'}</small></td><td><span class="safenum">${r.safe}+</span></td><td class="ch">${pct(r.chance)}</td>${sb ? `<td>$${r.price.toFixed(2)}</td>` : ''}${res(r)}</tr>`;
  const tables = ['pts', 'reb', 'ast'].map((stat, n) => {
    const list = rows.filter((r) => r.stat === stat && (!sb || r.price !== null));
    return `<section class="card"><h3 class="card-h">Table ${n + 1} · ${LONG[stat]}</h3>${list.length ? `<table class="odds">${head}${list.map(row).join('')}</table>` : `<p class="none">No safe number with a Sportsbet price.</p>`}</section>`;
  }).join('');
  // Multi (12 Dec 2026, Nate: "Add the multi to the daily table"): as on a game's Odds page, every row of the day
  // paying $1.30+ (MULTI_MIN), biggest price first; price and Claude's chance = the legs' multiplied. Didn't play =
  // void (left out); Won once every live leg is in, Lost as soon as one misses, else Waiting.
  // Back to the 12 Dec rules (15 Dec 2026, Nate: "make the daily table go back to the rules when we had the 181-1
  // multi"): every row of the day at $1.30+, starters and bench, any safe number; live figures, not the morning lock.
  const legs = rows.filter((r) => r.price >= MULTI_MIN)
    .sort((a, b) => b.price - a.price || b.chance - a.chance);
  const live = legs.filter((r) => !r.g.final || (r.got !== undefined && r.got !== null));
  const mPrice = live.reduce((x, r) => x * r.price, 1);
  const mChance = live.reduce((x, r) => x * r.chance, 1);
  const lost = live.some((r) => r.g.final && r.got < r.safe);
  const done = live.length && live.every((r) => r.g.final);
  const mResult = !live.length || !fin ? '' : lost ? ' <b class="no">✗ Lost</b>' : done ? ' <b class="ok">✓ Won</b>' : ' · waiting on later games';
  const legRow = (r) => `<tr><td class="nm"><a href="#/game/${r.g.id}/player/${r.p.id}">${esc(r.p.name)}</a><small class="vs">${pill(r.t)} ${r.home ? 'v' : '@'} ${esc(r.opp.code)}${r.p.starter ? '' : ' · Bench'}</small></td><td>${SHORT[r.stat]}</td><td><span class="safenum">${r.safe}+</span></td><td class="ch">${pct(r.chance)}</td><td>$${r.price.toFixed(2)}</td>${res(r)}</tr>`;
  const multi = !sb ? '' : `<section class="card"><h3 class="card-h">Multi · legs $${MULTI_MIN.toFixed(2)}+</h3>${!legs.length ? `<p class="none">No safe number today pays $${MULTI_MIN.toFixed(2)} or more.</p>` : `<table class="odds"><tr><th>Player</th><th>Stat</th><th>Safe</th><th>Claude</th><th>SB</th>${fin ? '<th>Got</th>' : ''}</tr>${legs.map(legRow).join('')}</table>
    <p class="multi-sum">${live.length} leg${live.length === 1 ? '' : 's'} · <b>$${mPrice.toFixed(2)}</b> · Claude ${mChance < 0.01 ? 'under 1%' : pct(mChance)}${mResult}</p>`}
<p class="working">Price = the legs' Sportsbet prices multiplied (legs from different games make a normal multi; legs from the same game need a same game multi, which Sportsbet usually prices lower). Claude's chance multiplies the legs' chances; legs in one game tend to miss together, so the real chance is lower.</p></section>`;
  return `${bar(`Daily table · ${dayName}`, '#/upcoming')}${dayNav(key)}<p class="working">${ready.length} game${ready.length === 1 ? '' : 's'}: ${ready.map((g) => `${esc(teamById(g.awayId).code)} @ ${esc(teamById(g.homeId).code)}`).join(', ')}</p>${note}${multi}${tables}
    <p class="working">Safe = the gold safe number (projection minus his average miss when under). Claude = Claude's chance he reaches it. SB = Sportsbet's price for that exact number; numbers Sportsbet doesn't offer are left off. Players projected 15+ minutes, starters and bench, from every game of the day. Tap Safe, Claude or SB to sort, biggest first. Tap a name for his player page.</p>`;
}

// All bets (18 Dec 2026, Nate: "a new page that allows me to sort for highest % with sb price, highest projections
// with sb price, odds highest and lowest… mix all games players and stats in one sortable table"): every Sportsbet
// ladder rung (N+ points, rebounds, assists) for every player projected 15+ minutes in every game of one Melbourne
// day whose lineup is in, with Claude's chance he reaches it (chanceOverLine(projection, N − 0.5), rungs under 3%
// left off) and his projection (decimals dropped). Order (localStorage betsSort): Claude % (ties: bigger price), Minutes (most projected minutes, ties: Claude %; 18 Dec 2026),
// Projection (ties: Claude %), Odds high (ties: Claude %), Odds low (ties: Claude %). Shows BETS_PAGE rows at a time.
const BETS_SORT_KEY = 'betsSort';
const BETS_SORTS = [['claude', 'Claude %'], ['proj', 'Projection'], ['high', 'Odds high'], ['low', 'Odds low'], ['min', 'Minutes']];
const BETS_PAGE = 150;
const BETS_MIN = { pts: 10, reb: 6, ast: 4 };
// Stat buttons under the order buttons (18 Dec 2026, Nate: "separate buttons for points, rebounds, and assists"):
// All (default) or one stat only (localStorage betsStat).
const BETS_STAT_KEY = 'betsStat';
const BETS_STATS = [['all', 'All'], ['pts', 'Points'], ['reb', 'Rebounds'], ['ast', 'Assists']];
let betsShown = BETS_PAGE;
function betRows(g) {
  return withGame(g, () => {
    const away = teamById(g.awayId);
    const home = teamById(g.homeId);
    const rows = [];
    for (const [t, side] of [[away, g.claude.away], [home, g.claude.home]]) {
      for (const p of byMinutes(side)) {
        for (const stat of RUNG_STATS) {
          // One row per player and stat (18 Dec 2026, Nate: "cooper should only have 1 projected which is 28
          // points"): Sportsbet's rung at his projection (decimals dropped), else the highest rung below it.
          const want = Math.floor(p[stat] + 1e-9);
          const r = (g.sportsbet?.[p.id]?.[stat] ?? []).filter((x) => x.price > 1 && x.n <= want).sort((a, b) => b.n - a.n)[0];
          if (!r || r.n < BETS_MIN[stat]) continue; // starts at 10+ points, 6+ rebounds, 4+ assists (18 Dec 2026, Nate)
          const chance = chanceOverLine(p[stat], stat, r.n - 0.5);
          if (chance === null) continue;
          const got = g.final ? g.final.actual[p.id]?.[LADDER_STATS.indexOf(stat)] : undefined;
          rows.push({ g, t, opp: t === away ? home : away, home: t === home, p, stat, n: r.n, price: r.price, chance, proj: p[stat], got });
        }
      }
    }
    return rows;
  });
}
function sortBets(rows, by) {
  const cmp = {
    claude: (a, b) => b.chance - a.chance || b.price - a.price,
    proj: (a, b) => b.proj - a.proj || b.chance - a.chance,
    high: (a, b) => b.price - a.price || b.chance - a.chance,
    low: (a, b) => a.price - b.price || b.chance - a.chance,
    min: (a, b) => b.p.min - a.p.min || b.chance - a.chance,
  }[by];
  return rows.sort((a, b) => cmp(a, b) || b.p.min - a.p.min);
}
const betsLink = (key) => `<a class="upcoming-link day-link" href="#/bets/${key}"><span>All bets</span><span class="gp">each player's projection with Sportsbet's price · sortable ›</span></a>`;
function betsPage(key) {
  const games = dayGames(key);
  const dayName = games.length ? new Intl.DateTimeFormat('en-AU', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(games[0].start)) : key;
  const ready = games.filter((g) => g && !g.split && g.claude && lineupReady(g));
  const by = readStored(BETS_SORT_KEY, BETS_SORTS.map(([k]) => k), 'claude');
  const only = readStored(BETS_STAT_KEY, BETS_STATS.map(([k]) => k), 'all');
  const rows = sortBets(ready.flatMap(betRows), by).filter((r) => only === 'all' || r.stat === only);
  const nav = dayNav(key, 'bets');
  const waiting = games.length - ready.length;
  const note = waiting ? `<p class="working">${waiting} game${waiting === 1 ? '' : 's'} not in the table yet (projections show once the lineup is in).</p>` : '';
  const head = `${bar(`All bets · ${dayName}`, '#/upcoming')}${nav}`;
  if (!rows.length && only === 'all') return `${head}<p class="message">No Sportsbet ladders for this day yet (they come in with the lineups).</p>${note}`;
  const fin = ready.some((g) => g.final);
  const res = (r) => (!fin ? '' : !r.g.final ? '<td class="res"></td>' : r.got === undefined || r.got === null ? '<td class="res">DNP</td>' : `<td class="res">${r.got} ${r.got >= r.n ? '<b class="ok">✓</b>' : '<b class="no">✗</b>'}</td>`);
  const shown = rows.slice(0, betsShown);
  const row = (r) => `<tr><td class="nm"><a href="#/game/${r.g.id}/player/${r.p.id}">${esc(r.p.name)}</a><small class="vs">${pill(r.t)} ${r.home ? 'v' : '@'} ${esc(r.opp.code)}${r.p.starter ? '' : ' · Bench'}</small></td><td><b>${r.n}+</b> ${SHORT[r.stat]}<small class="vs">proj ${whole(r.proj)}</small></td><td class="ch">${pct(r.chance)}</td><td>$${r.price.toFixed(2)}</td>${res(r)}</tr>`;
  const btn = ([k, label]) => `<button data-betsort="${k}" aria-pressed="${by === k}">${label}</button>`;
  const more = rows.length > shown.length ? `<button class="more-btn" data-betsmore>Show ${Math.min(BETS_PAGE, rows.length - shown.length)} more (${rows.length - shown.length} left)</button>` : '';
  return `${head}<p class="working">${ready.length} game${ready.length === 1 ? '' : 's'} · ${rows.length} bets</p>${note}
    <div class="switch three" role="group" aria-label="Order">${BETS_SORTS.map(btn).join('')}</div>
    <div class="switch four" role="group" aria-label="Stat">${BETS_STATS.map(([k, label]) => `<button data-betstat="${k}" aria-pressed="${only === k}">${label}</button>`).join('')}</div>
    <section class="card"><table class="odds"><tr><th>Player</th><th>Bet</th><th>Claude</th><th>SB</th>${fin ? '<th>Got</th>' : ''}</tr>${shown.map(row).join('')}</table>${more}</section>
    <p class="working">One row per player and stat (points, rebounds, assists) for players projected 15+ minutes in every game of the day, all mixed in one table: Sportsbet's rung at Claude's projection (decimals dropped), or the nearest rung below it when Sportsbet doesn't offer that number (proj shows the projection). Only 10+ points, 6+ rebounds and 4+ assists. Claude = Claude's chance he reaches the rung. SB = Sportsbet's price. Claude % = most likely first; Projection = biggest projection first; Odds high / low = biggest / smallest Sportsbet price first; Minutes = most projected minutes first. Points / Rebounds / Assists show one stat only; All mixes them. Swipe for other days. Tap a name for his player page.</p>`;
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
const dayIn = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso));
const dayGap = (a, b) => Math.round((Date.parse(dayIn(b)) - Date.parse(dayIn(a))) / 86400000);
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
    return `${teamAveragesBox(away, home)}${teamStatsCard(g, away, home)}<p class="message">Projections for this game appear once RotoWire has both lineups (confirmed or expected). Every game's lineups are read at ${checkFrom(g)} (an hour before the day's first game); a game with no lineup on RotoWire then is tried again every 5 minutes. Close and reopen the app after that time to see them.</p>`;
  }
  const lineupNote = g.lineup?.confirmed ? `<p class="out-line">${lineupText(g, away, home)}</p>` : '';
  const startedNote = !g.started ? '' : g.final
    ? `<p class="out-line"><b>Final: ${esc(away.code)} ${g.final.score[g.awayId]} – ${esc(home.code)} ${g.final.score[g.homeId]}.</b> Figures are from Claude's projection before tip-off: ✓ = he went over it, ✗ = he didn't.</p>`
    : '<p class="out-line"><b>This game has started.</b> Figures are from Claude\'s projection before tip-off; each is ticked or crossed once the result is in (after the next update).</p>';
  // The players table comes first (15 Dec 2026, Nate: "make this table the first thing I see on the page"); the notes
  // and team cards follow it.
  // Best props, Biggest +, Minutes and Top in 6 min buttons removed (15 Dec 2026, Nate): the Players view only.
  return `${playersView(g, away, home)}
    ${startedNote}${lineupNote}${teamAveragesBox(away, home)}${teamStatsCard(g, away, home)}${scoreCard(g, away, home)}${changesCard(g, away, home)}`;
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
    return `<div class="prow"><p><span class="plabel">${LONG[s]}${lineLabel}</span><span>${safeHtml(p.id, s, p[s], gotS, (n) => reachPct(g, t.id, p.id, s, n))}</span></p>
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
      <p class="card-small">Projections are shown without decimals. Red = how far he finishes under Claude's projection, on average, when he goes under (this season, rounded up); gold = the safe number, tonight's projection minus that (✓/✗ on finished games: whether he reached it). Green = how far he finishes over the projection, on average, when he goes over (rounded up); the second gold number = tonight's projection plus that. The middle number is tonight's projection; (N%) beside each number = the share of his games for this team this season he reached it. Likely (the shaded band) = 1 either side of the projection (the shaded band).${Object.keys(g.props?.[p.id] ?? {}).length ? (g.oddsSource === 'sportsbet' ? ' Grey line = Sportsbet\'s line, taken when the lineup was confirmed' : ' Grey line = the bookmakers\' line (the middle of the Australian bookmakers\' main lines, taken when the lineup was confirmed)') + '; "Claude N% over" = how often a player with this projection goes over it.' : ''}</p></section>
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
function gameNav(g) {
  const games = todaysGames();
  if (games.length < 2) return '';
  const i = games.findIndex((x) => x.id === g.id);
  const prev = neighbourGame(g.id, -1);
  const next = neighbourGame(g.id, 1);
  return `<nav class="game-nav" aria-label="Other upcoming games">
    <a href="#/game/${prev.id}" data-replace aria-label="Previous game">‹</a>
    <span>Game ${i + 1} of ${games.length} · swipe for more</span>
    <a href="#/game/${next.id}" data-replace aria-label="Next game">›</a></nav>`;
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

// Back from a player opened on a Daily table returns to that table (15 Dec 2026, Nate: "when I click back it takes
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
  const game = parts[0] === 'game' ? todaysGames().find((g) => g.id === parts[1]) : null;
  if (game?.split && !gameFiles.has(game.id)) { // an earlier game's details aren't loaded yet: fetch, then show it
    app.innerHTML = `${bar('Loading…', '#/upcoming')}<p class="message">Loading the game…</p>`;
    const hash = location.hash;
    loadGame(game.id).then(() => { if (location.hash === hash) render(); });
    return;
  }
  if (game?.split) {
    html = `${bar('Not available', '#/upcoming')}<p class="message">Couldn't load this game. Check your connection and try again.</p>`;
    gameFiles.delete(game.id); // try again next time
    document.title = 'NBA Team Stats';
    app.innerHTML = html;
    return;
  }
  if (parts[0] === 'day' || parts[0] === 'bets') { // the daily table / all bets: open every earlier game file of that day first
    const need = dayGames(parts[1] || '').filter((g) => g.split && !gameFiles.has(g.id));
    if (need.length) {
      app.innerHTML = `${bar('Loading…', '#/upcoming')}<p class="message">Loading the day's games…</p>`;
      const hash = location.hash;
      Promise.all(need.map((g) => loadGame(g.id))).then(() => { if (location.hash === hash) render(); });
      return;
    }
    document.title = parts[0] === 'bets' ? 'All bets' : 'Daily table';
    app.innerHTML = parts[0] === 'bets' ? betsPage(parts[1] || '') : dayPage(parts[1] || '');
    for (const g of dayGames(parts[1] || '')) if (g.split) gameFiles.delete(g.id); // a file that failed: try again next time
    return;
  }
  const needLogs = game ? [game.awayId, game.homeId].filter((id) => !logFiles.has(id)) : [];
  if (needLogs.length) { // the two teams' game logs (More stats), opened with the game page
    if (!app.innerHTML.includes('Loading')) app.innerHTML = `${bar('Loading…', '#/upcoming')}<p class="message">Loading the game…</p>`;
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
  const oddsBtn = e.target.closest('[data-osort]');
  if (oddsBtn) { store(ODDS_SORT_KEY, oddsBtn.dataset.osort); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  if (groupBtn) { store(GROUP_KEY, groupBtn.dataset.group); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const sb90Btn = e.target.closest('[data-sb90sort]');
  if (sb90Btn) { store(SB90_SORT_KEY, sb90Btn.dataset.sb90sort); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const qtBtn = e.target.closest('[data-qtsort]');
  if (qtBtn) { store(QSORT_KEY, qtBtn.dataset.qtsort); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const psortBtn = e.target.closest('[data-plsort]');
  if (psortBtn) { store(PSORT_KEY, psortBtn.dataset.plsort); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const sstatBtn = e.target.closest('[data-sstat]');
  if (sstatBtn) { store(SHORT_STAT_KEY, sstatBtn.dataset.sstat); const q = app.querySelector('#short-q')?.value ?? ''; const y = window.scrollY; render(); restoreShort(q); window.scrollTo(0, y); return; }
  const ssortBtn = e.target.closest('[data-ssort]');
  if (ssortBtn) { store(SHORT_SORT_KEY, ssortBtn.dataset.ssort); const q = app.querySelector('#short-q')?.value ?? ''; const y = window.scrollY; render(); restoreShort(q); window.scrollTo(0, y); return; }
  const stenBtn = e.target.closest('[data-sten]');
  if (stenBtn) { store(SHORT_TEN_KEY, stenBtn.dataset.sten); const q = app.querySelector('#short-q')?.value ?? ''; const y = window.scrollY; render(); restoreShort(q); window.scrollTo(0, y); return; }
  const diffBtn = e.target.closest('[data-diff]');
  if (diffBtn) { store(DIFF_KEY, diffBtn.dataset.diff); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const betSort = e.target.closest('[data-betsort]');
  if (betSort) { store(BETS_SORT_KEY, betSort.dataset.betsort); betsShown = BETS_PAGE; const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const betStat = e.target.closest('[data-betstat]');
  if (betStat) { store(BETS_STAT_KEY, betStat.dataset.betstat); betsShown = BETS_PAGE; const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  if (e.target.closest('[data-betsmore]')) { betsShown += BETS_PAGE; const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const viewBtn = e.target.closest('[data-view]');
  if (viewBtn) { store(VIEW_KEY, viewBtn.dataset.view); render(); return; }
  const formulaBtn = e.target.closest('[data-formula]');
  if (formulaBtn) { saveFormula(formulaBtn.dataset.formula); render(); return; }
  const modeBtn = e.target.closest('[data-mode]');
  if (modeBtn) { saveMode(modeBtn.dataset.mode); render(); return; }
  const toPlayer = e.target.closest('a[href*="/player/"]');
  if (toPlayer && (location.hash.startsWith('#/day/') || location.hash.startsWith('#/bets/'))) { try { sessionStorage.setItem(BACK_KEY, JSON.stringify({ hash: location.hash, y: window.scrollY })); } catch {} }
  const replaceLink = e.target.closest('a[data-replace]');
  if (replaceLink) { e.preventDefault(); location.replace(replaceLink.getAttribute('href')); return; }
  const row = e.target.closest('tr[data-href]');
  if (row && !e.target.closest('a')) location.hash = row.dataset.href;
});

window.addEventListener('hashchange', () => { restoreY = null; betsShown = BETS_PAGE; render(); window.scrollTo(0, restoreY ?? 0); restoreY = null; });
// The search box on How far players fall short filters rows as you type (no re-render, so the keyboard stays up).
app.addEventListener('input', (e) => { if (e.target.id === 'short-q') filterShort(e.target.value); });
function restoreShort(q) { const box = app.querySelector('#short-q'); if (box && q) { box.value = q; filterShort(q); } }
// Matchup pages: swipe left for the next upcoming game, right for the previous one.
// Moving between games replaces the page in history, so Back still returns to the games list.
const openGame = (g) => { if (g) location.replace(`#/game/${g.id}`); };
let touch = null;
document.addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  // Listens on the whole screen, so a short page (e.g. an empty Daily table) can be swiped below its content (15 Dec 2026).
  // ignore two-finger gestures, tables that scroll sideways, and the screen edge (the phone's own back swipe)
  touch = e.touches.length === 1 && !e.target.closest('.table-wrap') && t.clientX > 24 && t.clientX < innerWidth - 24
    ? { x: t.clientX, y: t.clientY } : null;
}, { passive: true });
document.addEventListener('touchend', (e) => {
  const m = /^#\/game\/([^/]+)$/.exec(location.hash);
  const pm = /^#\/game\/([^/]+)\/player\/([^/]+)$/.exec(location.hash);
  const dm = /^#\/(day|bets)\/([^/]+)$/.exec(location.hash);
  if (!touch || (!m && !pm && !dm)) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - touch.x;
  const dy = t.clientY - touch.y;
  touch = null;
  if (Math.abs(dx) < 60 || Math.abs(dx) < 2 * Math.abs(dy)) return; // not a clear sideways swipe
  if (dm) { // daily table: next / previous day (13 Dec 2026, Nate's request)
    const k = neighbourDay(dm[2], dx < 0 ? 1 : -1);
    if (k) location.replace(`#/${dm[1]}/${k}`);
    return;
  }
  if (pm) { // player page: next / previous player in the same game (7 Dec 2026, Nate's request)
    const g = todaysGames().find((x) => x.id === pm[1]);
    const p = g?.claude && neighbourPlayer(g, pm[2], dx < 0 ? 1 : -1);
    if (p) location.replace(`#/game/${g.id}/player/${p.id}`);
    return;
  }
  openGame(neighbourGame(m[1], dx < 0 ? 1 : -1));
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
