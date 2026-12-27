import test from 'node:test';
import assert from 'node:assert/strict';
import { SIGNALS, signalsFor } from '../docs/signals.js';

const games = (n, hits, on, off = {}) => Array.from({ length: n }, (_, i) => ({ min: 34, pts: 0, reb: 0, ast: 0, ...(i < hits ? on : off) }));
const marks = (p, h, s) => signalsFor({ pts: 0, reb: 0, ast: 0, ...p }, h).filter((x) => x.stat === s).map((x) => x.mark);

test('a signal needs both the projection and the form', () => {
  assert.deepEqual(marks({ pts: 33 }, games(20, 16, { pts: 25 }), 'pts'), [25, 20, 15, 10, 5]);
  assert.deepEqual(marks({ pts: 32.9 }, games(20, 16, { pts: 25 }), 'pts'), [20, 15, 10, 5]);
  assert.deepEqual(marks({ pts: 33 }, games(20, 15, { pts: 25 }, { pts: 5 }), 'pts'), [20, 15, 10, 5]);
  assert.deepEqual(marks({ reb: 11 }, games(20, 19, { reb: 10 }), 'reb'), [10, 6, 4]);
  assert.deepEqual(marks({ reb: 11 }, games(20, 18, { reb: 10 }), 'reb'), [6, 4]);
});

test('only the last 20 games count, with 8+ games and 15+ minutes a game', () => {
  const h = [...games(10, 0, {}), ...games(20, 20, { ast: 9 })];
  assert.deepEqual(signalsFor({ pts: 0, reb: 0, ast: 9 }, h).map((x) => [x.mark, x.hits, x.of]), [[6, 20, 20], [4, 20, 20], [2, 20, 20]]);
  assert.deepEqual(marks({ ast: 9 }, games(7, 7, { ast: 9 }), 'ast'), []);
  assert.deepEqual(marks({ ast: 9 }, games(10, 10, { ast: 9, min: 14 }), 'ast'), []);
});

test("marks without a 90% rule never list anyone", () => {
  assert.deepEqual(SIGNALS.filter((r) => r.none).map((r) => r.stat + r.mark), ['pts30', 'ast10', 'ast8']);
  const all = signalsFor({ pts: 50, reb: 20, ast: 20 }, games(20, 20, { pts: 50, reb: 20, ast: 20 }));
  assert.equal(all.length, 12);
});
