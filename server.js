import { createServer } from 'node:http';
import { realpathSync } from 'node:fs';
import { chmod, mkdir, readFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createStore } from './src/store.js';
import { CodeforcesError, createCodeforces } from './src/codeforces.js';
import { UserError, createApp } from './src/app.js';
import { SESSION_DAYS, createAccounts } from './src/accounts.js';
import { createCatalogue } from './src/catalogue.js';
import { GoogleError, createGoogle } from './src/google.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/backend.js': ['backend.js', 'text/javascript; charset=utf-8'],
};
for (const f of ['inter-latin', 'inter-latin-ext', 'inter-tight-latin', 'inter-tight-latin-ext']) FILES[`/fonts/${f}.woff2`] = [`fonts/${f}.woff2`, 'font/woff2'];
const ACTIONS = ['setup', 'settings', 'start', 'swap', 'log', 'check', 'exportBackup', 'importBackup'];
const COOKIE = 'sid';
const GOOGLE_COOKIE = 'g_state';
const GOOGLE_CALLBACK = '/auth/google/callback';

async function readJson(req, limit) {
  req.setEncoding('utf8'); // keeps characters split across packets intact
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new UserError('That request is too large.');
  }
  try {
    const value = JSON.parse(body || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    throw new UserError('That request was not valid JSON.');
  }
}

function cookieValue(req, wanted) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === wanted) return value.join('=');
  }
  return null;
}
const tokenFrom = (req) => cookieValue(req, COOKIE);

function setCookie(req, name, value, { path = '/', age }) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${name}=${value ?? ''}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${value ? age : 0}${secure}`;
}
const cookie = (req, token) => setCookie(req, COOKIE, token, { age: SESSION_DAYS * 86400 });
const googleCookie = (req, state) => setCookie(req, GOOGLE_COOKIE, state, { path: GOOGLE_CALLBACK, age: 600 });

// What Settings needs to know about how the account logs in.
const accountOf = (user) => ({ google: user.google, password: user.password });

/**
 * localOnly: refuse requests addressed to any other host name, so a website
 * cannot reach a server that only listens on this computer (DNS rebinding).
 */
export function createHttp({ accounts, appFor, google = null, localOnly = true }) {
  return createServer(async (req, res) => {
    const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' };
    const send = (status, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, { ...headers, 'content-type': type });
      res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
    };
    try {
      const host = req.headers.host ?? '';
      if (localOnly && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return send(403, { error: 'Open this app at localhost.' });
      const url = new URL(req.url, 'http://localhost');
      const { pathname } = url;

      if (req.method === 'GET' && FILES[pathname]) {
        const [name, type] = FILES[pathname];
        return send(200, await readFile(join(root, 'public', name)), type);
      }
      if (req.method === 'GET' && pathname === GOOGLE_CALLBACK) {
        // Google sends the browser back here. Problems are shown as a fixed message on the page.
        let notice = null;
        let place = '';
        try {
          if (!google) throw new GoogleError('off');
          const { context, profile } = await google.finish(Object.fromEntries(url.searchParams), cookieValue(req, GOOGLE_COOKIE));
          if (context.mode === 'link') {
            const current = await accounts.userFor(tokenFrom(req));
            if (current?.id !== context.userId) throw new GoogleError('expired');
            await accounts.linkGoogle(context.userId, profile);
            notice = 'linked';
            place = '#settings';
          } else {
            const { token } = await accounts.googleLogin(profile);
            headers['set-cookie'] = [cookie(req, token)];
          }
        } catch (err) {
          if (!(err instanceof GoogleError || (err instanceof UserError && err.code))) throw err;
          if (err instanceof GoogleError && !['expired', 'cancelled', 'off'].includes(err.code)) console.error(`Google sign-in: ${err.message}`);
          notice = err.code;
        }
        headers['set-cookie'] = [...(headers['set-cookie'] ?? []), googleCookie(req, null)];
        res.writeHead(303, { ...headers, location: `/${notice ? `?google=${notice}` : ''}${place}` });
        return res.end();
      }
      if (!pathname.startsWith('/api/')) return send(404, { error: 'Not found.' });
      const action = pathname.slice(5);

      let body = {};
      if (req.method === 'POST') {
        // Browsers only send JSON from another site after asking permission, which is never given.
        if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return send(415, { error: 'Send JSON.' });
        const origin = req.headers.origin;
        if (origin && origin !== 'null' && new URL(origin).host !== host) return send(403, { error: 'Requests from other sites are refused.' });
        body = await readJson(req, action === 'importBackup' ? 20e6 : 100000); // backups can be large
      } else if (req.method !== 'GET' || action !== 'state') {
        return send(404, { error: 'Not found.' });
      }

      if (action === 'signup' || action === 'login') {
        const { token, user } = await accounts[action](body);
        headers['set-cookie'] = cookie(req, token);
        return send(200, { user: user.username });
      }
      const token = tokenFrom(req);
      const startGoogle = (context) => {
        if (!google) throw new UserError('Google sign-in is not set up on this server.');
        const home = new URL(google.redirectUri);
        // The cookie that proves who started the sign-in only reaches the address Google returns to.
        if (home.host !== host) throw new UserError(`To use Google, open the app at ${home.origin}.`);
        let started;
        try {
          started = google.start(context);
        } catch (err) {
          if (err instanceof GoogleError) throw new UserError('Too many sign-ins are in progress. Try again in a few minutes.');
          throw err;
        }
        headers['set-cookie'] = googleCookie(req, started.state);
        return send(200, { url: started.url });
      };
      if (action === 'google/start' && body.mode !== 'link') return startGoogle({ mode: 'login' });
      if (action === 'logout') {
        await accounts.logout(token);
        headers['set-cookie'] = cookie(req, null);
        return send(200, {});
      }

      const user = await accounts.userFor(token);
      if (!user) {
        if (token) headers['set-cookie'] = cookie(req, null);
        return send(401, { error: 'Log in to continue.', login: true, signups: await accounts.signupsOpen(), first: !(await accounts.hasUsers()), google: Boolean(google) });
      }
      if (user.renew) headers['set-cookie'] = cookie(req, token);

      if (action === 'password') {
        await accounts.changePassword(user.id, token, body);
        return send(200, {});
      }
      if (action === 'google/start') return startGoogle({ mode: 'link', userId: user.id });
      if (action === 'google/unlink') {
        await accounts.unlinkGoogle(user.id);
        return send(200, {});
      }
      const app = appFor(user);
      const extra = { user: user.username, account: accountOf(user), googleAvailable: Boolean(google) };
      if (action === 'state') return send(200, { ...(await app.open()), ...extra });
      if (ACTIONS.includes(action)) return send(200, { ...(await app[action](body)), ...extra });
      send(404, { error: 'Not found.' });
    } catch (err) {
      if (err instanceof UserError) return send(400, { error: err.message });
      if (err instanceof CodeforcesError) return send(502, { error: err.message });
      if (err instanceof TypeError && err.code === 'ERR_INVALID_URL') return send(400, { error: 'Bad request.' });
      console.error(err);
      send(500, { error: 'Something went wrong. Details are in the terminal.' });
    }
  });
}

export function createServices({ dataDir, codeforces = createCodeforces(), signups = true, now = Date.now, google = null }) {
  const shared = createStore(dataDir);
  const catalogue = createCatalogue({ store: shared, codeforces, now });
  const apps = new Map();
  const userDir = (id) => join(dataDir, 'users', id);

  // Progress saved before accounts existed goes to the first account.
  async function onFirstUser(user) {
    if (!(await shared.read('state'))) return;
    await mkdir(userDir(user.id), { recursive: true, mode: 0o700 });
    await rename(join(dataDir, 'state.json'), join(userDir(user.id), 'state.json'));
    await chmod(join(userDir(user.id), 'state.json'), 0o600);
    return () => rename(join(userDir(user.id), 'state.json'), join(dataDir, 'state.json'));
  }

  const accounts = createAccounts({ store: shared, now, signups, onFirstUser });
  const appFor = (user) => {
    if (!apps.has(user.id)) apps.set(user.id, createApp({ store: createStore(userDir(user.id)), codeforces, catalogue, now }));
    return apps.get(user.id);
  };
  return { accounts, appFor, google: google && createGoogle({ ...google, now }) };
}

// Reads settings such as Google credentials from a .env file next to this one, if there is one.
function loadSettings() {
  try {
    process.loadEnvFile(join(root, '.env'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

const isMain = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  loadSettings();
  const port = Number(process.env.PORT ?? 4321);
  const host = process.env.HOST ?? '127.0.0.1';
  const localOnly = ['127.0.0.1', 'localhost'].includes(host);
  const signups = process.env.SIGNUPS !== 'closed';
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = process.env;
  if (Boolean(clientId) !== Boolean(clientSecret)) console.warn('Google sign-in is off: set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.');
  const publicUrl = (process.env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/+$/, '');
  const google = clientId && clientSecret ? { clientId, clientSecret, redirectUri: `${publicUrl}${GOOGLE_CALLBACK}` } : null;
  const services = createServices({ dataDir: process.env.CP_DATA_DIR ?? join(root, 'data'), signups, google });
  const server = createHttp({ ...services, localOnly });
  server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${port} is in use. Try: PORT=${port + 1} npm start` : err.message);
    process.exit(1);
  });
  server.listen(port, host, () => {
    const { port: actual } = server.address();
    console.log(`Daily problem is running at http://localhost:${actual}`);
    if (google) console.log(`Google sign-in is on. Its redirect URI is ${google.redirectUri}`);
    if (!localOnly) console.log(`Other devices can reach it on port ${actual}. ${signups ? 'Anyone who can reach it can create an account.' : 'New accounts are turned off.'}`);
  });
}
