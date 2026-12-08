// MS-08: event-driven changeover (start/end by the operator), SMED target from master data, internal/external split,
// changeover tasks at start. v2.6.47 (user ruling 13, test 324 MS-08 step 4098): no first-piece approval and no other gate:
// an ended changeover is 'Completed' and production of the new product is posted straight away. Rows ended before v2.6.47
// with the old statuses ('Awaiting first-piece approval', 'First piece rejected', 'Approved') are shown as 'Completed'.
let C = null;
const D = () => C.db;
const ADMIN = ['Admin', 'System Administrator'];
// QN-P1-178 (test 178 step 3897): only the operator and the supervisor start or end a changeover; the technician's page 5
// is read-only apart from marking changeover tasks done (that route keeps its own list).
const FLOOR = ['Machine Operator', 'Supervisor'];
const bad = (res, m) => res.status(400).json({ error: 'Validation Error: ' + m });
const r2 = n => Math.round(n * 100) / 100;
const canon = (site, line) => { try { return C.canonLine(site || null, line) || line; } catch (e) { return line; } };
const OPEN = ['InProgress'];
const LEGACY_DONE = ['Awaiting first-piece approval', 'First piece rejected', 'Approved'];
const statusOf = row => (LEGACY_DONE.includes(row.status) && row.ended_at ? 'Completed' : row.status);

function targetOf(site, line, product) {
  const r = D().prepare('SELECT smed_target_min AS t FROM master_products WHERE active = 1 AND line_name = ? AND name = ? ORDER BY id LIMIT 1').get(line, product);
  return r && r.t !== null && r.t !== undefined && Number(r.t) > 0 ? Number(r.t) : null;
}
function compare(row) {
  if (row.duration_min === null || row.duration_min === undefined) return null;
  if (!row.target_min) return 'no SMED target defined';
  const d = r2(row.duration_min - row.target_min);
  return `target ${row.target_min} min, ${d >= 0 ? '+' : ''}${d} min (${(row.duration_min / row.target_min * 100).toFixed(2)} %)`;
}
function present(row) {
  const tasks = D().prepare('SELECT id, sop_id, title, description, done_by, done_at FROM changeover_tasks WHERE co_id = ? ORDER BY id').all(row.co_id);
  return { id: row.id, co_id: row.co_id, site: row.site, line: row.line, from_product: row.from_product, to_product: row.to_product, status: statusOf(row),
    started_by: row.started_by, started_at: row.started_at, ended_by: row.ended_by, ended_at: row.ended_at, duration_min: row.duration_min,
    internal_min: row.internal_min, external_min: row.external_min, target_min: row.target_min, smed_comparison: compare(row),
    over_target: row.target_min && row.duration_min !== null && row.duration_min !== undefined ? row.duration_min > row.target_min : null, tasks };
}
function visible(u, row) { try { return require('../../../server/msOps').covers(require('../../../server/msOps').userRow(u.username) || u, row.site, row.line); } catch (e) { return true; } }

// v2.6.47 (ruling 13): production after a changeover waits for nothing; kept as a pass-through so the mount stays harmless
function guard(req, res, next) { return next(); }

function queueItems(user) {
  const out = [];
  if (!user) return out;
  if (user.role === 'Machine Operator' || user.role === 'Maintenance Technician') {
    for (const t of D().prepare("SELECT t.*, r.line, r.to_product, r.site FROM changeover_tasks t JOIN changeover_runs r ON r.co_id = t.co_id WHERE t.done_at IS NULL AND r.status = 'InProgress' ORDER BY t.id").all()) {
      if (!visible(user, t)) continue;
      out.push({ kind: 'smed', source: 'smed', id: `${t.co_id}#${t.id}`, co_id: t.co_id, task_id: t.id, sop_id: t.sop_id, description: t.description, site: t.site, title: t.title, line: t.line, product: t.to_product, action: 'changeover_task', urgency_tier: 'AMBER', view: 5 });
    }
  }
  return out;
}

function register(app, ctx) {
  C = ctx;
  const { requireAuth, forbidSystemAdmin } = ctx;
  const nowIso = () => new Date().toISOString();
  const find = id => D().prepare('SELECT * FROM changeover_runs WHERE co_id = ? OR id = ?').get(String(id), Number(id) || -1);

  app.post('/api/changeover/start', requireAuth, forbidSystemAdmin, (req, res) => {
    if (!FLOOR.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden: only floor roles start a changeover.' });
    const b = req.body || {};
    const site = String(b.site || req.user.site || '').trim();
    if (!b.line || !b.from_product || !b.to_product) return bad(res, 'line, from_product and to_product are required.');
    const line = canon(site, String(b.line));
    if (!D().prepare('SELECT 1 FROM master_lines WHERE site_name = ? AND name = ?').get(site, line)) return bad(res, `line '${b.line}' is not a line of ${site}.`);
    if (b.from_product === b.to_product) return bad(res, 'from and to product must differ.');
    for (const p of [b.from_product, b.to_product]) if (!D().prepare('SELECT 1 FROM master_products WHERE active = 1 AND line_name = ? AND name = ?').get(line, p)) return bad(res, `product '${p}' is not a product of ${line}.`);
    if (!visible(req.user, { site, line })) return res.status(403).json({ error: 'Forbidden: that line is outside your assignment.' });
    const open = D().prepare("SELECT co_id FROM changeover_runs WHERE site = ? AND line = ? AND status = 'InProgress'").get(site, line);
    if (open) return res.status(409).json({ error: `Conflict: changeover already open on this line (${open.co_id}).` });
    const coId = 'CO-' + require('crypto').randomUUID().slice(0, 8).toUpperCase();
    const target = targetOf(site, line, b.to_product);
    D().prepare('INSERT INTO changeover_runs (co_id, site, line, from_product, to_product, started_by, started_at, target_min, status) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(coId, site, line, b.from_product, b.to_product, req.user.username, nowIso(), target, 'InProgress');
    for (const s of D().prepare("SELECT sop_id, title, description FROM standard_work_instructions WHERE active = 1 AND lower(process_type) LIKE '%changeover%' AND product = ? AND (line = ? OR line LIKE ? OR ? LIKE line || ' %') ORDER BY step, id").all(b.to_product, line, line + '%', line))
      D().prepare('INSERT INTO changeover_tasks (co_id, sop_id, title, description) VALUES (?,?,?,?)').run(coId, s.sop_id, s.title, s.description);
    ctx.logAudit('changeover_runs', coId, 'START', req.user.username, null, { line, from: b.from_product, to: b.to_product });
    res.status(201).json(present(find(coId)));
  });
  app.post('/api/changeover/:id/end', requireAuth, forbidSystemAdmin, (req, res) => {
    if (!FLOOR.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden: only floor roles end a changeover.' });
    const row = find(req.params.id); if (!row) return res.status(404).json({ error: 'Changeover not found.' });
    if (row.status !== 'InProgress') return res.status(409).json({ error: `Conflict: changeover ${row.co_id} is not in progress.` });
    const b = req.body || {};
    const i = Number(b.internal_min), e = Number(b.external_min);
    if (b.internal_min === undefined || b.external_min === undefined || !Number.isFinite(i) || !Number.isFinite(e) || i < 0 || e < 0) return bad(res, 'internal_min and external_min are required numbers of minutes, zero or more.');
    const end = Date.now();
    const dur = r2((end - Date.parse(row.started_at)) / 60000);
    if (Math.abs(i + e - dur) >= 0.5) return bad(res, `internal + external must add up to the changeover duration ${Math.round(dur)} min.`);
    D().prepare("UPDATE changeover_runs SET ended_by = ?, ended_at = ?, duration_min = ?, internal_min = ?, external_min = ?, status = 'Completed' WHERE id = ?").run(req.user.username, new Date(end).toISOString(), dur, i, e, row.id);
    ctx.logAudit('changeover_runs', row.co_id, 'END', req.user.username, null, { duration_min: dur, internal_min: i, external_min: e, status: 'Completed' });
    res.json(present(find(row.co_id)));
  });
  // v2.6.47 (ruling 13): the first-piece note, approve and reject routes are removed (404)
  app.post('/api/changeover/:id/tasks/:tid/done', requireAuth, forbidSystemAdmin, (req, res) => {
    if (!['Machine Operator', 'Maintenance Technician', 'Supervisor'].includes(req.user.role)) return res.status(403).json({ error: 'Forbidden.' });
    const row = find(req.params.id); if (!row) return res.status(404).json({ error: 'Changeover not found.' });
    const r = D().prepare('UPDATE changeover_tasks SET done_by = ?, done_at = ? WHERE id = ? AND co_id = ? AND done_at IS NULL').run(req.user.username, nowIso(), req.params.tid, row.co_id);
    if (!r.changes) return res.status(409).json({ error: 'Conflict: task not found or already done.' });
    res.json(present(find(row.co_id)));
  });
  // v2.6.71 (CV-04, test 1396 step 8800): the open changeover tasks waiting for me (same items as GET /api/action-queue kind 'smed'),
  // light enough for the Priority Action Queue poll of the floor roles
  app.get('/api/changeover/queue', requireAuth, (req, res) => res.json({ items: queueItems(req.user) }));
  app.get('/api/changeover', requireAuth, (req, res) => {
    let l = D().prepare('SELECT * FROM changeover_runs ORDER BY id').all().filter(r => ADMIN.includes(req.user.role) || visible(req.user, r));
    if (req.query.line) l = l.filter(r => r.line === canon(r.site, String(req.query.line)));
    if (req.query.open) l = l.filter(r => OPEN.includes(r.status));
    res.json(l.map(present));
  });
  app.get('/api/changeover/report', requireAuth, (req, res) => {
    const l = D().prepare("SELECT * FROM changeover_runs WHERE duration_min IS NOT NULL ORDER BY id").all().filter(r => ADMIN.includes(req.user.role) || visible(req.user, r))
      .filter(r => !req.query.line || r.line === canon(r.site, String(req.query.line)));
    const byLine = {};
    for (const r of l) {
      const k = `${r.site}|${r.line}`; const g = byLine[k] || (byLine[k] = { site: r.site, line: r.line, changeovers: 0, total_min: 0, comparable: 0, over_target: 0 });
      g.changeovers++; g.total_min += r.duration_min; if (r.target_min) { g.comparable++; if (r.duration_min > r.target_min) g.over_target++; }
    }
    const lines = Object.values(byLine).map(g => ({ ...g, total_min: r2(g.total_min), average_min: r2(g.total_min / g.changeovers), over_target_pct: g.comparable ? r2(g.over_target / g.comparable * 100) : null }));
    res.json({ rows: l.map(r => ({ ...present(r), summary: `${r.from_product} -> ${r.to_product}`, target_text: r.target_min ? `${r.target_min} min` : 'not defined' })), lines });
  });
  app.put('/api/config/ms/smed-target', requireAuth, (req, res) => {
    if (!ADMIN.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden: only the admin sets the SMED target (master data).' });
    const b = req.body || {};
    const site = String(b.site || ''); const line = canon(site, String(b.line || ''));
    const m = Number(b.minutes);
    if (!b.product || !Number.isFinite(m) || m <= 0 || m > 1440) return bad(res, 'product and minutes (1 to 1440) are required.');
    const row = D().prepare('SELECT id, smed_target_min FROM master_products WHERE active = 1 AND line_name = ? AND name = ?').all(line, String(b.product));
    if (!row.length) return bad(res, 'product not found on that line.');
    D().prepare('UPDATE master_products SET smed_target_min = ? WHERE active = 1 AND line_name = ? AND name = ?').run(m, line, String(b.product));
    ctx.logAudit('master_products', `${line}/${b.product}`, 'SMED_TARGET', req.user.username, { minutes: row[0].smed_target_min }, { minutes: m });
    res.json({ success: true, line, product: b.product, minutes: m });
  });
  app.get('/api/config/ms/smed-targets', requireAuth, (req, res) => {
    res.json(D().prepare('SELECT line_name AS line, name AS product, smed_target_min AS minutes FROM master_products WHERE active = 1 ORDER BY line_name, name').all());
  });
}
module.exports = { register, guard, queueItems };
