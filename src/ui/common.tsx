import { useState, type ReactNode } from 'react';
import { Database, FlaskConical, Upload } from 'lucide-react';
import { useStore } from '../state/store';
import type { QualityGrade } from '../engine/types';
import { GRADE_LABEL } from '../engine/ingest/quality';

export function InactiveMark() {
  return <span className="inactive-mark">غير مفعّل في التجربة</span>;
}

export function QualityBadge({ grade, compact = false }: { grade: QualityGrade; compact?: boolean }) {
  return (
    <span className="tag" title={`جودة البيانات: ${GRADE_LABEL[grade]}`}>
      <span className={`q-dot q-${grade}`} />
      {compact ? GRADE_LABEL[grade] : `جودة البيانات ${GRADE_LABEL[grade]}`}
    </span>
  );
}

export function NoData({ what }: { what: string }) {
  const go = useStore((s) => s.go);
  const loadDemo = useStore((s) => s.loadDemo);
  return (
    <div className="panel">
      <div className="empty">
        <Database size={28} strokeWidth={1.5} color="var(--ink-4)" />
        <h3>ما في بيانات لسا</h3>
        <p>{what} بيطلع بعد ما ترفع ملف الحارات على الأقل، أو جرّب على البيانات التجريبية.</p>
        <div className="actions">
          <button className="btn primary" onClick={() => go('upload')}><Upload size={16} /> رفع الملفات</button>
          <button className="btn" onClick={() => { loadDemo(); }}><FlaskConical size={16} /> استخدم البيانات التجريبية</button>
        </div>
      </div>
    </div>
  );
}

export function PageHead({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {children && <div className="actions no-print">{children}</div>}
    </div>
  );
}

/** Small hover tooltip that follows the pointer (used by charts). */
export function useTip() {
  const [tip, setTip] = useState<{ x: number; y: number; content: ReactNode } | null>(null);
  const node = tip ? (
    <div className="chart-tip" style={{ left: Math.min(tip.x + 14, window.innerWidth - 220), top: tip.y + 14 }}>{tip.content}</div>
  ) : null;
  return {
    node,
    show: (e: { clientX: number; clientY: number }, content: ReactNode) => setTip({ x: e.clientX, y: e.clientY, content }),
    hide: () => setTip(null),
  };
}
