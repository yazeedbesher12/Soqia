import type { Dataset, EquityRow, PastScheduleRecord, Settings, Unit } from './types';
import { addDays, daysInMonth, HOURS_PER_WEEK } from './time';
import { sum } from './stats';
import { billingMonths, usableBilling } from './loss';

/** Inflow (m³) measured at unit entry points between [from, to), scaled up for missing days. */
export function measuredInflow(ds: Dataset, unit: Pick<Unit, 'memberIds'>, from: string, to: string): { m3: number; days: number } | null {
  const ids = new Set(unit.memberIds);
  let total = 0;
  const daysByMember = new Map<string, Set<string>>();
  for (const p of ds.pumping) {
    if (!ids.has(p.targetId) || p.date < from || p.date >= to) continue;
    if (Number.isFinite(p.volumeM3) && p.volumeM3 >= 0) total += p.volumeM3;
    let set = daysByMember.get(p.targetId);
    if (!set) daysByMember.set(p.targetId, (set = new Set()));
    set.add(p.date);
  }
  if (!daysByMember.size) return null;
  const span = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
  const covered = Math.max(...[...daysByMember.values()].map((s) => s.size));
  if (covered === 0) return null;
  return { m3: (total * span) / covered, days: covered };
}

/** Union length (hours) of a unit's past-schedule intervals for one week. */
function unionHours(recs: PastScheduleRecord[]): number {
  const iv = recs.map((r) => {
    const a = r.day * 24 + r.startHour;
    let b = r.day * 24 + r.endHour;
    if (b <= a) b += 24;
    return [a, Math.min(b, HOURS_PER_WEEK + 24)] as [number, number];
  }).sort((x, y) => x[0] - y[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const [a, b] of iv) {
    if (!cur || a > cur[1]) {
      if (cur) total += cur[1] - cur[0];
      cur = [a, b];
    } else cur[1] = Math.max(cur[1], b);
  }
  if (cur) total += cur[1] - cur[0];
  return total;
}

export function pastWeeklyHours(ds: Dataset, unit: Unit): number | null {
  const ids = new Set(unit.memberIds);
  const recs = ds.pastSchedule.filter((r) => ids.has(r.neighborhoodId));
  if (!recs.length) return null;
  const weeks = [...new Set(ds.pastSchedule.map((r) => r.weekStart))];
  const per = weeks.map((w) => unionHours(recs.filter((r) => r.weekStart === w)));
  return sum(per) / weeks.length;
}

/**
 * The "before" picture per unit: litres per person per day actually delivered, by the chosen definition.
 * measured: inflow at the neighborhood entry over the 4 weeks before the schedule week.
 * billed: latest billing month ÷ days.
 */
export function baselineRows(ds: Dataset, s: Settings, units: Unit[]): EquityRow[] {
  const from = addDays(s.weekStart, -28);
  const months = billingMonths(ds);
  const lastMonth = months[months.length - 1];
  return units.map((u) => {
    let lpcd = NaN;
    if (s.deliveredDefinition === 'measured') {
      const inflow = measuredInflow(ds, u, from, s.weekStart);
      if (inflow && u.population > 0) lpcd = (inflow.m3 / 28) * 1000 / u.population;
    }
    if (!Number.isFinite(lpcd) && lastMonth) {
      const ids = new Set(u.memberIds);
      const billed = sum(ds.billing.filter((b) => usableBilling(b) && b.month === lastMonth && ids.has(b.neighborhoodId!)).map((b) => b.consumptionM3));
      if (u.population > 0 && billed > 0) lpcd = (billed / daysInMonth(lastMonth)) * 1000 / u.population;
    }
    return {
      unitId: u.id,
      name: u.name,
      population: u.population,
      lpcd,
      weeklyHours: pastWeeklyHours(ds, u) ?? NaN,
    };
  });
}

/** Share of its fair share each unit received in the week before the schedule week (null if unknown). */
export function lastWeekShares(ds: Dataset, s: Settings, units: Unit[]): Map<string, number | null> {
  const from = addDays(s.weekStart, -7);
  const received = new Map<string, number | null>();
  for (const u of units) {
    const r = measuredInflow(ds, u, from, s.weekStart);
    received.set(u.id, r ? r.m3 : null);
  }
  const known = units.filter((u) => received.get(u.id) != null);
  const total = sum(known.map((u) => received.get(u.id)!));
  const needTotal = sum(known.map((u) => u.dailyNeedM3));
  const out = new Map<string, number | null>();
  for (const u of units) {
    const r = received.get(u.id);
    if (r == null || needTotal === 0 || total === 0) out.set(u.id, null);
    else out.set(u.id, r / (total * (u.dailyNeedM3 / needTotal)));
  }
  return out;
}
