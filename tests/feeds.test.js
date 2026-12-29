import test from 'node:test';
import assert from 'node:assert/strict';
import { feedsOf, parseFeeds } from '../docs/feeds.js';
import { addFeeds } from '../updater/pbp.js';
import { MODEL, allocate } from '../docs/claude.js';

test('addFeeds: counts each assist for the scorer of the basket before it, by team', () => {
  const g = { teams: [{ id: '1', players: [{ id: 'a' }, { id: 'b' }] }, { id: '2', players: [{ id: 'x' }] }] };
  addFeeds(g, { ev: [[5, 'b', '2a', 1], [5, 'b', 'p', 2], [5, 'a', 'a', 1], [9, 'b', 'p', 3], [9, 'a', 'a', 1], [12, 'x', 'p', 2]] });
  assert.equal(g.teams[0].feeds, 'a b 2');
  assert.equal(g.teams[1].feeds, '');
  assert.equal(addFeeds({ teams: [{ id: '1', players: [] }] }, null).teams[0].feeds, '');
});

test('feedsOf: averages count only games both played, and skip games without play-by-play', () => {
  const G = [['a b 3;a c 1', 'abc'], ['a c 2;b a 1', 'ac'], ['', 'abc'], ['a b 1', 'abc']].map(([feeds, ids]) => ({ feeds, played: new Set(ids) }));
  const f = feedsOf(G, 'a');
  assert.deepEqual([f.games, f.assists], [3, 7]);
  assert.deepEqual(f.to.get('b'), { n: 4, games: 2 });
  assert.deepEqual(f.to.get('c'), { n: 3, games: 3 });
  assert.equal(parseFeeds('').size, 0);
});

test('allocate: a share of his assists follows what he gives tonight\'s starters', () => {
  const c = (id) => ({ id, name: id, pos: '', status: '', gp: 10, wMin: 240, w: 10, startMin: 240, startW: 10, benchMin: 0, benchW: 0, roleMin: 240, roleW: 10, priorMin: 0, kMin: 0, rate: { pts: 0.5, reb: 0.2, ast: 0.1, tpm: 0.05 } });
  const team = { teamGames: 10, candidates: [...'abcdefghij'].map(c), expected: { pts: 120, reb: 48, ast: 24, tpm: 12 } };
  const feeds = { a: { games: 10, to: { b: 3, c: 1, f: 2 } }, b: { games: 3, to: { a: 5 } } };
  const ast = (starters, extra) => Object.fromEntries(allocate({ ...team, ...extra }, { starters }, { all: true }).players.map((p) => [p.id, p.ast]));
  const base = ast([...'abcde']);
  const withB = ast([...'abcde'], { feeds });
  assert.ok(Math.abs(withB.a - ((1 - MODEL.feedShare) * base.a + MODEL.feedShare * MODEL.feedBench * 4)) < 1e-9);
  assert.equal(withB.b, base.b); // too few games
  assert.ok(ast([...'acdeg'], { feeds }).a < withB.a); // his main target doesn't start
  assert.deepEqual(ast([...'abcd'], { feeds }), ast([...'abcd'])); // not five starters: no change
});
