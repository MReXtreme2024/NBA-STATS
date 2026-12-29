// Minute by minute (10 Dec 2026, Nate: "look at the minute by minute of every game… learn when players do
// everything… then use this information for your projections"). From ESPN's play-by-play: who was on court when
// (stints), every basket, rebound, assist, turnover, foul, steal and block with its time, and the score.
// What the projections use: garbage time (4th quarter with a 20+ point margin, or the last 6 minutes with 15+) is
// taken out of each player's minutes, scaled back up to a full game (`cleanMin`), so his playing-time estimate
// isn't dragged down by blowouts where starters sat or pushed up by mop-up minutes. Tested on 2024-25, 2025-26 and
// 2026-27 (confirmed-lineup test): minutes misses −6 to −10%, PTS/REB/AST misses down in nearly every half-season.
//   node updater/pbp.js [season]   add cleanMin, fives and feeds to saved games that don't have them (uses history/<season>/pbp
//                                  timelines where downloaded, otherwise fetches each game's summary)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const periodSeconds = (n) => (n <= 4 ? 720 : 300);
const offset = (n) => (n <= 4 ? (n - 1) * 720 : 2880 + (n - 5) * 300);
const clockSeconds = (text) => { const t = String(text ?? '0'); if (!t.includes(':')) return Number(t) || 0; const [m, s] = t.split(':').map(Number); return (m || 0) * 60 + (s || 0); };
const isSub = (p) => /Substitution/i.test(p.type?.text ?? '');

// summary -> { home, teams, end (seconds incl. overtime), scores [[t, home, away]], stints [[playerId, teamId, from, to]],
//   ev [[t, playerId, kind, value]] } (kinds: p points, 2a/3a/ft shot (value 1 = made), or/dr rebound, a assist,
//   to turnover, f foul, st steal, bk block), or null without play-by-play.
export function timeline(summary) {
  const plays = summary.plays ?? [];
  if (!plays.length) return null;
  const teamOf = new Map(); const starters = {};
  for (const side of summary.boxscore.players) {
    starters[side.team.id] = [];
    for (const a of side.statistics[0].athletes) { teamOf.set(a.athlete.id, side.team.id); if (a.starter) starters[side.team.id].push(a.athlete.id); }
  }
  const teams = Object.keys(starters);
  const comp = summary.header.competitions[0];
  const homeId = comp.competitors.find((c) => c.homeAway === 'home').team.id;
  const byPeriod = new Map();
  for (const p of plays) { const n = p.period?.number ?? 1; if (!byPeriod.has(n)) byPeriod.set(n, []); byPeriod.get(n).push(p); }
  for (const [n, list] of byPeriod) {
    const ordered = [];
    for (let i = 0; i < list.length;) { let j = i; while (j < list.length && list[j].clock?.displayValue === list[i].clock?.displayValue) j++; const g = list.slice(i, j); ordered.push(...g.filter((p) => !isSub(p)), ...g.filter(isSub)); i = j; }
    byPeriod.set(n, ordered);
  }
  const stints = []; const open = new Map(); // pid -> start t
  const ev = []; const scores = [[0, 0, 0]];
  let five = Object.fromEntries(teams.map((t) => [t, [...starters[t]]]));
  const setFive = (t, next, now) => {
    for (const id of five[t]) if (!next.includes(id)) { stints.push([id, t, open.get(id), now]); open.delete(id); }
    for (const id of next) if (!open.has(id)) open.set(id, now);
    five[t] = next;
  };
  for (const t of teams) for (const id of five[t]) open.set(id, 0);
  let lastH = 0, lastA = 0;
  for (const [n, list] of [...byPeriod].sort((a, b) => a[0] - b[0])) {
    const base = offset(n);
    if (n > 1) {
      const seen = Object.fromEntries(teams.map((t) => [t, []])); const entered = new Set();
      for (const p of list) {
        const ids = (p.participants ?? []).map((x) => x.athlete?.id).filter(Boolean);
        ids.forEach((id, i) => { const t = teamOf.get(id); if (!t) return; if (isSub(p) && i === 0) { entered.add(id); return; } if (!entered.has(id) && !seen[t].includes(id)) seen[t].push(id); });
      }
      for (const t of teams) {
        const st = seen[t].slice(0, 5);
        for (const id of five[t]) if (st.length < 5 && !st.includes(id) && !entered.has(id)) st.push(id);
        setFive(t, st, base);
      }
    }
    for (const p of list) {
      const t = base + periodSeconds(n) - clockSeconds(p.clock?.displayValue);
      const who = (p.participants ?? []).map((x) => x.athlete?.id);
      const type = p.type?.text ?? '';
      const h = Number(p.homeScore ?? lastH), a = Number(p.awayScore ?? lastA);
      if (h !== lastH || a !== lastA) { scores.push([t, h, a]); lastH = h; lastA = a; }
      if (isSub(p)) {
        const [inId, outId] = who; const tm = teamOf.get(inId) ?? teamOf.get(outId);
        if (tm && five[tm].includes(outId) && !five[tm].includes(inId)) setFive(tm, five[tm].map((id) => (id === outId ? inId : id)), t);
        continue;
      }
      if (p.shootingPlay && who[0]) {
        const ft = /Free Throw/i.test(type);
        ev.push([t, who[0], ft ? 'ft' : p.pointsAttempted === 3 || /three point/i.test(p.text ?? '') ? '3a' : '2a', p.scoringPlay ? 1 : 0]);
      }
      if (p.scoringPlay && p.scoreValue > 0 && who[0]) {
        ev.push([t, who[0], 'p', p.scoreValue]);
        if (/assists?\)/i.test(p.text ?? '') && who[1]) ev.push([t, who[1], 'a', 1]);
      } else if (/rebound/i.test(type) && who[0] && teamOf.has(who[0])) ev.push([t, who[0], /offensive/i.test(type) ? 'or' : 'dr', 1]);
      if (/turnover|traveling|offensive charge|kicked ball/i.test(type) && who[0] && teamOf.has(who[0])) ev.push([t, who[0], 'to', 1]);
      if (/foul/i.test(type) && !/turnover/i.test(type) && who[0] && teamOf.has(who[0])) ev.push([t, who[0], 'f', 1]);
      if (/steal/i.test(p.text ?? '') && who[1]) ev.push([t, who[1], 'st', 1]);
      if (/block/i.test(p.text ?? '') && who[1] && p.shootingPlay) ev.push([t, who[1], 'bk', 1]);
    }
    const end = base + periodSeconds(n);
    if (n === Math.max(...byPeriod.keys())) for (const t of teams) setFive(t, [], end);
  }
  return { home: homeId, teams, end: offset(Math.max(...byPeriod.keys())) + periodSeconds(Math.max(...byPeriod.keys())), scores, stints, ev };
}

// Garbage-time stretches of a game: [[from, to]] in seconds from tip-off.
export function garbageTime(T) {
  const segs = [];
  const s = T.scores;
  for (let i = 0; i < s.length; i++) {
    const t0 = s[i][0];
    const t1 = i + 1 < s.length ? s[i + 1][0] : T.end;
    const m = Math.abs(s[i][1] - s[i][2]);
    if (t0 >= 2880 || t1 <= 2160) continue;
    const a = Math.max(t0, 2160);
    const b = Math.min(t1, 2880);
    if (m >= 20) segs.push([a, b]);
    else if (m >= 15 && b > 2520) segs.push([Math.max(a, 2520), b]);
  }
  return segs;
}

// { playerId: minutes outside garbage time, scaled to the whole game } for games that had garbage time;
// {} otherwise. boxMinutes: { playerId: minutes } from the box score; a player whose play-by-play minutes are more
// than 3 off them is left out (the box score's minutes are used for him).
export function cleanMinutes(T, boxMinutes) {
  if (!T) return {};
  const G = garbageTime(T);
  const gSecs = G.reduce((t, [a, b]) => t + b - a, 0);
  if (!gSecs) return {};
  const secs = {};
  const gs = {};
  for (const [pid, , a, b] of T.stints) {
    secs[pid] = (secs[pid] ?? 0) + b - a;
    gs[pid] = (gs[pid] ?? 0) + G.reduce((t, [x, y]) => t + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0);
  }
  const f = T.end / (T.end - gSecs);
  const out = {};
  for (const [pid, s] of Object.entries(secs)) {
    if (boxMinutes[pid] === undefined || Math.abs(s / 60 - boxMinutes[pid]) >= 3) continue;
    out[pid] = Math.round(((s - gs[pid]) / 60) * f * 10) / 10;
  }
  return out;
}

// Adds cleanMin to a saved game's played lines (only where it differs from the box score's minutes story).
export function addCleanMinutes(game, T) {
  const box = {};
  for (const t of game.teams) for (const p of t.players) if (p.played) box[p.id] = Number(p.stats.minutes) || 0;
  const clean = cleanMinutes(T, box);
  for (const t of game.teams) for (const p of t.players) {
    if (p.played && clean[p.id] !== undefined) p.cleanMin = clean[p.id];
    else delete p.cleanMin;
  }
  return game;
}

// Each team's five-man groups and how long each played ("id id id id id seconds;…"), saved on the game's teams as
// `fives` ('' without play-by-play) for updater/cover.js.
export function addFives(game, T) {
  for (const t of game.teams) {
    const stints = (T?.stints ?? []).filter(([, tm, a, b]) => tm === t.id && b > a);
    const times = [...new Set(stints.flatMap(([, , a, b]) => [a, b]))].sort((a, b) => a - b);
    const secs = new Map();
    times.slice(1).forEach((to, i) => {
      const on = [...new Set(stints.filter(([, , a, b]) => a <= times[i] && b >= to).map(([id]) => id))].sort();
      if (on.length === 5) secs.set(on.join(' '), (secs.get(on.join(' ')) ?? 0) + to - times[i]);
    });
    t.fives = [...secs].map(([ids, n]) => `${ids} ${Math.round(n)}`).join(';');
  }
  return game;
}

// Who assisted who in each team ("passer scorer assists;…"), saved on the game's teams as `feeds` ('' without
// play-by-play) for docs/feeds.js. In a timeline an assist comes straight after the basket it set up.
export function addFeeds(game, T) {
  const teamOf = new Map(game.teams.flatMap((t) => t.players.map((p) => [p.id, t])));
  const count = new Map(game.teams.map((t) => [t, new Map()]));
  (T?.ev ?? []).forEach(([, id, kind], i, ev) => {
    const basket = ev[i - 1];
    const t = teamOf.get(id);
    if (kind !== 'a' || basket?.[2] !== 'p' || !t || teamOf.get(basket[1]) !== t) return;
    const k = `${id} ${basket[1]}`;
    count.get(t).set(k, (count.get(t).get(k) ?? 0) + 1);
  });
  for (const t of game.teams) t.feeds = [...count.get(t)].map(([k, n]) => `${k} ${n}`).join(';');
  return game;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function backfill(season) {
  const { getSummary } = await import('./espn.js');
  const dirs = [path.join(ROOT, 'data', 'games', season), path.join(ROOT, 'history', season)].filter((d) => fs.existsSync(d));
  for (const dir of dirs) {
    let done = 0;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      const file = path.join(dir, f);
      const game = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (game.cleanChecked && game.teams.every((t) => t.fives !== undefined && t.feeds !== undefined)) continue;
      const saved = path.join(ROOT, 'history', 'pbp', season, f);
      let T = fs.existsSync(saved) ? JSON.parse(fs.readFileSync(saved, 'utf8')) : null;
      if (T?.missing) T = null;
      if (!T && !fs.existsSync(saved)) T = timeline(await getSummary(game.id));
      addCleanMinutes(game, T);
      addFives(game, T);
      addFeeds(game, T);
      game.cleanChecked = true;
      fs.writeFileSync(file, dir.includes(`${path.sep}data${path.sep}`) ? JSON.stringify(game, null, 2) + '\n' : JSON.stringify(game));
      done++;
    }
    console.log(`${dir}: clean minutes, five-man groups and assist pairs added to ${done} games`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  backfill(process.argv[2] ?? config.season);
}
