import type { Complaint, PriorityBreakdown, Settings, Unit } from './types';
import { addDays } from './time';
import { clamp } from './stats';

/**
 * Priority = w_elev × elevation score + w_eol × end-of-line + w_comp × compensation + w_compl × complaints.
 * Every component is scaled to 0..1:
 *  - elevation: (elevation − lowest) ÷ (highest − lowest) in the zone
 *  - end of line: 1 or 0
 *  - compensation: (1 − share of fair share received last week) ÷ 0.5, capped at 1
 *  - complaints: complaints per 1,000 residents in the last 4 weeks ÷ the zone maximum
 */
export function priorities(
  units: Unit[],
  complaints: Complaint[],
  lastWeek: Map<string, number | null>,
  s: Settings,
): PriorityBreakdown[] {
  const from = addDays(s.weekStart, -28);
  const elevs = units.map((u) => u.elevationM);
  const lo = Math.min(...elevs);
  const hi = Math.max(...elevs);
  const counts = new Map<string, number>();
  for (const u of units) {
    const ids = new Set(u.memberIds);
    counts.set(u.id, complaints.filter((c) => ids.has(c.neighborhoodId) && c.date >= from && c.date < s.weekStart).length);
  }
  const rates = units.map((u) => (u.population > 0 ? (counts.get(u.id)! * 1000) / u.population : 0));
  const maxRate = Math.max(...rates, 0);
  const w = s.weights;
  return units.map((u, i) => {
    const elevation = hi > lo ? (u.elevationM - lo) / (hi - lo) : 0;
    const endOfLine = u.endOfLine ? 1 : 0;
    const share = lastWeek.get(u.id) ?? null;
    const compensation = share == null ? 0 : clamp((1 - share) / 0.5, 0, 1);
    const compl = maxRate > 0 ? rates[i] / maxRate : 0;
    const total = w.elevation * elevation + w.endOfLine * endOfLine + w.compensation * compensation + w.complaints * compl;
    return {
      unitId: u.id,
      elevation,
      endOfLine,
      compensation,
      complaints: compl,
      total,
      receivedShareLastWeek: share,
      complaints4w: counts.get(u.id)!,
    };
  });
}

export function priorityFormulaText(s: Settings): string {
  const w = s.weights;
  return `الأولوية = ${w.elevation} × الارتفاع + ${w.endOfLine} × آخر الخط + ${w.compensation} × التعويض + ${w.complaints} × الشكاوى`;
}
