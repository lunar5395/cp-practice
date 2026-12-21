// Accounts, passwords and login sessions. Passwords are kept only as salted
// scrypt hashes, and sessions only as hashes of their tokens. Files are read
// afresh on each call, so the reset-password script can run beside the server.
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { UserError } from './errors.js';

const hashPassword = promisify(scrypt);
const DAY = 86400000;
export const SESSION_DAYS = 30;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 1000;
const MAX_FAILURES = 10;
const FAILURE_WINDOW = 15 * 60000;
const USERNAME = /^[A-Za-z0-9_.-]{3,30}$/;

const tokenHash = (token) => createHash('sha256').update(token).digest('hex');
const lower = (name) => name.toLowerCase();

async function derive(password, salt) {
  return (await hashPassword(password, Buffer.from(salt, 'hex'), 64)).toString('hex');
}

async function matches(password, user) {
  const actual = Buffer.from(await derive(password, user.salt), 'hex');
  return timingSafeEqual(actual, Buffer.from(user.hash, 'hex'));
}

async function secret(password) {
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: await derive(password, salt) };
}

function checkPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) throw new UserError(`Use a password of at least ${MIN_PASSWORD} characters.`);
  if (password.length > MAX_PASSWORD) throw new UserError('That password is too long.');
}

// Checked against when a username does not exist, so a wrong name takes as long as a wrong password.
const NOBODY = { salt: '00'.repeat(16), hash: '00'.repeat(64) };

const coded = (message, code) => Object.assign(new UserError(message), { code });

// A free username based on the Google address, such as "ana.lee" or "ana.lee2".
function usernameFrom(email, list) {
  let base = String(email ?? '').split('@')[0].replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 26);
  if (base.length < 3) base = 'user';
  const taken = new Set(list.map((u) => lower(u.username)));
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}${n}`;
    if (!taken.has(lower(name))) return name;
  }
}

export function createAccounts({ store, now = Date.now, signups = true, onFirstUser = async () => {} }) {
  const failures = new Map();

  let lock = Promise.resolve();
  const exclusive = (fn) => (...args) => {
    const run = lock.then(() => fn(...args));
    lock = run.catch(() => {});
    return run;
  };

  const users = async () => (await store.read('users')) ?? [];
  const sessions = async () => (await store.read('sessions')) ?? {};
  const find = (list, username) => list.find((u) => lower(u.username) === lower(String(username ?? '')));

  async function openSession(userId) {
    const token = randomBytes(32).toString('base64url');
    const all = await sessions();
    for (const [k, s] of Object.entries(all)) if (s.expires <= now()) delete all[k];
    all[tokenHash(token)] = { user: userId, expires: now() + SESSION_DAYS * DAY };
    await store.write('sessions', all);
    return token;
  }

  async function endSessions(userId, keep) {
    const all = await sessions();
    for (const [k, s] of Object.entries(all)) if (s.user === userId && k !== keep) delete all[k];
    await store.write('sessions', all);
  }

  function throttled(username) {
    const key = lower(String(username ?? ''));
    for (const [k, f] of failures) if (now() - f.since > FAILURE_WINDOW) failures.delete(k);
    const f = failures.get(key);
    if (f && f.count >= MAX_FAILURES) {
      const minutes = Math.ceil((f.since + FAILURE_WINDOW - now()) / 60000);
      throw new UserError(`Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`);
    }
    return key;
  }

  return {
    async hasUsers() {
      return (await users()).length > 0;
    },

    async signupsOpen() {
      return signups || (await users()).length === 0;
    },

    signup: exclusive(async ({ username, password }) => {
      const list = await users();
      if (!signups && list.length) throw new UserError('New accounts are turned off on this server.');
      if (typeof username !== 'string' || !USERNAME.test(username)) {
        throw new UserError('Usernames are 3 to 30 characters: letters, digits, dots, dashes and underscores.');
      }
      checkPassword(password);
      if (find(list, username)) throw new UserError('That username is taken.');
      const user = { id: randomUUID(), username, ...(await secret(password)), createdAt: now() };
      const undo = list.length ? null : await onFirstUser(user);
      try {
        await store.write('users', [...list, user]);
      } catch (err) {
        await undo?.(); // put earlier progress back for the next try
        throw err;
      }
      return { token: await openSession(user.id), user: { id: user.id, username } };
    }),

    login: exclusive(async ({ username, password }) => {
      const key = throttled(username);
      const user = find(await users(), username);
      // Accounts made with Google may have no password at all.
      const ok = (await matches(String(password ?? ''), user?.hash ? user : NOBODY)) && Boolean(user?.hash);
      if (!ok) {
        const f = failures.get(key);
        failures.set(key, f ? { ...f, count: f.count + 1 } : { count: 1, since: now() });
        throw new UserError('Wrong username or password.');
      }
      failures.delete(key);
      return { token: await openSession(user.id), user: { id: user.id, username: user.username } };
    }),

    /** The signed-in user for a token, and whether its session was extended. */
    async userFor(token) {
      if (!token) return null;
      const key = tokenHash(token);
      const all = await sessions();
      const session = all[key];
      if (!session || session.expires <= now()) return null;
      const user = (await users()).find((u) => u.id === session.user);
      if (!user) return null;
      // Each day of use pushes the expiry back, so only a month away logs you out.
      const renew = session.expires - now() < (SESSION_DAYS - 1) * DAY;
      if (renew) {
        await exclusive(async () => {
          const fresh = await sessions();
          if (fresh[key]) {
            fresh[key].expires = now() + SESSION_DAYS * DAY;
            await store.write('sessions', fresh);
          }
        })();
      }
      return { id: user.id, username: user.username, google: user.google?.email ?? (user.google ? 'your Google account' : null), password: Boolean(user.hash), renew };
    },

    logout: exclusive(async (token) => {
      if (!token) return;
      const all = await sessions();
      delete all[tokenHash(token)];
      await store.write('sessions', all);
    }),

    changePassword: exclusive(async (userId, token, { current, password }) => {
      const list = await users();
      const user = list.find((u) => u.id === userId);
      throttled(user.username);
      if (user.hash && !(await matches(String(current ?? ''), user))) {
        const key = lower(user.username);
        const f = failures.get(key);
        failures.set(key, f ? { ...f, count: f.count + 1 } : { count: 1, since: now() });
        throw new UserError('Your current password is wrong.');
      }
      checkPassword(password);
      Object.assign(user, await secret(password));
      await store.write('users', list);
      await endSessions(userId, tokenHash(token)); // other devices must log in again
    }),

    /** Logs in the account connected to a Google account, creating one if needed. */
    googleLogin: exclusive(async ({ sub, email }) => {
      const list = await users();
      let user = list.find((u) => u.google?.sub === sub);
      if (!user) {
        if (!signups && list.length) throw coded('New accounts are turned off on this server.', 'closed');
        user = { id: randomUUID(), username: usernameFrom(email, list), google: { sub, email }, createdAt: now() };
        const undo = list.length ? null : await onFirstUser(user);
        try {
          await store.write('users', [...list, user]);
        } catch (err) {
          await undo?.();
          throw err;
        }
      } else if (email && user.google.email !== email) {
        user.google.email = email;
        await store.write('users', list);
      }
      return { token: await openSession(user.id), user: { id: user.id, username: user.username } };
    }),

    linkGoogle: exclusive(async (userId, { sub, email }) => {
      const list = await users();
      const user = list.find((u) => u.id === userId);
      if (!user) throw coded('That account no longer exists.', 'expired');
      const owner = list.find((u) => u.google?.sub === sub);
      if (owner && owner.id !== userId) throw coded('That Google account is connected to another account.', 'taken');
      user.google = { sub, email };
      await store.write('users', list);
    }),

    unlinkGoogle: exclusive(async (userId) => {
      const list = await users();
      const user = list.find((u) => u.id === userId);
      if (!user.hash) throw new UserError('Set a password first, or you would have no way to log in.');
      delete user.google;
      await store.write('users', list);
    }),

    resetPassword: exclusive(async (username, password) => {
      const list = await users();
      const user = find(list, username);
      if (!user) throw new UserError(`There is no account called "${username}".`);
      checkPassword(password);
      Object.assign(user, await secret(password));
      await store.write('users', list);
      await endSessions(user.id);
      failures.delete(lower(user.username));
      return user.username;
    }),
  };
}
