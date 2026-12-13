import type { Alert, BillingRecord, Dataset, Settings } from './types';
import { addMonths, daysInMonth, monthLabel, monthOf } from './time';
import { mean, round, sum } from './stats';

export interface MonthBalance {
  month: string;
  /** Pumped at the neighborhood entry, scaled to the full month when a few days are missing. */
  pumpedM3: number | null;
  pumpedDays: number;
  billedM3: number | null;
  subscribers: number;
  gap: number | null; // (pumped − billed) / pumped
}

export interface LossRate {
  rate: number;
  source: 'measured' | 'default';
  months: string[];
}

/** Billing records that can be used in sums: linked, not negative. */
export function usableBilling(b: BillingRecord): boolean {
  return b.neighborhoodId != null && Number.isFinite(b.consumptionM3) && b.consumptionM3 >= 0;
}

export function billingMonths(ds: Dataset): string[] {
  return [...new Set(ds.billing.map((b) => b.month))].sort();
}

/** Per neighborhood, per month: pumped vs billed. */
export function monthlyBalances(ds: Dataset): Map<string, MonthBalance[]> {
  const nIds = new Set(ds.neighborhoods.map((n) => n.id));
  const pumped = new Map<string, Map<string, { v: number; days: Set<string> }>>();
  for (const p of ds.pumping) {
    if (!nIds.has(p.targetId)) continue;
    const m = monthOf(p.date);
    let byMonth = pumped.get(p.targetId);
    if (!byMonth) pumped.set(p.targetId, (byMonth = new Map()));
    let cell = byMonth.get(m);
    if (!cell) byMonth.set(m, (cell = { v: 0, days: new Set() }));
    if (Number.isFinite(p.volumeM3) && p.volumeM3 >= 0) cell.v += p.volumeM3;
    cell.days.add(p.date);
  }
  const billed = new Map<string, Map<string, { v: number; subs: Set<string> }>>();
  for (const b of ds.billing) {
    if (!usableBilling(b)) continue;
    let byMonth = billed.get(b.neighborhoodId!);
    if (!byMonth) billed.set(b.neighborhoodId!, (byMonth = new Map()));
    let cell = byMonth.get(b.month);
    if (!cell) byMonth.set(b.month, (cell = { v: 0, subs: new Set() }));
    cell.v += b.consumptionM3;
    cell.subs.add(b.subscriberId);
  }
  const allMonths = new Set<string>(billingMonths(ds));
  for (const p of ds.pumping) allMonths.add(monthOf(p.date));
  const months = [...allMonths].sort();

  const out = new Map<string, MonthBalance[]>();
  for (const n of ds.neighborhoods) {
    const rows: MonthBalance[] = [];
    for (const month of months) {
      const pc = pumped.get(n.id)?.get(month);
      const bc = billed.get(n.id)?.get(month);
      const dim = daysInMonth(month);
      let pumpedM3: number | null = null;
      if (pc && pc.days.size >= dim * 0.6) pumpedM3 = (pc.v * dim) / pc.days.size;
      const billedM3 = bc ? bc.v : null;
      const gap = pumpedM3 && billedM3 != null && pumpedM3 > 0 ? (pumpedM3 - billedM3) / pumpedM3 : null;
      rows.push({ month, pumpedM3, pumpedDays: pc?.days.size ?? 0, billedM3, subscribers: bc?.subs.size ?? 0, gap });
    }
    out.set(n.id, rows);
  }
  return out;
}

/** Volume-weighted loss over months that have both pumped and billed figures. */
export function lossRates(ds: Dataset, s: Settings, balances = monthlyBalances(ds)): Map<string, LossRate> {
  const out = new Map<string, LossRate>();
  for (const n of ds.neighborhoods) {
    const rows = (balances.get(n.id) ?? []).filter((r) => r.gap != null);
    if (!rows.length) {
      out.set(n.id, { rate: s.defaultLossRate, source: 'default', months: [] });
      continue;
    }
    const p = sum(rows.map((r) => r.pumpedM3!));
    const b = sum(rows.map((r) => r.billedM3!));
    const rate = Math.min(0.8, Math.max(0, 1 - b / p));
    out.set(n.id, { rate, source: 'measured', months: rows.map((r) => r.month) });
  }
  return out;
}

const POSSIBLE = {
  leak: 'تسريب في الشبكة',
  illegal: 'وصلة غير قانونية',
  meter: 'عداد معطّل أو قراءة غلط',
  noWater: 'الحارة ما عم توصلها مي',
  billing: 'خطأ في إدخال الفوترة',
};

export function buildAlerts(ds: Dataset, s: Settings, balances = monthlyBalances(ds)): Alert[] {
  const alerts: Alert[] = [];

  // 1. Pumped vs billed gap above threshold.
  for (const n of ds.neighborhoods) {
    const rows = (balances.get(n.id) ?? []).filter((r) => r.gap != null);
    if (!rows.length) continue;
    const p = sum(rows.map((r) => r.pumpedM3!));
    const b = sum(rows.map((r) => r.billedM3!));
    const gap = 1 - b / p;
    if (gap > s.lossGapThreshold) {
      const lostPerMonth = (p - b) / rows.length;
      const last = rows[rows.length - 1];
      const monthsTxt = rows.map((r) => `${monthLabel(r.month, false)} ${Math.round(r.gap! * 100)}%`).join('، ');
      alerts.push({
        id: `loss-${n.id}`,
        kind: 'loss_gap',
        neighborhoodId: n.id,
        month: last.month,
        title: `فرق ${Math.round(gap * 100)}% بين المضخوخ والمفوتر`,
        detail: `الحد المعتمد ${Math.round(s.lossGapThreshold * 100)}%. حسب الأشهر: ${monthsTxt}. المضخوخ مقاس عند مدخل الحارة.`,
        possibilities: [POSSIBLE.leak, POSSIBLE.illegal, POSSIBLE.meter],
        lostM3PerMonth: round(lostPerMonth, 0),
        lostValueIls: round(lostPerMonth * s.pricePerM3, 0),
      });
    }
  }

  // 2. Sudden change in billed consumption vs the previous month (last 3 transitions).
  const months = billingMonths(ds);
  const recent = months.slice(-4);
  for (const n of ds.neighborhoods) {
    const rows = balances.get(n.id) ?? [];
    const byMonth = new Map(rows.map((r) => [r.month, r.billedM3]));
    for (let i = 1; i < recent.length; i++) {
      const prev = byMonth.get(recent[i - 1]);
      const cur = byMonth.get(recent[i]);
      if (prev == null || cur == null || prev <= 0) continue; // missing months are a data-quality issue, not a change
      const change = (cur - prev) / prev;
      if (Math.abs(change) > s.monthlyChangeThreshold) {
        const lost = change < 0 ? prev - cur : 0;
        alerts.push({
          id: `chg-${n.id}-${recent[i]}`,
          kind: 'sudden_change',
          neighborhoodId: n.id,
          month: recent[i],
          title: `الاستهلاك المفوتر ${change < 0 ? 'نزل' : 'طلع'} ${Math.abs(Math.round(change * 100))}% عن الشهر الماضي`,
          detail: `${monthLabel(recent[i - 1])}: ${fmt(prev)} م³، ${monthLabel(recent[i])}: ${fmt(cur)} م³. الحد المعتمد ${Math.round(s.monthlyChangeThreshold * 100)}%.`,
          possibilities: change < 0
            ? [POSSIBLE.noWater, POSSIBLE.meter, POSSIBLE.illegal, POSSIBLE.billing]
            : [POSSIBLE.billing, POSSIBLE.leak, 'استهلاك جديد كبير (مستهلك جديد)'],
          lostM3PerMonth: round(lost, 0),
          lostValueIls: round(lost * s.pricePerM3, 0),
        });
      }
    }
  }

  // 3. Meters reading zero, or the same value, for several consecutive months up to the latest month.
  const byMeter = new Map<string, BillingRecord[]>();
  for (const b of ds.billing) {
    if (!b.neighborhoodId) continue;
    const arr = byMeter.get(b.meterId);
    if (arr) arr.push(b);
    else byMeter.set(b.meterId, [b]);
  }
  const lastMonth = months[months.length - 1];
  // Average consumption per subscriber per neighborhood (latest 3 months) for the loss estimate.
  const avgPerSub = new Map<string, number>();
  for (const n of ds.neighborhoods) {
    const rows = (balances.get(n.id) ?? []).filter((r) => r.billedM3 != null && r.subscribers > 0).slice(-3);
    avgPerSub.set(n.id, mean(rows.map((r) => r.billedM3! / r.subscribers)));
  }
  for (const [meterId, recs] of byMeter) {
    const sorted = [...recs].sort((a, b) => a.month.localeCompare(b.month));
    if (!sorted.length || sorted[sorted.length - 1].month !== lastMonth) continue;
    let zeroRun = 0;
    for (let i = sorted.length - 1; i >= 0 && sorted[i].consumptionM3 === 0; i--) zeroRun++;
    let sameRun = 1;
    const lastVal = sorted[sorted.length - 1].consumptionM3;
    for (let i = sorted.length - 2; i >= 0 && sorted[i].consumptionM3 === lastVal && lastVal > 0; i--) sameRun++;
    const nId = sorted[0].neighborhoodId!;
    const est = avgPerSub.get(nId) ?? 0;
    if (zeroRun >= s.stuckMeterMonths) {
      alerts.push({
        id: `zero-${meterId}`,
        kind: 'zero_meter',
        neighborhoodId: nId,
        month: lastMonth,
        meterId,
        title: `عداد ${meterId} قراءته صفر من ${zeroRun} أشهر`,
        detail: `المشترك ${sorted[0].subscriberId} (${sorted[0].meterType === 'prepaid' ? 'مسبق الدفع' : 'عادي'}). التقدير مبني على متوسط استهلاك المشترك بالحارة.`,
        possibilities: [POSSIBLE.meter, 'تجاوز العداد (وصلة مباشرة)', 'بيت فاضي أو مغلق'],
        lostM3PerMonth: round(est, 1),
        lostValueIls: round(est * s.pricePerM3, 0),
      });
    } else if (sameRun >= s.stuckMeterMonths + 1) {
      alerts.push({
        id: `stuck-${meterId}`,
        kind: 'stuck_meter',
        neighborhoodId: nId,
        month: lastMonth,
        meterId,
        title: `عداد ${meterId} قراءته ثابتة (${fmt(lastVal)} م³) من ${sameRun} أشهر`,
        detail: `القراءة نفسها بالضبط كل شهر، غالباً تقدير مش قراءة فعلية.`,
        possibilities: [POSSIBLE.meter, POSSIBLE.billing],
        lostM3PerMonth: 0,
        lostValueIls: 0,
      });
    }
  }

  return alerts.sort((a, b) => b.lostM3PerMonth - a.lostM3PerMonth);
}

export interface Forecast {
  nextMonth: string;
  value: number;
  avg3: number;
  seasonalFactor: number | null;
  method: string;
}

/**
 * Next month = average of the last 3 months, adjusted by the seasonal index of the same month last year
 * (index = month ÷ 12-month mean), when 12 months of history exist.
 */
export function forecastNext(series: { month: string; value: number | null }[]): Forecast | null {
  const valid = series.filter((x) => x.value != null) as { month: string; value: number }[];
  if (valid.length < 3) return null;
  const last = valid[valid.length - 1].month;
  const nextMonth = addMonths(last, 1);
  const last3 = valid.slice(-3);
  const avg3 = mean(last3.map((x) => x.value));
  const sameLastYear = valid.find((x) => x.month === addMonths(nextMonth, -12));
  const yearWindow = valid.filter((x) => x.month > addMonths(last, -12));
  if (sameLastYear && yearWindow.length >= 10) {
    const annual = mean(yearWindow.map((x) => x.value));
    const idx = (m: string) => (valid.find((x) => x.month === m)?.value ?? annual) / annual;
    const recentIdx = mean(last3.map((x) => idx(x.month)));
    const factor = idx(sameLastYear.month) / (recentIdx || 1);
    return {
      nextMonth,
      value: avg3 * factor,
      avg3,
      seasonalFactor: factor,
      method: `متوسط آخر 3 أشهر (${fmt(avg3)} م³) × معامل موسمي ${factor.toFixed(2)} من ${monthLabel(sameLastYear.month)}`,
    };
  }
  return { nextMonth, value: avg3, avg3, seasonalFactor: null, method: 'متوسط آخر 3 أشهر (ما في بيانات سنة كاملة للتعديل الموسمي)' };
}

function fmt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}
