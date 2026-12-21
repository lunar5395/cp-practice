import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { createStore } from '../src/store.js';
import { CodeforcesError } from '../src/codeforces.js';
import { createHttp, createServices } from '../server.js';

const TAGS = ['implementation', 'greedy', 'dp', 'graphs', 'math', 'trees'];
const list = [];
for (let i = 0; i < 1800; i++) {
  list.push({ contestId: 1000 + i, index: 'A', name: `Problem ${i}`, rating: 800 + (i % 15) * 100, tags: [TAGS[Math.floor(i / 15) % TAGS.length]] });
}
const catalogue = { problems: list, problemStatistics: list.map((p) => ({ contestId: p.contestId, index: p.index, solvedCount: 1000 })) };

async function setup(t, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'cp-practice-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const clock = { at: new Date(2026, 0, 10, 9).getTime() };
  const codeforces = {
    problems: async () => catalogue,
    user: async (handle) => ({ handle, rating: 1500 }),
    submissions: async () => [],
    ...overrides,
  };
  const make = () => createApp({ store: createStore(dir), codeforces, now: () => clock.at });
  return { app: make(), make, clock, codeforces, nextDay: () => { clock.at += 86400000; } };
}

test('asks for setup first, then keeps one problem all day, even after a restart', async (t) => {
  const { app, make, clock } = await setup(t);
  assert.equal((await app.open()).configured, false);
  const first = await app.setup({ level: 1200 });
  clock.at += 10 * 3600000;
  assert.equal((await make().open()).task.key, first.task.key);
});

test('two tabs opening a new day get the same problem', async (t) => {
  const { app, nextDay } = await setup(t);
  await app.setup({ level: 1200 });
  nextDay();
  const [a, b] = await Promise.all([app.open(), app.open()]);
  assert.equal(a.task.key, b.task.key);
  assert.equal(b.tasks.length, 2);
});

test('problems do not repeat, the focus rotates and the streak counts logged days', async (t) => {
  const { app, nextDay } = await setup(t);
  let s = await app.setup({ level: 1200 });
  for (let i = 0; i < 20; i++) {
    s = await app.log({ date: s.today, outcome: i % 2 ? 'solved' : 'failed', minutes: 30 });
    nextDay();
    s = await app.open();
  }
  assert.equal(new Set(s.tasks.map((x) => x.key)).size, 21);
  assert.equal(s.streak, 20, 'today not being logged yet does not break the streak');
  const focus = s.tasks.map((x) => x.focus);
  focus.slice(1).forEach((f, i) => assert.notEqual(f, focus[i]));
  nextDay();
  assert.equal((await app.open()).streak, 0);
});

test('difficulty follows the results', async (t) => {
  const run = async (outcome) => {
    const { app, nextDay } = await setup(t);
    let s = await app.setup({ level: 1400 });
    for (let i = 0; i < 15; i++) { await app.log({ date: s.today, outcome }); nextDay(); s = await app.open(); }
    return s.task.rating;
  };
  assert.ok((await run('solved')) > (await run('failed')) + 200);
});

test('correcting a result recomputes the ratings', async (t) => {
  const { app } = await setup(t);
  const s = await app.setup({ level: 1200 });
  const up = await app.log({ date: s.today, outcome: 'solved' });
  const down = await app.log({ date: s.today, outcome: 'failed' });
  assert.ok(up.overall > 1200 && down.overall < 1200);
});

test('one swap a day, for a different problem in the same area', async (t) => {
  const { app } = await setup(t);
  const a = await app.setup({ level: 1200 });
  const b = await app.swap({ date: a.today });
  assert.notEqual(a.task.key, b.task.key);
  assert.equal(a.task.focus, b.task.focus);
  assert.equal(b.tasks.length, 1);
  await assert.rejects(app.swap({ date: a.today }), /already swapped/);
});

test('problems solved on Codeforces are never assigned', async (t) => {
  const keep = new Set(list.filter((_, i) => i % 3 === 0).map((p) => p.name));
  const { app, nextDay } = await setup(t, {
    submissions: async () => list.filter((p) => !keep.has(p.name)).map((problem) => ({ verdict: 'OK', problem })),
  });
  let s = await app.setup({ handle: 'someone', level: 1200 });
  for (let i = 0; i < 8; i++) { assert.ok(keep.has(s.task.name)); nextDay(); s = await app.open(); }
});

test('checking submissions finds the accepted one and counts wrong tries', async (t) => {
  const subs = [];
  const { app, clock } = await setup(t, { submissions: async () => subs });
  const s = await app.setup({ handle: 'someone', level: 1200 });
  await app.start({ date: s.today });
  const at = (min) => Math.round((clock.at + min * 60000) / 1000);
  const problem = { contestId: s.task.contestId, index: s.task.index, name: s.task.name };
  subs.push({ verdict: 'OK', problem, creationTimeSeconds: at(42) }, { verdict: 'WRONG_ANSWER', problem, creationTimeSeconds: at(20) });
  assert.deepEqual(await app.check({ date: s.today }), { submitted: 2, accepted: true, wrong: 1, minutes: 42 });
});

test('a Codeforces outage still gives a problem from the saved list', async (t) => {
  const { app, make, codeforces, clock } = await setup(t);
  await app.setup({ handle: 'someone', level: 1200 });
  const down = async () => { throw new CodeforcesError('down'); };
  Object.assign(codeforces, { problems: down, submissions: down });
  clock.at += 30 * 86400000;
  const s = await make().open();
  assert.ok(s.task);
  assert.match(s.notice, /swap/);
});

test('with no list at all, setup is kept and the problem arrives once it loads', async (t) => {
  const { app, codeforces } = await setup(t, { problems: async () => { throw new CodeforcesError('down'); } });
  const s = await app.setup({ level: 1200 });
  assert.equal(s.configured, true);
  assert.equal(s.task, null);
  codeforces.problems = async () => catalogue;
  assert.ok((await app.open()).task);
});

test('bad input is refused', async (t) => {
  const { app } = await setup(t);
  await assert.rejects(app.setup({ level: 'x' }), /starting level/);
  const s = await app.setup({ level: 1200 });
  await assert.rejects(app.log({ date: s.today, outcome: 'constructor' }), /how it went/);
  await assert.rejects(app.log({ date: s.today, outcome: 'solved', minutes: -1 }), /Minutes/);
  await assert.rejects(app.log({ date: '2020-01-01', outcome: 'solved' }), /no problem/);
  await assert.rejects(app.settings({ challenge: 'toString' }), /Unknown/);
});

test('the server refuses other hosts and cross-site form posts', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cp-practice-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const server = createHttp(createServices({ dataDir: dir, codeforces: { problems: async () => catalogue } }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}`;
  assert.equal((await fetch(`${url}/`)).status, 200);
  assert.equal((await fetch(`${url}/api/state`)).status, 401);
  assert.equal((await fetch(`${url}/api/setup`, { method: 'POST', body: '{"level":800}' })).status, 415);
  assert.equal((await fetch(`${url}/../server.js`)).status, 404);
  const { request } = await import('node:http');
  const status = await new Promise((resolve) => request({ port, host: '127.0.0.1', path: '/api/state', headers: { host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); }).end());
  assert.equal(status, 403);
});
