import { useLayoutEffect, useRef, useState } from 'react';
import { useTip } from './common';
import { n } from './format';
import { monthLabel } from '../engine/time';

function useWidth<T extends HTMLElement>(initial = 600) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(initial);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

function ticks(max: number, count = 4): number[] {
  return Array.from({ length: count + 1 }, (_, i) => (max / count) * i);
}

/* ───────── Horizontal bars with a reference line (lpcd per neighborhood) ───────── */

export interface HBarRow { id: string; label: string; value: number; sub?: string }

export function HBars({ rows, reference, refLabel, unit, highlight, max: forcedMax }: { rows: HBarRow[]; reference?: number; refLabel?: string; unit: string; highlight?: string | null; max?: number }) {
  const tip = useTip();
  const max = forcedMax ?? niceMax(Math.max(...rows.map((r) => r.value), reference ?? 0) * 1.05);
  return (
    <div style={{ position: 'relative' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '190px 1fr', gap: '0 10px' }}>
        <div />
        <div style={{ position: 'relative', height: 18 }}>
          {ticks(max).map((t) => (
            <span key={t} className="hint tnum" style={{ position: 'absolute', insetInlineStart: `${(t / max) * 100}%`, transform: 'translateX(50%)', fontSize: 11 }}>{n(t)}</span>
          ))}
        </div>
        {rows.map((r) => (
          <Row key={r.id}>
            <div style={{ fontSize: 13, padding: '5px 0', fontWeight: highlight === r.id ? 600 : 400 }}>{r.label}{r.sub && <span className="hint"> {r.sub}</span>}</div>
            <div style={{ position: 'relative', borderInlineStart: '1px solid var(--line)' }}>
              {ticks(max).slice(1).map((t) => <span key={t} style={{ position: 'absolute', top: 0, bottom: 0, insetInlineStart: `${(t / max) * 100}%`, width: 1, background: 'var(--line-2)' }} />)}
              <div
                onMouseMove={(e) => tip.show(e, <><div className="t">{r.label}</div><div className="r"><span>{unit}</span><span>{n(r.value, 1)}</span></div></>)}
                onMouseLeave={tip.hide}
                style={{
                  position: 'absolute', top: 6, height: 18, insetInlineStart: 0, width: `${(Math.max(0, r.value) / max) * 100}%`,
                  background: highlight && highlight !== r.id ? 'var(--blue-300)' : 'var(--blue-700)', borderStartEndRadius: 4, borderEndEndRadius: 4,
                }}
              />
              <span className="tnum" style={{ position: 'absolute', top: 6, insetInlineStart: `calc(${(Math.max(0, r.value) / max) * 100}% + 6px)`, fontSize: 12, fontWeight: 500 }}>{n(r.value, 1)}</span>
              {reference != null && <span style={{ position: 'absolute', top: -2, bottom: -2, insetInlineStart: `${(reference / max) * 100}%`, borderInlineStart: '1.5px dashed var(--ink-2)' }} />}
            </div>
          </Row>
        ))}
        {reference != null && (
          <>
            <div />
            <div style={{ position: 'relative', height: 18 }}>
              <span className="hint" style={{ position: 'absolute', insetInlineStart: `${(reference / max) * 100}%`, transform: 'translateX(50%)', whiteSpace: 'nowrap', fontSize: 11.5, color: 'var(--ink-2)' }}>{refLabel}</span>
            </div>
          </>
        )}
      </div>
      {tip.node}
    </div>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

/* ───────── Dumbbell: before vs after per unit ───────── */

export interface DumbbellRow { id: string; label: string; before: number; after: number }

export function Dumbbell({ rows, reference, beforeLabel, afterLabel }: { rows: DumbbellRow[]; reference: number; beforeLabel: string; afterLabel: string }) {
  const tip = useTip();
  const max = niceMax(Math.max(...rows.flatMap((r) => [r.before, r.after]).filter(Number.isFinite), reference) * 1.05);
  const x = (v: number) => `${(v / max) * 100}%`;
  return (
    <div>
      <div className="legend" style={{ marginBottom: 8 }}>
        <span><span className="sw" style={{ background: 'var(--ink-4)', borderRadius: 6, width: 10 }} />{beforeLabel}</span>
        <span><span className="sw" style={{ background: 'var(--blue-800)', borderRadius: 6, width: 10 }} />{afterLabel}</span>
        <span><span className="sw" style={{ borderInlineStart: '1.5px dashed var(--ink-2)', width: 2, height: 12, borderRadius: 0 }} />المعدل المرجعي {n(reference)}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '190px 1fr', gap: '0 10px' }}>
        <div />
        <div style={{ position: 'relative', height: 18 }}>
          {ticks(max).map((t) => <span key={t} className="hint tnum" style={{ position: 'absolute', insetInlineStart: x(t), transform: 'translateX(50%)', fontSize: 11 }}>{n(t)}</span>)}
        </div>
        {rows.map((r) => {
          const lo = Math.min(r.before, r.after), hi = Math.max(r.before, r.after);
          return (
            <Row key={r.id}>
              <div style={{ fontSize: 13, padding: '7px 0' }}>{r.label}</div>
              <div
                style={{ position: 'relative', borderInlineStart: '1px solid var(--line)' }}
                onMouseMove={(e) => tip.show(e, <><div className="t">{r.label}</div><div className="r"><span>{beforeLabel}</span><span>{n(r.before, 1)}</span></div><div className="r"><span>{afterLabel}</span><span>{n(r.after, 1)}</span></div></>)}
                onMouseLeave={tip.hide}
              >
                {ticks(max).slice(1).map((t) => <span key={t} style={{ position: 'absolute', top: 0, bottom: 0, insetInlineStart: x(t), width: 1, background: 'var(--line-2)' }} />)}
                <span style={{ position: 'absolute', top: -2, bottom: -2, insetInlineStart: x(reference), borderInlineStart: '1.5px dashed var(--ink-2)' }} />
                <span style={{ position: 'absolute', top: 16, height: 2, insetInlineStart: x(lo), width: `${((hi - lo) / max) * 100}%`, background: 'var(--blue-300)' }} />
                <span style={{ position: 'absolute', top: 11, width: 12, height: 12, borderRadius: 6, background: 'var(--ink-4)', border: '2px solid #fff', insetInlineStart: `calc(${x(r.before)} - 6px)` }} />
                <span style={{ position: 'absolute', top: 11, width: 12, height: 12, borderRadius: 6, background: 'var(--blue-800)', border: '2px solid #fff', insetInlineStart: `calc(${x(r.after)} - 6px)` }} />
                {/* Label sits outside the pair, next to the "after" dot. Inline-start is the right edge in RTL. */}
                {r.after >= r.before
                  ? <span className="tnum" style={{ position: 'absolute', top: 6, fontSize: 11.5, fontWeight: 600, insetInlineStart: `calc(${x(r.after)} + 10px)` }}>{n(r.after, 0)}</span>
                  : <span className="tnum" style={{ position: 'absolute', top: 6, fontSize: 11.5, fontWeight: 600, insetInlineEnd: `calc(100% - ${x(r.after)} + 10px)` }}>{n(r.after, 0)}</span>}
              </div>
            </Row>
          );
        })}
      </div>
      {tip.node}
    </div>
  );
}

/* ───────── Monthly pumped vs billed (grouped bars, months flow right to left) ───────── */

export interface MonthPair { month: string; pumped: number | null; billed: number | null }

export function MonthlyPair({ data, height = 220 }: { data: MonthPair[]; height?: number }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const tip = useTip();
  const padTop = 12, padBottom = 26, padSide = 44;
  const max = niceMax(Math.max(1, ...data.flatMap((d) => [d.pumped ?? 0, d.billed ?? 0])) * 1.05);
  const plotW = Math.max(100, w - padSide - 8);
  const band = plotW / Math.max(1, data.length);
  const bw = Math.min(18, band * 0.32);
  const y = (v: number) => padTop + (height - padTop - padBottom) * (1 - v / max);
  // RTL: the first (oldest) month sits at the right edge.
  const xc = (i: number) => 8 + plotW - (i + 0.5) * band;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <div className="legend" style={{ marginBottom: 6 }}>
        <span><span className="sw" style={{ background: 'var(--blue-800)' }} />المضخوخ عند مدخل الحارة</span>
        <span><span className="sw" style={{ background: 'var(--blue-300)' }} />المفوتر</span>
        <span className="hint">الشهر بدون مضخوخ: ما في بيانات ضخ إله</span>
      </div>
      <svg className="chart" width={w} height={height}>
        {ticks(max).map((t) => (
          <g key={t}>
            <line className="gridl" x1={8} x2={8 + plotW} y1={y(t)} y2={y(t)} />
            <text x={w - 4} y={y(t) + 4} textAnchor="end">{n(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const c = xc(i);
          const gap = d.pumped != null && d.billed != null && d.pumped > 0 ? (d.pumped - d.billed) / d.pumped : null;
          return (
            <g key={d.month}
              onMouseMove={(e) => tip.show(e, <><div className="t">{monthLabel(d.month)}</div><div className="r"><span>المضخوخ</span><span>{n(d.pumped)} م³</span></div><div className="r"><span>المفوتر</span><span>{d.billed == null ? 'ناقص' : `${n(d.billed)} م³`}</span></div>{gap != null && <div className="r"><span>الفرق</span><span>{n(gap * 100)}%</span></div>}</>)}
              onMouseLeave={tip.hide}>
              <rect x={c - band / 2} y={padTop} width={band} height={height - padTop - padBottom} fill="transparent" />
              {d.pumped != null && <rect x={c} y={y(d.pumped)} width={bw} height={y(0) - y(d.pumped)} rx={2} fill="var(--blue-800)" />}
              {d.billed != null ? <rect x={c - bw - 2} y={y(d.billed)} width={bw} height={y(0) - y(d.billed)} rx={2} fill="var(--blue-300)" />
                : <text x={c - bw / 2 - 2} y={y(0) - 6} textAnchor="middle" style={{ fill: 'var(--warn)', fontSize: 10 }}>ناقص</text>}
              {gap != null && <text className="val" x={c} y={y(Math.max(d.pumped!, d.billed!)) - 5} textAnchor="middle">{n(gap * 100)}%</text>}
              {(band >= 64 || i % 2 === (data.length - 1) % 2) && <text x={c} y={height - 8} textAnchor="middle">{monthLabel(d.month, false)}</text>}
            </g>
          );
        })}
        <line className="axis" x1={8} x2={8 + plotW} y1={y(0)} y2={y(0)} />
      </svg>
      {tip.node}
    </div>
  );
}

/* ───────── Billed history + next-month forecast ───────── */

export function ForecastChart({ data, forecast, height = 200 }: { data: { month: string; value: number | null }[]; forecast: { month: string; value: number } | null; height?: number }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const tip = useTip();
  const all = forecast ? [...data, { month: forecast.month, value: forecast.value }] : data;
  const padTop = 14, padBottom = 26, padSide = 48;
  const vals = all.map((d) => d.value).filter((v): v is number => v != null);
  const max = niceMax(Math.max(1, ...vals) * 1.08);
  const plotW = Math.max(100, w - padSide - 8);
  const step = plotW / Math.max(1, all.length - 1);
  const x = (i: number) => 8 + plotW - i * step;
  const y = (v: number) => padTop + (height - padTop - padBottom) * (1 - v / max);
  const pts = data.map((d, i) => (d.value == null ? null : [x(i), y(d.value)] as const));
  const segs: string[] = [];
  let cur = '';
  pts.forEach((p) => {
    if (!p) { if (cur) segs.push(cur); cur = ''; return; }
    cur += `${cur ? 'L' : 'M'}${p[0]},${p[1]}`;
  });
  if (cur) segs.push(cur);
  const lastIdx = data.length - 1;
  const last = data[lastIdx]?.value;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <svg className="chart" width={w} height={height}>
        {ticks(max).map((t) => (
          <g key={t}><line className="gridl" x1={8} x2={8 + plotW} y1={y(t)} y2={y(t)} /><text x={w - 4} y={y(t) + 4} textAnchor="end">{n(t)}</text></g>
        ))}
        {segs.map((d, i) => <path key={i} d={d} fill="none" stroke="var(--blue-800)" strokeWidth={2} />)}
        {forecast && last != null && (
          <path d={`M${x(lastIdx)},${y(last)}L${x(lastIdx + 1)},${y(forecast.value)}`} fill="none" stroke="var(--blue-800)" strokeWidth={2} strokeDasharray="4 4" />
        )}
        {all.map((d, i) => d.value != null && (
          <g key={d.month} onMouseMove={(e) => tip.show(e, <><div className="t">{monthLabel(d.month)}</div><div className="r"><span>{i === data.length ? 'التوقع' : 'المفوتر'}</span><span>{n(d.value)} م³</span></div></>)} onMouseLeave={tip.hide}>
            <circle cx={x(i)} cy={y(d.value)} r={10} fill="transparent" />
            <circle cx={x(i)} cy={y(d.value)} r={i === data.length ? 5 : 3} fill={i === data.length ? '#fff' : 'var(--blue-800)'} stroke="var(--blue-800)" strokeWidth={2} />
          </g>
        ))}
        {forecast && <text className="val" x={x(lastIdx + 1)} y={y(forecast.value) - 10} textAnchor="middle">{n(forecast.value)}</text>}
        {all.map((d, i) => (i % 2 === (all.length - 1) % 2 ? <text key={d.month} x={x(i)} y={height - 8} textAnchor="middle">{monthLabel(d.month, false)}</text> : null))}
        <line className="axis" x1={8} x2={8 + plotW} y1={y(0)} y2={y(0)} />
      </svg>
      {tip.node}
    </div>
  );
}
