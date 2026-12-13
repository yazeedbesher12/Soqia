import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Session, Settings, Unit } from '../engine/types';
import { addDays, DAYS_AR, HOURS_PER_WEEK, hh, parseDate } from '../engine/time';
import { n } from './format';

const LABEL_W = 184;
const ROW_H = 52;
const HEAD_H = 44;
const SNAP = 1;

type Mode = 'move' | 'start' | 'end';

interface Props {
  units: Unit[];
  sessions: Session[];
  settings: Settings;
  lpcd: Map<string, number>;
  selectedId: string | null;
  onSelect(id: string | null): void;
  /** commit=false while dragging (live metrics), true on release. */
  onChange(sessions: Session[], commit: boolean): void;
  renderPopover(s: Session): ReactNode;
}

function overlapsOwn(all: Session[], s: Session): boolean {
  return all.some((x) => x.id !== s.id && x.unitId === s.unitId && x.start < s.end && x.end > s.start);
}

export function Gantt({ units, sessions, settings, lpcd, selectedId, onSelect, onChange, renderPopover }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const drag = useRef<{ id: string; mode: Mode; x0: number; orig: Session; moved: boolean; base: Session[] } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const trackW = Math.max(600, width - LABEL_W);
  const px = trackW / HOURS_PER_WEEK;

  const apply = useCallback((base: Session[], id: string, patch: Partial<Session>): Session[] | null => {
    const next = base.map((x) => (x.id === id ? { ...x, ...patch } : x));
    const s = next.find((x) => x.id === id)!;
    if (s.start < 0 || s.end > HOURS_PER_WEEK || s.end - s.start < 1 || overlapsOwn(next, s)) return null;
    return next;
  }, []);

  useEffect(() => {
    function move(e: PointerEvent) {
      const d = drag.current;
      if (!d) return;
      // Right-to-left timeline: moving the pointer left means later in the week.
      const dh = Math.round(-(e.clientX - d.x0) / px / SNAP) * SNAP;
      if (dh !== 0) d.moved = true;
      const o = d.orig;
      const patch = d.mode === 'move' ? { start: o.start + dh, end: o.end + dh } : d.mode === 'start' ? { start: o.start + dh } : { end: o.end + dh };
      const next = apply(d.base, d.id, patch);
      if (next) onChange(next, false);
    }
    function up() {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      setDragId(null);
      if (d.moved) onChange(sessionsRef.current, true);
      onSelect(d.id);
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [px, apply, onChange, onSelect]);

  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  function startDrag(e: React.PointerEvent, s: Session, mode: Mode) {
    e.stopPropagation();
    e.preventDefault();
    drag.current = { id: s.id, mode, x0: e.clientX, orig: s, moved: false, base: sessions };
    setDragId(s.id);
  }

  function onTrackDouble(e: React.MouseEvent, u: Unit) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const hour = Math.floor((rect.right - e.clientX) / px / settings.slotHours) * settings.slotHours;
    const len = Math.max(settings.slotHours * 2, 4);
    const start = Math.min(hour, HOURS_PER_WEEK - len);
    const s: Session = {
      id: `m-${u.id}-${Date.now()}`,
      unitId: u.id,
      start,
      end: start + len,
      fillHours: u.fillHours,
      flowM3h: u.flowM3h,
      reasons: [{ kind: 'manual', text: 'دور أضافه مدير التوزيع.' }],
      origin: 'manual',
    };
    if (overlapsOwn(sessions, s)) return;
    onChange([...sessions, s], true);
    onSelect(s.id);
  }

  function onKey(e: React.KeyboardEvent, s: Session) {
    let patch: Partial<Session> | null = null;
    if (e.key === 'ArrowLeft') patch = e.shiftKey ? { end: s.end + 1 } : { start: s.start + 1, end: s.end + 1 };
    if (e.key === 'ArrowRight') patch = e.shiftKey ? { end: s.end - 1 } : { start: s.start - 1, end: s.end - 1 };
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      onChange(sessions.filter((x) => x.id !== s.id), true);
      onSelect(null);
      return;
    }
    if (e.key === 'Escape') onSelect(null);
    if (patch) {
      e.preventDefault();
      const next = apply(sessions, s.id, patch);
      if (next) onChange(next, true);
    }
  }

  const nightBands: [number, number][] = [];
  for (let d = 0; d < 7; d++) {
    const a = settings.lowDemandStart, b = settings.lowDemandEnd;
    if (a > b) {
      nightBands.push([d * 24, d * 24 + b]);
      nightBands.push([d * 24 + a, d * 24 + 24]);
    } else nightBands.push([d * 24 + a, d * 24 + b]);
  }

  const selected = sessions.find((x) => x.id === selectedId) ?? null;
  const selRow = selected ? units.findIndex((u) => u.id === selected.unitId) : -1;
  const popW = 360;
  const popStart = selected ? Math.min(Math.max(LABEL_W + selected.start * px, LABEL_W), width - popW - 8) : 0;
  const below = selRow >= 0 && selRow < units.length / 2 + 1;

  return (
    <div className="gantt" ref={wrap}>
      <div className="gantt-head" style={{ gridTemplateColumns: `${LABEL_W}px repeat(7, 1fr)`, height: HEAD_H }}>
        <div className="gantt-label" style={{ fontSize: 12, color: 'var(--ink-3)', paddingTop: 12 }}>الحارة / المحبس</div>
        {DAYS_AR.map((d, i) => {
          const date = parseDate(addDays(settings.weekStart, i)).getUTCDate();
          return (
            <div key={d} className="gantt-day">
              {d} <span className="date">{date}</span>
              <div style={{ position: 'relative', height: 14 }}>
                {[0, 6, 12, 18].map((h) => (
                  <span key={h} style={{ position: 'absolute', insetInlineStart: `${(h / 24) * 100}%`, fontSize: 10, color: 'var(--ink-4)', transform: 'translateX(50%)', fontVariantNumeric: 'tabular-nums' }}>
                    {h ? String(h).padStart(2, '0') : ''}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {units.map((u) => {
        const own = sessions.filter((x) => x.unitId === u.id);
        const l = lpcd.get(u.id);
        return (
          <div key={u.id} className="gantt-row" style={{ gridTemplateColumns: `${LABEL_W}px 1fr` }}>
            <div className="gantt-label">
              <div className="nm">{u.name}</div>
              <div className="sub">
                {u.valveId}، {Math.round(u.elevationM)}م{u.isHigh ? '، مرتفعة' : ''}
                {' '}<span className="tnum" style={{ color: l != null && l < settings.minLpcdWarning ? 'var(--alert)' : 'var(--ink-2)' }}>{n(l, 0)} ل/ف/ي</span>
              </div>
            </div>
            <div className="gantt-track" style={{ height: ROW_H }} onDoubleClick={(e) => onTrackDouble(e, u)} title="دبل كليك لإضافة دور">
              {nightBands.map(([a, b], i) => (
                <div key={i} className="night" style={{ insetInlineStart: a * px, width: (b - a) * px }} />
              ))}
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="dayline" style={{ insetInlineStart: (i + 1) * 24 * px }} />
              ))}
              {own.map((s) => {
                const w = (s.end - s.start) * px;
                return (
                  <div
                    key={s.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`${u.name} ${DAYS_AR[Math.floor(s.start / 24)]} من ${hh(s.start)} إلى ${hh(s.end)}`}
                    className={`bar${u.isHigh ? ' high' : ''}${s.origin === 'manual' ? ' manual' : ''}${s.id === selectedId ? ' selected' : ''}${dragId === s.id ? ' dragging' : ''}`}
                    style={{ insetInlineStart: s.start * px, width: w }}
                    onPointerDown={(e) => startDrag(e, s, 'move')}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => onKey(e, s)}
                    onFocus={() => { if (!drag.current) onSelect(s.id); }}
                  >
                    <div className="fill" style={{ insetInlineStart: 0, width: Math.min(s.fillHours, s.end - s.start) * px }} />
                    {w > 44 && <span className="txt">{hh(s.start).slice(0, 2)}–{hh(s.end).slice(0, 2)}</span>}
                    <span className="h r" onPointerDown={(e) => startDrag(e, s, 'start')} />
                    <span className="h l" onPointerDown={(e) => startDrag(e, s, 'end')} />
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {selected && selRow >= 0 && !dragId && (
        <div
          className="panel"
          style={{
            position: 'absolute', zIndex: 10, width: popW, insetInlineStart: popStart,
            ...(below ? { top: HEAD_H + (selRow + 1) * (ROW_H + 1) + 2 } : { bottom: (units.length - selRow) * (ROW_H + 1) + 2 }),
            boxShadow: '0 6px 24px rgba(29,42,51,.16)',
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {renderPopover(selected)}
        </div>
      )}
    </div>
  );
}
