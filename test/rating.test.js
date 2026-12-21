import test from 'node:test';
import assert from 'node:assert/strict';
import { ageRd, baselineFromSolved, flatBaseline, replay, update, winChance } from '../src/rating.js';

const task = (date, outcome, extra = {}) => ({ date, outcome, rating: 1200, tags: ['dp'], focus: 'dp', ...extra });

test('an even match is a coin flip', () => assert.equal(winChance(1500, 1500), 0.5));

test('solving raises a rating, failing lowers it, and both reduce uncertainty', () => {
  const s = { rating: 1200, rd: 250 };
  const up = update(s, 1200, 1);
  const down = update(s, 1200, 0);
  assert.ok(up.rating > 1200 && down.rating < 1200);
  assert.ok(up.rd < 250 && down.rd < 250);
});

test('beating a harder problem is worth more', () => {
  const s = { rating: 1200, rd: 150 };
  assert.ok(update(s, 1600, 1).rating > update(s, 1200, 1).rating);
});

test('uncertainty grows with time away, up to a limit', () => {
  assert.ok(ageRd(80, 30) > 80);
  assert.equal(ageRd(80, 10000), 250);
  assert.equal(ageRd(80, -5), 80);
});

test('replay ignores unlogged days and moves side areas less than the focus', () => {
  const base = { date: '2026-01-01', skills: flatBaseline(1200) };
  const { skills, changes } = replay(base, [task('2026-01-01', 'solved', { tags: ['dp', 'greedy'] }), task('2026-01-02')], '2026-01-02');
  assert.ok(skills.dp.rating > skills.greedy.rating);
  assert.ok(skills.greedy.rating > 1200);
  assert.equal(skills.geometry.rating, 1200);
  assert.deepEqual(Object.keys(changes), ['2026-01-01']);
  assert.equal(base.skills.dp.rating, 1200, 'the baseline is not modified');
});

test('a Codeforces baseline centres on the account rating and spreads by relative strength', () => {
  const many = (n, rating, tag) => Array.from({ length: n }, () => ({ rating, tags: [tag] }));
  const s = baselineFromSolved([...many(60, 1800, 'dp'), ...many(60, 1200, 'graphs')], 1500, 800);
  assert.ok(s.dp.rating > 1500 && s.graphs.rating < 1500);
  assert.equal(s.geometry.rating, 1500);
  assert.ok(s.geometry.rd > s.dp.rd, 'unseen areas are less certain');
});

test('an unrated account with no history starts at the chosen level', () => {
  assert.equal(baselineFromSolved([], undefined, 1000).dp.rating, 1000);
});
