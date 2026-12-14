// Learning from every result, for bet-slip chances. For each finished game, each player's Claude's-formula
// projection and what he actually did are kept in data/calibration/<season>-results.json (the real pre-game
// projection when one was saved, otherwise one made from only the games before it). Each night the record
// is re-learned: how far results land from projections (a lean, and the spread), and the real shape of the
// misses, so a leg's chance of going over is "how often a result that far above the projection has happened".

import fs from 'node:fs';
import path from 'node:path';
import { projectGame, lineOf } from './model.js';
import { overRates } from '../docs/ladders.js';

// Points, rebounds, assists and (since 20 Nov 2026, for the ladders) 3-pointers made.
export const LADDER_STATS = ['pts', 'reb', 'ast', 'tpm'];
export const SLIP_STATS = LADDER_STATS;
const MIN_MINUTES = 15; // only players projected a real role are learned from (slips use rotation players)

// One finished game's records: [{ id, stat, mu, x }] for players who played.
export function gameRecords(game, projection) {
  const out = [];
  for (const actual of game.teams) {
    const side = projection.home.teamId === actual.id ? projection.home : projection.away;
    for (const p of actual.players) {
      const m = side.players.find((x) => x.id === p.id);
      if (!p.played || !m || m.min < MIN_MINUTES) continue;
      const a = lineOf(p.stats);
      for (const s of SLIP_STATS) if (Number.isFinite(m[s])) out.push({ id: p.id, stat: s, mu: Math.round(m[s] * 100) / 100, x: a[s] });
    }
  }
  return out;
}

// Learn the lean, spread and shape of misses for each stat from all records.
export function learn(records) {
  const out = {};
  for (const s of SLIP_STATS) {
    const rs = records.filter((r) => r.stat === s);
    if (rs.length < 30) { out[s] = null; continue; }
    const bias = rs.reduce((t, r) => t + r.x, 0) / rs.reduce((t, r) => t + r.mu, 0);
    const k = rs.reduce((t, r) => t + (r.x - bias * r.mu) ** 2 / Math.max(r.mu, 1), 0) / rs.length;
    const z = rs.map((r) => (r.x - bias * r.mu) / Math.sqrt(k * Math.max(r.mu, 1))).sort((a, b) => a - b);
    // 101 points of the shape (every percent), enough for the phone to work out any line's chance
    const shape = Array.from({ length: 101 }, (_, i) => Math.round(z[Math.min(z.length - 1, Math.floor((i / 100) * (z.length - 1)))] * 1000) / 1000);
    out[s] = { n: rs.length, bias: Math.round(bias * 10000) / 10000, k: Math.round(k * 1000) / 1000, shape };
  }
  return out;
}

// Bring the record up to date (new finished games only) and re-learn. Returns { calibration, added }.
//   games: saved finished games; snapshots: saved pre-game projections; context for projecting: { prior, positions }.
export function updateCalibration(dataDir, season, games, snapshots, { prior = {}, positions = {}, lines = {} } = {}) {
  const file = path.join(dataDir, 'calibration', `${season}-results.json`);
  const store = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const bySnapshot = new Map(snapshots.map((s) => [s.id, s]));
  const sorted = [...games].sort((a, b) => a.start.localeCompare(b.start));
  let added = 0;
  for (const g of sorted) {
    if (store[g.id]) continue;
    const prev = sorted.filter((x) => x.start < g.start);
    const home = g.teams.find((t) => t.homeAway === 'home');
    const away = g.teams.find((t) => t.homeAway === 'away');
    if (!prev.some((x) => x.teams.some((t) => t.id === home.id)) || !prev.some((x) => x.teams.some((t) => t.id === away.id))) continue;
    const snap = bySnapshot.get(g.id);
    // projected from only the earlier games; players who had been playing but missed it count as ruled out
    const replay = () => {
      const injuries = {};
      for (const side of [home, away]) {
        const now = new Set(side.players.filter((p) => p.played).map((p) => p.id));
        injuries[side.id] = {};
        for (const x of prev) for (const t of x.teams) if (t.id === side.id) for (const p of t.players) if (p.played && !now.has(p.id)) injuries[side.id][p.id] = 'Out';
      }
      return projectGame(prev, { homeId: home.id, awayId: away.id, start: g.start }, { extras: { line: lines[g.id] ?? null, injuries }, prior, positions });
    };
    let projection;
    let source;
    if (snap) {
      // the real pre-game projection (saved before tip-off with that day's injury report)
      const side = (id) => ({ teamId: id, players: Object.entries(snap.teams[id]?.players ?? {}).map(([pid, p]) => ({ id: pid, min: p.min ?? 99, ...p.claude })) });
      projection = { home: side(home.id), away: side(away.id) };
      source = 'real';
    } else {
      projection = replay();
      source = 'replay';
    }
    const records = gameRecords(g, projection);
    // Snapshots saved before 20 Nov 2026 have no 3-pointers: take those from a replay of the game.
    if (!records.some((r) => r.stat === 'tpm')) records.push(...gameRecords(g, replay()).filter((r) => r.stat === 'tpm'));
    store[g.id] = { start: g.start, source, records };
    added++;
  }
  if (added) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(store) + '\n');
  }
  const records = Object.values(store).flatMap((e) => e.records);
  return { calibration: { ...learn(records), games: Object.keys(store).length }, overRates: overRates(records), added };
}

// How far each player falls short of Claude's projection when he goes under it (11 Dec 2026, Nate: "Can you
// break it down per player… sort them into teams… add this to the app"). From the real pre-game projections in
// the calibration store (players projected 15+ min who played), PTS/REB/AST: [times under, average short
// rounded up, most short rounded up]; players with 5+ games, under their current team. `min` = average
// projected minutes (from the saved snapshots).
export const SHORT_MIN_GAMES = 5;
export function shortfalls(store, snapshots, teams) {
  const teamOf = new Map();
  for (const t of teams) for (const p of t.players ?? []) teamOf.set(p.id, { team: t.id, name: p.name });
  const snaps = new Map(snapshots.map((s) => [s.id, s]));
  const by = new Map();
  for (const [gid, g] of Object.entries(store)) {
    if (g.source !== 'real') continue;
    const mins = {};
    const names = {};
    for (const t of Object.values(snaps.get(gid)?.teams ?? {})) for (const [id, p] of Object.entries(t.players ?? {})) { mins[id] = p.min; names[id] = p.name; }
    for (const r of g.records) {
      if (!['pts', 'reb', 'ast'].includes(r.stat)) continue;
      const p = by.get(r.id) ?? { id: r.id, name: names[r.id], games: new Set(), mins: [], s: {} };
      by.set(r.id, p);
      p.games.add(gid);
      const min = r.min ?? mins[r.id];
      if (r.stat === 'pts' && min != null) p.mins.push(min);
      const s = (p.s[r.stat] ??= { u: 0, sum: 0, max: 0, o: 0, osum: 0 });
      const d = r.mu - r.x;
      if (d > 0) { s.u++; s.sum += d; s.max = Math.max(s.max, d); }
      if (d < 0) { s.o++; s.osum -= d; }
    }
  }
  return [...by.values()].filter((p) => p.games.size >= SHORT_MIN_GAMES).map((p) => ({
    id: p.id,
    name: teamOf.get(p.id)?.name ?? p.name ?? p.id,
    team: teamOf.get(p.id)?.team ?? null,
    g: p.games.size,
    min: p.mins.length ? Math.round(p.mins.reduce((a, b) => a + b, 0) / p.mins.length) : null,
    ...Object.fromEntries(['pts', 'reb', 'ast'].map((k) => {
      const s = p.s[k] ?? { u: 0, sum: 0, max: 0, o: 0, osum: 0 };
      // [times under, average short (rounded up), most short (rounded up), times over, average over (rounded up)]
      return [k, [s.u, s.u ? Math.ceil(s.sum / s.u - 1e-9) : 0, Math.max(0, Math.ceil(s.max - 1e-9)), s.o, s.o ? Math.ceil(s.osum / s.o - 1e-9) : 0]];
    })),
  }));
}
