import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { OLD_AREAS, migrate } from '../src/migrate.js';
import { SKILLS } from '../src/skills.js';
import { createCatalogue } from '../src/catalogue.js';
import { prepare, rankSkills } from '../src/picker.js';
import { flatBaseline } from '../src/rating.js';

const TAGS = ['implementation', 'greedy', 'dp', 'graphs', 'math', 'trees', 'strings', 'data structures', 'geometry', 'number theory'];
const list = Array.from({ length: 3000 }, (_, i) => ({
  contestId: 1000 + i, index: 'A', name: `Problem ${i}`, rating: 800 + (i % 15) * 100, tags: [TAGS[Math.floor(i / 15) % TAGS.length]],
}));
const codeforces = { problems: async () => ({ problems: list, problemStatistics: [] }), user: async (handle) => ({ handle, rating: 1500 }), submissions: async () => [] };

function memoryApp(files = {}, clock = { at: new Date(2026, 0, 10, 9).getTime() }) {
  const store = { read: async (n) => structuredClone(files[n] ?? null), write: async (n, v) => { files[n] = structuredClone(v); } };
  return { app: createApp({ store, codeforces, now: () => clock.at }), files, clock };
}

// Progress as version 1 saved it, with 13 areas.
function oldState() {
  const skills = Object.fromEntries(Object.keys(OLD_AREAS).map((id, i) => [id, { rating: 1200 + i * 20, rd: 100 + i * 10 }]));
  const day = (d, focus, tags, outcome) => ({
    date: `2026-01-0${d}`, key: `${1000 + d}A`, contestId: 1000 + d, index: 'A', name: `Old ${d}`, rating: 1300, tags,
    focus, why: 'Because.', chance: 0.5, swaps: 0, startedAt: 1, outcome, minutes: 30, notes: `note ${d}`, loggedAt: 2,
  });
  return {
    version: 1,
    settings: { handle: '', level: 1300, challenge: 'balanced', hideTopic: true },
    baseline: { date: '2026-01-01', skills, source: { kind: 'level', level: 1300 } },
    tasks: [
      day(2, 'trees', ['trees', 'dp'], 'solved'),
      day(3, 'greedy', ['greedy'], 'failed'),
      day(4, 'number-theory', ['number theory', 'math'], 'hint'),
      day(5, 'bitmasks', ['bitmasks', 'dp'], 'editorial'),
    ],
    solved: { '5A': 'Known' },
    skipped: { '6A': 'Swapped' },
  };
}

test('every old area goes into one of the 7', () => {
  assert.equal(Object.keys(OLD_AREAS).length, 13);
  const ids = new Set(SKILLS.map((s) => s.id));
  assert.equal(ids.size, 7);
  for (const to of Object.values(OLD_AREAS)) assert.ok(ids.has(to), to);
  for (const id of ids) assert.ok(Object.values(OLD_AREAS).includes(id), `${id} gets an old area`);
});

test('converting keeps every result and merges the starting ratings', () => {
  const old = oldState();
  const copy = structuredClone(old);
  const next = migrate(old);
  assert.deepEqual(old, copy, 'the original is not changed');
  assert.equal(next.version, 2);
  assert.deepEqual(next.tasks.map((t) => t.focus), ['graphs', 'misc', 'math', 'misc']);
  assert.deepEqual(next.tasks.map(({ focus, why, ...t }) => t), old.tasks.map(({ focus, why, ...t }) => t), 'nothing else about a day changes');
  const said = migrate({ ...old, tasks: [{ ...old.tasks[1], why: 'You last focused on Greedy and sorting 12 days ago.' }] });
  assert.equal(said.tasks[0].why, 'You last focused on Misc 12 days ago.', 'the reason names the new area');
  assert.deepEqual(Object.keys(next.baseline.skills).sort(), SKILLS.map((s) => s.id).sort());
  assert.deepEqual(next.baseline.skills.dp, old.baseline.skills.dp, 'an area that did not merge keeps its rating');
  const parts = ['graphs', 'trees'].map((k) => old.baseline.skills[k]);
  const g = next.baseline.skills.graphs;
  assert.ok(g.rating >= Math.min(...parts.map((p) => p.rating)) && g.rating <= Math.max(...parts.map((p) => p.rating)));
  assert.equal(g.rd, Math.min(...parts.map((p) => p.rd)));
  assert.deepEqual([next.solved, next.skipped, next.settings], [old.solved, old.skipped, old.settings]);
  assert.deepEqual(migrate(next), next, 'converting twice changes nothing');
});

test('old saved progress opens, is converted once, and the original is kept', async () => {
  const files = { state: oldState() };
  const m = memoryApp(files);
  const s = await m.app.open();
  assert.equal(s.skills.length, 7);
  assert.equal(s.tasks.filter((t) => t.outcome).length, 4);
  assert.deepEqual(s.tasks.filter((t) => t.outcome).map((t) => t.notes).sort(), ['note 2', 'note 3', 'note 4', 'note 5']);
  assert.ok(s.task, 'today’s problem is picked from the new areas');
  assert.ok(SKILLS.some((x) => x.id === s.task.focus));
  assert.equal(files.state.version, 2);
  assert.deepEqual(files['state-v1'], oldState());
  const changes = s.tasks.find((t) => t.date === '2026-01-02').changes.map((c) => c.id).sort();
  assert.deepEqual(changes, ['dp', 'graphs'], 'old results move the new areas');

  files['state-v1'] = 'kept';
  files.state = oldState();
  await memoryApp(files).app.open();
  assert.equal(files['state-v1'], 'kept', 'an earlier copy is never overwritten');
});

test('a backup made before the change imports', async () => {
  const backup = { format: 'cp-practice-backup', version: 1, exportedAt: '2026-01-06T00:00:00Z', state: oldState() };
  delete backup.state.version;
  const m = memoryApp();
  const s = await m.app.importBackup({ backup });
  assert.equal(s.skills.length, 7);
  assert.equal(s.tasks.filter((t) => t.outcome).length, 4);
  assert.equal(m.files.state.version, 2);
  const again = await m.app.exportBackup();
  assert.equal(again.backup.version, 2);
});

test('a problem list saved before the change gets the new areas', async () => {
  const files = { problems: { problems: [{ key: '1A', contestId: 1, index: 'A', name: 'x', rating: 800, tags: ['trees'], skills: ['trees'], solvedCount: 1 }], fetchedAt: 100 } };
  const store = { read: async (n) => files[n] ?? null, write: async () => {} };
  const load = createCatalogue({ store, codeforces: { problems: async () => { throw new Error('offline'); } }, now: () => 200 });
  assert.deepEqual((await load())[0].skills, ['graphs']);
});

test('"did not try" closes the day without moving any rating', async () => {
  const m = memoryApp();
  let s = await m.app.setup({ level: 1300 });
  const focus = s.task.focus;
  await m.app.start({ date: s.today });
  s = await m.app.log({ date: s.today, outcome: 'solved', minutes: 20 });
  assert.equal(s.streak, 1);
  m.clock.at += 86400000;
  s = await m.app.open();
  const before = s.skills;
  await m.app.start({ date: s.today });
  s = await m.app.log({ date: s.today, outcome: 'untried', minutes: 300, notes: 'busy' });
  const t = s.task;
  assert.equal(t.outcome, 'untried');
  assert.equal(t.minutes, null, 'no time is kept');
  assert.equal(t.notes, 'busy');
  assert.deepEqual(t.changes, []);
  assert.deepEqual(s.skills.map((x) => [x.rating, x.count]), before.map((x) => [x.rating, x.count]));
  assert.equal(s.streak, 1, 'it does not add to the streak');

  // The backup keeps the result.
  const { backup } = await m.app.exportBackup();
  assert.equal(backup.state.tasks.at(-1).outcome, 'untried');
  const to = memoryApp({}, m.clock);
  assert.equal((await to.app.importBackup({ backup })).task.outcome, 'untried');
});

test('an area left untried stays due', () => {
  const problems = prepare({ problems: list, problemStatistics: [] });
  const day = (outcome) => [{ date: '2026-01-09', focus: 'dp', outcome }];
  const rest = (tasks) => rankSkills({ problems, skills: flatBaseline(1300), tasks, today: '2026-01-10' }).find((r) => r.id === 'dp').resting;
  assert.equal(rest(day('failed')), true);
  assert.equal(rest(day('untried')), false);
});

test('Misc counts for less when choosing the focus', () => {
  // Every area equally common, rated and rested: only the weight differs.
  const tags = ['dp', 'strings', 'graphs', 'math', 'geometry', 'data structures', 'greedy'];
  const even = prepare({ problems: Array.from({ length: 700 }, (_, i) => ({ contestId: 1 + i, index: 'A', name: `P${i}`, rating: 1300, tags: [tags[i % 7]] })), problemStatistics: [] });
  const ranked = rankSkills({ problems: even, skills: flatBaseline(1300), tasks: [], today: '2026-01-10' });
  const score = (id) => ranked.find((r) => r.id === id).score;
  assert.equal(ranked.at(-1).id, 'misc');
  assert.ok(Math.abs(score('misc') / score('dp') - 0.5) < 1e-9);
});
