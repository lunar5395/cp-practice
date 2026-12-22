// Saved progress from older versions of the app, brought up to date. Nothing
// is lost: results are stored with their Codeforces tags, so ratings replay
// under the new areas by themselves. Only the starting ratings and each day's
// focus area need converting.
import { SKILLS, SKILL_NAME } from './skills.js';

export const VERSION = 2;

// Version 1 had 13 areas. Each went into one of today's 7.
export const OLD_AREAS = {
  implementation: 'misc', greedy: 'misc', constructive: 'misc', search: 'misc', bitmasks: 'misc',
  dp: 'dp', strings: 'strings', geometry: 'geometry', 'data-structures': 'data-structures',
  graphs: 'graphs', trees: 'graphs', math: 'math', 'number-theory': 'math',
};

// The names version 1 used in the reason each problem was picked.
const OLD_NAMES = {
  implementation: 'Implementation', greedy: 'Greedy and sorting', constructive: 'Constructive',
  search: 'Binary search and two pointers', bitmasks: 'Bit manipulation', trees: 'Trees',
  'number-theory': 'Number theory', math: 'Maths and combinatorics',
};

// Old areas that became one: a rating weighted by how sure each one was, and
// the uncertainty of the surest, since they measured related skills, not the same one.
function mergeStart(old) {
  return Object.fromEntries(SKILLS.map(({ id }) => {
    const parts = Object.keys(OLD_AREAS).filter((k) => OLD_AREAS[k] === id).map((k) => old[k]);
    const weight = (p) => 1 / (p.rd * p.rd);
    const total = parts.reduce((t, p) => t + weight(p), 0);
    return [id, {
      rating: parts.reduce((t, p) => t + weight(p) * p.rating, 0) / total,
      rd: Math.min(...parts.map((p) => p.rd)),
    }];
  }));
}

/** Returns progress in the current format. The argument is not changed. */
export function migrate(state) {
  const next = structuredClone(state);
  if ((next.version ?? 1) < 2) {
    if (next.baseline) next.baseline.skills = mergeStart(next.baseline.skills);
    for (const t of next.tasks ?? []) {
      const old = t.focus;
      t.focus = OLD_AREAS[old] ?? old;
      if (OLD_NAMES[old] && typeof t.why === 'string') t.why = t.why.replaceAll(OLD_NAMES[old], SKILL_NAME[t.focus]);
    }
  }
  next.version = VERSION;
  return next;
}
