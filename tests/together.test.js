import test from 'node:test';
import assert from 'node:assert/strict';
import { together } from '../docs/together.js';

const five = [...'abcde'];
const row = (i, st, pts, ast = 1) => [i, st, 30, pts, 5, ast];
const players = Object.fromEntries(five.map((id) => [id, { log: [row(0, 1, 10), row(1, 1, 20), row(2, 1, 40)] }]));
players.e = { log: [row(0, 1, 8), row(1, 0, 9), row(2, 1, 6), row(3, 1, 7)] }; // came off the bench in game 1

test('together: only games before tip-off that all five started count', () => {
  const r = together(five, players, [0, 1, 2], ['a b 2;a z 1', 'a b 9', 'a c 3']);
  assert.deepEqual(r.games, [0, 2]);
  assert.deepEqual(r.rows.a.total, [60, 50, 10, 2]);
  assert.deepEqual(r.rows.a.feeds.to.get('b'), { n: 2, games: 2 });
  assert.equal(r.rows.a.feeds.assists, 6); // the assist to a bench player still counts in his total
  assert.deepEqual(together(five, players, [0]).games, [0]);
});

test('together: none without five known starters or a shared start', () => {
  assert.deepEqual(together(five.slice(1), players, [0, 1, 2]).games, []);
  assert.deepEqual(together(['a', 'b', 'c', 'd', 'x'], players, [0, 1, 2]).games, []);
});
