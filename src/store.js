import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function createStore(dir) {
  const file = (name) => join(dir, `${name}.json`);
  return {
    async read(name) {
      try {
        return JSON.parse(await readFile(file(name), 'utf8'));
      } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw new Error(`Could not read ${file(name)}: ${err.message}`);
      }
    },
    // Write then rename, so a crash cannot leave a half-written file.
    async write(name, value) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      // Readable only by you: it can hold password hashes and login sessions.
      await writeFile(`${file(name)}.tmp`, JSON.stringify(value, null, name === 'state' ? 2 : 0), { mode: 0o600 });
      await rename(`${file(name)}.tmp`, file(name));
    },
  };
}
