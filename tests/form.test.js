import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { byStat, dayPicks, gameForm, playerForm, recordFormBets } from '../updater/form.js';

const stat = (pts) => ({ minutes: '30', points: String(pts), rebounds: '5', assists: '2' });
const past = (day, pts) => ({ id: day, start: `2026-12-${day}T00:00Z`, teams: [{ id: 'A', players: [{ id: 'p', name: 'Pat', played: true, stats: stat(pts) }] }] });
const games = ['01', '02', '03', '04', '05', '06'].map((d, i) => past(d, i < 1 ? 10 : 20)); // last five 20, all six 18.33
const listed = (extra = {}) => ({
  id: 'g', start: '2026-12-07T00:00Z', awayId: 'A', homeId: 'B', lineup: { confirmed: true }, starterPos: { p: 'PG' },
  props: { p: { pts: { line: 15.5, over: 1.8 } } }, posGives: { home: { n: 9, PG: [[2000, 3], [400, 3], [500, 3]] } },
  claude: { away: { players: [{ id: 'p', name: 'Pat', starter: true, pts: 17, reb: 5, ast: 2 }] }, home: { players: [] } }, ...extra,
});

test('gameForm: last 5, 10 and 20 averages from earlier games only, cut to hundredths', () => {
  const { form, bets } = gameForm(listed(), playerForm([...games, past('08', 50)]));
  assert.deepEqual(form.p.pts, [2000, 1833, 1833]);
  assert.equal(form.p.n, 6);
  assert.deepEqual(form.p.call, [17, 5, 2]); // 0.1 × (20 + 18.33 + 18.33) + 0.7 × 17 = 17.56; no league average yet, so the page adds nothing
  assert.deepEqual(bets.map((b) => [b.id, b.stat, b.line, b.score]), [['p', 'pts', 15.5, 0.375]]); // lowest is the projection, 17
});

test('gameForm: no bet when one average or the projection is under the line, or the matchup is red', () => {
  const h = playerForm(games);
  const bets = (x) => gameForm(listed(x), h).bets.filter((b) => b.clear).length;
  assert.equal(bets({ props: { p: { pts: { line: 18.5, over: 1.8 } } } }), 0);
  assert.equal(bets({ claude: { away: { players: [{ id: 'p', starter: true, pts: 15, reb: 5, ast: 2 }] }, home: { players: [] } } }), 0);
  assert.equal(bets({ posGives: { home: { n: 9, PG: [[1000, 26], [400, 3], [500, 3]] } } }), 0);
  assert.equal(bets({ posGives: { home: { n: 4, PG: [[1000, 26], [400, 3], [500, 3]] } } }), 1); // too few games to call it red
});

test('gameForm: the call uses the opponent against the league average for his position', () => {
  const posGives = { home: { n: 9, PG: [[3000, 1], [400, 3], [500, 3]] }, league: { PG: [2000, 400, 500] } };
  assert.equal(gameForm(listed({ posGives }), playerForm(games)).form.p.call[0], 19); // 0.1 × 56.67 + 0.5 × 17 + 0.2 × 25.5 = 19.26
});

test('gameForm: a line not cleared by all four is kept but marked; an over carries ladder numbers', () => {
  const h = playerForm(games);
  const [u] = gameForm(listed({ props: { p: { pts: { line: 22.5, over: 1.8, under: 1.9 } } } }), h).bets;
  assert.deepEqual([u.clear, u.score, u.price], [false, -1.147, 1.8]); // the lowest of the four is 17
  const cal = { pts: { bias: 1, k: 1, shape: [-2, -1, 0, 1, 2] } };
  const [o] = gameForm(listed({ sportsbet: { p: { pts: [{ n: 12, price: 1.1 }, { n: 15, price: 1.5 }, { n: 16, price: 1.8 }, { n: 20, price: 3 }] } } }), h, cal).bets;
  assert.deepEqual([o.clear, o.safer, o.bigger], [true, { n: 12, price: 1.1 }, { n: 20, price: 3 }]);
});

test('byStat: the clearest bet in each stat, in points, rebounds, assists order', () => {
  const b = (id, stat, gap) => ({ id, stat, gap });
  assert.deepEqual(byStat([b('1', 'ast', 0.1), b('2', 'pts', 0.1), b('1', 'pts', 0.4), b('3', 'ast', -0.2)]).map((x) => [x.id, x.stat]), [['1', 'pts'], ['1', 'ast']]);
});

test('recordFormBets: locks the day before tip-off, never changes it, then settles it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'form-'));
  const run = (g, now) => recordFormBets(dir, { upcoming: { games: g.final ? [] : [g], earlier: g.final ? [g] : [] } }, games, new Date(now), 'Australia/Melbourne');
  assert.equal(Object.keys(run(listed({ lineup: { confirmed: false } }), '2026-12-06T20:00Z').days).length, 0);
  assert.equal(run(listed(), '2026-12-06T21:00Z').days['2026-12-07'].picks[0].line, 15.5);
  const moved = listed({ props: { p: { pts: { line: 12.5, over: 1.5 } } }, final: { actual: { p: [16, 5, 2] } } });
  const r = run(moved, '2026-12-07T05:00Z');
  assert.deepEqual([r.days['2026-12-07'].picks[0].line, r.days['2026-12-07'].picks[0].result], [15.5, 'won']);
  assert.deepEqual(r.record.best.main, { n: 1, won: 1, back: 180 });
  fs.rmSync(dir, { recursive: true });
});

test('gold is the projection clearly over the line, whatever his averages say (2 Jan 2027)', () => {
  const h = playerForm(games);
  const at = (pts) => gameForm(listed({ claude: { away: { players: [{ id: 'p', starter: true, pts, reb: 5, ast: 2 }] }, home: { players: [] } }, props: { p: { pts: { line: 20.5, over: 1.8 } } } }), h).bets[0];
  assert.deepEqual([at(21.8).clear, at(21.9).clear], [false, true]); // 1.3 over the root of 21 = 0.284, 1.4 = 0.306
  assert.ok(at(21.9).score < 0); // his averages are under the line
});

test('dayPicks: the best bet keeps its own rule, the backups are the biggest gaps', () => {
  const b = (id, score, gap) => ({ id, score, gap });
  assert.deepEqual(dayPicks([b('a', 0.2, 0.2), b('b', 0.1, 0.6), b('c', -0.5, 0.7), b('a', -1, 0.9), b('d', -1, 0.1)]).map((x) => x.id), ['a', 'c', 'b']);
  assert.deepEqual(dayPicks([b('b', -0.1, 0.2), b('c', -0.5, 0.3)]).map((x) => x.id), ['c', 'b']);
});
