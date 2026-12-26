import test from 'node:test';
import assert from 'node:assert/strict';
import { teamLeaders } from '../docs/leaders.js';

const games = (n, p, r, a) => Array.from({ length: n }, (_, i) => [i, 1, 30, p, r, a, 0]);
const players = [{ id: 'a', starter: true }, { id: 'b', starter: true }, { id: 'c', starter: true }, { id: 'd', starter: false }];

test('most this season and best average can be different players, and ties name everyone', () => {
  const l = teamLeaders(players, { a: games(10, 20, 8, 3), b: games(8, 24, 10, 4), c: games(10, 20, 5, 1) }, 12);
  assert.deepEqual(l.total, { pts: ['a', 'c'], reb: ['a', 'b'], ast: ['b'] });
  assert.deepEqual(l.avg, { pts: ['b'], reb: ['b'], ast: ['b'] });
});
test('bench players do not count', () => {
  const l = teamLeaders(players, { a: games(10, 20, 8, 3), d: games(10, 40, 20, 20) }, 12);
  assert.deepEqual([l.total.pts, l.avg.pts], [['a'], ['a']]);
});
test('a couple of games is not enough to lead the averages', () => {
  assert.deepEqual(teamLeaders(players, { a: games(10, 20, 10, 3), b: games(2, 50, 20, 20) }, 12).avg.pts, ['a']);
  assert.deepEqual(teamLeaders(players, { a: games(3, 20, 1, 1), b: games(2, 50, 2, 2) }, 3).avg.pts, ['b']);
});
test('no games, no leaders', () => assert.deepEqual(teamLeaders(players, {}, 0), { total: { pts: [], reb: [], ast: [] }, avg: { pts: [], reb: [], ast: [] } }));
