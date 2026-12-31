// The areas we track, the Codeforces tags that count towards each, and how
// often each comes up unless you change it in Settings (out of MIX_MAX).
export const SKILLS = [
  { id: 'dp', name: 'Dynamic programming', often: 4, tags: ['dp'] },
  { id: 'strings', name: 'Strings', often: 4, tags: ['strings', 'hashing', 'string suffix structures', 'expression parsing'] },
  { id: 'graphs', name: 'Graphs', often: 4, tags: ['graphs', 'trees', 'dfs and similar', 'shortest paths', 'dsu', 'flows', 'graph matchings', '2-sat'] },
  { id: 'math', name: 'Math', often: 4, tags: ['math', 'number theory', 'combinatorics', 'probabilities', 'matrices', 'fft', 'games', 'chinese remainder theorem'] },
  { id: 'geometry', name: 'Geometry', often: 4, tags: ['geometry'] },
  { id: 'data-structures', name: 'Data structures', often: 4, tags: ['data structures'] },
  // Misc tags are on most problems, so Misc is the focus a bit less often by default.
  {
    id: 'misc', name: 'Misc', often: 3,
    tags: ['implementation', 'brute force', 'schedules', 'greedy', 'sortings', 'constructive algorithms', 'bitmasks',
      'binary search', 'two pointers', 'ternary search', 'divide and conquer', 'meet-in-the-middle'],
  },
];

export const SKILL_NAME = Object.fromEntries(SKILLS.map((s) => [s.id, s.name]));

export const MIX_MAX = 10;

/** How often each area comes up: the saved choice, or the default for areas without one. */
export const mixOf = (settings) => Object.fromEntries(SKILLS.map((s) => [s.id, settings?.mix?.[s.id] ?? s.often]));

/** A checked copy of a frequency choice for every area, or null if it is not valid. */
export function readMix(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  if (Object.keys(value).some((k) => !Object.hasOwn(SKILL_NAME, k))) return null;
  const mix = {};
  for (const { id } of SKILLS) {
    const v = value[id];
    if (!Number.isInteger(v) || v < 0 || v > MIX_MAX) return null;
    mix[id] = v;
  }
  return Object.values(mix).some((v) => v > 0) ? mix : null;
}

export function skillsForTags(tags) {
  return SKILLS.filter((s) => s.tags.some((t) => tags.includes(t))).map((s) => s.id);
}
