import { useEffect, useState } from 'react';
import { AlertTriangle, CircleCheck, CircleDot, Gauge, Unplug, Zap } from 'lucide-react';
import { useStore } from '../state/store';
import { useAnalysis } from '../state/useAnalysis';
import { NoData, PageHead, QualityBadge } from '../ui/common';
import { ForecastChart, MonthlyPair } from '../ui/charts';
import { ils, n, pct } from '../ui/format';
import { monthLabel } from '../engine/time';
import type { Analysis } from '../engine/analyze';
import type { Alert, AlertKind, AlertStatus } from '../engine/types';

const KIND: Record<AlertKind, { label: string; icon: typeof Zap }> = {
  loss_gap: { label: 'فرق مضخوخ/مفوتر', icon: Unplug },
  sudden_change: { label: 'تغيّر مفاجئ', icon: Zap },
  zero_meter: { label: 'عداد صفر', icon: CircleDot },
  stuck_meter: { label: 'قراءة ثابتة', icon: Gauge },
};
const STATUS: Record<AlertStatus, string> = { new: 'جديد', tracking: 'قيد المتابعة', closed: 'مغلق' };

export function LossPage() {
  const a = useAnalysis();
  if (!a) return <NoData what="الفاقد والتنبيهات" />;
  return <LossView a={a} />;
}

function LossView({ a }: { a: Analysis }) {
  const settings = useStore((s) => s.settings);
  const states = useStore((s) => s.alertStates);
  const [selId, setSelId] = useState<string | null>(a.alerts[0]?.id ?? null);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const sel = a.alerts.find((x) => x.id === selId) ?? null;
  const [nId, setNId] = useState<string>(sel?.neighborhoodId ?? a.ds.neighborhoods[0]?.id ?? '');
  useEffect(() => { if (sel) setNId(sel.neighborhoodId); }, [sel]);

  const status = (x: Alert) => states[x.id]?.status ?? 'new';
  const list = a.alerts.filter((x) => filter === 'all' || status(x) !== 'closed');
  const newCount = a.alerts.filter((x) => status(x) === 'new').length;
  const lostTotal = a.alerts.filter((x) => status(x) !== 'closed').reduce((t, x) => t + x.lostM3PerMonth, 0);
  const name = (id: string) => a.stats.get(id)?.n.name ?? id;
  const st = a.stats.get(nId);
  const zoneGap = a.zoneMonthly.filter((m) => m.pumped != null && m.billed != null);
  const zoneLoss = zoneGap.length ? 1 - zoneGap.reduce((t, m) => t + m.billed!, 0) / zoneGap.reduce((t, m) => t + m.pumped!, 0) : null;

  return (
    <>
      <PageHead title={`الفاقد والتنبيهات — ${newCount} ${newCount === 1 ? 'تنبيه جديد' : 'تنبيهات جديدة'}`} sub={`مقارنة المضخوخ عند مداخل الحارات بالمفوتر، وفحص العدادات. سعر الشراء ${n(settings.pricePerM3, 1)} شيكل/م³.`}>
        <div className="seg" role="group">
          <button aria-pressed={filter === 'open'} onClick={() => setFilter('open')}>المفتوحة</button>
          <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>الكل</button>
        </div>
      </PageHead>

      <div className="kpis" style={{ marginBottom: 16 }}>
        <div className="kpi">
          <div className="label">كمية ضايعة مكشوفة (تنبيهات مفتوحة)</div>
          <div className="value">{n(lostTotal)}<small>م³/شهر</small></div>
          <div className="delta">{ils(lostTotal * settings.pricePerM3)} بالشهر</div>
        </div>
        <div className="kpi">
          <div className="label">الفاقد بالمنطقة</div>
          <div className="value">{pct(zoneLoss)}</div>
          <div className="delta">{zoneGap.length ? `${zoneGap.map((m) => monthLabel(m.month, false)).join('، ')}` : 'ما في أشهر فيها ضخ وفوترة كاملة'}</div>
        </div>
        <div className="kpi">
          <div className="label">توقع الاستهلاك المفوتر {a.zoneForecast ? monthLabel(a.zoneForecast.nextMonth) : ''}</div>
          <div className="value">{n(a.zoneForecast?.value)}<small>م³</small></div>
          <div className="delta">{a.zoneForecast?.seasonalFactor != null ? `معدّل موسمياً (×${n(a.zoneForecast.seasonalFactor, 2)})` : 'متوسط آخر 3 أشهر'}</div>
        </div>
        <div className="kpi">
          <div className="label">التنبيهات</div>
          <div className="value">{a.alerts.length}</div>
          <div className="delta">{newCount} جديد، {a.alerts.filter((x) => status(x) === 'tracking').length} قيد المتابعة</div>
        </div>
      </div>

      <div className="split wide-side">
        <div className="panel flush">
          <div className="panel-head"><h2>التنبيهات حسب الكمية الضايعة</h2><span className="hint">الأرقام تقديرية ومش اتهام، كل تنبيه إله أكثر من احتمال</span></div>
          <div className="panel-body">
            {list.length === 0 && <div className="empty"><CircleCheck size={24} color="var(--good)" /><h3>ما في تنبيهات مفتوحة</h3><p>كل الحارات ضمن الحدود المعتمدة بالإعدادات.</p></div>}
            {list.map((x) => {
              const K = KIND[x.kind];
              const stt = status(x);
              return (
                <div key={x.id} className={`alert-row${x.id === selId ? ' selected' : ''}`} onClick={() => setSelId(x.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSelId(x.id)}>
                  <div style={{ display: 'grid', gap: 4 }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <K.icon size={15} color={stt === 'closed' ? 'var(--ink-3)' : 'var(--alert)'} />
                      <strong style={{ fontWeight: 600 }}>{name(x.neighborhoodId)}</strong>
                      <span>{x.title}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span className="tag">{K.label}</span>
                      <span className={`tag ${stt === 'new' ? 'alert' : stt === 'tracking' ? 'warn' : ''}`}>{STATUS[stt]}</span>
                      <span className="hint">{x.possibilities.join(' أو ')}</span>
                    </div>
                  </div>
                  <div className="amount">
                    <div className="m3">{x.lostM3PerMonth ? `${n(x.lostM3PerMonth, x.lostM3PerMonth < 100 ? 1 : 0)} م³` : '—'}</div>
                    <div className="ils">{x.lostValueIls ? `${ils(x.lostValueIls)}/شهر` : 'بدون تقدير'}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="sticky-side">
          {sel ? <AlertDetail a={a} x={sel} /> : <div className="panel"><div className="empty">اختار تنبيه لتشوف تفاصيله.</div></div>}
        </div>
      </div>

      <div className="two" style={{ marginTop: 16 }}>
        <div className="panel">
          <div className="panel-head">
            <h2>المضخوخ مقابل المفوتر شهرياً</h2>
            <select className="input" style={{ width: 200 }} value={nId} onChange={(e) => setNId(e.target.value)} aria-label="الحارة">
              {a.ds.neighborhoods.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
          <div className="panel-body">
            {st && <MonthlyPair data={st.balances.filter((b) => b.pumpedM3 != null || b.billedM3 != null).map((b) => ({ month: b.month, pumped: b.pumpedM3, billed: b.billedM3 }))} />}
            {st && <div style={{ marginTop: 8 }}><QualityBadge grade={st.quality.grade} /></div>}
          </div>
        </div>
        <div className="panel">
          <div className="panel-head">
            <h2>توقع استهلاك الشهر الجاي — {st?.n.name}</h2>
            <span className="hint">{st?.forecast ? monthLabel(st.forecast.nextMonth) : ''}</span>
          </div>
          <div className="panel-body">
            {st?.forecast ? (
              <>
                <ForecastChart data={st.balances.filter((b) => b.month < st.forecast!.nextMonth).map((b) => ({ month: b.month, value: b.billedM3 }))} forecast={{ month: st.forecast.nextMonth, value: st.forecast.value }} />
                <p className="hint" style={{ marginTop: 6 }}>التوقع {n(st.forecast.value)} م³: {st.forecast.method}. النقطة المفرّغة هي التوقع.</p>
              </>
            ) : <div className="empty">بدنا 3 أشهر فوترة على الأقل للتوقع.</div>}
          </div>
        </div>
      </div>
    </>
  );
}

function AlertDetail({ a, x }: { a: Analysis; x: Alert }) {
  const settings = useStore((s) => s.settings);
  const state = useStore((s) => s.alertStates[x.id]) ?? { status: 'new' as AlertStatus, note: '' };
  const setState = useStore((s) => s.setAlertState);
  const [note, setNote] = useState(state.note);
  useEffect(() => setNote(state.note), [x.id, state.note]);
  const st = a.stats.get(x.neighborhoodId)!;
  return (
    <div className="panel">
      <div className="panel-head" style={{ alignItems: 'flex-start' }}>
        <div>
          <h2 style={{ fontSize: 17 }}>{st.n.name}</h2>
          <div className="muted">{x.title}</div>
        </div>
        <AlertTriangle size={18} color="var(--alert)" />
      </div>
      <div className="panel-body stack" style={{ gap: 14 }}>
        <div style={{ display: 'flex', gap: 24 }}>
          <div>
            <div className="hint">كمية ضايعة تقديرية</div>
            <div className="tnum" style={{ fontSize: 26, fontWeight: 600 }}>{x.lostM3PerMonth ? n(x.lostM3PerMonth, x.lostM3PerMonth < 100 ? 1 : 0) : '—'} <small style={{ fontSize: 13, fontWeight: 400 }}>م³/شهر</small></div>
          </div>
          <div>
            <div className="hint">قيمتها</div>
            <div className="tnum" style={{ fontSize: 26, fontWeight: 600 }}>{n(x.lostValueIls)} <small style={{ fontSize: 13, fontWeight: 400 }}>شيكل/شهر</small></div>
          </div>
        </div>
        <p style={{ fontSize: 13.5 }}>{x.detail}</p>
        <div>
          <div className="hint" style={{ marginBottom: 4 }}>الاحتمالات (بدون جزم)</div>
          <div className="poss">{x.possibilities.map((p) => <span key={p} className="tag">{p}</span>)}</div>
        </div>
        <div className="field">
          <label>الحالة</label>
          <div className="seg" role="group">
            {(Object.keys(STATUS) as AlertStatus[]).map((k) => (
              <button key={k} aria-pressed={state.status === k} onClick={() => setState(x.id, { status: k })}>{STATUS[k]}</button>
            ))}
          </div>
        </div>
        <div className="field">
          <label htmlFor="note">ملاحظة المتابعة</label>
          <textarea id="note" className="input" rows={3} value={note} placeholder="مثلاً: انبعث فريق كشف تسريب يوم الأحد" onChange={(e) => setNote(e.target.value)} onBlur={() => setState(x.id, { note })} />
        </div>
        <div className="hint">بيانات الحارة: <QualityBadge grade={st.quality.grade} compact /> {x.meterId && `، العداد ${x.meterId}`}. السعر {n(settings.pricePerM3, 1)} شيكل/م³ (من الإعدادات).</div>
      </div>
    </div>
  );
}
