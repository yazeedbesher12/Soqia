import { useEffect, useState, type ReactNode } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { useStore } from '../state/store';
import { useAnalysis } from '../state/useAnalysis';
import { PageHead } from '../ui/common';
import { n } from '../ui/format';
import { valveFlow } from '../engine/demand';
import { priorityFormulaText } from '../engine/priority';
import { weekStartOf, weekRangeLabel } from '../engine/time';
import type { Settings } from '../engine/types';

function NumField({ label, value, onCommit, unit, min, max, step = 1, percent = false, hint, placeholder }: {
  label: string; value: number | null; onCommit(v: number | null): void; unit?: string; min?: number; max?: number; step?: number; percent?: boolean; hint?: ReactNode; placeholder?: string;
}) {
  const shown = value == null ? '' : String(percent ? Math.round(value * 1000) / 10 : value);
  const [text, setText] = useState(shown);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setText(shown), [shown]);
  function commit() {
    if (text.trim() === '' && placeholder) { setErr(null); onCommit(null); return; }
    const v = Number(text);
    if (!Number.isFinite(v)) { setErr('رقم مش صحيح'); return; }
    if (min != null && v < min) { setErr(`أقل قيمة ${min}`); return; }
    if (max != null && v > max) { setErr(`أعلى قيمة ${max}`); return; }
    setErr(null);
    onCommit(percent ? v / 100 : v);
  }
  return (
    <div className="field">
      <label>{label}</label>
      <div className="input-unit">
        <input className="input num" inputMode="decimal" value={text} step={step} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} style={{ maxWidth: 140, borderColor: err ? 'var(--alert)' : undefined }} />
        {unit && <span className="u">{unit}</span>}
      </div>
      {err ? <span className="hint" style={{ color: 'var(--alert)' }}>{err}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

function Section({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head"><div><h2>{title}</h2>{sub && <p className="hint">{sub}</p>}</div></div>
      <div className="panel-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 16 }}>{children}</div>
    </section>
  );
}

const Open = ({ children }: { children: ReactNode }) => <span style={{ color: 'var(--warn)' }}>سؤال مفتوح مع البلدية: {children}</span>;

export function SettingsPage() {
  const s = useStore((x) => x.settings);
  const update = useStore((x) => x.updateSettings);
  const reset = useStore((x) => x.resetSettings);
  const clearAll = useStore((x) => x.clearAll);
  const a = useAnalysis();
  const [confirm, setConfirm] = useState(false);
  const set = <K extends keyof Settings>(k: K) => (v: Settings[K]) => update({ [k]: v } as Partial<Settings>);
  const w = s.weights;

  return (
    <>
      <PageHead title="الإعدادات" sub="كل تغيير بيعيد حساب الجدول والمؤشرات فوراً، وبينحفظ على هذا الجهاز.">
        <button className="btn" onClick={reset}><RotateCcw size={16} /> رجوع للقيم الافتراضية</button>
      </PageHead>
      <div className="stack">
        <Section title="المنطقة والأسبوع">
          <div className="field">
            <label>اسم المنطقة</label>
            <input className="input" value={s.zoneName} onChange={(e) => update({ zoneName: e.target.value })} />
          </div>
          <div className="field">
            <label>اسم العميل (بيظهر بالتقارير)</label>
            <input className="input" value={s.clientName} onChange={(e) => update({ clientName: e.target.value })} />
          </div>
          <div className="field">
            <label>أسبوع الجدول (بيبلش السبت)</label>
            <input className="input" type="date" value={s.weekStart} onChange={(e) => e.target.value && update({ weekStart: weekStartOf(e.target.value) })} style={{ maxWidth: 180 }} />
            <span className="hint">{weekRangeLabel(s.weekStart)}</span>
          </div>
        </Section>

        <Section title="التوزيع" sub="القيم اللي بيعتمد عليها حساب الاحتياج والجدول.">
          <NumField label="معدل استهلاك الفرد المرجعي" value={s.perCapitaLpcd} onCommit={(v) => set('perCapitaLpcd')(v ?? 100)} unit="لتر/فرد/يوم" min={20} max={300} hint={<Open>المعدل اللي بتعتمده البلدية</Open>} />
          <NumField label="نسبة الفاقد الافتراضية" value={s.defaultLossRate} percent onCommit={(v) => set('defaultLossRate')(v ?? 0.3)} unit="%" min={0} max={80} hint="للحارة اللي ما إلها أرقام ضخ وفوترة" />
          <NumField label="كمية المي المتوفرة هالأسبوع" value={s.weeklySupplyM3} onCommit={(v) => set('weeklySupplyM3')(v)} unit="م³" min={1} placeholder={a ? `${n(a.supply.m3)} من الضخ` : 'من الضخ'} hint="اتركه فاضي ليتحسب من متوسط آخر 4 أسابيع ضخ" />
          <div className="field">
            <label>تعريف «الكمية الواصلة»</label>
            <div className="seg" role="group">
              <button aria-pressed={s.deliveredDefinition === 'measured'} onClick={() => update({ deliveredDefinition: 'measured' })}>مقاسة عند مدخل الحارة</button>
              <button aria-pressed={s.deliveredDefinition === 'billed'} onClick={() => update({ deliveredDefinition: 'billed' })}>مفوترة</button>
            </div>
            <span className="hint"><Open>لسا ما اتفقنا عليه</Open></span>
          </div>
          <NumField label="بداية ساعات الطلب المنخفض" value={s.lowDemandStart} onCommit={(v) => set('lowDemandStart')(v ?? 22)} unit=":00" min={0} max={23} />
          <NumField label="نهاية ساعات الطلب المنخفض" value={s.lowDemandEnd} onCommit={(v) => set('lowDemandEnd')(v ?? 6)} unit=":00" min={0} max={23} />
          <NumField label="طول الفترة بالجدول" value={s.slotHours} onCommit={(v) => set('slotHours')(v ?? 2)} unit="ساعة" min={1} max={4} />
          <NumField label="عدد الأدوار لكل حارة بالأسبوع" value={s.sessionsPerWeek} onCommit={(v) => set('sessionsPerWeek')(v ?? 3)} unit="أدوار" min={1} max={7} />
          <NumField label="أكثر عدد محابس مفتوحة بنفس الوقت" value={s.maxConcurrentValves} onCommit={(v) => set('maxConcurrentValves')(v ?? 3)} unit="محابس" min={1} max={20} />
          <NumField label="تدفق الحارات المرتفعة" value={s.gentleFlowFactor} percent onCommit={(v) => set('gentleFlowFactor')(v ?? 0.8)} unit="% من معدل المحبس" min={30} max={100} hint="دور أطول بتدفق أهدأ" />
          <NumField label="الحارة «مرتفعة» إذا أعلى من الوسيط بـ" value={s.highElevationMarginM} onCommit={(v) => set('highElevationMarginM')(v ?? 50)} unit="م" min={0} max={500} />
          <NumField label="حد التحذير الأدنى" value={s.minLpcdWarning} onCommit={(v) => set('minLpcdWarning')(v ?? 60)} unit="لتر/فرد/يوم" min={0} max={300} hint="بيطلع تحذير إذا تعديل خلّى حارة تحته" />
          <NumField label="أعلى تعويض للحارة المظلومة" value={s.maxCompensationBoost} percent onCommit={(v) => set('maxCompensationBoost')(v ?? 0.1)} unit="% فوق حصتها" min={0} max={50} />
        </Section>

        <section className="panel flush">
          <div className="panel-head">
            <div><h2>معدل التدفق لكل محبس</h2><p className="hint">التقدير من قطر الأنبوب بسرعة {n(s.designVelocityMs, 1)} م/ث. إذا عندكم رقم مقاس اكتبه، وبيتقدّم على التقدير.</p></div>
            <div style={{ width: 200 }}><NumField label="السرعة التصميمية" value={s.designVelocityMs} onCommit={(v) => set('designVelocityMs')(v ?? 1)} unit="م/ث" min={0.2} max={3} step={0.1} /></div>
          </div>
          <div className="panel-body">
            {a ? (
              <table className="grid">
                <thead><tr><th>المحبس</th><th>الحارة</th><th className="n">القطر</th><th className="n">المعدل المستخدم</th><th>المصدر</th><th>رقم مقاس (م³/ساعة)</th></tr></thead>
                <tbody>
                  {a.units.map((u) => {
                    const members = a.ds.neighborhoods.filter((x) => u.memberIds.includes(x.id));
                    const diam = Math.max(...members.map((m) => m.avgPipeDiameterMm ?? 0));
                    const f = valveFlow(u.valveId, diam || null, s);
                    return (
                      <tr key={u.id}>
                        <td>{u.valveId}</td>
                        <td>{u.name}</td>
                        <td className="n">{diam ? `${diam} مم` : '—'}</td>
                        <td className="n">{n(f.flow, 1)}</td>
                        <td className="hint">{f.source === 'override' ? 'مقاس' : f.source === 'diameter' ? 'تقدير من القطر' : 'القيمة الافتراضية'}</td>
                        <td style={{ width: 170 }}>
                          <OverrideInput value={s.valveFlowOverrides[u.valveId]} onCommit={(v) => {
                            const o = { ...s.valveFlowOverrides };
                            if (v == null) delete o[u.valveId]; else o[u.valveId] = v;
                            update({ valveFlowOverrides: o });
                          }} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : <div className="hint" style={{ padding: 16 }}>المحابس بتظهر بعد رفع ملف الحارات.</div>}
            <div style={{ padding: '10px 16px', maxWidth: 260 }}>
              <NumField label="المعدل الافتراضي للمحبس بدون قطر" value={s.defaultValveFlowM3h} onCommit={(v) => set('defaultValveFlowM3h')(v ?? 45)} unit="م³/ساعة" min={1} />
            </div>
          </div>
        </section>

        <Section title="أوزان الأولوية" sub={priorityFormulaText(s) + '. كل عنصر محسوب من 0 لـ 1.'}>
          <NumField label="الارتفاع" value={w.elevation} onCommit={(v) => update({ weights: { ...w, elevation: v ?? 0 } })} min={0} max={100} hint="0 لأوطى حارة و1 لأعلى حارة" />
          <NumField label="آخر الخط" value={w.endOfLine} onCommit={(v) => update({ weights: { ...w, endOfLine: v ?? 0 } })} min={0} max={100} hint="1 إذا بآخر الخط" />
          <NumField label="التعويض" value={w.compensation} onCommit={(v) => update({ weights: { ...w, compensation: v ?? 0 } })} min={0} max={100} hint="(1 − اللي أخدته من حقها الأسبوع الماضي) ÷ 0.5" />
          <NumField label="الشكاوى" value={w.complaints} onCommit={(v) => update({ weights: { ...w, complaints: v ?? 0 } })} min={0} max={100} hint="شكاوى لكل 1,000 ساكن بآخر 4 أسابيع، نسبة لأعلى حارة" />
        </Section>

        <Section title="التنبيهات والفاقد">
          <NumField label="حد الفرق بين المضخوخ والمفوتر" value={s.lossGapThreshold} percent onCommit={(v) => set('lossGapThreshold')(v ?? 0.3)} unit="%" min={1} max={90} hint={<Open>نسب الفاقد المقبولة لكل منطقة</Open>} />
          <NumField label="حد التغيّر الشهري المفاجئ" value={s.monthlyChangeThreshold} percent onCommit={(v) => set('monthlyChangeThreshold')(v ?? 0.35)} unit="%" min={1} max={200} />
          <NumField label="عداد صفر أو ثابت لمدة" value={s.stuckMeterMonths} onCommit={(v) => set('stuckMeterMonths')(v ?? 3)} unit="أشهر" min={2} max={12} />
          <NumField label="سعر شراء المتر المكعب" value={s.pricePerM3} onCommit={(v) => set('pricePerM3')(v ?? 3.8)} unit="شيكل/م³" min={0} step={0.1} hint={<Open>السعر اللي بتدفعه نابلس</Open>} />
        </Section>

        <section className="panel">
          <div className="panel-head"><div><h2>البيانات على هذا الجهاز</h2><p className="hint">كل شي محفوظ بمتصفح هذا الجهاز بس (IndexedDB): الملفات المرفوعة، الإعدادات، الجداول المعتمدة، وحالة التنبيهات.</p></div></div>
          <div className="panel-body">
            {!confirm ? (
              <button className="btn danger" onClick={() => setConfirm(true)}><Trash2 size={16} /> مسح كل البيانات من هذا الجهاز</button>
            ) : (
              <div className="callout alert" style={{ alignItems: 'center' }}>
                <span style={{ flex: 1 }}>رح ينمسح كل شي: الملفات والإعدادات و{useStore.getState().approvals.length} جدول معتمد. ما في رجعة.</span>
                <button className="btn sm danger" onClick={async () => { await clearAll(); setConfirm(false); }}>امسح كل شي</button>
                <button className="btn sm" onClick={() => setConfirm(false)}>إلغاء</button>
              </div>
            )}
          </div>
        </section>
      </div>
    </>
  );
}

function OverrideInput({ value, onCommit }: { value: number | undefined; onCommit(v: number | null): void }) {
  const [t, setT] = useState(value == null ? '' : String(value));
  useEffect(() => setT(value == null ? '' : String(value)), [value]);
  return (
    <input className="input num" style={{ height: 28 }} value={t} placeholder="—" inputMode="decimal"
      onChange={(e) => setT(e.target.value)}
      onBlur={() => { const v = Number(t); onCommit(t.trim() === '' || !Number.isFinite(v) || v <= 0 ? null : v); }} />
  );
}
