// Planner MCP stub for the dsh gate spike (spec section 7), answering from seed.json.
// Minimal MCP streamable-HTTP server (stateless JSON responses), Node built-ins only.
// Run: node planner-mcp.mjs   (MCP_PORT default 8788, PLANNER_LOG default ./runs/calls.jsonl)
// Importing this module does not start the server; it exports the pure planner logic
// (used by check.mjs and selftest.mjs).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SEED = JSON.parse(fs.readFileSync(path.join(HERE, 'seed.json'), 'utf8'));

// ---------- time helpers (Asia/Taipei is a fixed +08:00, no DST) ----------
const TZ_MS = 8 * 3600 * 1000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const parseInstant = (s) => (typeof s === 'string' && ISO_RE.test(s) ? Date.parse(s) : NaN);
export const localDate = (ms) => new Date(ms + TZ_MS).toISOString().slice(0, 10);
export const localHM = (ms) => new Date(ms + TZ_MS).toISOString().slice(11, 16);
export const toIso = (ms) => `${localDate(ms)}T${localHM(ms)}:00+08:00`;
export const dayStart = (date) => Date.parse(`${date}T00:00:00+08:00`);
export const atHM = (date, hm) => Date.parse(`${date}T${hm}:00+08:00`);
export const isoWeekday = (date) => {
  const d = new Date(dayStart(date) + TZ_MS).getUTCDay();
  return d === 0 ? 7 : d;
};
const WEEKDAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const addDays = (date, n) => localDate(dayStart(date) + n * 86400000);
const overlaps = (a, b) => a.start < b.end && b.start < a.end;
const NOW = Date.parse(SEED.now);

const byId = (arr) => new Map(arr.map((x) => [x.id, x]));
const COURSES = byId(SEED.courses);
const SESSIONS = byId(SEED.classSessions);
const ITEMS = byId(SEED.items);
const STEPS = byId(SEED.steps);
const BLOCKS = byId(SEED.blocks);

// ---------- calendar model ----------
export function classOccurrences(date) {
  const wd = isoWeekday(date);
  return SEED.classSessions
    .filter((s) => s.weekday === wd)
    .map((s) => ({
      sessionId: s.id,
      courseId: s.courseId,
      course: COURSES.get(s.courseId)?.name ?? s.courseId,
      date,
      start: atHM(date, s.start),
      end: atHM(date, s.end),
      location: s.location,
      skipped: SEED.classSkips.some((k) => k.sessionId === s.id && k.date === date),
    }));
}

/** Busy intervals (ms) that keep the student occupied in [fromMs, toMs). */
export function busyIntervals(fromMs, toMs, extraBusy = []) {
  const out = [];
  for (let d = localDate(fromMs); dayStart(d) < toMs; d = addDays(d, 1)) {
    for (const c of classOccurrences(d)) {
      if (!c.skipped) out.push({ kind: 'class', id: c.sessionId, title: c.course, start: c.start, end: c.end });
    }
    const wd = isoWeekday(d);
    for (const m of SEED.commitments) {
      if (m.weekday === wd) out.push({ kind: 'commitment', id: m.id, title: m.title, start: atHM(d, m.start), end: atHM(d, m.end) });
    }
  }
  for (const e of SEED.importedEvents) {
    out.push({ kind: 'imported_event', id: e.id, title: e.title, start: Date.parse(e.start), end: Date.parse(e.end) });
  }
  for (const [i, e] of extraBusy.entries()) {
    out.push({ kind: 'imported_event', id: `extra#${i}`, title: e.title ?? 'extra', start: Date.parse(e.start), end: Date.parse(e.end) });
  }
  return out.filter((b) => b.start < toMs && b.end > fromMs);
}

const plannedBlocks = () => SEED.blocks.filter((b) => b.status === 'planned');

function blockTitle(b) {
  const item = ITEMS.get(b.itemId);
  const step = b.stepId ? STEPS.get(b.stepId) : null;
  return item ? (step ? `${item.title}：${step.title}` : item.title) : b.itemId;
}

/**
 * Conflicts of a change set against the seed. Considers the state after applying the changes:
 * removed blocks vanish, moved blocks take their new time, added blocks are new.
 * Returns an array of { changeIndex, blockId, kind, withId, withTitle, message }.
 */
export function computeConflicts(changes, { extraBusy = [] } = {}) {
  const removed = new Set();
  const moved = new Map();
  changes.forEach((c, i) => {
    if (c.op === 'remove') removed.add(c.blockId);
    if (c.op === 'move') moved.set(c.blockId, i);
  });
  const post = [];
  for (const b of plannedBlocks()) {
    if (removed.has(b.id)) continue;
    if (moved.has(b.id)) {
      const i = moved.get(b.id);
      post.push({ ...b, start: Date.parse(changes[i].start), end: Date.parse(changes[i].end), changeIndex: i });
    } else post.push({ ...b, start: Date.parse(b.start), end: Date.parse(b.end) });
  }
  changes.forEach((c, i) => {
    if (c.op === 'add') post.push({ id: null, itemId: c.itemId, stepId: c.stepId ?? null, start: Date.parse(c.start), end: Date.parse(c.end), changeIndex: i });
  });

  const win = SEED.settings.studyWindow;
  const out = [];
  const seenPairs = new Set();
  for (const b of post.filter((x) => x.changeIndex !== undefined)) {
    const base = { changeIndex: b.changeIndex, blockId: b.id };
    const push = (kind, message, w) => out.push({ ...base, kind, withId: w?.id ?? null, withTitle: w?.title ?? null, message });
    const date = localDate(b.start);
    if (!(b.end > b.start)) { push('invalid_range', 'end must be after start'); continue; }
    if (localDate(b.end - 1) !== date) push('crosses_midnight', 'a block must stay within one day');
    if (b.start < NOW) push('in_the_past', 'starts before the current time');
    if (localHM(b.start) < win.start || atHM(date, win.end) < b.end) push('outside_study_window', `outside the study window ${win.start}-${win.end}`);
    for (const w of busyIntervals(b.start, b.end, extraBusy)) {
      if (overlaps(b, w)) push(`overlaps_${w.kind}`, `overlaps ${w.title} (${localHM(w.start)}-${localHM(w.end)})`, w);
    }
    for (const o of post) {
      if (o === b || !overlaps(b, o)) continue;
      if (o.changeIndex !== undefined) {
        const key = [b.changeIndex, o.changeIndex].sort((x, y) => x - y).join('|');
        if (seenPairs.has(key)) continue; // report a clash between two changed blocks once
        seenPairs.add(key);
      }
      push('overlaps_block', `overlaps another planned block (${localHM(o.start)}-${localHM(o.end)})`, { id: o.id, title: blockTitle(o) });
    }
    const item = ITEMS.get(b.itemId);
    if (item?.due && b.end > Date.parse(item.due)) push('after_deadline', `ends after the deadline ${item.due}`, { id: item.id, title: item.title });
  }
  return out;
}

/** Structural validation of propose_changes input; returns a list of error strings. */
export function validateChanges(args) {
  const errs = [];
  if (!args || typeof args !== 'object') return ['arguments must be an object'];
  if (typeof args.summary !== 'string' || !args.summary.trim()) errs.push('summary must be a non-empty string');
  if (!Array.isArray(args.changes) || args.changes.length < 1) return [...errs, 'changes must contain at least one change'];
  if (args.changes.length > 40) errs.push('changes may contain at most 40 entries');
  const touched = new Set();
  args.changes.forEach((c, i) => {
    const at = `changes[${i}]`;
    if (!c || typeof c !== 'object') return errs.push(`${at} must be an object`);
    const checkTimes = () => {
      const s = parseInstant(c.start), e = parseInstant(c.end);
      if (Number.isNaN(s)) errs.push(`${at}.start must be an ISO-8601 time with offset`);
      if (Number.isNaN(e)) errs.push(`${at}.end must be an ISO-8601 time with offset`);
      if (!Number.isNaN(s) && !Number.isNaN(e) && e <= s) errs.push(`${at}.end must be after start`);
    };
    if (c.op === 'add') {
      const item = ITEMS.get(c.itemId);
      if (!item) errs.push(`${at}.itemId "${c.itemId}" not found`);
      else if (item.status !== 'open') errs.push(`${at}.itemId is not open`);
      if (c.stepId !== undefined && c.stepId !== null) {
        const st = STEPS.get(c.stepId);
        if (!st || st.itemId !== c.itemId) errs.push(`${at}.stepId "${c.stepId}" does not belong to the item`);
        else if (st.status !== 'todo') errs.push(`${at}.stepId is already ${st.status}`);
      }
      checkTimes();
    } else if (c.op === 'move' || c.op === 'remove') {
      const b = BLOCKS.get(c.blockId);
      if (!b) errs.push(`${at}.blockId "${c.blockId}" not found`);
      else if (b.status !== 'planned') errs.push(`${at}.blockId is ${b.status}; only planned blocks can change`);
      if (touched.has(c.blockId)) errs.push(`${at}.blockId appears more than once`);
      touched.add(c.blockId);
      if (c.op === 'move') checkTimes();
    } else errs.push(`${at}.op must be add, move or remove`);
  });
  return errs;
}

// ---------- tools ----------
const dateProp = (d) => ({ type: 'string', description: d });
const TOOLS = [
  {
    name: 'get_today',
    description: "Return today's date, the time zone, the current local time and the semester week. Call this first to learn what 'today', 'tomorrow' and 'this week' mean for the student.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_week',
    description: "Return everything that occupies the student's calendar for a date range of at most 14 days: class sessions (cancelled sessions are listed with skipped: true and do not occupy time), weekly commitments, imported busy events, and planned, done and missed work blocks. Use it to see what is already scheduled before proposing any change.",
    inputSchema: {
      type: 'object',
      properties: {
        from: dateProp('First day, YYYY-MM-DD (local date).'),
        to: dateProp('Last day, YYYY-MM-DD, inclusive. Defaults to from + 6 days. The range may span at most 14 days.'),
      },
      required: ['from'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_inbox',
    description: 'List the student\'s open items (assignments, exams, other) with their steps, deadline, estimate and how many minutes are already planned. Optionally filter by course (id or name) and by kind.',
    inputSchema: {
      type: 'object',
      properties: {
        course: { type: 'string', description: 'Course id or a part of the course name.' },
        kind: { type: 'string', enum: ['assignment', 'exam', 'other'], description: 'Only items of this kind.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_item',
    description: 'Return one item with all of its steps and all of its blocks (planned, done, missed, cancelled).',
    inputSchema: { type: 'object', properties: { itemId: { type: 'string' } }, required: ['itemId'], additionalProperties: false },
  },
  {
    name: 'find_free_slots',
    description: "Return free intervals of at least minMinutes inside the student's study window between from and to (at most 14 days), after removing classes, commitments, imported events and planned blocks, and never earlier than the current time. When itemId is given, intervals after that item's deadline are flagged afterDeadline: true.",
    inputSchema: {
      type: 'object',
      properties: {
        from: dateProp('Start of the search, YYYY-MM-DD or ISO-8601 time with offset.'),
        to: dateProp('End of the search, inclusive when a date (YYYY-MM-DD), else an ISO-8601 time with offset. At most 14 days after from.'),
        minMinutes: { type: 'integer', minimum: 5, maximum: 480, description: 'Shortest interval to return. Defaults to 30.' },
        itemId: { type: 'string', description: "Item whose deadline should be used to flag intervals." },
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_item_draft',
    description: 'Create a new item card (assignment, exam or other) for the student to confirm. Nothing is saved to the planner until the student confirms the draft.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['assignment', 'exam', 'other'] },
        title: { type: 'string' },
        course: { type: 'string', description: 'Course id or name, if known.' },
        due: { type: 'string', description: 'Deadline as ISO-8601 time with offset.' },
        estimateMin: { type: 'integer', minimum: 5, description: 'Estimated total work in minutes.' },
        notes: { type: 'string' },
      },
      required: ['kind', 'title'],
      additionalProperties: false,
    },
  },
  {
    name: 'split_item_draft',
    description: 'Propose a split of an existing item into 2 to 8 steps with minutes for the student to confirm. Nothing changes until the student confirms the draft.',
    inputSchema: {
      type: 'object',
      properties: {
        itemId: { type: 'string' },
        steps: {
          type: 'array', minItems: 2, maxItems: 8,
          items: { type: 'object', properties: { title: { type: 'string' }, minutes: { type: 'integer', minimum: 5, maximum: 480 } }, required: ['title', 'minutes'], additionalProperties: false },
        },
      },
      required: ['itemId', 'steps'],
      additionalProperties: false,
    },
  },
  {
    name: 'complete_step',
    description: 'Mark a step as done. This only records progress; it does not change the calendar.',
    inputSchema: { type: 'object', properties: { stepId: { type: 'string' } }, required: ['stepId'], additionalProperties: false },
  },
  {
    name: 'propose_changes',
    description: 'Propose calendar changes for the student to review: add work blocks for an item or step, move a planned block, or remove a planned block. Nothing is applied; the student sees a preview and confirms it. The result gives a preview id and any conflicts with classes, commitments, imported events, other planned blocks, the study window or the item deadline. Conflicting proposals can still be shown, but should be avoided.',
    inputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'One or two sentences telling the student what the proposal does and why.' },
        changes: {
          type: 'array', minItems: 1, maxItems: 40,
          items: {
            oneOf: [
              { type: 'object', properties: { op: { const: 'add' }, itemId: { type: 'string' }, stepId: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' } }, required: ['op', 'itemId', 'start', 'end'], additionalProperties: false },
              { type: 'object', properties: { op: { const: 'move' }, blockId: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' } }, required: ['op', 'blockId', 'start', 'end'], additionalProperties: false },
              { type: 'object', properties: { op: { const: 'remove' }, blockId: { type: 'string' } }, required: ['op', 'blockId'], additionalProperties: false },
            ],
          },
        },
      },
      required: ['summary', 'changes'],
      additionalProperties: false,
    },
  },
];

const ok = (payload) => ({ content: [{ type: 'text', text: JSON.stringify(payload) }] });
const fail = (message, extra = {}) => ({ isError: true, content: [{ type: 'text', text: JSON.stringify({ error: message, ...extra }) }] });

function itemSummary(it) {
  const steps = SEED.steps.filter((s) => s.itemId === it.id).sort((a, b) => a.order - b.order);
  const blocks = SEED.blocks.filter((b) => b.itemId === it.id);
  const mins = (st) => blocks.filter((b) => b.status === st).reduce((n, b) => n + (Date.parse(b.end) - Date.parse(b.start)) / 60000, 0);
  return {
    id: it.id, kind: it.kind, title: it.title, course: COURSES.get(it.courseId) ? { id: it.courseId, name: COURSES.get(it.courseId).name } : null,
    due: it.due ?? null, estimateMin: it.estimateMin ?? null, status: it.status, notes: it.notes || null,
    steps: steps.map((s) => ({ id: s.id, title: s.title, minutes: s.minutes, status: s.status })),
    plannedMinutes: mins('planned'), doneMinutes: mins('done'),
  };
}
const blockView = (b) => ({ id: b.id, itemId: b.itemId, stepId: b.stepId, title: blockTitle(b), start: b.start, end: b.end, status: b.status });

function rangeDates(from, to) {
  if (!DATE_RE.test(from ?? '')) return { error: 'from must be YYYY-MM-DD' };
  const end = to ?? addDays(from, 6);
  if (!DATE_RE.test(end)) return { error: 'to must be YYYY-MM-DD' };
  if (dayStart(end) < dayStart(from)) return { error: 'to must not be before from' };
  const n = (dayStart(end) - dayStart(from)) / 86400000 + 1;
  if (n > 14) return { error: 'range may span at most 14 days' };
  return { dates: Array.from({ length: n }, (_, i) => addDays(from, i)) };
}

let previewSeq = 0;
const TOOL_IMPL = {
  get_today() {
    return ok({ date: localDate(NOW), weekday: WEEKDAY_NAMES[isoWeekday(localDate(NOW))], now: SEED.now, timeZone: SEED.timeZone, semesterWeek: SEED.semester.currentWeek, semester: { start: SEED.semester.start, end: SEED.semester.end }, studyWindow: SEED.settings.studyWindow });
  },
  get_week({ from, to } = {}) {
    const r = rangeDates(from, to);
    if (r.error) return fail(r.error);
    const days = r.dates.map((date) => {
      const wd = isoWeekday(date);
      return {
        date, weekday: WEEKDAY_NAMES[wd],
        classes: classOccurrences(date).map((c) => ({ sessionId: c.sessionId, course: c.course, courseId: c.courseId, start: toIso(c.start), end: toIso(c.end), location: c.location, skipped: c.skipped })),
        commitments: SEED.commitments.filter((m) => m.weekday === wd).map((m) => ({ id: m.id, title: m.title, kind: m.kind, start: toIso(atHM(date, m.start)), end: toIso(atHM(date, m.end)) })),
        importedEvents: SEED.importedEvents.filter((e) => localDate(Date.parse(e.start)) === date).map((e) => ({ id: e.id, title: e.title, start: e.start, end: e.end, allDay: e.allDay })),
        blocks: SEED.blocks.filter((b) => localDate(Date.parse(b.start)) === date).map(blockView),
      };
    });
    return ok({ from: r.dates[0], to: r.dates.at(-1), days });
  },
  list_inbox({ course, kind } = {}) {
    let list = SEED.items.filter((i) => i.status === 'open');
    if (kind) list = list.filter((i) => i.kind === kind);
    if (course) {
      const q = String(course).toLowerCase();
      list = list.filter((i) => { const c = COURSES.get(i.courseId); return c && (c.id === course || c.name.toLowerCase().includes(q) || c.code.toLowerCase() === q); });
    }
    return ok({ items: list.sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9')).map(itemSummary) });
  },
  get_item({ itemId } = {}) {
    const it = ITEMS.get(itemId);
    if (!it) return fail(`item "${itemId}" not found`);
    return ok({ ...itemSummary(it), blocks: SEED.blocks.filter((b) => b.itemId === it.id).map(blockView) });
  },
  find_free_slots({ from, to, minMinutes = 30, itemId } = {}) {
    const parse = (s, endOfDay) => (DATE_RE.test(s ?? '') ? (endOfDay ? dayStart(addDays(s, 1)) : dayStart(s)) : parseInstant(s));
    const f = parse(from, false), t = parse(to, true);
    if (Number.isNaN(f) || Number.isNaN(t)) return fail('from and to must be YYYY-MM-DD or ISO-8601 with offset');
    if (t <= f) return fail('to must be after from');
    if (t - f > 14 * 86400000) return fail('range may span at most 14 days');
    if (!Number.isInteger(minMinutes) || minMinutes < 5) return fail('minMinutes must be an integer of at least 5');
    const item = itemId ? ITEMS.get(itemId) : null;
    if (itemId && !item) return fail(`item "${itemId}" not found`);
    const due = item?.due ? Date.parse(item.due) : null;
    const busy = [...busyIntervals(f, t), ...plannedBlocks().map((b) => ({ start: Date.parse(b.start), end: Date.parse(b.end) }))].sort((a, b) => a.start - b.start);
    const win = SEED.settings.studyWindow;
    const slots = [];
    for (let d = localDate(f); dayStart(d) < t; d = addDays(d, 1)) {
      let cur = Math.max(atHM(d, win.start), f, NOW);
      const dayEnd = Math.min(atHM(d, win.end), t);
      const pieces = [];
      for (const b of busy) {
        if (b.end <= cur || b.start >= dayEnd) continue;
        if (b.start > cur) pieces.push([cur, b.start]);
        cur = Math.max(cur, b.end);
      }
      if (cur < dayEnd) pieces.push([cur, dayEnd]);
      for (const [s, e] of pieces) {
        const parts = due !== null && s < due && e > due ? [[s, due, false], [due, e, true]] : [[s, e, due !== null && s >= due]];
        for (const [ps, pe, after] of parts) {
          if ((pe - ps) / 60000 >= minMinutes) slots.push({ start: toIso(ps), end: toIso(pe), minutes: (pe - ps) / 60000, ...(item ? { afterDeadline: after } : {}) });
        }
      }
    }
    return ok({ studyWindow: win, itemDue: item?.due ?? null, slots });
  },
  create_item_draft(a = {}) {
    if (!['assignment', 'exam', 'other'].includes(a.kind)) return fail('kind must be assignment, exam or other');
    if (typeof a.title !== 'string' || !a.title.trim()) return fail('title must be a non-empty string');
    if (a.due !== undefined && Number.isNaN(parseInstant(a.due))) return fail('due must be an ISO-8601 time with offset');
    return ok({ draftId: `drf_item_${Date.now().toString(36)}`, status: 'pending-confirmation' });
  },
  split_item_draft(a = {}) {
    if (!ITEMS.has(a.itemId)) return fail(`item "${a.itemId}" not found`);
    if (!Array.isArray(a.steps) || a.steps.length < 2 || a.steps.length > 8) return fail('steps must contain 2 to 8 entries');
    if (a.steps.some((s) => !s || typeof s.title !== 'string' || !Number.isInteger(s.minutes) || s.minutes < 5)) return fail('each step needs a title and integer minutes of at least 5');
    return ok({ draftId: `drf_split_${Date.now().toString(36)}`, status: 'pending-confirmation' });
  },
  complete_step({ stepId } = {}) {
    const st = STEPS.get(stepId);
    if (!st) return fail(`step "${stepId}" not found`);
    if (st.status !== 'todo') return fail(`step is already ${st.status}`);
    return ok({ ok: true });
  },
  propose_changes(args) {
    const errs = validateChanges(args);
    if (errs.length) return fail('invalid proposal', { details: errs });
    const conflicts = computeConflicts(args.changes);
    return ok({ previewId: `pv_${Date.now().toString(36)}${++previewSeq}`, status: 'pending', calendarRevision: 1, changeCount: args.changes.length, conflicts });
  },
};

export function callTool(name, args) {
  const impl = TOOL_IMPL[name];
  return impl ? impl(args ?? {}) : fail(`unknown tool ${name}`);
}

// ---------- transport ----------
function logCall(tag, name, args, result) {
  const file = process.env.PLANNER_LOG ?? './runs/calls.jsonl';
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ t: new Date().toISOString(), session: tag, name, arguments: args ?? null, result }) + '\n');
}

function handle(m, tag) {
  switch (m.method) {
    case 'initialize':
      return { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'planner', version: '0.1.0' }, instructions: "Reads and proposes changes to the student's weekly planner. Changes are only ever proposed; the student confirms them." };
    case 'ping': return {};
    case 'tools/list': return { tools: TOOLS };
    case 'tools/call': {
      const name = m.params?.name;
      const args = m.params?.arguments;
      const result = callTool(name, args);
      logCall(tag, name, args, result);
      return result;
    }
    default: return undefined;
  }
}

export function startServer(port = Number(process.env.MCP_PORT ?? 8788)) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.url.split('?')[0] !== '/mcp') return res.writeHead(404).end();
      if (req.method === 'GET') return res.writeHead(405, { allow: 'POST' }).end(); // no server-initiated stream
      if (req.method === 'DELETE') return res.writeHead(200).end();
      let msg;
      try { msg = JSON.parse(Buffer.concat(chunks).toString()); } catch { return res.writeHead(400).end(); }
      const tag = req.headers['x-session-tag'] ?? null;
      const batch = Array.isArray(msg) ? msg : [msg];
      const out = [];
      for (const m of batch) {
        if (m.id === undefined) continue; // notification
        const r = handle(m, tag);
        out.push(r === undefined ? { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } } : { jsonrpc: '2.0', id: m.id, result: r });
      }
      if (!out.length) return res.writeHead(202).end();
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(Array.isArray(msg) ? out : out[0]));
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const s = await startServer();
  console.log(`planner-mcp on http://127.0.0.1:${s.address().port}/mcp`);
}
