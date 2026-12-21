// Builds the GitHub Pages website: the same page, with the whole app running
// in the browser instead of on a server. Usage: node scripts/build-site.js [folder]
import { cp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = process.argv[2] ?? join(root, '_site');

// The parts of src/ that run in a browser. Accounts, files and the server stay out.
const SHARED = ['app.js', 'backup.js', 'catalogue.js', 'codeforces.js', 'dates.js', 'errors.js', 'picker.js', 'rating.js', 'skills.js'];

await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'src'), { recursive: true });
for (const f of ['index.html', 'app.js', 'style.css', 'fonts']) await cp(join(root, 'public', f), join(out, f), { recursive: true });
for (const f of ['backend.js', 'storage.js']) await cp(join(root, 'web', f), join(out, f));
for (const f of SHARED) await cp(join(root, 'src', f), join(out, 'src', f));

// Every import must point at a file in the site, and nothing may need Node.
const files = [...(await readdir(out)).filter((f) => f.endsWith('.js')), ...SHARED.map((f) => `src/${f}`)];
for (const file of files) {
  const code = await readFile(join(out, file), 'utf8');
  for (const [, spec] of code.matchAll(/^\s*(?:import|export)\b[^'"]*?from\s+['"]([^'"]+)['"]/gm)) {
    if (!spec.startsWith('.')) throw new Error(`${file} imports "${spec}", which a browser cannot load.`);
    const target = join(out, file, '..', spec);
    await readFile(target).catch(() => { throw new Error(`${file} imports ${spec}, which is not in the site.`); });
  }
}
console.log(`Website built in ${out} (${files.length + 2} files).`);
