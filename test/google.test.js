import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createHttp, createServices } from '../server.js';
import { createApp } from '../src/app.js';
import { createStore } from '../src/store.js';

const CLIENT = 'client-123.apps.googleusercontent.com';
const list = Array.from({ length: 900 }, (_, i) => ({
  contestId: 1000 + i, index: 'A', name: `Problem ${i}`, rating: 800 + (i % 15) * 100, tags: [['greedy', 'dp', 'math'][i % 3]],
}));
const codeforces = { problems: async () => ({ problems: list, problemStatistics: [] }) };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

// Stands in for Google's token endpoint, and checks what the app sends it.
function fakeGoogle() {
  const codes = new Map();
  const google = {
    down: false,
    refuse: false,
    issue(params, claims) {
      const code = randomBytes(8).toString('hex');
      codes.set(code, { params, claims });
      return code;
    },
    async fetch(url, { method, body }) {
      if (google.down) throw new TypeError('fetch failed');
      assert.equal(url, 'https://oauth2.googleapis.com/token');
      assert.equal(method, 'POST');
      const form = Object.fromEntries(body);
      const grant = codes.get(form.code);
      codes.delete(form.code);
      const json = (status, value) => ({ ok: status === 200, status, json: async () => value });
      if (google.refuse || !grant) return json(400, { error: 'invalid_grant' });
      assert.equal(form.client_id, CLIENT);
      assert.equal(form.client_secret, 'shh');
      assert.equal(form.grant_type, 'authorization_code');
      assert.equal(form.redirect_uri, grant.params.redirect_uri);
      // PKCE: the verifier must match the challenge sent at the start.
      if (createHash('sha256').update(form.code_verifier).digest('base64url') !== grant.params.code_challenge) return json(400, { error: 'invalid_grant' });
      const claims = { iss: 'https://accounts.google.com', aud: CLIENT, exp: Math.floor(Date.now() / 1000) + 3600, nonce: grant.params.nonce, ...grant.claims };
      return json(200, { id_token: `${b64({ alg: 'RS256' })}.${b64(claims)}.c2ln` });
    },
  };
  return google;
}

async function serve(t, { signups = true, withGoogle = true, setupDir } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'cp-practice-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  if (setupDir) await setupDir(dir);
  const google = fakeGoogle();
  const clock = { offset: 0 };
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const services = createServices({
    dataDir: dir, codeforces, signups, now: () => Date.now() + clock.offset,
    google: withGoogle && { clientId: CLIENT, clientSecret: 'shh', redirectUri: `http://localhost:${server.address().port}/auth/google/callback`, fetch: google.fetch },
  });
  server.on('request', (req, res) => handler.emit('request', req, res));
  const handler = createHttp(services);
  t.after(() => server.close());
  const port = server.address().port;
  // The redirect address has to name the real port, which is only known now.
  const base = `http://localhost:${port}`;
  return { dir, google, clock, base, port, fixPort: (s) => s.replace('PORT', port) };
}

// A browser: keeps cookies, and can go through Google.
function browser({ base, google, fixPort }) {
  const jar = new Map();
  const keep = (res) => {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split('; ');
      const [name, value] = pair.split('=');
      if (attrs.includes('Max-Age=0') || !value) jar.delete(name);
      else jar.set(name, value);
    }
  };
  const cookies = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const b = {
    jar,
    async call(path, body, headers = {}) {
      const res = await fetch(`${base}/api/${path}`, body === undefined ? { headers: { cookie: cookies(), ...headers } }
        : { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookies(), ...headers }, body: JSON.stringify(body) });
      keep(res);
      return { status: res.status, body: await res.json() };
    },
    async start(mode = 'login') {
      const r = await b.call('google/start', { mode });
      assert.equal(r.status, 200, r.body.error);
      const url = new URL(r.body.url);
      assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
      const params = Object.fromEntries(url.searchParams);
      assert.equal(params.redirect_uri, fixPort('http://localhost:PORT/auth/google/callback'));
      assert.equal(params.code_challenge_method, 'S256');
      assert.equal(params.scope, 'openid email profile');
      return params;
    },
    async back(query) {
      const res = await fetch(`${base}/auth/google/callback?${new URLSearchParams(query)}`, { redirect: 'manual', headers: { cookie: cookies() } });
      keep(res);
      assert.equal(res.status, 303);
      return res.headers.get('location');
    },
    async google(claims, mode) {
      const params = await b.start(mode);
      return b.back({ state: params.state, code: google.issue(params, claims) });
    },
  };
  return b;
}

const ANA = { sub: '1001', email: 'ana.lee@example.com', email_verified: true };

test('a new Google user gets an account and comes back to the same one', async (t) => {
  const s = await serve(t);
  const a = browser(s);
  assert.equal((await a.call('state')).body.google, true);
  assert.equal(await a.google(ANA), '/');
  assert.equal(a.jar.has('g_state'), false, 'the one-time cookie is cleared');
  const st = (await a.call('state')).body;
  assert.equal(st.user, 'ana.lee');
  assert.deepEqual(st.account, { google: 'ana.lee@example.com', password: false });
  await a.call('setup', { level: 1200 });

  const again = browser(s);
  await again.google({ ...ANA, email: 'ana@example.net' });
  const st2 = (await again.call('state')).body;
  assert.equal(st2.user, 'ana.lee');
  assert.equal(st2.configured, true);
  assert.equal(st2.account.google, 'ana@example.net');
});

test('usernames from Google addresses never clash', async (t) => {
  const s = await serve(t);
  await browser(s).call('signup', { username: 'ana.lee', password: 'password1' });
  const a = browser(s);
  await a.google(ANA);
  assert.equal((await a.call('state')).body.user, 'ana.lee2');
  const b = browser(s);
  await b.google({ sub: '7', email: 'x@y.z', email_verified: true });
  assert.equal((await b.call('state')).body.user, 'user');
  const c = browser(s);
  await c.google({ sub: '8' });
  assert.equal((await c.call('state')).body.user, 'user2');
});

test('an unverified email is not shown as the connected address', async (t) => {
  const s = await serve(t);
  const a = browser(s);
  await a.google({ sub: '9', email: 'someone@example.org', email_verified: false });
  assert.equal((await a.call('state')).body.account.google, 'your Google account');
});

test('connecting Google to a password account, and the rules around it', async (t) => {
  const s = await serve(t);
  const a = browser(s);
  await a.call('signup', { username: 'marta', password: 'password1' });
  await a.call('setup', { level: 1400 });
  assert.equal(await a.google(ANA, 'link'), '/?google=linked#settings');
  assert.equal((await a.call('state')).body.account.google, 'ana.lee@example.com');

  const elsewhere = browser(s);
  await elsewhere.google(ANA);
  const st = (await elsewhere.call('state')).body;
  assert.equal(st.user, 'marta');
  assert.equal(st.configured, true);

  const other = browser(s);
  await other.call('signup', { username: 'other', password: 'password1' });
  assert.equal(await other.google(ANA, 'link'), '/?google=taken');
  assert.equal((await other.call('state')).body.account.google, null);

  await a.call('google/unlink', {});
  assert.equal((await a.call('state')).body.account.google, null);
  const fresh = browser(s);
  await fresh.google(ANA);
  assert.notEqual((await fresh.call('state')).body.user, 'marta', 'a disconnected Google account no longer reaches it');
});

test('a Google-only account can set a password, and only then disconnect', async (t) => {
  const s = await serve(t);
  const a = browser(s);
  await a.google(ANA);
  const wrong = await browser(s).call('login', { username: 'ana.lee', password: '' });
  assert.equal(wrong.body.error, 'Wrong username or password.');
  assert.match((await a.call('google/unlink', {})).body.error, /Set a password first/);
  assert.equal((await a.call('password', { password: 'password1' })).status, 200);
  assert.equal((await browser(s).call('login', { username: 'ana.lee', password: 'password1' })).status, 200);
  assert.equal((await a.call('google/unlink', {})).status, 200);
  assert.match((await a.call('password', { current: 'nope', password: 'password2' })).body.error, /current password is wrong/);
});

test('a sign-in is refused unless this browser started it, once, recently', async (t) => {
  const s = await serve(t);
  const a = browser(s);
  const params = await a.start();
  const code = s.google.issue(params, ANA);

  // Another browser cannot finish it: this is how someone would log you in to their account.
  assert.equal(await browser(s).back({ state: params.state, code }), '/?google=expired');
  // The state was used up by that attempt.
  assert.equal(await a.back({ state: params.state, code }), '/?google=expired');

  const p2 = await a.start();
  assert.equal(await a.back({ state: 'made-up', code: s.google.issue(p2, ANA) }), '/?google=expired');
  assert.equal(await a.back({}), '/?google=expired');

  const p3 = await a.start();
  s.clock.offset = 11 * 60000;
  assert.equal(await a.back({ state: p3.state, code: s.google.issue(p3, ANA) }), '/?google=expired');
  assert.equal((await a.call('state')).status, 401, 'nobody got logged in');
});

test('Google’s answer is checked', async (t) => {
  const s = await serve(t);
  const a = browser(s);
  const errors = [];
  t.mock.method(console, 'error', (m) => errors.push(m));
  const tries = [
    [{ ...ANA, aud: 'someone-else' }, 'failed'],
    [{ ...ANA, iss: 'https://evil.example' }, 'failed'],
    [{ ...ANA, nonce: 'other' }, 'failed'],
    [{ ...ANA, exp: Math.floor(Date.now() / 1000) - 10 }, 'failed'],
    [{ ...ANA, sub: '' }, 'failed'],
  ];
  for (const [claims, code] of tries) assert.equal(await a.google(claims), `/?google=${code}`);
  assert.deepEqual(errors.map((e) => e.replace(/.*rejected: /, '')), ['token is for another app.', 'wrong issuer.', 'nonce does not match.', 'token has expired.', 'no user id.']);

  let p = await a.start();
  assert.equal(await a.back({ state: p.state, error: 'access_denied' }), '/?google=cancelled');
  p = await a.start();
  assert.equal(await a.back({ state: p.state, code: 'not-issued' }), '/?google=failed');
  s.google.down = true;
  p = await a.start();
  assert.equal(await a.back({ state: p.state, code: s.google.issue(p, ANA) }), '/?google=unreachable');
  assert.equal((await a.call('state')).status, 401);
});

test('connecting cannot be finished in a different session', async (t) => {
  const s = await serve(t);
  const a = browser(s);
  await a.call('signup', { username: 'marta', password: 'password1' });
  const params = await a.start('link');
  await a.call('logout', {});
  await a.call('signup', { username: 'intruder', password: 'password1' });
  assert.equal(await a.back({ state: params.state, code: s.google.issue(params, ANA) }), '/?google=expired');
  const fresh = browser(s);
  await fresh.google(ANA);
  assert.equal((await fresh.call('state')).body.user, 'ana.lee', 'neither account was connected');
});

test('with signups closed, only connected Google accounts can log in', async (t) => {
  const s = await serve(t, { signups: false });
  const a = browser(s);
  await a.call('signup', { username: 'owner', password: 'password1' });
  await a.google(ANA, 'link');
  assert.equal(await browser(s).google({ sub: '555' }), '/?google=closed');
  const b = browser(s);
  assert.equal(await b.google(ANA), '/');
  assert.equal((await b.call('state')).body.user, 'owner');
});

test('the first account made with Google takes over earlier progress', async (t) => {
  const s = await serve(t, {
    setupDir: async (dir) => createApp({ store: createStore(dir), codeforces }).setup({ level: 1600 }),
  });
  const a = browser(s);
  await a.google(ANA);
  const st = (await a.call('state')).body;
  assert.equal(st.configured, true);
  assert.equal(st.settings.level, 1600);
  await assert.rejects(stat(join(s.dir, 'state.json')));
});

test('Google sign-in needs the address Google returns to, and setup', async (t) => {
  const s = await serve(t);
  const r = await fetch(`http://127.0.0.1:${s.port}/api/google/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.match((await r.json()).error, new RegExp(`open the app at http://localhost:${s.port}`));

  const off = await serve(t, { withGoogle: false });
  const b = browser(off);
  assert.equal((await b.call('state')).body.google, false);
  assert.match((await b.call('google/start', { mode: 'login' })).body.error, /not set up/);
  assert.equal(await b.back({ state: 'x', code: 'y' }), '/?google=off');
});
