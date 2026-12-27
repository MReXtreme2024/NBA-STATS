import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { multiLegs, nateLegs, pickMulti, pickNate, recordSignalMultis } from '../updater/multi.js';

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

test("Nate's multi: 20+ moves to 25+, 25+ to 20+, two scorers, then rebounds and assists in turn until $2", () => {
  const g = game('1', 31, { signals: [{ id: 'p1', stat: 'pts', mark: 20 }], sportsbet: { p1: { pts: [{ n: 20, price: 1.05 }, { n: 25, price: 1.2 }] } } });
  assert.deepEqual(nateLegs(g, cal).map((l) => [l.stat, l.n, l.up, l.proj]), [['pts', 25, true, 31]]);
  assert.deepEqual(nateLegs({ ...g, signals: [{ id: 'p1', stat: 'pts', mark: 20 }, { id: 'p1', stat: 'pts', mark: 25 }] }, cal).map((l) => [l.n, l.down]), [[20, true]]);
  assert.deepEqual(nateLegs({ ...g, signals: [{ id: 'p1', stat: 'pts', mark: 15 }] }, cal), []);
  const passer = (ast, rungs) => nateLegs({ ...g, claude: { ...g.claude, home: { teamId: '1', players: [{ id: 'p1', name: 'A', pts: 9, reb: 1, ast }] } }, signals: [{ id: 'p1', stat: 'ast', mark: 6 }], sportsbet: { p1: { ast: rungs.map((n) => ({ n, price: 1.2 })) } } }, cal)[0].n;
  assert.deepEqual([passer(9.1, [6, 8]), passer(8.9, [6, 8]), passer(9.1, [6])], [8, 6, 6]); // up only when projected above 8 and priced
  const leg = (id, stat, exact, price) => ({ id, stat, exact, price, chance: 0.8 });
  // Nate's own multis: 27 Dec 2026 stops at $2.04; 26 Dec needs an assister as well
  const dec27 = [leg('flagg', 'pts', 29.5, 1.31), leg('booker', 'pts', 29.4, 1.3), leg('clingan', 'reb', 10.63, 1.2), leg('zubac', 'reb', 10.5, 1.25), leg('nembhard', 'ast', 7.9, 1.17)];
  assert.deepEqual(pickNate(dec27).map((l) => l.id), ['flagg', 'booker', 'clingan']);
  const dec26 = [leg('sga', 'pts', 31.3, 1.22), leg('wemby', 'pts', 29.4, 1.28), leg('kat', 'reb', 12.7, 1.2), leg('kessler', 'reb', 11.8, 1.13), leg('jokic', 'ast', 9.1, 1.11)];
  assert.deepEqual(pickNate(dec26).map((l) => l.id), ['sga', 'wemby', 'kat', 'jokic']);
  assert.equal(pickNate(dec26.slice(2)), null); // no scorer
  assert.equal(pickNate(dec26.slice(0, 3)), null); // can't reach $2
  assert.deepEqual(pickNate([leg('a', 'pts', 30, 1.5), leg('b', 'reb', 12, 2.1), leg('c', 'ast', 8, 1.4)]).map((l) => l.id), ['a', 'c']); // over $3 skipped
});
