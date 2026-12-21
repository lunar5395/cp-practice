import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createAccounts } from '../src/accounts.js';
import { createStore } from '../src/store.js';
import { createApp } from '../src/app.js';
import { createHttp, createServices } from '../server.js';

const DAY = 86400000;
const list = Array.from({ length: 900 }, (_, i) => ({
  contestId: 1000 + i, index: 'A', name: `Problem ${i}`, rating: 800 + (i % 15) * 100, tags: [['greedy', 'dp', 'math'][i % 3]],
}));
const codeforces = { problems: async () => ({ problems: list, problemStatistics: [] }) };

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'cp-practice-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function accountsIn(t, options = {}) {
  const dir = await tempDir(t);
  const clock = { at: Date.UTC(2026, 0, 1) };
  return { dir, clock, accounts: createAccounts({ store: createStore(dir), now: () => clock.at, ...options }) };
}

test('sign up, log in, and the password is never stored', async (t) => {
  const { dir, accounts } = await accountsIn(t);
  const { token, user } = await accounts.signup({ username: 'Alice', password: 'correct horse' });
  assert.equal((await accounts.userFor(token)).id, user.id);
  const saved = await readFile(join(dir, 'users.json'), 'utf8');
  assert.doesNotMatch(saved, /correct horse/);
  assert.doesNotMatch(await readFile(join(dir, 'sessions.json'), 'utf8'), new RegExp(token));
  assert.equal((await stat(join(dir, 'users.json'))).mode & 0o777, 0o600);
  const again = await accounts.login({ username: 'alice', password: 'correct horse' });
  assert.equal((await accounts.userFor(again.token)).username, 'Alice');
});

test('signup is checked', async (t) => {
  const { accounts } = await accountsIn(t);
  await accounts.signup({ username: 'alice', password: 'password1' });
  await assert.rejects(accounts.signup({ username: 'ALICE', password: 'password1' }), /taken/);
  await assert.rejects(accounts.signup({ username: 'a b', password: 'password1' }), /Usernames/);
  await assert.rejects(accounts.signup({ username: ['bob'], password: 'password1' }), /Usernames/);
  await assert.rejects(accounts.signup({ username: 'bob', password: 'short' }), /8 characters/);
  await assert.rejects(accounts.signup({ username: 'bob', password: 12345678 }), /8 characters/);
});

test('two signups at once cannot take the same name', async (t) => {
  const { accounts } = await accountsIn(t);
  const r = await Promise.allSettled([accounts.signup({ username: 'sam', password: 'password1' }), accounts.signup({ username: 'Sam', password: 'password2' })]);
  assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
});

test('wrong passwords and unknown names give the same answer, and repeated failures are slowed', async (t) => {
  const { accounts, clock } = await accountsIn(t);
  await accounts.signup({ username: 'alice', password: 'password1' });
  await assert.rejects(accounts.login({ username: 'alice', password: 'nope' }), /^Error: Wrong username or password\.$/);
  await assert.rejects(accounts.login({ username: 'nobody', password: 'nope' }), /^Error: Wrong username or password\.$/);
  await assert.rejects(accounts.login({}), /Wrong username/);
  for (let i = 0; i < 9; i++) await assert.rejects(accounts.login({ username: 'alice', password: 'nope' }));
  await assert.rejects(accounts.login({ username: 'alice', password: 'password1' }), /Too many failed attempts\. Try again in 15 minutes/);
  clock.at += 16 * 60000;
  assert.ok((await accounts.login({ username: 'alice', password: 'password1' })).token);
});

test('sessions end at logout, and after 30 days away but not with daily use', async (t) => {
  const { accounts, clock } = await accountsIn(t);
  const { token } = await accounts.signup({ username: 'alice', password: 'password1' });
  for (let i = 0; i < 40; i++) {
    clock.at += DAY;
    assert.ok(await accounts.userFor(token), `day ${i}`);
  }
  clock.at += 31 * DAY;
  assert.equal(await accounts.userFor(token), null);
  const second = (await accounts.login({ username: 'alice', password: 'password1' })).token;
  await accounts.logout(second);
  assert.equal(await accounts.userFor(second), null);
  assert.equal(await accounts.userFor('made-up'), null);
  assert.equal(await accounts.userFor(''), null);
});

test('changing the password logs out other devices but not this one', async (t) => {
  const { accounts } = await accountsIn(t);
  const { token, user } = await accounts.signup({ username: 'alice', password: 'password1' });
  const other = (await accounts.login({ username: 'alice', password: 'password1' })).token;
  await assert.rejects(accounts.changePassword(user.id, token, { current: 'wrong', password: 'password2' }), /current password is wrong/);
  await assert.rejects(accounts.changePassword(user.id, token, { current: 'password1', password: 'x' }), /8 characters/);
  await accounts.changePassword(user.id, token, { current: 'password1', password: 'password2' });
  assert.ok(await accounts.userFor(token));
  assert.equal(await accounts.userFor(other), null);
  await assert.rejects(accounts.login({ username: 'alice', password: 'password1' }));
  assert.ok(await accounts.login({ username: 'alice', password: 'password2' }));
});

test('signups can be turned off after the first account', async (t) => {
  const { accounts } = await accountsIn(t, { signups: false });
  assert.ok(await accounts.signupsOpen());
  await accounts.signup({ username: 'owner', password: 'password1' });
  assert.equal(await accounts.signupsOpen(), false);
  await assert.rejects(accounts.signup({ username: 'guest', password: 'password1' }), /turned off/);
});

test('the reset script sets a new password and ends sessions', async (t) => {
  const { dir, accounts } = await accountsIn(t);
  const { token } = await accounts.signup({ username: 'alice', password: 'password1' });
  const script = fileURLToPath(new URL('../scripts/reset-password.js', import.meta.url));
  const run = (name, input) => new Promise((resolve) => {
    const child = execFile('node', [script, name], { env: { ...process.env, CP_DATA_DIR: dir } }, (err, out, errOut) => resolve({ code: err?.code ?? 0, out, errOut }));
    child.stdin.end(input);
  });
  assert.match((await run('ALICE', 'brand new pass\n')).out, /Password changed for alice/);
  assert.equal(await accounts.userFor(token), null);
  assert.ok(await accounts.login({ username: 'alice', password: 'brand new pass' }));
  const missing = await run('bob', 'brand new pass\n');
  assert.equal(missing.code, 1);
  assert.match(missing.errOut, /no account called "bob"/);
});

// ---- Through the web server ----

async function serve(t, dir) {
  const server = createHttp(createServices({ dataDir: dir, codeforces }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = (cookie = '') => {
    const call = async (path, body, headers = {}) => {
      const res = await fetch(`${base}/api/${path}`, body === undefined ? { headers: { cookie, ...headers } }
        : { method: 'POST', headers: { 'content-type': 'application/json', cookie, ...headers }, body: JSON.stringify(body) });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json(), set };
    };
    return { call, cookie: () => cookie };
  };
  return client;
}

test('each account has its own progress, and logged-out requests are refused', async (t) => {
  const dir = await tempDir(t);
  const client = await serve(t, dir);
  const anon = client();
  const first = await anon.call('state');
  assert.equal(first.status, 401);
  assert.equal(first.body.first, true);
  assert.equal((await anon.call('log', { date: '2026-01-01', outcome: 'solved' })).status, 401);

  const a = client();
  const signed = await a.call('signup', { username: 'alice', password: 'password1' });
  assert.match(signed.set, /^sid=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/);
  const b = client();
  await b.call('signup', { username: 'bob', password: 'password1' });
  assert.equal((await client().call('state')).body.first, false);

  let sa = (await a.call('setup', { level: 1200 })).body;
  assert.equal(sa.user, 'alice');
  sa = (await a.call('log', { date: sa.today, outcome: 'solved', notes: 'alice only' })).body;
  const sb = (await b.call('state')).body;
  assert.equal(sb.user, 'bob');
  assert.equal(sb.configured, false);

  await a.call('logout', {});
  assert.equal(a.cookie(), 'sid=');
  assert.equal((await a.call('state')).status, 401);
  await a.call('login', { username: 'Alice', password: 'password1' });
  assert.equal((await a.call('state')).body.tasks[0].notes, 'alice only');
});

test('requests from other sites are refused', async (t) => {
  const client = await serve(t, await tempDir(t));
  const a = client();
  await a.call('signup', { username: 'alice', password: 'password1' });
  assert.equal((await a.call('setup', { level: 1200 }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await a.call('setup', { level: 1200 }, { origin: 'not a url' })).status, 400);
  assert.equal((await client().call('login', { username: 'alice', password: 'password1' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await a.call('state', undefined)).body.configured, false, 'nothing was changed');
});

test('progress from before accounts moves to the first account only', async (t) => {
  const dir = await tempDir(t);
  // Saved the way the app did before accounts: straight into the data folder.
  const before = createApp({ store: createStore(dir), codeforces });
  const old = await before.setup({ level: 1400 });
  await before.settings({ challenge: 'stretch' });
  const client = await serve(t, dir);
  const a = client();
  await a.call('signup', { username: 'alice', password: 'password1' });
  const b = client();
  await b.call('signup', { username: 'bob', password: 'password1' });
  const s = (await a.call('state')).body;
  assert.equal(s.configured, true);
  assert.equal(s.settings.challenge, 'stretch');
  assert.equal(s.task.key, old.task.key);
  assert.equal((await b.call('state')).body.configured, false);
  await assert.rejects(stat(join(dir, 'state.json')));
  const [owner] = JSON.parse(await readFile(join(dir, 'users.json'), 'utf8'));
  assert.equal((await stat(join(dir, 'users', owner.id, 'state.json'))).mode & 0o777, 0o600);
});
