// Skill ratings. Each area has a Glicko-1 style rating (on the same scale as
// Codeforces difficulty) and an uncertainty `rd`. A logged problem is treated
// as a match against an opponent rated at the problem's difficulty.
import { SKILLS, skillsForTags } from './skills.js';
import { addDays, daysBetween } from './dates.js';

export const OUTCOMES = { solved: 1, hint: 0.6, editorial: 0.2, failed: 0 };
// Results that can be logged. "untried" closes a day without counting as a try.
export const RESULTS = [...Object.keys(OUTCOMES), 'untried'];
export const tried = (task) => Object.hasOwn(OUTCOMES, task.outcome ?? '');

const Q = Math.log(10) / 400;
const RD_MAX = 250;
const RD_MIN = 60;
const RD_GROWTH = 17; // per sqrt(day): an untouched area drifts back to uncertain in ~4 months
const SIDE_WEIGHT = 0.5; // areas a problem touches that were not its focus

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export const winChance = (rating, difficulty) => 1 / (1 + 10 ** ((difficulty - rating) / 400));

export function update({ rating, rd }, difficulty, score, weight = 1) {
  const e = winChance(rating, difficulty);
  const info = weight * Q * Q * e * (1 - e);
  const variance = 1 / (1 / (rd * rd) + info);
  return {
    rating: clamp(rating + variance * Q * weight * (score - e), 600, 3500),
    rd: clamp(Math.sqrt(variance), RD_MIN, RD_MAX),
  };
}

export const ageRd = (rd, days) =>
  days > 0 ? Math.min(RD_MAX, Math.sqrt(rd * rd + RD_GROWTH * RD_GROWTH * days)) : rd;

export const overall = (skills) =>
  SKILLS.reduce((sum, s) => sum + skills[s.id].rating, 0) / SKILLS.length;

export function flatBaseline(level) {
  return Object.fromEntries(SKILLS.map((s) => [s.id, { rating: level, rd: RD_MAX }]));
}

function percentile(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}

/**
 * Starting ratings from a Codeforces history. Solved difficulty is only used to
 * compare areas with each other: people mostly attempt what they can solve, so
 * it says little about absolute strength. The account rating sets the centre.
 */
export function baselineFromSolved(solved, accountRating, fallbackLevel) {
  const rated = solved.filter((p) => p.rating);
  const all = rated.map((p) => p.rating).sort((a, b) => a - b);
  const centre = accountRating ?? (all.length >= 10 ? percentile(all, 0.75) : fallbackLevel);

  const stats = SKILLS.map((s) => {
    const r = rated
      .filter((p) => skillsForTags(p.tags).includes(s.id))
      .map((p) => p.rating)
      .sort((a, b) => a - b);
    return { id: s.id, n: r.length, trust: r.length / (r.length + 10), p75: r.length ? percentile(r, 0.75) : 0 };
  });
  const trust = stats.reduce((t, s) => t + s.trust, 0);
  const mean = trust ? stats.reduce((t, s) => t + s.trust * s.p75, 0) / trust : 0;

  return Object.fromEntries(
    stats.map((s) => [s.id, {
      rating: clamp(centre + clamp(s.trust * 0.6 * (s.p75 - mean), -250, 250), 600, 3500),
      rd: RD_MAX - 130 * s.trust,
    }]),
  );
}

/**
 * Ratings are never stored: they are replayed from the baseline and the log, so
 * correcting an old result corrects everything after it.
 */
export function replay(baseline, tasks, today) {
  const skills = structuredClone(baseline.skills);
  const touched = Object.fromEntries(SKILLS.map((s) => [s.id, baseline.date]));
  const changes = {};
  const logged = tasks.filter(tried).sort((a, b) => a.date.localeCompare(b.date));
  // The starting point sits the day before the first result, so each day has one value.
  const start = logged.length ? addDays(logged[0].date, -1) : baseline.date;
  const timeline = [{ date: start, overall: overall(skills), skills: ratingsOf(skills) }];
  for (const t of logged) {
    changes[t.date] = skillsForTags(t.tags).map((id) => {
      const before = skills[id];
      const aged = { rating: before.rating, rd: ageRd(before.rd, daysBetween(touched[id], t.date)) };
      skills[id] = update(aged, t.rating, OUTCOMES[t.outcome], id === t.focus ? 1 : SIDE_WEIGHT);
      if (t.date > touched[id]) touched[id] = t.date;
      return { id, before: before.rating, after: skills[id].rating };
    });
    timeline.push({ date: t.date, overall: overall(skills), skills: ratingsOf(skills) });
  }
  for (const s of SKILLS) skills[s.id].rd = ageRd(skills[s.id].rd, daysBetween(touched[s.id], today));
  return { skills, changes, timeline };
}

const ratingsOf = (skills) => Object.fromEntries(Object.entries(skills).map(([id, s]) => [id, s.rating]));
