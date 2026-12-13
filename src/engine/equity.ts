import type { EquityMetrics, EquityRow, Session, Settings, Unit } from './types';
import { cv, sum } from './stats';
import { unitInflow } from './scheduler';

/** Equity indicators across units with a known population and lpcd. */
export function equityMetrics(rows: EquityRow[], s: Settings): EquityMetrics {
  const valid = rows.filter((r) => r.population > 0 && Number.isFinite(r.lpcd));
  if (!valid.length) return { rows, max: null, min: null, gap: 0, ratio: 0, cv: 0, mean: 0, belowReference: 0 };
  const max = valid.reduce((a, b) => (b.lpcd > a.lpcd ? b : a));
  const min = valid.reduce((a, b) => (b.lpcd < a.lpcd ? b : a));
  const values = valid.map((r) => r.lpcd);
  return {
    rows,
    max,
    min,
    gap: max.lpcd - min.lpcd,
    ratio: min.lpcd > 0 ? max.lpcd / min.lpcd : Infinity,
    cv: cv(values),
    mean: sum(valid.map((r) => r.lpcd * r.population)) / sum(valid.map((r) => r.population)),
    belowReference: valid.filter((r) => r.lpcd < s.perCapitaLpcd).length,
  };
}

/** lpcd a schedule would deliver to a unit, by the chosen "delivered" definition. */
export function scheduleLpcd(u: Unit, sessions: Session[], s: Settings): number {
  if (u.population <= 0) return NaN;
  const inflow = unitInflow(sessions, u.id);
  const delivered = s.deliveredDefinition === 'billed' ? inflow * (1 - u.lossRate) : inflow;
  return (delivered / 7) * 1000 / u.population;
}

export function scheduleRows(units: Unit[], sessions: Session[], s: Settings): EquityRow[] {
  return units.map((u) => ({
    unitId: u.id,
    name: u.name,
    population: u.population,
    lpcd: scheduleLpcd(u, sessions, s),
    weeklyHours: sum(sessions.filter((x) => x.unitId === u.id).map((x) => x.end - x.start)),
  }));
}
