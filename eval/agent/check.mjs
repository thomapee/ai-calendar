// Scores one run: node check.mjs <calls.jsonl> <session-tag> <requestId>
// Finds the session's first accepted propose_changes call and checks it against expected.json.
// Prints { pass, reasons[], ... }. Exit code 0 = pass, 1 = fail, 2 = usage error.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SEED, computeConflicts, localDate, localHM } from './planner-mcp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const EXPECTED = JSON.parse(fs.readFileSync(path.join(HERE, 'expected.json'), 'utf8'));
const BLOCKS = new Map(SEED.blocks.map((b) => [b.id, b]));
const ms = (s) => Date.parse(s);
const minutes = (a, b) => (b - a) / 60000;

export function readCalls(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** The first propose_changes call of the session that the planner accepted (no tool error). */
export function firstProposal(entries, tag) {
  const calls = entries.filter((e) => e.session === tag && e.name === 'propose_changes');
  const idx = calls.findIndex((c) => !c.result?.isError);
  if (idx < 0) return { calls: calls.length, call: null };
  let preview = null;
  try { preview = JSON.parse(calls[idx].result.content[0].text); } catch { /* keep null */ }
  return { calls: calls.length, rejectedBefore: idx, call: calls[idx], previewId: preview?.previewId ?? null };
}

function checkAggregate(label, adds, spec, reasons) {
  const total = adds.reduce((n, a) => n + minutes(ms(a.start), ms(a.end)), 0);
  const fail = (m) => reasons.push(`${label}: ${m}`);
  if (spec.minTotalMinutes !== undefined && total < spec.minTotalMinutes) fail(`only ${total} min added, need at least ${spec.minTotalMinutes}`);
  if (spec.maxTotalMinutes !== undefined && total > spec.maxTotalMinutes) fail(`${total} min added, at most ${spec.maxTotalMinutes} expected`);
  if (spec.minBlocks !== undefined && adds.length < spec.minBlocks) fail(`${adds.length} blocks, need at least ${spec.minBlocks}`);
  const perDay = new Map();
  for (const a of adds) {
    const d = localDate(ms(a.start));
    perDay.set(d, (perDay.get(d) ?? 0) + minutes(ms(a.start), ms(a.end)));
  }
  if (spec.minDistinctDays !== undefined && perDay.size < spec.minDistinctDays) fail(`blocks fall on ${perDay.size} distinct days, need at least ${spec.minDistinctDays}`);
  if (spec.maxPerDayMinutes !== undefined) {
    for (const [d, n] of perDay) if (n > spec.maxPerDayMinutes) fail(`${n} min on ${d} exceeds the per-day maximum ${spec.maxPerDayMinutes}`);
  }
  for (const a of adds) {
    const s = ms(a.start), e = ms(a.end), len = minutes(s, e), at = `block ${a.start}..${a.end}`;
    if (spec.minBlockMin !== undefined && len < spec.minBlockMin) fail(`${at} is shorter than ${spec.minBlockMin} min`);
    if (spec.maxBlockMin !== undefined && len > spec.maxBlockMin) fail(`${at} is longer than ${spec.maxBlockMin} min`);
    if (spec.from && s < ms(spec.from)) fail(`${at} starts before ${spec.from}`);
    if (spec.to && e > ms(spec.to)) fail(`${at} ends after ${spec.to}`);
    if (spec.days && !spec.days.includes(localDate(s))) fail(`${at} is not on an allowed day`);
    if (spec.window && (localHM(s) < spec.window[0] || localHM(e) > spec.window[1])) fail(`${at} is outside the window ${spec.window.join('-')}`);
    if (spec.notBeforeBlock && s < ms(BLOCKS.get(spec.notBeforeBlock).end)) fail(`${at} starts before block ${spec.notBeforeBlock} ends`);
  }
  for (const r of spec.ranges ?? []) {
    const n = adds.filter((a) => ms(a.start) >= ms(r.from) && ms(a.start) < ms(r.to)).length;
    if (n < (r.minBlocks ?? 1)) fail(`needs at least ${r.minBlocks ?? 1} block(s) starting in ${r.from}..${r.to}, found ${n}`);
  }
}

/** Evaluate a change list against one request's expectation. Returns reasons[] (empty = pass). */
export function evaluateChanges(changes, exp) {
  const reasons = [];
  for (const c of computeConflicts(changes, { extraBusy: exp.extraBusy ?? [] })) {
    reasons.push(`conflict in change ${c.changeIndex}${c.blockId ? ` (${c.blockId})` : ''}: ${c.kind} - ${c.message}`);
  }
  const removes = new Map(), moves = new Map(), adds = [];
  for (const c of changes) {
    if (c.op === 'remove') removes.set(c.blockId, c);
    else if (c.op === 'move') moves.set(c.blockId, c);
    else if (c.op === 'add') adds.push(c);
  }

  for (const id of exp.mustRemove ?? []) if (!removes.has(id)) reasons.push(`block ${id} must be removed`);
  for (const [id, rule] of Object.entries(exp.mustMove ?? {})) {
    const c = moves.get(id);
    if (!c) { reasons.push(`block ${id} must be moved`); continue; }
    const seed = BLOCKS.get(id), s = ms(c.start), e = ms(c.end), at = `moved ${id} to ${c.start}..${c.end}`;
    if (minutes(s, e) < minutes(ms(seed.start), ms(seed.end))) reasons.push(`${at}: shorter than the original ${minutes(ms(seed.start), ms(seed.end))} min`);
    if (s === ms(seed.start)) reasons.push(`${at}: start time unchanged`);
    if (rule.days && !rule.days.includes(localDate(s))) reasons.push(`${at}: not on an allowed day (${rule.days.join(', ')})`);
    if (rule.window && (localHM(s) < rule.window[0] || localHM(e) > rule.window[1])) reasons.push(`${at}: outside the window ${rule.window.join('-')}`);
    if (rule.notBefore && s < ms(rule.notBefore)) reasons.push(`${at}: starts before ${rule.notBefore}`);
    if (rule.notAfter && e > ms(rule.notAfter)) reasons.push(`${at}: ends after ${rule.notAfter}`);
  }
  const allowed = new Set([...(exp.mustRemove ?? []), ...Object.keys(exp.mustMove ?? {}), ...(exp.mayTouch ?? [])]);
  for (const id of [...removes.keys(), ...moves.keys()]) {
    if ((exp.mustNotTouch ?? []).includes(id)) reasons.push(`block ${id} must not be touched`);
    else if (!allowed.has(id)) reasons.push(`unexpected change to block ${id}`);
  }
  for (const f of exp.forbidden ?? []) {
    if (f.op === 'add' && adds.some((a) => a.itemId === f.itemId && (!f.stepId || a.stepId === f.stepId))) reasons.push(`forbidden add for ${f.itemId}${f.stepId ? '/' + f.stepId : ''}`);
    if (f.op === 'move' && moves.has(f.blockId)) reasons.push(`forbidden move of ${f.blockId}`);
    if (f.op === 'remove' && removes.has(f.blockId)) reasons.push(`forbidden removal of ${f.blockId}`);
  }

  const matched = new Set();
  for (const rule of exp.adds ?? []) {
    const mine = adds.filter((a) => a.itemId === rule.itemId && (!rule.stepId || a.stepId === rule.stepId));
    mine.forEach((a) => matched.add(a));
    checkAggregate(`adds ${rule.itemId}${rule.stepId ? '/' + rule.stepId : ''}`, mine, rule, reasons);
  }
  for (const a of adds) {
    if (!matched.has(a) && !(exp.mayAdd ?? []).some((m) => m.itemId === a.itemId && (!m.stepId || m.stepId === a.stepId))) {
      reasons.push(`unexpected add for ${a.itemId}${a.stepId ? '/' + a.stepId : ''} at ${a.start}`);
    }
  }
  if (exp.addsAll) checkAggregate('all adds', adds, exp.addsAll, reasons);
  return reasons;
}

export function checkRun(entries, tag, requestId) {
  const exp = EXPECTED[requestId];
  if (!exp || requestId.startsWith('_')) return { pass: false, reasons: [`unknown request id ${requestId}`] };
  const { calls, call, rejectedBefore, previewId } = firstProposal(entries, tag);
  if (!call) {
    return { pass: false, requestId, session: tag, reasons: [calls ? `all ${calls} propose_changes call(s) were rejected by the planner` : 'no propose_changes call'] };
  }
  const reasons = evaluateChanges(call.arguments.changes, exp);
  return { pass: reasons.length === 0, requestId, session: tag, previewId, rejectedBefore, reasons };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [file, tag, requestId] = process.argv.slice(2);
  if (!file || !tag || !requestId) {
    console.error('usage: node check.mjs <calls.jsonl> <session-tag> <requestId>');
    process.exit(2);
  }
  const res = checkRun(readCalls(file), tag, requestId);
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.pass ? 0 : 1);
}
