import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { select } from 'd3-selection';
import 'd3-transition';
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import { Minus, Plus, Maximize2 } from 'lucide-react';
import { useStore } from '../state/store';
import { useAnalysis } from '../state/useAnalysis';
import { NoData, PageHead, useTip } from '../ui/common';
import { n } from '../ui/format';
import type { Analysis, NeighborhoodStat } from '../engine/analyze';
import { GRADE_LABEL } from '../engine/ingest/quality';
import { areas, base, baseP, BH, BW, EXT, mx, my, ringsD, terrainUrl, type BBox, type XY } from '../ui/basemap';

const RAMP = ['#d9e7f0', '#c2d8e6', '#92bbd3', '#5e97ba', '#2f6f93', '#0e4a6b'];
type Metric = 'lpcd' | 'loss' | 'complaints';
type Level = 'city' | 'zone' | 'nb';
const METRIC_LABEL: Record<Metric, string> = { lpcd: 'لتر/فرد/يوم', loss: 'نسبة الفاقد', complaints: 'عدد الشكاوى (4 أسابيع)' };
const metersPerUnit = (lonSpan: number, latMid: number, width: number) => (lonSpan * 111320 * Math.cos((latMid * Math.PI) / 180)) / width;
function bboxOf(rings: XY[][]): BBox {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (const [x, y] of r) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
}
function centroid(rings: XY[][]): XY {
  // Area-weighted centroid of the largest ring: good enough to hang a label on.
  let best: XY = [0, 0], bestA = -1;
  for (const r of rings) {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < r.length - 1; i++) {
      const f = r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
      a += f; cx += (r[i][0] + r[i + 1][0]) * f; cy += (r[i][1] + r[i + 1][1]) * f;
    }
    if (Math.abs(a) > bestA) { bestA = Math.abs(a); best = a ? [cx / (3 * a), cy / (3 * a)] : r[0]; }
  }
  return best;
}
// Outer rings only, without slivers: cells that almost touch leave tiny gaps we do not want drawn.
function mpRings(mp: MultiPolygon, P: (p: number[]) => XY): XY[][] {
  const rings = mp.map((poly) => poly[0].map(P));
  const area = (r: XY[]) => Math.abs(r.reduce((s, p, i) => (i ? s + (r[i - 1][0] * p[1] - p[0] * r[i - 1][1]) : s), 0)) / 2;
  const max = Math.max(0, ...rings.map(area));
  return rings.filter((r) => area(r) > max * 0.02);
}

export function MapPage() {
  const a = useAnalysis();
  if (!a) return <NoData what="خريطة المنطقة" />;
  return <MapView a={a} />;
}

function MapView({ a }: { a: Analysis }) {
  const settings = useStore((s) => s.settings);
  const [metric, setMetric] = useState<Metric>('lpcd');
  const tip = useTip();

  const stats = useMemo(() => [...a.stats.values()], [a]);
  const value = (st: NeighborhoodStat): number => metric === 'lpcd' ? st.lpcdBefore : metric === 'loss' ? st.lossRate.rate * 100 : st.complaints4w;
  const vals = stats.map(value).filter(Number.isFinite);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const color = (v: number) => {
    if (!Number.isFinite(v)) return '#eceae5';
    const t = hi > lo ? (v - lo) / (hi - lo) : 0.5;
    return RAMP[Math.min(RAMP.length - 1, Math.floor(t * RAMP.length))];
  };
  const fmtV = (v: number) => (metric === 'loss' ? `${n(v)}%` : metric === 'lpcd' ? n(v, 1) : n(v));

  // ── Geometry, computed once per dataset ──
  const geo = useMemo(() => {
    const all = stats.flatMap((s) => s.n.polygons.flat());
    if (!all.length) return null;
    const onBase = all.every(([lon, lat]) => lon > EXT.w && lon < EXT.e && lat > EXT.s && lat < EXT.n);
    let W = BW, H = BH, P = baseP, mPerU = metersPerUnit(EXT.e - EXT.w, (EXT.s + EXT.n) / 2, BW);
    if (!onBase) {
      // Uploaded boundaries outside the bundled basemap: fit them on a plain canvas.
      const lons = all.map((p) => p[0]), lats = all.map((p) => p[1]);
      const w = Math.min(...lons), e = Math.max(...lons), s = Math.min(...lats), nn = Math.max(...lats);
      const padX = (e - w) * 0.08, padY = (nn - s) * 0.08;
      const x0 = mx(w - padX), y0 = my(nn + padY);
      const sc = 1000 / (mx(e + padX) - x0);
      W = 1000; H = Math.max(300, (my(s - padY) - y0) * sc);
      P = ([lon, lat]) => [(mx(lon) - x0) * sc, (my(lat) - y0) * sc];
      mPerU = metersPerUnit(e - w + 2 * padX, (s + nn) / 2, W);
    }
    const nbs = stats.map((st) => {
      const rings = st.n.polygons.map((r) => r.map(P));
      return { st, rings, d: ringsD(rings), c: centroid(rings), bbox: bboxOf(rings) };
    });
    const nbPolys: Polygon[] = stats.flatMap((st) => st.n.polygons.map((r) => [r as [number, number][]]));
    let zoneMP: MultiPolygon = [];
    try { zoneMP = polygonClipping.union(nbPolys[0], ...nbPolys.slice(1)); } catch { zoneMP = nbPolys; }
    const zoneRings = mpRings(zoneMP, P);
    const zone = { d: ringsD(zoneRings), c: centroid(zoneRings), bbox: bboxOf(zoneRings) };
    const others = onBase
      ? areas.zones.filter((z) => !z.hasData).map((z) => {
          let mp: MultiPolygon = [[z.ring as [number, number][]]];
          try { mp = polygonClipping.difference(mp, zoneMP); } catch { /* keep the raw outline */ }
          const rings = mpRings(mp, P);
          return { id: z.id, name: z.name, d: ringsD(rings), c: centroid(rings) };
        })
      : [];
    const cityBox = onBase ? bboxOf(areas.zones.map((z) => z.ring.map(P))) : zone.bbox;
    const mask = `M-${W},-${H}H${2 * W}V${2 * H}H-${W}Z` + zone.d;
    return { onBase, W, H, P, mPerU, nbs, zone, others, cityBox, mask };
  }, [stats]);

  if (!geo) {
    return (
      <>
        <PageHead title={`خريطة ${settings.zoneName}`} sub="الحارات ملوّنة حسب المؤشر المختار." />
        <div className="panel"><div className="panel-body"><div className="empty">ملف الحارات ما فيه حدود (geometry). ارفع نسخة GeoJSON لتظهر الخريطة، والأرقام موجودة بباقي الصفحات.</div></div></div>
      </>
    );
  }
  return <MapCanvas key={geo.onBase ? 'base' : 'plain'} a={a} geo={geo} metric={metric} setMetric={setMetric} value={value} color={color} fmtV={fmtV} lo={lo} hi={hi} tip={tip} />;
}

interface Geo {
  onBase: boolean; // the boundaries sit on the bundled Nablus basemap
  W: number; H: number; mPerU: number;
  nbs: { st: NeighborhoodStat; rings: XY[][]; d: string; c: XY; bbox: BBox }[];
  zone: { d: string; c: XY; bbox: BBox };
  others: { id: string; name: string; d: string; c: XY }[];
  cityBox: BBox; mask: string;
}

interface CanvasProps {
  a: Analysis; geo: Geo; metric: Metric; setMetric(m: Metric): void;
  value(st: NeighborhoodStat): number; color(v: number): string; fmtV(v: number): string; lo: number; hi: number;
  tip: ReturnType<typeof useTip>;
}

function MapCanvas({ a, geo, metric, setMetric, value, color, fmtV, lo, hi, tip }: CanvasProps) {
  const settings = useStore((s) => s.settings);
  const { W, H } = geo;
  const svgRef = useRef<SVGSVGElement>(null);
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [t, setT] = useState<ZoomTransform>(zoomIdentity);
  const focusNb = useStore((s) => s.focusNb);
  const openNb = useStore((s) => s.openNb);
  // Coming back from a neighborhood page: start on that neighborhood and pull back to the zone.
  const back = useRef(geo.nbs.find((x) => x.st.n.id === focusNb) ?? null);
  const openTimer = useRef<number | undefined>(undefined);
  const [level, setLevel] = useState<Level>(back.current || !geo.onBase ? 'zone' : 'city');
  const [sel, setSel] = useState<string | null>(null);
  const [pxW, setPxW] = useState(900);

  const fitT = useCallback((b: BBox, pad: number) => {
    const bw = Math.max(b[2] - b[0], 1), bh = Math.max(b[3] - b[1], 1);
    const k = Math.min(40, Math.max(1, Math.min(W / bw, H / bh) * (1 - 2 * pad)));
    return zoomIdentity.translate(W / 2 - k * (b[0] + b[2]) / 2, H / 2 - k * (b[1] + b[3]) / 2).scale(k);
  }, [W, H]);

  const fly = useCallback((b: BBox, pad: number, ms = 1150) => {
    const svg = svgRef.current, z = zoomRef.current;
    if (!svg || !z) return;
    const target = fitT(b, pad);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) select(svg).call(z.transform, target);
    else select(svg).transition().duration(ms).call(z.transform, target);
  }, [fitT]);

  useEffect(() => {
    const svg = svgRef.current!;
    const z = d3zoom<SVGSVGElement, unknown>()
      .scaleExtent([1, 40])
      .translateExtent([[-W * 0.1, -H * 0.1], [W * 1.1, H * 1.1]])
      .on('zoom', (e) => setT(e.transform));
    zoomRef.current = z;
    const s = select(svg).call(z).on('dblclick.zoom', null);
    if (back.current) {
      s.call(z.transform, fitT(back.current.bbox, 0.22));
      const id = window.setTimeout(() => s.transition().duration(1000).call(z.transform, fitT(geo.zone.bbox, 0.06)), 80);
      openTimer.current = id;
    } else s.call(z.transform, fitT(geo.onBase ? geo.cityBox : geo.zone.bbox, geo.onBase ? 0.02 : 0.06));
    const ro = new ResizeObserver(() => setPxW(svg.clientWidth || 900));
    ro.observe(svg);
    return () => { s.on('.zoom', null); ro.disconnect(); window.clearTimeout(openTimer.current); };
  }, [W, H, geo, fitT]);

  const toCity = () => { setLevel(geo.onBase ? 'city' : 'zone'); setSel(null); fly(geo.onBase ? geo.cityBox : geo.zone.bbox, geo.onBase ? 0.02 : 0.06); };
  const toZone = () => { setLevel('zone'); setSel(null); fly(geo.zone.bbox, 0.06); };
  const toNb = (id: string) => {
    const nb = geo.nbs.find((x) => x.st.n.id === id);
    if (!nb) return;
    // Fly into the neighborhood, then open its own page.
    setLevel('nb'); setSel(id); fly(nb.bbox, 0.22, 850);
    window.clearTimeout(openTimer.current);
    openTimer.current = window.setTimeout(() => openNb(id), 900);
  };
  const zoomBy = (f: number) => { const svg = svgRef.current, z = zoomRef.current; if (svg && z) select(svg).transition().duration(350).call(z.scaleBy, f); };

  const k = t.k;
  const inside = level !== 'city';
  const roadW = (w: number) => w * Math.min(2.8, Math.pow(k, 0.5));
  const ranked = [...geo.nbs].sort((x, y) => value(x.st) - value(y.st));
  const selected = sel ? a.stats.get(sel) ?? null : null;

  // The basemap never changes: build its elements once.
  const basemap = useMemo(() => {
    if (!geo.onBase) return null;
    const L = base.layers as Record<string, string>;
    return (
      <>
        <image href={terrainUrl} x={0} y={0} width={BW} height={BH} preserveAspectRatio="none" />
        <path d={L.landFarm} fill="#e7e1c6" opacity={0.55} />
        <path d={L.landGreen} fill="#cfe0b8" opacity={0.7} />
        <path d={L.landWood} fill="#bcd3a2" opacity={0.7} />
        <path d={L.landCemetery} fill="#d6d8c8" opacity={0.8} />
        <path d={L.urban} fill="#ece3d6" opacity={0.6} />
      </>
    );
  }, [geo.onBase]);
  const basemapOver = useMemo(() => {
    if (!geo.onBase) return null;
    const L = base.layers as Record<string, string>;
    return (
      <g style={{ pointerEvents: 'none' }}>
        <path className="m-contour" d={L.contourMinor} />
        <path className="m-contour idx" d={L.contourIndex} />
        <path className="m-bld" d={L.buildings} />
      </g>
    );
  }, [geo.onBase]);

  const L = base.layers as Record<string, string>;
  const roads = geo.onBase && (
    <g className="m-roads" style={{ pointerEvents: 'none' }}>
      <path d={L.roadPath} className="r-path" style={{ strokeWidth: roadW(0.6) }} />
      <path d={L.roadService} className="r-case" style={{ strokeWidth: roadW(1) }} />
      <path d={L.roadMinor} className="r-case" style={{ strokeWidth: roadW(1.3) }} />
      <path d={L.roadSecondary} className="r-case" style={{ strokeWidth: roadW(2.2) }} />
      <path d={L.roadMajor} className="r-case major" style={{ strokeWidth: roadW(3.2) }} />
      <path d={L.roadService} className="r-fill" style={{ strokeWidth: roadW(0.5) }} />
      <path d={L.roadMinor} className="r-fill" style={{ strokeWidth: roadW(0.75) }} />
      <path d={L.roadSecondary} className="r-fill" style={{ strokeWidth: roadW(1.5) }} />
      <path d={L.roadMajor} className="r-fill major" style={{ strokeWidth: roadW(2.3) }} />
    </g>
  );

  // Screen-space helpers.

  const r = pxW / W; // css px per viewBox unit
  const pxPerUnit = r * k;
  const scale = (() => {
    const mPerPx = geo.mPerU / pxPerUnit;
    const nice = [50, 100, 200, 250, 500, 1000, 2000, 5000].find((m) => m / mPerPx >= 70) ?? 5000;
    return { m: nice, px: nice / mPerPx };
  })();
  const sx = (p: XY) => t.applyX(p[0]) * r, sy = (p: XY) => t.applyY(p[1]) * r;
  const view = { x: -t.x / k, y: -t.y / k, w: W / k, h: H / k };
  const zoneName = settings.zoneName;
  const nbInfo = (st: NeighborhoodStat) => (
    <><div className="t">{st.n.name}</div><div className="r"><span>{METRIC_LABEL[metric]}</span><span>{fmtV(value(st))}</span></div><div className="hint">اكبس لتفتح صفحة الحارة</div></>
  );

  return (
    <>
      <PageHead title={`خريطة ${level === 'city' ? 'نابلس' : zoneName}`} sub={level === 'city' ? 'مناطق الضغط بالمدينة. اكبس على المنطقة لتدخل عليها وتشوف حاراتها.' : `الحارات ملوّنة حسب ${METRIC_LABEL[metric]}. الأفتح هو الأقل. اكبس على حارة لتفتح صفحتها.`}>
        <div className="seg" role="group" aria-label="المؤشر">
          {(Object.keys(METRIC_LABEL) as Metric[]).map((m) => (
            <button key={m} aria-pressed={metric === m} onClick={() => setMetric(m)}>{m === 'complaints' ? 'الشكاوى' : METRIC_LABEL[m]}</button>
          ))}
        </div>
      </PageHead>
      <div className="split wide-side">
        <div className="panel">
          <div className="map-stage" data-level={level}>
            <svg
              ref={svgRef}
              viewBox={`0 0 ${W} ${H}`}
              style={{ aspectRatio: `${W} / ${H}` }}
              role="img"
              aria-label={level === 'city' ? 'خريطة مناطق الضغط في نابلس' : `خريطة حارات ${zoneName}`}
            >
              <rect x={-W} y={-H} width={W * 3} height={H * 3} fill="#efece4" />
              <g transform={t.toString()}>
                {basemap}

                {/* Neighborhood choropleth: tints the ground, streets and buildings stay on top */}
                <g className={`m-nbs${geo.onBase ? ' blend' : ''}`} style={{ opacity: inside ? 1 : 0, pointerEvents: inside ? 'auto' : 'none' }}>
                  {geo.nbs.map(({ st, d }) => (
                    <path
                      key={st.n.id}
                      d={d}
                      className={`m-nb${sel === st.n.id ? ' sel' : ''}${sel && sel !== st.n.id ? ' dim' : ''}`}
                      fill={color(value(st))}
                      onClick={() => toNb(st.n.id)}
                      onMouseMove={(e) => tip.show(e, nbInfo(st))}
                      onMouseLeave={tip.hide}
                    />
                  ))}
                </g>

                {basemapOver}
                {roads}

                {/* Other pressure zones: outlines only, no data in the pilot */}
                {geo.others.map((z) => (
                  <path
                    key={z.id}
                    d={z.d}
                    className="m-zone-other"
                    onMouseMove={(e) => tip.show(e, <><div className="t">{z.name}</div><div className="hint">ما في بيانات بالتجربة</div></>)}
                    onMouseLeave={tip.hide}
                  />
                ))}

                {/* Everything outside the active zone fades back when we are inside it */}
                <path d={geo.mask} fillRule="evenodd" className="m-mask" style={{ opacity: inside ? 0.62 : 0 }} />

                {/* Neighborhood borders */}
                <g style={{ opacity: inside ? 1 : 0, pointerEvents: 'none' }} className="m-nbs">
                  {geo.nbs.map(({ st, d }) => <path key={st.n.id} d={d} className={`m-nb-edge${sel === st.n.id ? ' sel' : ''}`} />)}
                </g>

                {/* The active zone */}
                <path d={geo.zone.d} className="m-zone-halo" />
                <path
                  d={geo.zone.d}
                  className="m-zone"
                  style={{ fillOpacity: inside ? 0 : 0.22, pointerEvents: inside ? 'none' : 'auto' }}
                  onClick={toZone}
                  onMouseMove={(e) => tip.show(e, <><div className="t">{zoneName}</div><div className="hint">{geo.nbs.length} حارات. اكبس لتدخل على المنطقة</div></>)}
                  onMouseLeave={tip.hide}
                />

                {/* Street and contour labels live in map space so they follow the streets */}
                {geo.onBase && k >= 2.4 && (
                  <g className="m-street-labels" style={{ fontSize: 11 / (k * r), strokeWidth: 3 / (k * r) }}>
                    {base.streets.map((s, i) => (
                      <g key={i}>
                        <path id={`st-${i}`} d={s.d} fill="none" stroke="none" />
                        <text dy={3.8 / (k * r)}><textPath href={`#st-${i}`} startOffset="50%" textAnchor="middle">{s.name}</textPath></text>
                      </g>
                    ))}
                  </g>
                )}
                {geo.onBase && k >= 1.6 && (
                  <g className="m-contour-labels" style={{ fontSize: 9 / (k * r), strokeWidth: 2.5 / (k * r) }}>
                    {(base.contourLabels as number[][]).map(([x, y, ang, el], i) => (
                      <text key={i} transform={`translate(${x},${y}) rotate(${ang})`} textAnchor="middle" dy={3 / (k * r)}>{el}</text>
                    ))}
                  </g>
                )}
              </g>

              {/* Screen-space labels */}
              <g className="m-labels" direction="rtl" transform={`scale(${1 / r})`}>
                {level === 'city' && (
                  <>
                    {geo.others.map((z) => (
                      <text key={z.id} className="m-zlabel other" x={sx(z.c)} y={sy(z.c)} textAnchor="middle">{z.name}</text>
                    ))}
                    <g className="m-zpin" transform={`translate(${sx(geo.zone.c)},${sy(geo.zone.c)})`} onClick={toZone}>
                      <rect x={-78} y={-19} width={156} height={38} rx={19} />
                      <text y={-2} textAnchor="middle" className="a">{zoneName}</text>
                      <text y={12} textAnchor="middle" className="b">{geo.nbs.length} حارات، اكبس للدخول</text>
                    </g>
                  </>
                )}
                {inside && geo.nbs.map(({ st, c }) => {
                  if (sel && sel !== st.n.id && k > 6) return null;
                  const v = value(st);
                  return (
                    <g key={st.n.id} className={`m-nlabel${sel === st.n.id ? ' sel' : ''}`} transform={`translate(${sx(c)},${sy(c)})`}>
                      <text y={-2} textAnchor="middle" className="a">{st.n.name}</text>
                      <text y={13} textAnchor="middle" className="b">{fmtV(v)}</text>
                    </g>
                  );
                })}
              </g>
            </svg>

            {/* Breadcrumb */}
            <nav className="m-crumbs" aria-label="مستوى الخريطة">
              {geo.onBase && <button onClick={toCity} aria-current={level === 'city' ? 'page' : undefined}>نابلس</button>}
              {geo.onBase && level !== 'city' && <span>›</span>}
              {level !== 'city' && <button onClick={toZone} aria-current={level === 'zone' ? 'page' : undefined}>{zoneName}</button>}
              {level === 'nb' && selected && (<><span>›</span><button aria-current="page">{selected.n.name}</button></>)}
            </nav>

            {/* Zoom controls */}
            <div className="m-ctrl">
              <button onClick={() => zoomBy(1.6)} aria-label="تكبير"><Plus size={16} /></button>
              <button onClick={() => zoomBy(1 / 1.6)} aria-label="تصغير"><Minus size={16} /></button>
              <button onClick={toCity} aria-label="كل المدينة"><Maximize2 size={14} /></button>
            </div>

            {/* Inset: where we are in the city */}
            {geo.onBase && (
              <button className={`m-inset${k > 1.35 ? ' on' : ''}`} onClick={toCity} aria-label="ارجع لخريطة المدينة" tabIndex={k > 1.35 ? 0 : -1}>
                <svg viewBox={`0 0 ${W} ${H}`}>
                  <image href={terrainUrl} x={0} y={0} width={BW} height={BH} preserveAspectRatio="none" />
                  <path d={L.urban} fill="#e4d9c8" />
                  <path d={L.roadMajor} fill="none" stroke="#c99a52" strokeWidth={4} />
                  {geo.others.map((z) => <path key={z.id} d={z.d} fill="none" stroke="#8a8f94" strokeWidth={3} strokeDasharray="10 8" />)}
                  <path d={geo.zone.d} fill="rgba(14,74,107,.3)" stroke="#0e4a6b" strokeWidth={5} />
                  <rect x={view.x} y={view.y} width={view.w} height={view.h} fill="rgba(181,68,27,.08)" stroke="#b5441b" strokeWidth={Math.max(5, 10 / Math.sqrt(k))} />
                </svg>
                <span>نابلس</span>
              </button>
            )}

            {/* Scale and attribution */}
            <div className="m-foot">
              <div className="m-scale"><i style={{ width: scale.px }} /><span>{scale.m >= 1000 ? `${scale.m / 1000} كم` : `${scale.m} م`}</span></div>
              {geo.onBase && <div className="m-attr">{base.attribution}</div>}
            </div>
          </div>

          <div className="panel-body" style={{ borderTop: '1px solid var(--line-2)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
              <div className="ramp" style={{ opacity: inside ? 1 : 0.45 }}>
                <span>{METRIC_LABEL[metric]}</span>
                <div>
                  <div className="steps">{RAMP.map((c) => <span key={c} style={{ background: c }} />)}</div>
                  <div className="ends"><span>{fmtV(lo)}</span><span>{fmtV(hi)}</span></div>
                </div>
              </div>
              <p className="hint" style={{ maxWidth: 520 }}>
                {metric === 'lpcd' && (settings.deliveredDefinition === 'measured' ? 'لتر/فرد/يوم = المي المقاسة عند مدخل الحارة بآخر 4 أسابيع ÷ السكان.' : 'لتر/فرد/يوم = الاستهلاك المفوتر لآخر شهر ÷ السكان.')}
                {metric === 'loss' && 'نسبة الفاقد = (المضخوخ − المفوتر) ÷ المضخوخ للأشهر اللي فيها الرقمين.'}
                {metric === 'complaints' && 'عدد الشكاوى المسجلة بآخر 4 أسابيع قبل أسبوع الجدول.'}
                {' '}حدود الحارات ومناطق الضغط تقريبية.
              </p>
            </div>
          </div>
          {tip.node}
        </div>

        <div className="sticky-side">
          {level === 'city' ? (
            <ZoneCard a={a} geo={geo} onEnter={toZone} />
          ) : (
            <div className="panel flush">
              <div className="panel-head"><h3>الحارات حسب {METRIC_LABEL[metric]}</h3></div>
              <div className="panel-body">
                <table className="grid">
                  <tbody>
                    {ranked.map(({ st }) => (
                      <tr key={st.n.id} className="clickable" tabIndex={0} onClick={() => toNb(st.n.id)} onKeyDown={(e) => { if (e.key === 'Enter') toNb(st.n.id); }}>
                        <td><span style={{ display: 'inline-block', width: 10, height: 10, background: color(value(st)), border: '1px solid var(--line)', marginInlineEnd: 8, verticalAlign: -1 }} />{st.n.name}</td>
                        <td className="n">{fmtV(value(st))}</td>
                        <td style={{ width: 24 }}><span className={`q-dot q-${st.quality.grade}`} title={`جودة البيانات ${GRADE_LABEL[st.quality.grade]}`} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function ZoneCard({ a, geo, onEnter }: { a: Analysis; geo: Geo; onEnter(): void }) {
  const settings = useStore((s) => s.settings);
  const stats = [...a.stats.values()];
  const pop = stats.reduce((s, x) => s + (x.n.population ?? 0), 0);
  const avg = stats.reduce((s, x) => s + (Number.isFinite(x.lpcdBefore) ? x.lpcdBefore * (x.n.population ?? 0) : 0), 0) / Math.max(1, pop);
  const lp = stats.map((x) => x.lpcdBefore).filter(Number.isFinite);
  const gap = lp.length ? Math.max(...lp) - Math.min(...lp) : NaN;
  const low = [...stats].sort((x, y) => x.lpcdBefore - y.lpcdBefore)[0];
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="panel">
        <div className="panel-head"><div><h2 style={{ fontSize: 18 }}>{settings.zoneName}</h2><div className="hint">{settings.clientName}</div></div></div>
        <div className="panel-body stack" style={{ gap: 14 }}>
          <dl className="facts">
            <dt>الحارات</dt><dd>{n(stats.length)}</dd>
            <dt>السكان</dt><dd>{n(pop)}</dd>
            <dt>متوسط لتر/فرد/يوم</dt><dd>{n(avg, 1)}</dd>
            <dt>الفرق بين الحارات</dt><dd>{n(gap, 1)} لتر</dd>
            <dt>الأقل وصولًا</dt><dd>{low ? `${low.n.name} (${n(low.lpcdBefore, 1)})` : '—'}</dd>
            <dt>تنبيهات الفاقد</dt><dd>{n(a.alerts.length)}</dd>
          </dl>
          <button className="btn primary" onClick={onEnter}>ادخل على المنطقة</button>
        </div>
      </div>
      {geo.others.length > 0 && (
        <div className="panel flush">
          <div className="panel-head"><h3>باقي مناطق الضغط</h3><span className="hint">غير مفعّل في التجربة</span></div>
          <div className="panel-body">
            <table className="grid"><tbody>
              {geo.others.map((z) => <tr key={z.id}><td className="muted">{z.name}</td><td className="hint" style={{ textAlign: 'left' }}>ما في بيانات</td></tr>)}
            </tbody></table>
          </div>
        </div>
      )}
    </div>
  );
}
