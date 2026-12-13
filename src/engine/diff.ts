import type { Session, Unit } from './types';
import { weekHourLabel } from './time';

function span(s: Session): string {
  return `${weekHourLabel(s.start)}–${weekHourLabel(s.end).split(' ')[1]}`;
}

/** Human-readable list of the manager's changes relative to the engine proposal. */
export function describeChanges(units: Unit[], proposed: Session[], current: Session[]): string[] {
  const name = new Map(units.map((u) => [u.id, u.name]));
  const cur = new Map(current.map((s) => [s.id, s]));
  const out: string[] = [];
  for (const p of proposed) {
    const c = cur.get(p.id);
    const nm = name.get(p.unitId) ?? p.unitId;
    if (!c) out.push(`حذف دور ${nm} (${span(p)})`);
    else if (c.start !== p.start || c.end !== p.end) {
      const moved = c.end - c.start === p.end - p.start;
      out.push(`${moved ? 'نقل' : 'تعديل مدة'} دور ${nm}: من ${span(p)} إلى ${span(c)}`);
    }
  }
  for (const c of current) {
    if (c.origin === 'manual') out.push(`إضافة دور لـ ${name.get(c.unitId) ?? c.unitId} (${span(c)})`);
  }
  return out;
}

/** Note shown on a session the manager changed. */
export function manualNote(p: Session | undefined, c: Session): string | null {
  if (c.origin === 'manual') return 'دور أضافه مدير التوزيع.';
  if (!p) return null;
  if (p.start === c.start && p.end === c.end) return null;
  return `عدّله مدير التوزيع، المقترح كان ${span(p)}.`;
}
