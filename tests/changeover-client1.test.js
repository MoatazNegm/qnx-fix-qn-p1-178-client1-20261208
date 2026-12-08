// Module tests added by the client 1 fixer for QN-P1-178: only the operator and the supervisor start or end a
// changeover; the technician keeps marking tasks done and reading. Slice only; uses the slice harness.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { fakeApp, fakeDb, pass } = require('./harness');
const co = require('../features/changeover/server/msChangeover');
const runRow = () => ({ id: 1, co_id: 'CO-TEST0001', site: 'Plant A', line: 'Line 1', from_product: 'P-01', to_product: 'P-02', status: 'InProgress',
  started_by: 'operator.1', started_at: new Date(Date.now() - 25 * 60000).toISOString(), target_min: 20 });
function setup() {
  const app = fakeApp();
  const db = fakeDb([
    [/FROM master_lines/, { get: () => ({ 1: 1 }) }],
    [/smed_target_min/, { get: () => ({ t: 20 }) }],
    [/SELECT 1 FROM master_products/, { get: () => ({ 1: 1 }) }],
    [/WHERE site = \? AND line = \? AND status = 'InProgress'/, { get: () => undefined }],
    [/FROM changeover_runs WHERE co_id/, { get: () => runRow() }],
    [/FROM changeover_runs WHERE duration_min IS NOT NULL/, { all: () => [] }],
    [/FROM changeover_tasks/, { all: () => [] }],
    [/FROM changeover_runs/, { all: () => [runRow()] }],
  ]);
  co.register(app, { db, requireAuth: pass, forbidSystemAdmin: pass, canonLine: (s, l) => l, logAudit: () => {} });
  return app;
}
const u = (username, role) => ({ username, role, site: 'Plant A' });
const startBody = { site: 'Plant A', line: 'Line 1', from_product: 'P-01', to_product: 'P-02' };
const endBody = { internal_min: 17, external_min: 8 };
const panel = () => fs.readFileSync(path.join(__dirname, '..', 'features/changeover/ui/ChangeoverPanel.tsx'), 'utf8');

test('normal: the supervisor starts a changeover (201) and the operator ends one (200)', async () => {
  const a = await setup().call('POST', '/api/changeover/start', { user: u('supervisor.a', 'Supervisor'), body: startBody });
  assert.strictEqual(a.status, 201);
  const b = await setup().call('POST', '/api/changeover/:id/end', { user: u('operator.1', 'Machine Operator'), params: { id: 'CO-TEST0001' }, body: endBody });
  assert.strictEqual(b.status, 200);
});

test('edge: the technician is refused before any validation (empty body still 403, not 400)', async () => {
  const a = await setup().call('POST', '/api/changeover/start', { user: u('tech.dave', 'Maintenance Technician'), body: {} });
  assert.strictEqual(a.status, 403);
  const b = await setup().call('POST', '/api/changeover/:id/end', { user: u('tech.dave', 'Maintenance Technician'), params: { id: 'NOPE' }, body: {} });
  assert.strictEqual(b.status, 403);
});

test('refusal: other roles get 403 on start and end with the floor-roles message', async () => {
  for (const role of ['Plant Manager', 'Quality Inspector', 'Admin', 'Viewer']) {
    const a = await setup().call('POST', '/api/changeover/start', { user: u('x', role), body: startBody });
    assert.strictEqual(a.status, 403, role); assert.match(a.body.error, /^Forbidden: only floor roles start a changeover\.$/);
    const b = await setup().call('POST', '/api/changeover/:id/end', { user: u('x', role), params: { id: 'CO-TEST0001' }, body: endBody });
    assert.strictEqual(b.status, 403, role); assert.match(b.body.error, /^Forbidden: only floor roles end a changeover\.$/);
  }
});

test('neighbour regression: the technician still marks a changeover task done and reads the open list and queue', async () => {
  const d = await setup().call('POST', '/api/changeover/:id/tasks/:tid/done', { user: u('tech.dave', 'Maintenance Technician'), params: { id: 'CO-TEST0001', tid: '1' } });
  assert.notStrictEqual(d.status, 403, JSON.stringify(d.body));
  assert.ok(d.status < 400, JSON.stringify(d.body));
  const l = await setup().call('GET', '/api/changeover', { user: u('tech.dave', 'Maintenance Technician'), query: { open: '1' } });
  assert.strictEqual(l.status, 200);
  const q = await setup().call('GET', '/api/changeover/queue', { user: u('tech.dave', 'Maintenance Technician') });
  assert.strictEqual(q.status, 200);
});

test('role variant (UI): the task-done button is still shown to the technician; form and end buttons are not', () => {
  const s = panel();
  const tw = s.match(/const taskWorker = ([^;\n]*)/);
  assert.ok(tw && /floor/.test(tw[1]) && /Maintenance Technician/.test(tw[1]), 'task worker list keeps the technician');
  assert.ok(/!t\.done_at && taskWorker && <BusyButton[^>]*co-task-done/.test(s), 'task-done button uses the task worker list');
  assert.ok(/\{floor && \(\s*<div[\s\S]*?co-start/.test(s), 'start form gated by floor');
  assert.ok(/r\.status === 'InProgress' && floor && \(/.test(s), 'end buttons gated by floor');
});
