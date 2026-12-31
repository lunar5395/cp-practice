import { local, request } from './backend.js';

const OUTCOMES = [
  ['solved', 'Solved on my own', 1],
  ['hint', 'Solved with a hint', 0.5],
  ['editorial', 'Read the editorial', 0.25],
  ['failed', 'Could not solve it', 0],
  ['untried', 'Did not try', null], // closes the day; no rating moves
];
const tried = (t) => t.outcome && t.outcome !== 'untried';
const LEVELS = [
  [800, 'New to competitive programming (800)'], [1000, 'Solved a few easy problems (1000)'],
  [1200, 'Comfortable with easy problems (1200)'], [1400, 'Specialist (1400)'], [1600, 'Expert (1600)'],
  [1900, 'Candidate master (1900)'], [2100, 'Master (2100)'], [2400, 'Grandmaster (2400)'],
];
const CHALLENGES = [
  ['easier', 'Easier', 'You solve about 2 in 3'],
  ['balanced', 'Balanced', 'You solve about half'],
  ['stretch', 'Stretch', 'You solve about 1 in 3'],
];
const VIEWS = { today: 'Today', skills: 'Skills', history: 'History', settings: 'Settings' };

const main = document.getElementById('main');
const accountEl = document.getElementById('account');
const nav = document.getElementById('nav');
const statusEl = document.getElementById('status');
let state = null;
let editing = null; // date of the result being edited
let revealed = null; // date whose topic the user chose to see
let chartSkill = 'overall';
let auth = null; // the login screen: { mode, signups, first, google, notice }
let flash = null; // a one-off message shown above the page

// Messages for the codes the server adds after a Google sign-in (?google=...).
const GOOGLE_NOTICES = {
  linked: 'Google account connected. You can now log in with it.',
  cancelled: 'Google sign-in was cancelled.',
  expired: 'That Google sign-in timed out or was started in another tab. Try again.',
  unreachable: 'Could not reach Google. Check your connection and try again.',
  failed: 'Google sign-in did not work. If it keeps failing, the terminal running the app says why.',
  closed: 'That Google account has no account here, and new accounts are turned off.',
  taken: 'That Google account is already connected to a different account here.',
  off: 'Google sign-in is not set up on this server.',
};
{
  const params = new URLSearchParams(location.search);
  const code = params.get('google');
  if (code) {
    flash = GOOGLE_NOTICES[code] ?? null;
    history.replaceState(null, '', location.pathname + location.hash);
  }
}

class LoggedOut extends Error {}

// Text always goes in as text nodes, so names and notes cannot inject markup.
function build(el, attrs, kids) {
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  return el;
}
const h = (tag, attrs, ...kids) => build(document.createElement(tag), attrs, kids);
const svg = (tag, attrs, ...kids) => build(document.createElementNS('http://www.w3.org/2000/svg', tag), attrs, kids);

const dateText = (d, opts = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Date(`${d}T12:00:00`).toLocaleDateString(undefined, opts);
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const outcomeName = (id) => OUTCOMES.find((o) => o[0] === id)?.[1] ?? 'Not logged';
const minutesSince = (ms) => Math.max(0, Math.round((Date.now() - ms) / 60000));
const localToday = () => {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};

async function api(path, body) {
  const { status, data } = await request(path, body);
  if (status === 401 && data.login) {
    const notice = state ? 'You were logged out. Log in again to continue.' : null;
    state = null;
    if (notice) flash = null; // a message about the old session no longer applies
    auth = { mode: data.first ? 'signup' : auth?.mode ?? 'login', signups: data.signups, first: data.first, google: data.google, notice };
    render();
    throw new LoggedOut(data.error);
  }
  if (status >= 400) throw new Error(data.error);
  return data;
}

// Runs an action from a button, showing a failure next to it.
async function act(button, fn) {
  const box = button.closest('form, .panel, section') ?? main;
  box.querySelector(':scope > .error')?.remove();
  const focused = document.activeElement;
  button.disabled = true;
  try {
    await fn();
  } catch (err) {
    if (err instanceof LoggedOut) return;
    box.append(h('p', { class: 'error', role: 'alert' }, err.message));
  } finally {
    button.disabled = false;
    if (document.activeElement === document.body && focused?.isConnected) focused.focus();
  }
}

// How much of the circle is filled shows how much of the problem was yours.
function mark(outcome, label) {
  const fill = OUTCOMES.find((o) => o[0] === outcome)?.[2];
  const a = 2 * Math.PI * (fill ?? 0);
  const r = 5;
  return svg('svg', { class: `mark ${fill === undefined ? 'empty' : fill === null ? 'skip' : fill >= 0.5 ? 'ok' : 'no'}`, viewBox: '0 0 16 16', ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' }) },
    label && svg('title', null, label),
    svg('circle', { cx: 8, cy: 8, r: 7 }),
    fill === null ? svg('path', { d: 'M4.5 8h7' })
      : fill === 1 ? svg('path', { d: 'M8 3a5 5 0 1 0 0 10A5 5 0 1 0 8 3z' })
      : fill > 0 ? svg('path', { d: `M8 8V${8 - r}A${r} ${r} 0 ${a > Math.PI ? 1 : 0} 1 ${8 + r * Math.sin(a)} ${8 - r * Math.cos(a)}z` }) : null);
}

// Codeforces rank colours and names, by rating.
const RANKS = [[1200, 'gray', 'Newbie'], [1400, 'green', 'Pupil'], [1600, 'cyan', 'Specialist'], [1900, 'blue', 'Expert'],
  [2100, 'violet', 'Candidate master'], [2300, 'orange', 'Master'], [2400, 'orange', 'International master'],
  [2600, 'red', 'Grandmaster'], [3000, 'red', 'International grandmaster'], [Infinity, 'red', 'Legendary grandmaster']];
const rank = (r) => RANKS.find(([top]) => r < top);
const rated = (r, text = Math.round(r)) => h('span', { class: 'rated', style: { '--c': `var(--r-${rank(r)[1]})` } }, text);

function difficulty(rating) {
  return h('span', { class: 'diff', style: { '--c': `var(--r-${rank(rating)[1]})` } }, `Difficulty ${rating}`);
}

function verdict(outcome) {
  const kind = !outcome || outcome === 'untried' ? 'none' : outcome === 'solved' || outcome === 'hint' ? 'ok' : 'no';
  return h('span', { class: `verdict ${kind}` }, mark(outcome), outcomeName(outcome));
}

const change = (before, after) => {
  const d = Math.round(after) - Math.round(before);
  return h('span', { class: d > 0 ? 'gain' : d < 0 ? 'loss' : null }, signed(d));
};

// A box with a caption, like the ones down the side of Codeforces.
function box(title, opts, ...kids) {
  const { heading = 'h2', ...attrs } = opts ?? {};
  return h('section', { ...attrs, class: `roundbox${attrs.class ? ` ${attrs.class}` : ''}` },
    title && h(heading, { class: 'caption' }, title), h('div', { class: 'inner' }, ...kids));
}

// A form row: the label on the left, the field and its help on the right.
const field = (label, ...kids) => h('div', { class: 'field' }, label ?? h('span', { class: 'label', 'aria-hidden': 'true' }), ...kids);

const radio = (name, value, checked, ...content) =>
  h('label', { class: 'choice' }, h('input', { type: 'radio', name, value, checked, required: true }), ...content);

/* ---------- Today ---------- */

function logForm(task, onCancel) {
  const minutes = h('input', {
    type: 'number', name: 'minutes', id: 'minutes', min: 0, max: 1440, value: task.minutes, inputmode: 'numeric',
    'data-started': !task.outcome && task.startedAt, // follows the clock until it is edited
    oninput: () => minutes.removeAttribute('data-started'),
  });
  followClock(minutes);
  // Time is not kept for a problem you did not try.
  const untried = (on) => { minutes.disabled = on; };
  untried(task.outcome === 'untried');
  const found = h('p', { class: 'help', role: 'status' });
  const form = h('form', {
    class: 'log',
    onchange: (e) => { if (e.target.name === 'outcome') untried(e.target.value === 'untried'); },
    onsubmit: (e) => {
      e.preventDefault();
      followClock(minutes);
      const data = Object.fromEntries(new FormData(form));
      act(form.querySelector('[type=submit]'), async () => {
        state = await api('log', { ...data, date: task.date });
        editing = null;
        render();
        statusEl.textContent = 'Result saved.';
      });
    },
  },
  field(h('span', { class: 'label', id: `outcome-${task.date}` }, 'Result:'),
    h('div', { class: 'choices', role: 'radiogroup', 'aria-labelledby': `outcome-${task.date}` },
      OUTCOMES.map(([id, name]) => radio('outcome', id, task.outcome === id, verdict(id))))),
  field(h('label', { class: 'label', for: 'minutes' }, 'Minutes spent:'), minutes,
    state.settings.handle && h('div', { class: 'row' },
      h('button', {
        type: 'button', class: 'link',
        onclick: (e) => act(e.currentTarget, async () => {
          const r = await api('check', { date: task.date });
          if (r.minutes !== null) {
            minutes.value = r.minutes;
            minutes.removeAttribute('data-started');
          }
          const wrong = r.wrong ? ` after ${plural(r.wrong, 'failed attempt')}` : '';
          found.textContent = r.accepted ? `Accepted on Codeforces${wrong}. Choose whether you needed a hint.`
            : r.submitted ? `${plural(r.submitted, 'submission')} on Codeforces, none accepted yet.` : 'No submissions on Codeforces yet.';
        }),
      }, 'Check my submissions')),
    found),
  field(h('label', { class: 'label', for: 'notes' }, 'Notes:'),
    h('textarea', { name: 'notes', id: 'notes', maxlength: 5000 }, task.notes ?? ''),
    h('p', { class: 'help' }, 'What would you want to remember? The key idea, a bug you hit, what to try next time.')),
  field(null, h('div', { class: 'row' },
    h('button', { class: 'main', type: 'submit' }, 'Save result'),
    onCancel && h('button', { type: 'button', onclick: onCancel }, 'Cancel'))));
  return form;
}

// Past a few hours the clock says when you came back, not how long you worked.
const MAX_SESSION = 240;
function followClock(input) {
  if (!input?.dataset.started) return;
  const m = minutesSince(Number(input.dataset.started));
  input.value = m <= MAX_SESSION ? m : '';
}

function changesTable(task) {
  return h('table', { class: 'datatable changes' },
    h('thead', null, h('tr', null, h('th', { class: 'left' }, 'Area'), h('th', null, 'Rating'), h('th', null, 'Change'))),
    h('tbody', null, task.changes.map((c) => h('tr', null,
      h('td', { class: 'left' }, c.name, c.id === task.focus && h('span', { class: 'muted' }, ' (focus)')),
      h('td', { class: 'num' }, rated(c.after)),
      h('td', { class: 'num' }, change(c.before, c.after))))));
}

// The last four weeks as a calendar, Monday first, ending with this week.
function calendar() {
  const byDate = Object.fromEntries(state.tasks.map((t) => [t.date, t]));
  const noon = new Date(`${state.today}T12:00:00Z`);
  const sinceMonday = (noon.getUTCDay() + 6) % 7;
  const first = noon.getTime() - (sinceMonday + 21) * 86400000;
  const days = Array.from({ length: 28 }, (_, i) => new Date(first + i * 86400000).toISOString().slice(0, 10));
  return h('ul', { class: 'calendar', 'aria-label': 'The last four weeks' },
    days.slice(0, 7).map((d) => h('li', { class: 'dow', 'aria-hidden': 'true' }, dateText(d, { weekday: 'narrow' }))),
    days.map((d) => {
      const t = byDate[d];
      const label = `${dateText(d)}: ${d > state.today ? 'Still to come' : t ? outcomeName(t.outcome) : 'No problem'}`;
      return h('li', { class: d === state.today ? 'is-today' : d > state.today ? 'future' : null }, mark(t?.outcome, label));
    }));
}

function sidebar(view) {
  const t = state.task;
  const weakest = [...state.skills].sort((a, b) => a.rating - b.rating).slice(0, 5);
  const logged = state.tasks.filter(tried).length;
  const monthAgo = state.timeline.filter((p) => p.date <= addDaysLocal(state.today, -30)).at(-1) ?? state.timeline[0];
  return h('aside', { class: 'side' },
    view !== 'today' && t && box('Today’s problem', null,
      h('a', { href: '#today' }, t.name),
      h('p', { class: 'small' }, difficulty(t.rating), ' · ', t.outcome ? verdict(t.outcome) : t.startedAt ? 'Started' : 'Not started yet')),
    box('You', null,
      h('dl', { class: 'info' },
        h('dt', null, 'Rating:'), h('dd', null, rated(state.overall), ` (${rank(state.overall)[2]})`),
        monthAgo && state.timeline.length > 1 && [h('dt', null, '30 days:'), h('dd', null, change(monthAgo.overall, state.overall))],
        h('dt', null, 'Streak:'), h('dd', null, plural(state.streak, 'day')),
        h('dt', null, 'Tried:'), h('dd', null, plural(logged, 'problem'))),
      spark()),
    box('Last four weeks', null, calendar(),
      h('ul', { class: 'legend' }, OUTCOMES.map(([id, name]) => h('li', null, mark(id), name)))),
    box('Weakest areas', { class: 'flush' },
      h('table', { class: 'datatable' },
        h('thead', null, h('tr', null, h('th', { class: 'left' }, 'Area'), h('th', null, 'Rating'))),
        h('tbody', null, weakest.map((s) => h('tr', null, h('td', { class: 'left' }, s.name), h('td', { class: 'num' }, rated(s.rating)))))),
      h('p', { class: 'after small' }, h('a', { href: '#skills' }, `All ${state.skills.length} areas →`))));
}

function spark() {
  const points = state.timeline.map((p) => p.overall);
  if (points.length < 2) return null;
  const W = 280, H = 44, lo = Math.min(...points), hi = Math.max(...points), span = hi - lo || 1;
  const line = points.map((v, i) => `${i ? 'L' : 'M'}${((i / (points.length - 1)) * W).toFixed(1)} ${(3 + (1 - (v - lo) / span) * (H - 6)).toFixed(1)}`).join('');
  return svg('svg', { class: 'spark', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': `Overall rating went from ${Math.round(points[0])} to ${Math.round(points.at(-1))}` },
    svg('path', { class: 'line', d: line, 'vector-effect': 'non-scaling-stroke' }));
}



function viewToday() {
  const t = state.task;
  if (!t) {
    return [box('No problem yet today', { heading: 'h1' },
      h('p', null, state.notice ?? 'The problem list could not be loaded.'),
      h('button', { class: 'main', onclick: (e) => act(e.currentTarget, refresh) }, 'Try again'))];
  }
  const topicShown = t.outcome || !state.settings.hideTopic || revealed === t.date;
  const unlogged = state.tasks.find((x) => x.date < t.date);
  const begin = () => {
    if (t.startedAt || t.outcome) return;
    const started = Date.now();
    api('start', { date: t.date }).then((s) => {
      // If midnight has passed, stay on the problem that was just opened.
      if (s.today === state.today) state = s;
      else t.startedAt = state.task.startedAt = started;
      keepDraft(render);
    }).catch(() => {});
  };

  const problem = box(`Problem for ${dateText(t.date, { weekday: 'long', day: 'numeric', month: 'long' })}`, { class: 'problem' },
    h('h1', null, t.name),
    h('ul', { class: 'facts' },
      h('li', null, 'Codeforces ', h('span', { class: 'mono' }, t.key)),
      h('li', null, difficulty(t.rating)),
      !t.outcome && h('li', null, `${Math.round(t.chance * 100)}% chance you solve it`)),
    topicShown
      ? h('p', { class: 'why' }, t.why, ' ', h('span', { class: 'muted' }, `Topics: ${t.tags.join(', ')}.`))
      : h('p', { class: 'why muted' }, 'The topic is hidden because it can give away the approach.'),
    h('div', { class: 'row' },
      h('a', {
        class: `button${t.outcome ? '' : ' main'}`, href: t.url, target: '_blank', rel: 'noopener',
        onclick: begin,
        onauxclick: (e) => { if (e.button === 1) begin(); },
      }, t.startedAt || t.outcome ? 'Open on Codeforces' : 'Start on Codeforces'),
      !topicShown && h('button', { onclick: () => { revealed = t.date; keepDraft(render); } }, 'Show topic'),
      !t.outcome && t.swaps < 1 && h('button', {
        onclick: (e) => act(e.currentTarget, async () => { state = await api('swap', { date: t.date }); revealed = null; render(); statusEl.textContent = 'Problem swapped.'; }),
      }, 'I know this one, swap it')),
    t.startedAt && !t.outcome && h('p', { id: 'elapsed' }, elapsedText(minutesSince(t.startedAt))));

  const log = t.outcome && editing !== t.date
    ? box('Your result', null,
      h('div', { class: 'result-head' }, verdict(t.outcome), t.minutes != null && h('span', { class: 'muted' }, `in ${plural(t.minutes, 'minute')}`)),
      t.changes.length ? changesTable(t) : h('p', { class: 'muted' }, 'No rating changed.'),
      t.notes && h('blockquote', { class: 'notes' }, t.notes),
      h('div', { class: 'row' }, h('button', { onclick: () => { editing = t.date; render(); } }, 'Edit result'),
        h('span', { class: 'muted', id: 'next' }, nextText())))
    : box(t.outcome ? 'Edit your result' : 'Log your result', null, logForm(t, t.outcome && (() => { editing = null; render(); })));

  return [state.notice && h('p', { class: 'notice' }, state.notice),
    unlogged?.startedAt && !unlogged.outcome && h('p', { class: 'notice' }, `You started ${unlogged.name} on ${dateText(unlogged.date)} but have not logged it. `, h('a', { href: '#history' }, 'Log it in History')),
    problem, log];
}

// "Next problem in 6 h 12 min": the time left until local midnight.
function nextText() {
  const now = new Date();
  const left = Math.max(1, Math.ceil((new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1) - now) / 60000));
  const hours = Math.floor(left / 60);
  return `Next problem in ${hours ? `${hours} h ` : ''}${left % 60} min`;
}

// A date some days away, written like state.today.
function addDaysLocal(date, n) {
  return new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

const elapsedText = (m) => (m < 1 ? 'Started just now' : m <= 1440 ? `Started ${plural(m, 'minute')} ago` : 'Started more than a day ago');

// Re-rendering must not lose what has been typed into the log form.
function keepDraft(fn) {
  const old = main.querySelector('form');
  const draft = old && Object.fromEntries(new FormData(old));
  if (old?.querySelector('[data-started]')) delete draft.minutes;
  fn();
  const form = main.querySelector('form');
  if (!draft || !form) return;
  for (const [name, value] of Object.entries(draft)) {
    if (!value) continue;
    for (const el of form.querySelectorAll(`[name="${name}"]`)) {
      el.removeAttribute('data-started');
      if (el.type === 'radio') el.checked = el.value === value;
      else el.value = value;
    }
  }
}

// True while a form holds input that has not been saved.
function hasDraft() {
  return [...main.querySelectorAll('input, textarea, select')].some((el) => {
    if (el.type === 'radio' || el.type === 'checkbox') return el.form && el.checked !== el.defaultChecked;
    if (el.tagName === 'SELECT') return el.form && [...el.options].some((o) => o.selected !== o.defaultSelected);
    return !el.dataset.started && el.value !== el.defaultValue;
  });
}

/* ---------- Skills ---------- */

function viewSkills() {
  const rows = [...state.skills].sort((a, b) => a.rating - b.rating);
  const lo = Math.floor(Math.min(...rows.map((s) => s.rating - s.rd)) / 200) * 200;
  const hi = Math.ceil(Math.max(...rows.map((s) => s.rating + s.rd)) / 200) * 200;
  const at = (v) => `${((v - lo) / (hi - lo)) * 100}%`;
  const step = hi - lo > 1400 ? 400 : 200;
  const ticks = [];
  for (let v = lo; v <= hi; v += step) ticks.push(v);

  const logged = state.tasks.filter(tried);
  const alone = logged.filter((t) => t.outcome === 'solved').length;
  const best = state.timeline.length ? Math.max(...state.timeline.map((p) => p.overall)) : state.overall;
  return [
    h('h1', { class: 'page-title' }, 'Skills'),
    box(null, null,
      h('dl', { class: 'info' },
        h('dt', null, 'Overall rating:'), h('dd', null, rated(state.overall), ` (${rank(state.overall)[2]}), best `, rated(best)),
        h('dt', null, 'Problems tried:'), h('dd', null, logged.length),
        h('dt', null, 'Solved on your own:'), h('dd', null, logged.length ? `${Math.round((alone / logged.length) * 100)}% (${alone} of ${logged.length})` : '–'),
        h('dt', null, 'Streak:'), h('dd', null, plural(state.streak, 'day'))),
      h('p', { class: 'muted' }, 'Ratings use the Codeforces difficulty scale: at 1400 in an area, you should solve about half of its 1400 problems.')),
    box('Rating by area', { class: 'flush' },
      h('div', { class: 'scroll' }, h('table', { class: 'datatable skills' },
        h('thead', null, h('tr', null, h('th', { class: 'left' }, 'Area'),
          h('th', { class: 'plot' }, h('div', { class: 'ticks', 'aria-hidden': 'true' }, ticks.map((v) => h('span', { class: v === lo ? 'first' : v === hi ? 'last' : null, style: { left: at(v) } }, v)))),
          h('th', null, 'Rating'), h('th', { class: 'tries' }, 'Days as focus'))),
        h('tbody', null, rows.map((s) => {
          const text = `${s.name}: likely between ${Math.round(s.rating - s.rd)} and ${Math.round(s.rating + s.rd)}`;
          return h('tr', null, h('td', { class: 'left' }, s.name),
            h('td', { class: 'plot' }, h('div', { class: 'track', role: 'img', 'aria-label': text, title: text },
              h('span', { class: 'axis' }),
              h('span', { class: 'avg', style: { left: at(state.overall) } }),
              h('span', { class: 'range', style: { left: at(s.rating - s.rd), width: `${((2 * s.rd) / (hi - lo)) * 100}%` } }),
              h('span', { class: 'dot', style: { left: at(s.rating) } }))),
            h('td', { class: 'num' }, rated(s.rating)),
            h('td', { class: 'num tries' }, s.count));
        })))),
      h('p', { class: 'after small muted' }, `Weakest areas first. The band is the likely range and narrows as you log results; the dashed line is your average, ${Math.round(state.overall)}.`)),
    progress(),
  ];
}

function progress() {
  if (state.timeline.length < 3) {
    return box('Rating graph', null, h('p', { class: 'muted' }, 'A graph of your rating appears here after two logged problems.'));
  }
  const pick = h('select', { id: 'area', class: 'inline', onchange: (e) => { chartSkill = e.target.value; graph.replaceChildren(...lineChart(graph.clientWidth)); } },
    h('option', { value: 'overall', selected: chartSkill === 'overall' }, 'Overall'),
    state.skills.map((s) => h('option', { value: s.id, selected: chartSkill === s.id }, s.name)));
  const graph = h('div', { class: 'chart-box' });
  // Drawn once the box is on screen, at the box's own width.
  requestAnimationFrame(() => graph.replaceChildren(...lineChart(graph.clientWidth)));
  return box('Rating graph', null,
    h('div', { class: 'row' }, h('label', { class: 'label', for: 'area' }, 'Rating to show:'), pick),
    graph);
}

function lineChart(width = main.clientWidth - 80) {
  const data = state.timeline.map((p) => ({ date: p.date, v: chartSkill === 'overall' ? p.overall : p.skills[chartSkill] }));
  const name = chartSkill === 'overall' ? 'Overall' : state.skills.find((s) => s.id === chartSkill).name;
  // Match the drawing width to the screen so text keeps its size.
  const W = Math.max(280, Math.round(width)), H = 240, L = 44, R = 48, T = 12, B = 26;
  const vs = data.map((d) => d.v);
  let lo = Math.floor(Math.min(...vs) / 50) * 50;
  let hi = Math.ceil(Math.max(...vs) / 50) * 50;
  if (hi - lo < 100) { lo -= 50; hi += 50; }
  const step = [50, 100, 200, 500].find((s) => (hi - lo) / s <= 5) ?? 1000;
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const time = (d) => Date.parse(d);
  const t0 = time(data[0].date), t1 = time(data.at(-1).date);
  const x = (d) => L + ((time(d) - t0) / (t1 - t0 || 1)) * (W - L - R);
  const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const ticks = [];
  for (let v = lo; v <= hi; v += step) ticks.push(v);
  const end = data.at(-1);

  const cross = svg('line', { class: 'cross', y1: T, y2: H - B, visibility: 'hidden' });
  const dot = svg('circle', { class: 'pt', r: 5, visibility: 'hidden' });
  const tip = h('div', { class: 'tip', hidden: true });
  let index = data.length - 1;
  const show = (i) => {
    index = Math.max(0, Math.min(data.length - 1, i));
    const d = data[index];
    for (const k of ['x1', 'x2']) cross.setAttribute(k, x(d.date));
    dot.setAttribute('cx', x(d.date)); dot.setAttribute('cy', y(d.v));
    cross.setAttribute('visibility', 'visible'); dot.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.replaceChildren(h('strong', null, Math.round(d.v)), ` ${dateText(d.date)}`);
    tip.style.left = `${Math.max(12, Math.min(88, (x(d.date) / W) * 100))}%`;
    tip.style.top = `${(y(d.v) / H) * 100}%`;
  };
  const hide = () => { for (const el of [cross, dot]) el.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  const chart = svg('svg', {
    viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: 0,
    'aria-label': `${name} rating from ${Math.round(data[0].v)} to ${Math.round(end.v)}. Use the arrow keys to read each day.`,
    onpointermove: (e) => {
      const px = ((e.clientX - chart.getBoundingClientRect().left) / chart.getBoundingClientRect().width) * W;
      show(data.reduce((b, d, i) => (Math.abs(x(d.date) - px) < Math.abs(x(data[b].date) - px) ? i : b), 0));
    },
    onpointerleave: hide, onblur: hide, onfocus: () => show(index),
    onkeydown: (e) => {
      const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (by) { e.preventDefault(); show(index + by); }
    },
  },
  RANKS.map(([top, colour], i) => {
    const bottom = i ? RANKS[i - 1][0] : 0;
    const a = Math.min(top, hi), b = Math.max(bottom, lo);
    return a > b && svg('rect', { class: 'band', x: L, width: W - L - R, y: y(a), height: y(b) - y(a), fill: `var(--r-${colour})` });
  }),
  ticks.map((v) => [svg('line', { class: 'grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }), svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, v)]),
  svg('text', { x: L, y: H - 6 }, dateText(data[0].date, { day: 'numeric', month: 'short' })),
  t1 > t0 && svg('text', { x: W - R, y: H - 6, 'text-anchor': 'end' }, dateText(end.date, { day: 'numeric', month: 'short' })),
  svg('path', { class: 'line', d: data.map((d, i) => `${i ? 'L' : 'M'}${x(d.date).toFixed(1)} ${y(d.v).toFixed(1)}`).join('') }),
  data.length <= 90 && data.slice(0, -1).map((d) => svg('circle', { class: 'day', r: 2.5, cx: x(d.date), cy: y(d.v) })),
  svg('circle', { class: 'pt', r: 4, cx: x(end.date), cy: y(end.v) }),
  svg('text', { x: x(end.date) + 10, y: y(end.v) + 4 }, Math.round(end.v)),
  cross, dot);

  return [h('div', { class: 'chart' }, chart, tip),
    h('details', null, h('summary', null, 'Show as a table'),
      h('table', null, h('thead', null, h('tr', null, h('th', null, 'Day'), h('th', { class: 'num' }, `${name} rating`))),
        h('tbody', null, [...data].reverse().map((d) => h('tr', null, h('td', null, dateText(d.date)), h('td', { class: 'num' }, Math.round(d.v)))))))];
}

/* ---------- History ---------- */

function viewHistory() {
  const past = state.tasks.filter((t) => t.outcome || t.date !== state.today);
  const title = h('h1', { class: 'page-title' }, 'History');
  if (!past.length) {
    return [title, box('Logged problems', null, h('p', null, 'Problems you log show up here with your notes.'),
      h('a', { class: 'button main', href: '#today' }, 'Go to today’s problem'))];
  }
  const rows = past.map((t) => {
    const row = h('tr', { class: 'entry' },
      h('td', { class: 'num' }, dateText(t.date, { day: 'numeric', month: 'short' })),
      h('td', null, h('a', { href: t.url, target: '_blank', rel: 'noopener' }, t.name),
        t.notes && editing !== t.date && h('p', { class: 'notes' }, t.notes)),
      h('td', { class: 'c-diff num' }, rated(t.rating)),
      h('td', null, verdict(t.outcome),
        editing !== t.date && h('div', null, h('button', { class: 'link small', onclick: () => { editing = t.date; render(); } }, t.outcome ? 'Edit result' : 'Log result'))),
      h('td', { class: 'c-time num' }, t.minutes != null ? `${t.minutes} min` : ''),
      h('td', { class: 'c-change' }, t.outcome && t.changes.map((c) => h('div', { class: 'moved' }, `${c.name} `, change(c.before, c.after)))));
    return editing === t.date
      ? [row, h('tr', { class: 'edit-row' }, h('td', { colspan: 6 }, logForm(t, () => { editing = null; render(); })))]
      : row;
  });
  return [title, box(`Logged problems (${past.filter((t) => t.outcome).length})`, { class: 'flush' },
    h('div', { class: 'scroll' }, h('table', { class: 'datatable history' },
      h('thead', null, h('tr', null, h('th', null, 'When'), h('th', { class: 'left' }, 'Problem'), h('th', { class: 'c-diff' }, 'Difficulty'),
        h('th', null, 'Result'), h('th', { class: 'c-time' }, 'Time'), h('th', { class: 'c-change' }, 'Rating change'))),
      h('tbody', null, rows))))];
}

/* ---------- Settings and setup ---------- */

function accountForm(submitLabel) {
  const s = state.settings ?? {};
  const form = h('form', {
    onsubmit: (e) => {
      e.preventDefault();
      const button = form.querySelector('[type=submit]');
      const first = !state.configured;
      act(button, async () => {
        button.textContent = 'Reading Codeforces…';
        try {
          state = await api('setup', Object.fromEntries(new FormData(form)));
        } finally {
          button.textContent = submitLabel;
        }
        if (first) location.hash = 'today';
        render();
        statusEl.textContent = 'Saved.';
      });
    },
  },
  field(h('label', { class: 'label', for: 'handle' }, 'Codeforces handle:'),
    h('input', { type: 'text', name: 'handle', id: 'handle', value: s.handle, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-describedby': 'handle-help' }),
    h('p', { class: 'help', id: 'handle-help' }, 'Optional. Used to read your public submissions, so you start at the right level and never get a problem you have solved.')),
  field(h('label', { class: 'label', for: 'level' }, 'Your level:'),
    h('select', { name: 'level', id: 'level', 'aria-describedby': 'level-help' }, LEVELS.map(([v, name]) => h('option', { value: v, selected: (s.level ?? 1200) === v }, name))),
    h('p', { class: 'help', id: 'level-help' }, 'If your handle has a rating, that is used instead.')),
  field(null, h('button', { class: 'main', type: 'submit' }, submitLabel)));
  return form;
}

// What the circles mean, shown before there is any history.

function viewSetup() {
  return [h('div', { class: 'narrow' },
    h('h1', { class: 'page-title' }, 'One problem a day, aimed at your weak spots'),
    h('p', null, 'Each day you get one Codeforces problem from an area drawn at random, at a difficulty that matches your rating there. Log how it went, and the app updates your rating in 7 areas: dynamic programming, strings, graphs, math, geometry, data structures and misc. You choose how often each area comes up.'),
    box('Where are you starting?', null, accountForm('Get today’s problem')),
    box('Moving from another device?', null,
      h('p', null, 'If you exported a backup elsewhere, import it here to carry on where you left off.'),
      importButton()))];
}

function viewSettings() {
  const s = state.settings;
  const src = state.source;
  const save = (body) => (e) => act(e.currentTarget, async () => { state = await api('settings', body(e)); statusEl.textContent = 'Saved.'; });
  return [h('h1', { class: 'page-title' }, 'Settings'),
    box('Problems', null,
      h('fieldset', { onchange: (e) => save(() => ({ challenge: e.target.value }))({ currentTarget: e.currentTarget }) },
        h('legend', { class: 'label' }, 'Challenge:'),
        h('div', { class: 'choices' }, CHALLENGES.map(([id, name, text]) => radio('challenge', id, s.challenge === id, h('span', null, name, ' ', h('span', { class: 'desc' }, `– ${text.toLowerCase()}`)))))),
      h('p', { class: 'help' }, 'Applies from your next problem.'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.hideTopic, onchange: (e) => save(() => ({ hideTopic: e.target.checked }))(e) }),
        'Hide the topic until I ask for it or log a result')),
    mixPanel(),
    box('Starting level', null,
      h('p', null, src.kind === 'codeforces'
        ? `Set from ${plural(src.solved, 'solved problem')} on Codeforces${src.rating ? ` and your rating of ${src.rating}` : ''}.`
        : `Set to ${src.level} in every area.`),
      h('p', { class: 'help' }, 'Saving here resets the starting point. Your logged results are kept and applied on top.'),
      accountForm('Save starting level')),
    backupPanel(),
    !local && googlePanel(),
    !local && passwordPanel()];
}

// How often each area comes up. Each day's area is drawn at random with these
// chances, whatever came up before.
function mixPanel() {
  const mix = { ...state.settings.mix };
  const inputs = {};
  const shares = {};
  const total = () => Object.values(mix).reduce((t, v) => t + v, 0);
  const show = () => {
    for (const s of state.skills) {
      const pct = Math.round((100 * mix[s.id]) / total());
      shares[s.id].textContent = `${pct}%`;
      inputs[s.id].setAttribute('aria-valuetext', `${mix[s.id]}, comes up ${pct}% of the time`);
    }
  };
  const reset = h('button', { type: 'button' }, 'Back to defaults');
  let saving = Promise.resolve();
  const save = () => {
    const body = { mix: { ...mix } };
    saving = saving.then(() => act(reset, async () => {
      state = await api('settings', body);
      statusEl.textContent = 'Saved.';
    }));
  };
  const rows = state.skills.map((s) => {
    const id = `mix-${s.id}`;
    inputs[s.id] = h('input', {
      type: 'range', id, min: 0, max: 10, step: 1, value: mix[s.id],
      oninput: (e) => {
        mix[s.id] = Number(e.target.value);
        if (!total()) e.target.value = mix[s.id] = 1; // one area has to stay on
        show();
      },
      onchange: save,
    });
    shares[s.id] = h('output', { class: 'share', for: id });
    return [h('label', { for: id }, s.name), inputs[s.id], shares[s.id]];
  });
  reset.addEventListener('click', () => {
    for (const s of state.skills) inputs[s.id].value = mix[s.id] = s.usual;
    show();
    save();
  });
  show();
  return box('How often each area comes up', null,
    h('p', { class: 'help' }, 'Each day’s area is drawn at random with these chances. Past problems never change them, so an area can come up two days running. Set an area to 0 to skip it. Applies from your next problem.'),
    h('div', { class: 'mix' }, rows),
    h('div', { class: 'row' }, reset));
}

function passwordPanel() {
  const has = state.account.password;
  const form = h('form', {
    onsubmit: (e) => {
      e.preventDefault();
      act(form.querySelector('[type=submit]'), async () => {
        await api('password', Object.fromEntries(new FormData(form)));
        state.account.password = true;
        showFlash(has ? 'Password changed. Other devices are logged out.' : `Password set. You can also log in as ${state.user}.`);
      });
    },
  },
  h('input', { type: 'text', name: 'username', value: state.user, autocomplete: 'username', hidden: true, tabindex: -1 }),
  !has && h('p', null, `You log in with Google. Set a password to also log in with your username, ${state.user}.`),
  has && field(h('label', { class: 'label', for: 'current' }, 'Current password:'),
    h('input', { type: 'password', name: 'current', id: 'current', autocomplete: 'current-password', required: true })),
  field(h('label', { class: 'label', for: 'new-password' }, 'New password:'),
    h('input', { type: 'password', name: 'password', id: 'new-password', autocomplete: 'new-password', minlength: 8, required: true, 'aria-describedby': 'new-help' }),
    h('p', { class: 'help', id: 'new-help' }, 'At least 8 characters.')),
  field(null, h('button', { class: 'main', type: 'submit' }, has ? 'Change password' : 'Set password')));
  return box('Password', null, form);
}

function backupPanel() {
  return box('Backup', null,
    h('p', null, local
      ? 'Your progress is saved in this browser only. Clearing this site’s data erases it, and other devices do not see it. Export a backup now and then, and import it to move to another device.'
      : 'Export your progress to keep a copy, or to move it to the website version or another computer.'),
    h('div', { class: 'row' },
      h('button', { class: 'main', onclick: (e) => act(e.currentTarget, exportBackup) }, 'Export backup'),
      importButton()));
}

async function exportBackup() {
  const { backup } = await api('exportBackup', {});
  const file = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const link = h('a', { href: URL.createObjectURL(file), download: `cp-practice-backup-${state.today}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  statusEl.textContent = 'Backup downloaded.';
}

function importButton() {
  const input = h('input', {
    type: 'file', accept: '.json,application/json', hidden: true,
    onchange: () => {
      const [file] = input.files;
      input.value = ''; // choosing the same file again still counts
      if (file) act(button, () => importBackup(file));
    },
  });
  const button = h('button', { type: 'button', onclick: () => input.click() }, 'Import backup');
  return h('span', null, button, input);
}

async function importBackup(file) {
  let backup;
  try {
    backup = JSON.parse(await file.text());
  } catch {
    throw new Error('That file is not a backup from this app.');
  }
  if (state.configured && !confirm('Replace your progress here with the backup? What is here now will be lost unless you export it first.')) return;
  state = await api('importBackup', { backup });
  editing = revealed = null;
  history.replaceState(null, '', '#today'); // unlike setting location.hash, this does not clear the message
  showFlash(`Backup imported: ${plural(state.tasks.filter((t) => t.outcome).length, 'logged problem')}.`);
}

function googlePanel() {
  const linked = state.account.google;
  if (!linked && !state.googleAvailable) return null;
  return box('Google', null,
    linked
      ? h('p', null, `Connected to ${linked}. You can log in with it.`)
      : h('p', null, 'Connect a Google account to log in with it as well as your password.'),
    linked && !state.account.password && h('p', { class: 'help' }, 'To disconnect it, set a password first.'),
    linked
      ? h('button', {
        disabled: !state.account.password,
        onclick: (e) => act(e.currentTarget, async () => {
          await api('google/unlink', {});
          state.account.google = null;
          showFlash('Google account disconnected.');
        }),
      }, 'Disconnect Google')
      : h('button', { class: 'main', onclick: (e) => act(e.currentTarget, () => goToGoogle('link')) }, 'Connect Google account'));
}

async function goToGoogle(mode) {
  const { url } = await api('google/start', { mode });
  location.assign(url);
  await new Promise(() => {}); // keep the button busy while the browser leaves
}

function showFlash(message) {
  flash = message;
  render();
  statusEl.textContent = message;
  scrollTo(0, 0);
}

/* ---------- Logging in ---------- */

function viewAuth() {
  const signup = auth.mode === 'signup' && auth.signups;
  const form = h('form', {
    onsubmit: (e) => {
      e.preventDefault();
      act(form.querySelector('[type=submit]'), async () => {
        await api(signup ? 'signup' : 'login', Object.fromEntries(new FormData(form)));
        auth = flash = null;
        await refresh();
        main.focus();
      });
    },
  },
  field(h('label', { class: 'label', for: 'username' }, 'Username:'),
    h('input', { type: 'text', name: 'username', id: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true,
      ...(signup && { minlength: 3, maxlength: 30, pattern: '[A-Za-z0-9_.\\-]+', 'aria-describedby': 'username-help' }) }),
    signup && h('p', { class: 'help', id: 'username-help' }, '3 to 30 letters, digits, dots, dashes or underscores.')),
  field(h('label', { class: 'label', for: 'password' }, 'Password:'),
    h('input', { type: 'password', name: 'password', id: 'password', autocomplete: signup ? 'new-password' : 'current-password', required: true,
      ...(signup && { minlength: 8, 'aria-describedby': 'password-help' }) }),
    signup && h('p', { class: 'help', id: 'password-help' }, 'At least 8 characters.')),
  field(null, h('div', { class: 'row' }, h('button', { class: 'main', type: 'submit' }, signup ? 'Create account' : 'Log in'),
    auth.signups && !auth.first && h('button', { type: 'button', class: 'link', onclick: () => { auth.mode = signup ? 'login' : 'signup'; auth.notice = null; render(); } },
      signup ? 'I already have an account' : 'Create an account'))));
  return [h('div', { class: 'narrow' },
    auth.notice && h('p', { class: 'notice' }, auth.notice),
    h('p', null, auth.first
      ? 'This is the first account on this server. If you used the app before accounts were added, your progress moves into it.'
      : 'One problem a day, aimed at your weak spots. Log in to see today’s problem.'),
    box(signup ? 'Create an account' : 'Log in', { heading: 'h1', class: 'auth-box' },
      auth.google && h('button', { type: 'button', onclick: (e) => act(e.currentTarget, () => goToGoogle('login')) }, 'Continue with Google'),
      auth.google && h('p', { class: 'or' }, 'or with a username'),
      form))];
}

async function logout(button) {
  await act(button, async () => {
    await api('logout', {});
    state = null;
    editing = revealed = flash = null;
    chartSkill = 'overall';
    auth = { mode: 'login' };
    await refresh().catch((err) => { if (!(err instanceof LoggedOut)) throw err; });
  });
}

/* ---------- Shell ---------- */

function render() {
  if (!state) {
    nav.replaceChildren();
    accountEl.replaceChildren();
    document.title = 'Log in · Daily problem';
    main.replaceChildren(...[flashNote(), ...viewAuth()].filter(Boolean));
    return;
  }
  const view = Object.hasOwn(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : 'today';
  accountEl.replaceChildren(...(local ? [] : [h('span', { class: 'user' }, state.user), h('span', { class: 'sep', 'aria-hidden': 'true' }, '|'),
    h('button', { class: 'link', onclick: (e) => logout(e.currentTarget) }, 'Log out')]));
  nav.replaceChildren(...(state.configured ? Object.entries(VIEWS).map(([id, name]) => h('a', { href: `#${id}`, 'aria-current': id === view && 'page' }, name)) : []));
  document.title = state.configured ? `${VIEWS[view]} · Daily problem` : 'Daily problem';
  if (!state.configured) {
    main.replaceChildren(...[flashNote(), ...viewSetup()].filter(Boolean));
    return;
  }
  const body = { today: viewToday, skills: viewSkills, history: viewHistory, settings: viewSettings }[view]();
  main.replaceChildren(h('div', { class: 'layout' },
    h('div', { class: 'content' }, flashNote(), ...body),
    sidebar(view)));
}

const flashNote = () => flash && h('p', { class: 'notice', role: 'status' }, flash);

async function refresh() {
  state = await api('state');
  render();
}

addEventListener('hashchange', () => {
  flash = null;
  if (!state) return auth && render();
  editing = null;
  render();
  scrollTo(0, 0);
  main.focus({ preventScroll: true });
});
// A tab left open overnight should show the new day's problem.
addEventListener('focus', () => {
  if (state?.configured && state.today !== localToday() && !hasDraft()) refresh().catch(() => {});
});
setInterval(() => {
  const el = document.getElementById('elapsed');
  if (el && state?.task?.startedAt) el.textContent = elapsedText(minutesSince(state.task.startedAt));
  followClock(document.getElementById('minutes'));
  const next = document.getElementById('next');
  if (next) next.textContent = nextText();
}, 20000);

refresh().catch((err) => {
  if (err instanceof LoggedOut) return;
  main.replaceChildren(h('section', { class: 'stack' }, h('h1', null, 'The app could not load'), h('p', null, err.message),
    h('button', { class: 'main', onclick: () => location.reload() }, 'Reload')));
});
