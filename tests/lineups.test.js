import test from 'node:test';
import assert from 'node:assert/strict';
import { resultsDue, RESULT_AFTER_MS } from '../updater/lineups.js';

test('same-day results: 3 hours after tip-off, again every 20 minutes, until 8 hours', () => {
  const start = '2026-12-08T00:00:00Z';
  const t0 = Date.parse(start);
  const games = [{ id: 'a', start }, { id: 'b', start }];
  const saved = (id) => id === 'b';
  assert.deepEqual(resultsDue(games, t0, saved, {}), [{ id: 'a', due: t0 + RESULT_AFTER_MS }]);
  const tried = new Date(t0 + RESULT_AFTER_MS).toISOString();
  assert.equal(resultsDue(games, t0 + RESULT_AFTER_MS, saved, { a: tried })[0].due, t0 + RESULT_AFTER_MS + 20 * 60000);
  assert.deepEqual(resultsDue(games, t0 + 8 * 3600000, saved, {}), []); // given up
  assert.deepEqual(resultsDue(games, t0, () => true, {}), []); // all saved
});
