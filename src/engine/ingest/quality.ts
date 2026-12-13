import type { BillingRecord, Dataset, QualityGrade, QualityIssue } from '../types';
import { addDays, daysBetween, monthLabel, dateLabel } from '../time';
import { median } from '../stats';

export interface NeighborhoodQuality {
  grade: QualityGrade;
  notes: string[];
}

export interface QualityReport {
  dataset: Dataset;
  issues: QualityIssue[];
  grades: Map<string, NeighborhoodQuality>;
  overall: QualityGrade;
  summary: string[];
  subscribers: number;
  unlinkedSubscribers: number;
  linkedByAddress: number;
}

const fmt = (n: number) => n.toLocaleString('en-US');

/** Link billing records without a neighborhood id via the address text; mark the rest unlinked. */
export function linkBilling(ds: Dataset): { billing: BillingRecord[]; byAddress: Set<string>; unlinked: Set<string>; unknownIds: Set<string> } {
  const ids = new Set(ds.neighborhoods.map((n) => n.id));
  const names = [...ds.neighborhoods].sort((a, b) => b.name.length - a.name.length);
  const byAddress = new Set<string>();
  const unlinked = new Set<string>();
  const unknownIds = new Set<string>();
  const billing = ds.billing.map((b) => {
    if (b.neighborhoodId && ids.has(b.neighborhoodId)) return b;
    if (b.neighborhoodId && !ids.has(b.neighborhoodId)) unknownIds.add(b.subscriberId);
    const hit = b.address ? names.find((n) => b.address!.includes(n.name)) : undefined;
    if (hit) {
      byAddress.add(b.subscriberId);
      return { ...b, neighborhoodId: hit.id };
    }
    unlinked.add(b.subscriberId);
    return { ...b, neighborhoodId: null };
  });
  return { billing, byAddress, unlinked, unknownIds };
}

export function assessQuality(raw: Dataset, fileIssues: QualityIssue[] = []): QualityReport {
  const issues: QualityIssue[] = [...fileIssues];
  const penalties = new Map<string, { score: number; notes: string[] }>();
  const nameOf = new Map(raw.neighborhoods.map((n) => [n.id, n.name]));
  const pen = (id: string, p: number, note: string) => {
    let x = penalties.get(id);
    if (!x) penalties.set(id, (x = { score: 0, notes: [] }));
    x.score += p;
    x.notes.push(note);
  };
  const nIds = new Set(raw.neighborhoods.map((n) => n.id));

  // Linking.
  const link = linkBilling(raw);
  const ds: Dataset = { ...raw, billing: link.billing };
  const subscribers = new Set(raw.billing.map((b) => b.subscriberId)).size;
  if (link.unlinked.size) {
    const recs = ds.billing.filter((b) => link.unlinked.has(b.subscriberId));
    const firstPerSub = [...new Map(recs.map((b) => [b.subscriberId, b])).values()];
    issues.push({
      id: 'unlinked', file: 'billing', severity: 'warning',
      title: `${fmt(link.unlinked.size)} مشترك غير مربوطين بحارة (${((link.unlinked.size / subscribers) * 100).toFixed(1)}%)، استهلاكهم مش محسوب على أي حارة`,
      count: link.unlinked.size,
      records: firstPerSub.slice(0, 12).map((b) => ({ 'رقم المشترك': b.subscriberId, 'رقم العداد': b.meterId, 'العنوان': b.address ?? '—', 'رمز الحارة': raw.billing.find((r) => r.subscriberId === b.subscriberId)?.neighborhoodId ?? '—' })),
    });
  }
  if (link.byAddress.size) {
    const recs = [...new Map(ds.billing.filter((b) => link.byAddress.has(b.subscriberId)).map((b) => [b.subscriberId, b])).values()];
    issues.push({
      id: 'by-address', file: 'billing', severity: 'info',
      title: `${fmt(link.byAddress.size)} مشترك ما إلهم رمز حارة وانربطوا من العنوان`,
      count: link.byAddress.size,
      records: recs.slice(0, 8).map((b) => ({ 'رقم المشترك': b.subscriberId, 'العنوان': b.address ?? '', 'الحارة': nameOf.get(b.neighborhoodId!) ?? '' })),
    });
  }

  // Neighborhood attributes.
  for (const n of raw.neighborhoods) {
    if (n.population == null) pen(n.id, -3, 'عدد السكان ناقص');
    if (n.elevationM == null) pen(n.id, -2, 'الارتفاع ناقص');
    if (n.networkLengthM == null || n.avgPipeDiameterMm == null) pen(n.id, -0.5, 'طول الشبكة أو القطر ناقص، زمن الامتلاء تقديري');
    if (!n.polygons.length) pen(n.id, -0.25, 'ما إلها حدود على الخريطة');
  }
  const noPop = raw.neighborhoods.filter((n) => n.population == null);
  if (noPop.length) {
    issues.push({ id: 'no-pop', file: 'neighborhoods', severity: 'error', title: `${noPop.length} حارة بدون عدد سكان، ما بنقدر نحسب لتر/فرد/يوم إلها`, count: noPop.length, records: noPop.map((n) => ({ 'رمز الحارة': n.id, 'الاسم': n.name })) });
  }

  // Billing months.
  const months = [...new Set(ds.billing.map((b) => b.month))].sort();
  if (months.length) {
    const have = new Map<string, Set<string>>();
    for (const b of ds.billing) {
      if (!b.neighborhoodId) continue;
      let s = have.get(b.neighborhoodId);
      if (!s) have.set(b.neighborhoodId, (s = new Set()));
      s.add(b.month);
    }
    for (const n of raw.neighborhoods) {
      const got = have.get(n.id) ?? new Set();
      const miss = months.filter((m) => !got.has(m));
      if (!miss.length) continue;
      pen(n.id, -2 * Math.min(miss.length, 3), `فوترة ناقصة: ${miss.map((m) => monthLabel(m)).join('، ')}`);
      issues.push({
        id: `miss-month-${n.id}`, file: 'billing', severity: 'warning', neighborhoodId: n.id,
        title: miss.length === 1 ? `شهر ${monthLabel(miss[0])} ناقص بحارة ${n.name}` : `${miss.length} أشهر فوترة ناقصة بحارة ${n.name}`,
        count: miss.length,
        records: miss.map((m) => ({ 'الحارة': n.name, 'الشهر الناقص': monthLabel(m) })),
      });
    }
    // Outliers per neighborhood.
    const outliers: BillingRecord[] = [];
    const byN = new Map<string, number[]>();
    for (const b of ds.billing) if (b.neighborhoodId && b.consumptionM3 >= 0) (byN.get(b.neighborhoodId) ?? byN.set(b.neighborhoodId, []).get(b.neighborhoodId)!).push(b.consumptionM3);
    const med = new Map([...byN].map(([k, v]) => [k, median(v)]));
    for (const b of ds.billing) {
      if (!b.neighborhoodId || !(b.consumptionM3 >= 0)) continue;
      if (b.consumptionM3 > Math.max(10 * (med.get(b.neighborhoodId) ?? 0), 100)) outliers.push(b);
    }
    if (outliers.length) {
      for (const o of outliers) pen(o.neighborhoodId!, -0.5, `قراءة شاذة ${o.consumptionM3} م³ (${o.meterId})`);
      issues.push({
        id: 'outliers', file: 'billing', severity: 'warning',
        title: `${outliers.length} قراءة شاذة (أكثر من 10 أضعاف المعتاد بالحارة)، انحسبت بس بدها مراجعة`,
        count: outliers.length,
        records: outliers.slice(0, 8).map((b) => ({ 'رقم المشترك': b.subscriberId, 'رقم العداد': b.meterId, 'الشهر': monthLabel(b.month), 'الاستهلاك م³': b.consumptionM3, 'الحارة': nameOf.get(b.neighborhoodId!) ?? '' })),
      });
    }
  }

  // Pumping days.
  if (ds.pumping.length) {
    const dates = ds.pumping.map((p) => p.date).sort();
    const first = dates[0];
    const span = daysBetween(first, dates[dates.length - 1]) + 1;
    const byT = new Map<string, Set<string>>();
    for (const p of ds.pumping) (byT.get(p.targetId) ?? byT.set(p.targetId, new Set()).get(p.targetId)!).add(p.date);
    for (const [t, set] of byT) {
      if (set.size >= span) continue;
      const missing: string[] = [];
      for (let i = 0; i < span; i++) { const d = addDays(first, i); if (!set.has(d)) missing.push(d); }
      const label = nameOf.get(t) ?? t;
      if (nIds.has(t)) pen(t, missing.length >= 7 ? -2 : -1, `${missing.length} أيام ضخ ناقصة`);
      issues.push({
        id: `miss-days-${t}`, file: 'pumping', severity: 'warning', neighborhoodId: nIds.has(t) ? t : undefined,
        title: `${missing.length} ${missing.length > 10 ? 'يوم' : 'أيام'} ضخ ناقصة عند ${nIds.has(t) ? 'مدخل ' + label : 'النقطة ' + label} (${dateLabel(missing[0])}${missing.length > 1 ? ' – ' + dateLabel(missing[missing.length - 1]) : ''})`,
        count: missing.length,
        records: missing.slice(0, 12).map((d) => ({ 'النقطة': label, 'اليوم الناقص': d })),
      });
    }
    const noEntry = raw.neighborhoods.filter((n) => !byT.has(n.id));
    if (noEntry.length && noEntry.length < raw.neighborhoods.length) {
      for (const n of noEntry) pen(n.id, -1, 'ما في قياس ضخ عند مدخل الحارة');
    }
  }

  // References to unknown neighborhoods in other files.
  const refCheck = (file: 'complaints' | 'bigConsumers' | 'pastSchedule', ids: string[]) => {
    const bad = ids.filter((id) => !nIds.has(id));
    if (bad.length) {
      const uniq = [...new Set(bad)];
      issues.push({ id: `unknown-${file}`, file, severity: 'warning', title: `${bad.length} سجل برمز حارة مش موجود بملف الحارات (${uniq.slice(0, 4).join('، ')})`, count: bad.length, records: uniq.slice(0, 8).map((x) => ({ 'رمز الحارة': x })) });
    }
  };
  refCheck('complaints', ds.complaints.map((x) => x.neighborhoodId));
  refCheck('bigConsumers', ds.bigConsumers.map((x) => x.neighborhoodId));
  refCheck('pastSchedule', ds.pastSchedule.map((x) => x.neighborhoodId));

  // Missing files.
  const missingFiles: string[] = [];
  if (!ds.pumping.length) missingFiles.push('الضخ');
  if (!ds.billing.length) missingFiles.push('الفوترة');
  if (!ds.pastSchedule.length) missingFiles.push('الجدول السابق');
  if (missingFiles.length && ds.neighborhoods.length) {
    issues.push({ id: 'missing-files', file: 'neighborhoods', severity: 'info', title: `ملفات لسا ما انرفعت: ${missingFiles.join('، ')}. بعض المؤشرات رح تكون تقديرية.`, count: missingFiles.length, records: [] });
  }

  const grades = new Map<string, NeighborhoodQuality>();
  for (const n of raw.neighborhoods) {
    const p = penalties.get(n.id) ?? { score: 0, notes: [] };
    const grade: QualityGrade = p.score >= -0.75 ? 'high' : p.score >= -2.5 ? 'medium' : 'low';
    grades.set(n.id, { grade, notes: p.notes });
  }
  const g = [...grades.values()];
  const coreMissing = !ds.pumping.length || !ds.billing.length;
  const overall: QualityGrade = g.filter((x) => x.grade === 'low').length > g.length * 0.3 ? 'low' : coreMissing || g.some((x) => x.grade !== 'high') ? 'medium' : 'high';

  const summary: string[] = [];
  if (ds.neighborhoods.length) summary.push(`${ds.neighborhoods.length} حارات`);
  if (subscribers) summary.push(`${fmt(subscribers)} مشترك`);
  if (link.unlinked.size) summary.push(`${fmt(link.unlinked.size)} غير مربوطين بحارة`);
  for (const i of issues) if (i.id.startsWith('miss-month')) summary.push(i.title);
  if (ds.pumping.length) summary.push(`${fmt(new Set(ds.pumping.map((p) => p.date)).size)} يوم ضخ`);

  issues.sort((a, b) => sevRank(a.severity) - sevRank(b.severity));
  return { dataset: ds, issues, grades, overall, summary, subscribers, unlinkedSubscribers: link.unlinked.size, linkedByAddress: link.byAddress.size };
}

function sevRank(s: QualityIssue['severity']) {
  return s === 'error' ? 0 : s === 'warning' ? 1 : 2;
}

export const GRADE_LABEL: Record<QualityGrade, string> = { high: 'عالية', medium: 'متوسطة', low: 'ضعيفة' };
