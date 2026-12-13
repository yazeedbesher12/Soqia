import { useEffect } from 'react';
import {
  AlertTriangle, BarChart3, CalendarRange, Home, LogOut, Map as MapIcon, MessageCircle, Radio, Settings as Cog, Smartphone, Upload, Wrench,
} from 'lucide-react';
import { useStore, type Route } from './state/store';
import { useAnalysis } from './state/useAnalysis';
import { weekRangeLabel } from './engine/time';
import { QualityBadge } from './ui/common';
import { BrandMark } from './ui/Brand';
import { Login } from './pages/Login';
import { UploadPage } from './pages/Upload';
import { MapPage } from './pages/MapPage';
import { NeighborhoodPage } from './pages/NeighborhoodPage';
import { SchedulePage } from './pages/Schedule';
import { LossPage } from './pages/Loss';
import { EquityPage } from './pages/Equity';
import { SettingsPage } from './pages/Settings';
import { WhatsAppPage, ResidentsPage, OperatorPage, ScadaPage, VillagesPage } from './pages/Mock';


const WORK: { id: Route; label: string; icon: typeof Upload }[] = [
  { id: 'schedule', label: 'الجدول المقترح', icon: CalendarRange },
  { id: 'map', label: 'خريطة المنطقة', icon: MapIcon },
  { id: 'loss', label: 'الفاقد والتنبيهات', icon: AlertTriangle },
  { id: 'equity', label: 'تقرير العدالة', icon: BarChart3 },
  { id: 'upload', label: 'رفع البيانات وفحصها', icon: Upload },
  { id: 'settings', label: 'الإعدادات', icon: Cog },
];

const LATER: { id: Route; label: string; icon: typeof Upload }[] = [
  { id: 'whatsapp', label: 'إشعارات السكان', icon: MessageCircle },
  { id: 'residents', label: 'تطبيق السكان', icon: Smartphone },
  { id: 'operator', label: 'تطبيق مشغّل المحابس', icon: Wrench },
  { id: 'scada', label: 'ربط SCADA المباشر', icon: Radio },
  { id: 'villages', label: 'نسخة القرى', icon: Home },
];

function Sidebar() {
  const route = useStore((s) => s.route);
  const go = useStore((s) => s.go);
  const logout = useStore((s) => s.logout);
  const client = useStore((s) => s.settings.clientName);
  const alertStates = useStore((s) => s.alertStates);
  const a = useAnalysis();
  const newAlerts = a ? a.alerts.filter((x) => (alertStates[x.id]?.status ?? 'new') === 'new').length : 0;
  return (
    <aside className="sidebar no-print">
      <div className="brand">
        <div className="brand-word"><BrandMark />سُقيا</div>
        <div className="brand-client">{client}</div>
      </div>
      <nav>
        {WORK.map((it) => (
          <button key={it.id} className="nav-item" aria-current={route === it.id || (it.id === 'map' && route === 'neighborhood') ? 'page' : undefined} onClick={() => go(it.id)}>
            <it.icon size={17} strokeWidth={1.75} />
            {it.label}
            {it.id === 'loss' && newAlerts > 0 && <span className="count">{newAlerts}</span>}
          </button>
        ))}
        <div className="nav-group">مراحل جاية</div>
        {LATER.map((it) => (
          <button key={it.id} className="nav-item muted" aria-current={route === it.id ? 'page' : undefined} onClick={() => go(it.id)}>
            <it.icon size={17} strokeWidth={1.75} />
            {it.label}
          </button>
        ))}
      </nav>
      <div className="sidebar-foot">
        <span>مدير التوزيع</span>
        <button onClick={logout} title="تسجيل الخروج" aria-label="تسجيل الخروج"><LogOut size={15} /></button>
      </div>
    </aside>
  );
}

function Topbar() {
  const settings = useStore((s) => s.settings);
  const source = useStore((s) => s.source);
  const go = useStore((s) => s.go);
  const a = useAnalysis();
  return (
    <header className="topbar no-print">
      <span className="zone">{settings.zoneName}</span>
      <span className="sep" />
      <span className="meta"><CalendarRange size={15} /> أسبوع الجدول {weekRangeLabel(settings.weekStart)}</span>
      {a && (
        <>
          <span className="sep" />
          <button className="btn ghost sm" onClick={() => go('upload')} style={{ paddingInline: 4 }}>
            <QualityBadge grade={a.quality.overall} />
          </button>
        </>
      )}
      <span className="spacer" />
      {source === 'demo' && <span className="tag demo" title="الأرقام وهمية، مش أرقام البلدية">بيانات تجريبية</span>}
    </header>
  );
}

function Page() {
  const route = useStore((s) => s.route);
  switch (route) {
    case 'upload': return <UploadPage />;
    case 'map': return <MapPage />;
    case 'neighborhood': return <NeighborhoodPage />;
    case 'schedule': return <SchedulePage />;
    case 'loss': return <LossPage />;
    case 'equity': return <EquityPage />;
    case 'settings': return <SettingsPage />;
    case 'whatsapp': return <WhatsAppPage />;
    case 'residents': return <ResidentsPage />;
    case 'operator': return <OperatorPage />;
    case 'scada': return <ScadaPage />;
    case 'villages': return <VillagesPage />;
  }
}

export default function App() {
  const ready = useStore((s) => s.ready);
  const loggedIn = useStore((s) => s.loggedIn);
  const hydrate = useStore((s) => s.hydrate);
  useEffect(() => { hydrate(); }, [hydrate]);
  if (!ready) return <div className="empty">جاري تحميل البيانات المحفوظة على هذا الجهاز…</div>;
  if (!loggedIn) return <Login />;
  return (
    <div className="shell">
      <Sidebar />
      <div className="main">
        <Topbar />
        <main className="content"><Page /></main>
      </div>
    </div>
  );
}
