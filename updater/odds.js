// Bookmakers' player lines (7 Dec 2026, Nate bought The Odds API Starter plan: "Where do I put the odds api key").
// Sportsbet only (8 Dec 2026, Nate: "please only use Sportsbet odds"; same credits as all Australian bookmakers).
// Once a game's lineup is confirmed, update.js asks The Odds API for Sportsbet's points, rebounds,
// assists and 3PM over/under lines and ladders for that game (1 credit per market = 8 per game), saves them in
// data/odds/<season>/<gameId>.json and attaches summaries to the game as `props` (main lines) and `ladders`. The key comes from the
// ODDS_API_KEY environment variable (a GitHub secret); without it nothing is fetched.

import { matchPlayer } from './rotowire.js';

const BASE = 'https://api.the-odds-api.com/v4/sports/basketball_nba';
export const MARKETS = { player_points: 'pts', player_rebounds: 'reb', player_assists: 'ast', player_threes: 'tpm' };
// The ladders ("20+ points" etc.): over-only alternate lines, 1 more credit each (8 a game in all).
export const ALT_MARKETS = { player_points_alternate: 'pts', player_rebounds_alternate: 'reb', player_assists_alternate: 'ast', player_threes_alternate: 'tpm' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(2000 * attempt);
    try {
      const res = await fetch(url, { headers: { 'x-api-key': process.env.ODDS_API_KEY, accept: 'application/json' } });
      if (res.status === 401 || res.status === 422) throw Object.assign(new Error(`The Odds API said ${res.status}: ${await res.text()}`), { final: true });
      if (!res.ok) throw new Error(`The Odds API said ${res.status}`);
      return { json: await res.json(), remaining: res.headers.get('x-requests-remaining') };
    } catch (err) {
      lastError = err;
      if (err.final) break;
    }
  }
  throw lastError;
}

export const hasKey = () => Boolean(process.env.ODDS_API_KEY);

// Today's NBA events (free: costs no credits).
export async function listEvents() {
  return (await get(`${BASE}/events`)).json;
}

// The Odds API event for an ESPN game: same two teams (by nickname, e.g. "Clippers") starting within 3 hours.
const nick = (s) => s.toLowerCase().replace(/trail blazers/, 'blazers').split(' ').pop();
export function findEvent(events, start, homeName, awayName) {
  const t = Date.parse(start);
  return events.find((e) => nick(e.home_team) === nick(homeName) && nick(e.away_team) === nick(awayName)
    && Math.abs(Date.parse(e.commence_time) - t) < 3 * 3600 * 1000) ?? null;
}

export async function fetchEventProps(eventId) {
  const q = `bookmakers=sportsbet&markets=${[...Object.keys(MARKETS), ...Object.keys(ALT_MARKETS)].join(',')}&oddsFormat=decimal`;
  return get(`${BASE}/events/${eventId}/odds?${q}`);
}

const median = (xs) => { const v = [...xs].sort((a, b) => a - b); return v[(v.length - 1) >> 1]; };

// Each player's line per stat: the middle of the bookmakers' main lines (a bookmaker's main line is the one
// whose over and under prices are closest), with the best over and under prices offered at that line.
// players: [{ id, name }] for both teams. Returns { playerId: { pts: { line, books, over, overBook, under, underBook } } }.
export function summarise(event, players) {
  const byPlayer = {};
  for (const b of event.bookmakers ?? []) {
    for (const m of b.markets ?? []) {
      const stat = MARKETS[m.key];
      if (!stat) continue;
      const lines = {};
      for (const o of m.outcomes ?? []) {
        if (!Number.isFinite(o.point) || !o.description) continue;
        const k = `${o.description}|${o.point}`;
        (lines[k] ??= { name: o.description, point: o.point })[o.name === 'Over' ? 'over' : 'under'] = o.price;
      }
      const best = {};
      for (const l of Object.values(lines)) {
        const gap = l.over && l.under ? Math.abs(l.over - l.under) : 99;
        if (!best[l.name] || gap < best[l.name].gap) best[l.name] = { ...l, gap };
      }
      for (const l of Object.values(best)) {
        const p = matchPlayer(l.name, players);
        if (!p) continue;
        ((byPlayer[p.id] ??= {})[stat] ??= []).push({ book: b.title, point: l.point, over: l.over ?? null, under: l.under ?? null });
      }
    }
  }
  const out = {};
  for (const [id, stats] of Object.entries(byPlayer)) {
    out[id] = {};
    for (const [stat, offers] of Object.entries(stats)) {
      const line = median(offers.map((o) => o.point));
      const at = offers.filter((o) => o.point === line);
      const top = (k) => at.filter((o) => o[k]).sort((a, b) => b[k] - a[k])[0] ?? null;
      const o = top('over');
      const u = top('under');
      out[id][stat] = { line, books: offers.length, over: o?.over ?? null, overBook: o?.book ?? null, under: u?.under ?? null, underBook: u?.book ?? null };
    }
  }
  return out;
}

// The ladders: for each player and stat, every rung (N+ = over N − 0.5) with the best price on offer, the
// bookmaker offering it and how many bookmakers offer it. { playerId: { stat: [{ n, price, book, books }] } }
export function summariseLadders(event, players) {
  const rungs = {};
  for (const b of event.bookmakers ?? []) {
    for (const m of b.markets ?? []) {
      const stat = ALT_MARKETS[m.key];
      if (!stat) continue;
      for (const o of m.outcomes ?? []) {
        if (o.name !== 'Over' || !Number.isFinite(o.point) || !Number.isFinite(o.price) || !o.description) continue;
        const p = matchPlayer(o.description, players);
        if (!p) continue;
        const n = Math.floor(o.point) + 1;
        const r = (((rungs[p.id] ??= {})[stat] ??= {})[n] ??= { n, price: 0, book: '', bookSet: new Set() });
        r.bookSet.add(b.title);
        if (o.price > r.price) { r.price = o.price; r.book = b.title; }
      }
    }
  }
  return Object.fromEntries(Object.entries(rungs).map(([id, stats]) => [id, Object.fromEntries(Object.entries(stats).map(([stat, byN]) => [stat,
    Object.values(byN).sort((a, b) => a.n - b.n).map(({ n, price, book, bookSet }) => ({ n, price, book, books: bookSet.size }))]))]));
}

// Each player's 50/50 point per stat from the ladders (8 Dec 2026): at every line, the middle bookmaker's
// chance (1 ÷ price); the point where that chance crosses 50%, found between the two lines either side of it.
// Since 8 Dec 2026 only Sportsbet is fetched, so it's Sportsbet's chance (a line listed twice: its better price). { playerId: { stat: number } }.
// 22 Dec 2026: Sportsbet's prices add up to about 106.7% (4,458 over/under pairs), so 1 ÷ price overstates every
// chance; dividing by MARGIN first gives its fair 50/50 point (about 0.4 points lower than before).
export const MARGIN = 1.06;
export function marketMedians(event, players) {
  const at = {};
  for (const b of event.bookmakers ?? []) {
    for (const m of b.markets ?? []) {
      const stat = ALT_MARKETS[m.key];
      if (!stat) continue;
      for (const o of m.outcomes ?? []) {
        if (o.name !== 'Over' || !Number.isFinite(o.point) || !Number.isFinite(o.price) || o.price <= 1 || !o.description) continue;
        const p = matchPlayer(o.description, players);
        if (!p) continue;
        (((at[p.id] ??= {})[stat] ??= {})[o.point] ??= []).push(1 / o.price / MARGIN);
      }
    }
  }
  const out = {};
  for (const [id, stats] of Object.entries(at)) {
    for (const [stat, byLine] of Object.entries(stats)) {
      const lines = Object.entries(byLine).map(([x, cs]) => [Number(x), cs.length === 1 ? cs[0] : [...cs].sort((a, b) => a - b)[cs.length >> 1], cs.length]).sort((a, b) => a[0] - b[0]);
      for (let i = 0; i + 1 < lines.length; i++) {
        const [x0, c0] = lines[i];
        const [x1, c1] = lines[i + 1];
        if (c0 >= 0.5 && c1 < 0.5) { (out[id] ??= {})[stat] = x0 + ((x1 - x0) * (c0 - 0.5)) / (c0 - c1); break; }
      }
    }
  }
  return out;
}

// Sportsbet's own ladders (8 Dec 2026, Nate: "only sportsbet's ladders"): every rung N+ (= over N − 0.5) with
// Sportsbet's price. { playerId: { stat: [{ n, price }] } }, rungs in order.
export function sportsbetLadders(event, players) {
  const sb = (event.bookmakers ?? []).find((b) => b.key === 'sportsbet');
  const out = {};
  for (const m of sb?.markets ?? []) {
    const stat = ALT_MARKETS[m.key];
    if (!stat) continue;
    for (const o of m.outcomes ?? []) {
      if (o.name !== 'Over' || !Number.isFinite(o.point) || !(o.price > 1) || !o.description) continue;
      const p = matchPlayer(o.description, players);
      if (!p) continue;
      const rs = ((out[p.id] ??= {})[stat] ??= []);
      const n = Math.floor(o.point) + 1;
      const same = rs.find((r) => r.n === n); // listed twice: keep the better price
      if (same) same.price = Math.max(same.price, o.price);
      else rs.push({ n, price: o.price });
    }
  }
  for (const stats of Object.values(out)) for (const rs of Object.values(stats)) rs.sort((a, b) => a.n - b.n);
  return out;
}
