// The areas we track, and the Codeforces tags that count towards each.
export const SKILLS = [
  { id: 'implementation', name: 'Implementation', tags: ['implementation', 'brute force', 'schedules'] },
  { id: 'greedy', name: 'Greedy and sorting', tags: ['greedy', 'sortings'] },
  { id: 'constructive', name: 'Constructive', tags: ['constructive algorithms'] },
  { id: 'search', name: 'Binary search and two pointers', tags: ['binary search', 'two pointers', 'ternary search', 'divide and conquer', 'meet-in-the-middle'] },
  { id: 'dp', name: 'Dynamic programming', tags: ['dp'] },
  { id: 'graphs', name: 'Graphs', tags: ['graphs', 'dfs and similar', 'shortest paths', 'dsu', 'flows', 'graph matchings', '2-sat'] },
  { id: 'trees', name: 'Trees', tags: ['trees'] },
  { id: 'data-structures', name: 'Data structures', tags: ['data structures'] },
  { id: 'number-theory', name: 'Number theory', tags: ['number theory', 'chinese remainder theorem'] },
  { id: 'math', name: 'Maths and combinatorics', tags: ['math', 'combinatorics', 'probabilities', 'matrices', 'fft', 'games'] },
  { id: 'strings', name: 'Strings', tags: ['strings', 'hashing', 'string suffix structures', 'expression parsing'] },
  { id: 'bitmasks', name: 'Bit manipulation', tags: ['bitmasks'] },
  { id: 'geometry', name: 'Geometry', tags: ['geometry'] },
];

export const SKILL_NAME = Object.fromEntries(SKILLS.map((s) => [s.id, s.name]));

export function skillsForTags(tags) {
  return SKILLS.filter((s) => s.tags.some((t) => tags.includes(t))).map((s) => s.id);
}
