import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { createHttp } from '../server.js';
import { explain } from '../src/picker.js';
import { flatBaseline, replay } from '../src/rating.js';

const TAGS = ['implementation', 'greedy', 'dp', 'graphs', 'math', 'trees'];
const list = Array.from({ length: 1800 }, (_, i) => ({
  contestId: 1000 + i, index: 'A', name: `Problem ${i}`, rating: 800 + (i % 15) * 100, tags: [TAGS[Math.floor(i / 15) % TAGS.length]],
}));

function setup() {
  const files = {};
  const clock = { at: new Date(2026, 0, 10, 23, 50).getTime() };
  const app = createApp({
    now: () => clock.at,
    store: { read: async (n) => structuredClone(files[n] ?? null), write: async (n, v) => { files[n] = structuredClone(v); } },
    codeforces: {
      problems: async () => ({ problems: list, problemStatistics: [] }),
      user: async (handle) => ({ handle, rating: 1500 }),
      submissions: async () => list.slice(0, 600).map((problem) => ({ verdict: 'OK', problem })),
    },
  });
  return { app, clock, files, midnight: () => { clock.at += 20 * 60000; } };
}

test('saving a result just after midnight also brings the new day’s problem', async () => {
  const { app, midnight } = setup();
  const s = await app.setup({ level: 1200 });
  midnight();
  const after = await app.log({ date: s.today, outcome: 'solved' });
  assert.notEqual(after.today, s.today);
  assert.equal(after.task?.date, after.today);
  assert.equal(after.tasks.find((t) => t.date === s.today).outcome, 'solved');
});

test('changing a setting just after midnight also brings the new day’s problem', async () => {
  const { app, midnight } = setup();
  await app.setup({ level: 1200 });
  midnight();
  assert.ok((await app.settings({ challenge: 'stretch' })).task);
});

test('a page left open overnight cannot swap the new problem by mistake', async () => {
  const { app, midnight } = setup();
  const s = await app.setup({ level: 1200 });
  midnight();
  const next = await app.open();
  await assert.rejects(app.swap({ date: s.today }), /earlier day/);
  assert.equal((await app.open()).task.key, next.task.key);
});

test('setting a new starting level starts its uncertainty from that day', async () => {
  const { app, clock } = setup();
  await app.setup({ level: 1200 });
  const asIfNew = setup();
  clock.at += 120 * 86400000;
  asIfNew.clock.at = clock.at;
  const a = await app.setup({ level: 1200, handle: 'someone' });
  const b = await asIfNew.app.setup({ level: 1200, handle: 'someone' });
  assert.ok(b.skills.some((x) => x.rd < 200));
  assert.deepEqual(a.skills.map((x) => x.rd), b.skills.map((x) => x.rd));
});

test('results older than the starting point do not age an area again', () => {
  const skills = flatBaseline(1200);
  skills.dp.rd = 120;
  const old = { date: '2026-01-01', outcome: 'solved', rating: 1200, tags: ['dp'], focus: 'dp' };
  const r = replay({ date: '2026-06-01', skills }, [old], '2026-06-01');
  assert.ok(r.skills.dp.rd <= 120, `rd is ${r.skills.dp.rd}`);
});

test('the reason never claims an area is the weakest', () => {
  assert.doesNotMatch(explain({ id: 'dp', gap: 133, idle: 20, rd: 100 }), /most/);
});

test('notes survive being split across network packets', async (t) => {
  let got;
  const accounts = { userFor: async (token) => (token === 'ok' ? { id: 'u', username: 'u' } : null) };
  const server = createHttp({ accounts, appFor: () => ({ log: async (body) => { got = body.notes; return {}; } }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const bytes = Buffer.from(JSON.stringify({ notes: 'naïve 二分' }));
  const cut = bytes.indexOf(Buffer.from('分')) + 1;
  await new Promise((resolve, reject) => {
    const req = request({ port: server.address().port, host: '127.0.0.1', method: 'POST', path: '/api/log', headers: { 'content-type': 'application/json', cookie: 'sid=ok' } }, (r) => { r.resume(); r.on('end', resolve); });
    req.on('error', reject);
    req.write(bytes.subarray(0, cut));
    setTimeout(() => req.end(bytes.subarray(cut)), 50);
  });
  assert.equal(got, 'naïve 二分');
});

test('the server starts when reached through a symlink', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cp-practice-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await symlink(fileURLToPath(new URL('..', import.meta.url)), join(dir, 'link'));
  const out = await new Promise((resolve) => {
    const child = execFile('node', [join(dir, 'link', 'server.js')], { env: { ...process.env, PORT: '0', CP_DATA_DIR: dir } }, () => resolve(''));
    child.stdout.on('data', (d) => { resolve(String(d)); child.kill(); });
  });
  assert.match(out, /running/);
});
