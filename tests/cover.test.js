import test from 'node:test';
import assert from 'node:assert/strict';
import { coverage } from '../updater/cover.js';
import { addFives } from '../updater/pbp.js';
import { MODEL, allocate } from '../docs/claude.js';

// A plays 36 minutes; B is on whenever A sits, C only alongside him.
const fives = 'a c x y z 2160;b w x y z 720';
const games = Array.from({ length: 4 }, () => ({ teams: [{ id: '1', fives }] }));

test('coverage: the teammate who plays while a regular sits gains, the one who plays alongside loses', () => {
  const a = coverage(games, '1').find((x) => x.id === 'a');
  assert.deepEqual([a.min, a.here], [36, 1]);
  assert.equal(a.change.b, 36); // on for all 12 minutes without A = 48 over a full game, usually 12
  assert.equal(a.change.c, -36);
  assert.equal(a.change.x, 0);
  assert.deepEqual(coverage([{ teams: [{ id: '1' }] }], '1'), []); // no play-by-play
});

test('allocate: only a missing regular moves minutes, and the team total stays the same', () => {
  const c = (id) => ({ id, name: id, pos: '', status: '', gp: 10, wMin: 240, w: 10, startMin: 240, startW: 10, benchMin: 0, benchW: 0, roleMin: 240, roleW: 10, priorMin: 0, kMin: 0, rate: { pts: 0.5, reb: 0.2, ast: 0.1, tpm: 0.05 } });
  const team = { teamGames: 10, candidates: [...'bcdefghijk'].map(c), expected: { pts: 120, reb: 48, ast: 24, tpm: 12 } };
  const cover = [{ id: 'a', min: 36, here: 1, change: { b: 20, c: -20, d: 0, e: 0, f: 0, g: 0, h: 0, i: 0, j: 0, k: 0 } }];
  const min = (r) => Object.fromEntries(r.players.map((p) => [p.id, p.min]));
  const base = min(allocate(team, null, { all: true }));
  const moved = min(allocate({ ...team, cover }, null, { all: true }));
  assert.ok(Math.abs(moved.b - base.b - 20 * MODEL.coverShare) < 1e-9);
  assert.ok(Math.abs(moved.c - base.c + 20 * MODEL.coverShare) < 1e-9);
  assert.ok(Math.abs(Object.values(moved).reduce((t, x) => t + x, 0) - 240) < 1e-9);
  assert.deepEqual(min(allocate({ ...team, cover: [{ ...cover[0], id: 'k' }] }, null, { all: true })), base); // he plays: no change
});

test('addFives: five-man groups and their seconds; none without play-by-play', () => {
  const g = { teams: [{ id: '1' }, { id: '2' }] };
  addFives(g, { stints: [...'abcd'].map((p) => [p, '1', 0, 600]).concat([['e', '1', 0, 200], ['f', '1', 200, 600]]) });
  assert.equal(g.teams[0].fives, 'a b c d e 200;a b c d f 400');
  assert.equal(g.teams[1].fives, '');
  assert.equal(addFives({ teams: [{ id: '1' }] }, null).teams[0].fives, '');
});
