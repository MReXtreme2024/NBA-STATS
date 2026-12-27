// The signs from the report of 23 Dec 2026 (https://claude.ai/artifact/8B81MXsttFihT4EVSJf9cQ), worked out for every
// game from only the games before its tip-off, and the tags on the app's Best players page (docs/picks.js).
// The rules and cut-offs are the ones the report tested; change them only with a new test.

import { PICK_MARKS, SIGNS } from '../docs/picks.js';
import { signalsFor } from '../docs/signals.js';

const STATS = ['pts', 'reb', 'ast'];
const int = (x) => Number.parseInt(x, 10) || 0;
const made = (x) => String(x ?? '0-0').split('-').map(int);
const mean = (a, f = (x) => x) => (a.length ? a.reduce((t, x) => t + f(x), 0) / a.length : NaN);
const DAY = 86400000;

// A player's job by what he does per 36 minutes: big, guard or wing.
function roleOf(h) {
  const m = h.reduce((t, x) => t + x.min, 0) / 36 || 1;
  const reb = h.reduce((t, x) => t + x.reb, 0) / m;
  const ast = h.reduce((t, x) => t + x.ast, 0) / m;
  return reb >= 8 && ast < 5 ? 'big' : ast >= 4.5 ? 'guard' : 'wing';
}

// Everything known so far this season, one finished game at a time.
export function newState() {
  return { players: new Map(), teams: new Map(), roles: new Map(), dates: new Map() };
}

export function addGame(st, g) {
  const t = Date.parse(g.start);
  g.teams.forEach((side, i) => {
    const opp = g.teams[1 - i];
    // what the opponent gave up per minute to each kind of player
    const byRole = new Map();
    for (const p of side.players) {
      const h = st.players.get(p.id);
      if (!p.played || !h || h.length < 5) continue;
      const role = roleOf(h);
      const r = byRole.get(role) ?? { min: 0, pts: 0, reb: 0, ast: 0 };
      r.min += int(p.stats.minutes); r.pts += int(p.stats.points); r.reb += int(p.stats.rebounds); r.ast += int(p.stats.assists);
      byRole.set(role, r);
    }
    for (const [role, r] of byRole) for (const s of STATS) {
      const k = `${opp.id}|${role}|${s}`;
      const z = st.roles.get(k) ?? { n: 0, sum: 0 };
      z.n++; z.sum += r[s] / Math.max(1, r.min);
      st.roles.set(k, z);
    }
  });
  g.teams.forEach((side, i) => {
    const opp = g.teams[1 - i];
    const z = st.teams.get(side.id) ?? { gp: 0, pts: 0, reb: 0, ast: 0 };
    z.gp++;
    z.pts += opp.score;
    for (const p of opp.players) if (p.played) { z.reb += int(p.stats.rebounds); z.ast += int(p.stats.assists); }
    st.teams.set(side.id, z);
    if (!st.dates.has(side.id)) st.dates.set(side.id, []);
    st.dates.get(side.id).push(t);
    for (const p of side.players) {
      if (!p.played) continue;
      const s = p.stats;
      if (!st.players.has(p.id)) st.players.set(p.id, []);
      st.players.get(p.id).push({
        t, team: side.id, st: Boolean(p.starter), min: int(s.minutes), pts: int(s.points), reb: int(s.rebounds), ast: int(s.assists),
        fga: made(s['fieldGoalsMade-fieldGoalsAttempted'])[1], fta: made(s['freeThrowsMade-freeThrowsAttempted'])[1],
      });
    }
  });
}

const shooting = (h) => mean(h, (x) => x.pts) / Math.max(2 * (mean(h, (x) => x.fga) + 0.44 * mean(h, (x) => x.fta)), 0.1);

// Rotation players (12+ minutes a game lately) of a team who are missing tonight.
export function missing(st, teamId, now, isOut) {
  const res = [];
  for (const [id, h] of st.players) {
    const last = h.at(-1);
    if (last.team !== teamId || h.length < 5 || now - last.t >= 22 * DAY || !isOut(id)) continue;
    const q = h.slice(-10);
    const o = { id, role: roleOf(h), min: mean(q, (x) => x.min), pts: mean(q, (x) => x.pts), reb: mean(q, (x) => x.reb), ast: mean(q, (x) => x.ast), fga: mean(q, (x) => x.fga) };
    o.fresh = !(st.dates.get(teamId) ?? []).some((d) => d > last.t && d < now);
    if (o.min >= 12) res.push(o);
  }
  return res;
}

// One starter's signs and record for each stat. `margin` = his team's betting line (plus = underdog).
export function starterSigns(st, { id, teamId, oppId, now, out, margin }) {
  const h = st.players.get(id) ?? [];
  const teams = [...st.teams.values()];
  if (h.length < 8 || teams.length < 28 || !(st.teams.get(teamId)?.gp >= 5) || !(st.teams.get(oppId)?.gp >= 5)) return null;
  const aMin = mean(h, (x) => x.min);
  if (aMin < 15) return null;
  const l5 = h.slice(-5);
  const last = h.at(-1);
  const role = roleOf(h);
  const sum = (f) => out.reduce((t, x) => t + f(x), 0);
  const starts = h.filter((x) => x.st);
  const missed = (st.dates.get(teamId) ?? []).filter((d) => d > last.t && d < now).length;
  const res = {};
  for (const s of STATS) {
    const avg = mean(h, (x) => x[s]);
    const roleAvg = starts.length >= 3 ? mean(starts, (x) => x[s]) : null;
    const settled = teams.filter((z) => z.gp >= 4);
    const opp = st.teams.get(oppId);
    const allowed = opp[s] / opp.gp / mean(settled, (z) => z[s] / z.gp);
    const own = st.roles.get(`${oppId}|${role}|${s}`);
    const all = [...st.roles].filter(([k, v]) => v.n >= 5 && k.endsWith(`|${role}|${s}`)).map(([, v]) => v.sum / v.n);
    const toRole = own?.n >= 8 && all.length ? own.sum / own.n / mean(all) : null;
    const on = [
      ['promoted', l5.filter((x) => x.st).length <= 2],
      ['scorerOut', s === 'pts' && out.some((x) => x.pts >= 20)],
      ['rebounderOut', s === 'reb' && out.some((x) => x.reb >= 8)],
      ['playmakerOut', s === 'ast' && out.some((x) => x.ast >= 6)],
      ['shots', s !== 'reb' && sum((x) => x.fga) >= 25],
      ['newOut', s !== 'reb' && out.some((x) => x.fresh && x.min >= 24)],
      ['sameRole', s === 'reb' && sum((x) => (x.role === role ? x.min : 0)) >= 24],
      ['soft', allowed >= 1.04],
      ['minutesUp', mean(l5, (x) => x.min) - aMin >= 3],
      ['roleUp', roleAvg !== null && roleAvg >= 1.1 * avg],
      ['bigLast', s !== 'ast' && last.min - aMin >= 6],
      ['full', sum((x) => x.min) < 12],
      ['tough', allowed <= 0.96],
      ['stingy', toRole !== null && toRole <= 0.93],
      ['back', missed >= 3],
      ['hot', shooting(l5) - shooting(h) >= 0.06 && mean(l5, (x) => x.fga) <= mean(h, (x) => x.fga) + 0.5],
      ['underdog', margin >= 10],
      ['lowLast', last.min - aMin <= -8],
    ].filter(([, yes]) => yes).map(([k]) => k);
    res[s] = { avg: roleAvg ?? avg, signs: on, net: on.reduce((t, k) => t + (SIGNS[k].good ? 1 : -1), 0), last10: h.slice(-10).map((x) => x[s]) };
  }
  return res;
}

// The tagged ladders for one stat: each tag's highest ladder, and a lesser tag only when its ladder is higher.
export function tagsFor(stat, r) {
  const tagged = PICK_MARKS[stat].map((mark) => {
    const hits = r.last10.filter((x) => x >= mark).length;
    const share = hits / r.last10.length;
    const tier = r.avg >= 1.3 * mark && share >= 0.8 ? 'elite' : r.avg >= 1.15 * mark && share >= 0.7 ? 'strong'
      : r.avg >= mark && r.net >= 3 ? 'rising' : null;
    return { mark, tier, hits };
  });
  const res = [];
  for (const tier of ['elite', 'strong', 'rising']) {
    const best = tagged.filter((x) => x.tier === tier).at(-1);
    if (best && !res.some((x) => x.mark >= best.mark)) res.push(best);
  }
  return res;
}

// Every tagged starter in a game, once its lineup is in.
export function gamePicks(st, g) {
  const now = Date.parse(g.start);
  const picks = [];
  for (const side of [g.claude?.away, g.claude?.home]) {
    if (!side) continue;
    const home = side.teamId === g.homeId;
    const outIds = new Set((side.out ?? []).map((x) => x.id));
    const out = missing(st, side.teamId, now, (id) => outIds.has(id));
    const spread = g.claude.line?.spread; // the home team's line
    const margin = Number.isFinite(spread) ? (home ? spread : -spread) : null;
    for (const p of side.players.filter((x) => x.starter)) {
      const r = starterSigns(st, { id: p.id, teamId: side.teamId, oppId: home ? g.awayId : g.homeId, now, out, margin });
      if (!r) continue;
      for (const s of STATS) for (const x of tagsFor(s, r[s])) {
        picks.push({ id: p.id, teamId: side.teamId, stat: s, mark: x.mark, tier: x.tier, hits: x.hits, of: r[s].last10.length, avg: Math.floor(r[s].avg * 10 + 1e-9) / 10, signs: r[s].signs });
      }
    }
  }
  return picks;
}

// The starters with a 90% signal (docs/signals.js), from games before this one.
export function gameSignals(st, g) {
  return [g.claude?.away, g.claude?.home].filter(Boolean).flatMap((side) => side.players.filter((p) => p.starter)
    .flatMap((p) => signalsFor(p, st.players.get(p.id) ?? []).map((x) => ({ id: p.id, ...x }))));
}

// Attach `picks` and `signals` to every listed game whose lineup is in, and return the season record of each tag
// (`signals`: one record per mark, e.g. pts20).
export function recordPicks(data, games) {
  const st = newState();
  const done = [...games].sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  const listed = [...data.upcoming.earlier, ...data.upcoming.games].sort((a, b) => a.start.localeCompare(b.start));
  const record = Object.fromEntries(['elite', 'strong', 'rising'].map((k) => [k, { n: 0, hit: 0 }]));
  record.signals = {};
  let i = 0;
  for (const g of listed) {
    while (i < done.length && done[i].start < g.start) addGame(st, done[i++]);
    if (!g.claude?.home || !(g.started || g.lineup?.confirmed)) continue;
    g.picks = gamePicks(st, g);
    g.signals = gameSignals(st, g);
    if (!g.final) continue;
    for (const x of g.picks) {
      const got = g.final.actual[x.id]?.[STATS.indexOf(x.stat)];
      if (got === undefined) continue; // didn't play
      record[x.tier].n++;
      if (got >= x.mark) record[x.tier].hit++;
    }
    for (const x of g.signals) {
      const got = g.final.actual[x.id]?.[STATS.indexOf(x.stat)];
      if (got === undefined) continue;
      const r = record.signals[x.stat + x.mark] ??= { n: 0, hit: 0 };
      r.n++;
      if (got >= x.mark) r.hit++;
    }
  }
  return record;
}
