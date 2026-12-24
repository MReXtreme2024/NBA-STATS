import test from 'node:test';
import assert from 'node:assert/strict';
import { matchingGames, playerSpot, restGroup, spotText, teamSpot } from '../docs/spot.js';

const games = [
  { i: 0, home: true, rest: null }, { i: 1, home: true, rest: 0 }, { i: 2, home: false, rest: 0 },
  { i: 3, home: true, rest: 1 }, { i: 4, home: true, rest: 0 }, { i: 5, home: true, rest: 5 }, { i: 6, home: true, rest: 0 },
];
const row = (i, p, r, a) => [i, 1, 30, p, r, a, 0];

test('only games with the same home/away and the same rest are used', () => {
  assert.deepEqual(matchingGames(games, { home: true, rest: 0 }).map((x) => x.i), [1, 4, 6]);
  assert.deepEqual(matchingGames(games, { home: false, rest: 0 }).map((x) => x.i), [2]);
  assert.deepEqual(matchingGames(games, { home: true, rest: 3 }).map((x) => x.i), [5]);
  assert.deepEqual(matchingGames(games, { home: true, rest: null }), []);
});
test('rest groups and labels', () => {
  assert.deepEqual([null, 0, 1, 2, 3, 9].map(restGroup), [null, 0, 1, 2, 3, 3]);
  assert.equal(spotText({ home: true, rest: 0 }), 'Home · back-to-back');
  assert.equal(spotText({ home: false, rest: 3 }), 'Away · 3+ days rest');
});
test('player average skips games he missed and drops decimals', () => {
  const m = matchingGames(games, { home: true, rest: 0 });
  const s = playerSpot([row(0, 50, 9, 9), row(1, 20, 5, 4), row(3, 40, 9, 9), row(6, 25, 6, 4)], m);
  assert.equal(s.n, 2);
  assert.deepEqual(s.avg, [22, 5, 4]);
  assert.equal(playerSpot([row(0, 50, 9, 9)], m).avg, null);
  assert.equal(playerSpot(undefined, m).n, 0);
});
test('team average adds every player and divides by the matching games', () => {
  const m = matchingGames(games, { home: true, rest: 0 });
  const s = teamSpot({ a: { log: [row(1, 60, 20, 10), row(4, 70, 20, 12), row(6, 50, 21, 11)] }, b: { log: [row(1, 50, 20, 10), row(2, 99, 9, 9), row(4, 41, 21, 12)] } }, m);
  assert.deepEqual(s, { n: 3, avg: [90, 34, 18] });
});
