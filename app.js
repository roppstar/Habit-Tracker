'use strict';

// Before this hour, "today" is still the previous day.
const CUTOFF_HOUR = 4;
const BACKUP_DAYS = 14;

const RECORDS_KEY = 'habit-tracker:records';
const ANCHORS_KEY = 'habit-tracker:anchors';
const EXPORT_KEY = 'habit-tracker:last-export';

const FIELDS = {
  morning_energy: { label: 'Morning energy', type: 'rating' },
  bedtime: { label: 'Bedtime last night', type: 'time' },
  wake_time: { label: 'Wake time', type: 'time' },
  evening_energy: { label: 'Evening energy', type: 'rating' },
  accomplishment: { label: 'Accomplishment', type: 'rating' },
  exercise: { label: 'Exercise', type: 'hours' },
  outdoors: { label: 'Outdoors', type: 'hours' },
  screen_hrs: { label: 'Recreational screen time', type: 'hours' },
  class_hrs: { label: 'Class', type: 'hours' },
  work_hrs: { label: 'Work', type: 'hours' },
  deadline: { label: 'Deadline', type: 'yesno' },
  sick: { label: 'Sick', type: 'yesno' },
};
const SECTIONS = {
  morning: { stamp: 'morning_saved_at', fields: ['morning_energy', 'bedtime', 'wake_time'] },
  ratings: { stamp: 'evening_saved_at', fields: ['evening_energy', 'accomplishment'] },
  habits: { stamp: 'habits_saved_at', fields: ['exercise', 'outdoors', 'screen_hrs', 'class_hrs', 'work_hrs', 'deadline', 'sick'] },
};
const STAMPS = ['morning_saved_at', 'evening_saved_at', 'habits_saved_at', 'updated_at'];
const VALUE_COLUMNS = Object.keys(FIELDS);
const COLUMNS = ['date', ...VALUE_COLUMNS, ...STAMPS];

const DEFAULT_ANCHORS = {
  morning_energy: {
    2: 'Dragging myself up; could go straight back to sleep',
    5: 'Awake and functional, but not eager',
    8: 'Rested and clear-headed, ready to start',
  },
  evening_energy: {
    2: 'Drained; only fit for lying down',
    5: 'Tired, but could manage a small task',
    8: 'Still lively; could happily take on more',
  },
  accomplishment: {
    2: 'Little of what mattered got done',
    5: 'Did the necessary things, nothing more',
    8: 'Made real progress on what mattered',
  },
};

// ---------- dates ----------

const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return isoDate(d); };
const isValidDate = (s) => /^\d{4}-\d\d-\d\d$/.test(s) && isoDate(parseDate(s)) === s;
const showDate = (s, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => parseDate(s).toLocaleDateString(undefined, opts);
const showTime = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };

function currentDay(now = new Date()) {
  const day = isoDate(now);
  return now.getHours() < CUTOFF_HOUR ? addDays(day, -1) : day;
}

function timestamp(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const zone = `${off < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
  return `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${zone}`;
}

// ---------- storage ----------

function load(key, fallback) {
  const text = localStorage.getItem(key);
  return text === null ? fallback : JSON.parse(text);
}
function store(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    toast('Not saved: this phone would not store the data. Free some space and try again.');
    return false;
  }
}

let records = load(RECORDS_KEY, {});           // date -> record; blank values are absent
let anchors = load(ANCHORS_KEY, DEFAULT_ANCHORS);

function setRecords(next) {
  if (!store(RECORDS_KEY, next)) return false;
  records = next;
  return true;
}

// ---------- validation ----------

// Turns typed or imported text into a stored value. '' means blank -> undefined.
function parseValue(field, text) {
  const t = String(text ?? '').trim();
  if (t === '') return undefined;
  const { type } = FIELDS[field];
  if (type === 'time') {
    const m = /^(\d{1,2}):(\d\d)(?::\d\d)?\s*([ap]m)?$/i.exec(t);
    let h = m ? Number(m[1]) : NaN;
    if (m && m[3]) h = h >= 1 && h <= 12 ? (h % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0) : NaN;
    if (!(h < 24) || Number(m[2]) > 59) throw new Error('needs a clock time such as 23:30');
    return `${pad(h)}:${m[2]}`;
  }
  const n = /^\d*[.,]?\d+$|^\d+[.,]$/.test(t) ? Number(t.replace(',', '.')) : NaN;
  if (type === 'hours' && !(n <= 24)) throw new Error('needs a number of hours from 0 to 24');
  if (type === 'rating' && !(Number.isInteger(n) && n <= 10)) throw new Error('needs a whole number from 0 to 10');
  if (type === 'yesno' && n !== 0 && n !== 1) throw new Error('needs 1 (yes) or 0 (no)');
  return n;
}

function hoursAsleep(bedtime, wake) {
  const hours = (s) => { const [h, m] = s.split(':').map(Number); return h + m / 60; };
  return hours(wake) + 6 - ((hours(bedtime) - 18 + 24) % 24);
}

// ---------- CSV ----------

function toCSV(recs) {
  const cell = (v) => (v === undefined ? '' : /[",\r\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const rows = Object.keys(recs).sort().map((date) => COLUMNS.map((c) => cell(c === 'date' ? date : recs[date][c])));
  return [COLUMNS, ...rows].map((r) => r.join(',')).join('\r\n') + '\r\n';
}

function splitCSV(text) {
  const rows = [[]];
  let cell = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (ch === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); }
    else if (ch !== '\r') cell += ch;
  }
  rows.at(-1).push(cell);
  return rows;
}

function fromCSV(text) {
  const [head, ...rows] = splitCSV(text);
  const names = head.map((h) => h.trim());
  const missing = ['date', ...VALUE_COLUMNS].filter((c) => !names.includes(c));
  if (missing.length) throw new Error(`This file is missing these columns: ${missing.join(', ')}.`);
  const out = {}, problems = [];
  rows.forEach((row, i) => {
    if (row.every((c) => c.trim() === '')) return;
    const get = (c) => (names.includes(c) ? (row[names.indexOf(c)] ?? '').trim() : '');
    const date = get('date');
    if (!isValidDate(date)) { problems.push(`Row ${i + 2}: date “${date}” should look like 2026-01-31`); return; }
    if (out[date]) problems.push(`Row ${i + 2}: ${date} appears twice`);
    const rec = {};
    for (const c of VALUE_COLUMNS) {
      try {
        const v = parseValue(c, get(c));
        if (v !== undefined) rec[c] = v;
      } catch (e) { problems.push(`Row ${i + 2}: ${c} ${e.message}`); }
    }
    for (const c of STAMPS) if (get(c)) rec[c] = get(c);
    if (VALUE_COLUMNS.some((c) => c in rec)) out[date] = rec;
  });
  if (problems.length) {
    const more = problems.length > 5 ? `\n…and ${problems.length - 5} more` : '';
    throw new Error(`Nothing was imported. Fix these and try again:\n${problems.slice(0, 5).join('\n')}${more}`);
  }
  if (!Object.keys(out).length) throw new Error('This file has no days in it.');
  return out;
}

// ---------- screen state ----------

const $ = (id) => document.getElementById(id);
let day = currentDay();
let today = day;
let tab = new Date().getHours() >= CUTOFF_HOUR && new Date().getHours() < 15 ? 'morning' : 'evening';
let drafts = {};            // date -> unsaved {field: text or value}; '' means cleared
let errors = {};            // field -> message, for the day on screen
let editingAnchors = null;  // rating field whose descriptions are being edited
let pendingImport = null, importError = '';
let historyShown = 30;

const record = () => records[day] ?? {};
const draft = () => drafts[day] ?? {};
const value = (f) => (f in draft() ? draft()[f] : record()[f] ?? '');
const hasAny = (rec, fields) => fields.some((f) => f in rec);

function setDraft(field, v) {
  const d = { ...draft(), [field]: v };
  if (String(v) === String(record()[field] ?? '')) delete d[field];
  drafts[day] = d;
  if (!Object.keys(d).length) delete drafts[day];
  delete errors[field];
}

function goTo(newDay, newTab = tab) {
  day = newDay; tab = newTab; errors = {}; editingAnchors = null;
  render();
  window.scrollTo(0, 0);
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 4000);
}

// ---------- saving ----------

function save(name) {
  const { stamp, fields } = SECTIONS[name];
  const rec = { ...record() };
  for (const f of fields) {
    try {
      const v = parseValue(f, value(f));
      if (v === undefined) delete rec[f]; else rec[f] = v;
    } catch (e) { errors[f] = `${FIELDS[f].label} ${e.message}.`; }
  }
  const bad = fields.find((f) => errors[f]);
  if (bad) {
    render();
    document.querySelector(`[data-field="${bad}"] input`)?.focus();
    return;
  }
  if (name === 'morning' && rec.bedtime && rec.wake_time) {
    const slept = hoursAsleep(rec.bedtime, rec.wake_time);
    if ((slept < 2 || slept > 16) && !confirm(`Bedtime ${showTime(rec.bedtime)} and wake time ${showTime(rec.wake_time)} don’t look like one night’s sleep. Save anyway?`)) return;
  }
  const now = timestamp();
  if (hasAny(rec, fields)) rec[stamp] ??= now; else delete rec[stamp];
  rec.updated_at = now;
  const next = { ...records, [day]: rec };
  if (!hasAny(rec, VALUE_COLUMNS)) delete next[day];
  if (!setRecords(next)) return;

  const rest = { ...draft() };
  for (const f of fields) delete rest[f];
  if (Object.keys(rest).length) drafts[day] = rest; else delete drafts[day];

  const blank = fields.filter((f) => !(f in rec)).map((f) => FIELDS[f].label.toLowerCase());
  toast(blank.length ? `Saved. Left blank: ${blank.join(', ')}.` : 'Saved.');
  navigator.storage?.persist?.();
  render();
  if (name === 'ratings') $('habits')?.scrollIntoView({ behavior: 'smooth' });
}

function deleteDay() {
  if (!confirm(`Delete everything logged for ${showDate(day)}? This can’t be undone.`)) return;
  const next = { ...records };
  delete next[day];
  if (!setRecords(next)) return;
  delete drafts[day];
  toast('Day deleted.');
  render();
}

// ---------- building the page ----------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && !k.includes('-')) node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

// Tapping the chosen button again clears it.
function choice(field, v, text = String(v), label) {
  const on = String(value(field)) === String(v);
  const b = el('button', {
    type: 'button', className: 'choice', textContent: text, 'aria-pressed': String(on),
    onclick: () => {
      setDraft(field, on ? '' : v);
      render();
      document.querySelector(`[data-key="${field}-${v}"]`)?.focus({ preventScroll: true });
    },
  });
  b.dataset.key = `${field}-${v}`;
  if (label) b.setAttribute('aria-label', label);
  return b;
}

function errorNote(field) {
  return errors[field] ? el('p', { className: 'error', textContent: errors[field] }) : null;
}

function ratingField(field) {
  const editing = editingAnchors === field;
  const list = el('dl', { className: 'anchors' });
  for (const n of [2, 5, 8]) {
    list.append(el('dt', { textContent: n }), el('dd', {}, editing
      ? el('input', { type: 'text', maxLength: 120, value: anchors[field][n], 'aria-label': `What ${n} means`, 'data-anchor': n })
      : anchors[field][n]));
  }
  const toggle = () => {
    if (editing) {
      const next = structuredClone(anchors);
      for (const input of list.querySelectorAll('input')) next[field][input.dataset.anchor] = input.value.trim();
      if (!store(ANCHORS_KEY, next)) return;
      anchors = next;
    }
    editingAnchors = editing ? null : field;
    render();
  };
  return el('div', { className: 'field', role: 'group', 'aria-label': FIELDS[field].label },
    el('div', { className: 'fieldhead' },
      el('h3', { textContent: FIELDS[field].label }),
      el('button', { type: 'button', className: 'link', textContent: editing ? 'Save descriptions' : 'Edit descriptions', onclick: toggle })),
    el('div', { className: 'scale' }, ...Array.from({ length: 11 }, (_, n) => choice(field, n))),
    list);
}

function timeField(field) {
  const last = Object.keys(records).filter((d) => d < day && records[d][field]).sort().at(-1);
  const lastTime = last && records[last][field];
  const input = el('input', {
    type: 'time', value: value(field), 'aria-label': FIELDS[field].label,
    oninput: (e) => { setDraft(field, e.target.value); refreshButtons(); },
  });
  const box = el('div', { className: 'row' },
    el('h3', { textContent: FIELDS[field].label }), el('div', { className: 'controls' }, input));
  const shortcut = lastTime && el('button', {
    type: 'button', className: 'link', textContent: `Same as last time: ${showTime(lastTime)}`,
    onclick: () => { setDraft(field, lastTime); render(); },
  });
  return el('div', { className: 'field', 'data-field': field }, box, shortcut, errorNote(field));
}

function hoursField(field) {
  const input = el('input', {
    type: 'text', inputMode: 'decimal', autocomplete: 'off', value: value(field), placeholder: 'hrs',
    'aria-label': `${FIELDS[field].label}, hours`,
    oninput: (e) => {
      setDraft(field, e.target.value.trim());
      zero.setAttribute('aria-pressed', String(e.target.value.trim() === '0'));
      refreshButtons();
    },
  });
  const zero = choice(field, 0, '0', `${FIELDS[field].label}: zero hours`);
  return el('div', { 'data-field': field },
    el('div', { className: 'row' }, el('h3', { textContent: FIELDS[field].label }),
      el('div', { className: 'controls' }, zero, input)),
    errorNote(field));
}

function yesNoField(field, hint) {
  return el('div', { className: 'row', role: 'group', 'aria-label': FIELDS[field].label },
    el('div', {}, el('h3', { textContent: FIELDS[field].label }), hint && el('p', { className: 'hint', textContent: hint })),
    el('div', { className: 'controls' }, choice(field, 1, 'Yes'), choice(field, 0, 'No')));
}

function saveButton(name, text) {
  const b = el('button', { type: 'button', className: 'primary', onclick: () => save(name) });
  b.dataset.save = name;
  b.dataset.text = text;
  return b;
}

function refreshButtons() {
  for (const b of document.querySelectorAll('[data-save]')) {
    const { fields } = SECTIONS[b.dataset.save];
    const saved = hasAny(record(), fields);
    const changed = fields.some((f) => f in draft());
    b.disabled = !changed;
    b.textContent = saved ? (changed ? 'Save changes' : 'Saved') : b.dataset.text;
  }
}

function deleteButton() {
  return records[day] && el('button', { type: 'button', className: 'link danger', textContent: 'Delete this day', onclick: deleteDay });
}

function morningScreen() {
  return [
    el('section', {}, ratingField('morning_energy'), timeField('bedtime'), timeField('wake_time'), saveButton('morning', 'Save morning')),
    deleteButton(),
  ];
}

function eveningScreen() {
  const habitsOpen = hasAny(record(), [...SECTIONS.ratings.fields, ...SECTIONS.habits.fields]);
  const [d1, d2] = [day, addDays(day, 1)].map((d) => showDate(d, { weekday: 'long' }));
  return [
    el('section', {}, ratingField('evening_energy'), ratingField('accomplishment'), saveButton('ratings', 'Save and continue')),
    habitsOpen && el('section', { id: 'habits' },
      el('h2', { textContent: 'How the day was spent' }),
      ...SECTIONS.habits.fields.slice(0, 5).map(hoursField),
      el('p', { className: 'hint', textContent: 'Decimal hours: 15 min is 0.25, 45 min is 0.75. An outdoor run counts as both exercise and outdoors.' }),
      el('div', { className: 'group' },
        yesNoField('deadline', `Exam or major assignment due ${d1} or ${d2}`),
        yesNoField('sick')),
      saveButton('habits', 'Save habits')),
    deleteButton(),
  ];
}

function historyScreen() {
  const dates = Object.keys(records).sort();
  const first = dates[0];
  const list = el('section', {}, el('h2', { textContent: 'Days' }));
  if (!first) list.append(el('p', { className: 'hint', textContent: 'No days logged yet. Days you skip will show here so you can fill them in.' }));
  else {
    let d = dates.at(-1) > today ? dates.at(-1) : today, shown = 0;
    for (; d >= first && shown < historyShown; d = addDays(d, -1), shown++) list.append(dayRow(d));
    list.append(el('p', { className: 'hint', textContent: 'Filled: complete. Outlined: some blanks. Dashed: not logged.' }));
    if (d >= first) list.append(el('button', { type: 'button', className: 'secondary', textContent: 'Show 30 more days', onclick: () => { historyShown += 30; render(); } }));
  }
  return [list, backupSection(dates.length)];
}

function dayRow(d) {
  const rec = records[d] ?? {};
  const go = d;
  const mark = (name, text, target) => {
    const { fields } = SECTIONS[name];
    const n = fields.filter((f) => f in rec).length;
    const state = n === fields.length ? 'done' : n ? 'partial' : '';
    const words = { done: 'complete', partial: 'some blanks', '': 'not logged' }[state];
    return el('button', { type: 'button', className: `mark ${state}`, textContent: text, 'aria-label': `${showDate(d)}, ${text}: ${words}`, onclick: () => goTo(go, target) });
  };
  return el('div', { className: 'day' }, el('span', { textContent: showDate(d) }),
    mark('morning', 'Morning', 'morning'), mark('ratings', 'Evening', 'evening'), mark('habits', 'Habits', 'evening'));
}

function backupSection(count) {
  const last = load(EXPORT_KEY, null);
  const file = el('input', { type: 'file', accept: '.csv,text/csv,text/plain', hidden: true, id: 'importfile', onchange: (e) => readImport(e.target.files[0]) });
  const box = el('section', {}, el('h2', { textContent: 'Backup and analysis' }),
    el('p', { className: 'hint', textContent: `${last ? `Last exported ${showDate(last)}.` : 'Never exported.'} Your entries exist only on this phone, so export regularly.` }),
    el('button', { type: 'button', className: 'primary', textContent: 'Export CSV', disabled: !count, onclick: exportCSV }),
    el('button', { type: 'button', className: 'secondary', textContent: 'Import CSV', onclick: () => file.click() }), file);
  if (importError) box.append(...importError.split('\n').map((t) => el('p', { className: 'error', textContent: t })));
  if (pendingImport) {
    const dates = Object.keys(pendingImport);
    const clash = dates.filter((d) => records[d] && VALUE_COLUMNS.some((c) => records[d][c] !== pendingImport[d][c])).length;
    const fresh = dates.filter((d) => !records[d]).length;
    box.append(el('p', { textContent: `This file has ${dates.length} ${dates.length === 1 ? 'day' : 'days'}: ${fresh} not on this phone, ${clash} that differ from what’s here.` }));
    if (fresh) box.append(el('button', { type: 'button', className: 'secondary', textContent: `Add the ${fresh} new only`, onclick: () => finishImport(false) }));
    if (clash) box.append(el('button', { type: 'button', className: 'secondary', textContent: `Add new and replace the ${clash} that differ`, onclick: () => finishImport(true) }));
    box.append(el('button', { type: 'button', className: 'secondary', textContent: 'Cancel import', onclick: () => { pendingImport = null; render(); } }));
  }
  return box;
}

const backupDue = () => {
  const n = Object.keys(records).length;
  const last = load(EXPORT_KEY, null);
  return n >= 7 && (!last || addDays(last, BACKUP_DAYS) <= today);
};

// ---------- export and import ----------

async function exportCSV() {
  const name = `habits-${isoDate(new Date())}.csv`;
  const file = new File([toCSV(records)], name, { type: 'text/csv' });
  // iPhone and iPad: Home Screen apps save files through the share sheet.
  if ('standalone' in navigator && navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) {
      if (e.name !== 'AbortError') toast('The share sheet did not open. Try again.');
      return;
    }
  } else {
    const url = URL.createObjectURL(file);
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  store(EXPORT_KEY, isoDate(new Date()));
  render();
}

async function readImport(file) {
  if (!file) return;
  pendingImport = null; importError = '';
  try { pendingImport = fromCSV(await file.text()); } catch (e) { importError = e.message; }
  render();
}

function finishImport(replace) {
  const next = { ...records };
  let n = 0;
  for (const [d, rec] of Object.entries(pendingImport)) {
    const differs = next[d] && VALUE_COLUMNS.some((c) => next[d][c] !== rec[c]);
    if (!next[d] || (replace && differs)) { next[d] = rec; delete drafts[d]; n++; }
  }
  if (!setRecords(next)) return;
  pendingImport = null;
  toast(`Imported ${n} ${n === 1 ? 'day' : 'days'}.`);
  render();
}

// ---------- render ----------

function render() {
  today = currentDay();
  const theme = tab === 'evening' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name=theme-color]').content = theme === 'dark' ? '#11171f' : '#f3f6f8';
  $('datebar').hidden = tab === 'history';
  $('datetext').textContent = (day === today ? 'Today, ' : day === addDays(today, -1) ? 'Yesterday, ' : '') + showDate(day);
  $('datepick').value = day;
  $('datepick').max = today;
  $('next').disabled = day >= today;
  $('install').hidden = !('standalone' in navigator) || navigator.standalone;
  for (const b of document.querySelectorAll('nav button')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    if (b.dataset.tab === 'history') b.textContent = backupDue() ? 'History (back up)' : 'History';
  }
  const screen = { morning: morningScreen, evening: eveningScreen, history: historyScreen }[tab]();
  $('main').replaceChildren(...screen.filter(Boolean));
  refreshButtons();
}

$('prev').onclick = () => goTo(addDays(day, -1));
$('next').onclick = () => goTo(addDays(day, 1));
$('datepick').onchange = (e) => goTo(isValidDate(e.target.value) && e.target.value <= today ? e.target.value : day);
for (const b of document.querySelectorAll('nav button')) {
  b.onclick = () => { pendingImport = null; importError = ''; goTo(day, b.dataset.tab); };
}

// Reopened on a new day: move to it, unless there are unsaved entries on screen.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  const now = currentDay();
  if (now === today) return;
  if (day === today && !drafts[day]) goTo(now, new Date().getHours() < 15 ? 'morning' : 'evening');
  else render();
});

render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
