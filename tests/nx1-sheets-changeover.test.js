// Runnable checks of the client 1 validator sheets NX1C-01..NX1C-06 (sheets/NX1C-*.md). Slice only: written by the
// client 1 sheet-writer/validator, independent of the coder's tests. Each test name starts with its sheet id.
// UI checks: (a) always, a source check of which role list gates each control; (b) when the 'typescript' package can be
// resolved (QN Lean tree, or NODE_PATH pointing at a node_modules that has it), page 5 is really rendered with a tiny
// fake React and the rendered data-testid controls are compared per role.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { fakeApp, fakeDb, pass } = require('./harness');
const co = require('../features/changeover/server/msChangeover');

const PANEL = path.join(__dirname, '..', 'features/changeover/ui/ChangeoverPanel.tsx');
const run = (o = {}) => ({ id: 1, co_id: 'CO-NX1C0001', site: 'Plant A', line: 'Line 1', from_product: 'P-01', to_product: 'P-02', status: 'InProgress',
  started_by: 'operator.1', started_at: new Date(Date.now() - 25 * 60000).toISOString(), target_min: 20, ...o });
function setup(row = run()) {
  const app = fakeApp(); const audits = [];
  const db = fakeDb([
    [/FROM master_lines/, { get: () => ({ 1: 1 }) }],
    [/smed_target_min AS t/, { get: () => ({ t: 20 }) }],
    [/SELECT 1 FROM master_products/, { get: () => ({ 1: 1 }) }],
    [/WHERE site = \? AND line = \? AND status = 'InProgress'/, { get: () => undefined }],
    [/FROM changeover_runs WHERE co_id/, { get: () => row }],
    [/FROM changeover_runs ORDER BY id/, { all: () => (row ? [row] : []) }],
    [/FROM changeover_tasks WHERE co_id/, { all: () => [{ id: 7, sop_id: 'SOP-CO-1', title: 'Swap die', description: '', done_by: null, done_at: null }] }],
    [/FROM changeover_tasks t JOIN changeover_runs/, { all: () => [{ id: 7, co_id: row.co_id, sop_id: 'SOP-CO-1', title: 'Swap die', description: '', line: row.line, to_product: row.to_product, site: row.site }] }],
    [/UPDATE changeover_tasks SET done_by/, { run: () => ({ changes: 1 }) }],
  ]);
  co.register(app, { db, requireAuth: pass, forbidSystemAdmin: pass, canonLine: (s, l) => l, logAudit: (...a) => audits.push(a) });
  return { app, db, audits };
}
const u = (username, role) => ({ username, role, site: 'Plant A', plants: ['Plant A'], lines: ['Line 1'] });
const startBody = { site: 'Plant A', line: 'Line 1', from_product: 'P-01', to_product: 'P-02' };
const endBody = { internal_min: 17, external_min: 8 };
const writes = db => db.log.filter(([k]) => k === 'run');

// ---- UI helpers
function gateOf(src, testid) { // the role flag written right before the control's JSX block
  const i = src.indexOf(`data-testid="${testid}"`); assert.ok(i > 0, testid + ' not found');
  const before = src.slice(0, i);
  const m = [...before.matchAll(/\{([^{}]*?)\s*&&\s*\(?\s*<[A-Za-z]/g)].pop();
  assert.ok(m, 'no gate before ' + testid);
  return m[1];
}
function roleListOf(src, name) {
  const m = src.match(new RegExp(`const ${name} = \\[([^\\]]*)\\]\\.includes\\(role\\)`));
  return m ? [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]) : null;
}
let ts = null; try { ts = require('typescript'); } catch (e) { ts = null; }
function render(role, rows) { // returns the list of data-testid values on page 5 for that role, with the given open rows
  const out = ts.transpileModule(fs.readFileSync(PANEL, 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const el = (type, props, ...kids) => ({ type, props: props || {}, kids });
  let call = 0; const init = [rows, null];
  const React = { createElement: el, Fragment: 'frag' };
  const fake = { react: { useState: v => [call < init.length ? init[call++] : v, () => {}], useCallback: f => f, useEffect: () => {}, ...React },
    '@shared/BusyButton': { default: 'BusyButton', __esModule: true }, '@shared/netHealth': { useDataTick: () => 0 },
    '@shared/panelKit': { API: '/api', card: {}, inp: {}, td: {}, th: {}, errText: () => '', jsonInit: () => ({}) } };
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', 'React', out)(n => fake[n], mod, mod.exports, React);
  const ids = []; const walk = n => { if (Array.isArray(n)) return n.forEach(walk); if (!n || typeof n !== 'object') return; if (n.props['data-testid']) ids.push(n.props['data-testid']); walk(n.kids); };
  walk(mod.exports.ChangeoverPanel({ authFetch: async () => ({ ok: false }), role }));
  return ids;
}
const openRow = () => [{ co_id: 'CO-NX1C0001', line: 'Line 1', from_product: 'P-01', to_product: 'P-02', status: 'InProgress', tasks: [{ id: 7, title: 'Swap die', done_at: null }] }];

test('NX1C-01 normal: the operator starts (201) and the supervisor ends (200, Completed) a changeover; audit has START and END', async () => {
  let w = setup();
  const s = await w.app.call('POST', '/api/changeover/start', { user: u('operator.1', 'Machine Operator'), body: startBody });
  assert.strictEqual(s.status, 201);
  assert.ok(w.audits.some(a => a[2] === 'START' && a[3] === 'operator.1'));
  w = setup();
  const e = await w.app.call('POST', '/api/changeover/:id/end', { user: u('supervisor.a', 'Supervisor'), params: { id: 'CO-NX1C0001' }, body: endBody });
  assert.strictEqual(e.status, 200);
  assert.ok(w.audits.some(a => a[2] === 'END' && a[3] === 'supervisor.a'));
  if (ts) for (const role of ['Machine Operator', 'Supervisor']) {
    const ids = render(role, openRow());
    for (const id of ['co-start', 'co-end', 'co-task-done']) assert.ok(ids.includes(id), `${role} must see ${id}`);
  }
});

test('NX1C-02 BUG edge: the technician is refused with 403 before every other answer (unknown id, completed run, bad numbers) and nothing is written', async () => {
  const tech = u('tech.dave', 'Maintenance Technician');
  let w = setup(null);
  assert.strictEqual((await w.app.call('POST', '/api/changeover/:id/end', { user: tech, params: { id: 'CO-NOPE' }, body: endBody })).status, 403, 'unknown id: 403 not 404');
  w = setup(run({ status: 'Completed', ended_at: new Date().toISOString() }));
  assert.strictEqual((await w.app.call('POST', '/api/changeover/:id/end', { user: tech, params: { id: 'CO-NX1C0001' }, body: endBody })).status, 403, 'completed: 403 not 409');
  w = setup();
  assert.strictEqual((await w.app.call('POST', '/api/changeover/:id/end', { user: tech, params: { id: 'CO-NX1C0001' }, body: { internal_min: -1 } })).status, 403, 'bad numbers: 403 not 400');
  assert.strictEqual((await w.app.call('POST', '/api/changeover/start', { user: tech, body: { ...startBody, to_product: 'P-01' } })).status, 403, 'same product: 403 not 400');
  assert.strictEqual(writes(w.db).length, 0, 'no INSERT/UPDATE for the technician');
  assert.strictEqual(w.audits.length, 0);
});

test('NX1C-03 BUG refusal: technician start/end give 403 with the floor-roles text; page 5 shows him no form and no end button', async () => {
  const w = setup(); const tech = u('tech.dave', 'Maintenance Technician');
  const s = await w.app.call('POST', '/api/changeover/start', { user: tech, body: startBody });
  assert.deepStrictEqual([s.status, s.body.error], [403, 'Forbidden: only floor roles start a changeover.']);
  const e = await w.app.call('POST', '/api/changeover/:id/end', { user: tech, params: { id: 'CO-NX1C0001' }, body: endBody });
  assert.deepStrictEqual([e.status, e.body.error], [403, 'Forbidden: only floor roles end a changeover.']);
  const src = fs.readFileSync(PANEL, 'utf8');
  const floor = roleListOf(src, 'floor');
  assert.ok(floor, 'floor role list not found');
  assert.ok(!floor.includes('Maintenance Technician'), 'technician in the start/end role list');
  assert.strictEqual(gateOf(src, 'co-end').trim().split('&&').pop().trim(), 'floor', 'end button gated by the floor list');
  if (ts) { const ids = render('Maintenance Technician', openRow()); assert.ok(!ids.includes('co-start') && !ids.includes('co-end'), 'technician sees ' + ids.join(',')); }
});

test('NX1C-04 neighbour regression: the technician still marks a task done, reads list/queue/report; SMED target stays admin-only', async () => {
  const tech = u('tech.dave', 'Maintenance Technician');
  let w = setup();
  const d = await w.app.call('POST', '/api/changeover/:id/tasks/:tid/done', { user: tech, params: { id: 'CO-NX1C0001', tid: '7' } });
  assert.strictEqual(d.status, 200);
  assert.ok(writes(w.db).some(([, sql, a]) => /UPDATE changeover_tasks/.test(sql) && a[0] === 'tech.dave'));
  const l = await w.app.call('GET', '/api/changeover', { user: tech, query: { open: '1' } });
  assert.strictEqual(l.status, 200); assert.strictEqual(l.body.length, 1);
  const q = await w.app.call('GET', '/api/changeover/queue', { user: tech });
  assert.strictEqual(q.body.items.length, 1); assert.strictEqual(q.body.items[0].kind, 'smed');
  assert.strictEqual((await w.app.call('GET', '/api/changeover/report', { user: tech })).status, 200);
  w = setup();
  const t = await w.app.call('PUT', '/api/config/ms/smed-target', { user: tech, body: { site: 'Plant A', line: 'Line 1', product: 'P-02', minutes: 12 } });
  assert.strictEqual(t.status, 403);
  if (ts) { const ids = render('Maintenance Technician', openRow()); assert.ok(ids.includes('co-task-done') && ids.includes('co-status'), 'technician lost ' + ids.join(',')); }
});

test('NX1C-05 role variant: Plant Manager, CI Lead and Admin are refused on start and end; only operator and supervisor hold the form', async () => {
  for (const role of ['Plant Manager', 'CI Lead', 'Admin', 'Quality Inspector']) {
    const w = setup();
    assert.strictEqual((await w.app.call('POST', '/api/changeover/start', { user: u('x', role), body: startBody })).status, 403, role + ' start');
    assert.strictEqual((await w.app.call('POST', '/api/changeover/:id/end', { user: u('x', role), params: { id: 'CO-NX1C0001' }, body: endBody })).status, 403, role + ' end');
  }
  const floor = roleListOf(fs.readFileSync(PANEL, 'utf8'), 'floor');
  assert.deepStrictEqual([...floor].sort(), ['Machine Operator', 'Supervisor']);
  if (ts) for (const role of ['Plant Manager', 'CI Lead', 'Admin']) {
    const ids = render(role, openRow());
    for (const id of ['co-start', 'co-end', 'co-task-done']) assert.ok(!ids.includes(id), `${role} must not see ${id}`);
  }
});

test('NX1C-06 BUG UI render: with an open changeover, page 5 for the technician has the task button and the list but no start form or end button', { skip: ts ? false : 'typescript not resolvable; source checks in NX1C-03/05 cover the gate' }, () => {
  const ids = render('Maintenance Technician', openRow());
  assert.ok(ids.includes('changeover-panel') && ids.includes('co-status') && ids.includes('co-task-state'));
  assert.ok(ids.includes('co-task-done'), 'task button missing');
  assert.ok(!ids.includes('co-start'), 'start form shown');
  assert.ok(!ids.includes('co-end'), 'end button shown');
});
