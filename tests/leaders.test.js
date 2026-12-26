import test from 'node:test';
import assert from 'node:assert/strict';
import { teamLeaders } from '../docs/leaders.js';

const games = (n, p, r, a) => Array.from({ length: n }, (_, i) => [i, 1, 30, p, r, a, 0]);
const players = [{ id: 'a', pts: 19.4, reb: 12, ast: 3 }, { id: 'b', pts: 19.6, reb: 5, ast: 7 }, { id: 'c', pts: 8, reb: 12, ast: 1 }];

test('projected and average leaders can be different players, and ties all count', () => {
  const l = teamLeaders(players, { a: games(10, 25, 10, 3), b: games(8, 20, 4, 8), c: games(10, 25, 9, 1) }, 12);
  assert.deepEqual(l.proj, { pts: ['b'], reb: ['a', 'c'], ast: ['b'] });
  assert.deepEqual(l.avg, { pts: ['a', 'c'], reb: ['a'], ast: ['b'] });
});
test('a couple of games is not enough to lead the averages', () => {
  const logs = { a: games(10, 20, 10, 3), b: games(2, 50, 20, 20) };
  assert.deepEqual(teamLeaders(players, logs, 12).avg.pts, ['a']);
  assert.deepEqual(teamLeaders(players, { a: games(3, 20, 1, 1), b: games(2, 50, 2, 2) }, 3).avg.pts, ['b']);
});
test('no games, no average leader', () => assert.deepEqual(teamLeaders(players, {}, 0).avg, { pts: [], reb: [], ast: [] }));
