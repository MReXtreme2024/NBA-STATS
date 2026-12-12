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

test('lineups are first read an hour before the day\'s first game (11 Dec 2026)', async () => {
  const { firstCheck, LEAD_MS } = await import('../updater/lineups.js');
  const games = [{ start: '2026-12-11T00:00Z' }, { start: '2026-12-11T03:30Z' }, { start: '2026-12-10T03:00Z' }];
  assert.equal(LEAD_MS, 60 * 60000);
  assert.equal(firstCheck(games, '2026-12-10'), Date.parse('2026-12-11T00:00Z') - LEAD_MS); // yesterday's game ignored
  assert.equal(firstCheck(games, '2026-12-12'), null);
  // Nate's own time for that Melbourne day (12 Dec 2026): 11 Dec 00:00Z = 11:00am Melbourne on 11 Dec.
  assert.equal(firstCheck(games, '2026-12-10', { '2026-12-11': '10:45' }), Date.parse('2026-12-10T23:45Z'));
  assert.equal(firstCheck(games, '2026-12-10', { '2026-12-12': '10:45' }), Date.parse('2026-12-11T00:00Z') - LEAD_MS);
});

test('expected lineups count (11 Dec 2026)', async () => {
  const { lineupState } = await import('../updater/lineups.js');
  const a = { at: 'x', away: { status: 'expected', starters: [1, 2], out: [3] }, home: { status: 'confirmed', starters: [4], out: [] } };
  assert.deepEqual(lineupState(a).status, { away: 'expected', home: 'confirmed' });
  assert.equal(lineupState(a).allConfirmed, false);
  // Files saved before 11 Dec 2026: always confirmed.
  assert.equal(lineupState({ confirmed: true, confirmedAt: 't', away: {}, home: {} }).allConfirmed, true);
  assert.equal(lineupState(null), null);
});
