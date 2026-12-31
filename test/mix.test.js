import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { drawArea } from '../src/picker.js';
import { SKILLS, mixOf, readMix } from '../src/skills.js';

const TAGS = ['dp', 'strings', 'graphs', 'math', 'geometry', 'data structures', 'greedy'];
const DAY = 86400000;
const list = (tags = TAGS) => Array.from({ length: 6000 }, (_, i) => ({
  contestId: 1000 + i, index: 'A', name: `Problem ${i}`, rating: 800 + (i % 15) * 100, tags: [tags[Math.floor(i / 15) % tags.length]],
}));

function memoryApp(problems = list()) {
  const files = {};
  const store = { read: async (n) => structuredClone(files[n] ?? null), write: async (n, v) => { files[n] = structuredClone(v); } };
  const clock = { at: new Date(2026, 0, 10, 9).getTime() };
  const codeforces = { problems: async () => ({ problems, problemStatistics: [] }), user: async (handle) => ({ handle, rating: 1500 }), submissions: async () => [] };
  return { app: createApp({ store, codeforces, now: () => clock.at }), files, clock };
}

const even = (v) => Object.fromEntries(SKILLS.map((s) => [s.id, v]));

test('areas are drawn in proportion to the mix, and an area at 0 never comes up', () => {
  const mix = { ...even(1), dp: 4, strings: 0, misc: 2 };
  const total = 4 + 0 + 1 + 1 + 1 + 1 + 2;
  const n = 40000;
  const counts = {};
  for (let i = 0; i < n; i++) {
    const date = new Date(Date.UTC(2026, 0, 1) + i * DAY).toISOString().slice(0, 10);
    const id = drawArea(mix, `${date}:0:area:0`);
    counts[id] = (counts[id] ?? 0) + 1;
  }
  assert.equal(counts.strings, undefined);
  for (const [id, w] of Object.entries(mix)) {
    if (!w) continue;
    const share = counts[id] / n;
    assert.ok(Math.abs(share - w / total) < 0.01, `${id}: ${share.toFixed(3)} against ${(w / total).toFixed(3)}`);
  }
});

test('past problems do not change which area comes up', async () => {
  const a = memoryApp();
  const b = memoryApp();
  await a.app.setup({ level: 1300 });
  await b.app.setup({ level: 1300 });
  // One history is 60 days of dynamic programming, all failed.
  const s = a.files.state;
  s.tasks = Array.from({ length: 60 }, (_, i) => ({
    ...s.tasks[0], date: new Date(Date.UTC(2025, 10, 1) + i * DAY).toISOString().slice(0, 10),
    key: `${9000 + i}A`, name: `Old ${i}`, focus: 'dp', tags: ['dp'], outcome: 'failed',
  })).concat(s.tasks);
  const areas = [[], []];
  for (let d = 0; d < 40; d++) {
    for (const [i, m] of [a, b].entries()) {
      m.clock.at += DAY;
      areas[i].push((await m.app.open()).task.focus);
    }
  }
  assert.deepEqual(areas[0], areas[1]);
  assert.ok(new Set(areas[0]).size >= 5, 'over 40 days most areas come up');
});

test('an area can come up several days running', async () => {
  const m = memoryApp();
  await m.app.setup({ level: 1300 });
  await m.app.settings({ mix: { ...even(0), dp: 1, graphs: 1 } });
  let repeats = 0;
  let last = null;
  for (let d = 0; d < 30; d++) {
    m.clock.at += DAY;
    const { focus } = (await m.app.open()).task;
    assert.ok(['dp', 'graphs'].includes(focus));
    if (focus === last) repeats++;
    last = focus;
  }
  assert.ok(repeats > 5, `${repeats} repeats in 30 days`);
});

test('if the drawn area has nothing near your level, another is drawn', async () => {
  const m = memoryApp(list(['dp', 'greedy'])); // no geometry at all
  await m.app.setup({ level: 1300 });
  await m.app.settings({ mix: { ...even(0), geometry: 10, dp: 1 } });
  for (let d = 0; d < 5; d++) {
    m.clock.at += DAY;
    assert.equal((await m.app.open()).task.focus, 'dp');
  }
});

test('the mix is saved, checked, shown and kept in backups', async () => {
  const m = memoryApp();
  let s = await m.app.setup({ level: 1300 });
  assert.deepEqual(s.settings.mix, mixOf({}), 'without a choice, the defaults');
  assert.ok(SKILLS.every((x) => s.skills.find((y) => y.id === x.id).usual === x.often));
  assert.ok(mixOf({}).misc < mixOf({}).dp, 'Misc comes up a bit less by default');

  for (const bad of [null, [], { ...even(0) }, { ...even(1), dp: 11 }, { ...even(1), dp: 1.5 }, { ...even(1), dp: '3' }, { ...even(1), trees: 1 }, { dp: 1 }]) {
    await assert.rejects(m.app.settings({ mix: bad }), /0 to 10/, JSON.stringify(bad));
  }
  const mine = { ...even(2), geometry: 0, dp: 7 };
  s = await m.app.settings({ mix: mine });
  assert.deepEqual(s.settings.mix, mine);
  assert.equal(s.task.date, s.today, 'today’s problem stays');

  const { backup } = await m.app.exportBackup();
  assert.deepEqual(backup.state.settings.mix, mine);
  const to = memoryApp();
  assert.deepEqual((await to.app.importBackup({ backup })).settings.mix, mine);
  backup.state.settings.mix = { ...mine, dp: 99 };
  await assert.rejects(to.app.importBackup({ backup }), /area mix/);
  delete backup.state.settings.mix;
  assert.deepEqual((await to.app.importBackup({ backup })).settings.mix, mixOf({}), 'older backups get the defaults');
});

test('readMix copies only the areas', () => {
  const mix = readMix({ ...even(3) });
  assert.deepEqual(mix, even(3));
  assert.equal(readMix({ ...even(3), __proto__: { dp: 5 } }).dp, 3);
});
