// Demo data for one pressure zone in Nablus. All numbers are invented ("بيانات تجريبية"),
// shaped to reproduce the problems the pilot must surface. Deterministic: same seed, same files.

import { addDays, addMonths, daysInMonth, parseDate } from '../engine/time';
import areas from './nablus/areas.json';

type Row = Record<string, string | number>;

export interface DemoFiles {
  neighborhoodsGeo: GeoJSONFeatureCollection;
  bigConsumers: Row[];
  pumping: Row[];
  billing: Row[];
  complaints: Row[];
  pastSchedule: Row[];
}

export interface GeoJSONFeatureCollection {
  type: 'FeatureCollection';
  features: { type: 'Feature'; properties: Record<string, string | number>; geometry: { type: 'Polygon'; coordinates: number[][][] } }[];
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (x: number) => Math.round(x * 10) / 10;

interface Spec {
  id: string;
  name: string;
  pop: number;
  eol: boolean;
  tank: number; // 0 = no tank
  len: number;
  diam: number;
  valve: string;
  separate: boolean;
  lpcd: number; // delivered before, measured at the entry
  loss: number; // true physical loss (unlinked subscribers add ~2.5 points on top)
  pressure: number;
  sessions: [number, number, number][]; // day (0 = Sat), start, end
  complaintsPerWeek: number;
}

// Al-Dahiya is the end-of-line neighborhood of the story. Elevations come from the terrain (areas.json).
const SPECS: Spec[] = [
  { id: 'N01', name: 'رفيديا', pop: 1612, eol: false, tank: 120, len: 6340, diam: 150, valve: 'V-03', separate: true, lpcd: 141.7, loss: 0.19, pressure: 3.4, sessions: [[0, 8, 16], [2, 8, 16], [4, 8, 16], [6, 10, 14]], complaintsPerWeek: 0.15 },
  { id: 'N02', name: 'المخفية', pop: 1284, eol: false, tank: 0, len: 5120, diam: 125, valve: 'V-02', separate: true, lpcd: 88.3, loss: 0.22, pressure: 2.1, sessions: [[1, 10, 16], [3, 10, 16], [5, 10, 16]], complaintsPerWeek: 0.5 },
  { id: 'N03', name: 'الضاحية', pop: 1237, eol: true, tank: 60, len: 6870, diam: 150, valve: 'V-07', separate: true, lpcd: 51.8, loss: 0.24, pressure: 0.6, sessions: [[0, 12, 18], [4, 12, 18]], complaintsPerWeek: 5.6 },
  { id: 'N04', name: 'الجبل الشمالي', pop: 1091, eol: false, tank: 0, len: 4980, diam: 125, valve: 'V-08', separate: true, lpcd: 63.4, loss: 0.21, pressure: 0.9, sessions: [[1, 14, 20], [5, 14, 20]], complaintsPerWeek: 2.3 },
  { id: 'N05', name: 'المساكن الشعبية', pop: 948, eol: false, tank: 0, len: 3410, diam: 125, valve: 'V-06', separate: false, lpcd: 96.2, loss: 0.25, pressure: 2.4, sessions: [[0, 14, 22], [2, 14, 22], [4, 14, 22]], complaintsPerWeek: 0.3 },
  { id: 'N06', name: 'شارع عمّان', pop: 873, eol: false, tank: 0, len: 2960, diam: 100, valve: 'V-06', separate: false, lpcd: 92.7, loss: 0.23, pressure: 2.2, sessions: [[0, 14, 22], [2, 14, 22], [4, 14, 22]], complaintsPerWeek: 0.2 },
  { id: 'N07', name: 'خلة العامود', pop: 1163, eol: false, tank: 0, len: 4450, diam: 125, valve: 'V-04', separate: true, lpcd: 101.8, loss: 0.34, pressure: 1.8, sessions: [[1, 6, 14], [3, 6, 14], [5, 6, 12]], complaintsPerWeek: 0.8 },
  { id: 'N08', name: 'البلدة القديمة', pop: 1438, eol: false, tank: 0, len: 3870, diam: 125, valve: 'V-01', separate: true, lpcd: 112.6, loss: 0.26, pressure: 2.9, sessions: [[0, 6, 14], [2, 6, 14], [4, 6, 12], [6, 6, 12]], complaintsPerWeek: 0.3 },
  { id: 'N09', name: 'عراق التايه', pop: 1026, eol: false, tank: 0, len: 4210, diam: 125, valve: 'V-05', separate: true, lpcd: 71.2, loss: 0.2, pressure: 1.3, sessions: [[2, 10, 16], [5, 8, 14]], complaintsPerWeek: 1.6 },
];

export const DEMO_ZONE_ID = 'Z-02';
export const DEMO_WEEK_START = '2026-12-05';
const PUMP_FROM = '2026-09-06';
const PUMP_DAYS = 90; // → 2026-12-04
const FIRST_BILL_MONTH = '2025-12';
const SEASON: Record<string, number> = { '01': 0.9, '02': 0.91, '03': 0.95, '04': 1.0, '05': 1.06, '06': 1.12, '07': 1.15, '08': 1.13, '09': 1.03, '10': 0.99, '11': 0.96, '12': 0.93 };
const PAST_WEEKS = ['2026-11-07', '2026-11-14', '2026-11-21', '2026-11-28'];

function sessionsFor(spec: Spec, weekStart: string | null): [number, number, number][] {
  // 21 November: Al-Dahiya's Wednesday turn was cancelled after a pipe repair (a realistic gap).
  if (spec.id === 'N03' && weekStart === '2026-11-21') return spec.sessions.slice(0, 1);
  return spec.sessions;
}

function effFlow(spec: Spec): number {
  const hours = spec.sessions.reduce((a, [, s, e]) => a + (e - s), 0);
  return (spec.lpcd * spec.pop * 7) / 1000 / hours;
}

// Neighborhood outlines come from the generated basemap (scripts/build-basemap.mjs): cells drawn
// around each neighborhood's real location and clipped to the built-up area of the city.
// Elevation = median ground height inside the outline, from the same terrain the map draws.
const elevationOf = new Map(areas.neighborhoods.map((n) => [n.id, n.elevation]));

function geometry(): Map<string, number[][]> {
  return new Map(areas.neighborhoods.map((n) => [n.id, n.ring]));
}
export function generateDemo(): DemoFiles {
  const rand = mulberry32(20261205);
  const noise = (a: number, b: number) => a + (b - a) * rand();
  // The old grid geometry drew 80 numbers from the stream; keep that so the calibrated series stay put.
  for (let i = 0; i < 80; i++) rand();
  const geo = geometry();

  const neighborhoodsGeo: GeoJSONFeatureCollection = {
    type: 'FeatureCollection',
    features: SPECS.map((s) => ({
      type: 'Feature',
      properties: {
        neighborhood_id: s.id,
        name: s.name,
        zone_id: DEMO_ZONE_ID,
        population: s.pop,
        elevation_m: elevationOf.get(s.id) ?? 0,
        end_of_line: s.eol ? 'نعم' : 'لا',
        has_tank: s.tank ? 'نعم' : 'لا',
        tank_capacity_m3: s.tank || '',
        network_length_m: s.len,
        avg_pipe_diameter_mm: s.diam,
        valve_id: s.valve,
        has_separate_valve: s.separate ? 'نعم' : 'لا',
      },
      geometry: { type: 'Polygon', coordinates: [geo.get(s.id)!] },
    })),
  };

  const bigConsumers: Row[] = [
    { name: 'مستشفى رفيديا', type: 'مستشفى', neighborhood_id: 'N01', daily_need_m3: 18.4, priority: 'حرج' },
    { name: 'مدرسة الضاحية الثانوية للبنات', type: 'مدرسة', neighborhood_id: 'N03', daily_need_m3: 4.2, priority: 'عادي' },
    { name: 'مدرسة المخفية الأساسية', type: 'مدرسة', neighborhood_id: 'N02', daily_need_m3: 3.6, priority: 'عادي' },
    { name: 'مصبنة البلدة القديمة', type: 'صناعة', neighborhood_id: 'N08', daily_need_m3: 6.8, priority: 'عادي' },
    { name: 'فندق شارع عمّان', type: 'سياحة', neighborhood_id: 'N06', daily_need_m3: 2.9, priority: 'عادي' },
    { name: 'مسجد خلة العامود', type: 'مسجد', neighborhood_id: 'N07', daily_need_m3: 1.7, priority: 'عادي' },
  ];

  // Pumping: one row per neighborhood entry per day, plus the zone inlet.
  const pumping: Row[] = [];
  const monthlyInflow = new Map<string, Map<string, number>>();
  for (let d = 0; d < PUMP_DAYS; d++) {
    const date = addDays(PUMP_FROM, d);
    const dow = (parseDate(date).getUTCDay() + 1) % 7; // 0 = Saturday
    const weekStart = addDays(date, -dow);
    let zone = 0;
    for (const s of SPECS) {
      const hours = sessionsFor(s, PAST_WEEKS.includes(weekStart) ? weekStart : null)
        .filter(([day]) => day === dow)
        .reduce((a, [, st, en]) => a + (en - st), 0);
      const vol = hours ? r1(hours * effFlow(s) * noise(0.9, 1.1)) : 0;
      zone += vol;
      // Iraq al-Tayeh: SCADA logger offline for four days.
      if (s.id === 'N09' && date >= '2026-10-12' && date <= '2026-10-15') continue;
      pumping.push({
        date,
        target_id: s.id,
        volume_m3: vol,
        pump_hours: hours,
        avg_pressure_bar: hours ? r1(s.pressure * noise(0.85, 1.15) * 10) / 10 : '',
      });
    }
    pumping.push({ date, target_id: DEMO_ZONE_ID, volume_m3: r1(zone * noise(1.015, 1.035)), pump_hours: 24, avg_pressure_bar: r1(noise(3.9, 4.3) * 10) / 10 });
  }
  for (const s of SPECS) {
    const m = new Map<string, number>();
    for (let k = 0; k < 12; k++) {
      const month = addMonths(FIRST_BILL_MONTH, k);
      m.set(month, ((s.lpcd * s.pop) / 1000) * daysInMonth(month));
    }
    monthlyInflow.set(s.id, m);
  }

  // Billing: ~1,400 subscribers, 12 months, with the intended anomalies.
  const billing: Row[] = [];
  const unmatchedStreets = ['شارع سفيان، بناية 4', 'دوار الشهداء', 'شارع فيصل', 'قرب مجمع الكراجات', 'شارع حطين، طابق 2', 'بناية الأمل'];
  let subNo = 10213;
  let meterNo = 58007;
  const rows: { sub: string; meter: string; nId: string; addr: string; type: string; w: number; spec: Spec; mode: 'normal' | 'unlinked' | 'address' }[] = [];
  for (const s of SPECS) {
    const n = Math.round(s.pop / 7.6);
    for (let i = 0; i < n; i++) {
      subNo += 1 + Math.floor(rand() * 3);
      meterNo += 1 + Math.floor(rand() * 5);
      const w = Math.exp((rand() + rand() + rand() - 1.5) * 0.55);
      const roll = rand();
      const mode = roll < 0.03 ? 'unlinked' : roll < 0.048 ? 'address' : 'normal';
      rows.push({
        sub: `S-${subNo}`, meter: `M-${meterNo}`, nId: s.id,
        addr: mode === 'unlinked' ? unmatchedStreets[Math.floor(rand() * unmatchedStreets.length)] : `${s.name}، بناية ${1 + Math.floor(rand() * 60)}`,
        type: rand() < 0.62 ? 'مسبق الدفع' : 'عادي', w, spec: s, mode,
      });
    }
  }
  const weightSum = new Map<string, number>();
  for (const r of rows) weightSum.set(r.nId, (weightSum.get(r.nId) ?? 0) + r.w);
  const zeroMeter = rows.find((r) => r.nId === 'N08' && r.mode === 'normal' && r.w > 0.9)!;
  const stuckMeter = rows.find((r) => r.nId === 'N05' && r.mode === 'normal' && r.w > 0.9)!;
  for (let k = 0; k < 12; k++) {
    const month = addMonths(FIRST_BILL_MONTH, k);
    const season = SEASON[month.slice(5)];
    for (const r of rows) {
      if (r.nId === 'N02' && month === '2026-10') continue; // month missing from the export
      const total = monthlyInflow.get(r.nId)!.get(month)! * (1 - r.spec.loss) * season;
      let v = r1(total * (r.w / weightSum.get(r.nId)!) * noise(0.9, 1.1));
      if (r.nId === 'N04' && month === '2026-11') v = r1(v * 0.61);
      if (r === zeroMeter && month >= '2026-08') v = 0;
      if (r === stuckMeter && month >= '2026-07') v = 14;
      billing.push({
        subscriber_id: r.sub,
        meter_id: r.meter,
        neighborhood_id: r.mode === 'normal' ? r.nId : '',
        address: r.addr,
        month,
        consumption_m3: v,
        meter_type: r.type,
      });
    }
  }
  // A few dirty rows: duplicates, negatives, one outlier.
  for (let i = 0; i < 6; i++) billing.push({ ...billing[Math.floor(rand() * billing.length)] });
  billing[731].consumption_m3 = -3.4;
  billing[5120].consumption_m3 = -1.8;
  billing[9044].consumption_m3 = 412.6;

  // Complaints over the 12 weeks before the schedule week.
  const complaints: Row[] = [];
  const types: Record<string, [string, number][]> = {
    hill: [['ما وصلت مي', 0.62], ['ضغط ضعيف', 0.33], ['غيره', 0.05]],
    leak: [['كسر', 0.55], ['ضغط ضعيف', 0.25], ['ما وصلت مي', 0.2]],
    other: [['ضغط ضعيف', 0.4], ['ما وصلت مي', 0.3], ['كسر', 0.2], ['غيره', 0.1]],
  };
  for (const s of SPECS) {
    const t = s.pressure < 1.5 ? types.hill : s.id === 'N07' ? types.leak : types.other;
    for (let wk = 12; wk >= 1; wk--) {
      const ramp = s.id === 'N03' ? 0.75 + (12 - wk) * 0.045 : 1;
      let n = s.complaintsPerWeek * ramp;
      while (n > 0) {
        if (rand() < Math.min(1, n)) {
          const date = addDays(DEMO_WEEK_START, -wk * 7 + Math.floor(rand() * 7));
          let x = rand();
          const type = t.find(([, p]) => (x -= p) < 0)?.[0] ?? t[0][0];
          complaints.push({ date, neighborhood_id: s.id, complaint_type: type });
        }
        n -= 1;
      }
    }
  }
  complaints.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const pastSchedule: Row[] = [];
  for (const w of PAST_WEEKS) {
    for (const s of SPECS) {
      for (const [day, st, en] of sessionsFor(s, w)) {
        pastSchedule.push({ week_start: w, neighborhood_id: s.id, day: ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'][day], start_time: `${String(st).padStart(2, '0')}:00`, end_time: `${String(en % 24).padStart(2, '0')}:00` });
      }
    }
  }

  return { neighborhoodsGeo, bigConsumers, pumping, billing, complaints, pastSchedule };
}
