import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { select } from 'd3-selection';
import 'd3-transition';
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
import { ArrowRight, Building2, Database, Factory, Hospital, Hotel, Landmark, Maximize2, Minus, Plus, School } from 'lucide-react';
import { useStore } from '../state/store';
import { useAnalysis, useWorkingSessions } from '../state/useAnalysis';
import { NoData, QualityBadge, useTip } from '../ui/common';
import { n, pct } from '../ui/format';
import { scheduleLpcd } from '../engine/equity';
import { unitInflow } from '../engine/scheduler';
import { addDays, DAYS_AR, hh } from '../engine/time';
import type { Analysis, NeighborhoodStat } from '../engine/analyze';
import type { BigConsumerType, ComplaintType, Session } from '../engine/types';
import { GRADE_LABEL } from '../engine/ingest/quality';
import {
  base, baseP, BH, BW, DETAILS, inBase, LAYERS, METERS_PER_UNIT, PRESSURE_CLASSES, PRESSURE_COLOR, pressureModel, ringsD, terrainUrl,
  type NeighborhoodDetail, type PressureClass,
} from '../ui/basemap';

const COMPLAINT_LABEL: Record<ComplaintType, string> = { no_water: 'ما وصلت المي', low_pressure: 'ضغط ضعيف', break: 'كسر أو تسريب', other: 'غيره' };
const CONSUMER_ICON: Record<BigConsumerType, typeof Hospital> = { hospital: Hospital, school: School, industry: Factory, tourism: Hotel, mosque: Landmark, other: Building2 };
const CONSUMER_LABEL: Record<BigConsumerType, string> = { hospital: 'مستشفى', school: 'مدرسة', industry: 'صناعة', tourism: 'سياحة', mosque: 'مسجد', other: 'غيره' };
const REASON_CHIP: Partial<Record<Session['reasons'][number]['kind'], string>> = {
  night: 'ليلي', gentle: 'تدفق هادي', compensation: 'تعويض', critical: 'مستهلك حرج', grouped: 'محبس مشترك', complaints: 'شكاوى', manual: 'تعديل يدوي',
};
type Layer = 'pipes' | 'houses' | 'complaints' | 'contours';
const LAYER_LABEL: Record<Layer, string> = { pipes: 'شبكة المي التقديرية', houses: 'البيوت حسب الضغط', complaints: 'مواقع الشكاوى', contours: 'خطوط الارتفاع' };

function seeded(id: string) {
  let a = [...id].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 7);
  return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; };
}

export function NeighborhoodPage() {
  const a = useAnalysis();
  const id = useStore((s) => s.focusNb);
  const go = useStore((s) => s.go);
  if (!a) return <NoData what="صفحة الحارة" />;
  const st = id ? a.stats.get(id) : undefined;
  if (!st) {
    return (
      <div className="panel"><div className="empty"><h3>ما في حارة مختارة</h3><p>اختار حارة من الخريطة لتفتح صفحتها.</p><div className="actions"><button className="btn primary" onClick={() => go('map')}>افتح الخريطة</button></div></div></div>
    );
  }
  return <NeighborhoodView key={st.n.id} a={a} st={st} />;
}

function NeighborhoodView({ a, st }: { a: Analysis; st: NeighborhoodStat }) {
  const settings = useStore((s) => s.settings);
  const go = useStore((s) => s.go);
  const openNb = useStore((s) => s.openNb);
  const sessions = useWorkingSessions(a);
  const unit = a.units.find((u) => u.id === st.unitId)!;
  const lpcdAfter = scheduleLpcd(unit, sessions, settings);
  const detail = DETAILS[st.n.id];
  const hasMap = !!detail && inBase(st.n.polygons);
  const model = detail ? pressureModel(detail, st.avgPressure) : null;
  const n0 = st.n;
  const others = [...a.stats.values()];
  const idx = others.findIndex((x) => x.n.id === n0.id);

  const from = addDays(settings.weekStart, -84);
  const complaints = a.ds.complaints.filter((c) => c.neighborhoodId === n0.id && c.date >= from && c.date < settings.weekStart);
  const byType = (Object.keys(COMPLAINT_LABEL) as ComplaintType[]).map((t) => [t, complaints.filter((c) => c.type === t).length] as const).filter(([, c]) => c > 0);
  const mine = sessions.filter((s) => s.unitId === unit.id).sort((x, y) => x.start - y.start);
  const weekM3 = unitInflow(sessions, unit.id);
  const alerts = a.alerts.filter((x) => x.neighborhoodId === n0.id);
  const elevRange = detail ? `${n(detail.entry[2])}–${n(detail.high[2])}` : n(n0.elevationM);

  return (
    <div className="nbpage">
      <div className="nb-head">
        <div>
          <nav className="nb-crumbs" aria-label="مكان الصفحة">
            <button onClick={() => go('map')}>نابلس</button><span>›</span>
            <button onClick={() => go('map')}>{settings.zoneName}</button><span>›</span>
            <span aria-current="page">{n0.name}</span>
          </nav>
          <h1>{n0.name}</h1>
          <div className="sub">
            {n(n0.population)} نسمة، المحبس {n0.valveId}{unit.memberIds.length > 1 ? ` (مشترك مع ${unit.name.replace(n0.name, '').replace(/^ \+ | \+ $/g, '')})` : ''}، {n0.endOfLine ? 'آخر الخط' : 'مش آخر الخط'}
          </div>
        </div>
        <div className="nb-actions">
          <button className="btn" onClick={() => go('map')}><ArrowRight size={15} /> رجوع للخريطة</button>
          <label className="nb-switch">
            <span className="hint">حارة ثانية</span>
            <select value={n0.id} onChange={(e) => openNb(e.target.value)}>
              {others.map((x) => <option key={x.n.id} value={x.n.id}>{x.n.name}</option>)}
            </select>
          </label>
          <div className="seg">
            <button aria-label="الحارة السابقة" onClick={() => openNb(others[(idx - 1 + others.length) % others.length].n.id)}>السابقة</button>
            <button aria-label="الحارة التالية" onClick={() => openNb(others[(idx + 1) % others.length].n.id)}>التالية</button>
          </div>
        </div>
      </div>

      <div className="kpis">
        <div className="kpi">
          <div className="label">لتر/فرد/يوم</div>
          <div className="value" style={{ color: st.lpcdBefore < settings.minLpcdWarning ? 'var(--alert)' : undefined }}>{n(st.lpcdBefore, 1)}</div>
          <div className={`delta ${lpcdAfter > st.lpcdBefore + 1 ? 'good' : ''}`}>مع الجدول الحالي {n(lpcdAfter, 1)}</div>
        </div>
        <div className="kpi">
          <div className="label">متوسط الضغط</div>
          <div className="value">{st.avgPressure == null ? '—' : n(st.avgPressure, 1)}<small>بار</small></div>
          <div className="delta">من قراءات مدخل الحارة</div>
        </div>
        <div className="kpi">
          <div className="label">الارتفاع</div>
          <div className="value">{elevRange}<small>م</small></div>
          <div className="delta">{detail ? `فرق ${n(detail.high[2] - detail.entry[2])} م بين المحبس وأعلى شارع` : 'متوسط الحارة'}</div>
        </div>
        <div className="kpi">
          <div className="label">نسبة الفاقد</div>
          <div className="value" style={{ color: st.lossRate.rate > 0.3 ? 'var(--alert)' : undefined }}>{pct(st.lossRate.rate)}</div>
          <div className="delta">{st.lossRate.source === 'measured' ? 'من المضخوخ والمفوتر' : 'نسبة افتراضية'}</div>
        </div>
        <div className="kpi">
          <div className="label">الشكاوى</div>
          <div className="value">{n(st.complaints4w)}<small>بآخر 4 أسابيع</small></div>
          <div className="delta">{n(st.complaints12w)} بآخر 12 أسبوع</div>
        </div>
      </div>

      <div className="split wide-side">
        <div className="panel">
          {hasMap && model ? (
            <DetailMap st={st} d={detail} model={model} complaints={complaints.map((c) => c.type)} hasTank={n0.hasTank} tank={n0.tankCapacityM3} />
          ) : (
            <div className="empty">التفاصيل الهندسية للحارة (الشوارع والشبكة والارتفاعات) جاهزة لحارات نابلس التجريبية. حدود هالحارة برّا الخريطة المحمّلة.</div>
          )}
        </div>

        <div className="stack" style={{ gap: 12 }}>
          <div className="panel flush">
            <div className="panel-head"><h3>دور المي هالأسبوع</h3><span className="hint">{n(weekM3)} م³ للمحبس</span></div>
            <div className="panel-body">
              {mine.length === 0 ? <div className="hint" style={{ padding: 12 }}>ما في أدوار بالجدول الحالي.</div> : (
                <table className="grid"><tbody>
                  {mine.map((s) => (
                    <tr key={s.id}>
                      <td>{DAYS_AR[Math.floor(s.start / 24) % 7]}</td>
                      <td className="n">{hh(s.start % 24)}–{hh(s.end % 24)}</td>
                      <td className="n">{n(s.end - s.start)} س</td>
                      <td>{s.reasons.map((r) => REASON_CHIP[r.kind]).filter(Boolean).slice(0, 2).map((t) => <span key={t} className="tag" style={{ marginInlineEnd: 4 }}>{t}</span>)}</td>
                    </tr>
                  ))}
                </tbody></table>
              )}
            </div>
          </div>
          <div className="panel">
            <div className="panel-head"><h3>عن الحارة</h3><QualityBadge grade={st.quality.grade} /></div>
            <div className="panel-body stack" style={{ gap: 12 }}>
              <dl className="facts">
                <dt>متوسط الارتفاع</dt><dd>{n(n0.elevationM)} م{unit.isHigh ? '، مرتفعة' : ''}</dd>
                <dt>الخزان</dt><dd>{n0.hasTank ? `نعم، ${n(n0.tankCapacityM3)} م³` : 'لا'}</dd>
                <dt>طول الشبكة</dt><dd>{n(n0.networkLengthM)} م، قطر {n(n0.avgPipeDiameterMm)} مم</dd>
                <dt>زمن الامتلاء</dt><dd>{n(unit.fillHours, 1)} ساعة <span className="hint">(تقدير)</span></dd>
                <dt>الشكاوى (12 أسبوع)</dt><dd>{byType.length ? byType.map(([t, c]) => `${COMPLAINT_LABEL[t]} ${n(c)}`).join('، ') : '—'}</dd>
                <dt>مستهلكين كبار</dt>
                <dd>{st.bigConsumers.length ? st.bigConsumers.map((b) => <div key={b.name}>{b.name} <span className="hint">({n(b.dailyNeedM3, 1)} م³/يوم{b.critical ? '، حرج' : ''})</span></div>) : '—'}</dd>
              </dl>
              {st.quality.notes.length > 0 && <div className="hint">جودة البيانات {GRADE_LABEL[st.quality.grade]}: {st.quality.notes.join('، ')}</div>}
              {alerts.length > 0 && (
                <div className="callout alert" style={{ cursor: 'pointer' }} onClick={() => go('loss')}>
                  <span>{alerts.length} تنبيه فاقد: {alerts.map((x) => x.title).join('؛ ')}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {detail && model && (
        <div className="panel">
          <div className="panel-head">
            <div><h3>مقطع الارتفاع على الخط الرئيسي</h3><div className="hint">من المحبس لأعلى شارع بالحارة. اللون هو الضغط التقديري عند كل نقطة.</div></div>
          </div>
          <div className="panel-body"><ElevationProfile d={detail} model={model} hasTank={n0.hasTank} valve={n0.valveId} /></div>
        </div>
      )}
    </div>
  );
}

// ── The neighborhood map ────────────────────────────────────────────
type Model = ReturnType<typeof pressureModel>;

function DetailMap({ st, d, model, complaints, hasTank, tank }: { st: NeighborhoodStat; d: NeighborhoodDetail; model: Model; complaints: ComplaintType[]; hasTank: boolean; tank: number | null }) {
  const tip = useTip();
  const svgRef = useRef<SVGSVGElement>(null);
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [t, setT] = useState<ZoomTransform>(zoomIdentity);
  const [pxW, setPxW] = useState(800);
  const [layers, setLayers] = useState<Record<Layer, boolean>>({ pipes: true, houses: true, complaints: true, contours: true });

  // Frame: the neighborhood with a margin, at 16:10.
  const vb = useMemo(() => {
    const [x0, y0, x1, y1] = d.bbox;
    const pad = Math.max(x1 - x0, y1 - y0) * 0.1;
    let vx = x0 - pad, vy = y0 - pad, vw = x1 - x0 + 2 * pad, vh = y1 - y0 + 2 * pad;
    const A = 1.6;
    if (vw / vh < A) { const w = vh * A; vx -= (w - vw) / 2; vw = w; } else { const h = vw / A; vy -= (h - vh) / 2; vh = h; }
    return { vx, vy, vw, vh };
  }, [d]);

  const g = useMemo(() => {
    const rings = st.n.polygons.map((r) => r.map(baseP));
    const outline = ringsD(rings);
    const mask = `M${vb.vx - vb.vw},${vb.vy - vb.vh}h${vb.vw * 3}v${vb.vh * 3}h${-vb.vw * 3}Z` + outline;
    // Pipes split into runs of the same pressure class.
    const pipeD: Record<PressureClass, string> = { good: '', ok: '', weak: '', dry: '' };
    const trunkD: Record<PressureClass, string> = { good: '', ok: '', weak: '', dry: '' };
    const addLine = (pts: [number, number, number][], into: Record<PressureClass, string>) => {
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay, ae] = pts[i - 1], [bx, by, be] = pts[i];
        into[model.classAt((ae + be) / 2)] += `M${ax},${ay}L${bx},${by}`;
      }
    };
    for (const p of d.pipes) addLine(p.p, pipeD);
    addLine(d.trunk, trunkD);
    const houseD: Record<PressureClass, string> = { good: '', ok: '', weak: '', dry: '' };
    d.bldgs.forEach(([path, e]) => { houseD[model.classAt(e)] += path; });
    const allHouses = d.bldgs.map((b) => b[0]).join('');
    // Complaints sit on houses: water and pressure complaints on the houses with the weakest
    // estimated pressure, others anywhere. Positions are illustrative; the records have no address.
    const rand = seeded(st.n.id);
    const byPressure = d.bldgs.map((b, i) => ({ i, k: model.at(b[1]) + rand() * 0.6 })).sort((x, y) => x.k - y.k);
    const used = new Set<number>();
    const spots = complaints.map((type) => {
      const pool = type === 'no_water' || type === 'low_pressure' ? byPressure.slice(0, Math.max(3, Math.ceil(byPressure.length * 0.35))) : byPressure;
      let pick = pool[Math.floor(rand() * pool.length)]?.i ?? 0;
      for (let tries = 0; used.has(pick) && tries < 8; tries++) pick = pool[Math.floor(rand() * pool.length)]?.i ?? pick;
      used.add(pick);
      const b = d.bldgs[pick];
      return { type, x: b?.[2] ?? d.entry[0], y: b?.[3] ?? d.entry[1], e: b?.[1] ?? d.entry[2] };
    });
    // Big consumers take the largest buildings.
    const largest = d.bldgs.map((b, i) => ({ i, a: b[4] })).sort((x, y) => y.a - x.a);
    const consumers = st.bigConsumers.map((c, k) => {
      const b = d.bldgs[largest[k * 2]?.i ?? 0];
      return { c, x: b?.[2] ?? d.entry[0], y: b?.[3] ?? d.entry[1] };
    });
    return { outline, mask, pipeD, trunkD, houseD, allHouses, spots, consumers };
  }, [st, d, model, complaints, vb]);

  useEffect(() => {
    const svg = svgRef.current!;
    const z = d3zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, 8])
      .translateExtent([[vb.vx - vb.vw * 0.25, vb.vy - vb.vh * 0.25], [vb.vx + vb.vw * 1.25, vb.vy + vb.vh * 1.25]])
      .on('zoom', (e) => setT(e.transform));
    zoomRef.current = z;
    const s = select(svg).call(z).on('dblclick.zoom', null);
    const ro = new ResizeObserver(() => setPxW(svg.clientWidth || 800));
    ro.observe(svg);
    return () => { s.on('.zoom', null); ro.disconnect(); };
  }, [vb]);

  const zoomBy = (f: number) => { const svg = svgRef.current, z = zoomRef.current; if (svg && z) select(svg).transition().duration(350).call(z.scaleBy, f); };
  const reset = () => { const svg = svgRef.current, z = zoomRef.current; if (svg && z) select(svg).transition().duration(600).call(z.transform, zoomIdentity); };

  const k = t.k;
  const r = pxW / vb.vw; // css px per basemap unit at k = 1
  const u = 1 / (r * k); // one screen pixel in basemap units
  const sx = (x: number) => (t.applyX(x) - vb.vx) * r, sy = (y: number) => (t.applyY(y) - vb.vy) * r;
  const metersPerPx = METERS_PER_UNIT * u;
  const scaleM = [20, 50, 100, 200, 250, 500].find((m) => m / metersPerPx >= 70) ?? 500;
  const show = (e: { clientX: number; clientY: number }, node: ReactNode) => tip.show(e, node);
  const onHouse = (e: React.MouseEvent) => {
    const i = Number((e.target as Element).getAttribute('data-i'));
    if (!Number.isFinite(i)) return;
    const b = d.bldgs[i];
    const bar = model.at(b[1]);
    show(e, <><div className="t">بيت على ارتفاع {n(b[1])} م</div><div className="r"><span>الضغط التقديري</span><span>{n(bar, 1)} بار</span></div><div className="hint">{PRESSURE_CLASSES.find((c) => c.id === model.cls(bar))!.label}</div></>);
  };

  return (
    <>
      <div className="nb-stage">
        <svg ref={svgRef} viewBox={`${vb.vx} ${vb.vy} ${vb.vw} ${vb.vh}`} role="img" aria-label={`خريطة ${st.n.name}`}>
          <rect x={vb.vx - vb.vw} y={vb.vy - vb.vh} width={vb.vw * 3} height={vb.vh * 3} fill="#efece4" />
          <g transform={t.toString()}>
            <image href={terrainUrl} x={0} y={0} width={BW} height={BH} preserveAspectRatio="none" />
            <path d={LAYERS.landFarm} fill="#e7e1c6" opacity={0.55} />
            <path d={LAYERS.landGreen} fill="#cfe0b8" opacity={0.75} />
            <path d={LAYERS.landWood} fill="#bcd3a2" opacity={0.75} />
            {layers.contours && <path className="m-contour" d={LAYERS.contourMinor} style={{ strokeOpacity: 0.5 }} />}
            {layers.contours && <path className="m-contour idx" d={LAYERS.contourIndex} style={{ strokeOpacity: 0.75 }} />}
            <path className="m-bld" d={LAYERS.buildings} />
            <g className="m-roads" style={{ pointerEvents: 'none' }}>
              <path d={LAYERS.roadPath} className="r-path" style={{ strokeWidth: 1 }} />
              <path d={LAYERS.roadService} className="r-case" style={{ strokeWidth: 3.5 }} />
              <path d={LAYERS.roadMinor} className="r-case" style={{ strokeWidth: 5 }} />
              <path d={LAYERS.roadSecondary} className="r-case" style={{ strokeWidth: 7.5 }} />
              <path d={LAYERS.roadMajor} className="r-case major" style={{ strokeWidth: 9.5 }} />
              <path d={LAYERS.roadService} className="r-fill" style={{ strokeWidth: 2.2 }} />
              <path d={LAYERS.roadMinor} className="r-fill" style={{ strokeWidth: 3.4 }} />
              <path d={LAYERS.roadSecondary} className="r-fill" style={{ strokeWidth: 5.5 }} />
              <path d={LAYERS.roadMajor} className="r-fill major" style={{ strokeWidth: 7 }} />
            </g>

            <path d={g.mask} fillRule="evenodd" className="nb-mask" />

            {/* Houses inside the neighborhood */}
            <g onMouseMove={onHouse} onMouseLeave={tip.hide} className="nb-houses">
              {layers.houses
                ? PRESSURE_CLASSES.map((c) => <path key={c.id} d={g.houseD[c.id]} fill={c.color} fillOpacity={0.5} stroke={c.color} strokeOpacity={0.9} strokeWidth={0.8} vectorEffect="non-scaling-stroke" />)
                : <path d={g.allHouses} fill="#bfae97" />}
              {d.bldgs.map((b, i) => <path key={i} d={b[0]} data-i={i} className="nb-house-hit" />)}
            </g>

            {layers.contours && (
              <g className="m-contour-labels" style={{ fontSize: 10 * u, strokeWidth: 3 * u }}>
                {(base.contourLabels as number[][]).map(([x, y, ang, el], i) => (
                  <text key={i} transform={`translate(${x},${y}) rotate(${ang})`} textAnchor="middle" dy={3.4 * u}>{el}</text>
                ))}
              </g>
            )}

            {layers.pipes && (
              <g className="nb-pipes" style={{ pointerEvents: 'none' }}>
                <path d={PRESSURE_CLASSES.map((c) => g.pipeD[c.id]).join('')} className="pipe-case" />
                {PRESSURE_CLASSES.map((c) => <path key={c.id} d={g.pipeD[c.id]} stroke={c.color} className="pipe" />)}
                <path d={PRESSURE_CLASSES.map((c) => g.trunkD[c.id]).join('')} className="trunk-case" />
                {PRESSURE_CLASSES.map((c) => <path key={c.id} d={g.trunkD[c.id]} stroke={c.color} className="trunk" />)}
              </g>
            )}

            <path d={g.outline} className="nb-outline-halo" />
            <path d={g.outline} className="nb-outline" />

            {layers.complaints && g.spots.map((s, i) => (
              <circle
                key={i}
                cx={s.x} cy={s.y} r={5 * u}
                className={`nb-complaint ${s.type}`}
                strokeWidth={1.6 * u}
                onMouseMove={(e) => show(e, <><div className="t">شكوى: {COMPLAINT_LABEL[s.type]}</div><div className="hint">بآخر 12 أسبوع. الموقع تقريبي، السجل ما فيه عنوان.</div></>)}
                onMouseLeave={tip.hide}
              />
            ))}
          </g>
        </svg>

        {/* Markers in screen space */}
        <div className="nb-marker valve" style={{ left: sx(d.entry[0]), top: sy(d.entry[1]) }}
          onMouseMove={(e) => show(e, <><div className="t">المحبس {st.n.valveId}</div><div className="r"><span>الارتفاع</span><span>{n(d.entry[2])} م</span></div><div className="hint">مدخل المي للحارة وعداد المدخل</div></>)} onMouseLeave={tip.hide}>
          <i /><span>المحبس {st.n.valveId}</span>
        </div>
        {hasTank && (
          <div className="nb-marker tank" style={{ left: sx(d.high[0]), top: sy(d.high[1]) }}
            onMouseMove={(e) => show(e, <><div className="t">خزان الحارة</div><div className="r"><span>السعة</span><span>{n(tank)} م³</span></div><div className="r"><span>الارتفاع</span><span>{n(d.high[2])} م</span></div></>)} onMouseLeave={tip.hide}>
            <Database size={13} /><span>خزان {n(tank)} م³</span>
          </div>
        )}
        {!hasTank && (
          <div className="nb-marker high" style={{ left: sx(d.high[0]), top: sy(d.high[1]) }}>
            <i /><span>أعلى شارع {n(d.high[2])} م</span>
          </div>
        )}
        {g.consumers.map(({ c, x, y }) => {
          const Icon = CONSUMER_ICON[c.type];
          return (
            <div key={c.name} className={`nb-marker consumer${c.critical ? ' critical' : ''}`} style={{ left: sx(x), top: sy(y) }}
              onMouseMove={(e) => show(e, <><div className="t">{c.name}</div><div className="r"><span>{CONSUMER_LABEL[c.type]}</span><span>{n(c.dailyNeedM3, 1)} م³/يوم</span></div>{c.critical && <div className="hint">مستهلك حرج، حصته محجوزة أول إشي</div>}</>)} onMouseLeave={tip.hide}>
              <Icon size={13} /><span>{c.name}</span>
            </div>
          );
        })}

        <div className="m-ctrl">
          <button onClick={() => zoomBy(1.6)} aria-label="تكبير"><Plus size={16} /></button>
          <button onClick={() => zoomBy(1 / 1.6)} aria-label="تصغير"><Minus size={16} /></button>
          <button onClick={reset} aria-label="كل الحارة"><Maximize2 size={14} /></button>
        </div>
        <div className="m-foot">
          <div className="m-scale"><i style={{ width: scaleM / metersPerPx }} /><span>{scaleM} م</span></div>
          <div className="m-attr">{base.attribution}</div>
        </div>
      </div>

      <div className="panel-body nb-legend">
        <div className="nb-layers" role="group" aria-label="طبقات الخريطة">
          {(Object.keys(LAYER_LABEL) as Layer[]).map((l) => (
            <label key={l}><input type="checkbox" checked={layers[l]} onChange={(e) => setLayers({ ...layers, [l]: e.target.checked })} />{LAYER_LABEL[l]}</label>
          ))}
        </div>
        <div className="nb-keys">
          {PRESSURE_CLASSES.map((c) => <span key={c.id}><i style={{ background: c.color }} />{c.label}</span>)}
          <span><i className="dot" />شكوى</span>
        </div>
        <p className="hint">
          الشبكة مرسومة على الشوارع الحقيقية للحارة كتقريب، مش مخطط البلدية. الضغط تقدير توضيحي: بيقل كل ما طلع الشارع لفوق عن المحبس، ومتوسطه هو المقاس عند المدخل ({st.avgPressure == null ? 'افتراضي 2' : n(st.avgPressure, 1)} بار).
        </p>
      </div>
      {tip.node}
    </>
  );
}

// ── Elevation along the trunk main ──────────────────────────────────
function ElevationProfile({ d, model, hasTank, valve }: { d: NeighborhoodDetail; model: Model; hasTank: boolean; valve: string }) {
  const tip = useTip();
  const [hover, setHover] = useState<number | null>(null);
  const W = 860, H = 230, m = { l: 48, r: 18, t: 22, b: 34 };
  const pts = d.profile;
  const maxD = Math.max(1, pts[pts.length - 1][0]);
  const es = pts.map((p) => p[1]);
  const step = [10, 20, 25, 50, 100].find((s) => (Math.max(...es) - Math.min(...es)) / s <= 5) ?? 100;
  const y0 = Math.floor((Math.min(...es) - step * 0.4) / step) * step, y1 = Math.ceil((Math.max(...es) + step * 0.3) / step) * step;
  const X = (v: number) => m.l + (v / maxD) * (W - m.l - m.r);
  const Y = (v: number) => H - m.b - ((v - y0) / (y1 - y0)) * (H - m.t - m.b);
  const xStep = [100, 200, 250, 500, 1000].find((s) => maxD / s <= 7) ?? 1000;
  const yTicks: number[] = []; for (let v = y0; v <= y1; v += step) yTicks.push(v);
  const xTicks: number[] = []; for (let v = 0; v <= maxD; v += xStep) xTicks.push(v);
  const line = pts.map(([dd, e], i) => `${i ? 'L' : 'M'}${X(dd).toFixed(1)},${Y(e).toFixed(1)}`).join('');
  // One filled band per run of the same pressure class, so the area has no seams.
  const runs: { cls: PressureClass; pts: [number, number][] }[] = [];
  for (let i = 1; i < pts.length; i++) {
    const cls = model.classAt((pts[i - 1][1] + pts[i][1]) / 2);
    const last = runs[runs.length - 1];
    if (last?.cls === cls) last.pts.push(pts[i]);
    else runs.push({ cls, pts: [pts[i - 1], pts[i]] });
  }
  const bands = runs.map(({ cls, pts: rp }) => ({
    cls,
    d: `M${X(rp[0][0])},${H - m.b}` + rp.map(([dd, e]) => `L${X(dd).toFixed(1)},${Y(e).toFixed(1)}`).join('') + `L${X(rp[rp.length - 1][0])},${H - m.b}Z`,
  }));
  const fmtD = (v: number) => (xStep >= 500 && v ? `${n(v / 1000, 1)} كم` : `${n(v)} م`);

  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    const vx = ((e.clientX - box.left) / box.width) * W;
    const dist = ((vx - m.l) / (W - m.l - m.r)) * maxD;
    let best = 0;
    pts.forEach((p, i) => { if (Math.abs(p[0] - dist) < Math.abs(pts[best][0] - dist)) best = i; });
    setHover(best);
    const [dd, el] = pts[best];
    const bar = model.at(el);
    tip.show(e, <><div className="t">{fmtD(dd)} من المحبس</div><div className="r"><span>الارتفاع</span><span>{n(el)} م</span></div><div className="r"><span>الضغط التقديري</span><span>{n(bar, 1)} بار</span></div></>);
  };

  return (
    <>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="مقطع الارتفاع من المحبس لأعلى شارع">
        {yTicks.map((v) => <g key={v}><line className="gridl" x1={m.l} x2={W - m.r} y1={Y(v)} y2={Y(v)} /><text x={m.l - 8} y={Y(v) + 4} textAnchor="end">{n(v)}</text></g>)}
        <text x={m.l - 8} y={m.t - 8} textAnchor="end">م</text>
        {bands.map((b, i) => <path key={i} d={b.d} fill={PRESSURE_COLOR[b.cls]} fillOpacity={0.78} />)}
        <path d={line} fill="none" stroke="var(--ink)" strokeWidth={2} strokeLinejoin="round" />
        <line className="axis" x1={m.l} x2={W - m.r} y1={H - m.b} y2={H - m.b} />
        {xTicks.map((v) => <text key={v} x={X(v)} y={H - m.b + 16} textAnchor="middle">{fmtD(v)}</text>)}
        <g>
          <circle cx={X(0)} cy={Y(pts[0][1])} r={5} fill="var(--blue-800)" stroke="#fff" strokeWidth={2} />
          <text className="lbl halo" x={X(0) + 6} y={Y(pts[0][1]) - 24}>المحبس {valve}، {n(pts[0][1])} م</text>
          <circle cx={X(maxD)} cy={Y(pts[pts.length - 1][1])} r={5} fill="var(--ink)" stroke="#fff" strokeWidth={2} />
          <text className="lbl halo" x={X(maxD) - 8} y={Y(pts[pts.length - 1][1]) - 12} textAnchor="end">{hasTank ? 'الخزان' : 'أعلى شارع'}، {n(pts[pts.length - 1][1])} م</text>
        </g>
        {hover != null && (
          <g pointerEvents="none">
            <line x1={X(pts[hover][0])} x2={X(pts[hover][0])} y1={m.t} y2={H - m.b} stroke="var(--ink-3)" strokeDasharray="3 3" />
            <circle cx={X(pts[hover][0])} cy={Y(pts[hover][1])} r={4.5} fill="#fff" stroke="var(--ink)" strokeWidth={2} />
          </g>
        )}
        <rect x={m.l} y={m.t} width={W - m.l - m.r} height={H - m.t - m.b} fill="transparent" onMouseMove={onMove} onMouseLeave={() => { setHover(null); tip.hide(); }} />
      </svg>
      <div className="hint" style={{ marginTop: 6 }}>المسافة على طول الشارع من المحبس. الارتفاعات من بيانات التضاريس، والضغط تقدير توضيحي.</div>
      {tip.node}
    </>
  );
}

