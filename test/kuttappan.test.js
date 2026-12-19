import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { dayRange, SCOPES } from '../lib/google.js';
import { systemPrompt } from '../lib/persona.js';
import { markDone, readWorks } from '../lib/works.js';

let file;
beforeEach(() => {
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kuttappan-')), 'works.json');
  fs.writeFileSync(file, '\uFEFF' + JSON.stringify({
    projects: [
      { id: 'web', name: 'Client website', status: 'In progress', progress: 60, next: 'Send the draft' },
      { id: 'app', name: 'Client app', status: 'In progress', progress: 10, next: 'Fix login' },
      { id: 'ml', name: 'ഓണം പരസ്യം', status: 'In progress', progress: 5 },
    ],
    today: { focus: 'Finish the draft', due: ['Client website', 'Call Ravi'] },
  }));
});

test('marks a project done and clears it from due', () => {
  assert.equal(markDone('client WEBSITE', file).ok, true);
  const w = readWorks(file);
  assert.equal(w.projects[0].status, 'Done');
  assert.equal(w.projects[0].progress, 100);
  assert.deepEqual(w.today.due, ['Call Ravi']);
});

test('marks tasks and due items done without finishing the project', () => {
  assert.equal(markDone('Send the draft', file).kind, 'next task');
  assert.equal(markDone('call ravi', file).kind, 'due item');
  const w = readWorks(file);
  assert.equal(w.projects[0].status, 'In progress');
  assert.equal(w.projects[0].next, '');
  assert.deepEqual(w.today.due, ['Client website']);
});

test('works with Malayalam names', () => {
  assert.equal(markDone('ഓണം പരസ്യം', file).ok, true);
});

test('an unclear or unknown name changes nothing', () => {
  const before = fs.readFileSync(file, 'utf8');
  for (const name of ['client', 'zzz', '']) assert.equal(markDone(name, file).ok, false);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('day range is inclusive, crosses months, and rejects bad input', () => {
  const { start, end } = dayRange('2026-12-30', '2026-12-31');
  assert.deepEqual([start.getDate(), end.getFullYear(), end.getMonth(), end.getDate()], [30, 2027, 0, 1]);
  assert.throws(() => dayRange('tomorrow'));
  assert.throws(() => dayRange('2026-12-31', '2026-12-30'));
});

test('Google access stays read only and pace stays first in the prompt', () => {
  assert.equal(SCOPES.length, 2);
  assert.ok(SCOPES.every((s) => s.endsWith('.readonly')));
  assert.ok(systemPrompt().startsWith('PACE'));
});
