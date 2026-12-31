// Backups: all of one person's progress as a JSON file. Importing checks every
// field, because the file may have been edited or may not be a backup at all.
import { SKILLS, readMix } from './skills.js';
import { RESULTS } from './rating.js';
import { OLD_AREAS, VERSION, migrate } from './migrate.js';
import { CHALLENGE } from './picker.js';
import { UserError } from './errors.js';

export const FORMAT = 'cp-practice-backup';
// The areas a backup lists, by the version that made it.
const AREAS = new Map([[1, new Set(Object.keys(OLD_AREAS))], [2, new Set(SKILLS.map((s) => s.id))]]);

export function makeBackup(state, now) {
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: new Date(now).toISOString(),
    state: { settings: state.settings, baseline: state.baseline, tasks: state.tasks, solved: state.solved ?? {}, skipped: state.skipped ?? {} },
  };
}

function fail(where) {
  throw new UserError(`That backup file is damaged (${where}), so nothing was changed.`);
}

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isDate = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(`${x}T00:00:00Z`));
const isNumber = (x, lo, hi) => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi;
const isText = (x, max) => typeof x === 'string' && x.length <= max;

function names(map, where) {
  if (map === undefined) return {};
  if (!isObject(map) || Object.keys(map).length > 100000) fail(where);
  const out = {};
  for (const [k, v] of Object.entries(map)) {
    if (!isText(k, 40) || !isText(v, 300)) fail(where);
    out[k] = v;
  }
  return out;
}

function task(t, i, areas) {
  const where = `problem ${i + 1}`;
  if (!isObject(t)) fail(where);
  const ok =
    isDate(t.date) && isText(t.key, 40) && Number.isInteger(t.contestId) && t.contestId > 0 && isText(t.index, 10) &&
    isText(t.name, 300) && Number.isInteger(t.rating) && isNumber(t.rating, 0, 5000) &&
    Array.isArray(t.tags) && t.tags.length <= 30 && t.tags.every((g) => isText(g, 60)) &&
    areas.has(t.focus) && isText(t.why, 1000) && isNumber(t.chance, 0, 1) && Number.isInteger(t.swaps) && isNumber(t.swaps, 0, 10) &&
    (t.startedAt === undefined || isNumber(t.startedAt, 0, 1e14)) &&
    (t.outcome === undefined || RESULTS.includes(t.outcome)) &&
    (t.minutes === undefined || t.minutes === null || isNumber(t.minutes, 0, 1440)) &&
    (t.notes === undefined || isText(t.notes, 5000)) &&
    (t.loggedAt === undefined || isNumber(t.loggedAt, 0, 1e14));
  if (!ok) fail(where);
  const { date, key, contestId, index, name, rating, tags, focus, why, chance, swaps, startedAt, outcome, minutes, notes, loggedAt } = t;
  // Only known fields are kept.
  return Object.fromEntries(Object.entries({ date, key, contestId, index, name, rating, tags: [...tags], focus, why, chance, swaps, startedAt, outcome, minutes, notes, loggedAt })
    .filter(([, v]) => v !== undefined));
}

/** Returns the progress in a backup, or throws a UserError saying what is wrong. */
export function readBackup(backup) {
  if (!isObject(backup) || backup.format !== FORMAT) throw new UserError('That file is not a backup from this app.');
  const areas = AREAS.get(backup.version);
  if (!areas) throw new UserError('That backup comes from a newer version of the app. Update the app, then try again.');
  const s = backup.state;
  if (!isObject(s)) fail('progress');

  const g = s.settings;
  if (!isObject(g) || !isText(g.handle, 60) || !isNumber(g.level, 800, 3500) || !Object.hasOwn(CHALLENGE, g.challenge) || typeof g.hideTopic !== 'boolean') fail('settings');
  const mix = g.mix === undefined ? undefined : readMix(g.mix) ?? fail('area mix');

  const b = s.baseline;
  if (!isObject(b) || !isDate(b.date) || !isObject(b.skills) || !isObject(b.source)) fail('starting level');
  const skills = {};
  for (const id of areas) {
    const r = b.skills[id];
    if (!isObject(r) || !isNumber(r.rating, 0, 5000) || !isNumber(r.rd, 1, 1000)) fail('starting level');
    skills[id] = { rating: r.rating, rd: r.rd };
  }
  const src = b.source;
  const source = src.kind === 'level' && isNumber(src.level, 800, 3500) ? { kind: 'level', level: src.level }
    : src.kind === 'codeforces' && (src.rating === null || isNumber(src.rating, -10000, 10000)) && Number.isInteger(src.solved) && src.solved >= 0
      ? { kind: 'codeforces', rating: src.rating, solved: src.solved }
      : fail('starting level');

  if (!Array.isArray(s.tasks) || s.tasks.length > 50000) fail('problems');
  const tasks = s.tasks.map((t, i) => task(t, i, areas));
  if (new Set(tasks.map((t) => t.date)).size !== tasks.length) fail('two problems on one day');

  // Older backups are converted the same way as older saved progress.
  return migrate({
    version: backup.version,
    settings: { handle: g.handle, level: g.level, challenge: g.challenge, hideTopic: g.hideTopic, ...(mix && { mix }) },
    baseline: { date: b.date, skills, source },
    tasks,
    solved: names(s.solved, 'solved problems'),
    skipped: names(s.skipped, 'swapped problems'),
  });
}
