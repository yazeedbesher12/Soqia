import { useRef, useState } from 'react';
import Papa from 'papaparse';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronLeft, FileDown, FlaskConical, Info, Trash2, Upload as UploadIcon, Columns3 } from 'lucide-react';
import { useStore } from '../state/store';
import { useAnalysis } from '../state/useAnalysis';
import { PageHead, QualityBadge } from '../ui/common';
import { downloadText, n } from '../ui/format';
import { SCHEMAS, autoMap, missingRequired, templateCsv, type FileSchema } from '../engine/ingest/schema';
import { parsedFromRows } from '../engine/ingest/assemble';
import { readAnyFile } from '../data/readFile';
import { generateDemo } from '../data/demo';
import type { QualityIssue } from '../engine/types';
import type { RawRow } from '../engine/ingest/normalize';
import type { LngLat } from '../engine/types';
import { GRADE_LABEL } from '../engine/ingest/quality';

interface Pending {
  fileName: string;
  rows: RawRow[];
  headers: string[];
  geometries?: LngLat[][][];
  mapping: Record<string, string | null>;
}

export function UploadPage() {
  const loadDemo = useStore((s) => s.loadDemo);
  const source = useStore((s) => s.source);
  const go = useStore((s) => s.go);
  const a = useAnalysis();

  return (
    <>
      <PageHead title="رفع البيانات وفحصها" sub="الملفات بتنقرا على هذا الجهاز بس، وما بتنبعث لأي مكان. بتقدر ترفع CSV أو Excel، والحارات كـ GeoJSON.">
        <DemoDownloads />
        <button className="btn primary" onClick={() => loadDemo()}><FlaskConical size={16} /> استخدم البيانات التجريبية</button>
      </PageHead>

      {a && (
        <div className="panel" style={{ marginBottom: 16 }}>
          <div className="panel-head">
            <div>
              <h2>ملخص الفحص{source === 'demo' ? ' (بيانات تجريبية)' : ''}</h2>
              <p className="muted" style={{ marginTop: 2 }}>{a.quality.summary.join('، ')}.</p>
            </div>
            <div className="actions">
              <QualityBadge grade={a.quality.overall} />
              <button className="btn primary" onClick={() => go('schedule')}>افتح الجدول المقترح <ChevronLeft size={16} /></button>
            </div>
          </div>
          <div className="row" style={{ alignItems: 'stretch', gap: 0 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              {a.quality.issues.length === 0 && <div className="hint" style={{ padding: 16 }}>ما لقينا مشاكل بالبيانات.</div>}
              {a.quality.issues.map((i) => <IssueRow key={i.id} issue={i} />)}
            </div>
            <div style={{ width: 300, borderInlineStart: '1px solid var(--line-2)' }}>
              <table className="grid">
                <thead><tr><th>الحارة</th><th>جودة البيانات</th></tr></thead>
                <tbody>
                  {a.ds.neighborhoods.map((x) => {
                    const g = a.quality.grades.get(x.id)!;
                    return (
                      <tr key={x.id} title={g.notes.join('، ')}>
                        <td>{x.name}</td>
                        <td><span className={`q-dot q-${g.grade}`} /> {GRADE_LABEL[g.grade]}{g.notes.length ? <div className="hint">{g.notes[0]}</div> : null}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <div className="upload-grid">
        {SCHEMAS.map((s) => <DropZone key={s.key} schema={s} />)}
      </div>
    </>
  );
}

function IssueRow({ issue }: { issue: QualityIssue }) {
  const [open, setOpen] = useState(false);
  const Icon = issue.severity === 'error' ? AlertCircle : issue.severity === 'warning' ? AlertCircle : Info;
  const color = issue.severity === 'error' ? 'var(--alert)' : issue.severity === 'warning' ? 'var(--warn)' : 'var(--blue-600)';
  const cols = issue.records.length ? Object.keys(issue.records[0]) : [];
  return (
    <div className="issue">
      <button onClick={() => setOpen(!open)} aria-expanded={open} disabled={!issue.records.length}>
        <Icon size={16} color={color} style={{ marginTop: 3, flex: 'none' }} />
        <span style={{ flex: 1 }}>{issue.title}</span>
        {issue.records.length > 0 && (open ? <ChevronDown size={16} /> : <ChevronLeft size={16} />)}
      </button>
      {open && (
        <div className="recs">
          <table className="grid" style={{ border: '1px solid var(--line-2)' }}>
            <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>{issue.records.map((r, k) => <tr key={k}>{cols.map((c) => <td key={c}>{r[c] == null || r[c] === '' ? <span className="hint">فاضي</span> : String(r[c])}</td>)}</tr>)}</tbody>
          </table>
          {issue.count > issue.records.length && <div className="hint" style={{ marginTop: 4 }}>عرض {issue.records.length} من {n(issue.count)}.</div>}
          <div className="hint" style={{ marginTop: 4 }}>السجلات ما انحذفت. انعلّمت وبتظهر جنب أي رقم مبني عليها.</div>
        </div>
      )}
    </div>
  );
}

function DropZone({ schema }: { schema: FileSchema }) {
  const fileState = useStore((s) => s.fileStates[schema.key]);
  const source = useStore((s) => s.source);
  const setFile = useStore((s) => s.setFile);
  const removeFile = useStore((s) => s.removeFile);
  const memory = useStore((s) => s.mappingMemory);
  const remember = useStore((s) => s.rememberMapping);
  const parsed = useStore((s) => s.parsedFiles.find((f) => f.key === schema.key));
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const signature = (headers: string[]) => `${schema.key}:${[...headers].sort().join('|')}`;

  async function handle(file: File) {
    setBusy(true);
    setError(null);
    setPending(null);
    const r = await readAnyFile(file, schema.key);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    const remembered = memory[signature(r.headers)];
    const mapping = remembered ?? autoMap(schema, r.headers);
    const p: Pending = { fileName: file.name, rows: r.rows, headers: r.headers, geometries: r.geometries, mapping };
    if (missingRequired(schema, mapping).length) { setPending(p); return; }
    commit(p);
  }

  function commit(p: Pending) {
    const pf = parsedFromRows(schema.key, p.fileName, p.rows, p.geometries);
    pf.mapping = p.mapping;
    remember(signature(p.headers), p.mapping);
    setFile(pf);
    setPending(null);
  }

  function template() {
    if (schema.key === 'neighborhoods') {
      downloadText('neighborhoods_template.csv', templateCsv(schema));
    } else downloadText(`${schema.fileName.replace('.csv', '')}_template.csv`, templateCsv(schema));
  }

  const ok = fileState && !fileState.fatal;
  const fatal = error ?? fileState?.fatal ?? null;
  const fromDemo = source === 'demo';

  return (
    <div
      className={`drop${over ? ' over' : ''}${ok ? ' ok' : ''}${fatal ? ' err' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) handle(f); }}
    >
      <div className="drop-title">
        <h3>{schema.title}</h3>
        {schema.required ? <span className="tag blue">لازم</span> : <span className="tag">اختياري</span>}
      </div>
      <p className="hint">{schema.description}</p>

      {ok && (
        <div className="callout good" style={{ padding: '6px 10px' }}>
          <CheckCircle2 size={15} />
          <span style={{ flex: 1 }}>{fileState.fileName}{fromDemo ? ' (تجريبي)' : ''}: {n(fileState.recordCount)} سجل{fileState.issues.length ? `، ${fileState.issues.length} ملاحظة` : ''}</span>
        </div>
      )}
      {fatal && <div className="callout alert" style={{ padding: '6px 10px' }}><AlertCircle size={15} /><span>{fatal}</span></div>}

      {pending && <MappingForm schema={schema} pending={pending} onCancel={() => setPending(null)} onConfirm={commit} />}

      <div className="actions">
        <button className="btn sm" onClick={() => input.current?.click()} disabled={busy}><UploadIcon size={14} /> {busy ? 'جاري القراءة…' : ok ? 'استبدال الملف' : 'اختيار ملف'}</button>
        <button className="btn sm ghost" onClick={template}><FileDown size={14} /> القالب</button>
        {ok && !fromDemo && parsed && (
          <button className="btn sm ghost" onClick={() => setPending({ fileName: parsed.fileName, rows: parsed.rows, headers: parsed.headers, geometries: parsed.geometries, mapping: parsed.mapping })}><Columns3 size={14} /> الأعمدة</button>
        )}
        {ok && !fromDemo && <button className="btn sm ghost danger" onClick={() => removeFile(schema.key)} aria-label="إزالة الملف"><Trash2 size={14} /></button>}
        <span className="hint" style={{ marginInlineStart: 'auto' }}>أو اسحب الملف لهون</span>
      </div>
      <input ref={input} type="file" accept={schema.accepts} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) handle(f); e.target.value = ''; }} />
    </div>
  );
}

function MappingForm({ schema, pending, onCancel, onConfirm }: { schema: FileSchema; pending: Pending; onCancel(): void; onConfirm(p: Pending): void }) {
  const [mapping, setMapping] = useState(pending.mapping);
  const missing = missingRequired(schema, mapping);
  const first = pending.rows[0] ?? {};
  return (
    <div style={{ border: '1px solid var(--blue-200)', borderRadius: 'var(--r-sm)', background: 'var(--blue-50)', padding: 10 }}>
      <div style={{ fontWeight: 500, marginBottom: 6, fontSize: 13.5 }}>طابق أعمدة «{pending.fileName}»</div>
      {Object.values(pending.mapping).every((v) => !v) ? (
        <div className="callout alert" style={{ padding: '6px 10px', marginBottom: 8 }}>
          <AlertCircle size={15} />
          <span>ما لقينا ولا عمود من أعمدة {schema.title} بهالملف (الأعمدة فيه: {pending.headers.slice(0, 5).join('، ')}). تأكد إنك اخترت الملف الصح، أو نزّل القالب وقارن.</span>
        </div>
      ) : (
        <div className="hint" style={{ marginBottom: 8 }}>أسماء الأعمدة بالملف مختلفة عن القالب. اختار لكل حقل العمود المقابل، وسُقيا بيتذكر المطابقة للمرة الجاي.</div>
      )}
      <div style={{ display: 'grid', gap: 6 }}>
        {schema.fields.map((f) => {
          const col = mapping[f.key];
          return (
            <div key={f.key} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <span>{f.label}{f.required && <span style={{ color: 'var(--alert)' }}> *</span>}</span>
              <select className="input" style={{ height: 30 }} value={col ?? ''} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value || null })} title={col ? `مثال: ${String(first[col] ?? '')}` : ''}>
                <option value="">غير موجود</option>
                {pending.headers.map((h) => <option key={h} value={h}>{h}</option>)}
              </select>
            </div>
          );
        })}
      </div>
      {missing.length > 0 && <div className="hint" style={{ color: 'var(--alert)', marginTop: 6 }}>لسا ناقص: {missing.map((m) => m.label).join('، ')}</div>}
      <div className="actions" style={{ marginTop: 8 }}>
        <button className="btn sm primary" disabled={missing.length > 0} onClick={() => onConfirm({ ...pending, mapping })}>اعتمد المطابقة</button>
        <button className="btn sm ghost" onClick={onCancel}>إلغاء</button>
      </div>
    </div>
  );
}

function DemoDownloads() {
  const [open, setOpen] = useState(false);
  function dl(which: string) {
    const d = generateDemo();
    if (which === 'geo') downloadText('neighborhoods.geojson', JSON.stringify(d.neighborhoodsGeo, null, 1), 'application/geo+json');
    else {
      const map: Record<string, Record<string, string | number>[]> = { big_consumers: d.bigConsumers, pumping: d.pumping, billing: d.billing, complaints: d.complaints, past_schedule: d.pastSchedule };
      downloadText(`${which}.csv`, Papa.unparse(map[which]));
    }
  }
  return (
    <div style={{ position: 'relative' }}>
      <button className="btn" onClick={() => setOpen(!open)} aria-expanded={open}><FileDown size={16} /> ملفات تجريبية للتجربة</button>
      {open && (
        <div className="panel" style={{ position: 'absolute', insetInlineEnd: 0, top: 40, zIndex: 30, width: 260, boxShadow: '0 6px 20px rgba(0,0,0,.1)' }}>
          <div className="panel-body" style={{ display: 'grid', gap: 4 }}>
            <span className="hint">نزّلهم وارفعهم لتجرّب مسار الرفع:</span>
            {[['geo', 'neighborhoods.geojson'], ['big_consumers', 'big_consumers.csv'], ['pumping', 'pumping.csv'], ['billing', 'billing.csv'], ['complaints', 'complaints.csv'], ['past_schedule', 'past_schedule.csv']].map(([k, label]) => (
              <button key={k} className="btn sm ghost" style={{ justifyContent: 'flex-start' }} onClick={() => dl(k)}>{label}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
