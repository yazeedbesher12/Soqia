import type { PriorityBreakdown, Reason, ScheduleResult, Session, Settings, Unit, UnitAllocation } from './types';
import { DAYS_AR, HOURS_PER_WEEK, hoursInWindow, inWindow } from './time';
import { round, sum } from './stats';

const MIN_GAP_BETWEEN_OWN_SESSIONS = 12;

export interface ScheduleInput {
  units: Unit[];
  priorities: PriorityBreakdown[];
  weeklySupplyM3: number;
  settings: Settings;
  /** Complaints per unit in the last 4 weeks, for reason text. */
}

function sessionsCount(deliveryHours: number, s: Settings): number {
  let n = s.sessionsPerWeek;
  while (n > 1 && deliveryHours / n < s.slotHours) n--;
  return Math.max(1, n);
}

/**
 * Split the week's water: critical consumers first, then the rest in proportion to need, with a capped
 * compensation boost for units that were under-served last week. A unit's share is the volume entering
 * it, network fill included, so the fill hours sit inside its turn rather than on top of its share.
 */
export function allocate(units: Unit[], prio: Map<string, PriorityBreakdown>, supply: number, s: Settings) {
  const critWeekly = (u: Unit) => (u.criticalDailyM3 * 7) / (1 - u.lossRate);
  const reserved = sum(units.map(critWeekly));
  const needWeekly = (u: Unit) => u.dailyNeedM3 * 7 - critWeekly(u);
  const boost = (u: Unit) => {
    const share = prio.get(u.id)?.receivedShareLastWeek;
    if (share == null || share >= 0.9) return 0;
    return Math.min(s.maxCompensationBoost, (1 - share) * 0.25);
  };
  const R = Math.max(0, supply - reserved);
  const totalNeed = sum(units.map(needWeekly));
  const shortage = R < totalNeed;
  const weights = units.map((u) => needWeekly(u) * (shortage ? 1 + boost(u) : 1));
  const wSum = sum(weights);
  const allocations: UnitAllocation[] = units.map((u, i) => {
    const share = shortage ? (R * weights[i]) / wSum : needWeekly(u);
    const target = share + critWeekly(u);
    return { unitId: u.id, weeklyTargetM3: target, deliveryHours: target / u.flowM3h, boost: shortage ? boost(u) : 0 };
  });
  const counts = new Map(allocations.map((a) => {
    const u = units.find((x) => x.id === a.unitId)!;
    let n = sessionsCount(a.deliveryHours, s);
    // Each turn must at least fill the network and then deliver for one slot.
    while (n > 1 && a.deliveryHours / n < u.fillHours + s.slotHours) n--;
    return [a.unitId, n];
  }));
  return { allocations, reserved, counts, shortage };
}

interface Occ {
  units: string[];
}

function circDist(a: number, b: number): number {
  const d = Math.abs(a - b) % HOURS_PER_WEEK;
  return Math.min(d, HOURS_PER_WEEK - d);
}

export function buildSchedule(input: ScheduleInput): ScheduleResult {
  const { units, weeklySupplyM3: supply, settings: s } = input;
  const prio = new Map(input.priorities.map((p) => [p.unitId, p]));
  const { allocations, reserved, counts, shortage } = allocate(units, prio, supply, s);
  const alloc = new Map(allocations.map((a) => [a.unitId, a]));
  const notes: string[] = [];
  const totalWeeklyNeed = sum(units.map((u) => u.dailyNeedM3 * 7));

  const occ: Occ[] = Array.from({ length: HOURS_PER_WEEK }, () => ({ units: [] }));
  const isHigh = new Map(units.map((u) => [u.id, u.isHigh]));
  const order = [...units].sort((a, b) => (prio.get(b.id)?.total ?? 0) - (prio.get(a.id)?.total ?? 0));
  const highOrder = order.filter((u) => u.isHigh);
  const lowOrder = order.filter((u) => !u.isHigh);
  const sessions: Session[] = [];
  const slot = s.slotHours;

  for (const u of order) {
    const a = alloc.get(u.id)!;
    const n = counts.get(u.id)!;
    const totalSlots = Math.max(n, Math.round(a.deliveryHours / slot));
    const lengths = Array.from({ length: n }, (_, k) => (Math.floor(totalSlots / n) + (k < totalSlots % n ? 1 : 0)) * slot);
    const spacing = Math.max(1, Math.floor(7 / n));
    const rank = u.isHigh ? highOrder.indexOf(u) : lowOrder.indexOf(u);
    const own: [number, number][] = [];

    lengths.forEach((L0, k) => {
      const day = u.isHigh ? (1 + rank + k * spacing) % 7 : (rank + k * spacing) % 7;
      const hourOfDay = u.isHigh ? s.lowDemandStart : [6, 10, 14][rank % 3];
      const ideal = day * 24 + hourOfDay;
      let placed: { t: number; L: number; relaxed: boolean } | null = null;
      for (const relaxed of [false, true]) {
        for (let L = L0; L >= slot && !placed; L -= slot) {
          let best: { t: number; cost: number } | null = null;
          for (let t = 0; t + L <= HOURS_PER_WEEK; t += slot) {
            if (own.some(([x, y]) => t < y + MIN_GAP_BETWEEN_OWN_SESSIONS && t + L > x - MIN_GAP_BETWEEN_OWN_SESSIONS)) continue;
            let ok = true;
            let load = 0;
            for (let h = t; h < t + L; h++) {
              const here = occ[h].units;
              if (here.length >= s.maxConcurrentValves) { ok = false; break; }
              if (!relaxed && here.some((id) => isHigh.get(id) !== u.isHigh)) { ok = false; break; }
              load += here.length;
            }
            if (!ok) continue;
            const night = hoursInWindow(t, t + L, s.lowDemandStart, s.lowDemandEnd);
            const windowPenalty = u.isHigh ? (L - night) * 1.5 : night * 2;
            const cost = circDist(t, ideal) + windowPenalty + load * 0.5;
            if (!best || cost < best.cost) best = { t, cost };
          }
          if (best) placed = { t: best.t, L, relaxed };
        }
        if (placed) break;
      }
      if (!placed) {
        notes.push(`ما في مكان لدور ${k + 1} لـ ${u.name} ضمن حد المحابس المفتوحة بنفس الوقت.`);
        return;
      }
      own.push([placed.t, placed.t + placed.L]);
      for (let h = placed.t; h < placed.t + placed.L; h++) occ[h].units.push(u.id);
      sessions.push({
        id: `${u.id}-${k + 1}`,
        unitId: u.id,
        start: placed.t,
        end: placed.t + placed.L,
        fillHours: u.fillHours,
        flowM3h: u.flowM3h,
        reasons: reasonsFor(u, a, prio.get(u.id), s, shortage, placed.L < L0, placed.relaxed, lowOrder),
        origin: 'engine',
      });
    });
  }

  sessions.sort((x, y) => x.start - y.start);
  if (shortage) {
    notes.push(`الكمية المتوفرة (${fmt(supply)} م³) أقل من الاحتياج الأسبوعي (${fmt(totalWeeklyNeed)} م³)، فالتوزيع بالتناسب مع الاحتياج.`);
  }
  return {
    units,
    sessions,
    allocations,
    priorities: input.priorities,
    weeklySupplyM3: supply,
    criticalReservedM3: reserved,
    totalWeeklyNeedM3: totalWeeklyNeed,
    notes,
  };
}

function reasonsFor(
  u: Unit,
  a: UnitAllocation,
  p: PriorityBreakdown | undefined,
  s: Settings,
  shortage: boolean,
  shortened: boolean,
  relaxed: boolean,
  lowOrder: Unit[],
): Reason[] {
  const r: Reason[] = [];
  const coverage = a.weeklyTargetM3 / (u.dailyNeedM3 * 7);
  r.push({
    kind: 'share',
    text: `حصتها هالأسبوع ${fmt(a.weeklyTargetM3)} م³ من احتياج ${fmt(u.dailyNeedM3 * 7)} م³ (${Math.round(coverage * 100)}%)${shortage ? '، بالتناسب مع الاحتياج' : ''}.`,
  });
  if (p?.receivedShareLastWeek != null && p.receivedShareLastWeek < 0.9) {
    r.push({
      kind: 'compensation',
      text: `تعويض: أخدت ${Math.round(p.receivedShareLastWeek * 100)}% من حقها الأسبوع الماضي${a.boost > 0 ? `، فانضافلها ${Math.round(a.boost * 100)}% على حصتها` : ''} وتقدّمت بالأولوية.`,
    });
  }
  if (u.isHigh) {
    const why = u.endOfLine ? `حارة مرتفعة (${Math.round(u.elevationM)}م) وبآخر الخط` : `حارة مرتفعة (${Math.round(u.elevationM)}م)`;
    r.push({ kind: 'night', text: `${why}، دورها بالليل وقت الطلب المنخفض (${pad(s.lowDemandStart)}:00–${pad(s.lowDemandEnd)}:00)، والحارات المنخفضة مسكّرة أو مقللة.` });
    r.push({ kind: 'gentle', text: `تدفق أهدأ (${Math.round(s.gentleFlowFactor * 100)}% من معدل المحبس، ${round(u.flowM3h, 1)} م³/ساعة) ودور أطول بدل ضغط عالي.` });
  } else if (lowOrder.length) {
    r.push({ kind: 'night', text: `حارة منخفضة (${Math.round(u.elevationM)}م)، دورها بالنهار وما بيتداخل مع أدوار الحارات المرتفعة.` });
  }
  r.push({ kind: 'fill', text: `يشمل ${round(u.fillHours, 1)} ساعة امتلاء شبكة (${fmt(u.networkVolumeM3)} م³). تقدير، بيراجعه مهندس هيدروليكي.` });
  if (u.criticalDailyM3 > 0) {
    r.push({ kind: 'critical', text: `يشمل احتياج مستهلك حرج ${round(u.criticalDailyM3, 1)} م³/يوم، محجوز قبل التوزيع.` });
  }
  if (u.memberIds.length > 1) {
    r.push({ kind: 'grouped', text: `${u.name} على نفس المحبس ${u.valveId}، فبيتوزّعوا كوحدة وحدة.` });
  }
  if (p && p.complaints4w >= 5) {
    r.push({ kind: 'complaints', text: `${p.complaints4w} شكوى بآخر 4 أسابيع.` });
  }
  if (shortened) r.push({ kind: 'limit', text: `الدور أقصر من المطلوب لأنه ما في مكان ضمن حد ${s.maxConcurrentValves} محابس مفتوحة بنفس الوقت.` });
  if (relaxed) r.push({ kind: 'limit', text: 'بيتداخل مع دور حارة من المستوى الثاني (مرتفعة/منخفضة) لأنه ما في وقت فاضي، راجع الضغط.' });
  return r;
}

/** Litres per person per day delivered to each unit by a set of sessions. */
export function unitInflow(sessions: Session[], unitId: string): number {
  return sum(sessions.filter((x) => x.unitId === unitId).map((x) => (x.end - x.start) * x.flowM3h));
}

export interface ScheduleWarning {
  level: 'warning' | 'error';
  text: string;
  unitId?: string;
}

export function checkSchedule(units: Unit[], sessions: Session[], s: Settings, supply: number, lpcdOf: (u: Unit) => number): ScheduleWarning[] {
  const out: ScheduleWarning[] = [];
  const high = new Map(units.map((u) => [u.id, u.isHigh]));
  const name = new Map(units.map((u) => [u.id, u.name]));
  let worst = 0;
  let worstAt = -1;
  let mixedAt = -1;
  for (let h = 0; h < HOURS_PER_WEEK; h++) {
    const open = sessions.filter((x) => x.start <= h && x.end > h);
    if (open.length > worst) { worst = open.length; worstAt = h; }
    if (mixedAt < 0 && open.some((x) => high.get(x.unitId)) && open.some((x) => !high.get(x.unitId))) mixedAt = h;
  }
  if (worst > s.maxConcurrentValves) {
    out.push({ level: 'error', text: `${worst} محابس مفتوحة بنفس الوقت ${DAYS_AR[Math.floor(worstAt / 24)]} ${pad(worstAt % 24)}:00، والحد ${s.maxConcurrentValves}.` });
  }
  if (mixedAt >= 0) {
    out.push({ level: 'warning', text: `حارة مرتفعة وحارة منخفضة مفتوحين بنفس الوقت ${DAYS_AR[Math.floor(mixedAt / 24)]} ${pad(mixedAt % 24)}:00، الضغط ممكن ما يوصل للمرتفعة.` });
  }
  const used = sum(sessions.map((x) => (x.end - x.start) * x.flowM3h));
  if (used > supply * 1.02) {
    out.push({ level: 'error', text: `الجدول بيحتاج ${fmt(used)} م³ والمتوفر ${fmt(supply)} م³ بس.` });
  }
  for (const u of units) {
    const own = sessions.filter((x) => x.unitId === u.id).sort((a, b) => a.start - b.start);
    for (let i = 1; i < own.length; i++) {
      if (own[i].start < own[i - 1].end) out.push({ level: 'error', unitId: u.id, text: `دورين متداخلين لـ ${name.get(u.id)}.` });
    }
    const l = lpcdOf(u);
    if (u.population > 0 && l < s.minLpcdWarning) {
      out.push({ level: 'warning', unitId: u.id, text: `${name.get(u.id)} نزلت لـ ${round(l, 1)} لتر/فرد/يوم، تحت الحد ${s.minLpcdWarning}.` });
    }
  }
  return out;
}

export interface ValveEvent {
  t: number;
  action: 'open' | 'close' | 'reduce';
  valveId: string;
  unitName: string;
  note?: string;
}

/** Chronological valve instructions for the operator. */
export function valveInstructions(units: Unit[], sessions: Session[], s: Settings): ValveEvent[] {
  const unit = new Map(units.map((u) => [u.id, u]));
  const ev: ValveEvent[] = [];
  const lows = units.filter((u) => !u.isHigh).sort((a, b) => a.elevationM - b.elevationM).slice(0, 2);
  for (const x of sessions) {
    const u = unit.get(x.unitId)!;
    ev.push({
      t: x.start,
      action: 'open',
      valveId: u.valveId,
      unitName: u.name,
      note: u.isHigh ? `فتح جزئي ${Math.round(s.gentleFlowFactor * 100)}%، المي بتوصل بعد حوالي ${round(x.fillHours, 1)} ساعة` : `المي بتوصل بعد حوالي ${round(x.fillHours, 1)} ساعة`,
    });
    ev.push({ t: x.end, action: 'close', valveId: u.valveId, unitName: u.name });
    if (u.isHigh) {
      for (const l of lows) {
        const lowOpen = sessions.some((y) => y.unitId === l.id && y.start <= x.start && y.end > x.start);
        ev.push({ t: x.start, action: 'reduce', valveId: l.valveId, unitName: l.name, note: lowOpen ? 'مفتوح هلأ، قلّله لرفع الضغط' : 'تأكد إنه مسكّر' });
      }
    }
  }
  const rank = { close: 0, reduce: 1, open: 2 };
  // One "reduce" line per time: merge the low valves that must be closed or throttled together.
  const out: ValveEvent[] = [];
  const reduceAt = new Map<number, ValveEvent[]>();
  for (const e of ev) {
    if (e.action !== 'reduce') { out.push(e); continue; }
    const arr = reduceAt.get(e.t) ?? [];
    if (!arr.some((x) => x.valveId === e.valveId)) arr.push(e);
    reduceAt.set(e.t, arr);
  }
  for (const [t, arr] of reduceAt) {
    const anyOpen = arr.some((x) => x.note?.startsWith('مفتوح'));
    out.push({
      t,
      action: 'reduce',
      valveId: arr.map((x) => x.valveId).join(' و'),
      unitName: arr.map((x) => x.unitName).join('، '),
      note: anyOpen ? 'في واحد مفتوح، قلّله لرفع الضغط نحو الحارات المرتفعة' : 'تأكد إنهم مسكّرين أو مقللين لرفع الضغط نحو الحارات المرتفعة',
    });
  }
  return out
    .sort((a, b) => a.t - b.t || rank[a.action] - rank[b.action])
    .map((e) => ({ ...e, t: e.t % HOURS_PER_WEEK }));
}

export function isNight(t: number, s: Settings): boolean {
  return inWindow(t, s.lowDemandStart, s.lowDemandEnd);
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function fmt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}
