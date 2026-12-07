import test from 'node:test';
import assert from 'node:assert/strict';
import { bestBets, settle } from '../docs/bets.js';
import { summariseLadders } from '../updater/odds.js';

// A simple calibration: with a projection of 20, 15+ is about 78% likely, 18+ about 64%.
const cal = { pts: { bias: 1, k: 1, shape: [-3, -1, 0, 1, 3] } };

test('ladder rungs: best price, its bookmaker and how many bookmakers offer each rung', () => {
  const ev = { bookmakers: [
    { title: 'A', markets: [{ key: 'player_points_alternate', outcomes: [{ name: 'Over', description: 'Joe Bloggs', point: 19.5, price: 1.5 }, { name: 'Over', description: 'Joe Bloggs', point: 24.5, price: 3 }] }] },
    { title: 'B', markets: [{ key: 'player_points_alternate', outcomes: [{ name: 'Over', description: 'Joe Bloggs Jr.', point: 19.5, price: 1.6 }] }] },
  ] };
  assert.deepEqual(summariseLadders(ev, [{ id: '1', name: 'Joe Bloggs' }]), { 1: { pts: [{ n: 20, price: 1.6, book: 'B', books: 2 }, { n: 25, price: 3, book: 'A', books: 1 }] } });
});

test('best bets: best-value rung per player and stat, needs 2+ bookmakers and 5%+ value', () => {
  const players = [{ id: '1', name: 'Joe', min: 30, pts: 20 }, { id: '2', name: 'Sam', min: 10, pts: 20 }];
  const ladders = {
    1: { pts: [{ n: 15, price: 1.2, book: 'A', books: 3 }, { n: 18, price: 1.7, book: 'B', books: 2 }, { n: 19, price: 3, book: 'C', books: 1 }] },
    2: { pts: [{ n: 15, price: 1.5, book: 'A', books: 3 }] },
  };
  const bets = bestBets(players, ladders, cal);
  assert.equal(bets.length, 1);
  assert.equal(bets[0].n, 18); // 19+ has the bigger price but only one bookmaker; Sam is under 15 minutes
  assert.ok(bets[0].value > 0.05);
  assert.deepEqual(bestBets(players, { 1: { pts: [{ n: 15, price: 1.02, book: 'A', books: 3 }] } }, cal), []); // 2% value: not enough
});

test('settling a bet', () => {
  assert.equal(settle({ n: 20 }, 20), 'W');
  assert.equal(settle({ n: 20 }, 19), 'L');
  assert.equal(settle({ n: 20 }, null), 'V');
});
