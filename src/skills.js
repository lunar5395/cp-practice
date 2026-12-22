// The areas we track, and the Codeforces tags that count towards each.
export const SKILLS = [
  { id: 'dp', name: 'Dynamic programming', tags: ['dp'] },
  { id: 'strings', name: 'Strings', tags: ['strings', 'hashing', 'string suffix structures', 'expression parsing'] },
  { id: 'graphs', name: 'Graphs', tags: ['graphs', 'trees', 'dfs and similar', 'shortest paths', 'dsu', 'flows', 'graph matchings', '2-sat'] },
  { id: 'math', name: 'Math', tags: ['math', 'number theory', 'combinatorics', 'probabilities', 'matrices', 'fft', 'games', 'chinese remainder theorem'] },
  { id: 'geometry', name: 'Geometry', tags: ['geometry'] },
  { id: 'data-structures', name: 'Data structures', tags: ['data structures'] },
  // Misc tags are on most problems, so Misc is chosen as the focus a bit less often.
  {
    id: 'misc', name: 'Misc', weight: 0.5,
    tags: ['implementation', 'brute force', 'schedules', 'greedy', 'sortings', 'constructive algorithms', 'bitmasks',
      'binary search', 'two pointers', 'ternary search', 'divide and conquer', 'meet-in-the-middle'],
  },
];

export const SKILL_NAME = Object.fromEntries(SKILLS.map((s) => [s.id, s.name]));

export function skillsForTags(tags) {
  return SKILLS.filter((s) => s.tags.some((t) => tags.includes(t))).map((s) => s.id);
}
