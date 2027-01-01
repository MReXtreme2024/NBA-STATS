import test from 'node:test';
import assert from 'node:assert/strict';
import { assignPositions, bySlot, positionTable, positionsBefore, startingPositions } from '../docs/positions.js';

const p = (id, group, reb, ast) => ({ id, group, min: 100, reb, ast });

test('assignPositions: one player in each position', () => {
  assert.deepEqual(assignPositions([p('a', 'G', 5, 20), p('b', 'G', 9, 10), p('c', 'F', 10, 5), p('d', 'F', 20, 5), p('e', 'C', 30, 3)]),
    { a: 'PG', b: 'SG', c: 'SF', d: 'PF', e: 'C' });
  // three guards, no forward but one, a rebounding playmaker stays PG
  assert.deepEqual(assignPositions([p('a', 'G', 25, 30), p('b', 'G', 9, 10), p('c', 'G', 12, 5), p('d', 'F', 20, 5), p('e', 'C', 30, 3)]),
    { a: 'PG', b: 'SG', c: 'SF', d: 'PF', e: 'C' });
  // two centres, and none
  assert.equal(assignPositions([p('a', 'G', 5, 20), p('b', 'G', 9, 10), p('c', 'F', 10, 5), p('d', 'C', 20, 5), p('e', 'C', 30, 3)]).d, 'PF');
  assert.equal(assignPositions([p('a', 'G', 5, 20), p('b', 'G', 9, 10), p('c', 'F', 10, 5), p('d', 'F', 20, 5), p('e', 'F', 30, 3)]).e, 'C');
  assert.deepEqual(assignPositions([p('a', 'G', 5, 20)]), {});
});

test('startingPositions: whoever started there, games before tip-off only, bench left out', () => {
  const row = (i, st, pts, reb, ast) => [i, st, 30, pts, reb, ast];
  const pl = (pos, ...log) => ({ pos, log });
  const players = {
    a: pl('G', row(0, 1, 10, 2, 8), row(1, 0, 50, 2, 8)), b: pl('G', row(0, 1, 20, 3, 2), row(1, 1, 30, 3, 2), row(2, 1, 99, 9, 9)),
    c: pl('F', row(0, 1, 5, 4, 1), row(1, 1, 5, 4, 1)), d: pl('F', row(0, 1, 6, 7, 1), row(1, 1, 6, 7, 1)),
    e: pl('C', row(0, 1, 7, 11, 1), row(1, 1, 7, 12, 1)), f: pl('G', row(1, 1, 12, 1, 7)),
  };
  const r = startingPositions(players, [0, 1]);
  assert.equal(r.games, 2);
  assert.deepEqual(r.total.PG, [22, 3, 15]); // a, then f
  assert.deepEqual(r.total.SG, [50, 6, 4]);
  assert.deepEqual(r.total.C, [14, 23, 2]);
  assert.equal(r.of(['a', 'b', 'c', 'd', 'e']).a, 'PG');
});

test("RotoWire's order gives the positions; other games use each player's usual slot", () => {
  const pl = (pos, slot, ast = 5) => ({ pos, ...(slot === undefined ? {} : { slot }), log: [[0, 1, 30, 10, 5, ast]] });
  const players = { z: pl('F', 3), m: pl('F', 2), j: pl('C', 4), g: pl('G', 1), f: pl('G', undefined, 9) };
  const r = startingPositions(players, [0], { x: ['f', 'g', 'z', 'm', 'j'] }, ['y']);
  assert.deepEqual(r.of(['z', 'm', 'j', 'g', 'f'], 'x'), { f: 'PG', g: 'SG', z: 'SF', m: 'PF', j: 'C' });
  assert.deepEqual(r.of(['z', 'm', 'j', 'g', 'f'], 'other'), { f: 'PG', g: 'SG', m: 'SF', z: 'PF', j: 'C' });
  assert.deepEqual(bySlot(['z'], () => 1, {}), {});
});

test('positionTable: a team gives up what the other team\'s starter in that position got in the same game', () => {
  const team = (pts, games, starters = 5) => ({
    games, players: Object.fromEntries([0, 1, 2, 3, 4].map((s) => [`${pts}-${s}`, { slot: s, log: games.map((_, i) => [i, s < starters ? 1 : 0, 30, pts + s, s, 1]) }])
      .concat([[`${pts}-b`, { slot: 0, log: [[0, 0, 20, 50, 9, 9]] }]])),
  });
  const logs = new Map([['A', team(10, [['g1', 's', 'B'], ['g2', 's', 'C']])], ['B', team(20, [['g1', 's', 'A']])], ['C', team(30, [['g2', 's', 'A']], 4)]]);
  const r = positionTable(logs);
  assert.deepEqual(r.A.gets, { games: 2, total: { PG: [20, 0, 2], SG: [22, 2, 2], SF: [24, 4, 2], PF: [26, 6, 2], C: [28, 8, 2] } });
  assert.equal(r.A.gives.games, 1); // C's five isn't complete, so that game isn't counted
  assert.deepEqual(r.A.gives.total.PG, [20, 0, 1]); // the bench player's 50 is left out
  assert.deepEqual(r.B.gives.total.C, [14, 4, 1]);
});

test('positionsBefore: only games that started before the listed one, with the rank (1 = gives up the most)', () => {
  const team = (pts, games) => ({ games, players: Object.fromEntries([0, 1, 2, 3, 4].map((s) => [`${pts}-${s}`, { slot: s, log: games.map((_, i) => [i, 1, 30, pts + s + i, s, 1]) }])) });
  const logs = new Map([['A', team(10, [['g1', '2026-10-21', 'B'], ['g2', '2026-10-25', 'B']])], ['B', team(20, [['g1', '2026-10-21', 'A'], ['g2', '2026-10-25', 'A']])]]);
  const r = positionsBefore(logs, [{ id: 'g3', start: '2026-10-27', awayId: 'A', homeId: 'B' }, { id: 'g2', start: '2026-10-25', awayId: 'B', homeId: 'A' }, { id: 'g1', start: '2026-10-21', awayId: 'A', homeId: 'B' }]);
  assert.deepEqual(r.get('g1'), { away: null, home: null, league: null });
  assert.deepEqual([r.get('g2').home.n, r.get('g2').home.PG], [1, [[2000, 1], [0, 1], [100, 1]]]);
  assert.deepEqual([r.get('g3').away.PG[0], r.get('g3').home.PG[0]], [[2050, 1], [1050, 2]]);
  assert.equal(r.get('g3').league.PG[0], 1550);
});
