import { MODES, cut, hundredths, playerStat, show, teamAverage, working } from './calc.js';
import { chanceOver } from './slips.js';
import { MODEL } from './claude.js';
import { LADDERS, LADDER_STATS, LIKELY_GAMES, MIN_LADDER_MINUTES, OVER_LEVELS, leagueOverRates, likelyRate, overLine } from './ladders.js';

const app = document.getElementById('app');
const TZ = 'Australia/Melbourne';
const STATS = ['pts', 'reb', 'ast', 'tpm', 'blk', 'stl'];
const SHORT = { pts: 'PTS', reb: 'REB', ast: 'AST', tpm: '3PM', blk: 'BLK', stl: 'STL' };
const LONG = { pts: 'Points', reb: 'Rebounds', ast: 'Assists', tpm: '3PM', blk: 'Blocks', stl: 'Steals' };
const PROJ_STATS = ['pts', 'reb', 'ast', 'tpm']; // the Projections page shows only these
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
// Projections show only once RotoWire has confirmed both lineups (2 Dec 2026, Nate's request); they're checked
// from 30 minutes before tip-off, then every 5 minutes. Games that have started show what was saved before tip-off.
const lineupReady = (g) => Boolean(g.started || g.lineup?.confirmed);
const clockText = (iso) => startText(iso).split(' · ')[1];
const checkFrom = (g) => clockText(new Date(Date.parse(g.start) - 30 * 60 * 1000).toISOString());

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

// The Upcoming games page: Games, Over rates (every player across the day's games) or Differences.
const VIEW_KEY = 'upcomingView';
const readStored = (key, allowed, fallback) => {
  try { const v = localStorage.getItem(key); return allowed.includes(v) ? v : fallback; } catch { return fallback; }
};
const store = (key, v) => { try { localStorage.setItem(key, v); } catch { /* private mode: not remembered */ } };
function viewTabs(view) {
  const btn = (v, label) => `<button data-view="${v}" aria-pressed="${view === v}">${label}</button>`;
  return `<div class="switch tabs three" role="group" aria-label="View">${btn('games', 'Games')}${btn('overs', 'Over rates')}${btn('diffs', 'Differences')}</div>`;
}

// Team averages at the top of a game page (14 Nov 2026, Nate's request, replacing the ratings box): each
// team's points, rebounds and assists a game, and what it gives up a game. In each table the better team
// in each stat (higher scored, lower allowed) is coloured by how many of the three it wins: green all 3,
// yellow 2, red 1. Whole-number maths like Nate's formula: averages cut to 2 decimals.
const WIN_CLASS = { 3: 'c3', 2: 'c2', 1: 'c1' };
// Expected tonight in hundredths: (his average + what the opponent gives up) ÷ 2, in whole numbers.
const expectedTonight = (t, o, s) => cut(100 * (t.totals[s] * o.gp + o.allowed[s] * t.gp), 2 * t.gp * o.gp);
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
  const both = `<h4 class="avg-title">Gets the most and gives up the least</h4>
      <div class="table-wrap"><table class="results team-avgs both-box"><tbody>${stats.map(([s, label]) => {
        const t = better('totals', false, s);
        const ok = t && better('allowed', true, s) === t;
        return `<tr><th scope="row">${label}</th><td class="${ok ? 'best c3' : 'noteam'}">${ok ? pill(t) : 'No team'}</td></tr>`;
      }).join('')}</tbody></table></div>`;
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
    `Total 3 pointers made ${t.totals.tpm} (average ${avg('tpm')} 3PM)`,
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
  const heads = ['Opponent', 'Points', 'Rebounds', 'Assists', '3PM', 'Blocks', 'Steals'];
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

// 4b. Projections: players with a projection of 1 or more in Points, Rebounds, Assists or 3PM.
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
  const view = readStored(VIEW_KEY, ['games', 'overs', 'diffs'], 'games');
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
  const earlier = [...days].map(([day, list]) => `<h3 class="day">${esc(day)}</h3><ul class="games-list">${list.map((g) => {
    const away = teamById(g.awayId);
    const home = teamById(g.homeId);
    const status = g.final ? `<span class="proj-score">Final ${g.final.score[g.awayId]} – ${g.final.score[g.homeId]}</span>` : '<span class="proj-score">Started</span>';
    return `<li><a class="game-row" href="#/game/${g.id}">
      <span class="teams-line">${pill(away)}<span class="at">@</span>${pill(home)}</span>
      <span class="when">${status}${startText(g.start)}</span></a></li>`;
  }).join('')}</ul>`).join('');
  const earlierList = earlier ? `<h2 class="group">Earlier games <small>pre-game projections${data.upcoming.earlier.some((g) => g.final) ? ', checked' : ''}</small></h2>${earlier}` : '';
  const body = !games.length && !earlier ? null : view === 'overs' ? (games.length ? overRankings(games) : '<p class="message">No games still to start.</p>') : view === 'diffs' ? differences(games) : `${games.length ? `<ul class="games-list">${rows}</ul>` : ''}${earlierList}`;
  const shown = body !== null
    ? body
    : '<p class="message">No upcoming games right now. The list refreshes with each nightly update.</p>';
  const results = data.results?.games
    ? `<a class="upcoming-link" href="#/results"><span>How did the projections go?</span><span class="gp">${data.results.games} games scored ›</span></a>` : '';
  const accuracy = '<a class="upcoming-link" href="#/accuracy"><span>How accurate is it?</span><span class="gp">new minutes model ›</span></a>';
  return `${bar('Upcoming games', '#/', 'Melbourne times · tap a game for over rates')}${viewTabs(view)}${shown}${results}${accuracy}`;
}

// Over rates (2 Dec 2026, Nate's request, replacing the ladders): for each player projected 15+ minutes, how many
// of his finished games he went over his projection for that game, and over 90%, 80%, 75%, 70%, 60% and 50% of
// it (app-data overRates, worked out nightly), next to tonight's figure for each.
const LADDER_KEY = 'ladderStat';
const OVER_KEY = 'overLevel';
const ORDER_KEY = 'overOrder'; // game pages: players by highest projection or projected minutes (2 Dec 2026, Nate)
const MIN_RANK_GAMES = 5; // the Over rates tab only ranks players with at least this many games
const LADDER_NAMES = { pts: 'Points', reb: 'Rebounds', ast: 'Assists', tpm: '3PM' };
const LADDER_UNITS = { pts: 'points', reb: 'rebounds', ast: 'assists', tpm: '3-pointers' };
const pct = (x) => `${Math.floor(x * 100)}%`;
const levelName = (lv) => (lv === 1 ? 'Proj' : `${Math.round(lv * 100)}%`);
const rateClass = (hits, n) => (!n ? '' : hits / n >= 0.9 ? ' c3' : hits / n >= 0.8 ? ' c2' : hits / n >= 0.7 ? ' c1' : '');
const overOf = (id, stat) => data.overRates?.[id]?.[stat] ?? null; // [games, over 100%, 90%, …, 50%]
let leagueCache = null;
const leagueRate = (stat, i) => ((leagueCache ??= leagueOverRates(data.overRates))[stat]?.[i] ?? 0);
const likelyOf = (r, stat, i) => (r ? likelyRate(r[i + 1], r[0], leagueRate(stat, i)) : leagueRate(stat, i));
const overPlayers = (side) => side.players.filter((p) => p.min >= MIN_LADDER_MINUTES);
const ladderStatButtons = (stat) => `<div class="switch four" role="group" aria-label="Stat">${LADDER_STATS.map((k) => `<button data-ladder="${k}" aria-pressed="${stat === k}">${LADDER_NAMES[k]}</button>`).join('')}</div>`;
const tagOf = (p) => (p.status ? ` <span class="tag">${esc(p.status === 'Day-To-Day' ? 'GTD' : p.status)}</span>` : '');

// Upcoming games → Over rates: every player in the day's games, ranked by how often he went over the chosen level.
function overRankings(games) {
  const stat = readStored(LADDER_KEY, LADDER_STATS, 'pts');
  const level = Number(readStored(OVER_KEY, OVER_LEVELS.map(String), '0.9'));
  const li = OVER_LEVELS.indexOf(level);
  if (!data.overRates) return '<p class="message">Over rates appear after the next nightly update.</p>';
  const waiting = games.filter((g) => g.claude && !lineupReady(g));
  const all = games.filter((g) => g.claude && lineupReady(g)).flatMap((g) => [[g.claude.away, g.homeId, false], [g.claude.home, g.awayId, true]]
    .flatMap(([side, oppId, home]) => overPlayers(side).map((p) => ({ p, g, team: teamById(side.teamId), opp: teamById(oppId), home, r: overOf(p.id, stat) }))));
  const waitNote = waiting.length ? `<p class="out-line"><b>Waiting for confirmed lineups:</b> ${waiting.map((g) => `${esc(teamById(g.awayId).code)} @ ${esc(teamById(g.homeId).code)} (from ${checkFrom(g)})`).join(', ')}. Their players appear here once RotoWire confirms both lineups.</p>` : '';
  const ranked = all.filter((x) => x.r && x.r[0] >= MIN_RANK_GAMES)
    .sort((a, b) => likelyOf(b.r, stat, li) - likelyOf(a.r, stat, li) || b.r[0] - a.r[0] || b.p[stat] - a.p[stat]);
  const items = ranked.map(({ p, g, team, opp, home, r }, i) => `<li><a href="#/game/${g.id}"><span class="rank">${i + 1}</span><span class="name">${pill(team)} ${esc(p.name)}${tagOf(p)}${p.starter ? '' : ' <span class="tag">Bench</span>'}<span class="mins">${home ? 'vs' : '@'} ${esc(opp.code)} · ${startText(g.start)} · ${Math.floor(p.min)} min · projected ${overLine(1, p[stat])}</span></span><span class="rung${rateClass(r[li + 1], r[0])}"><b>${r[li + 1]}/${r[0]}</b><small>${pct(r[li + 1] / r[0])} · likely ${pct(likelyOf(r, stat, li))} · ${overLine(level, p[stat])}</small></span></a></li>`).join('');
  const levelBtns = `<div class="switch overlv" role="group" aria-label="Level">${OVER_LEVELS.map((lv) => `<button data-over="${lv}" aria-pressed="${lv === level}">${levelName(lv)}</button>`).join('')}</div>`;
  return `${ladderStatButtons(stat)}${levelBtns}${waitNote}
    <section class="stat"><h3>${LADDER_NAMES[stat]} · over ${level === 1 ? 'his projection' : `${Math.round(level * 100)}% of his projection`}</h3>${items ? `<ul class="ranking">${items}</ul>` : '<p class="none">No players yet</p>'}</section>
    <p class="working">How many of his games this season each player went over ${level === 1 ? 'Claude\'s projection for that game' : `${Math.round(level * 100)}% of Claude's projection for that game`} (${LADDER_UNITS[stat]}), and how likely he is to go over from here, best first: his record pulled toward the league's rate as if he'd played ${LIKELY_GAMES} more average games (tested on two past seasons, a player's own record on its own flatters him). The last figure is tonight's: ${level === 1 ? 'his projection' : `${Math.round(level * 100)}% of his projection`}. Green 90%+ of games, yellow 80%+, red 70%+. Only players projected ${MIN_LADDER_MINUTES}+ minutes tonight with at least ${MIN_RANK_GAMES} games counted are ranked. Tap a player for his game.</p>`;
}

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
const DIFF_STATS = [['pts', 'Points'], ['reb', 'Rebounds'], ['ast', 'Assists'], ['tpm', '3PM']];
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
  return `<div class="switch four" role="group" aria-label="Stat">${DIFF_STATS.map(([k, label]) => `<button data-diff="${k}" aria-pressed="${stat === k}">${label}</button>`).join('')}</div>
    <section class="stat"><h3>${name} · biggest Expected tonight gap first · ${rows.length} games</h3>${items ? `<ul class="ranking">${items}</ul>` : '<p class="none">No games yet</p>'}</section>
    <p class="working">For each game: both teams' Expected tonight ${name === '3PM' ? '3-pointers' : name.toLowerCase()} ((team's average + what the opponent gives up) ÷ 2), and how far ahead the higher team is. Tap a game to open it. Whole-number maths, cut to 2 decimals.</p>`;
}

// A game's over rates: team averages, projected scores, then each team's players with, for the chosen stat, his
// projection and 90% … 50% of it for tonight, and how many of his past games he went over each.
// Over-rate helpers for one game and stat, shared by the game page and the player page.
function overTools(g, stat) {
  const k = LADDER_STATS.indexOf(stat);
  const actualOf = (id) => (g.final ? g.final.actual[id]?.[k] ?? null : null);
  // Gold (5 Dec 2026, Nate: "the gold in your projection box only… the highest % a player in a team has cleared that
  // line"): in the Proj column, each team's highest raw over rate (whole %, players with counted games); ties all gold.
  const rawPct = (r) => Math.floor((100 * r[1]) / r[0]);
  // Only players projected at least 10 points, 6 rebounds, 4 assists or 2 3PM (5 Dec 2026, Nate), decimals dropped.
  const GOLD_MIN = { pts: 10, reb: 6, ast: 4, tpm: 2 };
  const goldable = (p) => overLine(1, p[stat]) >= GOLD_MIN[stat] && overOf(p.id, stat)?.[0] > 0;
  const teamBest = (side) => Math.max(-1, ...overPlayers(side).filter(goldable).map((p) => rawPct(overOf(p.id, stat))));
  const likelyPct = (p) => Math.floor(likelyOf(overOf(p.id, stat), stat, 0) * 100);
  // The Avg box's number: the seven whole-number figures added up ÷ 7, decimals dropped.
  const avgOf = (p) => Math.floor(OVER_LEVELS.reduce((t, lv) => t + overLine(lv, p[stat]), 0) / OVER_LEVELS.length);
  const teamBestLikely = (side) => Math.max(-1, ...overPlayers(side).filter(goldable).map(likelyPct));
  // One player's 8-box grid. Gold on the likely number too (5 Dec 2026, Nate: "the highest likely percentage ONLY
  // the percentage not the word likely"): Proj column, each team's highest likely rate among the same players.
  const grid = (p, side) => {
    const best = teamBest(side);
    const bestLikely = teamBestLikely(side);
    const r = overOf(p.id, stat);
    const n = r?.[0] ?? 0;
    const actual = actualOf(p.id);
    const cells = OVER_LEVELS.map((lv, i) => {
      const line = overLine(lv, p[stat]); // whole number; reaching it counts as over
      const mark = actual === null ? '' : actual >= line ? ' ✓' : ' ✗';
      const res = actual === null ? '' : actual >= line ? ' hit' : ' miss';
      const gold = i === 0 && goldable(p) && rawPct(r) === best ? ' gold' : '';
      const lkGold = i === 0 && goldable(p) && likelyPct(p) === bestLikely ? ' gold' : '';
      return `<span class="cell${rateClass(r?.[i + 1] ?? 0, n)}${res}${gold}"><span class="lv">${levelName(lv)}</span><b>${line}${mark}</b><span class="cnt">${n ? `${r[i + 1]}/${n}` : '—'}</span>${n ? `<span class="pc">${pct(r[i + 1] / n)}</span>` : ''}<span class="lk">likely <span class="lkn${lkGold}">${pct(likelyOf(r, stat, i))}</span></span></span>`;
    }).join('');
    // Average box (5 Dec 2026, Nate: "15 + 13 + 12 + 11 + 10 + 9 + 7 = 77, then 77 / 7 = 11… just the number").
    const avg = avgOf(p);
    const avgMark = actual === null ? '' : actual >= avg ? ' ✓' : ' ✗';
    const avgCell = `<span class="cell avg${actual === null ? '' : actual >= avg ? ' hit' : ' miss'}"><span class="lv">Avg</span><b>${avg}${avgMark}</b></span>`;
    return `<div class="over-grid">${cells}${avgCell}</div>`;
  };
  return { actualOf, rawPct, goldable, teamBest, teamBestLikely, likelyPct, avgOf, grid };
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
const ratingLine = (r) => (r ? `<span class="prate">Off ${signed1(r.off)} · Def ${signed1(r.def)}</span>` : '');
// Player projections are shown as whole numbers, decimals dropped (10 Dec 2026, Nate: "Please remove the decimals").
const whole = (x) => String(Math.floor(x + 1e-9));
// Bookmakers' line for a player and stat (7 Dec 2026, The Odds API, saved once the lineup is confirmed).
const propOf = (g, id, stat) => g.props?.[id]?.[stat] ?? null;
const chanceOverLine = (mu, stat, line) => { const cal = data.calibration?.[stat]; return cal?.shape?.length ? chanceOver(mu, line, cal) : null; };
// The projection's ladder rung (8 Dec 2026, Nate: "18.6 points is 15+ points", then "the ladders are 5+ points,
// 10+, 15+ … Rebounds start at 4+ and go up by 2 until 20+. Assists start at 2+ and go up by 2 … until 20+"): the
// highest rung of LADDERS (docs/ladders.js) at or below the projection (the lowest rung if he's projected under it),
// Claude's chance he reaches it (chanceOverLine(projection, N − 0.5)) and Sportsbet's price for that rung when it
// offers it. Points, rebounds and assists only.
const RUNG_STATS = ['pts', 'reb', 'ast'];
function projRung(g, id, stat, mu) {
  const rungs = LADDERS[stat];
  if (!rungs) return null;
  const below = rungs.filter((n) => n <= mu);
  const n = below.length ? below[below.length - 1] : rungs[0];
  const sb = g.sportsbet?.[id]?.[stat]?.find((r) => r.n === n);
  return { n, chance: chanceOverLine(mu, stat, n - 0.5), price: sb?.price ?? null, hasSb: Boolean(g.sportsbet) };
}
function projRungHtml(g, id, stat, mu, actual, cls) {
  const r = projRung(g, id, stat, mu);
  if (!r) return '';
  const mark = actual === undefined || actual === null ? '' : actual >= r.n ? ' <b class="ok">✓</b>' : ' <b class="no">✗</b>';
  const sb = !r.hasSb ? '' : r.price ? `SB $${r.price.toFixed(2)}` : 'SB —';
  return `<span class="${cls}"><b>${r.n}+ · ${r.chance === null ? '—' : pct(r.chance)}${sb ? '' : mark}</b>${sb ? `<span>${sb}${mark}</span>` : ''}</span>`;
}
// Players view order (9 Dec 2026, Nate: "sort by highest Claude % in all three categories"; 10 Dec: "sort points,
// rebounds, assists by Claude % and highest projection"): projected minutes (default); 'pts'/'reb'/'ast' = Claude's
// chance of reaching that rung, highest first (ties: higher rung, then minutes); 'pts-proj' etc. = highest projection
// (ties: minutes).
const PSORT_KEY = 'playerSort';
const PSORT_VALUES = ['min', ...RUNG_STATS, ...RUNG_STATS.map((s) => `${s}-proj`)];
function sortPlayers(g, list, how) {
  if (how.endsWith('-proj')) {
    const s = how.slice(0, -5);
    return [...list].sort((a, b) => b[s] - a[s] || b.min - a.min);
  }
  if (!RUNG_STATS.includes(how)) return list;
  const key = (p) => projRung(g, p.id, how, p[how]);
  return list.map((p) => ({ p, r: key(p) })).sort((a, b) => (b.r.chance ?? 0) - (a.r.chance ?? 0) || b.r.n - a.r.n || b.p.min - a.p.min).map((x) => x.p);
}
const rangeText = (mu, stat) => { const r = likelyRange(mu, stat); return r ? `${r[0]}–${r[1]}` : ''; };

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
const inGroup = (group) => (p) => (group === 'bench' ? !p.starter : Boolean(p.starter));
function playersView(g, away, home) {
  const c = g.claude;
  const how = readStored(PSORT_KEY, PSORT_VALUES, 'min');
  const group = readStored(GROUP_KEY, ['starters', 'bench'], 'starters');
  const team = (t, side, where, oppT) => {
    const cards = sortPlayers(g, byMinutes(side).filter(inGroup(group)), how).map((p) => {
      const stat = (s) => `<span class="pstat"><small>${SHORT[s]}</small><b>${whole(p[s])}</b><span class="rng">${rangeText(p[s], s)}</span>${defRankHtml(oppT, s, 'drank')}${projRungHtml(g, p.id, s, p[s], actual?.[LADDER_STATS.indexOf(s)], 'prung')}</span>`;
      const actual = g.final ? g.final.actual[p.id] : undefined;
      const got = !g.final ? '' : actual ? `<p class="pgot">Got ${actual[0]} pts · ${actual[1]} reb · ${actual[2]} ast</p>` : '<p class="pgot">Didn\'t play</p>';
      return `<a class="pcard" href="#/game/${g.id}/player/${p.id}"><span class="ptop"><span class="pname">${esc(p.name)}<span class="prole">${roleTag(p)}${tagOf(p)}${backTag(p)}</span>${ratingLine(ratingOf(g, side, p.id))}</span><span class="pmin"><b>${Math.floor(p.min)}</b> MIN</span></span><span class="pstats">${stat('pts')}${stat('reb')}${stat('ast')}</span>${got}</a>`;
    }).join('');
    return `<section class="team-card"><h3 class="team-head" style="${colours(t)}"><span>${esc(t.name)}</span><small>${where} · ${Math.floor(side.score)}</small></h3>${cards || `<p class="none">No ${group === 'bench' ? 'bench players' : 'starters'} projected 15+ minutes</p>`}</section>`;
  };
  return `<p class="legend"><span>Big number = projected minutes</span><span>Grey = likely range (1 either side of the projection)</span><span>Off / Def = his offence and defence scores: points per 100 possessions his team scores / allows with him on court v its usual (Def: minus is good)</span><span>OPP def 25th = opponent's defence rank for that stat (1st gives up the least, 30th the most)</span><span>15+ · 56% = the ladder rung at or below the projection and Claude's chance he reaches it; under it, Sportsbet's price for that rung (— = not offered)</span></p>
    <div class="switch" role="group" aria-label="Players shown"><button data-group="starters" aria-pressed="${group === 'starters'}">Starters</button><button data-group="bench" aria-pressed="${group === 'bench'}">Bench</button></div>
    <div class="switch four psort" role="group" aria-label="Order"><button data-plsort="min" aria-pressed="${how === 'min'}">Minutes</button><button data-plsort="pts" aria-pressed="${how === 'pts'}">PTS %</button><button data-plsort="reb" aria-pressed="${how === 'reb'}">REB %</button><button data-plsort="ast" aria-pressed="${how === 'ast'}">AST %</button><button data-plsort="pts-proj" aria-pressed="${how === 'pts-proj'}">PTS proj</button><button data-plsort="reb-proj" aria-pressed="${how === 'reb-proj'}">REB proj</button><button data-plsort="ast-proj" aria-pressed="${how === 'ast-proj'}">AST proj</button></div>
    ${team(away, c.away, 'away', home)}${team(home, c.home, 'home', away)}
    ${g.lineup?.confirmed && Object.keys(g.props ?? {}).length ? '<p class="working">Points, rebounds, assists and 3-pointers mix Claude\'s formula with Sportsbet\'s figure for each player (the point its ladder makes 50/50, where it has one): 75% Sportsbet for points and assists, 60% for rebounds, 40% for 3-pointers. Tested on 320 games this season: misses about 4% smaller for points and 2–3% for rebounds and assists.</p>' : ''}
    <a class="upcoming-link" href="#/accuracy"><span>How accurate is it?</span><span class="gp">›</span></a>`;
}


const GAME_VIEW_KEY = 'gameView';
// Best chances (8 Dec 2026, Nate: "a button that lists the highest Claude % of going over for each team and
// category"): for Points, Rebounds, Assists and 3PM, each team's players with Sportsbet's line, ranked by Claude's
// chance of going over it (the same chance as on player pages), top 3, with Sportsbet's over price and Claude's
// fair price.
// Over and under (8 Dec 2026, Nate: "I also want the highest % to go under. Just the top one from each category"):
// per team and category, the one player most likely to go over Sportsbet's line and the one most likely to go
// under it (under = 1 − over: the lines end in .5, so there's no push).
function chancesView(g, away, home) {
  if (!Object.keys(g.props ?? {}).length) return '<p class="message">Top % appears once Sportsbet\'s lines are in (taken when the lineup is confirmed).</p>';
  const section = (stat) => {
    const idx = LADDER_STATS.indexOf(stat);
    const pick = (t, side) => {
      const all = side.players.map((p) => {
        const pr = propOf(g, p.id, stat);
        const c = pr ? chanceOverLine(p[stat], stat, pr.line) : null;
        return c === null ? null : { p, pr, c };
      }).filter(Boolean);
      if (!all.length) return `<div class="ch-team"><h4>${pill(t)} ${esc(t.name)}</h4><p class="none">No Sportsbet lines</p></div>`;
      const over = [...all].sort((x, y) => y.c - x.c || y.p.min - x.p.min)[0];
      const under = [...all].sort((x, y) => x.c - y.c || y.p.min - x.p.min)[0];
      const row = ({ p, pr, c }, isOver) => {
        const chance = isOver ? c : 1 - c;
        const price = isOver ? pr.over : pr.under;
        const fair = chance >= 0.995 ? null : 1 / chance;
        const above = fair !== null && price && price > fair;
        const actual = g.final ? g.final.actual[p.id]?.[idx] : undefined;
        const won = actual !== undefined && actual !== null && (isOver ? actual > pr.line : actual < pr.line);
        const res = actual === undefined ? '' : actual === null ? ' · didn\'t play' : ` · <b class="${won ? 'ok' : 'no'}">got ${actual} ${won ? '✓' : '✗'}</b>`;
        return `<li class="top"><a href="#/game/${g.id}/player/${p.id}"><span class="ch-name"><span class="ou ${isOver ? 'o' : 'u'}">${isOver ? 'Over' : 'Under'}</span> ${esc(p.name)}<span class="mins">${isOver ? 'Over' : 'Under'} ${pr.line} · projected ${whole(p[stat])}${res}</span></span><span class="ch-fig"><b>${pct(chance)}</b><small class="${above ? 'above' : ''}">SB ${price ? `$${price.toFixed(2)}` : '—'} · fair ${fair === null ? '—' : `$${fair.toFixed(2)}`}</small></span></a></li>`;
      };
      return `<div class="ch-team"><h4>${pill(t)} ${esc(t.name)}</h4><ul class="ch-list">${row(over, true)}${row(under, false)}</ul></div>`;
    };
    return `<section class="stat"><h3>${LADDER_NAMES[stat]}</h3>${pick(away, g.claude.away)}${pick(home, g.claude.home)}</section>`;
  };
  return `${LADDER_STATS.map(section).join('')}
    <p class="working">For each category and team: the player with the highest chance (Claude's) of going over Sportsbet's line, and the player with the highest chance of going under it. The chance comes from tonight's projection (Sportsbet's figure mixed in) and how past results have landed around projections like it; on 320 games this season these chances matched what happened. SB = Sportsbet's over or under price; fair = the price that matches Claude's chance (1 ÷ chance), green when Sportsbet pays more than fair. Information, not a sure profit. Tap a player for his page.</p>`;
}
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
  if (!picks) return `${record}<p class="message">Suggestions appear once the lineups are confirmed and Sportsbet's lines are in.</p>`;
  if (!picks.length) return `${record}<p class="message">No Sportsbet bet in this game reaches Claude's bar (60%+ and worth at least the price), so no suggestions.</p>`;
  const team = (id) => (id === home.id ? home : away);
  const cards = picks.map((pk) => {
    const res = !pk.result ? '' : pk.result === 'void' ? '<p class="sug-res">Didn\'t play (void)</p>' : `<p class="sug-res ${pk.result === 'won' ? 'ok' : 'no'}">Got ${pk.got} ${pk.result === 'won' ? '✓ won' : '✗ lost'}</p>`;
    return `<section class="stat sug"><a href="#/game/${g.id}/player/${pk.id}" class="sug-top"><span class="sug-name">${pill(team(pk.teamId))} ${esc(pk.name)}<span class="sug-bet">${esc(pk.label)}</span></span><span class="sug-fig"><b>$${pk.price.toFixed(2)}</b><small>Claude ${pct(pk.chance)}</small></span></a>
      <ul class="sug-why">${pk.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>${res}</section>`;
  }).join('');
  return `${record}${cards}
    <p class="working">Picked from every Sportsbet line and ladder rung on players projected 15+ minutes: Claude's chance has to be at least 60% and Claude's chance × the price at least 1 (worth the price by Claude's numbers); the best 3 by that, one per player. Saved before tip-off. Tested on the 39 games of 2–9 Dec: won 71% (Claude said 73%), average price $1.48, +3%. That's too few games to prove an edge, so treat these as suggestions, not a sure profit.</p>`;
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
    ['Record', wl(A), wl(H)],
    ['Home', wl(A.filter((x) => x.home)), wl(H.filter((x) => x.home))],
    ['Away', wl(A.filter((x) => !x.home)), wl(H.filter((x) => !x.home))],
    ['Last 10', wl(last10(A)), wl(last10(H))],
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
    <p class="card-small">Before this game's tip-off. Points and allowed: averages over the last 10 games. Rest: days off before this game. Offence / defence = points scored / allowed per 100 possessions, net = the difference, pace = possessions a game, with the league rank (1st = best offence, best defence, best net, fastest pace); these four are for the season so far.</p></section>`;
}

// Player form, splits, ladder reach and projection record on a game's player page.
const FORM_STATS = [['min', 2, 'MIN'], ['pts', 3, 'PTS'], ['reb', 4, 'REB'], ['ast', 5, 'AST'], ['tpm', 6, '3PM']];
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
  const projRows = LADDER_STATS.map((s) => {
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
    return `${teamAveragesBox(away, home)}${teamStatsCard(g, away, home)}<p class="message">Projections for this game appear once both lineups are confirmed. RotoWire's lineups are checked from ${checkFrom(g)} (30 minutes before tip-off), then every 5 minutes until both teams are confirmed. Then the projections are worked out again with the confirmed starters and who's out. Close and reopen the app after that time to see them.</p>`;
  }
  const stat = readStored(LADDER_KEY, LADDER_STATS, 'pts');
  const view = readStored(GAME_VIEW_KEY, ['players', 'overs', 'chances', 'props'], 'players');
  const order = readStored(ORDER_KEY, ['proj', 'min', 'games'], 'proj');
  const T = overTools(g, stat);
  // Gold list at the top (5 Dec 2026, Nate: "under the points, rebounds, assists, 3pm… the list of the players with the
  // gold highlight"): each team's players with a gold Proj box, their figure, record and likely rate.
  const goldList = () => {
    const rows = [[away, c.away], [home, c.home]].flatMap(([t, side]) => {
      const best = T.teamBest(side);
      const bestLk = T.teamBestLikely(side);
      return overPlayers(side).filter(T.goldable).filter((p) => T.rawPct(overOf(p.id, stat)) === best || T.likelyPct(p) === bestLk).map((p) => {
        const r = overOf(p.id, stat);
        const isRaw = T.rawPct(r) === best;
        const isLk = T.likelyPct(p) === bestLk;
        const actual = T.actualOf(p.id);
        const line = overLine(1, p[stat]);
        const mark = actual === null ? '' : actual >= line ? ' ✓' : ' ✗';
        return `<li>${pill(t)} <span class="gname">${esc(p.name)}</span><span class="gfig">${line}+ ${LADDER_UNITS[stat]} <span class="gavg">(${T.avgOf(p)} avg)</span>${mark}</span>${g.final ? `<span class="ggot">${actual === null ? "Didn't play" : `Got ${actual} ${LADDER_UNITS[stat]}`}</span>` : ''}<span class="gstat"><span class="${isRaw ? 'gpct' : ''}">${r[1]}/${r[0]} · ${T.rawPct(r)}%</span> · likely <span class="${isLk ? 'gpct' : ''}">${T.likelyPct(p)}%</span></span></li>`;
      });
    }).join('');
    return rows ? `<section class="stat gold-list"><h3>Gold · ${LADDER_NAMES[stat]}</h3><ul>${rows}</ul><p class="working">Highest cleared % and highest likely % on the projection in each team (players projected ${({ pts: '10+ points', reb: '6+ rebounds', ast: '4+ assists', tpm: '2+ 3-pointers' })[stat]}).</p></section>` : '';
  };
  const block = (t, side) => {
    const row = (p) => {
      const n = overOf(p.id, stat)?.[0] ?? 0;
      const actual = T.actualOf(p.id);
      const got = !g.final ? '' : actual === null ? ' · didn\'t play' : ` · <b>got ${actual}</b>`;
      return `<div class="over-row"><p class="who"><a href="#/game/${g.id}/player/${p.id}">${esc(p.name)}</a>${tagOf(p)}${p.starter ? '' : ' <span class="tag">Bench</span>'}${backTag(p)}<span class="mins">${Math.floor(p.min)} min · ${n} game${n === 1 ? '' : 's'} counted${got}</span></p>${T.grid(p, side)}</div>`;
    };
    const games = (p) => overOf(p.id, stat)?.[0] ?? 0;
    const sorted = overPlayers(side).sort((a, b) => (order === 'min' ? b.min - a.min || b[stat] - a[stat] : order === 'games' ? games(b) - games(a) || b[stat] - a[stat] : b[stat] - a[stat] || b.min - a.min) || a.name.localeCompare(b.name));
    // One list, starters and bench together (5 Dec 2026, Nate: "remove the bench section so those players will be
    // ranked properly"); bench players keep a small "Bench" tag.
    const rows = sorted.map(row).join('');
    return `<section class="stat"><h3>${pill(t)} ${esc(t.name)}</h3>${rows || '<p class="none">No players projected 15+ minutes</p>'}</section>`;
  };
  const lineupNote = g.lineup?.confirmed ? `<p class="out-line"><b>Lineups confirmed</b> (RotoWire, ${clockText(g.lineup.at)}). Projections use the confirmed starters and who's out.</p>` : '';
  const startedNote = !g.started ? '' : g.final
    ? `<p class="out-line"><b>Final: ${esc(away.code)} ${g.final.score[g.awayId]} – ${esc(home.code)} ${g.final.score[g.homeId]}.</b> Figures are from Claude's projection before tip-off: ✓ = he went over it, ✗ = he didn't.</p>`
    : '<p class="out-line"><b>This game has started.</b> Figures are from Claude\'s projection before tip-off; each is ticked or crossed once the result is in (after the next update).</p>';
  const viewSwitch = `<div class="switch four" role="group" aria-label="View"><button data-gview="players" aria-pressed="${view === 'players'}">Players</button><button data-gview="overs" aria-pressed="${view === 'overs'}">Over rates</button><button data-gview="chances" aria-pressed="${view === 'chances'}">Top %</button><button data-gview="props" aria-pressed="${view === 'props'}">Best props</button></div>`;
  const overs = `${ladderStatButtons(stat)}
    <div class="switch three" role="group" aria-label="Order"><button data-order="proj" aria-pressed="${order === 'proj'}">Highest projection</button><button data-order="min" aria-pressed="${order === 'min'}">Projected minutes</button><button data-order="games" aria-pressed="${order === 'games'}">Most games counted</button></div>
    ${data.overRates ? goldList() : ''}
    ${data.overRates ? `${block(away, c.away)}${block(home, c.home)}` : '<p class="message">Over rates appear after the next nightly update.</p>'}
    <p class="working">For each player: tonight's ${LADDER_UNITS[stat]} projection (Proj) and 90%, 80%, 75%, 70%, 60% and 50% of it, and under each, how many of his games this season he went over that share of Claude's projection for that game (e.g. 15/18 = over it in 15 of 18 games). "Likely" is how often he's likely to go over from here: his record pulled toward the league's rate as if he'd played ${LIKELY_GAMES} more average games, because on past seasons a player's own record flattered him (a player at 85% went on to about 77%). Green = 90%+ of his games, yellow 80%+, red 70%+. Games counted: every finished game he played where Claude projected him 15+ minutes, using the projection saved before tip-off where there is one (from 24 Oct), otherwise one made from only the games before it. Players projected under ${MIN_LADDER_MINUTES} minutes and anyone ruled out are left off. Tap a name for his projection page.</p>`;
  return `${startedNote}${lineupNote}${teamAveragesBox(away, home)}${teamStatsCard(g, away, home)}${scoreCard(g, away, home)}${changesCard(g, away, home)}
    ${viewSwitch}${view === 'players' ? playersView(g, away, home) : view === 'chances' ? chancesView(g, away, home) : view === 'props' ? propsView(g, away, home) : overs}`;
}

// Players in the Players view's order (away team then home, each by projected minutes), for swiping between them.
const byMinutes = (side) => overPlayers(side).sort((x, y) => y.min - x.min || y.pts - x.pts);
// Swiping stays within the group the Players view shows (starters or bench), unless he isn't in it.
const gamePlayers = (g, pid) => {
  const all = [...byMinutes(g.claude.away), ...byMinutes(g.claude.home)];
  const shown = all.filter(inGroup(readStored(GROUP_KEY, ['starters', 'bench'], 'starters')));
  return shown.some((p) => p.id === pid) ? shown : all;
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
// range on a bar, why he gets those minutes, then his over-rate grids for all four stats.
// Sportsbet's ladder (8 Dec 2026, Nate: "only sportsbet's ladders… what probability you give each player"):
// each rung with Sportsbet's price and the chance it implies (1 ÷ price), Claude's chance from tonight's
// projection (bookmakers mixed in) and the nightly calibration, and Claude's fair price (1 ÷ his chance).
// Tested on 320 games: Claude's chances matched what happened (58% v 57.5%, 77% v 77%, 88% v 88%);
// Sportsbet's implied chances ran ~10% high (their margin). Betting where the price beat fair only broke even.
function sportsbetCard(g, p) {
  const lad = g.sportsbet?.[p.id];
  if (!lad) return '';
  const actual = g.final ? g.final.actual[p.id] : undefined;
  const blocks = LADDER_STATS.filter((s) => lad[s]?.length).map((s) => {
    const a = actual?.[LADDER_STATS.indexOf(s)];
    const rows = lad[s].map((r) => {
      const c = chanceOverLine(p[s], s, r.n - 0.5);
      if (c === null || c < 0.03) return '';
      const fair = c >= 0.995 ? null : 1 / c;
      const better = fair !== null && r.price > fair;
      const res = !g.final ? '' : a === undefined || a === null ? '<td class="res">–</td>' : `<td class="res">${a >= r.n ? '<b class="ok">✓</b>' : '<b class="no">✗</b>'}</td>`;
      return `<tr${better ? ' class="above"' : ''}><td>${r.n}+</td><td><b>$${r.price.toFixed(2)}</b> <small>${pct(1 / r.price)}</small></td><td><b>${pct(c)}</b></td><td>${fair === null ? '—' : `$${fair.toFixed(2)}`}</td>${res}</tr>`;
    }).join('');
    return rows ? `<h4 class="sb-h">${LADDER_NAMES[s]} <small>projected ${whole(p[s])}${a !== undefined && a !== null ? ` · got ${a}` : ''}</small></h4>
      <table class="sb"><thead><tr><th></th><th>Sportsbet</th><th>Claude</th><th>Fair</th>${g.final ? '<th></th>' : ''}</tr></thead><tbody>${rows}</tbody></table>` : '';
  }).join('');
  if (!blocks) return '';
  return `<section class="card"><h3 class="card-h">Sportsbet ladder</h3>${blocks}
    <p class="card-small">Sportsbet = their price and the chance it implies (1 ÷ price). Claude = how often a player with tonight's projection reaches it. Fair = the price that matches Claude's chance (1 ÷ chance). Green rows: Sportsbet's price is above fair. Prices taken when the lineup was confirmed. On 320 games this season Claude's chances matched what happened (e.g. said 77%, happened 77%), while Sportsbet's prices implied about 10% more than happened. Betting the green rows only broke even, so treat them as information, not a sure profit.</p></section>`;
}

function gamePlayerPage(g, p) {
  const side = g.claude.home.players.some((x) => x.id === p.id) ? g.claude.home : g.claude.away;
  const t = teamById(side.teamId);
  const opp = teamById(side.teamId === g.homeId ? g.awayId : g.homeId);
  const at = side.teamId === g.homeId ? 'vs' : '@';
  const mins = Math.floor(p.min);
  const SCALE = { pts: 35, reb: 12, ast: 12, tpm: 6 };
  // The bookmakers' line under each bar: the line, Claude's chance he goes over it, and the best over / under prices.
  const bookLine = (pr, s) => {
    if (!pr) return '';
    const c = chanceOverLine(p[s], s, pr.line);
    const actual = g.final ? g.final.actual[p.id]?.[LADDER_STATS.indexOf(s)] : undefined;
    const res = actual === undefined || actual === null ? '' : actual > pr.line ? ' · <b class="ok">went over ✓</b>' : ' · <b class="no">stayed under ✗</b>';
    const price = (x, b) => (x ? `$${x.toFixed(2)} ${esc(b)}` : '—');
    return `<p class="bookline"><span><b>${g.oddsSource === 'sportsbet' ? 'Sportsbet' : 'Book'} ${pr.line}</b>${g.oddsSource === 'sportsbet' ? '' : ` (${pr.books} bookmaker${pr.books === 1 ? '' : 's'})`}${c === null ? '' : ` · Claude ${pct(c)} over`}${res}</span><span class="prices">${g.oddsSource === 'sportsbet' ? `Over ${pr.over ? `$${pr.over.toFixed(2)}` : '—'} · under ${pr.under ? `$${pr.under.toFixed(2)}` : '—'}` : `Best over ${price(pr.over, pr.overBook)} · under ${price(pr.under, pr.underBook)}`}</span></p>`;
  };
  const statRow = (s) => {
    const r = likelyRange(p[s], s);
    const pr = propOf(g, p.id, s);
    const max = Math.max(SCALE[s], Math.ceil((Math.max(r?.[1] ?? p[s], pr?.line ?? 0) * 1.2) / 5) * 5);
    const at100 = (x) => Math.min(100, (100 * x) / max);
    const band = r ? `<span class="band" style="left:${at100(r[0])}%;width:${Math.max(1, at100(r[1]) - at100(r[0]))}%"></span>` : '';
    const gotS = g.final ? g.final.actual[p.id]?.[LADDER_STATS.indexOf(s)] : undefined;
    return `<div class="prow"><p><span>${LONG[s]}</span><span><b>${whole(p[s])}</b>${r ? ` <small>likely ${r[0]}–${r[1]}</small>` : ''}${defRankHtml(opp, s, 'drank page')}${projRungHtml(g, p.id, s, p[s], gotS, 'prung page')}</span></p>
      <div class="track">${band}${pr ? `<span class="bookmark" style="left:${at100(pr.line)}%"></span>` : ''}<span class="mark" style="left:${at100(Math.floor(p[s]))}%"></span></div><p class="ends"><span>0</span><span>${max}</span></p>${bookLine(pr, s)}</div>`;
  };
  const why = [];
  const n = p.missed ?? 0;
  if (isBack(p)) why.push(`Based on his own last games before he missed ${n}, not the team's last ${n} games without him.`);
  else if (n > 0) why.push(`Based on his own recent games (he missed the team's last ${n === 1 ? 'game' : `${n} games`}).`);
  else why.push(`Based on his recent games for ${esc(t.name)}.`);
  why.push(`Recent games count most, but older ones still count (each game back counts ${MODEL.minutesRecency} of the one after it).`);
  if (p.role === 'confirmed') why.push('Confirmed starter, so he gets a starter\'s share. The other players\' minutes are scaled so the team adds up to 240.');
  else if (p.starter) why.push('Expected starter, from his recent games. The team\'s minutes are scaled to add up to 240.');
  else why.push('Coming off the bench, so his minutes come mostly from his bench games. The team\'s minutes are scaled to add up to 240.');
  if (p.status) why.push(`Listed ${esc(p.status === 'Day-To-Day' ? 'game-time decision' : p.status)} on the injury report.`);
  const overs = !data.overRates ? '' : LADDER_STATS.map((s) => {
    const r = overOf(p.id, s);
    const nG = r?.[0] ?? 0;
    return `<section class="stat"><h3>${LADDER_NAMES[s]} <span class="proj">· ${nG} game${nG === 1 ? '' : 's'} counted</span></h3>${overTools(g, s).grid(p, side)}</section>`;
  }).join('');
  const actual = g.final ? g.final.actual[p.id] : undefined;
  const got = !g.final ? '' : `<p class="card-line">${actual ? `Got ${actual[0]} points, ${actual[1]} rebounds, ${actual[2]} assists, ${actual[3]} 3-pointers.` : 'Didn\'t play.'}</p>`;
  return `${bar(p.name, `#/game/${g.id}`, `${t.code} · ${roleTag(p)} · ${at} ${opp.code}, ${startText(g.start)}`)}${playerNav(g, p)}
    <section class="min-hero" style="${colours(t)}"><span><span class="mh-label">Projected minutes</span>${isBack(p) ? `<span class="tag back">Back from injury · missed ${n}</span>` : ''}</span><span class="pmin"><b>${mins}</b> MIN</span></section>
    <section class="card"><h3 class="card-h">Tonight's projection</h3>${['pts', 'reb', 'ast'].map(statRow).join('')}${got}
      <p class="card-small">Projections are shown without decimals. Likely = 1 either side of the projection (the shaded band). "def 25th" = the opponent's defence rank for that stat this season: points by points allowed per 100 possessions, rebounds and assists by how many it gives up a game (1st gives up the least, 30th the most). "15+ · 56%" = the ladder rung at or below his projection (points 5+, 10+, 15+ …; rebounds 4+, 6+ … 20+; assists 2+, 4+ … 20+; the lowest rung if he's projected under it), Claude's chance he reaches it, and under it Sportsbet's price for that rung (— = Sportsbet doesn't offer it).${Object.keys(g.props?.[p.id] ?? {}).length ? (g.oddsSource === 'sportsbet' ? ' Grey line = Sportsbet\'s line, taken when the lineup was confirmed' : ' Grey line = the bookmakers\' line (the middle of the Australian bookmakers\' main lines, taken when the lineup was confirmed)') + '; "Claude N% over" = how often a player with this projection goes over it.' : ''}</p></section>
    ${sportsbetCard(g, p)}
    <section class="card"><h3 class="card-h">Why ${mins} minutes?</h3><ol class="why">${why.map((x) => `<li>${x}</li>`).join('')}</ol></section>
    ${ratingsCard({ rating: ratingOf(g, side, p.id) })}
    ${playerStatsCards(g, p, t.id, opp.id)}
    ${overs ? `<h2 class="group">Over rates</h2>${overs}` : ''}`;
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
      <div><b>${signed(r.off)}</b><span>Offence (scored)</span></div>
      <div><b>${signed(r.def)}</b><span>Defence (allowed)</span></div>
      <div><b>${signed(net)}</b><span>Net</span></div>
    </div>
    <p class="working">With him on the court, his team scores ${signed(r.off)} and allows ${signed(r.def)} points per 100 possessions compared with its usual (for defence, minus is good). ${r.poss ? `Based on about ${r.poss} possessions this season; e` : 'E'}arly in the season these are pulled toward 0 until he has played enough.</p></section>`;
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

function render() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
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
  } else if (parts[0] === 'accuracy') {
    html = accuracyPage(); title = 'How accurate is it?';
  } else if (game && parts[2] === 'player' && [game.claude?.home, game.claude?.away].some((x) => x?.players.some((p) => p.id === parts[3]))) {
    const p = [...game.claude.home.players, ...game.claude.away.players].find((x) => x.id === parts[3]);
    html = gamePlayerPage(game, p); title = p.name;
  } else if (game) {
    html = matchupPage(game); title = `${teamById(game.awayId).code} @ ${teamById(game.homeId).code}`;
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
  const ladderBtn = e.target.closest('[data-ladder]');
  if (ladderBtn) { store(LADDER_KEY, ladderBtn.dataset.ladder); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const gviewBtn = e.target.closest('[data-gview]');
  if (gviewBtn) { store(GAME_VIEW_KEY, gviewBtn.dataset.gview); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const groupBtn = e.target.closest('[data-group]');
  if (groupBtn) { store(GROUP_KEY, groupBtn.dataset.group); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const psortBtn = e.target.closest('[data-plsort]');
  if (psortBtn) { store(PSORT_KEY, psortBtn.dataset.plsort); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const orderBtn = e.target.closest('[data-order]');
  if (orderBtn) { store(ORDER_KEY, orderBtn.dataset.order); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const overBtn = e.target.closest('[data-over]');
  if (overBtn) { store(OVER_KEY, overBtn.dataset.over); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const diffBtn = e.target.closest('[data-diff]');
  if (diffBtn) { store(DIFF_KEY, diffBtn.dataset.diff); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const viewBtn = e.target.closest('[data-view]');
  if (viewBtn) { store(VIEW_KEY, viewBtn.dataset.view); render(); return; }
  const formulaBtn = e.target.closest('[data-formula]');
  if (formulaBtn) { saveFormula(formulaBtn.dataset.formula); render(); return; }
  const modeBtn = e.target.closest('[data-mode]');
  if (modeBtn) { saveMode(modeBtn.dataset.mode); render(); return; }
  const replaceLink = e.target.closest('a[data-replace]');
  if (replaceLink) { e.preventDefault(); location.replace(replaceLink.getAttribute('href')); return; }
  const row = e.target.closest('tr[data-href]');
  if (row && !e.target.closest('a')) location.hash = row.dataset.href;
});

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
// Matchup pages: swipe left for the next upcoming game, right for the previous one.
// Moving between games replaces the page in history, so Back still returns to the games list.
const openGame = (g) => { if (g) location.replace(`#/game/${g.id}`); };
let touch = null;
app.addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  // ignore two-finger gestures, tables that scroll sideways, and the screen edge (the phone's own back swipe)
  touch = e.touches.length === 1 && !e.target.closest('.table-wrap') && t.clientX > 24 && t.clientX < innerWidth - 24
    ? { x: t.clientX, y: t.clientY } : null;
}, { passive: true });
app.addEventListener('touchend', (e) => {
  const m = /^#\/game\/([^/]+)$/.exec(location.hash);
  const pm = /^#\/game\/([^/]+)\/player\/([^/]+)$/.exec(location.hash);
  if (!touch || (!m && !pm)) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - touch.x;
  const dy = t.clientY - touch.y;
  touch = null;
  if (Math.abs(dx) < 60 || Math.abs(dx) < 2 * Math.abs(dy)) return; // not a clear sideways swipe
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
