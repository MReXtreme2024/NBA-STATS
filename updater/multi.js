// The day's $2+ multi on the 90% signals page (28 Dec 2026, Nate: "a $2+ multi at the bottom you can combine all
// three stats and if your confident enough you can move them up one ladder"). Every leg is a starter with a 90%
// signal that Sportsbet prices, either at the signal's own number or one ladder step higher when Claude's projection
// is at least MULTI.upFrom times that step. Of every way to reach MULTI.target, the one with the best chance (Claude's
// chances multiplied) is picked: one player per game when that's possible (so Sportsbet multiplies the prices in
// full), otherwise one leg per player. Each day's multi is saved once and never changed (data/signal-multi).
import fs from 'node:fs';
import path from 'node:path';
import { chanceOver } from '../docs/slips.js';
import { LADDERS } from '../docs/ladders.js';

export const MULTI = { target: 2, maxLegs: 4, upFrom: 1.2 };
const STATS = ['pts', 'reb', 'ast'];
const BUCKETS = 400;

// Every leg a game offers: { game, id, teamId, name, stat, n, up (one step above the signal), price, chance, proj }.
export function multiLegs(g, calibration) {
  const legs = new Map();
  for (const side of [g.claude?.away, g.claude?.home].filter(Boolean)) {
    for (const p of side.players) {
      for (const x of (g.signals ?? []).filter((s) => s.id === p.id)) {
        const cal = (g.cal ?? calibration)?.[x.stat];
        if (!cal?.shape?.length) continue;
        const next = LADDERS[x.stat].find((n) => n > x.mark);
        const add = (n, up) => {
          const price = g.sportsbet?.[p.id]?.[x.stat]?.find((r) => r.n === n)?.price;
          const key = `${p.id} ${x.stat} ${n}`;
          if (!(price > 1) || (legs.has(key) && up)) return; // a number he has a signal for isn't a step up
          legs.set(key, { game: g.id, id: p.id, teamId: side.teamId, name: p.name, stat: x.stat, n, up, price, chance: chanceOver(p[x.stat], n - 0.5, cal), proj: Math.floor(p[x.stat] + 1e-9) });
        };
        add(x.mark, false);
        if (next && p[x.stat] >= next * MULTI.upFrom - 1e-9) add(next, true);
      }
    }
  }
  return [...legs.values()];
}

// The most likely multi paying at least MULTI.target with up to MULTI.maxLegs legs, one per `by` ('game' or 'id'); or null.
function best(legs, by) {
  const goal = Math.log(MULTI.target);
  const groups = new Map();
  for (const l of legs) groups.set(l[by], [...(groups.get(l[by]) ?? []), l]);
  let states = new Map([['0 0', { score: 0, price: 0, legs: [] }]]);
  for (const group of groups.values()) {
    const next = new Map(states);
    for (const s of states.values()) {
      if (s.legs.length >= MULTI.maxLegs) continue;
      for (const l of group) {
        const price = s.price + Math.log(l.price);
        const score = s.score + Math.log(l.chance);
        const bucket = price >= goal - 1e-9 ? BUCKETS : Math.floor((price / goal) * (BUCKETS - 1));
        const key = `${bucket} ${s.legs.length + 1}`;
        if (!next.has(key) || next.get(key).score < score) next.set(key, { score, price, legs: [...s.legs, l] });
      }
    }
    states = next;
  }
  return [...states].filter(([k]) => k.startsWith(`${BUCKETS} `)).map(([, s]) => s).sort((a, b) => b.score - a.score)[0]?.legs ?? null;
}
export const pickMulti = (legs) => best(legs, 'game') ?? best(legs, 'id');

// Nate's own method (28 Dec 2026): players in the 20+ points ladder move up to 25+ and
// those in the 25+ ladder move down to 20+, then a rebound leg (6+ moves
// to 8, 8+ and 10+ stay) or an assist leg (4+ moves to 6, 6+ stays). Each leg is the highest projected player (whole
// number), and players level on that number all go in. Of the rebound and assist legs, the likelier to land is used.
// It has to pay NATE_PAYS (Nate, same day: "it has to be between $2 to $3"): under that, the likeliest other moved legs
// are added one at a time, each a new player; over it, only the likeliest points and second leg are kept first.
export const NATE_PAYS = [2, 3];
export const NATE_STEPS = { pts: { 20: 25, 25: 20 }, reb: { 6: 8, 8: 8, 10: 10 }, ast: { 4: 6, 6: 6 } };
export function nateLegs(g, calibration) {
  const legs = [];
  for (const side of [g.claude?.away, g.claude?.home].filter(Boolean)) {
    for (const p of side.players) {
      for (const stat of STATS) {
        const rungs = g.sportsbet?.[p.id]?.[stat] ?? [];
        const marks = (g.signals ?? []).filter((s) => s.id === p.id && s.stat === stat && rungs.some((r) => r.n === s.mark)).map((s) => s.mark);
        const mark = Math.max(...marks); // the ladder the 90% page lists him in
        const n = NATE_STEPS[stat][mark];
        const price = rungs.find((r) => r.n === n)?.price;
        const cal = (g.cal ?? calibration)?.[stat];
        if (!(price > 1) || !cal?.shape?.length) continue;
        legs.push({ game: g.id, id: p.id, teamId: side.teamId, name: p.name, stat, n, up: n > mark, down: n < mark, price, chance: chanceOver(p[stat], n - 0.5, cal), proj: Math.floor(p[stat] + 1e-9) });
      }
    }
  }
  return legs;
}
export function pickNate(legs) {
  const top = (stat) => {
    const all = legs.filter((l) => l.stat === stat);
    const most = Math.max(...all.map((l) => l.proj));
    return all.filter((l) => l.proj === most);
  };
  const chance = (list) => list.reduce((t, l) => t * l.chance, 1);
  const points = top('pts');
  const [second] = [top('reb'), top('ast')].filter((l) => l.length).sort((a, b) => chance(b) - chance(a));
  if (!points.length || !second) return null;
  const [low, high] = NATE_PAYS;
  const pays = (list) => list.reduce((t, l) => t * l.price, 1);
  const likeliest = (list) => [...list].sort((a, b) => b.chance - a.chance);
  let multi = [...points, ...second];
  if (pays(multi) > high) multi = [likeliest(points)[0], likeliest(second)[0]];
  while (pays(multi) < low) {
    const [next] = likeliest(legs.filter((l) => !multi.some((m) => m.id === l.id) && pays([...multi, l]) <= high));
    if (!next) return null;
    multi.push(next);
  }
  return pays(multi) <= high ? multi : null;
}

// Lock each day's multi (dir/<YYYY-MM-DD>.json) and return { days: { day: { at, backfilled, legs, result } }, record }.
// A day locks in the first run where at least half its games have a lineup and Sportsbet's odds and haven't started
// (normally straight after the morning lineup check). Finished days with no lock are worked out from what was saved
// before each tip-off and marked backfilled.
export function recordSignalMultis(dir, data, now, timeZone, legsOf = multiLegs, pick = pickMulti) {
  fs.mkdirSync(dir, { recursive: true });
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone });
  const byDay = new Map();
  for (const g of [...(data.upcoming?.earlier ?? []), ...(data.upcoming?.games ?? [])]) {
    const day = fmt.format(new Date(g.start));
    byDay.set(day, [...(byDay.get(day) ?? []), g]);
  }
  const days = {};
  const tally = () => ({ n: 0, won: 0 });
  const record = { live: tally(), backfilled: tally() };
  for (const [day, games] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    const file = path.join(dir, `${day}.json`);
    let m = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    if (!m) {
      const priced = games.filter((g) => g.signals && Object.keys(g.sportsbet ?? {}).length);
      const open = priced.filter((g) => new Date(g.start) > now && g.lineup?.confirmed);
      const over = games.every((g) => g.final);
      if (!over && (!open.length || 2 * open.length < games.length)) continue;
      const legs = pick((over ? priced : open).flatMap((g) => legsOf(g, data.calibration)));
      if (!legs) continue;
      m = { at: now.toISOString(), ...(over ? { backfilled: true } : {}), legs };
      fs.writeFileSync(file, JSON.stringify(m) + '\n');
    }
    const byId = new Map(games.map((g) => [g.id, g]));
    const legs = m.legs.map((l) => {
      const final = byId.get(l.game)?.final;
      if (!final) return l;
      const got = final.actual?.[l.id]?.[STATS.indexOf(l.stat)];
      return got === undefined ? { ...l, result: 'void' } : { ...l, got, result: got >= l.n ? 'won' : 'lost' };
    });
    const result = legs.some((l) => l.result === 'lost') ? 'lost' : legs.some((l) => !l.result) ? null
      : legs.every((l) => l.result === 'void') ? 'void' : 'won';
    days[day] = { ...m, legs, result };
    if (result === 'won' || result === 'lost') {
      const r = record[m.backfilled ? 'backfilled' : 'live'];
      r.n++;
      if (result === 'won') r.won++;
    }
  }
  return { days, record };
}
