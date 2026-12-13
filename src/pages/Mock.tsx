// Screens that look complete but have no logic behind them in the pilot. Each carries a quiet
// "غير مفعّل في التجربة" mark. Content comes from the live schedule when data is loaded.
import type { ReactNode } from 'react';
import { Bell, Check, CircleAlert, Clock, FileSpreadsheet, Gauge, MessageSquare, Plug, Radio, Signal, Wifi } from 'lucide-react';
import { useAnalysis, useWorkingSessions } from '../state/useAnalysis';
import { useStore } from '../state/store';
import { InactiveMark, PageHead } from '../ui/common';
import { DAYS_AR, hh, weekRangeLabel } from '../engine/time';
import { valveInstructions } from '../engine/scheduler';
import type { Session, Unit } from '../engine/types';
import { n } from '../ui/format';

function timePhrase(h: number): string {
  const x = Math.round(((h % 24) + 24) % 24);
  const h12 = x % 12 === 0 ? 12 : x % 12;
  const part = x < 5 ? 'بالليل' : x < 11 ? 'الصبح' : x < 15 ? 'الظهر' : x < 19 ? 'العصر' : 'بالليل';
  return `${h12} ${part}`;
}

/** "الأحد الساعة 10 بالليل", or "ليلة الأحد على الاثنين، الساعة 1 بعد نص الليل" for small hours. */
function arrivalPhrase(t: number): string {
  const r = Math.round(t) % 168;
  const d = Math.floor(r / 24);
  const h = r % 24;
  if (h < 5) {
    const night = `ليلة ${DAYS_AR[(d + 6) % 7]} على ${DAYS_AR[d]}`;
    return h === 0 ? `${night}، نص الليل` : `${night}، الساعة ${h} بعد نص الليل`;
  }
  return `${DAYS_AR[d]} الساعة ${timePhrase(h)}`;
}

function Phone({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="phone" aria-label="معاينة شاشة تلفون">
      <div className="status"><span>9:41</span><span style={{ display: 'flex', gap: 4 }}><Signal size={11} /><Wifi size={11} /></span></div>
      <div className="app-head"><div style={{ fontWeight: 600 }}>{title}</div>{sub && <div style={{ fontSize: 12, opacity: 0.8 }}>{sub}</div>}</div>
      <div className="app-body">{children}</div>
    </div>
  );
}

/** The highest-priority unit and its sessions, for realistic previews. */
function useStory() {
  const a = useAnalysis();
  const sessions = useWorkingSessions(a);
  if (!a) return null;
  const top = [...a.schedule.priorities].sort((x, y) => y.total - x.total)[0];
  const unit = a.units.find((u) => u.id === top.unitId)!;
  const own = sessions.filter((s) => s.unitId === unit.id).sort((x, y) => x.start - y.start);
  return { a, unit, own, sessions };
}

function sessionText(u: Unit, s: Session): string {
  return `المي رح توصل حارتكم (${u.name}) ${arrivalPhrase(s.start + s.fillHours)}، والمدة المتوقعة ${Math.round(s.end - s.start - s.fillHours)} ساعات.`;
}

export function WhatsAppPage() {
  const story = useStory();
  const week = useStore((s) => s.settings.weekStart);
  const names = story?.a.ds.neighborhoods.map((x) => x.name) ?? ['الضاحية', 'رفيديا', 'المخفية', 'الجبل الشمالي'];
  const msg = story && story.own[0] ? sessionText(story.unit, story.own[0]) : 'المي رح توصل حارتكم (الضاحية) الأحد الساعة 10 بالليل، والمدة المتوقعة 6 ساعات.';
  const registered = [412, 287, 356, 198, 241, 173, 305, 264, 219];
  return (
    <>
      <PageHead title="إشعارات السكان عبر واتساب" sub="رسالة لكل حارة قبل دورها، من الجدول المعتمد."><InactiveMark /></PageHead>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div className="stack" style={{ flex: 1 }}>
          <div className="panel">
            <div className="panel-head"><h2>قالب الرسالة</h2></div>
            <div className="panel-body stack" style={{ gap: 12 }}>
              <textarea className="input" rows={3} defaultValue="المي رح توصل حارتكم ({الحارة}) {اليوم} الساعة {الوقت}، والمدة المتوقعة {المدة} ساعات." />
              <div className="row" style={{ gap: 12 }}>
                <div className="field" style={{ flex: 1 }}><label>وقت الإرسال</label><select className="input"><option>قبل الدور بـ 3 ساعات</option><option>قبل الدور بـ 6 ساعات</option><option>الساعة 8 مسا اليوم اللي قبله</option></select></div>
                <div className="field" style={{ flex: 1 }}><label>رسالة إلغاء أو تأجيل</label><select className="input"><option>ترسل تلقائياً عند تعديل الجدول</option><option>بموافقة المدير</option></select></div>
              </div>
            </div>
          </div>
          <div className="panel flush">
            <div className="panel-head"><h2>الحارات المشتركة</h2><span className="hint">{n(registered.slice(0, names.length).reduce((a, b) => a + b, 0))} رقم مسجّل</span></div>
            <div className="panel-body">
              <table className="grid">
                <thead><tr><th>الحارة</th><th className="n">المسجلين</th><th>الحالة</th></tr></thead>
                <tbody>
                  {names.map((nm, i) => (
                    <tr key={nm}><td><label style={{ display: 'flex', gap: 8 }}><input type="checkbox" defaultChecked={i !== 6} />{nm}</label></td><td className="n">{registered[i % registered.length]}</td><td>{i !== 6 ? <span className="tag">مفعّل</span> : <span className="tag">موقوف</span>}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="actions"><button className="btn primary">حفظ الإعدادات</button><button className="btn">إرسال رسالة تجريبية</button></div>
        </div>
        <div>
          <div className="hint" style={{ marginBottom: 6 }}>معاينة، أسبوع {weekRangeLabel(week)}</div>
          <Phone title="بلدية نابلس — المياه" sub="حساب رسمي">
            <div className="bubble">{msg}</div>
            <div className="bubble">للتبليغ إنه المي ما وصلت، ردّ برقم 1.</div>
            <div className="hint" style={{ textAlign: 'center' }}>رسالة آلية، من جدول سُقيا المعتمد</div>
          </Phone>
        </div>
      </div>
    </>
  );
}

export function ResidentsPage() {
  const story = useStory();
  const u = story?.unit;
  const own = story?.own ?? [];
  return (
    <>
      <PageHead title="تطبيق السكان" sub="الساكن بيشوف جدول حارته، والدور الجاي، وبيبلّغ إذا المي ما وصلت."><InactiveMark /></PageHead>
      <div className="row" style={{ alignItems: 'flex-start', gap: 32 }}>
        <Phone title={`حارتي: ${u?.name ?? 'الضاحية'}`} sub="سُقيا">
          <div className="panel" style={{ padding: 12 }}>
            <div className="hint">الدور الجاي</div>
            {own[0] ? (
              <>
                <div style={{ fontSize: 18, fontWeight: 600 }}>{arrivalPhrase(own[0].start + own[0].fillHours)}</div>
                <div className="hint">المحبس بينفتح {hh(own[0].start)}، والمي بتوصل بعد حوالي {n(own[0].fillHours, 1)} ساعة</div>
              </>
            ) : <div style={{ fontSize: 20, fontWeight: 600 }}>الأحد 10 بالليل</div>}
          </div>
          <div className="panel">
            <div style={{ padding: '8px 12px', fontWeight: 500, borderBottom: '1px solid var(--line-2)' }}>جدول حارتي هالأسبوع</div>
            {(own.length ? own : []).map((s) => (
              <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 12px', fontSize: 13 }}>
                <span>{DAYS_AR[Math.floor(s.start / 24)]}</span><span className="tnum">{hh(s.start)}–{hh(s.end)}</span>
              </div>
            ))}
          </div>
          <button className="btn primary lg" style={{ justifyContent: 'center' }}><CircleAlert size={16} /> بلّغ: ما وصلت المي</button>
          <button className="btn" style={{ justifyContent: 'center' }}><Bell size={15} /> ذكّرني قبل الدور</button>
        </Phone>
        <div className="panel" style={{ maxWidth: 420 }}>
          <div className="panel-body stack" style={{ gap: 10 }}>
            <p>البلاغات بتنزل مباشرة بملف الشكاوى، وبتدخل بنقاط الأولوية للأسبوع اللي بعده.</p>
            <p className="hint">بالتجربة، الشكاوى بتنرفع كملف complaints.csv من نظام البلدية.</p>
          </div>
        </div>
      </div>
    </>
  );
}

export function OperatorPage() {
  const story = useStory();
  const settings = useStore((s) => s.settings);
  const ev = story ? valveInstructions(story.a.units, story.sessions, settings) : [];
  const day = ev.length ? Math.floor(ev.find((e) => e.action === 'open')!.t / 24) : 1;
  const today = ev.filter((e) => Math.floor(e.t / 24) === day);
  const verb = { open: 'افتح', close: 'سكّر', reduce: 'قلّل' } as const;
  return (
    <>
      <PageHead title="تطبيق مشغّل المحابس" sub="تعليمات اليوم بالترتيب، والمشغّل بيأكد كل خطوة."><InactiveMark /></PageHead>
      <div className="row" style={{ alignItems: 'flex-start', gap: 32 }}>
        <Phone title={`تعليمات ${DAYS_AR[day]}`} sub={`${settings.zoneName}، ${today.length} خطوات`}>
          {today.length === 0 && <div className="hint">حمّل البيانات لتظهر التعليمات.</div>}
          {today.map((e, i) => (
            <div key={i} className="panel" style={{ padding: '8px 10px', display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center', opacity: i < 1 ? 0.55 : 1 }}>
              <div>
                <div className="tnum" style={{ fontWeight: 600 }}>{hh(e.t)} <span style={{ fontWeight: 500 }}>{verb[e.action]} {e.valveId}</span></div>
                <div className="hint">{e.unitName}{e.note ? `، ${e.note}` : ''}</div>
              </div>
              <button className={`btn sm${i < 1 ? '' : ' primary'}`}>{i < 1 ? <><Check size={13} /> تم</> : 'تم'}</button>
            </div>
          ))}
        </Phone>
        <div className="panel" style={{ maxWidth: 420 }}>
          <div className="panel-body stack" style={{ gap: 10 }}>
            <p>كل «تم» بتسجّل الوقت الفعلي لفتح أو تسكير المحبس، وبتصير مصدر «الجدول الفعلي» بدل ما ينكتب بإيد.</p>
            <p className="hint">بالتجربة، الجدول الفعلي بينرفع كملف past_schedule.csv.</p>
          </div>
        </div>
      </div>
    </>
  );
}

export function ScadaPage() {
  return (
    <>
      <PageHead title="ربط SCADA المباشر" sub="قراءة فقط من نظام SCADA، بدون أي صلاحية تحكم بالمحابس أو المضخات."><InactiveMark /></PageHead>
      <div className="callout warn" style={{ marginBottom: 16 }}><Plug size={16} /> غير متصل — يعمل حالياً على الملفات المصدّرة.</div>
      <div className="two">
        <div className="panel">
          <div className="panel-head"><h2>إعداد الاتصال</h2></div>
          <div className="panel-body" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field"><label>البروتوكول</label><select className="input"><option>OPC UA</option><option>Modbus TCP</option><option>تصدير CSV مجدول</option></select></div>
            <div className="field"><label>عنوان الخادم</label><input className="input" placeholder="opc.tcp://10.20.0.15:4840" /></div>
            <div className="field"><label>حساب القراءة</label><input className="input" placeholder="soqia-readonly" /></div>
            <div className="field"><label>فترة القراءة</label><select className="input"><option>كل 15 دقيقة</option><option>كل ساعة</option><option>يومياً</option></select></div>
            <div className="field" style={{ gridColumn: 'span 2' }}><label>الشبكة</label><span className="hint">الاتصال بيكون جوّا شبكة البلدية بس، والبيانات ما بتطلع لبرّا.</span></div>
            <div className="actions" style={{ gridColumn: 'span 2' }}><button className="btn primary"><Radio size={15} /> اختبار الاتصال</button><button className="btn">حفظ</button></div>
          </div>
        </div>
        <div className="panel flush">
          <div className="panel-head"><h2>ربط النقاط بالحارات</h2></div>
          <div className="panel-body">
            <table className="grid">
              <thead><tr><th>نقطة القياس (Tag)</th><th>النوع</th><th>الحارة</th></tr></thead>
              <tbody>
                {[['Z02.INLET.FLOW', 'تدفق', 'مدخل المنطقة'], ['Z02.N03.FLOW', 'تدفق', 'الضاحية'], ['Z02.N03.PRESS', 'ضغط', 'الضاحية'], ['Z02.N01.FLOW', 'تدفق', 'رفيديا'], ['Z02.N07.FLOW', 'تدفق', 'خلة العامود']].map(([t, k, nm]) => (
                  <tr key={t}><td className="tnum" style={{ direction: 'ltr', textAlign: 'start' }}>{t}</td><td>{k === 'ضغط' ? <><Gauge size={13} /> {k}</> : k}</td><td>{nm}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}

export function VillagesPage() {
  return (
    <>
      <PageHead title="نسخة القرى" sub="نفس البرنامج للمجالس القروية اللي ما عندها SCADA ولا GIS."><InactiveMark /></PageHead>
      <div className="two">
        <div className="panel">
          <div className="panel-body stack" style={{ gap: 12 }}>
            <p>بالقرى، المي بتوصل عادة من خط رئيسي واحد بعداد واحد، والتوزيع بين الأحياء بيصير بمحابس يدوية. سُقيا بيشتغل هناك على ثلاث مصادر بس:</p>
            {[
              [FileSpreadsheet, 'الفواتير', 'ملف الاستهلاك الشهري من المجلس، بنفس صيغة billing.csv.'],
              [Gauge, 'العداد الرئيسي', 'قراءة يومية أو أسبوعية للعداد على مدخل القرية، بدل بيانات SCADA.'],
              [MessageSquare, 'بلاغات السكان', 'رسائل «ما وصلت المي» بتحل محل قياس الضغط لمعرفة الأحياء اللي ما بتوصلها.'],
            ].map(([Icon, t, d]) => {
              const I = Icon as typeof Gauge;
              return (
                <div key={t as string} style={{ display: 'grid', gridTemplateColumns: '24px 1fr', gap: 10 }}>
                  <I size={18} color="var(--blue-700)" />
                  <div><div style={{ fontWeight: 600 }}>{t as string}</div><div className="muted">{d as string}</div></div>
                </div>
              );
            })}
            <p className="muted">الحدود بترسم يدوياً على الشاشة بدل GIS، والجدول بيطلع بنفس الطريقة: حصة حسب الاحتياج، والمرتفع بالليل، وسبب مكتوب لكل دور.</p>
          </div>
        </div>
        <div className="panel">
          <div className="panel-head"><h2>شو بيختلف</h2></div>
          <div className="panel-body">
            <table className="grid">
              <thead><tr><th /><th>المدينة</th><th>القرية</th></tr></thead>
              <tbody>
                <tr><td>قياس الكمية</td><td>SCADA على مداخل الحارات</td><td>العداد الرئيسي</td></tr>
                <tr><td>الحدود</td><td>GIS</td><td>رسم يدوي</td></tr>
                <tr><td>كشف الفاقد</td><td>لكل حارة</td><td>للقرية كلها</td></tr>
                <tr><td>الأحياء المظلومة</td><td>ضغط وشكاوى</td><td>بلاغات السكان</td></tr>
              </tbody>
            </table>
            <div className="actions" style={{ marginTop: 14 }}><button className="btn"><Clock size={15} /> اطلب تجربة لمجلس قروي</button></div>
          </div>
        </div>
      </div>
    </>
  );
}
