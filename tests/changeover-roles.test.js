// Module test: who may start/end a changeover (MS-08, page 5). Slice only.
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
    [/FROM changeover_runs WHERE duration_min IS NOT NULL/, { all: () => [{ ...runRow(), status: 'Completed', duration_min: 25, internal_min: 17, external_min: 8 }] }],
  ]);
  co.register(app, { db, requireAuth: pass, forbidSystemAdmin: pass, canonLine: (s, l) => l, logAudit: () => {} });
  return app;
}
const u = (username, role) => ({ username, role, site: 'Plant A' });
const startBody = { site: 'Plant A', line: 'Line 1', from_product: 'P-01', to_product: 'P-02' };
const endBody = { internal_min: 17, external_min: 8 };

test('BUG (test 178 step 3897): the technician may NOT start a changeover (403)', async () => {
  const r = await setup().call('POST', '/api/changeover/start', { user: u('tech.dave', 'Maintenance Technician'), body: startBody });
  assert.strictEqual(r.status, 403);
});
test('BUG: the technician may NOT end a changeover (403)', async () => {
  const r = await setup().call('POST', '/api/changeover/:id/end', { user: u('tech.dave', 'Maintenance Technician'), params: { id: 'CO-TEST0001' }, body: endBody });
  assert.strictEqual(r.status, 403);
});
test('BUG (UI): page 5 shows the start/end form only to the operator and the supervisor', () => {
  const s = fs.readFileSync(path.join(__dirname, '..', 'features/changeover/ui/ChangeoverPanel.tsx'), 'utf8');
  const m = s.match(/const floor = \[([^\]]*)\]/);
  assert.ok(m, 'floor role list not found');
  assert.ok(!/Maintenance Technician/.test(m[1]), 'technician still in the floor list');
  assert.ok(/Machine Operator/.test(m[1]) && /Supervisor/.test(m[1]));
});
test('neighbour: the operator starts a changeover (201)', async () => {
  const r = await setup().call('POST', '/api/changeover/start', { user: u('operator.1', 'Machine Operator'), body: startBody });
  assert.strictEqual(r.status, 201);
});
test('neighbour: the supervisor ends a changeover (200, Completed path)', async () => {
  const r = await setup().call('POST', '/api/changeover/:id/end', { user: u('supervisor.a', 'Supervisor'), params: { id: 'CO-TEST0001' }, body: endBody });
  assert.strictEqual(r.status, 200);
});
test('neighbour: the technician still reads the changeover report (200, read-only)', async () => {
  const r = await setup().call('GET', '/api/changeover/report', { user: u('tech.dave', 'Maintenance Technician') });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.rows.length, 1);
});
