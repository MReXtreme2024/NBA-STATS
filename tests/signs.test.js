import test from 'node:test';
import assert from 'node:assert/strict';
import { newState, addGame, missing, starterSigns, tagsFor, recordPicks } from '../updater/signs.js';

const ten = (hits, mark) => Array.from({ length: 10 }, (_, i) => (i < hits ? mark : 0));

test('tags: each tag keeps its highest ladder, a lesser tag only above it', () => {
  // averages 28.0, 20+ in 9 of 10, 25+ in 7 of 10
  const last10 = [30, 30, 30, 30, 30, 30, 30, 21, 21, 10];
  assert.deepEqual(tagsFor('pts', { avg: 29, net: 0, last10 }).map((x) => [x.tier, x.mark]), [['elite', 20], ['strong', 25]]);
  assert.deepEqual(tagsFor('pts', { avg: 19.4, net: 0, last10: ten(10, 15) }).map((x) => x.tier), ['strong']);
  assert.deepEqual(tagsFor('ast', { avg: 6.2, net: 3, last10: ten(3, 6) }).map((x) => [x.tier, x.mark]), [['rising', 6]]);
  assert.deepEqual(tagsFor('ast', { avg: 6.2, net: 2, last10: ten(3, 6) }), []);
});

// 30 teams playing rounds; player "<team>a" scores 24, starts and plays 30 minutes, "<team>b" is a bench player on 10.
const line = (pts, min) => ({ minutes: String(min), points: String(pts), rebounds: '4', assists: '3', 'fieldGoalsMade-fieldGoalsAttempted': `${pts / 2}-${pts}`, 'freeThrowsMade-freeThrowsAttempted': '0-0' });
const round = (r, skip) => Array.from({ length: 15 }, (_, i) => ({
  id: `${r}-${i}`, start: new Date(Date.UTC(2026, 9, 21 + r)).toISOString(),
  teams: [i, i + 15].map((n, k) => ({ id: String(n), homeAway: k ? 'away' : 'home', score: 34, players: [
    { id: `${n}a`, played: `${n}a` !== skip, starter: true, stats: line(24, 30) }, { id: `${n}b`, played: true, starter: false, stats: line(10, 20) }] })),
}));

test('signs come only from earlier games, and a missing scorer lifts his teammate', () => {
  const st = newState();
  for (let r = 0; r < 10; r++) round(r).forEach((g) => addGame(st, g));
  const now = Date.UTC(2026, 9, 31);
  const out = missing(st, '0', now, (id) => id === '0a');
  assert.equal(out.length, 1);
  assert.equal(out[0].fresh, true);
  const r = starterSigns(st, { id: '0b', teamId: '0', oppId: '15', now, out, margin: 12 });
  for (const k of ['promoted', 'scorerOut', 'newOut', 'underdog']) assert.ok(r.pts.signs.includes(k), k);
  assert.ok(!r.pts.signs.includes('full'));
  assert.ok(!r.reb.signs.includes('scorerOut'));
  assert.ok(starterSigns(st, { id: '0a', teamId: '0', oppId: '15', now, out: [], margin: null }).pts.signs.includes('full'));
});

test('a game is tagged without its own result; no lineup, no tags', () => {
  const games = Array.from({ length: 11 }, (_, r) => round(r)).flat();
  const own = games.find((g) => g.id === '10-0');
  own.teams[0].players[0].stats = line(60, 30); // must not show in his average for this game
  const side = (id) => ({ teamId: id, out: [], players: [{ id: `${id}a`, starter: true }] });
  const g = { id: own.id, start: own.start, homeId: '0', awayId: '15', started: true, claude: { home: side('0'), away: side('15') }, final: { actual: { '0a': [10, 4, 3] } } };
  const next = { id: 'x', start: '2026-11-05T00:00:00.000Z', homeId: '0', awayId: '15', lineup: { confirmed: false }, claude: g.claude };
  const record = recordPicks({ upcoming: { earlier: [g], games: [next] } }, games);
  assert.deepEqual(g.picks.filter((x) => x.id === '0a').map((x) => [x.stat, x.mark, x.tier, x.avg]), [['pts', 15, 'elite', 24], ['pts', 20, 'strong', 24]]);
  assert.deepEqual(record.elite, { n: 1, hit: 0 });
  assert.equal(next.picks, undefined);
  assert.equal(next.signals, undefined);
  assert.deepEqual(g.signals, []); // no projection in this fixture
});
