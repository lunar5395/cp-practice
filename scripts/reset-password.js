// Sets a new password for an account and logs it out everywhere.
// Usage: npm run reset-password -- <username>
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from '../src/store.js';
import { createAccounts } from '../src/accounts.js';

const dataDir = process.env.CP_DATA_DIR ?? fileURLToPath(new URL('../data', import.meta.url));
const username = process.argv[2];
if (!username) {
  console.error('Usage: npm run reset-password -- <username>');
  process.exit(1);
}

// Reads a line without showing it on screen.
function askHidden(question) {
  return new Promise((resolve) => {
    const input = process.stdin;
    input.setEncoding('utf8');
    if (!input.isTTY) {
      let text = '';
      input.on('data', (d) => { text += d; });
      input.on('end', () => resolve(text.split(/\r?\n/)[0]));
      return;
    }
    process.stdout.write(question);
    input.setRawMode(true);
    input.resume();
    let text = '';
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          input.setRawMode(false);
          input.pause();
          input.off('data', onData);
          process.stdout.write('\n');
          return resolve(text);
        }
        if (ch === '\u0003') {
          input.setRawMode(false);
          process.stdout.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') text = text.slice(0, -1);
        else text += ch;
      }
    };
    input.on('data', onData);
  });
}

const accounts = createAccounts({ store: createStore(join(dataDir)) });
try {
  const password = await askHidden(`New password for ${username}: `);
  if (process.stdin.isTTY && (await askHidden('Repeat it: ')) !== password) throw new Error('The passwords did not match. Nothing was changed.');
  const name = await accounts.resetPassword(username, password);
  console.log(`Password changed for ${name}. They are logged out everywhere.`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
