import { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Download, Droplets, Gauge, Hospital, Link2, MessageSquareWarning, Moon, Pencil, Printer, RotateCcw, Timer, Trash2, Undo2, X,
} from 'lucide-react';
import { useStore, type ApprovedVersion } from '../state/store';
import { useAnalysis, useLatestApproval, useWorkingSessions } from '../state/useAnalysis';
import { Gantt } from '../ui/Gantt';
import { NoData, PageHead } from '../ui/common';
import { equityMetrics, scheduleLpcd, scheduleRows } from '../engine/equity';
import { checkSchedule, valveInstructions } from '../engine/scheduler';
import { describeChanges, manualNote } from '../engine/diff';
import { DAYS_AR, hh, weekHourLabel, weekRangeLabel, addDays, dateLabel } from '../engine/time';
import { priorityFormulaText } from '../engine/priority';
import type { Reason, Session } from '../engine/types';
import { downloadText, n, nowStamp } from '../ui/format';
import type { Analysis } from '../engine/analyze';

const REASON_ICON: Record<Reason['kind'], typeof Droplets> = {
  share: Droplets, compensation: RotateCcw, night: Moon, gentle: Gauge, fill: Timer, critical: Hospital,
  grouped: Link2, complaints: MessageSquareWarning, manual: Pencil, limit: AlertTriangle,
};

export function SchedulePage() {
  const a = useAnalysis();
  if (!a) return <NoData what="الجدول المقترح" />;
  return <ScheduleView a={a} />;
}

function ScheduleView({ a }: { a: Analysis }) {
  const settings = useStore((s) => s.settings);
  const draft = useStore((s) => s.draft);
  const setDraft = useStore((s) => s.setDraft);
  const approve = useStore((s) => s.approve);
  const approvals = useStore((s) => s.approvals);
  const committed = useWorkingSessions(a);
  const approved = useLatestApproval();
  const [live, setLive] = useState<Session[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<'grid' | 'valves'>('grid');
  const [flash, setFlash] = useState<string | null>(null);
  const sessions = live ?? committed;

  const order = useMemo(() => {
    const p = new Map(a.schedule.priorities.map((x) => [x.unitId, x.total]));
    return [...a.units].sort((x, y) => (p.get(y.id) ?? 0) - (p.get(x.id) ?? 0));
  }, [a]);
  const proposedById = useMemo(() => new Map(a.schedule.sessions.map((s) => [s.id, s])), [a]);

  const current = useMemo(() => equityMetrics(scheduleRows(a.units, sessions, settings), settings), [a, sessions, settings]);
  const lpcd = useMemo(() => new Map(a.units.map((u) => [u.id, scheduleLpcd(u, sessions, settings)])), [a, sessions, settings]);
  const warnings = useMemo(() => checkSchedule(a.units, sessions, settings, a.supply.m3, (u) => lpcd.get(u.id) ?? 0), [a, sessions, settings, lpcd]);
  const changes = useMemo(() => describeChanges(a.units, a.schedule.sessions, sessions), [a, sessions]);
  const used = sessions.reduce((t, s) => t + (s.end - s.start) * s.flowM3h, 0);

  const onChange = useCallback((next: Session[], commit: boolean) => {
    if (commit) {
      setLive(null);
      setDraft(next);
    } else setLive(next);
  }, [setDraft]);

  function doApprove() {
    const v: ApprovedVersion = {
      id: `v${approvals.length + 1}`,
      approvedAt: new Date().toISOString(),
      weekStart: settings.weekStart,
      sessions,
      changes,
      gapBefore: a.before.gap,
      gapProposed: a.proposed.gap,
      gapApproved: current.gap,
      cvApproved: current.cv,
      note: '',
    };
    approve(v);
    setFlash(`انعتمد جدول الأسبوع ${weekRangeLabel(settings.weekStart)} (النسخة ${approvals.length + 1})${changes.length ? `، مع ${changes.length} تعديل عن المقترح` : ''}.`);
  }

  function exportCsv() {
    const unit = new Map(a.units.map((u) => [u.id, u]));
    const head = ['الحارة', 'المحبس', 'اليوم', 'التاريخ', 'من', 'إلى', 'المدة (ساعة)', 'ساعات امتلاء الشبكة (تقدير)', 'الكمية المقدرة (م³)', 'الأسباب'];
    const rows = [...sessions].sort((x, y) => x.start - y.start).map((s) => {
      const u = unit.get(s.unitId)!;
      const d = Math.floor(s.start / 24);
      const note = manualNote(proposedById.get(s.id), s);
      return [u.name, u.valveId, DAYS_AR[d], addDays(settings.weekStart, d), hh(s.start), hh(s.end), s.end - s.start, s.fillHours.toFixed(1), Math.round((s.end - s.start) * s.flowM3h), [...s.reasons.map((r) => r.text), note].filter(Boolean).join(' | ')];
    });
    const esc = (v: unknown) => `"${String(v).replace(/"/g, '""')}"`;
    downloadText(`soqia-schedule-${settings.weekStart}.csv`, [head, ...rows].map((r) => r.map(esc).join(',')).join('\n'));
  }

  const isDraft = draft != null;
  const approvedNow = approved && JSON.stringify(approved.sessions.map((s) => [s.id, s.start, s.end])) === JSON.stringify(sessions.map((s) => [s.id, s.start, s.end]));

  return (
    <>
      <div className="screen-only">
        <PageHead
          title={`جدول الأسبوع ${weekRangeLabel(settings.weekStart)} — ${settings.zoneName}`}
          sub={
            <>
              {sessions.length} دور لـ {a.units.length} وحدات توزيع. المتوفر {n(a.supply.m3)} م³ والاحتياج {n(a.schedule.totalWeeklyNeedM3)} م³
              {approvedNow ? <span className="tag good" style={{ marginInlineStart: 8 }}><CheckCircle2 size={12} /> معتمد</span> : isDraft ? <span className="tag blue" style={{ marginInlineStart: 8 }}>معدّل، لسا مش معتمد</span> : null}
            </>
          }
        >
          <div className="seg" role="group" aria-label="طريقة العرض">
            <button aria-pressed={view === 'grid'} onClick={() => setView('grid')}>الجدول</button>
            <button aria-pressed={view === 'valves'} onClick={() => setView('valves')}>تعليمات المحابس</button>
          </div>
          {isDraft && <button className="btn" onClick={() => { setDraft(null); setSelectedId(null); }}><Undo2 size={16} /> رجوع للمقترح</button>}
          <button className="btn" onClick={exportCsv}><Download size={16} /> تصدير CSV</button>
          <button className="btn" onClick={() => window.print()}><Printer size={16} /> طباعة / PDF</button>
          <button className="btn primary" onClick={doApprove} disabled={warnings.some((w) => w.level === 'error')}><CheckCircle2 size={16} /> اعتماد الجدول</button>
        </PageHead>

        {flash && (
          <div className="callout good" style={{ marginBottom: 12 }}>
            <CheckCircle2 size={16} />
            <span style={{ flex: 1 }}>{flash} النسخة محفوظة على هذا الجهاز، وبتقدر تطبعها أو تصدّرها.</span>
            <button className="btn ghost sm" onClick={() => setFlash(null)} aria-label="إغلاق"><X size={14} /></button>
          </div>
        )}

        <FairnessStrip a={a} current={current} used={used} />

        {warnings.length > 0 && (
          <div className="warnings" style={{ margin: '12px 0' }}>
            {warnings.map((w, i) => (
              <div key={i} className={`callout ${w.level === 'error' ? 'alert' : 'warn'}`}><AlertTriangle size={16} /> {w.text}</div>
            ))}
          </div>
        )}

        <div className="panel" style={{ marginTop: 12 }}>
          <div className="panel-head">
            <h2>{view === 'grid' ? 'الأدوار حسب الحارة' : 'تعليمات المحابس بالترتيب الزمني'}</h2>
            {view === 'grid' ? (
              <div className="legend">
                <span><span className="sw" style={{ background: 'var(--blue-900)' }} />حارة مرتفعة</span>
                <span><span className="sw" style={{ background: 'var(--blue-700)' }} />حارة منخفضة</span>
                <span><span className="sw" style={{ background: 'var(--blue-500)' }} />دور مضاف يدوياً</span>
                <span><span className="sw" style={{ background: 'repeating-linear-gradient(-45deg,#6fa3c1 0 3px,#2f6f93 3px 6px)' }} />امتلاء الشبكة</span>
                <span><span className="sw" style={{ background: 'rgba(10,58,87,.08)', border: '1px solid var(--line)' }} />ساعات الطلب المنخفض</span>
              </div>
            ) : <span className="hint">الوقت المكتوب هو وقت فتح أو تسكير المحبس، والمي بتوصل بعد ساعات الامتلاء</span>}
          </div>
          {view === 'grid' ? (
            <>
              <div className="gantt-scroll">
                <Gantt
                  units={order}
                  sessions={sessions}
                  settings={settings}
                  lpcd={lpcd}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  onChange={onChange}
                  renderPopover={(s) => (
                    <SessionCard
                      a={a}
                      s={s}
                      note={manualNote(proposedById.get(s.id), s)}
                      onClose={() => setSelectedId(null)}
                      onDelete={() => { onChange(sessions.filter((x) => x.id !== s.id), true); setSelectedId(null); }}
                      onResize={(dh) => {
                        const next = sessions.map((x) => (x.id === s.id ? { ...x, end: Math.min(168, Math.max(x.start + 1, x.end + dh)) } : x));
                        onChange(next, true);
                      }}
                    />
                  )}
                />
              </div>
              <div className="hint" style={{ padding: '8px 16px', borderTop: '1px solid var(--line-2)' }}>
                اكبس على أي دور لتشوف أسبابه. اسحبه لتنقله، واسحب طرفه لتطوّله أو تقصّره، ودبل كليك على مكان فاضي لإضافة دور. بالكيبورد: الأسهم للنقل، Shift مع الأسهم للمدة، Delete للحذف.
              </div>
            </>
          ) : (
            <ValveList a={a} sessions={sessions} />
          )}
        </div>

        <div className="two" style={{ marginTop: 16 }}>
          <PriorityTable a={a} lpcd={lpcd} />
          <Versions />
        </div>
      </div>
      <PrintSchedule a={a} sessions={approvedNow || !approved ? sessions : approved.sessions} approved={approved} />
    </>
  );
}

function FairnessStrip({ a, current, used }: { a: Analysis; current: ReturnType<typeof equityMetrics>; used: number }) {
  const s = useStore((x) => x.settings);
  const changed = Math.abs(current.gap - a.proposed.gap) > 0.05;
  const better = current.gap < a.proposed.gap;
  return (
    <div className="kpis">
      <div className="kpi" style={{ gridColumn: 'span 2' }}>
        <div className="label">الفجوة بين أعلى وأقل حارة (لتر/فرد/يوم)</div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 18 }}>
          <div>
            <div className="value">{n(a.proposed.gap, 1)}</div>
            <div className="delta">المقترح، قبل التعديل</div>
          </div>
          <div>
            <div className="value" style={{ color: changed ? (better ? 'var(--good)' : 'var(--alert)') : undefined }}>{n(current.gap, 1)}</div>
            <div className={`delta ${changed ? (better ? 'good' : 'bad') : ''}`}>{changed ? `بعد تعديلك (${better ? '−' : '+'}${n(Math.abs(current.gap - a.proposed.gap), 1)})` : 'بعد تعديلك'}</div>
          </div>
          <div style={{ color: 'var(--ink-3)', fontSize: 12.5 }}>الجدول الفعلي السابق: {n(a.before.gap, 1)}</div>
        </div>
      </div>
      <div className="kpi">
        <div className="label">أقل حارة</div>
        <div className="value" style={{ fontSize: 20 }}>{n(current.min?.lpcd, 1)}<small>لتر</small></div>
        <div className="delta">{current.min?.name}</div>
      </div>
      <div className="kpi">
        <div className="label">أعلى حارة</div>
        <div className="value" style={{ fontSize: 20 }}>{n(current.max?.lpcd, 1)}<small>لتر</small></div>
        <div className="delta">{current.max?.name}</div>
      </div>
      <div className="kpi">
        <div className="label">معامل الاختلاف</div>
        <div className="value" style={{ fontSize: 20 }}>{n(current.cv, 2)}</div>
        <div className="delta">كان {n(a.before.cv, 2)} بالجدول السابق</div>
      </div>
      <div className="kpi">
        <div className="label">المي المستخدمة بالجدول</div>
        <div className="value" style={{ fontSize: 20 }}>{n(used)}<small>م³</small></div>
        <div className={`delta ${used > a.supply.m3 * 1.02 ? 'bad' : ''}`}>من {n(a.supply.m3)} م³ متوفرة{s.weeklySupplyM3 ? '' : ' (من الضخ)'}</div>
      </div>
    </div>
  );
}

function SessionCard({ a, s, note, onClose, onDelete, onResize }: { a: Analysis; s: Session; note: string | null; onClose(): void; onDelete(): void; onResize(dh: number): void }) {
  const u = a.units.find((x) => x.id === s.unitId)!;
  const hours = s.end - s.start;
  const reasons = note && s.origin !== 'manual' ? [...s.reasons, { kind: 'manual' as const, text: note }] : s.reasons;
  return (
    <div>
      <div className="panel-head" style={{ alignItems: 'flex-start' }}>
        <div>
          <h3>{u.name} <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>{u.valveId}</span></h3>
          <div className="muted tnum" style={{ fontSize: 13 }}>{weekHourLabel(s.start)} إلى {weekHourLabel(s.end)}، {hours} ساعات، حوالي {n(hours * s.flowM3h)} م³</div>
        </div>
        <button className="btn ghost sm" onClick={onClose} aria-label="إغلاق"><X size={15} /></button>
      </div>
      <div className="panel-body">
        <ul className="reasons">
          {reasons.map((r, i) => {
            const Icon = REASON_ICON[r.kind];
            return <li key={i} className={r.kind}><Icon size={15} /><span>{r.text}</span></li>;
          })}
        </ul>
        <div className="est-note">ساعات الامتلاء ومعدل التدفق تقديرات من طول الشبكة وقطرها، بيراجعها مهندس هيدروليكي قبل التشغيل.</div>
        <div className="actions" style={{ marginTop: 12 }}>
          <button className="btn sm" onClick={() => onResize(1)}>تطويل ساعة</button>
          <button className="btn sm" onClick={() => onResize(-1)} disabled={hours <= 1}>تقصير ساعة</button>
          <button className="btn sm danger" onClick={onDelete} style={{ marginInlineStart: 'auto' }}><Trash2 size={14} /> حذف الدور</button>
        </div>
      </div>
    </div>
  );
}

function ValveList({ a, sessions }: { a: Analysis; sessions: Session[] }) {
  const settings = useStore((s) => s.settings);
  const ev = useMemo(() => valveInstructions(a.units, sessions, settings), [a, sessions, settings]);
  const byDay = DAYS_AR.map((d, i) => ({ d, i, items: ev.filter((e) => Math.floor(e.t / 24) === i) }));
  const verb = { open: 'افتح', close: 'سكّر', reduce: 'قلّل' } as const;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))' }}>
      {byDay.map(({ d, i, items }) => (
        <div key={d} style={{ borderInlineStart: '1px solid var(--line-2)', borderBottom: '1px solid var(--line-2)' }}>
          <div style={{ padding: '8px 14px', background: 'var(--sunk)', fontWeight: 500, fontSize: 13.5 }}>{d} {dateLabel(addDays(settings.weekStart, i))}</div>
          {items.length === 0 && <div className="hint" style={{ padding: '8px 14px' }}>ما في تغيير على المحابس</div>}
          {items.map((e, k) => (
            <div key={k} style={{ display: 'grid', gridTemplateColumns: '52px 1fr', gap: 8, padding: '6px 14px', fontSize: 13.5, borderTop: k ? '1px solid var(--line-2)' : 0 }}>
              <span className="tnum" style={{ fontWeight: 600 }}>{hh(e.t)}</span>
              <span>
                <span style={{ color: e.action === 'open' ? 'var(--blue-800)' : e.action === 'reduce' ? 'var(--warn)' : 'var(--ink-2)', fontWeight: 500 }}>{verb[e.action]}</span> {e.valveId.includes(' و') ? 'محابس' : 'محبس'} {e.valveId} ({e.unitName})
                {e.note && <span className="hint">، {e.note}</span>}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function PriorityTable({ a, lpcd }: { a: Analysis; lpcd: Map<string, number> }) {
  const s = useStore((x) => x.settings);
  const rows = [...a.schedule.priorities].sort((x, y) => y.total - x.total);
  const unit = new Map(a.units.map((u) => [u.id, u]));
  const alloc = new Map(a.schedule.allocations.map((x) => [x.unitId, x]));
  const before = new Map(a.before.rows.map((r) => [r.unitId, r]));
  return (
    <div className="panel flush">
      <div className="panel-head">
        <h3>كيف انبنى الجدول</h3>
        <span className="hint">{priorityFormulaText(s)}</span>
      </div>
      <div className="panel-body" style={{ overflowX: 'auto' }}>
        <table className="grid">
          <thead>
            <tr><th>الوحدة</th><th className="n">الأولوية</th><th className="n">أخدت الأسبوع الماضي</th><th className="n">حصة هالأسبوع م³</th><th className="n">لتر/فرد/يوم قبل</th><th className="n">بعد</th></tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.unitId}>
                <td>{unit.get(p.unitId)?.name}</td>
                <td className="n">{n(p.total, 1)}</td>
                <td className="n">{p.receivedShareLastWeek == null ? '—' : `${n(p.receivedShareLastWeek * 100)}%`}</td>
                <td className="n">{n(alloc.get(p.unitId)?.weeklyTargetM3)}</td>
                <td className="n">{n(before.get(p.unitId)?.lpcd, 1)}</td>
                <td className="n" style={{ fontWeight: 600 }}>{n(lpcd.get(p.unitId), 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ padding: '10px 12px' }} className="hint">
          {a.schedule.notes.map((t, i) => <div key={i}>{t}</div>)}
          {a.schedule.criticalReservedM3 > 0 && <div>انحجز {n(a.schedule.criticalReservedM3)} م³ للمستهلكين الحرجين قبل التوزيع.</div>}
          <div>"أخدت الأسبوع الماضي" = اللي وصلها مقاس عند مدخلها ÷ حصتها العادلة من مي ذاك الأسبوع.</div>
        </div>
      </div>
    </div>
  );
}

function Versions() {
  const approvals = useStore((s) => s.approvals);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="panel flush">
      <div className="panel-head"><h3>الجداول المعتمدة</h3><span className="hint">{approvals.length} نسخة</span></div>
      <div className="panel-body">
        {approvals.length === 0 && <div className="hint" style={{ padding: 16 }}>لسا ما في جدول معتمد. بعد ما تراجع المقترح وتعدّل عليه، اكبس «اعتماد الجدول» وبتنحفظ نسخة هون مع تعديلاتك.</div>}
        {approvals.map((v, i) => (
          <div key={v.id} className="issue">
            <button onClick={() => setOpen(open === v.id ? null : v.id)}>
              <CheckCircle2 size={15} color="var(--good)" style={{ marginTop: 3 }} />
              <span style={{ flex: 1 }}>
                <span style={{ fontWeight: 500 }}>النسخة {approvals.length - i}: أسبوع {weekRangeLabel(v.weekStart)}</span>
                <span className="hint" style={{ display: 'block' }}>
                  اعتُمدت {new Date(v.approvedAt).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}، {v.changes.length ? `${v.changes.length} تعديل عن المقترح` : 'بدون تعديل عن المقترح'}، الفجوة {n(v.gapApproved, 1)}
                </span>
              </span>
            </button>
            {open === v.id && (
              <div className="recs">
                {v.changes.length ? <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 13 }}>{v.changes.map((c, k) => <li key={k}>{c}</li>)}</ul> : <span className="hint">اعتُمد كما اقترحه النظام.</span>}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function PrintSchedule({ a, sessions, approved }: { a: Analysis; sessions: Session[]; approved: ApprovedVersion | null }) {
  const s = useStore((x) => x.settings);
  const eq = equityMetrics(scheduleRows(a.units, sessions, s), s);
  const order = [...a.units].sort((x, y) => y.elevationM - x.elevationM);
  return (
    <div className="print-only print-doc">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <h1>جدول توزيع المياه — أسبوع {weekRangeLabel(s.weekStart)} {s.weekStart.slice(0, 4)} — {s.zoneName}</h1>
        <strong>سُقيا</strong>
      </div>
      <div className="meta">
        <span>{s.clientName}</span>
        <span>{approved ? `معتمد بتاريخ ${new Date(approved.approvedAt).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}` : 'مسودة غير معتمدة'}</span>
        <span>طُبع {nowStamp()}</span>
      </div>
      <table>
        <thead>
          <tr>
            <th style={{ width: '15%' }}>الحارة (المحبس)</th>
            {DAYS_AR.map((d, i) => <th key={d}>{d} {addDays(s.weekStart, i).slice(8)}</th>)}
            <th>ساعات/أسبوع</th>
            <th>لتر/فرد/يوم</th>
          </tr>
        </thead>
        <tbody>
          {order.map((u) => {
            const own = sessions.filter((x) => x.unitId === u.id);
            const row = eq.rows.find((r) => r.unitId === u.id);
            return (
              <tr key={u.id}>
                <td>{u.name} <span style={{ whiteSpace: 'nowrap' }}>({u.valveId})</span>{u.isHigh ? '، مرتفعة' : ''}</td>
                {DAYS_AR.map((_, d) => (
                  <td key={d}>{own.filter((x) => Math.floor(x.start / 24) === d).map((x) => <div key={x.id}>{hh(x.start)}–{hh(x.end)}</div>)}</td>
                ))}
                <td>{n(row?.weeklyHours)}</td>
                <td>{n(row?.lpcd, 1)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="meta" style={{ marginTop: 8 }}>
        <span>الفجوة بين أعلى وأقل حارة: {n(eq.gap, 1)} لتر/فرد/يوم (الجدول السابق {n(a.before.gap, 1)})</span>
        <span>معامل الاختلاف: {n(eq.cv, 2)}</span>
        <span>المي المتوفرة: {n(a.supply.m3)} م³/أسبوع</span>
      </div>
      <p style={{ fontSize: 9.5, marginTop: 6 }}>الأوقات هي وقت فتح وتسكير المحبس. المي بتوصل بعد ساعات امتلاء الشبكة (تقدير بيراجعه مهندس هيدروليكي). الحارات المرتفعة دورها بالليل، ومحابس الحارات المنخفضة بتكون مسكّرة أو مقللة خلاله.</p>
      {approved && approved.changes.length > 0 && (
        <p style={{ fontSize: 9.5 }}>تعديلات مدير التوزيع على المقترح: {approved.changes.join('؛ ')}.</p>
      )}
      <div className="sign"><span>مدير التوزيع: ____________________</span><span>التوقيع: ____________</span><span>التاريخ: ____________</span></div>
    </div>
  );
}
