// Assignment Manager — front end. Plain DOM, no build step.

const $ = (sel) => document.querySelector(sel);

const prefs = (() => {
  try {
    return JSON.parse(localStorage.getItem('prefs')) || {};
  } catch {
    return {};
  }
})();
const savePrefs = () => {
  try {
    localStorage.setItem('prefs', JSON.stringify(prefs));
  } catch {}
};

const state = {
  items: [],
  timeLog: [], // time entries: { id, course, courseOriginal, courseColor, date: 'YYYY-MM-DD', minutes, itemId, itemTitle, note }
  minutesByItem: new Map(), // assignment id -> total minutes logged
  weekCounts: {}, // empty-week overrides: { Monday 'YYYY-MM-DD': { course display name: true (count) | false (skip) } }
  timeEdit: null, // the week table's edit mode, unsaved: { totals: Map(cell key -> new total minutes), counts: Map(cell key -> true | false) }
  cellEdit: null, // one week-table cell being edited outside edit mode: { key, value, error }
  semesters: [], // named date ranges over the one time log: { id, name, start, end } ('YYYY-MM-DD'), by start
  currentSemesterId: null,
  semester: null, // the current semester (from currentSemesterId), or null when there are none
  assignmentInfo: [], // saved titles of assignments with logged time: { id, title, due, course, courseOriginal, courseColor }
  semesterView: null, // the semester the Time view shows when it isn't the current one (its id)
  sources: {},
  configured: true,
  view: prefs.view || 'week',
  course: prefs.course || '',
  showDone: prefs.showDone ?? true,
  showHidden: false,
  weekStart: startOfWeek(new Date()),
  detailId: null,
};

// ---------- helpers ----------

function startOfWeek(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // Monday
  return d;
}
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sameDay = (a, b) => a.toDateString() === b.toDateString();
const fmtDay = (d) => d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const fmtShort = (d) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const fmtTime = (d) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
// Local calendar dates as 'YYYY-MM-DD' (time entries store dates this way, not as instants).
const dateKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseDateKey = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};
// 90 -> "1h 30m", 45 -> "45m", 120 -> "2h"
function fmtDuration(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}
const fmtHours = (minutes) => (minutes / 60).toFixed(1);

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node) node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

// Automatic, stable color per course name, as #rrggbb (hsl(hue, 65%, 50%)).
function autoCourseColor(course) {
  let h = 0;
  for (const ch of course || '') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  const a = 0.65 * 0.5;
  const channel = (n) => {
    const k = (n + hue / 30) % 12;
    return Math.round(255 * (0.5 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return '#' + [0, 8, 4].map((n) => channel(n).toString(16).padStart(2, '0')).join('');
}

// The color shown for an item's course: the user's pick, else the automatic one.
const courseColorOf = (item) => item.courseColor || autoCourseColor(item.course);

// A color input wrapped as a field: swatch, optional name and hint, and the current hex value.
function colorField(input, name, hint) {
  ColorPicker.attach(input); // our themed picker instead of the browser's
  const hex = el('span', { class: 'hex' }, input.value);
  input.addEventListener('input', () => (hex.textContent = input.value));
  const text = name && el('span', { class: 'name' }, name, hint && el('span', { class: 'hint' }, hint));
  return el('label', { class: 'color-field' }, input, text, hex);
}

// Call after setting a color input's value in code (which fires no input event).
function syncColorField(input) {
  const hex = input.closest('.color-field')?.querySelector('.hex');
  if (hex) hex.textContent = input.value;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
}

// ---------- data ----------

// refresh: sync now (the Sync button, saving settings) and report the result in a toast.
async function load(refresh = false, { quiet = false } = {}) {
  $('#syncBtn').disabled = true;
  $('#syncBtn').textContent = 'Syncing…';
  try {
    const data = await api(`/api/assignments${refresh ? '?refresh=1' : ''}`);
    Object.assign(state, data);
    state.semester = state.semesters.find((s) => s.id === state.currentSemesterId) || null;
    state.loadError = null;
    indexTime();
  } catch (err) {
    state.loadError = err.message;
  } finally {
    $('#syncBtn').disabled = false;
    $('#syncBtn').textContent = 'Sync';
  }
  render();
  if (refresh && !quiet) {
    const lines = statusLines();
    if (lines.some((l) => l.error)) return showToast('Sync finished with errors', lines);
    const { canvas, calendar } = state.sources;
    const counts = [canvas && `${canvas.count} assignment${canvas.count === 1 ? '' : 's'} from Canvas`, calendar && `${calendar.count} from calendars`].filter(Boolean);
    showToast(counts.length ? `Synced: ${counts.join(', ')}` : 'Synced', counts.length ? [] : [{ text: 'No sources connected yet.' }], { ms: 6000 });
  }
}

let toastTimer = null;
// action: an optional { label, onclick } button in the toast (e.g. Undo); ms: how long it stays.
function showToast(title, lines = [], { action, ms } = {}) {
  const toast = $('#toast');
  const errors = lines.some((l) => l.error);
  const hide = () => {
    toast.classList.add('leaving');
    toastTimer = setTimeout(() => (toast.hidden = true), 300);
  };
  const undo = () => {
    clearTimeout(toastTimer);
    toast.hidden = true;
    action.onclick();
  };
  const button = action && el('button', { type: 'button', class: 'toast-action', onclick: undo }, action.label);
  toast.replaceChildren(el('div', { class: 'toast-head' }, el('b', {}, title), button), ...lines.map((l) => el('div', { class: l.error ? 'error' : '' }, l.text)));
  toast.hidden = false;
  toast.classList.remove('leaving');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, ms || (errors ? 8000 : action ? 6000 : 4000));
}

// A small ⓘ button whose explanation shows on hover or keyboard focus (one shared floating tip, so
// it isn't clipped by scrolling tables). The text is also the button's accessible description.
let tipId = 0;
function infoTip(text, label = 'More info') {
  const id = `tip-text-${++tipId}`;
  return el(
    'button',
    { type: 'button', class: 'info-btn', 'aria-label': label, 'aria-describedby': id, 'data-tip': text, onclick: (e) => (e.preventDefault(), e.stopPropagation(), showTip(e.currentTarget)) },
    'ⓘ',
    el('span', { id, class: 'sr-only' }, text),
  );
}
function showTip(button) {
  let tip = document.querySelector('.tip-pop');
  if (!tip) tip = el('div', { class: 'tip-pop', role: 'tooltip' });
  (button.closest('dialog') || document.body).append(tip); // inside an open modal, outside would be hidden
  tip.textContent = button.dataset.tip;
  tip.hidden = false;
  const r = button.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = tip;
  tip.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8))}px`;
  tip.style.top = `${r.bottom + 6 + h <= innerHeight ? r.bottom + 6 : Math.max(8, r.top - 6 - h)}px`;
}
const hideTip = () => document.querySelector('.tip-pop')?.setAttribute('hidden', '');
document.addEventListener('mouseover', (e) => (e.target.closest?.('.info-btn') ? showTip(e.target.closest('.info-btn')) : null));
document.addEventListener('mouseout', (e) => e.target.closest?.('.info-btn') && hideTip());
document.addEventListener('focusin', (e) => (e.target.matches?.('.info-btn') ? showTip(e.target) : hideTip()));
document.addEventListener('keydown', (e) => e.key === 'Escape' && hideTip(), true);

// After a save: ignore clicks for a moment, and a repeated Enter/Space until another key or the mouse is
// used (at most a few seconds), so a double click or a second Enter doesn't land on whatever is
// underneath or now has focus (the next card, + Add, Edit weeks, …).
function swallowInput(ms = 500) {
  const blockClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };
  const blockKey = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return endKeys();
    e.preventDefault();
    e.stopPropagation();
  };
  const endKeys = () => {
    document.removeEventListener('keydown', blockKey, true);
    document.removeEventListener('pointerdown', endKeys, true);
  };
  document.addEventListener('click', blockClick, true);
  document.addEventListener('keydown', blockKey, true);
  document.addEventListener('pointerdown', endKeys, true);
  setTimeout(() => document.removeEventListener('click', blockClick, true), ms);
  setTimeout(endKeys, 3000);
}

// Run fn once at a time (one click or Enter = one save); the button is disabled while it runs.
async function once(flagHolder, button, fn) {
  if (flagHolder.busy) return;
  flagHolder.busy = true;
  if (button) button.disabled = true;
  try {
    return await fn();
  } finally {
    flagHolder.busy = false;
    if (button) button.disabled = false;
  }
}

// Focus after a dialog closes: its opener if it's still on the page, else the element that replaced it
// (matched by data-focus), so a redraw doesn't drop focus to the page.
const dialogOpeners = new WeakMap();
function showDialog(dialog, focusKey) {
  const opener = document.activeElement;
  dialogOpeners.set(dialog, { opener, key: focusKey ?? opener?.dataset?.focus });
  dialog.showModal();
}
function restoreFocus(dialog) {
  const saved = dialogOpeners.get(dialog);
  setTimeout(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    const target = (saved?.opener?.isConnected && saved.opener) || (saved?.key && document.querySelector(`[data-focus="${CSS.escape(saved.key)}"]`));
    target?.focus();
  });
}
document.querySelectorAll('dialog').forEach((d) => d.addEventListener('close', () => restoreFocus(d)));
// Point focus at an item's card after a redraw (e.g. after Unhide).
function focusItem(id) {
  setTimeout(() => document.querySelector(`[data-focus="${CSS.escape(`item:${id}`)}"]`)?.focus());
}

// Unsaved-input guard for Add, Settings and Log time: closing with changes asks first.
const formSnapshot = (form) => [...form.elements].map((e) => (e.type === 'checkbox' ? e.checked : e.value)).join('\u0001');
function markClean(form) {
  form.dataset.snapshot = formSnapshot(form);
}
const isDirty = (form) => form.dataset.snapshot != null && form.dataset.snapshot !== formSnapshot(form);
function confirmDiscard(dialog) {
  const form = dialog.querySelector('form');
  return !form || !isDirty(form) || confirm('Discard what you entered?');
}
// Escape on a dropdown closes only the dropdown (Firefox also sends the dialog a cancel): the first
// Escape while a dropdown has focus keeps the dialog open; a second one closes it as usual.
let escapedSelect = null;
document.addEventListener('focusin', () => (escapedSelect = null));
document.addEventListener('change', () => (escapedSelect = null));
for (const id of ['addDialog', 'settingsDialog', 'timeDialog', 'detailDialog', 'reviewDialog', 'semesterDialog']) {
  $(`#${id}`).addEventListener('cancel', (e) => {
    const active = document.activeElement;
    if (active?.tagName === 'SELECT' && escapedSelect !== active) {
      escapedSelect = active;
      return e.preventDefault();
    }
    if (!confirmDiscard(e.target)) e.preventDefault();
  });
}

// Hidden: hidden by the user (Hide) or by Hide overdue (stored as `dismissed`). One concept in the UI.
const isHidden = (item) => Boolean(item.hidden || item.dismissed);

function visibleItems() {
  return state.items.filter(
    (i) => (!state.course || i.course === state.course) && (state.showDone || !i.done) && (state.showHidden || !isHidden(i)),
  );
}

const isOverdue = (item) => Boolean(item.due) && !item.done && new Date(item.due) < new Date();
// Overdue items that still show as overdue (hidden ones don't count toward "Overdue" / "Hide overdue").
const overdueShown = () => visibleItems().filter((i) => isOverdue(i) && !isHidden(i));

async function bulkUpdate(changes) {
  for (const { id, ...rest } of changes) Object.assign(state.items.find((i) => i.id === id), rest);
  render();
  await api('/api/items/bulk', { method: 'POST', body: { changes } });
}

const byDue = (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.title.localeCompare(b.title);

async function patchItem(id, changes) {
  const item = state.items.find((i) => i.id === id);
  Object.assign(item, changes);
  render();
  await api(`/api/items/${encodeURIComponent(id)}`, { method: 'PATCH', body: changes });
}

// ---------- rendering ----------

function render() {
  document.querySelectorAll('.segmented button').forEach((b) => b.setAttribute('aria-selected', b.dataset.view === state.view));
  document.body.classList.toggle('view-time', state.view === 'time');
  $('#skipLink').textContent = state.view === 'time' ? 'Skip to the week table' : 'Skip to assignments';
  $('#showDone').checked = state.showDone;
  $('#showHidden').checked = state.showHidden;
  renderCourseFilter();
  // Another semester than the current one always shows all of its classes.
  const otherSemester = state.view === 'time' && Boolean(state.semesterView);
  $('#courseFilter').disabled = otherSemester;
  $('#courseFilter').title = otherSemester ? 'Other semesters show every class' : '';
  renderStatus();
  renderClearButtons();
  fitToolbar();

  const main = $('#main');
  main.replaceChildren();
  if (!state.configured && !state.items.length && state.view !== 'time' && !state.semesters.length) {
    main.append(
      el('div', { class: 'empty' }, 'No sources connected yet. ', el('button', { onclick: openSettings }, 'Open settings'), ' to connect Canvas and your other calendar feeds.'),
    );
    return;
  }
  main.append({ week: renderWeek, list: renderList, time: renderTime }[state.view]());
}

function renderCourseFilter() {
  const courses = [...new Set(state.items.map((i) => i.course))].sort();
  const select = $('#courseFilter');
  select.replaceChildren(el('option', { value: '' }, 'All courses'), ...courses.map((c) => el('option', { value: c }, c)));
  if (!courses.includes(state.course)) state.course = '';
  select.value = state.course;
}

// One option per displayed course. The value is the course's original name, so a manual item
// keeps following any later rename; renamed-together courses collapse into one option.
function courseOptions() {
  const byDisplay = new Map();
  for (const item of state.items) {
    if (item.course !== 'Other' && !byDisplay.has(item.course)) byDisplay.set(item.course, item.courseOriginal);
  }
  return [...byDisplay].sort(([a], [b]) => a.localeCompare(b)).map(([display, original]) => ({ display, original }));
}

// One { text, error } line per source, plus a server error if the last load failed.
function statusLines() {
  const labels = { canvas: 'Canvas', calendar: 'Calendar feeds' };
  const lines = Object.entries(state.sources).map(([name, s]) => {
    if (s.error) return { text: `${labels[name]}: ${s.error}`, error: true };
    const when = s.fetchedAt ? `${fmtShort(new Date(s.fetchedAt))} ${fmtTime(new Date(s.fetchedAt))}` : 'never';
    return { text: `${labels[name]}: ${s.count} items, synced ${when}` };
  });
  if (state.loadError) lines.push({ text: `Could not reach server: ${state.loadError}`, error: true });
  return lines;
}

// The sync status lives in the Sync button's tooltip; only errors are shown on the page.
function renderStatus() {
  const lines = statusLines();
  $('#syncBtn').title = lines.length ? lines.map((l) => l.text).join('\n') : 'No sources connected yet';
  const errors = lines.filter((l) => l.error);
  $('#status').hidden = !errors.length;
  $('#status').replaceChildren(...errors.flatMap((l, i) => [i ? ' · ' : '', el('span', { class: 'error' }, l.text)]));
}

// Center the toolbar's middle group when it fits with --toolbar-gap of whitespace on both sides
// (the sides are equal columns, so the wider side sets the room); otherwise give it its own row.
function fitToolbar() {
  const bar = $('.toolbar');
  const style = getComputedStyle(bar);
  const gap = parseFloat(style.columnGap) || 0;
  const room = bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const natural = (group) => {
    const shown = [...group.children].filter((c) => c.getClientRects().length);
    return shown.reduce((sum, c) => sum + c.getBoundingClientRect().width, 0) + 8 * Math.max(0, shown.length - 1);
  };
  const side = Math.max(natural(bar.querySelector('.toolbar-left')), natural(bar.querySelector('.toolbar-right')));
  bar.classList.toggle('stacked', 2 * side + natural(bar.querySelector('.toolbar-middle')) + 2 * gap > room);
}
window.addEventListener('resize', fitToolbar);

function renderClearButtons() {
  const overdue = overdueShown().length;
  const hidden = state.items.filter(isHidden).length;
  $('#clearOverdueBtn').hidden = !overdue;
  $('#clearOverdueBtn').textContent = `Hide overdue (${overdue})`;
  $('#clearedBtn').hidden = !hidden;
  $('#clearedBtn').textContent = `Hidden (${hidden})`;
  if ($('#clearedDialog').open) renderClearedList();
}

// The Hidden dialog: "Hidden overdue" (from Hide overdue) and "Hidden by you" (from Hide).
const restoreOverdue = (items) => items.map((i) => ({ id: i.id, dismissed: false }));
const restoreHidden = (items) => items.map((i) => ({ id: i.id, hidden: false }));
function renderClearedList() {
  const sorted = (filter) => state.items.filter(filter).sort((a, b) => byDue(b, a));
  const overdue = sorted((i) => i.dismissed);
  const byYou = sorted((i) => i.hidden);
  const row = (item, restore) =>
    el(
      'div',
      { class: 'cleared-row', style: `--course: ${courseColorOf(item)}` },
      el(
        'div',
        { class: 'body' },
        el('div', { class: 'title' }, item.title),
        el('div', { class: 'meta' }, item.due ? `${item.course} · due ${fmtDay(new Date(item.due))}${item.allDay ? '' : ` ${fmtTime(new Date(item.due))}`}` : `${item.course} · no due date`),
      ),
      el('button', { type: 'button', class: 'restore-one', onclick: (e) => restoreItems(restore([item]), e.currentTarget, `Restored: ${item.title}`) }, 'Restore'),
    );
  const group = (title, items, restore, restoreLabel) =>
    items.length
      ? [
          el(
            'div',
            { class: 'cleared-head' },
            el('h3', {}, `${title} (${items.length})`),
            el('div', { class: 'spacer' }),
            el('button', { type: 'button', onclick: (e) => restoreItems(restore(items), e.currentTarget) }, restoreLabel),
          ),
          ...items.map((item) => row(item, restore)),
        ]
      : [];
  const rows = [...group('Hidden overdue', overdue, restoreOverdue, 'Restore overdue'), ...group('Hidden by you', byYou, restoreHidden, 'Restore hidden by you')];
  $('#clearedList').replaceChildren(...(rows.length ? rows : [el('small', {}, 'Nothing hidden.')]));
  $('#restoreAllBtn').hidden = !rows.length;
}

// Restore from the Hidden dialog: a toast says what came back, and focus stays in the dialog (on the
// Restore that took the row's place, or the dialog's heading once nothing is left).
function restoreItems(changes, button, message) {
  const restoreButtons = () => [...document.querySelectorAll('#clearedList .restore-one')];
  const index = Math.max(0, restoreButtons().indexOf(button));
  bulkUpdate(changes);
  showToast(message || `Restored ${changes.length} item${changes.length === 1 ? '' : 's'}`);
  const next = restoreButtons();
  (next[Math.min(index, next.length - 1)] || $('#clearedTitle')).focus();
}

function renderCard(item, { showDate = false } = {}) {
  const due = item.due ? new Date(item.due) : null;
  const overdue = isOverdue(item);
  const meta = [
    showDate && due && el('span', { class: 'list-date' }, fmtDay(due)),
    due && !item.allDay && el('span', {}, fmtTime(due)),
    el('span', {}, item.course),
    item.points != null && el('span', {}, `${item.points} pts`),
    item.submitted && el('span', { class: 'badge submitted' }, item.graded && item.score != null ? `Graded ${item.score}/${item.points}` : 'Submitted'),
    item.missing && el('span', { class: 'badge missing' }, 'Missing'),
    item.late && el('span', { class: 'badge late' }, 'Late'),
    overdue && !item.missing && el('span', { class: 'badge overdue' }, 'Overdue'),
    item.source === 'manual' && el('span', { class: 'badge' }, 'manual'),
    item.notes && el('span', { title: item.notes }, '📝'),
    state.minutesByItem.get(item.id) && el('span', { class: 'time-chip', title: 'Time logged' }, `⏱ ${fmtDuration(state.minutesByItem.get(item.id))}`),
  ];
  const hidden = isHidden(item);
  if (hidden) meta.push(el('button', { type: 'button', class: 'unhide-btn', tabindex: -1, onclick: () => unhideItem(item) }, 'Unhide'));
  // One tab stop per card (the title); its checkbox, ⏱, Hide and Unhide join the tab order while focus is in the card.
  const setInner = (card, on) => card.querySelectorAll('input, .log-btn, .hide-btn, .unhide-btn').forEach((c) => (c.tabIndex = on ? 0 : -1));
  return el(
    'div',
    {
      class: `card${item.done ? ' done' : ''}${hidden ? ' hidden-item' : ''}${overdue && !hidden ? ' overdue' : ''}`,
      style: `--course: ${courseColorOf(item)}`,
      onfocusin: (e) => setInner(e.currentTarget, true),
      onfocusout: (e) => e.currentTarget.contains(e.relatedTarget) || setInner(e.currentTarget, false),
    },
    el('input', { type: 'checkbox', checked: item.done, tabindex: -1, title: 'Mark done', 'aria-label': `Done: ${item.title}`, onchange: (e) => patchItem(item.id, { done: e.target.checked }) }),
    el('div', { class: 'body' }, el('button', { type: 'button', class: 'title', 'data-focus': `item:${item.id}`, onclick: () => openDetail(item.id) }, item.title), el('div', { class: 'meta' }, meta)),
    // ⏱ shows on hover/focus only, so checking an item off never asks about time. Hide is always shown on
    // Overdue cards (where people look for it), otherwise on hover/focus.
    el(
      'div',
      { class: 'card-actions' },
      el('button', { type: 'button', class: 'log-btn', tabindex: -1, title: 'Log time', 'aria-label': `Log time for ${item.title}`, onclick: (e) => openLogPopover(item, e.currentTarget) }, '⏱'),
      !hidden && el('button', { type: 'button', class: 'hide-btn', tabindex: -1, title: 'Hide', 'aria-label': `Hide ${item.title}`, onclick: () => hideItem(item) }),
    ),
  );
}

// Hide one item (a card's Hide button or the details dialog). Its card goes away unless Show hidden is
// on, so focus moves to the next card; the toast's Undo brings it back.
function hideItem(item) {
  if (item.hidden) return; // a second click on a card that's already going
  swallowInput(); // a double click mustn't hide the card that moves up under the pointer
  const titles = [...document.querySelectorAll('#main .card .title')];
  const index = titles.findIndex((t) => t.dataset.focus === `item:${item.id}`);
  const neighbor = (titles[index + 1] || titles[index - 1])?.dataset.focus;
  const hadFocus = document.activeElement?.closest?.('.card') || $('#detailDialog').open;
  patchItem(item.id, { hidden: true });
  if (hadFocus || state.showHidden) setTimeout(() => document.querySelector(`[data-focus="${CSS.escape(state.showHidden ? `item:${item.id}` : neighbor || '')}"]`)?.focus());
  showToast(`Hidden: ${item.title}`, [], { action: { label: 'Undo', onclick: () => unhideItem(item, 'Restored') } });
}

function unhideItem(item, verb = 'Unhid') {
  const change = { id: item.id };
  if (item.hidden) change.hidden = false;
  if (item.dismissed) change.dismissed = false;
  bulkUpdate([change]);
  showToast(verb === 'Unhid' ? `Unhid “${item.title}”` : `${verb}: ${item.title}`);
  focusItem(item.id);
}

// Arrow keys between cards: List and Week views (Up/Down within a day, Left/Right between days), Home/End.
function moveCardFocus(e) {
  const title = e.target.closest?.('.card .title');
  if (!title || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return false;
  const all = [...document.querySelectorAll('#main .card .title')];
  let next = null;
  if (e.key === 'Home') next = all[0];
  else if (e.key === 'End') next = all.at(-1);
  else if (state.view === 'week' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    const days = [...document.querySelectorAll('#main .day')];
    const day = title.closest('.day');
    const index = [...day.querySelectorAll('.card .title')].indexOf(title);
    const step = e.key === 'ArrowLeft' ? -1 : 1;
    for (let d = days.indexOf(day) + step; d >= 0 && d < days.length && !next; d += step) {
      const cards = [...days[d].querySelectorAll('.card .title')];
      next = cards[Math.min(index, cards.length - 1)];
    }
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    const scope = state.view === 'week' ? [...title.closest('.day').querySelectorAll('.card .title')] : all;
    next = scope[scope.indexOf(title) + (e.key === 'ArrowUp' ? -1 : 1)];
  } else return false; // Left/Right in the List view: nothing to move to
  e.preventDefault();
  next?.focus();
  return true;
}

const CARD_KEYS =
  '↑ ↓ move between assignments (← → between days in the Week view), Home / End jump to the first or last. Tab and Shift+Tab reach a focused card’s checkbox, ⏱ Log time and Hide. Escape goes back to the toolbar. Outside a card, ← → change the week.';
const OVERDUE_INFO =
  'Overdue: past its due date and not checked off. Hide (the eye on a card) or Hide overdue moves items to Hidden in the toolbar, where you can restore them.';

// weeks: how many weeks to move, or 0 for the current week.
// In the Time view, the table follows the pager into another semester's weeks (not while editing weeks).
function shiftWeek(weeks) {
  state.weekStart = weeks ? addDays(state.weekStart, 7 * weeks) : startOfWeek(new Date());
  if (state.view === 'time' && !state.timeEdit) {
    const semester = semesterOfWeek(state.weekStart);
    if (semester) state.semesterView = semester.id === state.semester?.id ? null : semester.id;
    else if (!weeks) state.semesterView = null;
    state.cellEdit = null;
  }
  render();
}

// Centered week switcher above the Week grid and the Time view: ‹ date range › and Today.
function renderPager() {
  const weeksFrom = (from) => Math.round((state.weekStart - from) / (7 * 864e5)); // round: DST makes some weeks an hour short
  const offset = weeksFrom(startOfWeek(new Date()));
  const relative =
    offset === 0 ? 'this week' : offset === -1 ? 'last week' : offset === 1 ? 'next week' : offset < 0 ? `${-offset} weeks ago` : `in ${offset} weeks`;
  // Which semester the week belongs to: "Fall 2026 · Week 3 of 16 · this week", or "Between semesters".
  const semester = semesterOfWeek(state.weekStart);
  const where = semester
    ? `${semester.name} · Week ${weeksFrom(startOfWeek(parseDateKey(semester.start))) + 1} of ${allWeeksOf(semester.start, semester.end).length}`
    : state.semesters.length
      ? 'Between semesters'
      : '';
  return el(
    'div',
    { class: 'pager' },
    el('button', { type: 'button', class: 'arrow', title: 'Previous week (←)', 'aria-label': 'Previous week', onclick: () => shiftWeek(-1) }, '‹'),
    el('div', { class: 'range' }, `${fmtShort(state.weekStart)} – ${fmtShort(addDays(state.weekStart, 6))}`, el('small', {}, where ? `${where} · ${relative}` : relative)),
    el('button', { type: 'button', class: 'arrow', title: 'Next week (→)', 'aria-label': 'Next week', onclick: () => shiftWeek(1) }, '›'),
    el('button', { type: 'button', class: 'today', disabled: offset === 0, onclick: () => shiftWeek(0) }, 'Today'),
    state.view === 'week' && el('span', { class: 'pager-info' }, infoTip(CARD_KEYS, 'Keyboard keys')),
  );
}

function renderWeek() {
  const start = state.weekStart;
  const end = addDays(start, 7);
  const items = visibleItems().filter((i) => i.due && new Date(i.due) >= start && new Date(i.due) < end).sort(byDue);
  const today = new Date();
  const sunday = addDays(start, 6);
  // Hide Sunday when it has nothing to show (and isn't today) so the other days get more room.
  const showSunday = sameDay(sunday, today) || items.some((i) => sameDay(new Date(i.due), sunday));

  const days = Array.from({ length: showSunday ? 7 : 6 }, (_, n) => {
    const day = addDays(start, n);
    const dayItems = items.filter((i) => sameDay(new Date(i.due), day));
    const open = dayItems.filter((i) => !i.done).length;
    return el(
      'section',
      { class: `day${sameDay(day, today) ? ' today' : ''}` },
      el('div', { class: 'day-head' }, fmtDay(day), el('span', {}, dayItems.length ? `${open} left` : '')),
      el('div', { class: 'day-items' }, dayItems.map((i) => renderCard(i))),
    );
  });
  // A past semester's assignments aren't kept: say so instead of showing an empty week.
  const semester = semesterOfWeek(start);
  if (isPastSemester(semester)) {
    return el(
      'div',
      {},
      renderPager(),
      el(
        'div',
        { class: 'empty' },
        `${semester.name} is a past semester; its assignments aren’t kept. `,
        el('button', { type: 'button', onclick: () => ((state.view = prefs.view = 'time'), savePrefs(), switchSemester(semester.id)) }, 'See its time'),
      ),
    );
  }
  return el('div', {}, renderPager(), el('div', { class: `week${showSunday ? '' : ' no-sunday'}` }, days));
}

function renderList() {
  const now = new Date();
  const weekEnd = addDays(startOfWeek(now), 7);
  const groups = { Overdue: [], 'This week': [], Later: [], 'No due date': [], 'Earlier (done)': [] };
  for (const item of visibleItems().sort(byDue)) {
    const due = item.due ? new Date(item.due) : null;
    if (!due) groups['No due date'].push(item);
    else if (due < now) groups[item.done ? 'Earlier (done)' : 'Overdue'].push(item);
    else if (due < weekEnd) groups['This week'].push(item);
    else groups.Later.push(item);
  }
  groups['Earlier (done)'].reverse(); // most recent first

  const sections = Object.entries(groups)
    .filter(([, list]) => list.length)
    .map(([name, list]) =>
      el(
        'section',
        { class: 'group' },
        // Hidden items (shown with Show hidden) don't count toward the group's number.
        el('h2', { class: name === 'Overdue' ? 'overdue' : '' }, `${name} (${list.filter((i) => !isHidden(i)).length})`),
        el('div', { class: 'items' }, list.map((i) => renderCard(i, { showDate: true }))),
      ),
    );
  if (sections.length) {
    const overdueFirst = Boolean(groups.Overdue.length);
    const text = overdueFirst ? `${OVERDUE_INFO} Keys: ${CARD_KEYS}` : CARD_KEYS;
    sections[0].querySelector('h2').append(el('span', { class: 'list-info' }, infoTip(text, overdueFirst ? 'About Overdue and keyboard keys' : 'Keyboard keys')));
  }
  return el('div', { class: 'list-view' }, sections.length ? sections : el('div', { class: 'empty' }, 'Nothing to show. 🎉'));
}

// ---------- dialogs ----------

function openDetail(id) {
  const item = state.items.find((i) => i.id === id);
  state.detailId = id;
  const dialog = $('#detailDialog');
  dialog.style.setProperty('--course', courseColorOf(item));
  $('#detailCourse').textContent = item.course;
  $('#detailTitle').textContent = item.title;
  const due = item.due ? new Date(item.due) : null;
  $('#detailMeta').textContent = [
    due ? `Due ${fmtDay(due)}${item.allDay ? '' : ` at ${fmtTime(due)}`}` : 'No due date',
    item.points != null ? `${item.points} pts` : null,
    { canvas: 'Canvas', calendar: 'Calendar feed', manual: 'Added manually' }[item.source],
  ]
    .filter(Boolean)
    .join(' · ');
  $('#detailLink').hidden = !item.url;
  $('#detailLink').href = item.url || '#';
  $('#detailDescription').textContent = (item.description || '').trim();
  $('#detailNotes').value = item.notes;
  $('#detailHide').textContent = isHidden(item) ? 'Unhide' : 'Hide';
  $('#detailDelete').hidden = item.source !== 'manual';
  renderDetailTime();
  showDialog(dialog, `item:${id}`);
}

function renderDetailTime() {
  const item = state.items.find((i) => i.id === state.detailId);
  if (!item) return;
  const entries = state.timeLog.filter((t) => t.itemId === item.id).sort((a, b) => a.date.localeCompare(b.date));
  const total = entries.reduce((sum, t) => sum + t.minutes, 0);
  $('#detailTimeTotal').textContent = total ? fmtDuration(total) : 'None yet';
  $('#detailTimeTotal').classList.toggle('none', !total);
  $('#detailTimeEntries').replaceChildren(
    ...entries.map((t) =>
      el('div', { class: 'time-section-entry' }, el('span', {}, fmtDay(parseDateKey(t.date))), t.note && el('span', { class: 'note' }, t.note), el('span', { class: 'dur' }, fmtDuration(t.minutes))),
    ),
  );
}
$('#detailLogTime').addEventListener('click', (e) => openLogPopover(state.items.find((i) => i.id === state.detailId), e.currentTarget));

function saveNotes() {
  const item = state.items.find((i) => i.id === state.detailId);
  const notes = $('#detailNotes').value;
  if (item && notes !== item.notes) patchItem(item.id, { notes });
}
$('#detailNotes').addEventListener('change', saveNotes);
$('#detailDialog').addEventListener('close', saveNotes);
$('#detailHide').addEventListener('click', () => {
  const item = state.items.find((i) => i.id === state.detailId);
  if (!item || !$('#detailDialog').open) return; // a second click after it closed
  if (isHidden(item)) {
    $('#detailDialog').close();
    swallowInput(); // a double click mustn't open the card that's now under the pointer
    return unhideItem(item);
  }
  hideItem(item); // while the dialog is still open, so focus goes to the next card
  $('#detailDialog').close();
});
$('#detailDelete').addEventListener('click', async () => {
  if (!confirm('Delete this assignment?')) return;
  const id = state.detailId;
  state.detailId = null;
  $('#detailDialog').close();
  await api(`/api/manual/${encodeURIComponent(id)}`, { method: 'DELETE' });
  load();
});

// Enter pressed again right after adding (focus is back on + Add) mustn't open an empty Add box: until
// the mouse or another key is used (or a few seconds pass), Enter on + Add is ignored.
let addRepeatGuard = false;
const endAddGuard = (e) => {
  if (e?.type === 'keydown' && e.key === 'Enter') return;
  addRepeatGuard = false;
  document.removeEventListener('pointerdown', endAddGuard, true);
  document.removeEventListener('keydown', endAddGuard, true);
};
function startAddGuard() {
  addRepeatGuard = true;
  document.addEventListener('pointerdown', endAddGuard, true);
  document.addEventListener('keydown', endAddGuard, true);
  setTimeout(endAddGuard, 4000);
}
$('#addBtn').addEventListener('click', () => {
  if (addRepeatGuard) return;
  $('#addForm').reset();
  $('#addForm').elements.dueDate.setCustomValidity('');
  const options = courseOptions();
  const select = $('#addForm').elements.course;
  select.replaceChildren(
    el('option', { value: '', disabled: true }, 'Choose a course…'),
    ...options.map((o) => el('option', { value: o.original }, o.display)),
    el('option', { value: 'Other' }, 'Other (no course)'),
  );
  // Preselect the course being filtered on, if any.
  select.value = options.find((o) => o.display === state.course)?.original ?? '';
  $('#addError').hidden = true;
  markClean($('#addForm'));
  showDialog($('#addDialog'));
});
// Save on submit (fires synchronously on the button click or Enter) rather than on the dialog's close event.
// The form is novalidate, so missing fields get a short inline message instead of a browser bubble.
const addSaving = {};
$('#addForm').addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;
  e.preventDefault(); // close only once it's saved
  const f = $('#addForm').elements;
  const date = f.dueDate.value;
  const time = f.dueTime.value;
  const showError = (message, field) => {
    $('#addError').textContent = message;
    $('#addError').hidden = false;
    field?.focus();
  };
  if (!f.title.value.trim()) return showError('Enter a title.', f.title);
  if (!f.course.value) return showError('Choose a course.', f.course);
  if (time && !date) return showError('Pick a date for this time, or clear the time.');
  if (!f.url.checkValidity()) return showError('Enter a full link (https://…) or leave it blank.', f.url);
  // A date with no time is an all-day item, due at the end of that day (like all-day feed items).
  const due = date ? new Date(`${date}T${time || '23:59'}`).toISOString() : null;
  once(addSaving, e.submitter, async () => {
    try {
      await api('/api/manual', {
        method: 'POST',
        body: { title: f.title.value, course: f.course.value, due, allDay: Boolean(date && !time), url: f.url.value },
      });
    } catch (err) {
      return showError(`Couldn’t add it: ${err.message}`);
    }
    startAddGuard();
    $('#addDialog').close();
    swallowInput(); // a repeated Enter mustn't reopen an empty Add box
    const course = f.course.selectedOptions[0]?.textContent || '';
    showToast(
      `Added “${f.title.value.trim()}”`,
      [{ text: due ? `${course} · due ${fmtDay(new Date(due))}` : `${course} · it’s in List › No due date` }],
    );
    load();
  });
});
$('#addForm').addEventListener('input', () => ($('#addError').hidden = true));

// Cancel buttons are type="button" (so Enter can't trigger them); they close their dialog, asking first
// when there's unsaved input.
document.querySelectorAll('[data-close]').forEach((b) =>
  b.addEventListener('click', () => {
    const dialog = b.closest('dialog');
    if (confirmDiscard(dialog)) dialog.close();
  }),
);

async function openSettings() {
  const config = await api('/api/config');
  const form = $('#settingsForm').elements;
  for (const key of ['canvasBaseUrl', 'canvasFeedUrl', 'calendarFeedUrls']) form[key].value = config[key] || '';
  form.canvasToken.value = '';
  form.clearCanvasToken.checked = false;
  $('#tokenStatus').textContent = config.hasCanvasToken ? 'A token is saved. Leave blank to keep it.' : 'No token saved.';

  const originals = [...new Set(state.items.map((i) => i.courseOriginal))].sort();
  // Classes with logged time that no calendar lists anymore, so they can still be renamed or recolored.
  const pastOriginals = [...new Set(state.timeLog.map((t) => t.courseOriginal))].filter((o) => !originals.includes(o) && o !== 'Other').sort();
  $('#courseNames').replaceChildren(
    ...(originals.length ? originals.flatMap((original) => courseRow(original, config)) : [el('small', {}, 'Courses appear here after your first sync.')]),
    ...(pastOriginals.length ? [el('div', { class: 'course-names-sub' }, 'Past classes'), ...pastOriginals.flatMap((original) => courseRow(original, config))] : []),
  );
  renderSemesterList();
  $('#settingsError').hidden = true;
  markClean($('#settingsForm'));
  syncSnapshot = sourceSettings();
  updateSettingsSaveLabel();
  showDialog($('#settingsDialog'));
}

// Only source and semester changes need a sync; renaming or recoloring courses just saves.
const SYNC_KEYS = ['canvasBaseUrl', 'canvasToken', 'canvasFeedUrl', 'calendarFeedUrls'];
let syncSnapshot = '';
const sourceSettings = () => {
  const form = $('#settingsForm').elements;
  return JSON.stringify([...SYNC_KEYS.map((key) => form[key].value.trim()), form.clearCanvasToken.checked]);
};
const needsSync = () => sourceSettings() !== syncSnapshot;
function updateSettingsSaveLabel() {
  $('#settingsSaveBtn').textContent = needsSync() ? 'Save & sync' : 'Save';
}
$('#settingsForm').addEventListener('input', updateSettingsSaveLabel);
$('#settingsForm').addEventListener('change', updateSettingsSaveLabel);

// One grid row per course: original name, display-name box, color picker, reset-to-automatic.
function courseRow(original, config) {
  const custom = config.courseColors[original];
  const autoColor = () => autoCourseColor(nameInput.value.trim() || original);
  const label = el('span', { class: 'original' }, original);
  const nameInput = el('input', {
    class: 'course-name',
    'data-original': original,
    value: config.courseNames[original] || '',
    placeholder: original,
    'aria-label': `Display name for ${original}`,
  });
  const colorInput = el('input', {
    type: 'color',
    class: 'course-color',
    'data-original': original,
    title: 'Course color',
    'aria-label': `Color for ${original}`,
  });
  const reset = el('button', { type: 'button', class: 'reset-color', title: 'Use the automatic color' }, 'Reset');
  const update = (isCustom, color) => {
    colorInput.dataset.custom = isCustom ? '1' : '';
    colorInput.value = color;
    syncColorField(colorInput);
    label.style.setProperty('--course', color);
    reset.style.visibility = isCustom ? 'visible' : 'hidden';
  };
  colorInput.addEventListener('input', () => update(true, colorInput.value));
  // Cancelling the picker restores the color; also restore whether it was custom or automatic.
  let customBeforePicker = '';
  colorInput.addEventListener('colorpicker:open', () => (customBeforePicker = colorInput.dataset.custom));
  colorInput.addEventListener('colorpicker:cancel', () => update(Boolean(customBeforePicker), colorInput.value));
  reset.addEventListener('click', () => update(false, autoColor()));
  // Automatic colors follow the display name, so keep the preview in sync while renaming.
  nameInput.addEventListener('input', () => colorInput.dataset.custom || update(false, autoColor()));
  const field = colorField(colorInput);
  update(Boolean(custom), custom || autoColor());
  return [label, nameInput, field, reset];
}
$('#settingsBtn').addEventListener('click', openSettings);
$('#addSemesterBtn').addEventListener('click', () => openSemesterDialog());
const settingsSaving = {};
$('#settingsForm').addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;
  e.preventDefault(); // close only once it's saved
  const form = $('#settingsForm').elements;
  const body = { clearCanvasToken: form.clearCanvasToken.checked };
  for (const key of ['canvasBaseUrl', 'canvasToken', 'canvasFeedUrl', 'calendarFeedUrls']) body[key] = form[key].value;
  body.courseNames = Object.fromEntries([...document.querySelectorAll('#courseNames .course-name')].map((input) => [input.dataset.original, input.value]));
  // Only colors the user picked are saved; '' tells the server to go back to automatic.
  body.courseColors = Object.fromEntries(
    [...document.querySelectorAll('#courseNames .course-color')].map((input) => [input.dataset.original, input.dataset.custom ? input.value : '']),
  );
  const sync = needsSync();
  once(settingsSaving, e.submitter, async () => {
    try {
      await api('/api/config', { method: 'PUT', body });
    } catch (err) {
      $('#settingsError').textContent = `Couldn’t save: ${err.message}`;
      $('#settingsError').hidden = false;
      return;
    }
    $('#settingsDialog').close();
    swallowInput();
    if (sync) return load(true);
    await load();
    showToast('Saved settings');
  });
});
$('#settingsForm').addEventListener('input', () => ($('#settingsError').hidden = true));

// ---------- themes ----------

const themeState = { themes: ThemeCore.BUILTIN_THEMES, activeThemeId: ThemeCore.DEFAULT_THEME_ID, editing: null };
const prefersDark = window.matchMedia('(prefers-color-scheme: dark)');

const activeTheme = () => themeState.themes.find((t) => t.id === themeState.activeThemeId) || ThemeCore.BUILTIN_THEMES[0];

// Inline variables override the stylesheet. System clears them so the stylesheet's light/dark rules apply.
function applyColors(colors) {
  const style = document.documentElement.style;
  for (const name of ThemeCore.VAR_NAMES) style.removeProperty(name);
  const vars = colors ? ThemeCore.themeVars(colors) : null;
  if (vars) for (const [name, value] of Object.entries(vars)) style.setProperty(name, value);
  return vars;
}

function iconCanvas(colors, size) {
  const canvas = el('canvas', { width: size, height: size });
  canvas.getContext('2d').putImageData(new ImageData(IconCore.renderIcon(size, colors), size, size), 0, 0);
  return canvas;
}

// Draw the tab icon in the given colors; returns it as a data URL.
function setFavicon(colors) {
  const url = iconCanvas(colors, 64).toDataURL('image/png');
  $('link[rel="icon"]').href = url;
  return url;
}

function applyActiveTheme() {
  const theme = activeTheme();
  const vars = applyColors(theme.colors);
  const favicon = setFavicon(ThemeCore.resolveColors(theme, prefersDark.matches));
  try {
    if (vars) localStorage.setItem('themeVars', JSON.stringify(vars));
    else localStorage.removeItem('themeVars');
    localStorage.setItem('themeFavicon', favicon);
  } catch {}
}

async function loadThemes() {
  try {
    Object.assign(themeState, await api('/api/themes'));
  } catch {
    // Keep whatever the page already shows.
  }
  applyActiveTheme();
}

async function switchTheme(id) {
  themeState.activeThemeId = id;
  applyActiveTheme();
  renderThemeList();
  Object.assign(themeState, await api('/api/active-theme', { method: 'PUT', body: { id } }));
}

// The Active label is the primary color when it reads on the badge (4.5:1), otherwise the text color.
function activeBadgeColor() {
  const vars = getComputedStyle($('#themesDialog'));
  const [accent, badge] = ['--accent', '--surface-2'].map((name) => vars.getPropertyValue(name).trim());
  if (!ThemeCore.isHex(accent) || !ThemeCore.isHex(badge)) return '';
  return ThemeCore.contrast(accent, badge) >= 4.5 ? 'var(--accent)' : 'var(--text)';
}

function renderThemeList() {
  const badgeColor = activeBadgeColor();
  $('#themeList').replaceChildren(
    ...themeState.themes.map((theme) => {
      const colors = ThemeCore.resolveColors(theme, prefersDark.matches);
      const active = theme.id === themeState.activeThemeId;
      const choose = () => active || switchTheme(theme.id);
      const action = (label, fn, props = {}) =>
        el('button', { type: 'button', ...props, onclick: (e) => (e.stopPropagation(), fn()) }, label);
      return el(
        'div',
        {
          class: `theme-row${active ? ' active' : ''}`,
          role: 'button',
          tabindex: 0,
          'aria-pressed': String(active),
          onclick: choose,
          onkeydown: (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), choose()),
        },
        iconCanvas(colors, 56),
        el('span', { class: 'swatches' }, ThemeCore.COLOR_KEYS.map((key) => el('span', { style: `background: ${colors[key]}`, title: ThemeCore.COLOR_LABELS[key] }))),
        el(
          'div',
          { class: 'name' },
          theme.name,
          el('small', {}, theme.id === 'system' ? 'Built in · follows Windows light/dark' : theme.builtIn ? 'Built in' : 'Your theme'),
        ),
        active && el('span', { class: 'badge active-badge', style: badgeColor && `color: ${badgeColor}` }, 'Active'),
        action('Duplicate', () => openThemeEditor({ name: `${theme.name} copy`, colors: { ...colors } })),
        !theme.builtIn && action('Edit', () => openThemeEditor(theme)),
        !theme.builtIn &&
          action('Delete', () => deleteTheme(theme), {
            class: 'danger',
            disabled: active,
            title: active ? 'Switch to another theme before deleting this one' : 'Delete this theme',
          }),
      );
    }),
  );
}

function showThemeError(message) {
  $('#themeError').textContent = message;
  $('#themeError').hidden = !message;
}

// theme: an existing user theme (has an id) or a draft { name, colors } for a new one.
function openThemeEditor(theme) {
  if (themeState.editing) return; // a double click on New theme / Edit / Duplicate
  swallowInput(400); // …and its second click mustn't land on the editor that just opened
  // Keep the dialog itself in the current theme's colors while the rest of the app previews the edit.
  const dialog = $('#themesDialog');
  const current = getComputedStyle(document.documentElement);
  for (const name of ThemeCore.VAR_NAMES) dialog.style.setProperty(name, current.getPropertyValue(name));
  dialog.style.colorScheme = current.colorScheme;
  themeState.editing = { id: theme.id || null, colors: { ...theme.colors } };
  const form = $('#themesForm').elements;
  form.themeName.value = theme.name;
  $('#themeColors').replaceChildren(
    ...ThemeCore.COLOR_KEYS.map((key) =>
      colorField(
        el('input', {
          type: 'color',
          value: theme.colors[key],
          oninput: (e) => {
            themeState.editing.colors[key] = e.target.value;
            previewEditedTheme();
          },
        }),
        ThemeCore.COLOR_LABELS[key],
        ThemeCore.COLOR_HINTS[key],
      ),
    ),
  );
  $('#themesTitle').textContent = theme.id ? 'Edit theme' : 'New theme';
  showThemeError('');
  $('#themeListView').hidden = true;
  $('#themeEditor').hidden = false;
  previewEditedTheme();
  form.themeName.focus();
}

function previewEditedTheme() {
  const { colors } = themeState.editing;
  applyColors(colors);
  setFavicon(colors);
  const warnings = ThemeCore.contrastWarnings(colors);
  $('#themeWarnings').textContent = warnings.join(' ');
  $('#themeWarnings').hidden = !warnings.length;
  // Text that can't be read on the background would make the whole app unreadable: don't save it.
  const unreadable = ThemeCore.contrast(colors.text, colors.background) < 3;
  $('#themeSaveBtn').disabled = unreadable;
  $('#themeSaveBtn').title = unreadable ? 'Text and background are too similar to read' : '';
  $('#themeSaveReason').hidden = !unreadable;
}

function closeThemeEditor() {
  const dialog = $('#themesDialog');
  for (const name of ThemeCore.VAR_NAMES) dialog.style.removeProperty(name);
  dialog.style.colorScheme = '';
  $('#themeSaveBtn').disabled = false;
  themeState.editing = null;
  applyActiveTheme();
  $('#themesTitle').textContent = 'Themes';
  $('#themeEditor').hidden = true;
  $('#themeListView').hidden = false;
  renderThemeList();
}

const themeSaving = {};
const saveEditedTheme = () => themeState.editing && !$('#themeSaveBtn').disabled && once(themeSaving, $('#themeSaveBtn'), saveEditedThemeNow);
async function saveEditedThemeNow() {
  const { id, colors } = themeState.editing;
  const body = { name: $('#themesForm').elements.themeName.value, colors };
  const error = ThemeCore.validateTheme(body);
  if (error) return showThemeError(error);
  try {
    const saved = await api(id ? `/api/themes/${encodeURIComponent(id)}` : '/api/themes', { method: id ? 'PUT' : 'POST', body });
    Object.assign(themeState, await api('/api/themes'));
    if (!id) await switchTheme(saved.id); // a new theme becomes the active one
    closeThemeEditor();
  } catch (err) {
    showThemeError(err.message);
  }
}

async function deleteTheme(theme) {
  if (theme.id === themeState.activeThemeId || !confirm(`Delete the theme "${theme.name}"?`)) return;
  try {
    await api(`/api/themes/${encodeURIComponent(theme.id)}`, { method: 'DELETE' });
  } catch (err) {
    alert(err.message);
  }
  Object.assign(themeState, await api('/api/themes'));
  renderThemeList();
}

$('#themesBtn').addEventListener('click', () => {
  renderThemeList();
  showDialog($('#themesDialog'));
});
$('#newThemeBtn').addEventListener('click', () => openThemeEditor({ name: 'My theme', colors: { ...ThemeCore.resolveColors(activeTheme(), prefersDark.matches) } }));
$('#themeCancelBtn').addEventListener('click', closeThemeEditor);
$('#themeSaveBtn').addEventListener('click', saveEditedTheme);
// Enter in the name field submits the form; save instead of closing the dialog.
$('#themesForm').addEventListener('submit', (e) => {
  if ($('#themeEditor').hidden) return;
  e.preventDefault();
  saveEditedTheme();
});
// Escape while editing discards the live preview.
$('#themesDialog').addEventListener('cancel', () => themeState.editing && closeThemeEditor());
$('#themesDialog').addEventListener('close', () => themeState.editing && closeThemeEditor());
prefersDark.addEventListener('change', () => {
  if (themeState.editing) return;
  applyActiveTheme(); // System's tab icon follows Windows light/dark
  if ($('#themesDialog').open) renderThemeList();
});

// ---------- time tracking ----------

function indexTime() {
  state.minutesByItem = new Map();
  for (const t of state.timeLog) if (t.itemId) state.minutesByItem.set(t.itemId, (state.minutesByItem.get(t.itemId) || 0) + t.minutes);
}

// Display name and color for an original course name, as the server would give them.
function courseDisplay(original) {
  const item = state.items.find((i) => i.courseOriginal === original) || state.timeLog.find((t) => t.courseOriginal === original);
  return item ? { course: item.course, courseColor: item.courseColor } : { course: original, courseColor: null };
}

// Merge a saved entry from the server into state and redraw whatever shows time.
function storeTimeEntry(saved) {
  const entry = { ...saved, courseOriginal: saved.course, ...courseDisplay(saved.course) };
  const index = state.timeLog.findIndex((t) => t.id === entry.id);
  if (index >= 0) state.timeLog[index] = entry;
  else state.timeLog.push(entry);
  timeChanged();
}

function timeChanged() {
  indexTime();
  render();
  if ($('#detailDialog').open) renderDetailTime();
}

const QUICK_ADD = [
  ['+15m', 15],
  ['+30m', 30],
  ['+1h', 60],
  ['+2h', 120],
];

// Buttons that add to an hours + minutes pair of inputs.
function quickAddChips(hoursInput, minutesInput) {
  return QUICK_ADD.map(([label, add]) =>
    el(
      'button',
      {
        type: 'button',
        onclick: () => {
          const total = (Number(hoursInput.value) || 0) * 60 + (Number(minutesInput.value) || 0) + add;
          hoursInput.value = Math.floor(total / 60);
          minutesInput.value = total % 60;
          minutesInput.setCustomValidity('');
        },
      },
      label,
    ),
  );
}

const FUTURE_DATE_ERROR = 'You can’t log time for a day that hasn’t happened yet.';

const enteredMinutes = (hoursInput, minutesInput) => Math.round((Number(hoursInput.value) || 0) * 60 + (Number(minutesInput.value) || 0));

// The quick "Log time" popover for one assignment (from a card's ⏱ button or the details dialog).
function openLogPopover(item, anchor) {
  document.querySelector('.log-popover')?.remove();
  const hours = el('input', { type: 'number', min: 0, max: 24, step: 1, inputMode: 'numeric', 'aria-label': 'Hours' });
  const minutes = el('input', { type: 'number', min: 0, max: 59, step: 1, inputMode: 'numeric', 'aria-label': 'Minutes' });
  const date = el('input', { type: 'date', value: dateKey(new Date()), max: dateKey(new Date()), required: true, 'aria-label': 'Date' });
  const error = el('small', { class: 'warning', hidden: true });
  // Optional: check the assignment off in the same step.
  const markDone = el('input', { type: 'checkbox' });
  const logged = state.minutesByItem.get(item.id);

  const close = () => pop.matches(':popover-open') && pop.hidePopover();
  const saving = {};
  const pop = el(
    'form',
    {
      class: 'log-popover',
      popover: 'auto',
      onsubmit: (e) => {
        e.preventDefault();
        once(saving, pop.querySelector('button.primary'), submit);
      },
      onkeydown: (e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation(); // don't also close the details dialog underneath
        close();
      },
      ontoggle: (e) => {
        if (e.newState !== 'closed') return;
        pop.remove();
        if (anchor.isConnected) anchor.focus({ preventScroll: true });
        else if (!document.querySelector('dialog[open]')) focusItem(item.id); // the card was redrawn
      },
    },
  );
  async function submit() {
    const total = enteredMinutes(hours, minutes);
    if (total < 1) {
      error.textContent = 'Enter some time first.';
      error.hidden = false;
      return hours.focus();
    }
    if (date.value > dateKey(new Date())) {
      error.textContent = FUTURE_DATE_ERROR;
      error.hidden = false;
      return date.focus();
    }
    try {
      storeTimeEntry(
        await api('/api/time', {
          method: 'POST',
          body: { course: item.courseOriginal, date: date.value, minutes: total, itemId: item.id, itemTitle: item.title },
        }),
      );
      if (markDone.checked) patchItem(item.id, { done: true });
      close();
      swallowInput();
      showToast(`Logged ${fmtDuration(total)} for “${item.title}”`, [
        { text: `${item.course} · ${fmtDay(parseDateKey(date.value))}` },
        ...(markDone.checked ? [{ text: 'Marked as done' }] : []),
      ]);
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    }
  }
  pop.append(
    el('div', { class: 'pop-title' }, 'Log time'),
    el('div', { class: 'pop-sub' }, `${item.title} · ${item.course}`),
    el('div', { class: 'chips' }, quickAddChips(hours, minutes)),
    el('div', { class: 'duration' }, el('label', { class: 'unit' }, hours, 'h'), el('label', { class: 'unit' }, minutes, 'm'), date),
    !item.done && el('label', { class: 'check' }, markDone, 'Mark as done'),
    error,
    el(
      'div',
      { class: 'pop-actions' },
      el('small', {}, logged ? `Logged so far: ${fmtDuration(logged)}` : ''),
      el('div', { class: 'spacer' }),
      el('button', { type: 'button', onclick: close }, 'Cancel'),
      el('button', { class: 'primary' }, 'Log'),
    ),
  );

  DatePicker.attach(date); // once it's in the form, so its button can take its place
  // Inside an open modal dialog, everything outside it is inert, so host the popover there.
  (anchor.closest('dialog') || document.body).append(pop);
  pop.showPopover();
  // Below the card (or button), or above it when there's no room; kept on screen.
  const r = (anchor.closest('.card') || anchor).getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = pop;
  const top = r.bottom + 6 + h <= innerHeight ? r.bottom + 6 : Math.max(8, r.top - 6 - h);
  pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  pop.style.top = `${top}px`;
  hours.focus();
}

// ----- Time view -----

// The semester the Time view shows: the one picked (or followed by the pager), else the current one.
const viewedSemester = () => state.semesters.find((s) => s.id === state.semesterView) || state.semester;
// A semester's time: the log entries in its weeks. Only the current semester has assignments; others use
// the saved titles of assignments with logged time.
function timeSource(semester = viewedSemester()) {
  const current = !semester || semester.id === state.semester?.id;
  if (!semester) return { semester: null, current, timeLog: state.timeLog, weekCounts: state.weekCounts, items: state.items };
  const first = weekKeyOf(semester.start);
  const last = weekKeyOf(semester.end);
  const timeLog = state.timeLog.filter((t) => {
    const week = weekKeyOf(t.date);
    return week >= first && week <= last;
  });
  // Another semester's assignments: only the saved ones with time in its weeks (their classes and titles).
  const items = current ? state.items : state.assignmentInfo.filter((i) => timeLog.some((t) => t.itemId === i.id));
  return { semester, current, timeLog, weekCounts: state.weekCounts, items };
}

// The semester's Monday-start weeks up to the current one. Only finished weeks can count toward averages.
function semesterWeeks(semester = state.semester) {
  const { start, end } = semester || {};
  if (!start || !end) return { weeks: [], total: 0 };
  const first = startOfWeek(parseDateKey(start));
  const last = startOfWeek(parseDateKey(end));
  const current = startOfWeek(new Date());
  const total = Math.round((last - first) / (7 * 864e5)) + 1; // round: DST makes some weeks an hour short
  const weeks = [];
  for (let w = first, n = 1; w <= last && w <= current; w = addDays(w, 7), n++) {
    weeks.push({ start: w, key: dateKey(w), n, complete: w < current });
  }
  return { weeks, total, first, end: parseDateKey(end) };
}

// Courses to show: every course with assignments (except "Other") or logged time, by display name.
// The toolbar's course filter applies to the current semester only (allCourses: ignore it).
function timeCourses(src = timeSource(), allCourses = false) {
  const byName = new Map();
  for (const item of src.items) if (item.course !== 'Other' && !byName.has(item.course)) byName.set(item.course, courseColorOf(item));
  for (const t of src.timeLog) if (!byName.has(t.course)) byName.set(t.course, courseColorOf(t));
  const filter = src.current && !allCourses && state.course;
  return [...byName]
    .filter(([course]) => !filter || course === filter)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([course, color]) => ({ course, color }));
}

// A class's week in the table, as a key: Monday's date key + '|' + course display name.
const cellKey = (week, course) => `${week.key}|${course}`;
const splitCellKey = (key) => [key.slice(0, 10), key.slice(11)];

// Minutes per week (Monday's date key) per course display name, and which finished weeks count toward
// each course's average. A week with time always counts. An empty week counts as 0 only between the
// course's first and last logged weeks (so starting mid-semester or a term-only course isn't skewed),
// unless the semester's weekCounts overrides it. Edit mode's unsaved changes (state.timeEdit) are included
// for the current semester (not with allCourses, which is for comparing semesters).
function timeTable(src = timeSource(), { allCourses = false } = {}) {
  const { weeks, total, first, end } = semesterWeeks(src.semester);
  const courses = timeCourses(src, allCourses);
  const minutes = new Map(weeks.map((w) => [w.key, new Map()]));
  for (const t of src.timeLog) {
    const row = minutes.get(dateKey(startOfWeek(parseDateKey(t.date))));
    if (row) row.set(t.course, (row.get(t.course) || 0) + t.minutes);
  }
  const edit = allCourses ? null : state.timeEdit;
  const logged = (week, course) => minutes.get(week.key)?.get(course) || 0;
  const get = (week, course) => edit?.totals.get(cellKey(week, course)) ?? logged(week, course);
  const complete = weeks.filter((w) => w.complete);

  // First and last week index with time, per course (the current week included).
  const range = (course) => {
    const indexes = weeks.map((w, i) => (get(w, course) ? i : -1)).filter((i) => i >= 0);
    return indexes.length ? [indexes[0], indexes.at(-1)] : null;
  };
  const ranges = new Map();
  // Whether an empty finished week counts, before any override.
  const countsByDefault = (week, course) => {
    if (!ranges.has(course)) ranges.set(course, range(course));
    const r = ranges.get(course);
    const i = week.n - 1;
    return Boolean(r) && i > r[0] && i < r[1];
  };
  // withEdit = false: as saved, ignoring edit mode's unsaved count changes.
  const counts = (week, course, withEdit = true) => {
    if (!week.complete) return false;
    if (get(week, course)) return true;
    const unsaved = withEdit ? edit?.counts.get(cellKey(week, course)) : undefined;
    return unsaved ?? src.weekCounts[week.key]?.[course] ?? countsByDefault(week, course);
  };

  const stats = new Map(
    courses.map(({ course }) => {
      const counted = complete.filter((w) => counts(w, course));
      const completeMinutes = counted.reduce((sum, w) => sum + get(w, course), 0);
      return [
        course,
        {
          average: counted.length ? completeMinutes / counted.length : null,
          completeMinutes,
          countedWeeks: counted.length,
          total: weeks.reduce((sum, w) => sum + get(w, course), 0),
          thisWeek: weeks.find((w) => !w.complete) ? get(weeks.at(-1), course) : 0,
        },
      ];
    }),
  );
  // All courses together: time per week over the finished weeks where at least one course counts.
  const countedAny = complete.filter((w) => courses.some(({ course }) => counts(w, course)));
  const allMinutes = countedAny.reduce((sum, w) => sum + courses.reduce((acc, { course }) => acc + get(w, course), 0), 0);
  const allAverage = countedAny.length ? allMinutes / countedAny.length : null;
  return { src, weeks, complete, total, first, end, courses, logged, get, counts, countsByDefault, stats, allAverage, allWeeks: countedAny.length };
}

// Original course names behind a display name (merged courses share one).
function courseOriginals(display) {
  const originals = new Set();
  for (const i of [...state.items, ...state.timeLog]) if (i.course === display) originals.add(i.courseOriginal);
  return originals.size ? [...originals] : [display];
}

function courseColorByName(display) {
  const found = [...state.items, ...state.timeLog].find((i) => i.course === display);
  return found ? courseColorOf(found) : autoCourseColor(display);
}

// "1.5", "1:30", "90m", "2h" or "1h 30m" -> minutes. Blank -> null. NaN if it can't be read.
function parseHoursInput(text) {
  const s = text.trim().toLowerCase();
  if (!s) return null;
  let m = s.match(/^(\d+):(\d{1,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  if (/^\d*\.?\d+$/.test(s)) return Math.round(Number(s) * 60);
  m = s.match(/^(?:(\d*\.?\d+)\s*h)?\s*(?:(\d+)\s*m)?$/);
  if (m && (m[1] || m[2])) return Math.round(Number(m[1] || 0) * 60 + Number(m[2] || 0));
  return NaN;
}

const MANUAL_TITLE = 'Manually Entered Time';

// While a mouse button is down, a redraw would replace the button being clicked (Done, a switch, Count
// all…) and the click would be lost, so redraws wait until the click has happened.
let pointerIsDown = false;
let afterPointer = [];
let pointerTimer = null;
document.addEventListener('pointerdown', () => (pointerIsDown = true), true);
const pointerReleased = () => {
  pointerIsDown = false;
  clearTimeout(pointerTimer);
  const queued = afterPointer;
  afterPointer = [];
  if (queued.length) setTimeout(() => queued.forEach((fn) => fn())); // after the click event
};
for (const type of ['pointerup', 'pointercancel', 'mouseup', 'click', 'keydown']) document.addEventListener(type, () => pointerIsDown && pointerReleased(), true);

// Redraw, keeping focus on the same table input or switch (edit mode redraws after every change).
function renderKeepingFocus() {
  const run = () => {
    const { key, nav, focus } = document.activeElement?.dataset || {};
    render();
    // A switch that went away (its week now has time) hands focus to its box; a row button that's now
    // disabled hands it to its neighbor in the grid.
    const find = (k) => document.querySelector(`#main [data-key="${CSS.escape(k)}"]`);
    let target = key && (find(key) || (key.startsWith('switch|') && find(key.slice(7))));
    const wrap = document.querySelector('#main .table-wrap.editing');
    if ((!target || target.disabled) && nav && wrap) target = gridCell(wrap, nav);
    if (!target && focus) target = document.querySelector(`#main [data-focus="${CSS.escape(focus)}"]`);
    if (!target || target.disabled) return;
    target.focus();
    target.select?.();
  };
  if (pointerIsDown) {
    afterPointer.push(run);
    clearTimeout(pointerTimer);
    pointerTimer = setTimeout(pointerReleased, 1000); // never wait long, whatever the pointer does
  } else setTimeout(run);
}

// ----- Editing one cell outside edit mode: a higher total opens Log time with the difference -----

function startCellEdit(week, course) {
  state.cellEdit = { key: cellKey(week, course), value: '', error: '' };
  render();
  const input = document.querySelector('#main .cell-edit input');
  input?.focus();
  input?.select();
}

function commitCellEdit(week, course, text, table) {
  const logged = table.logged(week, course);
  const total = parseHoursInput(text);
  const keepOpen = (error) => {
    state.cellEdit = { key: cellKey(week, course), value: text, error };
    render();
    const input = document.querySelector('#main .cell-edit input');
    input?.focus();
  };
  if (Number.isNaN(total)) return keepOpen('Enter hours like 1.5 or 1:30.');
  // 0 typed into a skipped week: count it as 0 (saved right away as a hand-set week).
  if (total === 0 && logged === 0 && week.complete && !table.counts(week, course)) {
    state.cellEdit = null;
    render();
    return saveWeekCount(week, course, true, table);
  }
  if (total == null || total === logged) {
    state.cellEdit = null;
    return render();
  }
  if (total < logged) return keepOpen(`${fmtDuration(logged)} is already logged. Delete entries in this week's list to lower it.`);
  state.cellEdit = null;
  render();
  openTimeDialog(null, {
    course: courseOriginals(course)[0],
    date: week.key,
    minutes: total - logged,
    title: MANUAL_TITLE,
    wholeWeek: true,
    info: `Week ${week.n} for ${course} goes from ${fmtDuration(logged)} to ${fmtDuration(total)}.`,
  });
}

// Save one empty week as counted (true) or skipped (false). A value equal to the default is stored as no override.
async function saveWeekCount(week, course, count, table) {
  const saved = count === table.countsByDefault(week, course) ? null : count;
  try {
    await api('/api/time/bulk', {
      method: 'POST',
      body: { entries: [], weekCounts: courseOriginals(course).map((original) => ({ week: week.key, course: original, count: saved })) },
    });
  } catch (err) {
    return showToast('Couldn’t save', [{ text: err.message, error: true }]);
  }
  const byCourse = (state.weekCounts[week.key] ||= {});
  if (saved == null) delete byCourse[course];
  else byCourse[course] = saved;
  render();
  showToast(`Week ${week.n} · ${course} ${count ? 'counts as 0' : 'skipped'}`);
}

function cancelCellEdit() {
  if (!state.cellEdit) return;
  state.cellEdit = null;
  render();
}

// Show a week's entry list (selects the week and scrolls to it).
function viewWeekEntries(week) {
  state.cellEdit = null;
  state.weekStart = week.start;
  render();
  const head = $('#entriesHead');
  head?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  head?.focus({ preventScroll: true });
}

// ----- Edit mode: unsaved hours and count/skip changes, reviewed before saving -----

const timeEditChanges = () => (state.timeEdit ? state.timeEdit.totals.size + state.timeEdit.counts.size : 0);

function startTimeEdit() {
  state.cellEdit = null;
  state.timeEdit = { totals: new Map(), counts: new Map() };
  render();
  const first = document.querySelector('#main .week-input[data-nav]');
  first?.focus();
  first?.select();
}

function cancelTimeEdit() {
  if (timeEditChanges() && !confirm('Discard your unsaved changes to the week-by-week table?')) return;
  state.timeEdit = null;
  render();
  setTimeout(() => document.querySelector('[data-focus="editweeks"]')?.focus());
}

function finishTimeEdit() {
  if (!state.timeEdit) return;
  if (!timeEditChanges()) {
    state.timeEdit = null;
    render();
    return setTimeout(() => document.querySelector('[data-focus="editweeks"]')?.focus());
  }
  $('#reviewError').hidden = true;
  renderReview();
  showDialog($('#reviewDialog'), 'editweeks');
  $('#reviewForm button[value="save"]').focus(); // not a row's ×, which a quick Enter would trigger
}

// A typed total in edit mode. Lower than what's logged isn't allowed; equal (or blank) drops the change.
// Typing 0 into an empty finished week also counts it as 0 (typing a number never leaves it skipped).
function setEditTotal(week, course, text, table) {
  const key = cellKey(week, course);
  const logged = table.logged(week, course);
  const total = parseHoursInput(text);
  if (Number.isNaN(total)) showToast('Couldn’t read that time', [{ text: 'Enter hours like 1.5 or 1:30.', error: true }]);
  else if (total != null && total < logged)
    showToast('Can’t lower logged time here', [{ text: `${course} already has ${fmtDuration(logged)} logged in week ${week.n}. Delete entries in that week's list to lower it.`, error: true }]);
  else if (total === 0 && logged === 0) {
    state.timeEdit.totals.delete(key);
    if (week.complete) setEditCount(week, course, true, table);
  } else if (total == null || total === logged) state.timeEdit.totals.delete(key);
  else {
    state.timeEdit.totals.set(key, total);
    state.timeEdit.counts.delete(key); // a week with time always counts
  }
  renderKeepingFocus();
}

// Count an empty week as 0 (true) or skip it (false). Matching the saved state drops the change.
// A week with (typed) time always counts, so its switch can't change it or its hours.
function setEditCount(week, course, count, table) {
  const key = cellKey(week, course);
  if (table.get(week, course) || count === table.counts(week, course, false)) state.timeEdit.counts.delete(key);
  else state.timeEdit.counts.set(key, count);
}

// The edit box with typed, unapplied hours. A press anywhere else applies it first (like blur does).
let pendingEditCommit = null;
document.addEventListener('pointerdown', (e) => pendingEditCommit && e.target !== pendingEditCommit.input && pendingEditCommit(), true);

// Arrow keys in the edit grid. Every box, switch and row button has data-nav="row,column,part" (part 0 =
// switch, 1 = box; the last column holds Count all = 0 and Skip all = 1, when they're enabled).
const navPos = (node) => node.dataset.nav.split(',').map(Number);
function moveInEditGrid(from, key) {
  const [r, c, p] = navPos(from);
  const navs = [...document.querySelectorAll('#main [data-nav]')];
  const at = (row, col, part) => navs.find((n) => n.dataset.nav === `${row},${col},${part}`);
  let next = null;
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    // The nearest row with something in this column (rows without row buttons are skipped over).
    const step = key === 'ArrowUp' ? -1 : 1;
    const last = Math.max(...navs.map((n) => navPos(n)[0]));
    for (let row = r + step; row >= 0 && row <= last && !next; row += step) next = at(row, c, p) || at(row, c, 1 - p);
  } else {
    const inRow = [...document.querySelectorAll(`#main [data-nav^="${r},"]`)].sort((a, b) => {
      const [, ca, pa] = a.dataset.nav.split(',').map(Number);
      const [, cb, pb] = b.dataset.nav.split(',').map(Number);
      return ca - cb || pa - pb;
    });
    next = inRow[inRow.indexOf(from) + (key === 'ArrowLeft' ? -1 : 1)];
  }
  if (!next) return false;
  next.focus(); // leaving a box applies what was typed in it
  next.select?.();
  return true;
}

// The edit grid is one Tab stop (roving tabindex): only the last-focused cell, or the first, has tabindex 0.
// nav: that cell's data-nav; a switch that went away hands over to its box.
function gridCell(root, nav) {
  const cells = [...root.querySelectorAll('[data-nav]')];
  if (!nav) return cells[0];
  const [r, c, p] = nav.split(',').map(Number);
  const find = (want) => cells.find((n) => n.dataset.nav === want);
  return find(nav) || find(`${r},${c},${1 - p}`) || cells.find((n) => navPos(n)[0] === r) || cells[0];
}
function setGridTabStop(root, nav) {
  const pick = gridCell(root, nav);
  for (const n of root.querySelectorAll('[data-nav]')) n.tabIndex = n === pick ? 0 : -1;
}

// Tab order around the edit grid: Cancel, the banner's info button, the grid (one stop), Done, then
// whatever follows the table. Done sits above the table, so Tab from the grid goes up to it, and Tab
// from Done skips past the table.
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
document.addEventListener(
  'keydown',
  (e) => {
    if (!state.timeEdit || state.view !== 'time' || document.querySelector('dialog[open], :popover-open')) return;
    const wrap = document.querySelector('#main .table-wrap.editing');
    if (!wrap) return;
    const active = document.activeElement;
    // Ctrl+Enter (Cmd+Enter on a Mac) anywhere in Edit weeks = Done: apply what's typed, then review.
    if (e.key === 'Enter' && (isMac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      pendingEditCommit?.();
      return finishTimeEdit();
    }
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
    const done = document.querySelector('#main [data-focus="editweeks"]');
    const cancel = document.querySelector('#main [data-focus="editcancel"]');
    const info = wrap.querySelector('.edit-banner .info-btn');
    const cell = wrap.querySelector('[data-nav][tabindex="0"]') || gridCell(wrap, state.timeEdit.nav);
    const order = [cancel, info, cell, done].filter(Boolean);
    const here = active?.closest?.('[data-nav]') && wrap.contains(active) ? cell : active;
    const after = () =>
      [...document.querySelectorAll('#main button, #main input, #main select, #main textarea, #main a[href], #main [tabindex]')].find(
        (n) => !wrap.contains(n) && wrap.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING && n.tabIndex >= 0 && !n.disabled && n.getClientRects().length,
      );
    const i = order.indexOf(here);
    let target = null;
    if (i >= 0) target = e.shiftKey ? (i > 0 ? order[i - 1] : null) : i < order.length - 1 ? order[i + 1] : after();
    else if (e.shiftKey && active === after()) target = done;
    if (!target) return; // the browser's own order
    e.preventDefault();
    target.focus();
    target.select?.();
  },
  true,
);

// While focus is in the edit grid, a one-line key hint shows under the toolbar.
function updateGridHint() {
  setTimeout(() => {
    const inGrid = Boolean(document.activeElement?.closest?.('#main .table-wrap.editing [data-nav]'));
    $('#gridHint').textContent = `Arrows move · Enter applies · Space toggles · ${isMac ? '⌘' : 'Ctrl'}+Enter reviews`;
    $('#gridHint').hidden = !inGrid;
  });
}
document.addEventListener('focusin', (e) => {
  const cell = e.target.closest?.('#main .table-wrap.editing [data-nav]');
  if (cell && state.timeEdit) {
    state.timeEdit.nav = cell.dataset.nav;
    setGridTabStop(cell.closest('.table-wrap'), cell.dataset.nav);
  }
  updateGridHint();
});
document.addEventListener('focusout', updateGridHint);

const AVERAGE_INFO =
  'Only finished weeks count (the current week counts once it ends). Empty weeks before a class’s first log and after its last are skipped automatically. “—” = skipped, not counted; “0” = counted as zero. A corner dot marks weeks set by hand (in Edit weeks or by clicking the cell). Cells are rounded, so sums can differ a little.';
const EDIT_INFO =
  'Type a week’s total hours for any class (1.5, 1:30 or 90m); Enter, Tab or clicking away applies it. On finished weeks with no time, the switch picks whether the week counts as 0 or is skipped in the average. The table is one Tab stop: arrow keys move between boxes and switches, Enter moves down, Tab goes to Done, Ctrl+Enter reviews. Nothing is saved until you click Done and review the changes.';

// The table's horizontal scroller: a fade and ‹ › buttons show when more classes are off to a side.
function scrollingTable(wrapClass, banner, table) {
  const scroller = el('div', { class: 'table-scroll' }, table);
  const step = () => Math.max(160, scroller.clientWidth * 0.6);
  const wrap = el(
    'div',
    { class: wrapClass },
    banner,
    scroller,
    el('button', { type: 'button', class: 'scroll-btn left', 'aria-label': 'Scroll to earlier classes', onclick: () => scroller.scrollBy({ left: -step(), behavior: 'smooth' }) }, '‹'),
    el('button', { type: 'button', class: 'scroll-btn right', 'aria-label': 'Scroll to more classes', onclick: () => scroller.scrollBy({ left: step(), behavior: 'smooth' }) }, '›'),
  );
  const update = () => {
    const first = table.querySelector('th');
    if (first) wrap.style.setProperty('--sticky-w', `${first.offsetWidth}px`);
    wrap.classList.toggle('more-left', scroller.scrollLeft > 1);
    wrap.classList.toggle('more-right', scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1);
  };
  scroller.addEventListener('scroll', update, { passive: true });
  new ResizeObserver(update).observe(scroller); // also runs once it's laid out
  return wrap;
}

function renderTime() {
  const src = timeSource();
  const shown = src.semester;
  const past = isPastSemester(shown) ? shown : null;
  const table = timeTable(src);
  const { weeks, complete, courses, get, counts, stats } = table;
  const editing = Boolean(state.timeEdit);
  const current = weeks.find((w) => !w.complete);
  const selectedKey = dateKey(state.weekStart);
  // The current semester has ended and nothing comes after it yet.
  const needsNext = src.current && shown && weeks.length > 0 && !current && !state.semesters.some((s) => s.start > shown.start);

  let heading;
  if (!shown) heading = 'No semesters yet';
  else if (!weeks.length) heading = `${shown.name} starts ${fmtShort(table.first)}`;
  else if (!current && src.current) heading = `${shown.name} ended · ${weeks.length} weeks`;
  else heading = `${shown.name} · ${fmtShort(table.first)} – ${fmtShort(table.end)}`;

  const head = el(
    'div',
    { class: 'time-head' },
    semesterPicker(heading, editing),
    past && el('span', { class: 'badge' }, 'Past semester', infoTip(PAST_INFO, 'About past semesters')),
    isUpcomingSemester(shown) && el('span', { class: 'badge' }, 'Upcoming'),
    shown && el('button', { type: 'button', 'data-focus': 'editsemester', disabled: editing, onclick: () => openSemesterDialog(shown) }, 'Edit semester'),
    el('div', { class: 'spacer' }),
    // Nudge once the semester is over (adding one is always in the semester menu too).
    (needsNext || !shown) && el('button', { type: 'button', 'data-focus': 'newsemester', onclick: () => openSemesterDialog() }, needsNext ? 'Add next semester' : 'Add a semester'),
    el(
      'button',
      {
        type: 'button',
        onclick: (e) => copyReport(e.currentTarget, table),
        disabled: !complete.length || editing,
        title: editing ? 'Finish editing first' : complete.length ? '' : 'Available after the first full week',
      },
      'Copy report',
    ),
    el('button', { type: 'button', class: 'primary', 'data-focus': 'logtime', onclick: logTimeHere }, '+ Log time'),
  );

  const pager = renderPager();
  const entries = () => [
    el('div', { class: 'time-head' }, el('h2', { id: 'entriesHead', tabindex: -1 }, `Entries · ${fmtShort(state.weekStart)} – ${fmtShort(addDays(state.weekStart, 6))}`)),
    renderTimeEntries(state.weekStart),
  ];
  // No semesters: weeks and averages need one, but logged time still shows week by week.
  if (!shown) return el('div', { class: 'time-view' }, pager, head, el('div', { class: 'empty' }, 'Add a semester to see weekly totals and averages.'), entries());
  if (!courses.length) {
    return el(
      'div',
      { class: 'time-view' },
      pager,
      head,
      el('div', { class: 'empty' }, src.current ? 'No courses yet. They appear here after your first sync.' : 'No time was logged this semester.'),
      renderCompare(),
    );
  }

  const tiles = el(
    'div',
    { class: 'tiles' },
    courses.map(({ course, color }) => {
      const s = stats.get(course);
      return el(
        'div',
        { class: 'tile', style: `--course: ${color}` },
        el('div', { class: 'course' }, course),
        el('div', { class: 'avg' }, s.average == null ? '—' : fmtHours(s.average), el('small', {}, ' h / week avg')),
        el(
          'div',
          { class: 'sub' },
          src.current ? el('span', {}, 'This week ', el('b', {}, `${fmtHours(s.thisWeek)} h`)) : el('span', {}, `${s.countedWeeks} week${s.countedWeeks === 1 ? '' : 's'}`),
          el('span', {}, 'Total ', el('b', {}, `${fmtHours(s.total)} h`)),
        ),
      );
    }),
  );

  const max = Math.max(1, ...weeks.flatMap((w) => courses.map(({ course }) => get(w, course))));
  const headRow = el(
    'tr',
    {},
    el('th', {}, 'Week'),
    courses.map(({ course, color }) => el('th', { style: `--course: ${color}` }, el('span', { class: 'dot' }), course)),
    editing ? el('th', {}, 'Empty classes') : el('th', { class: 'total' }, 'Total'),
  );

  const rows = weeks.map((w, r) => {
    const label = el('td', {}, `Week ${w.n}`, el('span', { class: 'wk' }, fmtShort(w.start) + (w.complete ? '' : ' · in progress')));
    if (editing) return editRow(w, r, label, table);
    const sum = courses.reduce((acc, { course }) => acc + get(w, course), 0);
    return el(
      'tr',
      {
        class: [w.complete ? '' : 'current', w.key === selectedKey ? 'selected' : ''].join(' ').trim(),
        title: 'Show this week’s entries',
        onclick: () => {
          state.weekStart = w.start;
          render();
        },
      },
      label,
      courses.map(({ course, color }) => {
        const v = get(w, course);
        const key = cellKey(w, course);
        const counted = counts(w, course);
        const text = v ? fmtHours(v) : counted ? '0' : '—';
        // A week whose counting the user set by hand (in Edit weeks or this cell's editor): a corner dot.
        const handSet = !v && w.complete && src.weekCounts[w.key]?.[course] != null;
        const editingCell = state.cellEdit?.key === key;
        return el(
          'td',
          {
            class: `cell editable${v ? '' : ' zero'}${editingCell ? ' cell-edit' : ''}`,
            style: `--course: ${color}; --a: ${((v / max) * 0.3).toFixed(3)}`,
            title: editingCell ? null : `Change ${course}’s hours for week ${w.n}`,
            onclick: (e) => {
              e.stopPropagation();
              if (!editingCell) startCellEdit(w, course);
            },
          },
          el('span', { class: 'bar' }),
          handSet &&
            el('span', {
              class: 'set-mark',
              title: `Set by hand (in Edit weeks or this cell): ${counted ? 'counts as 0' : 'skipped'}`,
              'aria-label': `Set by hand: ${counted ? 'counts as 0' : 'skipped'}`,
            }),
          el('span', { class: 'v' }, text),
          // The editor floats over the cell (below it, or above it on the last rows), so columns don't move.
          editingCell && cellEditor(w, course, table, r >= 2 && r >= weeks.length - 2),
        );
      }),
      el('td', { class: 'total' }, fmtHours(sum)),
    );
  });

  const { allAverage } = table;
  const weeksLabel = (n) => `${n} week${n === 1 ? '' : 's'}`;
  const foot = el(
    'tr',
    {},
    el(
      'td',
      {},
      'Average / week',
      infoTip(AVERAGE_INFO, 'How averages work'),
      !complete.length ? el('small', {}, 'Starts after the first full week') : editing ? el('small', {}, 'Includes unsaved changes') : null,
    ),
    courses.map(({ course }) => {
      const s = stats.get(course);
      return el('td', {}, s.average == null ? '—' : fmtHours(s.average), s.average == null ? null : el('small', {}, weeksLabel(s.countedWeeks)));
    }),
    editing
      ? el('td', {})
      : el('td', { class: 'total' }, allAverage == null ? '—' : fmtHours(allAverage), allAverage == null ? null : el('small', {}, weeksLabel(table.allWeeks))),
  );

  const banner = editing ? el('div', { class: 'edit-banner' }, '✎ Editing · nothing is saved until Done', infoTip(EDIT_INFO, 'How editing works')) : null;
  const weekTable = weeks.length
    ? scrollingTable(`table-wrap${editing ? ' editing' : ''}`, banner, el('table', { class: 'weeks' }, el('thead', {}, headRow), el('tbody', {}, rows), el('tfoot', {}, foot)))
    : el('div', { class: 'empty' }, 'Weeks appear here once the semester starts.');

  if (editing && weeks.length) setGridTabStop(weekTable, state.timeEdit.nav);

  const tableHead = el(
    'div',
    { class: 'time-head' },
    el('h2', {}, 'Week by week (hours)'),
    el('div', { class: 'spacer' }),
    !weeks.length
      ? null
      : editing
        ? [
            el('button', { type: 'button', 'data-focus': 'editcancel', onclick: cancelTimeEdit }, 'Cancel'),
            el('button', { type: 'button', class: 'primary', 'data-focus': 'editweeks', onclick: finishTimeEdit }, 'Done'),
          ]
        : el('button', { type: 'button', 'data-focus': 'editweeks', onclick: startTimeEdit }, 'Edit weeks'),
  );

  return el(
    'div',
    { class: 'time-view' },
    pager,
    head,
    tiles,
    tableHead,
    weekTable,
    entries(),
    renderCompare(),
  );
}

// ----- Semesters: named date ranges over the one time log -----

const PAST_INFO =
  'A past semester’s assignments aren’t kept (they never sync), but its time is: log, edit, or delete entries the same as now. Edit semester renames it or changes its dates.';
const ADD_SEMESTER = '__add';
const weekKeyOf = (key) => dateKey(startOfWeek(parseDateKey(key)));
const fmtRange = (s) => `${fmtShort(parseDateKey(s.start))} – ${fmtShort(parseDateKey(s.end))}`;
const isPastSemester = (s) => Boolean(s && state.semester && s.id !== state.semester.id && s.start < state.semester.start);
const isUpcomingSemester = (s) => Boolean(s && state.semester && s.id !== state.semester.id && s.start > state.semester.start);

// The semester a week (its Monday) belongs to, if any. Semesters own whole weeks and never share one.
function semesterOfWeek(monday) {
  const key = dateKey(monday);
  return state.semesters.find((s) => key >= weekKeyOf(s.start) && key <= weekKeyOf(s.end)) || null;
}

// Every week of a semester's dates, numbered from 1 (semesterWeeks() stops at the current week).
function allWeeksOf(start, end) {
  const weeks = [];
  for (let w = startOfWeek(parseDateKey(start)), n = 1; w <= startOfWeek(parseDateKey(end)); w = addDays(w, 7), n++) weeks.push({ key: dateKey(w), start: w, n });
  return weeks;
}

// The Time view's heading is a menu of every semester (newest first) and "Add a semester…".
function semesterPicker(heading, editing) {
  const shown = viewedSemester();
  const select = el(
    'select',
    {
      class: 'semester-pick',
      'aria-label': 'Semester',
      'data-focus': 'semester',
      disabled: editing,
      title: editing ? 'Finish editing first' : 'Switch semesters',
      onchange: (e) => {
        if (e.target.value === ADD_SEMESTER) {
          e.target.value = shown?.id || '';
          return openSemesterDialog();
        }
        switchSemester(e.target.value);
      },
    },
    !shown && el('option', { value: '' }, heading),
    [...state.semesters]
      .sort((a, b) => b.start.localeCompare(a.start))
      .map((s) => el('option', { value: s.id }, s.id === shown?.id ? heading : `${s.name}${s.id === state.semester?.id ? ' (current)' : ''}`)),
    el('option', { value: ADD_SEMESTER }, 'Add a semester…'),
  );
  select.value = shown?.id || '';
  return el('h2', { class: 'semester-head' }, select);
}

// Show a semester in the Time view: this week for the current one, otherwise its last week (or, for an
// upcoming one, its first).
function switchSemester(id) {
  const semester = state.semesters.find((s) => s.id === id);
  state.semesterView = semester && semester.id !== state.semester?.id ? semester.id : null;
  state.cellEdit = null;
  if (!state.semesterView) state.weekStart = startOfWeek(new Date());
  else {
    const weeks = allWeeksOf(semester.start, semester.end);
    const thisWeek = startOfWeek(new Date());
    state.weekStart = isUpcomingSemester(semester) ? weeks[0].start : [...weeks].reverse().find((w) => w.start <= thisWeek)?.start || weeks[0].start;
  }
  render();
  setTimeout(() => document.querySelector('[data-focus="semester"]')?.focus());
}

// + Log time in a semester other than the current one starts on its last day (or today, if earlier).
function logTimeHere() {
  openTimeDialog();
  const shown = viewedSemester();
  if (shown && shown.id !== state.semester?.id && shown.start <= dateKey(new Date())) {
    const f = $('#timeForm').elements;
    f.date.value = shown.end < dateKey(new Date()) ? shown.end : dateKey(new Date());
    markClean($('#timeForm'));
  }
}

// One row of the semester comparison.
function semesterSummary(src) {
  const t = timeTable(src, { allCourses: true });
  const weekSum = (w) => t.courses.reduce((acc, { course }) => acc + t.get(w, course), 0);
  const busiest = t.weeks.reduce((best, w) => (weekSum(w) > (best ? weekSum(best) : 0) ? w : best), null);
  return {
    weeks: t.weeks.length,
    finished: t.complete.length === t.weeks.length,
    classes: t.courses.length,
    total: t.weeks.reduce((acc, w) => acc + weekSum(w), 0),
    average: t.allAverage,
    busiest: busiest && { week: busiest, minutes: weekSum(busiest) },
  };
}

// Every semester side by side (once there are two). Clicking a row switches to that semester.
function renderCompare() {
  if (state.semesters.length < 2) return null;
  const shown = viewedSemester();
  const dash = () => el('span', { class: 'muted' }, '—');
  const rows = [...state.semesters]
    .sort((a, b) => b.start.localeCompare(a.start))
    .map((semester) => {
      const s = semesterSummary(timeSource(semester));
      return el(
        'tr',
        {
          class: shown?.id === semester.id ? 'selected' : '',
          title: `Show ${semester.name}`,
          onclick: () => (state.timeEdit ? showToast('Finish editing weeks first') : switchSemester(semester.id)),
        },
        el('td', {}, semester.name, semester.id === state.semester?.id ? el('span', { class: 'wk' }, 'current') : null, el('span', { class: 'wk' }, fmtRange(semester))),
        el('td', {}, s.weeks ? `${s.weeks}${s.finished ? '' : ' so far'}` : dash()),
        el('td', {}, s.classes || dash()),
        el('td', {}, s.total ? `${fmtHours(s.total)} h` : dash()),
        el('td', {}, s.average == null ? dash() : `${fmtHours(s.average)} h`),
        el('td', {}, s.busiest ? [`${fmtHours(s.busiest.minutes)} h`, el('span', { class: 'wk' }, `week ${s.busiest.week.n}`)] : dash()),
      );
    });
  return el(
    'div',
    { class: 'compare' },
    el(
      'div',
      { class: 'time-head' },
      el('h2', {}, 'Compare semesters'),
      infoTip('Each semester’s weekly average counts its finished weeks, the same way as the week-by-week table. Totals count all classes, whatever the course filter is.', 'How semesters are compared'),
    ),
    scrollingTable(
      'table-wrap',
      null,
      el(
        'table',
        { class: 'weeks compare-table' },
        el('thead', {}, el('tr', {}, ['Semester', 'Weeks', 'Classes', 'Total', 'Avg / week', 'Busiest week'].map((h) => el('th', {}, h)))),
        el('tbody', {}, rows),
      ),
    ),
  );
}

// ----- Add or edit a semester (a name and dates; time is never moved or deleted) -----

// A name from the middle of a semester's dates: "Spring 2027", "Summer 2027", "Fall 2027".
function suggestSemesterName(start, end) {
  const a = parseDateKey(start || end || dateKey(new Date()));
  const b = parseDateKey(end || start || dateKey(a));
  const mid = new Date((a.getTime() + b.getTime()) / 2);
  const month = mid.getMonth();
  return `${month <= 4 ? 'Spring' : month <= 6 ? 'Summer' : 'Fall'} ${mid.getFullYear()}`;
}

// "week 3 (Sep 7 – Sep 13)" or "weeks 1–2 (Aug 24 – Sep 6) and 16 (Dec 7 – Dec 13)".
function fmtWeekList(weeks) {
  const runs = [];
  for (const w of weeks) {
    const run = runs.at(-1);
    if (run && w.n === run.at(-1).n + 1) run.push(w);
    else runs.push([w]);
  }
  const parts = runs.map((run) => `${run[0].n}${run.length > 1 ? `–${run.at(-1).n}` : ''} (${fmtShort(run[0].start)} – ${fmtShort(addDays(run.at(-1).start, 6))})`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ') + (parts.length > 2 ? ',' : '')} and ${parts.at(-1)}` : parts[0];
  return `${weeks.length === 1 ? 'week' : 'weeks'} ${list}`;
}

const fmtAverage = (minutes) => (minutes == null ? 'no average yet' : `${fmtHours(minutes)} h / week`);
const entriesIn = (weeks) => {
  const keys = new Set(weeks.map((w) => w.key));
  return state.timeLog.filter((t) => keys.has(weekKeyOf(t.date)));
};
const sumMinutes = (entries) => entries.reduce((acc, t) => acc + t.minutes, 0);

// Why the dialog's semester can't be saved (the server checks the same), or ''.
function semesterProblem(draft) {
  if (!draft.start || !draft.end) return '';
  if (draft.end < draft.start) return 'The end date is before the start date.';
  const weeks = new Set(allWeeksOf(draft.start, draft.end).map((w) => w.key));
  const clash = state.semesters.find((s) => s.id !== draft.id && allWeeksOf(s.start, s.end).some((w) => weeks.has(w.key)));
  return clash ? `These dates share a week with ${clash.name} (${fmtRange(clash)}). Semesters can’t share a week.` : '';
}

// What new dates would change: weeks that leave the semester (their time stays in the log), weeks that
// join it (empty, or with time already logged), and the averages before and after.
function semesterImpact(old, draft) {
  const lines = [];
  const after = timeTable(timeSource(draft), { allCourses: true });
  const newWeeks = allWeeksOf(draft.start, draft.end);
  if (!old) {
    const already = entriesIn(newWeeks);
    if (already.length) lines.push(el('p', {}, `This semester will include ${fmtHours(sumMinutes(already))} h already logged in its weeks.`));
    if (after.allAverage != null) lines.push(el('p', {}, `Its average time will be ${fmtAverage(after.allAverage)}.`));
    return lines;
  }
  const oldWeeks = allWeeksOf(old.start, old.end);
  const newKeys = new Set(newWeeks.map((w) => w.key));
  const oldKeys = new Set(oldWeeks.map((w) => w.key));
  const leaving = oldWeeks.filter((w) => !newKeys.has(w.key));
  const joining = newWeeks.filter((w) => !oldKeys.has(w.key));
  const joiningWithTime = joining.filter((w) => entriesIn([w]).length);
  const joiningEmpty = joining.filter((w) => !entriesIn([w]).length);
  if (leaving.length) {
    const lost = entriesIn(leaving);
    lines.push(
      el(
        'p',
        { class: lost.length ? 'impact-warn' : '' },
        `${lost.length ? '⚠ ' : ''}This will remove ${fmtWeekList(leaving)} from ${old.name}`,
        lost.length
          ? `: ${fmtHours(sumMinutes(lost))} h in ${lost.length} entr${lost.length === 1 ? 'y' : 'ies'} will no longer count toward it. That time stays in your log.`
          : ' (no time was logged in them).',
      ),
    );
  }
  if (joiningEmpty.length) lines.push(el('p', {}, `This will create ${joiningEmpty.length} week${joiningEmpty.length === 1 ? '' : 's'} with no data: ${fmtWeekList(joiningEmpty)}.`));
  if (joiningWithTime.length) lines.push(el('p', {}, `This will add ${fmtWeekList(joiningWithTime)}, with ${fmtHours(sumMinutes(entriesIn(joiningWithTime)))} h already logged.`));
  if (!leaving.length && !joining.length) return lines;

  // The average: all classes (the table's Total column), then any class whose shown average changes.
  const before = timeTable(timeSource(old), { allCourses: true });
  const same = (a, b) => fmtAverage(a) === fmtAverage(b);
  lines.push(
    el(
      'p',
      {},
      same(before.allAverage, after.allAverage)
        ? `The average time stays ${fmtAverage(after.allAverage)}.`
        : `The new average time will be ${fmtAverage(after.allAverage)} (now ${fmtAverage(before.allAverage)}).`,
    ),
  );
  const courses = [...new Set([...before.courses, ...after.courses].map((c) => c.course))].sort();
  const changes = courses
    .map((course) => [course, before.stats.get(course)?.average ?? null, after.stats.get(course)?.average ?? null])
    .filter(([, a, b]) => !same(a, b));
  if (changes.length) lines.push(el('ul', { class: 'impact-classes' }, changes.map(([course, a, b]) => el('li', {}, `${course}: ${fmtAverage(b)} (now ${fmtAverage(a)})`))));
  return lines;
}

const semesterDialog = { editing: null, nameTyped: false, problem: '' };

function updateSemesterImpact() {
  const f = $('#semesterForm').elements;
  const old = semesterDialog.editing;
  if (!old && !semesterDialog.nameTyped && (f.start.value || f.end.value)) f.name.value = suggestSemesterName(f.start.value, f.end.value);
  const draft = { id: old?.id ?? '__new', name: f.name.value.trim(), start: f.start.value, end: f.end.value };
  semesterDialog.problem = semesterProblem(draft);
  const ready = draft.start && draft.end && !semesterDialog.problem && (!old || draft.start !== old.start || draft.end !== old.end);
  $('#semesterImpact').replaceChildren(
    ...(semesterDialog.problem ? [el('p', { class: 'impact-warn' }, semesterDialog.problem)] : ready ? semesterImpact(old, draft) : []),
  );
}

// semester: the one to edit; none adds a semester.
function openSemesterDialog(semester = null) {
  if (state.timeEdit) return showToast('Finish editing weeks first');
  const form = $('#semesterForm');
  const f = form.elements;
  form.reset();
  semesterDialog.editing = semester;
  semesterDialog.nameTyped = Boolean(semester);
  $('#semesterDialogTitle').firstChild.textContent = semester ? 'Edit semester' : 'Add a semester';
  $('#semesterSaveBtn').textContent = semester ? 'Save' : 'Add semester';
  $('#semesterDeleteBtn').hidden = !semester;
  f.name.value = semester?.name || '';
  f.start.value = semester?.start || '';
  f.end.value = semester?.end || '';
  $('#semesterError').hidden = true;
  updateSemesterImpact();
  markClean(form);
  showDialog($('#semesterDialog'), semester ? 'editsemester' : 'semester');
  (semester ? f.name : form.querySelector('.dp-field')).focus();
}
$('#semesterForm').elements.name.addEventListener('input', () => (semesterDialog.nameTyped = true));
$('#semesterForm').addEventListener('input', () => {
  $('#semesterError').hidden = true;
  updateSemesterImpact();
});
$('#semesterDialogTitle').append(
  infoTip(
    'A semester is a name and dates. The Time tab shows the time logged in its weeks, and only the current semester (and upcoming ones) show assignments. ' +
      'Changing dates or deleting a semester never deletes time: it stays in your log. Semesters can’t share a week.',
    'About semesters',
  ),
);

// After any semester change: sync (the current semester decides which assignments show) and refresh
// whatever lists semesters.
async function semestersChanged() {
  if (state.semesterView && !state.semesters.some((s) => s.id === state.semesterView)) state.semesterView = null;
  await load(true, { quiet: true });
  if (state.semesterView && !state.semesters.some((s) => s.id === state.semesterView)) state.semesterView = null;
  if ($('#settingsDialog').open) renderSemesterList();
  render();
}

const semesterSaving = {};
$('#semesterForm').addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;
  e.preventDefault(); // close only once it's saved
  const f = $('#semesterForm').elements;
  const showError = (message, field) => {
    $('#semesterError').textContent = message;
    $('#semesterError').hidden = false;
    field?.focus();
  };
  const old = semesterDialog.editing;
  const body = { name: f.name.value.trim(), start: f.start.value, end: f.end.value };
  if (!body.name) return showError('Enter a name.', f.name);
  if (!body.start || !body.end) return showError('Choose a start and end date.');
  if (semesterDialog.problem) return showError(semesterDialog.problem);
  once(semesterSaving, e.submitter, async () => {
    let saved;
    try {
      saved = await api(old ? `/api/semesters/${encodeURIComponent(old.id)}` : '/api/semesters', { method: old ? 'PUT' : 'POST', body });
    } catch (err) {
      return showError(`Couldn’t save: ${err.message}`);
    }
    $('#semesterDialog').close();
    swallowInput();
    await semestersChanged();
    const t = timeTable(timeSource(state.semesters.find((s) => s.id === saved.id)), { allCourses: true });
    showToast(`${old ? 'Saved' : 'Added'} ${saved.name}`, [{ text: `${fmtRange(saved)}${t.allAverage == null ? '' : ` · ${fmtAverage(t.allAverage)}`}` }]);
  });
});
$('#semesterDeleteBtn').addEventListener('click', async () => {
  const old = semesterDialog.editing;
  if (!old) return;
  const minutes = sumMinutes(entriesIn(allWeeksOf(old.start, old.end)));
  const kept = minutes ? ` Its ${fmtHours(minutes)} h of logged time stays in your log, and counts again if a semester covers those weeks.` : '';
  if (!confirm(`Delete ${old.name}?${kept}`)) return;
  try {
    await api(`/api/semesters/${encodeURIComponent(old.id)}`, { method: 'DELETE' });
  } catch (err) {
    $('#semesterError').textContent = `Couldn’t delete: ${err.message}`;
    $('#semesterError').hidden = false;
    return;
  }
  $('#semesterDialog').close();
  swallowInput();
  await semestersChanged();
  showToast(`Deleted ${old.name}`, minutes ? [{ text: `Its ${fmtHours(minutes)} h is still in your log.` }] : []);
});

// Settings' list of semesters (each opens the Add/Edit dialog on top of Settings).
function renderSemesterList() {
  const list = [...state.semesters].sort((a, b) => b.start.localeCompare(a.start));
  $('#semesterList').replaceChildren(
    ...(list.length
      ? list.map((s) =>
          el(
            'div',
            { class: 'semester-row' },
            el('span', { class: 'name' }, s.name, s.id === state.semester?.id ? el('span', { class: 'wk' }, 'current') : null),
            el('span', { class: 'dates' }, fmtRange(s)),
            el('button', { type: 'button', 'data-focus': `semester:${s.id}`, onclick: () => openSemesterDialog(s) }, 'Edit'),
          ),
        )
      : [el('small', {}, 'No semesters yet. Without one, every assignment shows and weekly averages are off.')]),
  );
}

// The hours box for a cell being edited outside edit mode. Enter applies, Escape or clicking away cancels.
// It floats over its cell (up = open above it), so the table's columns keep their widths.
function cellEditor(week, course, table, up = false) {
  const edit = state.cellEdit;
  const logged = table.logged(week, course);
  const skipped = week.complete && !logged && !table.counts(week, course);
  const input = el('input', {
    class: 'week-input',
    value: edit.value || (logged ? fmtHours(logged) : skipped ? '' : '0'),
    placeholder: skipped ? '—' : '',
    'aria-label': `New total hours for ${course}, week ${week.n}`,
    onkeydown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitCellEdit(week, course, input.value, table);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancelCellEdit();
      }
    },
  });
  const box = el(
    'div',
    {
      class: `cell-editor${up ? ' up' : ''}`,
      onclick: (e) => e.stopPropagation(),
      // Only this edit, and only when focus leaves the editor (its View entries link is inside it).
      onfocusout: (e) => !box.contains(e.relatedTarget) && state.cellEdit === edit && cancelCellEdit(),
    },
    input,
    el('small', { class: `hint${edit.error ? ' error' : ''}` }, edit.error || `New total for the week · ${fmtDuration(logged)} logged`),
    el('button', { type: 'button', class: 'link-btn', onmousedown: (e) => e.preventDefault(), onclick: () => viewWeekEntries(week) }, 'View entries'),
  );
  return box;
}

// A table row in edit mode: an hours box per class, a Counts/Skipped switch on finished weeks at 0 h,
// and buttons that count or skip every empty class that week.
function editRow(w, r, label, table) {
  const { courses, get, counts } = table;
  const empty = w.complete ? courses.filter(({ course }) => !get(w, course)) : [];
  const countedEmpty = empty.filter(({ course }) => counts(w, course)).length;
  const setAll = (count) => {
    for (const { course } of empty) setEditCount(w, course, count, table);
    renderKeepingFocus();
  };
  let actions;
  if (!w.complete) actions = el('span', { class: 'muted' }, 'counts when it ends');
  else if (!empty.length) actions = el('span', { class: 'muted' }, 'none');
  else
    actions = [true, false].map((count, part) => {
      const disabled = count ? countedEmpty === empty.length : countedEmpty === 0;
      return el(
        'button',
        {
          type: 'button',
          disabled,
          'data-key': `all|${w.key}|${part}`,
          'data-nav': disabled ? null : `${r},${courses.length},${part}`,
          onclick: () => setAll(count),
          onkeydown: (e) => ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && moveInEditGrid(e.currentTarget, e.key) && e.preventDefault(),
        },
        count ? 'Count all' : 'Skip all',
      );
    });

  return el(
    'tr',
    { class: w.complete ? '' : 'current' },
    label,
    courses.map(({ course }, c) => {
      const v = get(w, course);
      const key = cellKey(w, course);
      const changed = state.timeEdit.totals.has(key) || state.timeEdit.counts.has(key);
      const skipped = w.complete && !v && !counts(w, course);
      // A skipped empty week shows an empty box ("—" placeholder); a counted one shows 0. Focusing the box
      // selects it, so typing replaces. What's typed is applied on Enter, Tab or leaving the box.
      const shown = v ? fmtHours(v) : skipped ? '' : '0';
      let applied = shown;
      let justFocused = false;
      const commit = () => {
        if (pendingEditCommit === commit) pendingEditCommit = null;
        if (input.value.trim() === applied.trim()) return;
        applied = input.value;
        setEditTotal(w, course, input.value, table);
      };
      // Arrow Left/Right move to the next cell only when the caret can't move further that way.
      const atEdge = (key) => {
        const { selectionStart: s, selectionEnd: e, value } = input;
        if (s === 0 && e === value.length) return true;
        return key === 'ArrowLeft' ? s === 0 && e === 0 : s === value.length;
      };
      const input = el('input', {
        class: 'week-input',
        value: shown,
        placeholder: skipped ? '—' : '',
        'data-key': key,
        'data-nav': `${r},${c},1`,
        'aria-label': `${course} hours for week ${w.n}${skipped ? ' (skipped)' : ''}`,
        onfocus: () => {
          input.select();
          setTimeout(() => document.activeElement === input && input.selectionStart === input.selectionEnd && input.select());
          justFocused = true;
          setTimeout(() => (justFocused = false), 500);
        },
        // A click that focuses the box would otherwise drop the selection and place the caret.
        onmouseup: (e) => justFocused && (e.preventDefault(), (justFocused = false)),
        oninput: () => ((pendingEditCommit = commit), (commit.input = input)),
        onblur: commit,
        onkeydown: (e) => {
          if (e.key === 'Tab') {
            // Applied here too, not only on blur (a browser window without focus sends no blur).
            commit();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            commit();
            moveInEditGrid(input, 'ArrowDown');
          } else if (e.key === 'Escape') {
            e.preventDefault();
            input.value = applied = shown;
            input.select();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && atEdge(e.key))) {
            commit();
            if (moveInEditGrid(input, e.key)) e.preventDefault();
          }
        },
      });
      const toggle =
        w.complete && !v
          ? el(
              'button',
              {
                type: 'button',
                class: 'switch',
                role: 'switch',
                'aria-checked': String(!skipped),
                'aria-label': `${course}, week ${w.n}: ${skipped ? 'skipped' : 'counts as 0'}`,
                'data-key': `switch|${key}`,
                'data-nav': `${r},${c},0`,
                title: skipped ? `Skipped in ${course}’s average. Click to count it as 0.` : `Counted as 0 in ${course}’s average. Click to skip it.`,
                onclick: () => {
                  setEditCount(w, course, skipped, table);
                  renderKeepingFocus();
                },
                onkeydown: (e) => {
                  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && moveInEditGrid(e.currentTarget, e.key)) e.preventDefault();
                },
              },
              el('span', { class: 'label' }, skipped ? 'Skipped' : 'Counts'),
              el('span', { class: 'track' }),
            )
          : null;
      // The switch sits in a fixed slot before the box, so every box lines up under its class name.
      return el('td', { class: `cell edit-cell${changed ? ' changed' : ''}` }, el('span', { class: 'switch-slot' }, toggle), input);
    }),
    el('td', { class: 'row-actions' }, actions),
  );
}

// ----- Review dialog: what edit mode will save -----

function reviewChanges() {
  const table = timeTable();
  const weekByKey = new Map(table.weeks.map((w) => [w.key, w]));
  const order = (a, b) => a.week.n - b.week.n || a.course.localeCompare(b.course);
  const time = [...state.timeEdit.totals]
    .map(([key, total]) => {
      const [weekKey, course] = splitCellKey(key);
      const week = weekByKey.get(weekKey);
      return week && { key, week, course, total, logged: table.logged(week, course) };
    })
    .filter(Boolean)
    .sort(order);
  const counting = [...state.timeEdit.counts]
    .map(([key, count]) => {
      const [weekKey, course] = splitCellKey(key);
      const week = weekByKey.get(weekKey);
      return week && { key, week, course, count };
    })
    .filter(Boolean)
    .sort(order);
  return { table, time, counting };
}

function renderReview() {
  const { time, counting } = reviewChanges();
  const drop = (map, key) => {
    map.delete(key);
    renderReview();
    render();
  };
  const weekCell = (week) => el('td', {}, `Week ${week.n}`, el('span', { class: 'wk' }, fmtShort(week.start)));
  const classCell = (course) => el('td', {}, el('span', { class: 'dot', style: `background: ${courseColorByName(course)}` }), course);
  const removeButton = (map, key, what) => el('button', { type: 'button', class: 'remove', title: `Don't save this ${what}`, 'aria-label': `Remove this ${what}`, onclick: () => drop(map, key) }, '×');

  const timeRows = time.map((row) => {
    const adds = row.total - row.logged;
    const hours = el('input', { type: 'number', min: 0, step: 1, value: Math.floor(adds / 60), 'aria-label': 'Hours to add' });
    const minutes = el('input', { type: 'number', min: 0, max: 59, step: 1, value: adds % 60, 'aria-label': 'Minutes to add' });
    const newTotal = el('td', {}, fmtDuration(row.total));
    const update = () => {
      const add = Math.max(0, enteredMinutes(hours, minutes));
      state.timeEdit.totals.set(row.key, row.logged + add);
      newTotal.textContent = fmtDuration(row.logged + add);
      renderReviewSummary();
      render();
    };
    hours.addEventListener('input', update);
    minutes.addEventListener('input', update);
    return el(
      'tr',
      {},
      classCell(row.course),
      weekCell(row.week),
      el('td', { class: 'muted' }, fmtDuration(row.logged)),
      newTotal,
      el('td', { class: 'adds' }, hours, el('span', { class: 'unit' }, 'h'), minutes, el('span', { class: 'unit' }, 'm')),
      el('td', {}, removeButton(state.timeEdit.totals, row.key, 'time')),
    );
  });
  const countLabel = (count) => (count ? 'Counts as 0' : 'Skipped');
  const countRows = counting.map((row) =>
    el(
      'tr',
      {},
      classCell(row.course),
      weekCell(row.week),
      el('td', { class: 'change' }, `${countLabel(!row.count)} → `, el('b', {}, countLabel(row.count))),
      el('td', {}, removeButton(state.timeEdit.counts, row.key, 'change')),
    ),
  );

  const sections = [
    time.length
      ? [
          el('h3', {}, 'Time to add'),
          el(
            'table',
            {},
            el('thead', {}, el('tr', {}, el('th', {}, 'Class'), el('th', {}, 'Week'), el('th', {}, 'Logged'), el('th', {}, 'New total'), el('th', {}, 'Adds'), el('th', {}))),
            el('tbody', {}, timeRows),
          ),
        ]
      : null,
    counting.length ? [el('h3', {}, 'Week counting'), el('table', {}, el('tbody', {}, countRows))] : null,
    time.length || counting.length ? null : el('p', { class: 'muted' }, 'No changes left. Saving just leaves edit mode.'),
  ];
  $('#reviewBody').replaceChildren(...sections.flat().filter(Boolean));
  $('#reviewNote').hidden = !time.length;
  renderReviewSummary();
}

function renderReviewSummary() {
  const { time, counting } = reviewChanges();
  const adding = time.filter((row) => row.total > row.logged);
  const minutes = adding.reduce((sum, row) => sum + row.total - row.logged, 0);
  const parts = [];
  if (adding.length) parts.push(`Adds ${fmtDuration(minutes)} across ${adding.length} entr${adding.length === 1 ? 'y' : 'ies'}`);
  if (counting.length) parts.push(`${counting.length} counting change${counting.length === 1 ? '' : 's'}`);
  $('#reviewSummary').textContent = parts.join(' · ');
}

const reviewSaving = {};
$('#reviewForm').addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;
  e.preventDefault(); // close only once it's saved
  if (state.timeEdit) once(reviewSaving, e.submitter, saveReview);
});
async function saveReview() {
  // Drop time rows that no longer add anything, so the defaults below see what will really be saved.
  const before = timeTable();
  for (const [key, total] of state.timeEdit.totals) {
    const [weekKey, course] = splitCellKey(key);
    const week = before.weeks.find((w) => w.key === weekKey);
    if (!week || total <= before.logged(week, course)) state.timeEdit.totals.delete(key);
  }
  const { table, time, counting } = reviewChanges();
  // A count that matches the default is saved as no override, so the automatic rule keeps applying.
  const resolved = counting.map((row) => ({ ...row, saved: row.count === table.countsByDefault(row.week, row.course) ? null : row.count }));
  const body = {
    entries: time.map((row) => ({
      course: courseOriginals(row.course)[0],
      date: row.week.key,
      minutes: row.total - row.logged,
      title: MANUAL_TITLE,
      wholeWeek: true,
      note: '',
    })),
    weekCounts: resolved.flatMap((row) => courseOriginals(row.course).map((original) => ({ week: row.week.key, course: original, count: row.saved }))),
  };
  try {
    if (body.entries.length || body.weekCounts.length) {
      const { entries } = await api('/api/time/bulk', { method: 'POST', body });
      for (const saved of entries) state.timeLog.push({ ...saved, courseOriginal: saved.course, ...courseDisplay(saved.course) });
      for (const row of resolved) {
        const byCourse = (state.weekCounts[row.week.key] ||= {});
        if (row.saved == null) delete byCourse[row.course];
        else byCourse[row.course] = row.saved;
      }
    }
    state.timeEdit = null;
    $('#reviewDialog').close();
    swallowInput(); // a repeated Enter mustn't land on Edit weeks again
    timeChanged();
    const added = body.entries.reduce((sum, t) => sum + t.minutes, 0);
    const parts = [added && `Added ${fmtDuration(added)} in ${body.entries.length} entr${body.entries.length === 1 ? 'y' : 'ies'}`, resolved.length && `${resolved.length} counting change${resolved.length === 1 ? '' : 's'}`];
    showToast('Saved week changes', [{ text: parts.filter(Boolean).join(' · ') || 'No changes' }]);
  } catch (err) {
    $('#reviewError').textContent = `Couldn’t save: ${err.message}`;
    $('#reviewError').hidden = false;
  }
}

// A week's time entries, from the whole log (whichever semester the week is in).
function renderTimeEntries(weekStart = state.weekStart) {
  const start = dateKey(weekStart);
  const end = dateKey(addDays(weekStart, 7));
  const filter = !state.semesterView && state.course;
  const entries = state.timeLog
    .filter((t) => t.date >= start && t.date < end && (!filter || t.course === filter))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  if (!entries.length) return el('div', { class: 'empty small' }, 'No time logged this week.');
  return el(
    'div',
    { class: 'entries' },
    entries.map((t) => {
      const item = t.itemId && (state.items.find((i) => i.id === t.itemId) || state.assignmentInfo.find((i) => i.id === t.itemId));
      const title = t.title || item?.title || t.itemTitle || 'Study time';
      return el(
        'div',
        { class: 'entry', style: `--course: ${courseColorOf(t)}` },
        el('span', { class: 'when' }, t.wholeWeek ? `Week of ${fmtShort(parseDateKey(t.date))}` : fmtDay(parseDateKey(t.date))),
        el('div', { class: 'what' }, el('div', { class: 't' }, title), el('div', { class: 'm' }, [t.course, t.note].filter(Boolean).join(' · '))),
        el('span', { class: 'dur' }, fmtDuration(t.minutes)),
        el('button', { type: 'button', 'data-focus': `entry:${t.id}`, onclick: () => openTimeDialog(t) }, 'Edit'),
        el('button', { type: 'button', class: 'danger', onclick: () => deleteTimeEntry(t) }, 'Delete'),
      );
    }),
  );
}

async function deleteTimeEntry(entry) {
  const when = entry.wholeWeek ? `the week of ${fmtShort(parseDateKey(entry.date))}` : fmtDay(parseDateKey(entry.date));
  if (!confirm(`Delete ${fmtDuration(entry.minutes)} logged for ${entry.course} for ${when}?`)) return;
  await api(`/api/time/${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
  state.timeLog = state.timeLog.filter((t) => t.id !== entry.id);
  timeChanged();
  showToast(`Deleted ${fmtDuration(entry.minutes)} · ${entry.course} · ${entry.wholeWeek ? `week of ${fmtShort(parseDateKey(entry.date))}` : fmtDay(parseDateKey(entry.date))}`);
  setTimeout(() => document.activeElement === document.body && document.querySelector('[data-focus="logtime"]')?.focus());
}

async function copyReport(button, { src, complete, courses, stats }) {
  const range = `${fmtShort(complete[0].start)} – ${fmtShort(addDays(complete.at(-1).start, 6))}`;
  const lines = [
    `${src.semester ? `${src.semester.name}: a` : 'A'}verage weekly time, ${range} (${complete.length} full week${complete.length === 1 ? '' : 's'})`,
    ...courses.map(({ course }) => {
      const s = stats.get(course);
      if (s.average == null) return `${course}: no time logged`;
      return `${course}: ${fmtHours(s.average)} h/week over ${s.countedWeeks} week${s.countedWeeks === 1 ? '' : 's'} (${fmtHours(s.completeMinutes)} h total)`;
    }),
  ];
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    button.textContent = 'Copied ✓';
  } catch {
    button.textContent = 'Could not copy';
  }
  setTimeout(() => (button.textContent = 'Copy report'), 1500);
}

// ----- Log time dialog: study time, or editing any entry -----

const timeDialog = { editing: null, wholeWeekDate: null };

// preset (new entries): { course (original name), date, minutes, title, wholeWeek, info } to fill in,
// e.g. from a week-by-week table cell.
function openTimeDialog(entry = null, preset = null) {
  timeDialog.editing = entry;
  // An entry stays a whole-week entry only while its date is left on that Monday.
  timeDialog.wholeWeekDate = entry?.wholeWeek ? entry.date : preset?.wholeWeek ? preset.date : null;
  const form = $('#timeForm');
  const f = form.elements;
  form.reset();
  $('#timeError').hidden = true;
  $('#timeDialogTitle').textContent = entry ? 'Edit time' : 'Log time';
  $('#timeSaveBtn').textContent = entry ? 'Save' : 'Log time';

  // One option per original course name, labelled by display name (time follows renames).
  const courses = new Map();
  for (const i of [...state.items, ...state.timeLog]) if (!courses.has(i.courseOriginal)) courses.set(i.courseOriginal, i.course);
  courses.delete('Other');
  f.course.replaceChildren(
    el('option', { value: '', disabled: true }, 'Choose a course…'),
    ...[...courses].sort(([, a], [, b]) => a.localeCompare(b)).map(([original, display]) => el('option', { value: original }, display)),
    el('option', { value: 'Other' }, 'Other (no course)'),
  );
  const source = entry || preset;
  f.course.value = source?.course ? (entry ? entry.courseOriginal : preset.course) : ([...courses].find(([, display]) => display === state.course)?.[0] ?? '');
  f.date.value = source?.date || dateKey(new Date());
  f.date.max = dateKey(new Date()); // no time for days that haven't come yet
  f.hours.value = source ? Math.floor(source.minutes / 60) : '';
  f.minutes.value = source ? source.minutes % 60 : '';
  f.title.value = source?.title || '';
  f.note.value = entry?.note || '';
  $('#timeWeekInfo').textContent = preset?.info || '';
  $('#timeWeekInfo').hidden = !preset?.info;
  f.hours.max = timeDialog.wholeWeekDate ? 7 * 24 : 24;
  fillAssignmentOptions(entry?.itemId || '');
  markClean(form);
  showDialog($('#timeDialog'), entry ? `entry:${entry.id}` : 'logtime');
  const first = source || f.course.value ? f.hours : f.course;
  first.focus();
  first.select?.(); // typing replaces a prefilled number
}

// Assignments in the chosen course (any course merged under the same display name).
function fillAssignmentOptions(selected) {
  const f = $('#timeForm').elements;
  const display = courseDisplay(f.course.value).course;
  const current = state.items.filter((i) => i.course === display && i.kind !== 'event');
  // Plus assignments with logged time that no feed lists anymore (from past semesters).
  const saved = state.assignmentInfo.filter((i) => i.course === display && !current.some((c) => c.id === i.id));
  const items = [...current, ...saved].sort(byDue);
  const options = items.map((i) => el('option', { value: i.id }, i.due ? `${i.title} (due ${fmtShort(new Date(i.due))})` : i.title));
  // Keep an entry's assignment selectable even if it has dropped out of its feed.
  const entry = timeDialog.editing;
  if (selected && !items.some((i) => i.id === selected) && entry?.itemId === selected) options.unshift(el('option', { value: selected }, entry.itemTitle || 'Removed assignment'));
  f.itemId.replaceChildren(el('option', { value: '' }, 'None — general study'), ...options);
  f.itemId.value = selected;
}

// Our themed calendar instead of the browser's, on every date field in the page.
document.querySelectorAll('input[type="date"]').forEach((input) => DatePicker.attach(input));
// How to type or step a date, behind an ⓘ by the Add and Log time dialogs' date labels.
for (const input of [$('#addForm').elements.dueDate, $('#timeForm').elements.date]) {
  const text = input.labels[0].firstChild;
  text.replaceWith(el('span', {}, text.textContent, infoTip(DatePicker.HINT, 'Date keys')));
}

$('#timeChips').append(...quickAddChips($('#timeForm').elements.hours, $('#timeForm').elements.minutes));
$('#timeForm').elements.course.addEventListener('change', () => fillAssignmentOptions(''));
const timeSaving = {};
$('#timeForm').addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;
  e.preventDefault(); // close only once it's saved
  once(timeSaving, $('#timeSaveBtn'), saveTimeDialog);
});
$('#timeForm').addEventListener('input', () => ($('#timeError').hidden = true));
async function saveTimeDialog() {
  const f = $('#timeForm').elements;
  const minutes = enteredMinutes(f.hours, f.minutes);
  const showError = (message) => {
    $('#timeError').textContent = message;
    $('#timeError').hidden = false;
  };
  if (!f.course.value) return showError('Choose a course.');
  if (minutes < 1) return showError('Enter some time.');
  if (f.date.value > dateKey(new Date())) return showError(FUTURE_DATE_ERROR);
  const item = state.items.find((i) => i.id === f.itemId.value);
  const entry = timeDialog.editing;
  const body = {
    course: f.course.value,
    date: f.date.value,
    minutes,
    itemId: f.itemId.value,
    itemTitle: item?.title || (f.itemId.value && entry?.itemTitle) || '',
    title: f.title.value,
    wholeWeek: f.date.value === timeDialog.wholeWeekDate,
    note: f.note.value,
  };
  try {
    const saved = await api(entry ? `/api/time/${encodeURIComponent(entry.id)}` : '/api/time', { method: entry ? 'PUT' : 'POST', body });
    storeTimeEntry(saved);
    $('#timeDialog').close();
    swallowInput();
    const when = saved.wholeWeek ? `week of ${fmtShort(parseDateKey(saved.date))}` : fmtDay(parseDateKey(saved.date));
    const course = courseDisplay(saved.course).course;
    if (item) showToast(`${entry ? 'Saved' : 'Logged'} ${fmtDuration(saved.minutes)} for “${item.title}”`, [{ text: `${course} · ${when}` }]);
    else showToast(`${entry ? 'Saved' : 'Logged'} ${fmtDuration(saved.minutes)} · ${course} · ${when}`);
  } catch (err) {
    showError(err.message);
  }
}

// ---------- toolbar ----------

document.querySelectorAll('.segmented button').forEach((b) =>
  b.addEventListener('click', () => {
    state.view = prefs.view = b.dataset.view;
    savePrefs();
    render();
  }),
);
$('#courseFilter').addEventListener('change', (e) => {
  state.course = prefs.course = e.target.value;
  savePrefs();
  render();
});
$('#showDone').addEventListener('change', (e) => {
  state.showDone = prefs.showDone = e.target.checked;
  savePrefs();
  render();
});
$('#showHidden').addEventListener('change', (e) => ((state.showHidden = e.target.checked), render()));
$('#syncBtn').addEventListener('click', () => load(true));

// Skip link (the first Tab stop): straight to the first card, or the Time view's first control.
$('#skipLink').addEventListener('click', (e) => {
  e.preventDefault();
  const target =
    state.view === 'time'
      ? document.querySelector('#main [data-focus="editweeks"]') || document.querySelector('#main [data-focus="logtime"]') || document.querySelector('#main [data-focus="semester"]')
      : document.querySelector('#main .card .title') || document.querySelector('#main button');
  target?.focus();
});

$('#clearOverdueBtn').addEventListener('click', () => {
  const overdue = overdueShown();
  const scope = state.course ? ` in ${state.course}` : '';
  const n = `${overdue.length} overdue assignment${overdue.length === 1 ? '' : 's'}${scope}`;
  if (!overdue.length || !confirm(`Hide ${n}? They go to Hidden, where you can restore them.`)) return;
  bulkUpdate(overdue.map((i) => ({ id: i.id, dismissed: true, dismissedDue: i.due })));
  showToast(`Hid ${n}`, [{ text: 'Find them under Hidden in the toolbar.' }]);
});
$('#clearedBtn').addEventListener('click', () => {
  renderClearedList();
  showDialog($('#clearedDialog'));
  // Start on the first item's Restore, not a bulk button a quick Enter would trigger.
  ($('#clearedList .restore-one') || $('#clearedTitle')).focus();
});
$('#restoreAllBtn').addEventListener('click', (e) => {
  restoreItems(
    state.items.filter(isHidden).map((i) => ({ id: i.id, ...(i.dismissed && { dismissed: false }), ...(i.hidden && { hidden: false }) })),
    e.currentTarget,
  );
});

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || document.querySelector('dialog[open], :popover-open')) return;
  // Escape on a card goes back to the toolbar (the skip link only goes the other way).
  if (e.key === 'Escape' && e.target.closest?.('#main .card')) {
    e.preventDefault();
    $('#courseFilter').focus();
    return;
  }
  if (e.target.matches('input, textarea, select')) return;
  if (moveCardFocus(e)) return;
  if (state.view === 'list' || e.target.closest('.table-wrap')) return;
  if (e.key === 'ArrowLeft') shiftWeek(-1);
  if (e.key === 'ArrowRight') shiftWeek(1);
});

// ---------- app lifetime and single tab ----------

// This connection tells the server a tab is open; it shuts down a minute after the last one closes.
// EventSource reconnects on its own, so the banner clears when the app is started again.
function connectToServer() {
  const events = new EventSource('/api/events');
  let failures = 0;
  events.addEventListener('open', () => {
    failures = 0;
    $('#stoppedBanner').hidden = true;
  });
  events.addEventListener('error', () => {
    if (++failures >= 2) $('#stoppedBanner').hidden = false;
  });
}

// Opening the app again makes the newest tab the active one. Older tabs close themselves when the
// browser allows it (a tab opened from the shortcut usually can); otherwise they show a notice.
const tabChannel = 'BroadcastChannel' in window ? new BroadcastChannel('assignment-manager') : null;

function claimThisTab() {
  $('#otherTabNotice').hidden = true;
  tabChannel?.postMessage('opened');
}

tabChannel?.addEventListener('message', (e) => {
  if (e.data !== 'opened') return;
  window.close();
  // Still here: the browser didn't allow closing, so pause this tab instead.
  setTimeout(() => {
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    $('#otherTabNotice').hidden = false;
  }, 300);
});

$('#useHereBtn').addEventListener('click', () => {
  claimThisTab();
  loadThemes();
  load();
});

claimThisTab();
connectToServer();
loadThemes();
load();
