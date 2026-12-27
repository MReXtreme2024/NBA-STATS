import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { multiLegs, pickMulti, recordSignalMultis } from '../updater/multi.js';

const cal = JSON.parse(fs.readFileSync(new URL('../docs/data/app-data.json', import.meta.url))).calibration;
const game = (id, pts, extra = {}) => ({
  id, start: '2026-12-28T00:00Z', homeId: '1', awayId: '2', lineup: { confirmed: true },
  claude: { home: { teamId: '1', players: [{ id: `p${id}`, name: 'A', pts, reb: 1, ast: 1 }] }, away: { teamId: '2', players: [] } },
  signals: [{ id: `p${id}`, stat: 'pts', mark: 25 }],
  sportsbet: { [`p${id}`]: { pts: [{ n: 25, price: 1.15 }, { n: 30, price: 1.45 }, { n: 35, price: 2.4 }] } }, ...extra,
});

test('a leg moves up one step only when the projection is 1.2 times that step', () => {
  assert.deepEqual(multiLegs(game('1', 37), cal).map((l) => [l.n, l.up]), [[25, false], [30, true]]);
  assert.deepEqual(multiLegs(game('1', 35.9), cal).map((l) => l.n), [25]);
  assert.deepEqual(multiLegs(game('1', 37, { sportsbet: {} }), cal), []);
});

test('pickMulti: pays the target, at most four legs, the most likely way, one per game when possible', () => {
  const leg = (g, id, price, chance) => ({ game: g, id, price, chance });
  const legs = [leg('g1', 'a', 1.5, 0.7), leg('g1', 'b', 1.5, 0.9), leg('g2', 'c', 1.4, 0.75), leg('g3', 'd', 1.4, 0.8)];
  assert.deepEqual(pickMulti(legs).map((l) => l.id), ['b', 'd']);
  assert.deepEqual(pickMulti(legs.slice(0, 2)).map((l) => l.id), ['a', 'b']); // one game: two players
  assert.equal(pickMulti([1, 2, 3, 4, 5].map((i) => leg(`g${i}`, `p${i}`, 1.05, 0.95))), null);
});

test('recordSignalMultis: locks before tip-off, never changes, then settles', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'multi-'));
  const run = (games, now) => recordSignalMultis(dir, { calibration: cal, upcoming: { games, earlier: [] } }, new Date(now), 'Australia/Melbourne');
  const before = '2026-12-27T22:00Z';
  const waiting = [game('1', 37), game('2', 37, { sportsbet: undefined }), game('3', 37, { sportsbet: undefined })];
  assert.deepEqual(run(waiting, before).days, {}); // fewer than half the games ready
  const locked = run([game('1', 37), game('2', 37)], before).days['2026-12-28'];
  assert.deepEqual(locked.legs.map((l) => l.n), [30, 30]);
  assert.equal(locked.result, null);
  const final = (id, v) => ({ final: { actual: v === null ? {} : { [`p${id}`]: [v, 0, 0] } } });
  const won = run([game('1', 20, final('1', 31)), game('2', 20, final('2', null))], '2026-12-28T05:00Z');
  assert.deepEqual(won.days['2026-12-28'].legs.map((l) => l.result), ['won', 'void']);
  assert.equal(won.days['2026-12-28'].at, locked.at);
  assert.deepEqual(won.record, { live: { n: 1, won: 1 }, backfilled: { n: 0, won: 0 } });
  assert.equal(run([game('1', 37, final('1', 29)), game('2', 37)], '2026-12-28T05:00Z').days['2026-12-28'].result, 'lost');
});
