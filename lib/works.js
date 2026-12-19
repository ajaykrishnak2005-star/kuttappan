import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';

const DEFAULT_FILE = path.join(ROOT, 'works.json');

export function readWorks(file = DEFAULT_FILE) {
  // works.json is private and not in git, so a fresh copy starts from the sample.
  if (file === DEFAULT_FILE && !fs.existsSync(file)) {
    fs.copyFileSync(path.join(ROOT, 'works.example.json'), file);
  }
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new Error(`works.json could not be read: ${err.message}`);
  }
  data.projects ??= [];
  data.today ??= {};
  data.today.due ??= [];
  return data;
}

function writeWorks(data, file) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, file); // a crash mid-write never leaves half a file
}

const norm = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

// Everything that can be marked done: whole projects, a project's next task,
// today's focus, and due items that are not project names.
function candidates(data) {
  const list = [];
  for (const p of data.projects) {
    if (norm(p.status) !== 'done') list.push({ kind: 'project', label: p.name, keys: [p.id, p.name], project: p });
    if (p.next) list.push({ kind: 'next task', label: p.next, keys: [p.next], project: p });
  }
  const names = new Set(data.projects.map((p) => norm(p.name)));
  for (const d of data.today.due) {
    if (!names.has(norm(d))) list.push({ kind: 'due item', label: d, keys: [d] });
  }
  if (data.today.focus) list.push({ kind: 'focus', label: data.today.focus, keys: [data.today.focus] });
  return list;
}

export function markDone(item, file = DEFAULT_FILE) {
  const wanted = norm(item);
  if (!wanted) return { ok: false, error: 'No item was named.' };
  const data = readWorks(file);
  const all = candidates(data);
  let hits = all.filter((c) => c.keys.some((k) => norm(k) === wanted));
  if (!hits.length) hits = all.filter((c) => c.keys.some((k) => norm(k).includes(wanted)));

  // Never guess: an unclear name changes nothing.
  if (hits.length !== 1) {
    return {
      ok: false,
      error: hits.length ? 'More than one item matches. Ask which one.' : 'Nothing matches. Ask which one.',
      options: (hits.length ? hits : all).map((c) => `${c.kind}: ${c.label}`),
    };
  }

  const hit = hits[0];
  const dropDue = (label) => {
    data.today.due = data.today.due.filter((d) => norm(d) !== norm(label));
  };
  if (hit.kind === 'project') {
    hit.project.status = 'Done';
    hit.project.progress = 100;
    dropDue(hit.label);
  } else if (hit.kind === 'next task') {
    hit.project.today = `Finished: ${hit.label}`;
    hit.project.next = '';
  } else if (hit.kind === 'due item') {
    dropDue(hit.label);
  } else {
    data.today.focus = '';
  }
  writeWorks(data, file);
  return { ok: true, marked_done: hit.label, kind: hit.kind };
}
