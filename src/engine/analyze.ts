import type { Alert, Dataset, EquityMetrics, Neighborhood, QualityIssue, ScheduleResult, Settings, Unit } from './types';
import { assessQuality, type QualityReport } from './ingest/quality';
import { buildAlerts, forecastNext, lossRates, monthlyBalances, type Forecast, type LossRate, type MonthBalance } from './loss';
import { buildUnits } from './demand';
import { baselineRows, lastWeekShares, measuredInflow } from './baseline';
import { priorities } from './priority';
import { buildSchedule } from './scheduler';
import { equityMetrics, scheduleRows } from './equity';
import { addDays, daysInMonth } from './time';
import { sum } from './stats';

export interface NeighborhoodStat {
  n: Neighborhood;
  unitId: string;
  lpcdBefore: number;
  lossRate: LossRate;
  complaints4w: number;
  complaints12w: number;
  bigConsumers: Dataset['bigConsumers'];
  quality: QualityReport['grades'] extends Map<string, infer V> ? V : never;
  balances: MonthBalance[];
  forecast: Forecast | null;
  avgPressure: number | null;
}

export interface Analysis {
  quality: QualityReport;
  ds: Dataset;
  units: Unit[];
  schedule: ScheduleResult;
  before: EquityMetrics;
  proposed: EquityMetrics;
  alerts: Alert[];
  stats: Map<string, NeighborhoodStat>;
  supply: { m3: number; source: 'setting' | 'zone' | 'entries' | 'estimate' };
  zoneForecast: Forecast | null;
  zoneMonthly: { month: string; pumped: number | null; billed: number | null }[];
}

export function weeklySupply(ds: Dataset, s: Settings, units: Unit[]): Analysis['supply'] {
  if (s.weeklySupplyM3 && s.weeklySupplyM3 > 0) return { m3: s.weeklySupplyM3, source: 'setting' };
  const nIds = new Set(ds.neighborhoods.map((n) => n.id));
  const from = addDays(s.weekStart, -28);
  const recent = ds.pumping.filter((p) => p.date >= from && p.date < s.weekStart && Number.isFinite(p.volumeM3));
  const zone = recent.filter((p) => !nIds.has(p.targetId));
  if (zone.length) {
    const days = new Set(zone.map((p) => p.date)).size;
    return { m3: (sum(zone.map((p) => p.volumeM3)) / days) * 7, source: 'zone' };
  }
  const entries = recent.filter((p) => nIds.has(p.targetId));
  if (entries.length) {
    const days = new Set(entries.map((p) => p.date)).size;
    return { m3: (sum(entries.map((p) => p.volumeM3)) / days) * 7, source: 'entries' };
  }
  return { m3: sum(units.map((u) => u.dailyNeedM3)) * 7 * 0.7, source: 'estimate' };
}

export function analyze(raw: Dataset, fileIssues: QualityIssue[], s: Settings): Analysis {
  const quality = assessQuality(raw, fileIssues);
  const ds = quality.dataset;
  const balances = monthlyBalances(ds);
  const losses = lossRates(ds, s, balances);
  const units = buildUnits(ds, s, losses);
  const lastWeek = lastWeekShares(ds, s, units);
  const prio = priorities(units, ds.complaints, lastWeek, s);
  const supply = weeklySupply(ds, s, units);
  const schedule = buildSchedule({ units, priorities: prio, weeklySupplyM3: supply.m3, settings: s });
  const before = equityMetrics(baselineRows(ds, s, units), s);
  const proposed = equityMetrics(scheduleRows(units, schedule.sessions, s), s);
  const alerts = buildAlerts(ds, s, balances);

  const from28 = addDays(s.weekStart, -28);
  const from84 = addDays(s.weekStart, -84);
  const stats = new Map<string, NeighborhoodStat>();
  for (const n of ds.neighborhoods) {
    const unit = units.find((u) => u.memberIds.includes(n.id))!;
    const inflow = measuredInflow(ds, { memberIds: [n.id] }, from28, s.weekStart);
    let lpcd = NaN;
    if (s.deliveredDefinition === 'measured' && inflow && n.population) lpcd = (inflow.m3 / 28) * 1000 / n.population;
    if (!Number.isFinite(lpcd) && n.population) {
      const last = (balances.get(n.id) ?? []).filter((b) => b.billedM3 != null).slice(-1)[0];
      if (last) lpcd = (last.billedM3! / daysInMonth(last.month)) * 1000 / n.population;
    }
    const press = ds.pumping.filter((p) => p.targetId === n.id && p.date >= from28 && p.avgPressureBar != null && p.volumeM3 > 0);
    const bal = balances.get(n.id) ?? [];
    stats.set(n.id, {
      n,
      unitId: unit.id,
      lpcdBefore: lpcd,
      lossRate: losses.get(n.id)!,
      complaints4w: ds.complaints.filter((c) => c.neighborhoodId === n.id && c.date >= from28 && c.date < s.weekStart).length,
      complaints12w: ds.complaints.filter((c) => c.neighborhoodId === n.id && c.date >= from84 && c.date < s.weekStart).length,
      bigConsumers: ds.bigConsumers.filter((b) => b.neighborhoodId === n.id),
      quality: quality.grades.get(n.id)!,
      balances: bal,
      forecast: forecastNext(bal.map((b) => ({ month: b.month, value: b.billedM3 }))),
      avgPressure: press.length ? sum(press.map((p) => p.avgPressureBar!)) / press.length : null,
    });
  }

  const months = [...new Set([...balances.values()].flatMap((rows) => rows.map((r) => r.month)))].sort();
  const zoneMonthly = months.map((month) => {
    const rows = ds.neighborhoods.map((n) => balances.get(n.id)?.find((r) => r.month === month));
    const p = rows.map((r) => r?.pumpedM3).filter((x): x is number => x != null);
    const b = rows.map((r) => r?.billedM3).filter((x): x is number => x != null);
    return { month, pumped: p.length === rows.length ? sum(p) : null, billed: b.length === rows.length ? sum(b) : null };
  });
  const zoneForecast = forecastNext(zoneMonthly.map((z) => ({ month: z.month, value: z.billed })));

  return { quality, ds, units, schedule, before, proposed, alerts, stats, supply, zoneForecast, zoneMonthly };
}
