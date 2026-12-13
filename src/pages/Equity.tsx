import { useMemo } from 'react';
import { Printer } from 'lucide-react';
import { useStore } from '../state/store';
import { useAnalysis, useLatestApproval, useWorkingSessions } from '../state/useAnalysis';
import { NoData, PageHead } from '../ui/common';
import { Dumbbell, HBars } from '../ui/charts';
import { ils, n } from '../ui/format';
import { equityMetrics, scheduleRows } from '../engine/equity';
import { monthLabel, weekRangeLabel } from '../engine/time';
import type { Analysis } from '../engine/analyze';

export function EquityPage() {
  const a = useAnalysis();
  if (!a) return <NoData what="تقرير العدالة" />;
  return <EquityView a={a} />;
}

function EquityView({ a }: { a: Analysis }) {
  const s = useStore((x) => x.settings);
  const states = useStore((x) => x.alertStates);
  const working = useWorkingSessions(a);
  const approved = useLatestApproval();
  const sessions = approved?.sessions ?? working;
  const afterLabel = approved ? 'الجدول المعتمد' : 'الجدول المقترح (لسا مش معتمد)';
  const after = useMemo(() => equityMetrics(scheduleRows(a.units, sessions, s), s), [a, sessions, s]);
  const before = a.before;
  const lost = a.alerts.filter((x) => (states[x.id]?.status ?? 'new') !== 'closed').reduce((t, x) => t + x.lostM3PerMonth, 0);
  const rows = a.units.map((u) => ({
    u,
    b: before.rows.find((r) => r.unitId === u.id)!,
    f: after.rows.find((r) => r.unitId === u.id)!,
  })).sort((x, y) => x.b.lpcd - y.b.lpcd);
  const lastMonth = a.zoneMonthly.filter((m) => m.billed != null).slice(-1)[0]?.month;

  const kpis = (
    <div className="kpis">
      <div className="kpi">
        <div className="label">الفجوة بين أعلى وأقل حارة</div>
        <div className="value">{n(after.gap, 1)}<small>لتر/فرد/يوم</small></div>
        <div className="delta good">كانت {n(before.gap, 1)} بالجدول الفعلي السابق</div>
      </div>
      <div className="kpi">
        <div className="label">معامل الاختلاف بين الحارات</div>
        <div className="value">{n(after.cv, 2)}</div>
        <div className="delta">كان {n(before.cv, 2)}</div>
      </div>
      <div className="kpi">
        <div className="label">حارات تحت المعدل المرجعي ({n(s.perCapitaLpcd)} لتر)</div>
        <div className="value">{after.belowReference}<small>من {after.rows.length}</small></div>
        <div className="delta">كانت {before.belowReference}. المي المتوفرة أقل من الاحتياج</div>
      </div>
      <div className="kpi">
        <div className="label">كمية ضايعة انكشفت</div>
        <div className="value">{n(lost)}<small>م³/شهر</small></div>
        <div className="delta">{ils(lost * s.pricePerM3)} بالشهر</div>
      </div>
    </div>
  );

  return (
    <>
      <div className="screen-only">
        <PageHead title={`تقرير العدالة — أسبوع ${weekRangeLabel(s.weekStart)}`} sub={`مقارنة الجدول الفعلي السابق (آخر 4 أسابيع، مقاس) مع ${afterLabel}.`}>
          <button className="btn" onClick={() => window.print()}><Printer size={16} /> طباعة التقرير الشهري</button>
        </PageHead>
        {kpis}
        <div className="two" style={{ marginTop: 16 }}>
          <div className="panel">
            <div className="panel-head"><h2>لتر/فرد/يوم لكل حارة، {afterLabel}</h2></div>
            <div className="panel-body">
              <HBars
                rows={[...after.rows].sort((x, y) => x.lpcd - y.lpcd).map((r) => ({ id: r.unitId, label: r.name, value: r.lpcd }))}
                reference={s.perCapitaLpcd}
                refLabel={`المعدل المرجعي ${n(s.perCapitaLpcd)}`}
                unit="لتر/فرد/يوم"
                max={Math.ceil(Math.max(...before.rows.map((r) => r.lpcd).filter(Number.isFinite), s.perCapitaLpcd) / 20) * 20}
              />
            </div>
          </div>
          <div className="panel">
            <div className="panel-head"><h2>قبل وبعد</h2><span className="hint">مرتبة من الأقل قبل</span></div>
            <div className="panel-body">
              <Dumbbell rows={rows.map(({ u, b, f }) => ({ id: u.id, label: u.name, before: b.lpcd, after: f.lpcd }))} reference={s.perCapitaLpcd} beforeLabel="الجدول الفعلي السابق" afterLabel={afterLabel} />
            </div>
          </div>
        </div>
        <div className="panel flush" style={{ marginTop: 16 }}>
          <div className="panel-head"><h2>التفاصيل حسب وحدة التوزيع</h2></div>
          <div className="panel-body" style={{ overflowX: 'auto' }}>
            <EquityTable rows={rows} />
          </div>
        </div>
        <p className="hint" style={{ marginTop: 10 }}>
          «قبل» = المي المقاسة عند مدخل الحارة بآخر 4 أسابيع ÷ السكان. «بعد» = ساعات الدور × معدل تدفق المحبس ÷ السكان، تقدير قبل التشغيل.
          الأرقام بتوصف التوزيع، ومش وعد بمي أكثر: المجموع محدود بالكمية المتوفرة ({n(a.supply.m3)} م³/أسبوع).
        </p>
      </div>

      <div className="print-only print-doc">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <h1>تقرير شهري لإدارة البلدية: عدالة التوزيع والفاقد — {lastMonth ? monthLabel(lastMonth) : ''}</h1>
          <strong>سُقيا</strong>
        </div>
        <div className="meta"><span>{s.clientName}، {s.zoneName}</span><span>أسبوع الجدول {weekRangeLabel(s.weekStart)}</span><span>{approved ? 'مبني على الجدول المعتمد' : 'مبني على الجدول المقترح، لسا مش معتمد'}</span></div>
        <table>
          <tbody>
            <tr><th>الفجوة بين أعلى وأقل حارة</th><td>{n(before.gap, 1)} إلى {n(after.gap, 1)} لتر/فرد/يوم</td><th>معامل الاختلاف</th><td>{n(before.cv, 2)} إلى {n(after.cv, 2)}</td></tr>
            <tr><th>حارات تحت المعدل المرجعي</th><td>{before.belowReference} إلى {after.belowReference} من {after.rows.length}</td><th>كمية ضايعة انكشفت</th><td>{n(lost)} م³/شهر ({ils(lost * s.pricePerM3)})</td></tr>
          </tbody>
        </table>
        <EquityTable rows={rows} print />
        <h1 style={{ fontSize: 13, marginTop: 10 }}>تنبيهات الفاقد</h1>
        <table>
          <thead><tr><th>الحارة</th><th>التنبيه</th><th>الاحتمالات</th><th>م³/شهر</th><th>شيكل/شهر</th><th>الحالة</th></tr></thead>
          <tbody>
            {a.alerts.map((x) => (
              <tr key={x.id}><td>{a.stats.get(x.neighborhoodId)?.n.name}</td><td>{x.title}</td><td>{x.possibilities.join('، ')}</td><td>{n(x.lostM3PerMonth)}</td><td>{n(x.lostValueIls)}</td><td>{{ new: 'جديد', tracking: 'قيد المتابعة', closed: 'مغلق' }[states[x.id]?.status ?? 'new']}</td></tr>
            ))}
          </tbody>
        </table>
        <p style={{ fontSize: 9.5, marginTop: 6 }}>{s.zoneName}: المي المتوفرة {n(a.supply.m3)} م³/أسبوع مقابل احتياج {n(a.schedule.totalWeeklyNeedM3)} م³. الجدول اقتراح من سُقيا واعتمده مدير التوزيع. تقديرات زمن الامتلاء بيراجعها مهندس هيدروليكي.</p>
      </div>
    </>
  );
}

function EquityTable({ rows, print = false }: { rows: { u: Analysis['units'][number]; b: { lpcd: number; weeklyHours: number }; f: { lpcd: number; weeklyHours: number } }[]; print?: boolean }) {
  return (
    <table className={print ? '' : 'grid'}>
      <thead>
        <tr>
          <th>الوحدة</th><th className="n">السكان</th><th className="n">الارتفاع</th>
          <th className="n">ساعات/أسبوع قبل</th><th className="n">بعد</th>
          <th className="n">لتر/فرد/يوم قبل</th><th className="n">بعد</th><th className="n">التغيير</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ u, b, f }) => {
          const d = f.lpcd - b.lpcd;
          return (
            <tr key={u.id}>
              <td>{u.name}{u.isHigh ? <span className="hint">، مرتفعة</span> : null}</td>
              <td className="n">{n(u.population)}</td>
              <td className="n">{n(u.elevationM)} م</td>
              <td className="n">{n(b.weeklyHours, 1)}</td>
              <td className="n">{n(f.weeklyHours)}</td>
              <td className="n">{n(b.lpcd, 1)}</td>
              <td className="n" style={{ fontWeight: 600 }}>{n(f.lpcd, 1)}</td>
              <td className="n" style={{ color: print ? undefined : d >= 0 ? 'var(--good)' : 'var(--ink-2)' }}>{d >= 0 ? '+' : '−'}{n(Math.abs(d), 1)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
