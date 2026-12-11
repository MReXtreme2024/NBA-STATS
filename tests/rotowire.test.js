import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLineups, toLineup, matchPlayer } from '../updater/rotowire.js';

const li = (pct, pos, name, inj = '') => `<li class="lineup__player is-pct-play-${pct}${inj ? ' has-injury-status' : ''}" title="x"> <div class="lineup__pos" >${pos}</div> <a title="${name}" href="/p">${name}</a> ${inj ? `<span class="lineup__inj">${inj}</span>` : ''} </li>`;
const html = `<div class="lineup is-nba" data-lnum="1"><div class="lineup__abbr">IND</div><div class="lineup__abbr">CLE</div>
<ul class="lineup__list is-visit"><li class="lineup__status is-confirmed">Confirmed Lineup</li>
${li(100, 'PG', 'Tyrese Haliburton', 'Doubt')}${li(100, 'SG', 'Andrew Nembhard')}${li(100, 'SF', 'Aaron Nesmith')}${li(100, 'PF', 'Pascal Siakam')}${li(100, 'C', 'Ivica Zubac')}
<li class="lineup__title is-middle">MAY NOT PLAY</li>${li(100, 'G', 'Tyrese Haliburton', 'Doubt')}${li(0, 'G', 'Ben Sheppard', 'Out')}</ul>
<ul class="lineup__list is-home"><li class="lineup__status is-expected">Expected Lineup</li>
${li(100, 'PG', 'Donovan Mitchell')}<li class="lineup__title is-middle">MAY NOT PLAY</li>${li(0, 'G', 'James Harden', 'Out')}${li(50, 'F', 'Dean Wade', 'Ques')}</ul></div>`;

test('parseLineups: teams, confirmed or expected, starters and who may not play', () => {
  const [g] = parseLineups(html);
  assert.equal(g.visit, 'IND');
  assert.equal(g.home, 'CLE');
  assert.equal(g.away.confirmed, true);
  assert.equal(g.homeList.confirmed, false);
  assert.equal(g.homeList.expected, true);
  assert.equal(g.away.expected, false);
  assert.deepEqual(g.away.starters, ['Tyrese Haliburton', 'Andrew Nembhard', 'Aaron Nesmith', 'Pascal Siakam', 'Ivica Zubac']);
  assert.deepEqual(g.homeList.mayNotPlay.map((p) => [p.name, p.status, p.unlikely]), [['James Harden', 'Out', true], ['Dean Wade', 'Ques', false]]);
});

test('toLineup: ESPN ids; a doubtful starter plays, Out players are out, questionable ones are not', () => {
  const [g] = parseLineups(html);
  const ind = [['1', 'Tyrese Haliburton'], ['2', 'Andrew Nembhard'], ['3', 'Aaron Nesmith'], ['4', 'Pascal Siakam'], ['5', 'Ivica Zubac'], ['6', 'Ben Sheppard']].map(([id, name]) => ({ id, name }));
  assert.deepEqual(toLineup(g.away, ind), { starters: ['1', '2', '3', '4', '5'], out: ['6'], unmatched: [] });
  const cle = [{ id: '9', name: 'James Harden' }, { id: '8', name: 'Dean Wade' }];
  assert.deepEqual(toLineup(g.homeList, cle).out, ['9']);
});

test('matchPlayer: accents, dots and suffixes', () => {
  const players = [{ id: 'a', name: 'Nikola Jokić' }, { id: 'b', name: 'Jaren Jackson Jr.' }, { id: 'c', name: 'P.J. Washington' }];
  assert.equal(matchPlayer('Nikola Jokic', players).id, 'a');
  assert.equal(matchPlayer('Jaren Jackson', players).id, 'b');
  assert.equal(matchPlayer('PJ Washington', players).id, 'c');
  assert.equal(matchPlayer('Somebody Else', players), null);
});
