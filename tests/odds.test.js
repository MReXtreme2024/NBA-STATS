import test from 'node:test';
import assert from 'node:assert/strict';
import { marketMedians, sportsbetLadders, summariseLadders } from '../updater/odds.js';
import { blendMarket } from '../updater/model.js';
import { MODEL } from '../docs/claude.js';

const over = (description, point, price) => ({ name: 'Over', description, point, price });
const players = [{ id: '1', name: 'Joe Bloggs' }];

test('ladder rungs: best price, its bookmaker and how many bookmakers offer each rung', () => {
  const ev = { bookmakers: [
    { title: 'A', markets: [{ key: 'player_points_alternate', outcomes: [over('Joe Bloggs', 19.5, 1.5), over('Joe Bloggs', 24.5, 3)] }] },
    { title: 'B', markets: [{ key: 'player_points_alternate', outcomes: [over('Joe Bloggs Jr.', 19.5, 1.6)] }] },
  ] };
  assert.deepEqual(summariseLadders(ev, players), { 1: { pts: [{ n: 20, price: 1.6, book: 'B', books: 2 }, { n: 25, price: 3, book: 'A', books: 1 }] } });
});

test('50/50 point: where the middle bookmaker chance crosses 50%', () => {
  // 19.5: chances 1/1.6 and 1/1.5 → middle (upper) 0.667; 24.5: 1/3 and 1/4 → 0.333. With Sportsbet's margin
  // taken out (÷ 1.06): 0.629 and 0.314 → 50% at 19.5 + 5 × 0.129 / 0.314 = 21.55.
  const ev = { bookmakers: [
    { title: 'A', markets: [{ key: 'player_points_alternate', outcomes: [over('Joe Bloggs', 19.5, 1.5), over('Joe Bloggs', 24.5, 4)] }] },
    { title: 'B', markets: [{ key: 'player_points_alternate', outcomes: [over('Joe Bloggs', 19.5, 1.6), over('Joe Bloggs', 24.5, 3)] }] },
  ] };
  const m = marketMedians(ev, players);
  assert.ok(Math.abs(m[1].pts - 21.55) < 1e-9);
  // one bookmaker (Sportsbet only, 8 Dec 2026): its own 50/50 point. 19.5: 0.629, 24.5: 0.236 → 19.5 + 5 × 0.129 / 0.393
  assert.ok(Math.abs(marketMedians({ bookmakers: [ev.bookmakers[0]] }, players)[1].pts - 21.14) < 1e-9);
  // every rung above 50%: no crossing, no figure
  const high = { bookmakers: ['A', 'B'].map((title) => ({ title, markets: [{ key: 'player_points_alternate', outcomes: [over('Joe Bloggs', 9.5, 1.1), over('Joe Bloggs', 14.5, 1.5)] }] })) };
  assert.deepEqual(marketMedians(high, players), {});
});

test('blending the bookmakers into projections', () => {
  const claude = { home: { players: [{ id: '1', pts: 20, reb: 5, ast: 4, tpm: 2 }, { id: '2', pts: 10, reb: 3, ast: 1, tpm: 1 }] }, away: { players: [] } };
  blendMarket(claude, { 1: { pts: 24, reb: 7 } });
  const [joe, sam] = claude.home.players;
  const w = MODEL.marketBlend;
  assert.ok(Math.abs(joe.pts - ((1 - w.pts) * 20 + w.pts * 24)) < 1e-9);
  assert.ok(Math.abs(joe.reb - ((1 - w.reb) * 5 + w.reb * 7)) < 1e-9);
  assert.equal(joe.ast, 4); // no bookmaker figure: unchanged
  assert.deepEqual(joe.own, { pts: 20, reb: 5 });
  assert.equal(sam.pts, 10);
  assert.equal(sam.own, undefined);
});

test("Sportsbet's ladder only", () => {
  const ev = { bookmakers: [
    { key: 'tab', title: 'TAB', markets: [{ key: 'player_points_alternate', outcomes: [over('Joe Bloggs', 19.5, 1.9)] }] },
    { key: 'sportsbet', title: 'SportsBet', markets: [{ key: 'player_points_alternate', outcomes: [over('Joe Bloggs', 24.5, 3.5), over('Joe Bloggs', 19.5, 1.75), over('Joe Bloggs', 19.5, 1.8)] }] },
  ] };
  assert.deepEqual(sportsbetLadders(ev, players), { 1: { pts: [{ n: 20, price: 1.8 }, { n: 25, price: 3.5 }] } });
  assert.deepEqual(sportsbetLadders({ bookmakers: [ev.bookmakers[0]] }, players), {});
});
