import test from 'node:test';
import assert from 'node:assert/strict';
import { together } from '../docs/together.js';

const five = [...'abcde'];
const row = (i, st, pts, ast = 1) => [i, st, 30, pts, 5, ast];
const players = Object.fromEntries(five.map((id) => [id, { log: [row(0, 1, 10), row(1, 1, 20), row(2, 1, 40)] }]));
players.e = { log: [row(0, 1, 8), row(1, 0, 9), row(2, 1, 6), row(3, 1, 7)] }; // came off the bench in game 1

test('together: only games before tip-off that all five started count', () => {
  const r = together(five, players, [0, 1, 2]);
  assert.deepEqual(r.games, [0, 2]);
  assert.deepEqual(r.rows.a.total, [60, 50, 10, 2]);
  assert.deepEqual(together(five, players, [0]).games, [0]);
});

test('together: only games with everyone in the same position as tonight', () => {
  const tonight = { a: 'PG', b: 'SG', c: 'SF', d: 'PF', e: 'C' };
  const swapped = { ...tonight, c: 'PF', d: 'SF' };
  const r = together(five, players, [0, 1, 2], (i) => (i === 2 ? swapped : tonight), tonight);
  assert.deepEqual(r.games, [0]);
  assert.equal(r.moved, 1);
  assert.deepEqual(r.rows.a.total, [30, 10, 5, 1]);
  assert.deepEqual(together(five, players, [0, 1, 2], () => swapped, tonight).games, []);
});

test('together: none without five known starters or a shared start', () => {
  assert.deepEqual(together(five.slice(1), players, [0, 1, 2]).games, []);
  assert.deepEqual(together(['a', 'b', 'c', 'd', 'x'], players, [0, 1, 2]).games, []);
});
