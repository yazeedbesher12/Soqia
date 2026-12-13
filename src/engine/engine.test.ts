import { describe, expect, it } from 'vitest';
import { dailyNeedM3, fillHours, flowFromDiameter, networkVolumeM3 } from './demand';
import { cv, mean } from './stats';
import { equityMetrics, scheduleRows } from './equity';
import { forecastNext } from './loss';
import { priorities } from './priority';
import { buildSchedule, checkSchedule, valveInstructions } from './scheduler';
import { DEFAULT_SETTINGS } from './settings';
import { hoursInWindow, monthLabel, weekRangeLabel, weekStartOf, parseDay, parseHour } from './time';
import type { EquityRow, Settings, Unit } from './types';
import { normalize } from './ingest/normalize';
import { autoMap, SCHEMA_BY_KEY } from './ingest/schema';
import { assemble, demoParsedFiles } from './ingest/assemble';
import { analyze } from './analyze';
import { generateDemo } from '../data/demo';
import { describeChanges } from './diff';

const S: Settings = { ...DEFAULT_SETTINGS };

function unit(p: Partial<Unit> & { id: string }): Unit {
  return {
    valveId: p.id, name: p.id, memberIds: [p.id], population: 1000, elevationM: 600, endOfLine: false, isHigh: false,
    networkVolumeM3: 50, fillHours: 1, flowM3h: 40, lossRate: 0.25, lossRateSource: 'measured', bigConsumerDailyM3: 0,
    criticalDailyM3: 0, dailyNeedM3: 133.3, ...p,
  };
}

describe('demand', () => {
  it('daily need = (pop × lpcd ÷ 1000 + big consumers) ÷ (1 − loss)', () => {
    expect(dailyNeedM3(1000, 100, 0, 0.3)).toBeCloseTo(142.857, 2);
    expect(dailyNeedM3(1237, 100, 4.2, 0.24)).toBeCloseTo((123.7 + 4.2) / 0.76, 6);
    expect(dailyNeedM3(500, 100, 0, 0)).toBe(50);
  });

  it('network volume = π × (d/2)² × L, fill hours = volume ÷ flow', () => {
    const v = networkVolumeM3(150, 6870);
    expect(v).toBeCloseTo(Math.PI * 0.075 ** 2 * 6870, 6);
    expect(v).toBeCloseTo(121.4, 1);
    expect(fillHours(v, 50)).toBeCloseTo(2.428, 2);
    expect(fillHours(10, 0)).toBe(0);
  });

  it('valve flow from diameter at 1 m/s', () => {
    expect(flowFromDiameter(150, 1)).toBeCloseTo(63.6, 1);
  });
});

describe('equity', () => {
  it('coefficient of variation', () => {
    expect(cv([100, 100, 100])).toBe(0);
    expect(cv([50, 150])).toBeCloseTo(0.5, 6);
    expect(mean([1, 2, 3])).toBe(2);
  });

  it('gap, ratio and count below reference', () => {
    const rows: EquityRow[] = [
      { unitId: 'a', name: 'a', population: 1000, lpcd: 45, weeklyHours: 10 },
      { unitId: 'b', name: 'b', population: 1000, lpcd: 140, weeklyHours: 28 },
      { unitId: 'c', name: 'c', population: 0, lpcd: NaN, weeklyHours: 0 },
    ];
    const m = equityMetrics(rows, S);
    expect(m.gap).toBe(95);
    expect(m.max?.unitId).toBe('b');
    expect(m.min?.unitId).toBe('a');
    expect(m.belowReference).toBe(1);
    expect(m.mean).toBe(92.5);
  });
});

describe('priority', () => {
  it('scores elevation, end of line, compensation and complaints with the configured weights', () => {
    const units = [unit({ id: 'low', elevationM: 500 }), unit({ id: 'high', elevationM: 750, endOfLine: true })];
    const complaints = Array.from({ length: 10 }, (_, i) => ({ date: '2026-11-2' + (i % 9), neighborhoodId: 'high', type: 'no_water' as const }));
    const p = priorities(units, complaints, new Map([['low', 1.2], ['high', 0.6]]), S);
    const hi = p.find((x) => x.unitId === 'high')!;
    const lo = p.find((x) => x.unitId === 'low')!;
    expect(hi.elevation).toBe(1);
    expect(hi.endOfLine).toBe(1);
    expect(hi.compensation).toBeCloseTo(0.8, 6);
    expect(hi.complaints).toBe(1);
    expect(hi.total).toBeCloseTo(30 + 25 + 30 * 0.8 + 15, 6);
    expect(lo.total).toBe(0);
  });
});

describe('scheduler', () => {
  const units = [
    unit({ id: 'V-1', elevationM: 520 }),
    unit({ id: 'V-2', elevationM: 560 }),
    unit({ id: 'V-3', elevationM: 740, isHigh: true, endOfLine: true, flowM3h: 32 }),
  ];
  const prio = priorities(units, [], new Map([['V-3', 0.6]]), S);
  const res = buildSchedule({ units, priorities: prio, weeklySupplyM3: 2000, settings: S });

  it('gives every session written reasons', () => {
    expect(res.sessions.length).toBeGreaterThan(0);
    for (const x of res.sessions) {
      expect(x.reasons.length).toBeGreaterThan(0);
      expect(x.reasons.some((r) => r.kind === 'share')).toBe(true);
      expect(x.reasons.some((r) => r.kind === 'fill')).toBe(true);
    }
  });

  it('serves elevated units at night with compensation noted', () => {
    const high = res.sessions.filter((x) => x.unitId === 'V-3');
    expect(high.length).toBeGreaterThan(0);
    for (const x of high) {
      expect(hoursInWindow(x.start, x.end, S.lowDemandStart, S.lowDemandEnd)).toBeGreaterThan((x.end - x.start) / 2);
      expect(x.reasons.some((r) => r.kind === 'compensation')).toBe(true);
    }
  });

  it('respects concurrency and never overlaps elevated with low units', () => {
    expect(checkSchedule(units, res.sessions, S, 2000, () => 100).filter((w) => w.level === 'error')).toEqual([]);
    for (const h of res.sessions.filter((x) => x.unitId === 'V-3')) {
      const clash = res.sessions.filter((x) => x.unitId !== 'V-3' && x.start < h.end && x.end > h.start);
      expect(clash).toEqual([]);
    }
  });

  it('reserves critical consumers before splitting the rest', () => {
    const withHospital = [unit({ id: 'H', criticalDailyM3: 20, dailyNeedM3: 160 }), unit({ id: 'X' })];
    const r = buildSchedule({ units: withHospital, priorities: priorities(withHospital, [], new Map(), S), weeklySupplyM3: 1000, settings: S });
    expect(r.criticalReservedM3).toBeCloseTo((20 * 7) / 0.75, 6);
    const h = r.allocations.find((a) => a.unitId === 'H')!;
    const x = r.allocations.find((a) => a.unitId === 'X')!;
    expect(h.weeklyTargetM3).toBeGreaterThan(x.weeklyTargetM3);
  });

  it('flags edits that drop a unit under the minimum', () => {
    const w = checkSchedule(units, res.sessions.filter((x) => x.unitId !== 'V-1'), S, 2000, (u) => (u.id === 'V-1' ? 0 : 100));
    expect(w.some((x) => x.unitId === 'V-1' && x.level === 'warning')).toBe(true);
  });

  it('writes valve instructions in time order', () => {
    const ev = valveInstructions(units, res.sessions, S);
    for (let i = 1; i < ev.length; i++) expect(ev[i].t).toBeGreaterThanOrEqual(ev[i - 1].t - 0.001 - (ev[i].t < ev[i - 1].t ? 168 : 0));
    expect(ev.some((e) => e.action === 'reduce')).toBe(true);
    // One merged "reduce" line per time.
    const reduceTimes = ev.filter((e) => e.action === 'reduce').map((e) => e.t);
    expect(new Set(reduceTimes).size).toBe(reduceTimes.length);
  });
});

describe('manager edits', () => {
  const units = [unit({ id: 'V-1', name: 'رفيديا' })];
  const base = { unitId: 'V-1', fillHours: 1, flowM3h: 40, reasons: [], origin: 'engine' as const };
  const proposed = [{ ...base, id: 'a', start: 8, end: 12 }, { ...base, id: 'b', start: 56, end: 62 }];

  it('describes moves, deletions and additions against the proposal', () => {
    const current = [{ ...base, id: 'a', start: 11, end: 15 }, { ...base, id: 'm', start: 100, end: 104, origin: 'manual' as const }];
    const c = describeChanges(units, proposed, current);
    expect(c).toHaveLength(3);
    expect(c[0]).toMatch(/^نقل دور رفيديا/);
    expect(c[1]).toMatch(/^حذف دور رفيديا/);
    expect(c[2]).toMatch(/^إضافة دور/);
    expect(describeChanges(units, proposed, proposed)).toEqual([]);
  });
});

describe('forecast', () => {
  it('uses the 3-month average when history is short', () => {
    const f = forecastNext([{ month: '2026-09', value: 90 }, { month: '2026-10', value: 100 }, { month: '2026-11', value: 110 }]);
    expect(f?.nextMonth).toBe('2026-12');
    expect(f?.value).toBe(100);
    expect(f?.seasonalFactor).toBeNull();
  });

  it('applies the seasonal index of the same month last year', () => {
    const vals = [93, 90, 91, 95, 100, 106, 112, 115, 113, 103, 99, 96];
    const series = vals.map((v, i) => ({ month: `${i === 0 ? 2025 : 2026}-${String(i === 0 ? 12 : i).padStart(2, '0')}`, value: v }));
    const f = forecastNext(series)!;
    expect(f.seasonalFactor).not.toBeNull();
    expect(f.value).toBeLessThan(f.avg3); // December is below the Sep–Nov level
  });
});

describe('time', () => {
  it('formats Levantine month names and week ranges', () => {
    expect(monthLabel('2026-12')).toBe('كانون الأول 2026');
    expect(weekRangeLabel('2026-12-05')).toBe('5–11 كانون الأول');
    expect(weekStartOf('2026-12-09')).toBe('2026-12-05');
    expect(parseDay('الأحد')).toBe(1);
    expect(parseHour('22:30')).toBe(22.5);
  });
});

describe('ingest', () => {
  it('maps Arabic headers automatically', () => {
    const m = autoMap(SCHEMA_BY_KEY.complaints, ['التاريخ', 'رمز الحارة', 'نوع الشكوى']);
    expect(m).toEqual({ date: 'التاريخ', neighborhood_id: 'رمز الحارة', complaint_type: 'نوع الشكوى' });
  });

  it('reports missing columns instead of throwing', () => {
    const r = normalize('pumping', [{ foo: 1 }], autoMap(SCHEMA_BY_KEY.pumping, ['foo']));
    expect(r.fatal).toMatch(/ناقصه أعمدة/);
    expect(r.records).toEqual([]);
  });

  it('marks bad values and keeps going', () => {
    const rows = [
      { subscriber_id: 'S1', meter_id: 'M1', month: '2026-10', consumption_m3: '-3' },
      { subscriber_id: 'S1', meter_id: 'M1', month: '2026-10', consumption_m3: '5' },
      { subscriber_id: 'S2', meter_id: 'M2', month: '10/2026', consumption_m3: 'abc' },
    ];
    const r = normalize('billing', rows, autoMap(SCHEMA_BY_KEY.billing, Object.keys(rows[0])));
    expect(r.fatal).toBeNull();
    expect(r.records.length).toBe(2);
    expect(r.issues.map((i) => i.title).join(' ')).toMatch(/سالب/);
    expect(r.issues.map((i) => i.title).join(' ')).toMatch(/مكررة/);
  });
});

describe('demo data, end to end', () => {
  const { dataset, issues } = assemble(demoParsedFiles(generateDemo()), 'demo');
  const a = analyze(dataset, issues, S);
  const byName = (name: string) => a.before.rows.find((r) => r.name === name)!;

  it('has the intended starting picture', () => {
    expect(dataset.neighborhoods.length).toBe(9);
    expect(a.quality.subscribers).toBeGreaterThanOrEqual(1200);
    expect(a.quality.subscribers).toBeLessThanOrEqual(1500);
    const unlinked = a.quality.unlinkedSubscribers / a.quality.subscribers;
    expect(unlinked).toBeGreaterThan(0.02);
    expect(unlinked).toBeLessThan(0.04);
    expect(byName('الضاحية').lpcd).toBeGreaterThan(40);
    expect(byName('الضاحية').lpcd).toBeLessThan(50);
    expect(byName('رفيديا').lpcd).toBeGreaterThan(130);
    expect(a.quality.issues.some((i) => i.title.includes('تشرين الأول') && i.title.includes('المخفية'))).toBe(true);
  });

  it('raises the planted alerts', () => {
    const loss = a.alerts.find((x) => x.kind === 'loss_gap' && x.neighborhoodId === 'N07')!;
    expect(loss).toBeTruthy();
    expect(loss.title).toMatch(/3[6-9]%|40%/);
    expect(loss.lostValueIls).toBeGreaterThan(0);
    expect(a.alerts.some((x) => x.kind === 'zero_meter')).toBe(true);
    expect(a.alerts[0].neighborhoodId).toBe('N07');
  });

  it('the proposed schedule narrows the gap clearly but not perfectly', () => {
    expect(a.proposed.gap).toBeLessThan(a.before.gap * 0.5);
    expect(a.proposed.gap).toBeGreaterThan(5);
    expect(a.proposed.cv).toBeLessThan(a.before.cv);
    for (const x of a.schedule.sessions) expect(x.reasons.length).toBeGreaterThan(0);
  });

  it('schedule fits within supply and valve limits', () => {
    const errors = checkSchedule(a.units, a.schedule.sessions, S, a.supply.m3, () => 100).filter((w) => w.level === 'error');
    expect(errors).toEqual([]);
    expect(scheduleRows(a.units, a.schedule.sessions, S).every((r) => r.lpcd > 0)).toBe(true);
  });

  it('groups the two neighborhoods without a separate valve', () => {
    const grouped = a.units.find((u) => u.memberIds.length === 2)!;
    expect(grouped.valveId).toBe('V-06');
  });
});
