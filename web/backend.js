// How the page reaches the app on the GitHub Pages website: the whole app runs
// in the browser and keeps progress there. Replaces public/backend.js.
import { createApp } from './src/app.js';
import { UserError } from './src/errors.js';
import { CodeforcesError, createCodeforces } from './src/codeforces.js';
import { openStore } from './storage.js';

export const local = true;

const ACTIONS = ['setup', 'settings', 'start', 'swap', 'log', 'check', 'exportBackup', 'importBackup'];
let ready = null;
const appNow = () => (ready ??= openStore().then((store) => createApp({ store, codeforces: createCodeforces() })).catch((err) => {
  ready = null; // try again next time
  throw err;
}));

// Every open tab shares the saved progress, so only one tab changes it at a time.
const oneTabAtATime = (fn) => (globalThis.navigator?.locks ? navigator.locks.request('cp-practice', fn) : fn());

export async function request(path, body) {
  try {
    const data = await oneTabAtATime(async () => {
      const app = await appNow();
      if (path === 'state') return app.open();
      if (ACTIONS.includes(path)) return app[path](body ?? {});
      throw new UserError('This website version cannot do that.');
    });
    return { status: 200, data: { ...data, local: true } };
  } catch (err) {
    if (err instanceof UserError || err instanceof CodeforcesError) return { status: 400, data: { error: err.message } };
    console.error(err);
    return { status: 500, data: { error: 'Something went wrong. Reload the page. If it keeps happening, the browser console says why.' } };
  }
}
