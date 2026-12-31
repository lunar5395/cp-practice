// Chooses the day's problem: first an area, drawn at random with the chances
// set in Settings, then a difficulty from your rating there, then a problem.
// The draw depends only on the day, so past problems never change the odds,
// and the same day always gives the same problem.
import { SKILLS, SKILL_NAME, skillsForTags } from './skills.js';
import { winChance } from './rating.js';

export const CHALLENGE = { easier: -100, balanced: 0, stretch: 100 };

const MIN_POOL = 20;

function random(seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const targetFor = (rating, challenge) =>
  Math.min(3500, Math.max(800, Math.round((rating + CHALLENGE[challenge]) / 100) * 100));

/** An area drawn with chances in proportion to `mix`, leaving out `skip`. */
export function drawArea(mix, seed, skip = new Set()) {
  const options = SKILLS.filter((s) => mix[s.id] > 0 && !skip.has(s.id));
  let x = random(seed) * options.reduce((t, s) => t + mix[s.id], 0);
  for (const s of options) {
    x -= mix[s.id];
    if (x < 0) return s.id;
  }
  return options.at(-1)?.id ?? null;
}

export function pick({ problems, skills, today, excludedKeys, excludedNames, challenge, mix, focus, attempt = 0 }) {
  const free = problems.filter((p) => !excludedKeys.has(p.key) && !excludedNames.has(p.name));
  const total = Object.values(mix).reduce((t, v) => t + v, 0);

  function problemIn(id) {
    const target = targetFor(skills[id].rating, challenge);
    for (const width of [0, 100, 200, 400]) {
      const pool = free.filter((p) => p.skills.includes(id) && Math.abs(p.rating - target) <= width);
      if (pool.length < (width === 400 ? 1 : MIN_POOL)) continue;
      // Prefer focused, recent, widely solved problems, with some variety.
      const value = (p) =>
        (1 / p.skills.length) +
        Math.min(1, p.contestId / 2000) * 0.5 +
        Math.min(1, Math.log10(1 + p.solvedCount) / 4) * 0.5 +
        random(`${today}:${attempt}:${p.key}`);
      return pool.reduce((a, b) => (value(b) > value(a) ? b : a));
    }
    return null;
  }

  // A swap keeps the area. Otherwise, if the drawn area has nothing left near
  // your level, draw again from the others.
  const skip = new Set();
  for (;;) {
    const id = focus ?? drawArea(mix, `${today}:${attempt}:area:${skip.size}`, skip);
    if (!id) return null;
    const problem = problemIn(id);
    if (problem) {
      const pct = Math.round((100 * mix[id]) / total);
      return {
        problem,
        focus: id,
        why: focus ? `Swapped for another ${SKILL_NAME[id]} problem.` : `${SKILL_NAME[id]} was drawn from your area mix, where it comes up ${pct}% of the time.`,
        chance: winChance(skills[id].rating, problem.rating),
      };
    }
    if (focus) return null;
    skip.add(id);
  }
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
