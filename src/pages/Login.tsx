import { useStore } from '../state/store';
import { BrandMark } from '../ui/Brand';
import { InactiveMark } from '../ui/common';

export function Login() {
  const login = useStore((s) => s.login);
  const client = useStore((s) => s.settings.clientName);
  return (
    <div className="login">
      <div className="login-form">
        <form onSubmit={(e) => { e.preventDefault(); login(); }}>
          <div>
            <h1 style={{ fontSize: 22 }}>تسجيل الدخول</h1>
            <p className="muted" style={{ marginTop: 4 }}>{client}</p>
          </div>
          <div className="field">
            <label htmlFor="u">اسم المستخدم</label>
            <input id="u" className="input" defaultValue="mudir.tawzee3" autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="p">كلمة السر</label>
            <input id="p" className="input" type="password" defaultValue="••••••••" />
          </div>
          <button className="btn primary lg" type="submit" style={{ justifyContent: 'center' }}>دخول</button>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="hint">البيانات بتضل على هذا الجهاز</span>
            <InactiveMark />
          </div>
        </form>
      </div>
      <div className="login-side">
        <div className="brand-word" style={{ fontSize: 34 }}><BrandMark size={30} />سُقيا</div>
        <div style={{ maxWidth: 420 }}>
          <p style={{ fontSize: 20, color: '#fff', lineHeight: 1.6 }}>جدول توزيع المي على مستوى الحارة، مع سبب مكتوب لكل دور.</p>
          <p style={{ marginTop: 12, color: '#93abba' }}>بيشتغل على الملفات اللي بتصدّرها الدائرة من SCADA وGIS والفوترة، بدون إنترنت وبدون ما تطلع البيانات من الجهاز. الجدول اقتراح، والقرار لمدير التوزيع.</p>
        </div>
        <span style={{ fontSize: 12, color: '#7f98a8' }}>نسخة تجريبية للتشغيل الأولي</span>
      </div>
    </div>
  );
}
