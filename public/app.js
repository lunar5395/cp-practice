import { local, request } from './backend.js';

const OUTCOMES = [
  ['solved', 'Solved on my own', 1],
  ['hint', 'Solved with a hint', 0.5],
  ['editorial', 'Read the editorial', 0.25],
  ['failed', 'Could not solve it', 0],
];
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
  return svg('svg', { class: `mark${fill === undefined ? ' empty' : ''}`, viewBox: '0 0 16 16', ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': 'true' }) },
    label && svg('title', null, label),
    svg('circle', { cx: 8, cy: 8, r: 7 }),
    fill === 1 ? svg('path', { d: 'M8 3a5 5 0 1 0 0 10A5 5 0 1 0 8 3z' })
      : fill > 0 ? svg('path', { d: `M8 8V${8 - r}A${r} ${r} 0 ${a > Math.PI ? 1 : 0} 1 ${8 + r * Math.sin(a)} ${8 - r * Math.cos(a)}z` }) : null);
}

function difficulty(rating) {
  const c = rating < 1200 ? 'gray' : rating < 1400 ? 'green' : rating < 1600 ? 'cyan' : rating < 1900 ? 'blue' : rating < 2100 ? 'violet' : rating < 2400 ? 'orange' : 'red';
  return h('span', { class: 'diff', style: { '--c': `var(--r-${c})` } }, `Difficulty ${rating}`);
}

const radio = (name, value, checked, ...content) =>
  h('label', { class: 'choice' }, h('input', { type: 'radio', name, value, checked, required: true }), ...content);

/* ---------- Today ---------- */

function logForm(task, onCancel) {
  const minutes = h('input', {
    type: 'number', name: 'minutes', id: 'minutes', min: 0, max: 1440, value: task.minutes,
    'data-started': !task.outcome && task.startedAt, // follows the clock until it is edited
    oninput: () => minutes.removeAttribute('data-started'),
  });
  followClock(minutes);
  const found = h('p', { class: 'small muted', role: 'status' });
  const form = h('form', {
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
  h('fieldset', null, h('legend', null, 'How did it go?'),
    h('div', { class: 'choices pairs' }, OUTCOMES.map(([id, name]) => radio('outcome', id, task.outcome === id, mark(id), name)))),
  h('div', null, h('label', { class: 'label', for: 'minutes' }, 'Minutes spent'), minutes),
  h('div', null, h('label', { class: 'label', for: 'notes' }, 'What would you want to remember?'), h('textarea', { name: 'notes', id: 'notes', maxlength: 5000 }, task.notes ?? '')),
  h('div', { class: 'row' },
    h('button', { class: 'main', type: 'submit' }, 'Save result'),
    state.settings.handle && h('button', {
      type: 'button',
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
    }, 'Check my submissions'),
    onCancel && h('button', { type: 'button', onclick: onCancel }, 'Cancel')),
  found);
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
  return h('table', { class: 'changes' },
    h('thead', null, h('tr', null, h('th', null, 'Area'), h('th', { class: 'num' }, 'Rating'), h('th', { class: 'num' }, 'Change'))),
    h('tbody', null, task.changes.map((c) => {
      const before = Math.round(c.before);
      const after = Math.round(c.after);
      return h('tr', null, h('td', null, c.name, c.id === task.focus && h('span', { class: 'muted' }, ' (focus)')),
        h('td', { class: 'num' }, after), h('td', { class: 'num' }, signed(after - before)));
    })));
}

function dayStrip() {
  const byDate = Object.fromEntries(state.tasks.map((t) => [t.date, t]));
  const base = new Date(`${state.today}T12:00:00Z`).getTime();
  const days = Array.from({ length: 28 }, (_, i) => new Date(base - (27 - i) * 86400000).toISOString().slice(0, 10));
  return h('section', { class: 'stack' },
    h('h2', null, state.streak ? `${plural(state.streak, 'day')} in a row` : 'Last four weeks'),
    h('ul', { class: 'days' }, days.map((d) =>
      h('li', null, mark(byDate[d]?.outcome, `${dateText(d)}: ${byDate[d] ? outcomeName(byDate[d].outcome) : 'No problem'}`)))));
}

function viewToday() {
  const t = state.task;
  if (!t) {
    return [h('section', { class: 'stack' }, h('h1', null, 'No problem yet today'),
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

  const head = h('section', { class: 'stack' },
    h('p', { class: 'muted' }, dateText(t.date, { weekday: 'long', day: 'numeric', month: 'long' })),
    h('h1', null, t.name),
    h('ul', { class: 'facts' },
      h('li', null, difficulty(t.rating)),
      h('li', null, 'Codeforces ', h('span', { class: 'mono' }, t.key)),
      !t.outcome && h('li', null, `${Math.round(t.chance * 100)}% chance you solve it`)),
    topicShown
      ? h('p', null, t.why, ' ', h('span', { class: 'muted' }, `Topics: ${t.tags.join(', ')}.`))
      : h('p', { class: 'muted' }, 'The topic is hidden because it can give away the approach.'),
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
    t.startedAt && !t.outcome && h('p', { class: 'small muted', id: 'elapsed' }, elapsedText(minutesSince(t.startedAt))));

  const panel = t.outcome && editing !== t.date
    ? h('div', { class: 'panel stack wide' },
      h('h2', { class: 'row' }, mark(t.outcome), outcomeName(t.outcome), t.minutes != null && h('span', { class: 'muted' }, `in ${plural(t.minutes, 'minute')}`)),
      changesTable(t),
      t.notes && h('p', { class: 'notes' }, t.notes),
      h('div', { class: 'row' }, h('button', { onclick: () => { editing = t.date; render(); } }, 'Edit result'),
        h('span', { class: 'muted' }, 'Your next problem arrives tomorrow.')))
    : h('div', { class: 'panel' }, logForm(t, t.outcome && (() => { editing = null; render(); })));

  return [state.notice && h('p', { class: 'notice' }, state.notice),
    unlogged?.startedAt && !unlogged.outcome && h('p', { class: 'notice' }, `You started ${unlogged.name} on ${dateText(unlogged.date)} but have not logged it. `, h('a', { href: '#history' }, 'Log it in History')),
    head, panel, dayStrip()];
}

const elapsedText = (m) => (m < 1 ? 'Started just now.' : m <= 1440 ? `Started ${plural(m, 'minute')} ago.` : 'Started more than a day ago.');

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

  return [
    h('section', { class: 'stack' },
      h('h1', null, `${Math.round(state.overall)} overall`),
      h('p', null, 'Ratings use the Codeforces difficulty scale: at 1400 in an area, you should solve about half of its 1400 problems. Weakest areas come first.')),
    h('div', { class: 'panel' },
      h('table', { class: 'skills' },
        h('thead', null, h('tr', null, h('th', null, 'Area'),
          h('th', { class: 'plot' }, h('div', { class: 'ticks', 'aria-hidden': 'true' }, ticks.map((v) => h('span', { class: v === lo ? 'first' : v === hi ? 'last' : null, style: { left: at(v) } }, v)))),
          h('th', { class: 'num' }, 'Rating'), h('th', { class: 'num tries' }, 'Days as focus'))),
        h('tbody', null, rows.map((s) => {
          const text = `${s.name}: likely between ${Math.round(s.rating - s.rd)} and ${Math.round(s.rating + s.rd)}`;
          return h('tr', null, h('td', null, s.name),
            h('td', { class: 'plot' }, h('div', { class: 'track', role: 'img', 'aria-label': text, title: text },
              h('span', { class: 'axis' }),
              h('span', { class: 'avg', style: { left: at(state.overall) } }),
              h('span', { class: 'range', style: { left: at(s.rating - s.rd), width: `${((2 * s.rd) / (hi - lo)) * 100}%` } }),
              h('span', { class: 'dot', style: { left: at(s.rating) } }))),
            h('td', { class: 'num' }, Math.round(s.rating)),
            h('td', { class: 'num tries' }, s.count));
        }))),
      h('p', { class: 'small muted', style: { 'margin-top': '1rem' } }, `The band is the likely range and narrows as you log results. The dashed line is your average, ${Math.round(state.overall)}.`)),
    progress(),
  ];
}

function progress() {
  const pick = h('select', { id: 'area', onchange: (e) => { chartSkill = e.target.value; box.replaceChildren(...lineChart()); } },
    h('option', { value: 'overall', selected: chartSkill === 'overall' }, 'Overall'),
    state.skills.map((s) => h('option', { value: s.id, selected: chartSkill === s.id }, s.name)));
  const box = h('div', { class: 'stack wide', style: { width: '100%' } }, lineChart());
  if (state.timeline.length < 3) {
    return h('section', { class: 'stack' }, h('h2', null, 'Progress'), h('p', { class: 'muted' }, 'A chart of your rating appears here after two logged problems.'));
  }
  return h('section', { class: 'stack' }, h('h2', null, 'Progress'),
    h('div', null, h('label', { class: 'label', for: 'area' }, 'Rating to show'), pick), box);
}

function lineChart() {
  const data = state.timeline.map((p) => ({ date: p.date, v: chartSkill === 'overall' ? p.overall : p.skills[chartSkill] }));
  const name = chartSkill === 'overall' ? 'Overall' : state.skills.find((s) => s.id === chartSkill).name;
  // Match the drawing width to the screen so text keeps its size.
  const W = Math.min(820, Math.max(300, main.clientWidth - 40)), H = 240, L = 44, R = 48, T = 12, B = 26;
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
  ticks.map((v) => [svg('line', { class: 'grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }), svg('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, v)]),
  svg('text', { x: L, y: H - 6 }, dateText(data[0].date, { day: 'numeric', month: 'short' })),
  t1 > t0 && svg('text', { x: W - R, y: H - 6, 'text-anchor': 'end' }, dateText(end.date, { day: 'numeric', month: 'short' })),
  svg('path', { class: 'line', d: data.map((d, i) => `${i ? 'L' : 'M'}${x(d.date).toFixed(1)} ${y(d.v).toFixed(1)}`).join('') }),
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
  if (!past.length) {
    return [h('section', { class: 'stack' }, h('h1', null, 'History'), h('p', null, 'Problems you log show up here with your notes.'),
      h('a', { class: 'button main', href: '#today' }, 'Go to today’s problem'))];
  }
  return [h('section', null, h('h1', null, 'History'), past.map((t) => h('article', { class: 'entry' },
    h('div', { class: 'row' }, h('h2', null, h('a', { href: t.url, target: '_blank', rel: 'noopener' }, t.name)), h('span', { class: 'muted small' }, dateText(t.date))),
    h('div', { class: 'row' },
      h('span', { class: 'outcome' }, mark(t.outcome), outcomeName(t.outcome), t.minutes != null && h('span', { class: 'muted' }, `${t.minutes} min`)),
      difficulty(t.rating)),
    t.outcome && h('p', { class: 'small muted' }, t.changes.map((c) => `${c.name} ${signed(Math.round(c.after) - Math.round(c.before))}`).join(', ')),
    t.notes && editing !== t.date && h('p', { class: 'notes' }, t.notes),
    editing === t.date
      ? h('div', { class: 'panel', style: { 'margin-top': '.5rem' } }, logForm(t, () => { editing = null; render(); }))
      : h('div', null, h('button', { class: 'link', onclick: () => { editing = t.date; render(); } }, t.outcome ? 'Edit result' : 'Log result')))))];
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
  h('div', null, h('label', { class: 'label', for: 'handle' }, 'Codeforces handle (optional)'),
    h('input', { type: 'text', name: 'handle', id: 'handle', value: s.handle, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-describedby': 'handle-help' }),
    h('p', { class: 'small muted', id: 'handle-help', style: { 'margin-top': '.4rem' } }, 'Used to read your public submissions, so you start at the right level and never get a problem you have solved.')),
  h('div', null, h('label', { class: 'label', for: 'level' }, 'Your level'),
    h('select', { name: 'level', id: 'level', 'aria-describedby': 'level-help' }, LEVELS.map(([v, name]) => h('option', { value: v, selected: (s.level ?? 1200) === v }, name))),
    h('p', { class: 'small muted', id: 'level-help', style: { 'margin-top': '.4rem' } }, 'If your handle has a rating, that is used instead.')),
  h('div', null, h('button', { class: 'main', type: 'submit' }, submitLabel)));
  return form;
}

function viewSetup() {
  return [h('section', { class: 'stack' },
    h('h1', null, 'One problem a day, aimed at your weak spots'),
    h('p', null, 'Each day you get one Codeforces problem. Log how it went, and the app updates your rating in 13 areas and uses it to choose tomorrow’s.')),
  h('div', { class: 'panel' }, accountForm('Get today’s problem')),
  h('section', { class: 'stack' }, h('h2', null, 'Moving from another device?'),
    h('p', null, 'If you exported a backup elsewhere, import it here to carry on where you left off.'),
    importButton())];
}

function viewSettings() {
  const s = state.settings;
  const src = state.source;
  const save = (body) => (e) => act(e.currentTarget, async () => { state = await api('settings', body(e)); statusEl.textContent = 'Saved.'; });
  return [h('section', null, h('h1', null, 'Settings')),
    h('div', { class: 'panel stack wide' },
      h('fieldset', { onchange: (e) => save(() => ({ challenge: e.target.value }))({ currentTarget: e.currentTarget }) },
        h('legend', null, 'Challenge'),
        h('div', { class: 'choices' }, CHALLENGES.map(([id, name, text]) => radio('challenge', id, s.challenge === id, h('span', null, name, h('br'), h('span', { class: 'small muted' }, text)))))),
      h('p', { class: 'small muted' }, 'Applies from your next problem.'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.hideTopic, onchange: (e) => save(() => ({ hideTopic: e.target.checked }))(e) }),
        'Hide the topic until I ask for it or log a result')),
    h('div', { class: 'panel stack' }, h('h2', null, 'Starting level'),
      h('p', null, src.kind === 'codeforces'
        ? `Set from ${plural(src.solved, 'solved problem')} on Codeforces${src.rating ? ` and your rating of ${src.rating}` : ''}.`
        : `Set to ${src.level} in every area.`),
      h('p', { class: 'small muted' }, 'Saving here resets the starting point. Your logged results are kept and applied on top.'),
      accountForm('Save starting level')),
    backupPanel(),
    !local && googlePanel(),
    !local && passwordPanel()];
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
  has && h('div', null, h('label', { class: 'label', for: 'current' }, 'Current password'),
    h('input', { type: 'password', name: 'current', id: 'current', autocomplete: 'current-password', required: true })),
  h('div', null, h('label', { class: 'label', for: 'new-password' }, 'New password'),
    h('input', { type: 'password', name: 'password', id: 'new-password', autocomplete: 'new-password', minlength: 8, required: true, 'aria-describedby': 'new-help' }),
    h('p', { class: 'small muted', id: 'new-help', style: { 'margin-top': '.4rem' } }, 'At least 8 characters.')),
  h('div', null, h('button', { class: 'main', type: 'submit' }, has ? 'Change password' : 'Set password')));
  return h('div', { class: 'panel stack wide' }, h('h2', null, 'Password'), form);
}

function backupPanel() {
  return h('div', { class: 'panel stack' }, h('h2', null, 'Backup'),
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
  return h('div', { class: 'panel stack' }, h('h2', null, 'Google'),
    linked
      ? h('p', null, `Connected to ${linked}. You can log in with it.`)
      : h('p', null, 'Connect a Google account to log in with it as well as your password.'),
    linked && !state.account.password && h('p', { class: 'small muted' }, 'To disconnect it, set a password first.'),
    h('div', null, linked
      ? h('button', {
        disabled: !state.account.password,
        onclick: (e) => act(e.currentTarget, async () => {
          await api('google/unlink', {});
          state.account.google = null;
          showFlash('Google account disconnected.');
        }),
      }, 'Disconnect Google')
      : h('button', { class: 'main', onclick: (e) => act(e.currentTarget, () => goToGoogle('link')) }, 'Connect Google account')));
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
  h('div', null, h('label', { class: 'label', for: 'username' }, 'Username'),
    h('input', { type: 'text', name: 'username', id: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true,
      ...(signup && { minlength: 3, maxlength: 30, pattern: '[A-Za-z0-9_.\\-]+', 'aria-describedby': 'username-help' }) }),
    signup && h('p', { class: 'small muted', id: 'username-help', style: { 'margin-top': '.4rem' } }, '3 to 30 letters, digits, dots, dashes or underscores.')),
  h('div', null, h('label', { class: 'label', for: 'password' }, 'Password'),
    h('input', { type: 'password', name: 'password', id: 'password', autocomplete: signup ? 'new-password' : 'current-password', required: true,
      ...(signup && { minlength: 8, 'aria-describedby': 'password-help' }) }),
    signup && h('p', { class: 'small muted', id: 'password-help', style: { 'margin-top': '.4rem' } }, 'At least 8 characters.')),
  h('div', { class: 'row' }, h('button', { class: 'main', type: 'submit' }, signup ? 'Create account' : 'Log in'),
    auth.signups && !auth.first && h('button', { type: 'button', class: 'link', onclick: () => { auth.mode = signup ? 'login' : 'signup'; auth.notice = null; render(); } },
      signup ? 'I already have an account' : 'Create an account')));
  const googleButton = auth.google && h('div', { class: 'stack' },
    h('button', { type: 'button', onclick: (e) => act(e.currentTarget, () => goToGoogle('login')) }, 'Continue with Google'),
    h('p', { class: 'small muted' }, 'Or use a username and password:'));
  return [
    auth.notice && h('p', { class: 'notice' }, auth.notice),
    h('section', { class: 'stack' },
      h('h1', null, signup ? 'Create an account' : 'Log in'),
      auth.first
        ? h('p', null, 'This is the first account on this server. If you used the app before accounts were added, your progress moves into it.')
        : h('p', null, 'One problem a day, aimed at your weak spots.')),
    h('div', { class: 'panel stack wide' }, googleButton, form),
  ];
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
  accountEl.replaceChildren(...(local ? [] : [h('span', null, state.user), h('button', { class: 'link', onclick: (e) => logout(e.currentTarget) }, 'Log out')]));
  const view = Object.hasOwn(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : 'today';
  nav.replaceChildren(...(state.configured ? Object.entries(VIEWS).map(([id, name]) => h('a', { href: `#${id}`, 'aria-current': id === view && 'page' }, name)) : []));
  document.title = state.configured ? `${VIEWS[view]} · Daily problem` : 'Daily problem';
  const body = !state.configured ? viewSetup() : { today: viewToday, skills: viewSkills, history: viewHistory, settings: viewSettings }[view]();
  main.replaceChildren(...[flashNote(), ...body].filter(Boolean));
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
}, 20000);

refresh().catch((err) => {
  if (err instanceof LoggedOut) return;
  main.replaceChildren(h('section', { class: 'stack' }, h('h1', null, 'The app could not load'), h('p', null, err.message),
    h('button', { class: 'main', onclick: () => location.reload() }, 'Reload')));
});
