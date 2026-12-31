import { SKILLS, SKILL_NAME, mixOf, readMix } from './skills.js';
import { addDays, localDate } from './dates.js';
import { RESULTS, baselineFromSolved, flatBaseline, overall, replay, tried } from './rating.js';
import { CHALLENGE, pick } from './picker.js';
import { createCatalogue } from './catalogue.js';
import { UserError } from './errors.js';
import { makeBackup, readBackup } from './backup.js';
import { CodeforcesError } from './codeforces.js';
import { VERSION, migrate } from './migrate.js';

export { UserError };

const keyOf = (p) => `${p.contestId}${p.index}`;

export function createApp({ store, codeforces, now = Date.now, catalogue = createCatalogue({ store, codeforces, now }) }) {
  // One operation at a time, so two open tabs cannot pick two problems.
  let lock = Promise.resolve();
  const exclusive = (fn) => (...args) => {
    const run = lock.then(() => fn(...args));
    lock = run.catch(() => {});
    return run;
  };

  async function load() {
    const state = await store.read('state');
    if (!state) return { version: VERSION, settings: null, tasks: [] };
    if ((state.version ?? 1) >= VERSION) return state;
    // Keep the old progress untouched beside the converted one, in case it is ever needed.
    const old = `state-v${state.version ?? 1}`;
    if (!(await store.read(old))) await store.write(old, state);
    const next = migrate(state);
    await save(next);
    return next;
  }
  const save = (state) => store.write('state', state);
  const today = () => localDate(now());

  function rememberSolved(state, submissions) {
    state.solved ??= {};
    for (const s of submissions) {
      if (s.verdict === 'OK' && s.problem.contestId) state.solved[keyOf(s.problem)] = s.problem.name;
    }
  }

  async function assign(state, { focus, attempt = 0 } = {}) {
    const date = today();
    const list = await catalogue();
    const earlier = state.tasks.filter((t) => t.date !== date);
    const { skills } = replay(state.baseline, earlier, date);
    const skipped = state.skipped ?? {};
    const used = [...state.tasks.map((t) => [t.key, t.name]), ...Object.entries(skipped), ...Object.entries(state.solved ?? {})];
    const choice = pick({
      problems: list, skills, today: date, focus, attempt,
      challenge: state.settings.challenge, mix: mixOf(state.settings),
      excludedKeys: new Set(used.map(([k]) => k)),
      excludedNames: new Set(used.map(([, n]) => n)),
    });
    if (!choice) throw new UserError('No unsolved problem is left near your level. Try a different challenge setting.');
    const { key, contestId, index, name, rating, tags } = choice.problem;
    state.tasks = [...earlier, {
      date, key, contestId, index, name, rating, tags,
      focus: choice.focus, why: choice.why, chance: choice.chance, swaps: attempt,
    }];
  }

  function view(state, notice) {
    if (!state.settings) return { configured: false, today: today() };
    const date = today();
    const { skills, changes, timeline } = replay(state.baseline, state.tasks, date);
    const logged = new Set(state.tasks.filter(tried).map((t) => t.date));
    let streak = 0;
    for (let d = logged.has(date) ? date : addDays(date, -1); logged.has(d); d = addDays(d, -1)) streak++;

    const tasks = state.tasks
      .map((t) => ({
        ...t,
        focusName: SKILL_NAME[t.focus],
        url: `https://codeforces.com/problemset/problem/${t.contestId}/${t.index}`,
        changes: (changes[t.date] ?? []).map((c) => ({ ...c, name: SKILL_NAME[c.id] })),
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    return {
      configured: true,
      today: date,
      notice,
      settings: { ...state.settings, mix: mixOf(state.settings) },
      source: state.baseline.source,
      task: tasks.find((t) => t.date === date) ?? null,
      tasks,
      streak,
      overall: overall(skills),
      timeline,
      skills: SKILLS.map((s) => ({
        id: s.id, name: s.name, usual: s.often, ...skills[s.id],
        count: state.tasks.filter((t) => tried(t) && t.focus === s.id).length,
      })),
    };
  }

  const findTask = (state, date) => {
    const task = state.tasks.find((t) => t.date === date);
    if (!task) throw new UserError('That day has no problem.');
    return task;
  };

  async function open() {
    const state = await load();
    if (!state.settings || state.tasks.some((t) => t.date === today())) return view(state);
    let notice;
    if (state.settings.handle) {
      try {
        rememberSolved(state, await codeforces.submissions(state.settings.handle, 500));
      } catch (err) {
        if (!(err instanceof CodeforcesError)) throw err;
        notice = 'Could not check Codeforces for problems you solved recently, so today’s may be one you know. You can swap it.';
      }
    }
    try {
      await assign(state);
    } catch (err) {
      if (!(err instanceof CodeforcesError || err instanceof UserError)) throw err;
      return view(state, err.message);
    }
    await save(state);
    return view(state, notice);
  }

  async function setup({ handle = '', level }) {
    handle = String(handle ?? '').trim();
    level = Number(level);
    if (!Number.isFinite(level) || level < 800 || level > 3500) throw new UserError('Choose a starting level.');
    const state = await load();
    let skills = flatBaseline(level);
    let source = { kind: 'level', level };
    state.solved = {};

    if (handle) {
      const user = await codeforces.user(handle);
      handle = user.handle;
      const submissions = await codeforces.submissions(handle);
      rememberSolved(state, submissions);
      const solved = new Map(submissions.filter((s) => s.verdict === 'OK').map((s) => [keyOf(s.problem), s.problem]));
      skills = baselineFromSolved([...solved.values()], user.rating, level);
      source = { kind: 'codeforces', rating: user.rating ?? null, solved: solved.size };
    }
    state.settings = { challenge: 'balanced', hideTopic: true, ...state.settings, handle, level };
    state.baseline = { date: today(), skills, source };
    await save(state);
    return open();
  }

  async function settings({ challenge, hideTopic, mix }) {
    const state = await load();
    if (!state.settings) throw new UserError('Finish setup first.');
    if (challenge !== undefined) {
      if (!Object.hasOwn(CHALLENGE, challenge)) throw new UserError('Unknown challenge setting.');
      state.settings.challenge = challenge;
    }
    if (hideTopic !== undefined) state.settings.hideTopic = Boolean(hideTopic);
    if (mix !== undefined) {
      const checked = readMix(mix);
      if (!checked) throw new UserError('Give every area a number from 0 to 10, with at least one above 0.');
      state.settings.mix = checked;
    }
    await save(state);
    return open(); // a new day may have started since the page loaded
  }

  async function start({ date }) {
    const state = await load();
    const task = findTask(state, date);
    if (!task.startedAt && !task.outcome) {
      task.startedAt = now();
      await save(state);
    }
    return open();
  }

  async function swap({ date }) {
    const state = await load();
    const task = findTask(state, date);
    if (date !== today()) throw new UserError('This problem is from an earlier day. Reload the page for today’s.');
    if (task.outcome) throw new UserError('Today’s problem is already logged.');
    if (task.swaps >= 1) throw new UserError('You have already swapped today’s problem.');
    state.skipped = { ...state.skipped, [task.key]: task.name };
    await assign(state, { focus: task.focus, attempt: 1 });
    await save(state);
    return view(state);
  }

  async function log({ date, outcome, minutes, notes = '' }) {
    if (!RESULTS.includes(outcome)) throw new UserError('Choose how it went.');
    const mins = minutes === '' || minutes == null || outcome === 'untried' ? null : Number(minutes);
    if (mins !== null && !(mins >= 0 && mins <= 1440)) throw new UserError('Minutes must be between 0 and 1440.');
    const state = await load();
    const task = findTask(state, date);
    Object.assign(task, { outcome, minutes: mins, notes: String(notes).slice(0, 5000), loggedAt: task.loggedAt ?? now() });
    await save(state);
    return open();
  }

  async function check({ date }) {
    const state = await load();
    const task = findTask(state, date);
    if (!state.settings.handle) throw new UserError('Add your Codeforces handle in Settings first.');
    const submissions = await codeforces.submissions(state.settings.handle, 1000);
    // The same problem can appear in both divisions under different ids.
    const mine = submissions
      .filter((s) => keyOf(s.problem) === task.key || (s.problem.name === task.name && Math.abs(s.problem.contestId - task.contestId) <= 1))
      .sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds);
    const accepted = mine.find((s) => s.verdict === 'OK');
    const before = accepted ? mine.slice(0, mine.indexOf(accepted)) : mine;
    const started = task.startedAt;
    const minutes = accepted && started ? Math.round((accepted.creationTimeSeconds * 1000 - started) / 60000) : null;
    return {
      submitted: mine.length,
      accepted: Boolean(accepted),
      wrong: before.filter((s) => s.verdict && !['OK', 'TESTING', 'COMPILATION_ERROR'].includes(s.verdict)).length,
      minutes: minutes !== null && minutes >= 0 && minutes <= 1440 ? minutes : null,
    };
  }

  async function exportBackup() {
    const state = await load();
    if (!state.settings) throw new UserError('There is no progress to export yet.');
    return { backup: makeBackup(state, now()) };
  }

  /** Replaces all progress with a backup's. */
  async function importBackup({ backup }) {
    await save(readBackup(backup));
    return open();
  }

  return Object.fromEntries(Object.entries({ open, setup, settings, start, swap, log, check, exportBackup, importBackup }).map(([k, f]) => [k, exclusive(f)]));
}
