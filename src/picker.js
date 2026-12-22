// Chooses the day's problem: first the area to work on, then a difficulty, then
// a problem. The same inputs always give the same problem.
import { SKILLS, SKILL_NAME, skillsForTags } from './skills.js';
import { overall, winChance } from './rating.js';
import { daysBetween } from './dates.js';

export const CHALLENGE = { easier: -100, balanced: 0, stretch: 100 };

const MIN_POOL = 20;
const IDLE_FULL = 45; // days without focus at which an area is as overdue as it gets
const REST_DAYS = 3; // an area is not the focus again until this many days have passed

function random(seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const targetFor = (rating, challenge) =>
  Math.min(3500, Math.max(800, Math.round((rating + CHALLENGE[challenge]) / 100) * 100));

export function rankSkills({ problems, skills, tasks, today }) {
  const avg = overall(skills);
  const band = Math.max(800, avg);
  const counts = Object.fromEntries(SKILLS.map((s) => [s.id, 0]));
  for (const p of problems) {
    if (Math.abs(p.rating - band) <= 200) for (const id of p.skills) counts[id]++;
  }
  const most = Math.max(1, ...Object.values(counts));

  return SKILLS.map(({ id, weight = 1 }) => {
    // A day marked "did not try" leaves the area as due as it was.
    const last = tasks.filter((t) => t.focus === id && t.date < today && t.outcome !== 'untried').map((t) => t.date).sort().at(-1);
    const idle = last ? daysBetween(last, today) : null;
    const gap = avg - skills[id].rating;
    const parts = {
      gap: 0.5 * Math.max(-2, Math.min(3, gap / 100)),
      unsure: 0.5 * (skills[id].rd / 100),
      idle: 1.5 * Math.min(1, (idle ?? IDLE_FULL) / IDLE_FULL),
    };
    // Areas that rarely come up at this level matter less.
    const common = (counts[id] / most) ** 0.25;
    const score = counts[id] < MIN_POOL ? 0 : weight * common * Math.exp(parts.gap + parts.unsure + parts.idle);
    return { id, score, gap, idle, rd: skills[id].rd, resting: idle !== null && idle <= REST_DAYS };
  }).sort((a, b) => b.score - a.score);
}

export function explain({ id, gap, idle, rd }) {
  const name = SKILL_NAME[id];
  if (gap >= 40) return `${name} is ${Math.round(gap)} points below your average, so it has room to improve.`;
  if (rd >= 170) return `There are too few results in ${name} to know your level, so this problem helps measure it.`;
  if (idle !== null && idle >= 10) return `You last focused on ${name} ${idle} days ago.`;
  return `${name} comes up often at your level, and it was due for practice.`;
}

export function pick({ problems, skills, tasks, today, excludedKeys, excludedNames, challenge, focus, attempt = 0 }) {
  const free = problems.filter((p) => !excludedKeys.has(p.key) && !excludedNames.has(p.name));
  const ranked = rankSkills({ problems, skills, tasks, today });
  const order = focus
    ? ranked.filter((r) => r.id === focus)
    : [...ranked.filter((r) => !r.resting), ...ranked.filter((r) => r.resting)];

  for (const choice of order) {
    const target = targetFor(skills[choice.id].rating, challenge);
    for (const width of [0, 100, 200, 400]) {
      const pool = free.filter((p) => p.skills.includes(choice.id) && Math.abs(p.rating - target) <= width);
      if (pool.length < (width === 400 ? 1 : MIN_POOL)) continue;

      // Prefer focused, recent, widely solved problems, with some variety.
      const value = (p) =>
        (1 / p.skills.length) +
        Math.min(1, p.contestId / 2000) * 0.5 +
        Math.min(1, Math.log10(1 + p.solvedCount) / 4) * 0.5 +
        random(`${today}:${attempt}:${p.key}`);
      const best = pool.reduce((a, b) => (value(b) > value(a) ? b : a));
      return {
        problem: best,
        focus: choice.id,
        why: explain(choice),
        chance: winChance(skills[choice.id].rating, best.rating),
      };
    }
  }
  return null;
}

export function prepare(result) {
  const solved = new Map(result.problemStatistics.map((s) => [`${s.contestId}${s.index}`, s.solvedCount]));
  return result.problems
    .filter((p) => p.contestId && p.rating && !p.tags.includes('*special'))
    .map((p) => {
      const key = `${p.contestId}${p.index}`;
      return {
        key, contestId: p.contestId, index: p.index, name: p.name, rating: p.rating,
        tags: p.tags, skills: skillsForTags(p.tags), solvedCount: solved.get(key) ?? 0,
      };
    })
    .filter((p) => p.skills.length);
}
