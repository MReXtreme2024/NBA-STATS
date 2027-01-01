// Form bets on the By position page (2 Jan 2027, Nate's method): a starter's averages over his last 5, 10 and 20
// games, Claude's projection and what the opponent gives up to his position, against Sportsbet's main line.
import fs from 'node:fs';
import path from 'node:path';
import { lineOf } from './model.js';

export const FORM = { spans: [5, 10, 20], minGames: 5, red: 26, redGames: 5, perDay: 3 };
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
// before this one; bets = every stat where those three and the projection are all over Sportsbet's line and the
// matchup isn't red. score = how far the lowest of the four clears the line, for the size of the line.
export function gameForm(g, history) {
  const form = {};
  const bets = [];
  if (!g.claude?.home || !g.lineup?.confirmed) return { form, bets };
  for (const [me, them] of [['away', 'home'], ['home', 'away']]) {
    for (const p of g.claude[me].players.filter((x) => x.starter)) {
      const past = (history.get(p.id) ?? []).filter((x) => x.start < g.start);
      if (!past.length) continue;
      const f = { n: past.length, call: [] };
      STATS.forEach((s, k) => {
        const sums = FORM.spans.map((n) => { const z = past.slice(0, n); return [z.reduce((a, x) => a + x.x[k], 0), z.length]; });
        f[s] = sums.map(([total, n]) => Math.floor((100 * total) / n));
        const gives = g.posGives?.[them];
        const pos = g.starterPos?.[p.id];
        // call = one whole number (decimals dropped) from five equal parts (2 Jan 2027, Nate: "based on the 5 things"):
        // his three averages, the projection, and the projection × what the opponent gives up to his position ÷ the
        // league's average for it (1 until the opponent has FORM.redGames games).
        const usual = g.posGives?.league?.[pos]?.[k];
        const matchup = gives?.[pos] && gives.n >= FORM.redGames && usual ? gives[pos][k][0] / usual : 1;
        f.call.push(Math.floor((sums.reduce((a, [total, n]) => a + total / n, 0) + p[s] * (1 + matchup)) / 5 + 1e-9));
        const line = g.props?.[p.id]?.[s];
        if (!line?.over || past.length < FORM.minGames) return;
        const rank = gives?.[pos]?.[k]?.[1] ?? null;
        if (rank >= FORM.red && gives.n >= FORM.redGames) return;
        const low = Math.min(...sums.map(([total, n]) => total / n), p[s]);
        if (low > line.line) bets.push({ game: g.id, id: p.id, name: p.name, teamId: g[`${me}Id`], stat: s, line: line.line, price: line.over, score: Math.round(1000 * (low - line.line) / Math.sqrt(line.line + 0.5)) / 1000 });
      });
      form[p.id] = f;
    }
  }
  return { form, bets };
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
    const { form, bets } = gameForm(g, history);
    g.form = form;
    g.formBets = bets.map((b) => [b.id, b.stat]);
    const day = fmt.format(new Date(g.start));
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push({ g, bets });
  }
  const days = {};
  const tally = () => ({ n: 0, won: 0, back: 0 });
  const record = { best: tally(), three: tally() };
  for (const [day, list] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    const file = path.join(dir, `${day}.json`);
    let m = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    if (!m) {
      const over = list.every(({ g }) => g.final);
      const open = list.filter(({ g }) => new Date(g.start) > now && g.lineup?.confirmed && Object.keys(g.props ?? {}).length);
      if (!over && (!open.length || 2 * open.length < list.length)) continue;
      const picks = (over ? list : open).flatMap((x) => x.bets).sort((a, b) => b.score - a.score).slice(0, FORM.perDay);
      if (!picks.length) continue;
      m = { at: now.toISOString(), ...(over ? { backfilled: true } : {}), picks };
      fs.writeFileSync(file, JSON.stringify(m) + '\n');
    }
    const byId = new Map(list.map(({ g }) => [g.id, g]));
    const picks = m.picks.map((b, i) => {
      const final = byId.get(b.game)?.final;
      if (!final) return b;
      const got = final.actual?.[b.id]?.[STATS.indexOf(b.stat)];
      if (got === undefined) return { ...b, result: 'void' };
      const won = got > b.line;
      for (const r of i ? [record.three] : [record.best, record.three]) { r.n++; if (won) { r.won++; r.back += Math.round(100 * b.price); } }
      return { ...b, got, result: won ? 'won' : 'lost' };
    });
    days[day] = { ...m, picks };
  }
  return { days, record };
}
