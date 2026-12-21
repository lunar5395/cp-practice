import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { createHttp, createServices } from '../server.js';

const TAGS = ['implementation', 'greedy', 'dp', 'graphs', 'math', 'trees'];
const list = Array.from({ length: 1800 }, (_, i) => ({
  contestId: 1000 + i, index: 'A', name: `Problem ${i}`, rating: 800 + (i % 15) * 100, tags: [TAGS[Math.floor(i / 15) % TAGS.length]],
}));
const codeforces = { problems: async () => ({ problems: list, problemStatistics: [] }), user: async (handle) => ({ handle, rating: 1500 }), submissions: async () => [] };

function memoryApp(clock = { at: new Date(2026, 0, 10, 9).getTime() }) {
  const files = {};
  const store = { read: async (n) => structuredClone(files[n] ?? null), write: async (n, v) => { files[n] = structuredClone(v); } };
  return { app: createApp({ store, codeforces, now: () => clock.at }), files, clock };
}

async function withHistory(days = 12) {
  const m = memoryApp();
  let s = await m.app.setup({ level: 1300 });
  await m.app.settings({ challenge: 'stretch', hideTopic: false });
  for (let i = 0; i < days; i++) {
    if (i === 5) await m.app.swap({ date: s.today });
    await m.app.start({ date: s.today });
    if (i % 4 !== 3) await m.app.log({ date: s.today, outcome: ['solved', 'hint', 'failed'][i % 3], minutes: 20 + i, notes: `day ${i} “notes” ✓` });
    m.clock.at += 86400000;
    s = await m.app.open();
  }
  return { ...m, view: s };
}

const strip = (v) => JSON.parse(JSON.stringify({ ...v, notice: undefined }));

test('a backup restores the same progress somewhere else', async () => {
  const from = await withHistory();
  const { backup } = await from.app.exportBackup();
  const text = JSON.stringify(backup); // it goes through a file

  const to = memoryApp(from.clock);
  const restored = await to.app.importBackup({ backup: JSON.parse(text) });
  assert.deepEqual(strip(restored), strip(await from.app.open()));
  assert.equal(Object.keys(from.files.state.skipped).length, 1, 'the history includes a swap');
  assert.deepEqual(to.files.state.skipped, from.files.state.skipped);
  assert.deepEqual(to.files.state.tasks, from.files.state.tasks);
});

test('importing replaces what was there', async () => {
  const from = await withHistory(3);
  const { backup } = await from.app.exportBackup();
  const to = await withHistory(8);
  const s = await to.app.importBackup({ backup });
  assert.equal(s.tasks.length, from.view.tasks.length + 1, 'plus today’s problem, as this computer is days ahead');
  assert.ok(from.view.tasks.every((t) => s.tasks.some((x) => x.key === t.key)));
});

test('a damaged or foreign file is refused and nothing changes', async () => {
  const from = await withHistory(4);
  const { backup } = await from.app.exportBackup();
  const before = structuredClone(from.files.state);
  const edit = (fn) => { const b = structuredClone(backup); fn(b); return b; };
  const bad = [
    [null, /not a backup/],
    [[], /not a backup/],
    [{ hello: 1 }, /not a backup/],
    [edit((b) => { b.version = 2; }), /newer version/],
    [edit((b) => { b.state = 'x'; }), /damaged \(progress\)/],
    [edit((b) => { b.state.settings.challenge = 'constructor'; }), /settings/],
    [edit((b) => { b.state.settings.level = 99999; }), /settings/],
    [edit((b) => { delete b.state.baseline.skills.dp; }), /starting level/],
    [edit((b) => { b.state.baseline.skills.dp.rating = 'high'; }), /starting level/],
    [edit((b) => { b.state.baseline.source = { kind: 'magic' }; }), /starting level/],
    [edit((b) => { b.state.tasks = {}; }), /problems/],
    [edit((b) => { b.state.tasks[0].outcome = 'toString'; }), /problem 1/],
    [edit((b) => { b.state.tasks[1].focus = '__proto__'; }), /problem 2/],
    [edit((b) => { b.state.tasks[0].date = '2026-13-45'; }), /problem 1/],
    [edit((b) => { b.state.tasks[0].minutes = -5; }), /problem 1/],
    [edit((b) => { b.state.tasks[0].notes = 'x'.repeat(6000); }), /problem 1/],
    [edit((b) => { b.state.tasks[1].date = b.state.tasks[0].date; }), /two problems on one day/],
    [edit((b) => { b.state.solved = { a: 5 }; }), /solved problems/],
  ];
  for (const [file, message] of bad) {
    await assert.rejects(from.app.importBackup({ backup: file }), message, JSON.stringify(file)?.slice(0, 80));
  }
  assert.deepEqual(from.files.state, before);
});

test('unknown fields in a backup are dropped', async () => {
  const from = await withHistory(2);
  const { backup } = await from.app.exportBackup();
  backup.state.extra = 'x';
  backup.state.tasks[0].html = '<script>';
  backup.state.settings.admin = true;
  const to = memoryApp(from.clock);
  await to.app.importBackup({ backup });
  assert.equal(to.files.state.extra, undefined);
  assert.equal(to.files.state.tasks[0].html, undefined);
  assert.equal(to.files.state.settings.admin, undefined);
});

test('there is nothing to export before setup', async () => {
  await assert.rejects(memoryApp().app.exportBackup(), /no progress to export/);
});

test('a year of progress can be imported through the server', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cp-practice-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const server = createHttp(createServices({ dataDir: dir, codeforces }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(`${base}/api/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"username":"amy","password":"password1"}' });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const post = async (path, body) => {
    const r = await fetch(`${base}/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };

  const big = await withHistory(1);
  const { backup } = await big.app.exportBackup();
  const day = backup.state.tasks[0];
  backup.state.tasks = Array.from({ length: 400 }, (_, i) => ({ ...day, date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10), notes: 'n'.repeat(500) }));
  assert.ok(JSON.stringify({ backup }).length > 300000);
  const r = await post('importBackup', { backup });
  assert.equal(r.status, 200, r.body.error);
  assert.equal(r.body.tasks.filter((x) => x.outcome).length, 400);
  assert.equal((await post('exportBackup', {})).body.backup.state.tasks.length, 401);
  assert.equal((await post('log', { notes: 'x'.repeat(200000) })).status, 400, 'other requests keep the small limit');
});

test('the website build contains only what a browser needs', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cp-site-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../scripts/build-site.js', import.meta.url));
  await new Promise((resolve, reject) => execFile('node', [script, dir], (err) => (err ? reject(err) : resolve())));
  assert.deepEqual((await readdir(dir)).sort(), ['app.js', 'backend.js', 'fonts', 'index.html', 'src', 'storage.js', 'style.css']);
  const fonts = (await readdir(join(dir, 'fonts'))).sort();
  assert.ok(fonts.every((f) => /^(LICENSE-[A-Za-z]+\.txt|[a-z-]+\.woff2)$/.test(f)), fonts.join());
  for (const [, url] of (await readFile(join(dir, 'style.css'), 'utf8')).matchAll(/url\(([^)]+)\)/g)) {
    assert.ok(fonts.includes(url.replace('fonts/', '')), `style.css needs ${url}`);
  }
  const src = await readdir(join(dir, 'src'));
  for (const file of ['accounts.js', 'google.js', 'store.js']) assert.ok(!src.includes(file), file);
  assert.match(await readFile(join(dir, 'backend.js'), 'utf8'), /export const local = true/);
  for (const file of src) assert.doesNotMatch(await readFile(join(dir, 'src', file), 'utf8'), /from 'node:/, file);
  assert.doesNotMatch(await readFile(join(dir, 'index.html'), 'utf8'), /(href|src)="\//, 'paths must work under /cp-practice/');
});
