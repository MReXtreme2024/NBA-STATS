// Suggested player props (10 Dec 2026, Nate: "a button where you suggest the best player props for the game with
// a brief explanation as to why"). For each game with Claude's projections and Sportsbet's lines, every Sportsbet
// bet on a player projected 15+ minutes (main line over or under, or a ladder rung N+) gets Claude's chance from
// the projection and calibration (chanceOver, as on player pages). A bet is suggested when Claude's chance is at
// least SUGGEST.minChance and Claude's chance × the price is at least SUGGEST.minValue (Claude thinks it is worth
// at least the price); the best SUGGEST.perGame by chance × price, one per player.
// Tested walk-forward on the 39 games of 2–9 Dec (calibration learned only from earlier days): with 3PM, 104
// picks, won 71.2% where Claude said 73.2%, +3.1%; points, rebounds and assists only (as shown from 10 Dec,
// Nate: no 3PM anywhere), 81 picks, won 60.5% where Claude said 70.1%, average $1.51, −10.0%. Too few games to
// judge either way (the 8 Dec test on 320 games found Claude 50%+ bets about break-even). Picks are saved before tip-off in
// data/suggest/<season>/<gameId>.json and scored once the game is finished, so the record shows how they do.

import fs from 'node:fs';
import path from 'node:path';
import { chanceOver } from '../docs/slips.js';
import { lineOf, teamRatings } from './model.js';

export const SUGGEST = { minChance: 0.6, minValue: 1, perGame: 3, minMinutes: 15 };
const STATS = ['pts', 'reb', 'ast']; // no 3-pointers (10 Dec 2026, Nate: "I also don't want 3pm anywhere on the app")
const NAME = { pts: 'points', reb: 'rebounds', ast: 'assists', tpm: '3-pointers' };
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const one = (x) => (Math.floor(x * 10 + 1e-9) / 10).toFixed(1);

// Each team's rank (1 = gives up the least) for points (defensive rating) and rebounds, assists, 3PM given up a
// game, from the games before `before`.
function defenceRanks(games, before) {
  const prev = games.filter((g) => g.start < before);
  const tr = teamRatings(prev, before);
  const allowed = new Map();
  for (const g of prev) {
    for (const [i, side] of g.teams.entries()) {
      const opp = g.teams[1 - i];
      const a = allowed.get(side.id) ?? { gp: 0, reb: 0, ast: 0, tpm: 0 };
      a.gp++;
      for (const p of opp.players) if (p.played) { const l = lineOf(p.stats); a.reb += l.reb; a.ast += l.ast; a.tpm += l.tpm; }
      allowed.set(side.id, a);
    }
  }
  const ids = [...allowed.keys()];
  const val = {
    pts: (id) => tr.team(id).raw?.drtg ?? null,
    reb: (id) => allowed.get(id).reb / allowed.get(id).gp,
    ast: (id) => allowed.get(id).ast / allowed.get(id).gp,
    tpm: (id) => allowed.get(id).tpm / allowed.get(id).gp,
  };
  return (id, stat) => {
    const v = allowed.has(id) ? val[stat](id) : null;
    if (v === null) return null;
    return { rank: 1 + ids.filter((x) => { const w = val[stat](x); return w !== null && w < v; }).length, teams: ids.length };
  };
}

// His games for this team before tip-off, oldest first: each stat's result.
function playerLog(games, teamId, pid, before) {
  const out = [];
  for (const g of games) {
    if (g.start >= before) continue;
    const side = g.teams.find((t) => t.id === teamId);
    const p = side?.players.find((x) => x.id === pid && x.played);
    if (p) out.push({ start: g.start, ...lineOf(p.stats) });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

// Every Sportsbet bet on the game's players, with Claude's chance.
function candidates(g, cal) {
  const out = [];
  for (const side of [g.claude?.away, g.claude?.home]) {
    for (const p of side?.players ?? []) {
      if (p.min < SUGGEST.minMinutes) continue;
      for (const s of STATS) {
        const c = cal?.[s];
        if (!c?.shape?.length || !Number.isFinite(p[s])) continue;
        const pr = g.props?.[p.id]?.[s];
        if (pr) {
          const over = chanceOver(p[s], pr.line, c);
          if (pr.over) out.push({ p, teamId: side.teamId, stat: s, kind: 'over', line: pr.line, price: pr.over, chance: over });
          if (pr.under) out.push({ p, teamId: side.teamId, stat: s, kind: 'under', line: pr.line, price: pr.under, chance: 1 - over });
        }
        for (const r of g.sportsbet?.[p.id]?.[s] ?? []) {
          out.push({ p, teamId: side.teamId, stat: s, kind: 'rung', line: r.n - 0.5, n: r.n, price: r.price, chance: chanceOver(p[s], r.n - 0.5, c) });
        }
      }
    }
  }
  return out;
}

const wins = (b, x) => (b.kind === 'under' ? x < b.line : x > b.line);
const label = (b) => (b.kind === 'rung' ? `${b.n}+ ${NAME[b.stat]}` : `${b.kind === 'over' ? 'Over' : 'Under'} ${b.line} ${NAME[b.stat]}`);

// The suggestions for one game, each with a short explanation from what was known before tip-off.
//   g: game with claude, props, sportsbet; cal: calibration; games: finished games; code(id): team code.
export function suggestProps(g, cal, games, code) {
  const picks = [];
  const used = new Set();
  const ranked = candidates(g, cal)
    .filter((b) => b.chance >= SUGGEST.minChance && b.chance * b.price >= SUGGEST.minValue)
    .sort((a, b) => b.chance * b.price - a.chance * a.price || b.chance - a.chance);
  let ranks = null;
  for (const b of ranked) {
    if (picks.length >= SUGGEST.perGame) break;
    if (used.has(b.p.id)) continue;
    used.add(b.p.id);
    ranks ??= defenceRanks(games, g.start);
    const oppId = b.teamId === g.homeId ? g.awayId : g.homeId;
    const log = playerLog(games, b.teamId, b.p.id, g.start);
    const why = [];
    const needs = Math.round(100 / b.price);
    why.push(`Claude gives it ${Math.floor(b.chance * 100)}%; Sportsbet's $${b.price.toFixed(2)} needs ${needs}%.`);
    const mu = b.p[b.stat];
    why.push(`Projected ${Math.floor(mu + 1e-9)} ${Math.floor(mu + 1e-9) === 1 ? NAME[b.stat].replace(/s$/, "") : NAME[b.stat]} in ${Math.floor(b.p.min)} min${b.p.starter ? ' as a starter' : ''}.`);
    const last10 = log.slice(-10);
    if (last10.length >= 3) {
      const hit = last10.filter((x) => wins(b, x[b.stat])).length;
      const last5 = log.slice(-5);
      const avg5 = last5.reduce((t, x) => t + x[b.stat], 0) / last5.length;
      why.push(`${b.kind === 'under' ? 'Stayed under' : 'Got there'} in ${hit} of his last ${last10.length}; last ${last5.length} average ${one(avg5)}.`);
    }
    const r = ranks(oppId, b.stat);
    if (r) {
      const most = r.teams + 1 - r.rank;
      if (b.kind !== 'under' && most <= 10) why.push(`${code(oppId)} give up the ${ordinal(most)}-most ${NAME[b.stat]}.`);
      else if (b.kind === 'under' && r.rank <= 10) why.push(`${code(oppId)} give up the ${ordinal(r.rank)}-fewest ${NAME[b.stat]}.`);
    }
    if (b.p.missed) why.push(`Back after missing ${b.p.missed} games, so his minutes are less certain.`);
    if (b.p.status) why.push(`Listed ${b.p.status}.`);
    picks.push({
      id: b.p.id, name: b.p.name, teamId: b.teamId, stat: b.stat, kind: b.kind, line: b.line, ...(b.n ? { n: b.n } : {}),
      label: label(b), price: b.price, chance: Math.round(b.chance * 1000) / 1000, projection: Math.round(mu * 100) / 100, why,
    });
  }
  return picks;
}

// Save each game's suggestions before tip-off (re-picked each run until then), attach the saved ones to every
// game in app-data, and score finished games. `calFor(game)` gives the calibration to use (the current one for
// upcoming games; for a game never saved, the one learned from earlier days).
export function recordSuggestions(dir, data, games, now, timeZone, calFor) {
  fs.mkdirSync(dir, { recursive: true });
  const code = (id) => data.teams.find((t) => t.id === id)?.code ?? '';
  const finished = new Map(games.map((g) => [g.id, g]));
  const all = [...data.upcoming.games, ...data.upcoming.earlier];
  for (const g of all) {
    const file = path.join(dir, `${g.id}.json`);
    const started = new Date(g.start) <= now;
    const ready = g.claude?.home && (g.props || g.sportsbet) && (g.lineup?.confirmed || started);
    if (ready && (!started || !fs.existsSync(file))) {
      const cal = calFor(g);
      if (cal) {
        const picks = suggestProps(g, cal, games, code);
        fs.writeFileSync(file, JSON.stringify({ gameId: g.id, start: g.start, made: now.toISOString(), ...(started ? { backfilled: true } : {}), picks }, null, 1) + '\n');
      }
    }
    if (!fs.existsSync(file)) continue;
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    const done = finished.get(g.id);
    g.suggest = saved.picks.map((pk) => {
      if (!done) return pk;
      const pl = done.teams.flatMap((t) => t.players).find((x) => x.id === pk.id && x.played);
      if (!pl) return { ...pk, result: 'void' };
      const x = lineOf(pl.stats)[pk.stat];
      return { ...pk, got: x, result: wins(pk, x) ? 'won' : 'lost' };
    });
  }
  // the record: every settled pick ($1 each at the saved price)
  const blank = () => ({ picks: 0, won: 0, said: 0, back: 0, void: 0 });
  const season = blank();
  const days = new Map();
  for (const g of all) {
    if (!g.suggest || !finished.has(g.id)) continue;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(g.start));
    if (!days.has(day)) days.set(day, blank());
    for (const pk of g.suggest) {
      for (const r of [season, days.get(day)]) {
        if (pk.result === 'void') { r.void++; continue; }
        r.picks++; r.said += pk.chance;
        if (pk.result === 'won') { r.won++; r.back += pk.price; }
      }
    }
  }
  const lastDate = [...days.keys()].sort().at(-1) ?? null;
  const tidy = (r) => ({ ...r, said: Math.round(r.said * 100) / 100, back: Math.round(r.back * 100) / 100 });
  return { season: tidy(season), lastDate, lastDay: lastDate ? tidy(days.get(lastDate)) : null };
}
