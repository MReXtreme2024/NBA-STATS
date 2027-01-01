// Form bets on the By position page (2 Jan 2027, Nate's method): a starter's averages over his last 5, 10 and 20
// games, Claude's projection and what the opponent gives up to his position, against Sportsbet's main line.
import fs from 'node:fs';
import path from 'node:path';
import { chanceOver } from '../docs/slips.js';
import { lineOf } from './model.js';

export const FORM = { spans: [5, 10, 20], minGames: 5, red: 26, redGames: 5, perDay: 3, perGame: 3, gold: 0.3, safe: 0.7, mix: { avg: 0.1, proj: 0.5, page: 0.2 } };
const STATS = ['pts', 'reb', 'ast'];

// Every player's finished games this season, for any team, newest first: { id: [{ start, x: [pts, reb, ast] }] }.
export function playerForm(games) {
  const out = new Map();
  for (const g of [...games].sort((a, b) => b.start.localeCompare(a.start))) {
    for (const t of g.teams) for (const p of t.players) {
      if (!p.played) continue;
      const l = lineOf(p.stats);
      if (!out.has(p.id)) out.set(p.id, []);
      out.get(p.id).push({ start: g.start, x: STATS.map((s) => l[s]) });
    }
  }
  return out;
}

// One listed game: form = each starter's { n, pts: [last 5, last 10, last 20], … } (averages × 100, cut) from games
// before this one, and call (below); bets = an over on every Sportsbet line not in a red matchup (overs only: 2 Jan
// 2027, Nate: "take away the under"). gap = how far the projection is over the line, for the size of the line: bets are
// ranked by it, and clear (a gold row) = FORM.gold or more (2 Jan 2027, after the 20,000-rule test). score = the same
// for the lowest of those three and the projection, used only for the day's best bet. Each carries two of Sportsbet's ladder
// numbers: safer = the highest one under the line that the five things give at least FORM.safe, bigger = the next over it.
export function gameForm(g, history, cal = null) {
  const form = {};
  const bets = [];
  if (!g.claude?.home || !g.lineup?.confirmed) return { form, bets };
  for (const [me, them] of [['away', 'home'], ['home', 'away']]) {
    for (const p of g.claude[me].players.filter((x) => x.starter)) {
      const past = (history.get(p.id) ?? []).filter((x) => x.start < g.start);
      if (!past.length) continue;
      const f = { n: past.length, call: [] };
      STATS.forEach((s, k) => {
        const avgs = FORM.spans.map((n) => { const z = past.slice(0, n); return z.reduce((a, x) => a + x.x[k], 0) / z.length; });
        f[s] = avgs.map((x) => Math.floor(100 * x + 1e-9));
        const gives = g.posGives?.[them];
        const pos = g.starterPos?.[p.id];
        // call = one whole number (decimals dropped) from five parts (2 Jan 2027, Nate: "based on the 5 things"),
        // weighted by FORM.mix since the 1,001-mix test the same day:
        // his three averages, the projection, and the projection × what the opponent gives up to his position ÷ the
        // league's average for it (1 until the opponent has FORM.redGames games).
        const usual = g.posGives?.league?.[pos]?.[k];
        const known = gives?.[pos] && gives.n >= FORM.redGames;
        const five = FORM.mix.avg * avgs.reduce((a, x) => a + x, 0) + p[s] * (FORM.mix.proj + FORM.mix.page * (known && usual ? gives[pos][k][0] / usual : 1));
        f.call.push(Math.floor(five + 1e-9));
        const line = g.props?.[p.id]?.[s];
        if (!line?.over || past.length < FORM.minGames) return;
        const rank = known ? gives[pos][k][1] : null;
        const low = Math.min(...avgs, p[s]);
        if (rank >= FORM.red) return;
        const over = (x) => (x - line.line) / Math.sqrt(line.line + 0.5);
        const bet = { game: g.id, id: p.id, name: p.name, teamId: g[`${me}Id`], stat: s, line: line.line, price: line.over, clear: over(p[s]) >= FORM.gold, gap: Math.round(1000 * over(p[s])) / 1000, score: Math.round(1000 * over(low)) / 1000 };
        const rungs = [...(g.sportsbet?.[p.id]?.[s] ?? [])].sort((a, b) => a.n - b.n);
        const safer = rungs.filter((x) => x.n < line.line && chanceOver(five, x.n - 0.5, cal?.[s]) >= FORM.safe).at(-1);
        const bigger = rungs.find((x) => x.n - 0.5 > line.line);
        if (safer) bet.safer = { n: safer.n, price: safer.price };
        if (bigger) bet.bigger = { n: bigger.n, price: bigger.price };
        bets.push(bet);
      });
      form[p.id] = f;
    }
  }
  return { form, bets };
}
// The clearest n, one per player.
export function clearest(bets, n, by = 'gap') {
  const seen = new Set();
  return [...bets].sort((a, b) => b[by] - a[by]).filter((b) => !seen.has(b.id) && seen.add(b.id)).slice(0, n);
}

// The clearest bet in each stat: [points, rebounds, assists], leaving out a stat with none.
export const byStat = (bets) => STATS.flatMap((s) => clearest(bets.filter((b) => b.stat === s), 1));

// The day's three: the best bet keeps its first rule (his averages and the projection all over the line, by the lowest
// of them: 22 of 29 v 19 by gap), then the biggest gaps among the other players.
export function dayPicks(bets) {
  const best = clearest(bets.filter((b) => b.score > 0), 1, 'score');
  return [...best, ...clearest(bets.filter((b) => b.id !== best[0]?.id), FORM.perDay - best.length)];
}

// Saves form and bets on every listed game, and locks each Melbourne day's best three (the first is the best bet) in
// the first run where at least half its games have a lineup and Sportsbet's lines and haven't started. Finished days
// with no lock are worked out from what was saved before each tip-off and marked backfilled.
export function recordFormBets(dir, data, games, now, timeZone) {
  fs.mkdirSync(dir, { recursive: true });
  const history = playerForm(games);
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone });
  const byDay = new Map();
  for (const g of [...(data.upcoming?.earlier ?? []), ...(data.upcoming?.games ?? [])]) {
    const { form, bets } = gameForm(g, history, g.cal ?? data.calibration);
    g.form = form;
    g.formBets = bets.filter((b) => b.clear).map((b) => [b.id, b.stat]);
    g.gameBets = clearest(bets, FORM.perGame); // always three when Sportsbet has lines: the next closest fill up
    g.statBets = byStat(bets); // best points, rebounds and assists bet (2 Jan 2027, Nate's request)
    const day = fmt.format(new Date(g.start));
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push({ g, bets });
  }
  const days = {};
  const tally = () => ({ n: 0, won: 0, back: 0 });
  const kinds = () => ({ main: tally(), safer: tally(), bigger: tally() });
  const record = { best: kinds(), three: kinds(), game: kinds(), gameClear: kinds(), dayStat: Object.fromEntries(STATS.map((s) => [s, kinds()])), gameStat: Object.fromEntries(STATS.map((s) => [s, kinds()])) }; // game = every game's three; gameClear = the gold ones
  const settle = (b, got, into) => {
    const count = (kind, hit, price) => { for (const r of into) { r[kind].n++; if (hit) { r[kind].won++; r[kind].back += Math.round(100 * price); } } };
    count('main', got > b.line, b.price);
    for (const kind of ['safer', 'bigger']) if (b[kind]) count(kind, got >= b[kind].n, b[kind].price);
  };
  for (const { g } of [...byDay.values()].flat()) {
    for (const b of g.final ? g.gameBets : []) {
      const got = g.final.actual?.[b.id]?.[STATS.indexOf(b.stat)];
      if (got !== undefined) settle(b, got, b.clear ? [record.game, record.gameClear] : [record.game]);
    }
    for (const b of g.final ? g.statBets : []) {
      const got = g.final.actual?.[b.id]?.[STATS.indexOf(b.stat)];
      if (got !== undefined) settle(b, got, [record.gameStat[b.stat]]);
    }
  }
  for (const [day, list] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    const file = path.join(dir, `${day}.json`);
    let m = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    if (!m) {
      const over = list.every(({ g }) => g.final);
      const open = list.filter(({ g }) => new Date(g.start) > now && g.lineup?.confirmed && Object.keys(g.props ?? {}).length);
      if (!over && (!open.length || 2 * open.length < list.length)) continue;
      const all = (over ? list : open).flatMap((x) => x.bets);
      const picks = dayPicks(all);
      if (!picks.length) continue;
      m = { at: now.toISOString(), ...(over ? { backfilled: true } : {}), picks, stats: byStat(all) };
      fs.writeFileSync(file, JSON.stringify(m) + '\n');
    }
    const byId = new Map(list.map(({ g }) => [g.id, g]));
    const settled = (b, into) => {
      const final = byId.get(b.game)?.final;
      if (!final) return b;
      const got = final.actual?.[b.id]?.[STATS.indexOf(b.stat)];
      if (got === undefined) return { ...b, result: 'void' };
      settle(b, got, into);
      return { ...b, got, result: got > b.line ? 'won' : 'lost' };
    };
    const picks = m.picks.map((b, i) => settled(b, i ? [record.three] : [record.best, record.three]));
    days[day] = { ...m, picks, stats: (m.stats ?? []).map((b) => settled(b, [record.dayStat[b.stat]])) };
  }
  return { days, record };
}
