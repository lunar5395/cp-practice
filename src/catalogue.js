import { prepare } from './picker.js';
import { skillsForTags } from './skills.js';

const MAX_AGE = 7 * 86400000;

// The Codeforces problem list, downloaded once a week and shared by every account.
export function createCatalogue({ store, codeforces, now = Date.now }) {
  let problems = null;
  let fetchedAt = 0;
  let loading = null;

  async function load() {
    if (!problems) {
      const cached = await store.read('problems');
      // Areas are worked out afresh, so a list saved before they changed still fits.
      if (cached) {
        problems = cached.problems.map((p) => ({ ...p, skills: skillsForTags(p.tags) })).filter((p) => p.skills.length);
        fetchedAt = cached.fetchedAt;
      }
    }
    if (!problems || now() - fetchedAt > MAX_AGE) {
      try {
        const fresh = prepare(await codeforces.problems());
        await store.write('problems', { problems: fresh, fetchedAt: now() });
        problems = fresh;
        fetchedAt = now();
      } catch (err) {
        if (!problems) throw err; // an old list is fine, no list is not
      }
    }
    return problems;
  }

  // Requests that arrive together share one download.
  return () => (loading ??= load().finally(() => { loading = null; }));
}
