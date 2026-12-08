// Moved from client/src/MsPanels.tsx (QLean v2.6.72) when the client was split into feature modules.
import { useCallback, useEffect, useState } from 'react';
import BusyButton from '@shared/BusyButton';
import { useDataTick } from '@shared/netHealth';
import { type AF, API, card, errText, inp, jsonInit, td, th } from '@shared/panelKit';
const CO_STATUS_LABEL: Record<string, string> = { InProgress: 'In progress', Completed: 'Completed' }; // v2.6.65 (G2-3)

export function ChangeoverPanel({ authFetch, role }: { authFetch: AF; role: string }) {
  const [rows, setRows] = useState<any[]>([]);
  const [rep, setRep] = useState<any>(null);
  const [f, setF] = useState<any>({ site: '', line: '', from_product: '', to_product: '' });
  const [ends, setEnds] = useState<any>({});
  const [msg, setMsg] = useState('');
  // QN-P1-178: start/end form and end buttons only for the operator and the supervisor; the technician still marks tasks done
  const floor = ['Machine Operator', 'Supervisor'].includes(role);
  const taskWorker = floor || role === 'Maintenance Technician';
  const load = useCallback(async () => {
    const r = await authFetch(`${API}/changeover?open=1`); setRows(r.ok ? await r.json() : []);
    const p = await authFetch(`${API}/changeover/report`); setRep(p.ok ? await p.json() : null);
  }, [authFetch]);
  const tick = useDataTick(); // v2.6.26: refresh with the main poll
  useEffect(() => { load().catch(() => {}); }, [load, tick]);
  const post = async (url: string, body: any, ok: string) => {
    setMsg(''); const r = await authFetch(`${API}${url}`, jsonInit('POST', body));
    if (!r.ok) setMsg(await errText(r)); else { setMsg(ok); await load(); }
  };
  return (
    <div className="card" style={card} data-testid="changeover-panel">
      <h3 style={{ marginTop: 0 }}>Changeover (start and end)</h3>
      {floor && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input aria-label="Plant" style={inp} placeholder="Plant" value={f.site} onChange={e => setF({ ...f, site: e.target.value })} />
          <input aria-label="Line" style={inp} placeholder="Line" value={f.line} onChange={e => setF({ ...f, line: e.target.value })} />
          <input aria-label="From product" style={inp} placeholder="From product" value={f.from_product} onChange={e => setF({ ...f, from_product: e.target.value })} />
          <input aria-label="To product" style={inp} placeholder="To product" value={f.to_product} onChange={e => setF({ ...f, to_product: e.target.value })} />
          <BusyButton type="button" className="btn btn-primary" data-testid="co-start" style={{ padding: '6px 14px', fontSize: 13 }} onClick={() => post('/changeover/start', f, 'Changeover started.')}>Start changeover</BusyButton>{/* v2.6.63 (v2.6.59 queue): app button style, was a native unstyled button */}
        </div>
      )}
      {msg && <div data-testid="changeover-msg" style={{ marginTop: 8, fontSize: 13 }}>{msg}</div>}
      {rows.map(r => (
        <div key={r.co_id} style={{ marginTop: 12, padding: 10, border: '1px solid #334155', borderRadius: 8 }}>
          {/* v2.6.65 (validator v2.6.64 G2-3): the words are their own text pieces with Arabic keys ('to', the status label) and the raw
              status code is shown as a label (InProgress -> In progress) */}
          <b>{r.line}</b>: {r.from_product} <span>to</span> {r.to_product} - <span data-testid="co-status">{CO_STATUS_LABEL[r.status] || r.status}</span>{r.smed_comparison ? ` - ${r.smed_comparison}` : ''}
          {r.tasks.map((t: any) => (
            <div key={t.id} style={{ fontSize: 13, marginTop: 4 }}>
              <span data-testid="co-task-state">{t.done_at ? 'Done' : 'Open'}</span>: {t.title}
              {!t.done_at && taskWorker && <BusyButton type="button" className="btn btn-outline" style={{ marginInlineStart: 8, padding: '2px 10px', fontSize: 12 }} data-testid="co-task-done" onClick={() => post(`/changeover/${r.co_id}/tasks/${t.id}/done`, {}, 'Task done.')}>Done</BusyButton>}
            </div>
          ))}
          {r.status === 'InProgress' && floor && (
            <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
              <input aria-label="Internal minutes" style={{ ...inp, width: 110 }} type="number" min={0} step="any" placeholder="Internal min" value={ends[r.co_id]?.i || ''} onChange={e => setEnds({ ...ends, [r.co_id]: { ...ends[r.co_id], i: e.target.value } })} />
              <input aria-label="External minutes" style={{ ...inp, width: 110 }} type="number" min={0} step="any" placeholder="External min" value={ends[r.co_id]?.e || ''} onChange={e => setEnds({ ...ends, [r.co_id]: { ...ends[r.co_id], e: e.target.value } })} />
              <BusyButton type="button" className="btn btn-primary" data-testid="co-end" style={{ padding: '6px 14px', fontSize: 13 }} onClick={() => post(`/changeover/${r.co_id}/end`, { internal_min: Number(ends[r.co_id]?.i), external_min: Number(ends[r.co_id]?.e) }, 'Changeover ended.')}>End changeover</BusyButton>
            </div>
          )}
          {/* v2.6.47 (ruling 13): no first-piece approval; an ended changeover is Completed and production goes on at once */}
        </div>
      ))}
      {rep && rep.lines.length > 0 && (
        <table style={{ marginTop: 12, width: '100%', fontSize: 13 }}><thead><tr><th style={th}>Line</th><th style={th}>Changeovers</th><th style={th}>Average min</th><th style={th}>Over target</th></tr></thead>
          <tbody>{rep.lines.map((l: any) => <tr key={l.site + l.line}><td style={td}>{l.line}</td><td style={td}>{l.changeovers}</td><td style={td}>{l.average_min}</td><td style={td}>{l.over_target} of {l.comparable}</td></tr>)}</tbody></table>
      )}
    </div>
  );
}

export function SmedTargetAdmin({ authFetch }: { authFetch: AF }) {
  const [rows, setRows] = useState<any[]>([]);
  const [site, setSite] = useState('');
  const [val, setVal] = useState<any>({});
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => { const r = await authFetch(`${API}/config/ms/smed-targets`); setRows(r.ok ? await r.json() : []); }, [authFetch]);
  useEffect(() => { load(); }, [load]);
  const save = async (x: any) => {
    const r = await authFetch(`${API}/config/ms/smed-target`, jsonInit('PUT', { site, line: x.line, product: x.product, minutes: Number(val[x.line + x.product]) }));
    setMsg(r.ok ? 'SMED target saved.' : await errText(r)); if (r.ok) await load();
  };
  return (
    <div className="card" style={card} data-testid="smed-target-admin">
      <h3 style={{ marginTop: 0 }}>SMED target per product (master data)</h3>
      <input aria-label="Plant" style={inp} placeholder="Plant" value={site} onChange={e => setSite(e.target.value)} />
      {msg && <div style={{ marginTop: 8, fontSize: 13 }}>{msg}</div>}
      <table style={{ marginTop: 8, fontSize: 13 }}><tbody>{rows.map(x => (
        <tr key={x.line + x.product}><td style={td}>{x.line}</td><td style={td}>{x.product}</td>
          <td style={td}><input aria-label={`Target ${x.product}`} style={{ ...inp, width: 90 }} type="number" placeholder={x.minutes ? String(x.minutes) : 'not defined'} value={val[x.line + x.product] || ''} onChange={e => setVal({ ...val, [x.line + x.product]: e.target.value })} /></td>
          <td style={td}><BusyButton type="button" disabled={!site || !val[x.line + x.product]} onClick={() => save(x)}>Save</BusyButton></td></tr>))}</tbody></table>
    </div>
  );
}
