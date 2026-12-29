import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { refusal } from '../../../server/lesson-agent/wall/tool-guard.mjs';

const home = realpathSync(mkdtempSync(join(tmpdir(), 'guard-')));
const own = join(home, 'students/s12'), other = join(home, 'students/s13');
for (const d of [join(own, 'files'), other, join(home, 'agent')]) mkdirSync(d, { recursive: true });
writeFileSync(join(own, 'files/a.png'), 'x');
writeFileSync(join(own, 'drawn.png'), 'x');
writeFileSync(join(other, 'b.png'), 'x');
symlinkSync(join(other, 'b.png'), join(own, 'files/link.png'));
symlinkSync(other, join(own, 'dir'));

const ask = (tool_name, tool_input = {}, cwd = own) =>
  refusal({ tool_name, tool_input, cwd }, { home, folderOf: id => ({ mine: own, theirs: other })[id] ?? null });

test('a student run may use its shell, patches and the lesson visuals', () => {
  assert.equal(ask('Bash', { command: 'ls' }), null);
  assert.equal(ask('apply_patch', { command: '*** Begin Patch' }), null);
  assert.equal(ask('mcp__t3-code__html_preview', { html: '<p>' }), null);
  assert.equal(ask('mcp__t3_code__html_render', { html: '<p>', title: 'a', height: 200 }), null);
});

test('it may look at its own pictures only, also through links', () => {
  assert.equal(ask('view_image', { path: join(own, 'files/a.png') }), null);
  assert.equal(ask('view_image', { path: 'files/a.png' }), null);
  for (const path of [join(other, 'b.png'), '../s13/b.png', 'files/link.png', 'dir/b.png', 'drawn.png', 'files', 'missing.png', undefined]) {
    assert.match(ask('view_image', { path }), /files folder/, String(path));
  }
});

test('it may read only threads of its own project, on this machine', () => {
  assert.equal(ask('mcp__t3_code__t3_thread_read', { threadId: 'mine' }), null);
  assert.match(ask('mcp__t3_code__t3_thread_read', { threadId: 'theirs' }), /own thread/);
  assert.match(ask('mcp__t3_code__t3_thread_read', { threadId: 'unknown' }), /own thread/);
  assert.match(ask('mcp__t3_code__t3_thread_read', { threadId: 'mine', environmentId: 'x' }), /own thread/);
});

test('a page is passed as html, never as a path for T3 to read', () => {
  assert.match(ask('mcp__t3_code__html_render', { path: join(other, 'x.html') }), /html/);
});

test('every other tool is refused, also ones that do not exist yet', () => {
  for (const t of ['mcp__t3_code__t3_thread_search', 'mcp__t3_code__t3_thread_list', 'mcp__t3-code-direct__delegate_task',
    'mcp__t3_code__schedule_task', 'mcp__other__html_render', 'spawn_agent', 'read_mcp_resource', 'web_search', 'new_tool', '']) {
    assert.match(ask(t), /not available/, t);
  }
});

test('outside a student folder nothing runs', () => {
  assert.match(ask('Bash', { command: 'ls' }, join(home, 'agent')), /not a student folder/);
});

test('a run anywhere else may use nothing', () => {
  for (const cwd of [home, join(home, 'students'), join(home, 'students/s12/../s13x'), null]) assert.match(ask('Bash', {}, cwd), /not a student folder/, String(cwd));
});
