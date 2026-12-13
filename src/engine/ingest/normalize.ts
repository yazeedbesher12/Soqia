import type {
  BigConsumer, BillingRecord, Complaint, DatasetKey, LngLat, Neighborhood, PastScheduleRecord, PumpingRecord, QualityIssue,
} from '../types';
import { SCHEMA_BY_KEY, missingRequired, type FieldDef } from './schema';
import { fmtISO, parseDay, parseHour } from '../time';

export type RawRow = Record<string, unknown>;

export interface NormalizeResult<T> {
  records: T[];
  issues: QualityIssue[];
  /** Set when the file cannot be used at all (e.g. required columns missing). */
  fatal: string | null;
  rowCount: number;
}

const EXAMPLES = 8;

function str(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

function num(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/,/g, '').replace('٫', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function bool(v: unknown): boolean | null {
  const s = str(v)?.toLowerCase();
  if (s == null) return null;
  if (['نعم', 'yes', 'y', 'true', '1', 'صح'].includes(s)) return true;
  if (['لا', 'no', 'n', 'false', '0', 'خطأ'].includes(s)) return false;
  return null;
}

/** Excel serial day → ISO date. */
function excelDate(n: number): string {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86_400_000);
  return fmtISO(d);
}

function date(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) return fmtISO(v);
  if (typeof v === 'number') return v > 20000 ? excelDate(v) : null;
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

function month(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && v > 20000) return excelDate(v).slice(0, 7);
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-/.](\d{4})$/);
  if (m) return `${m[2]}-${m[1].padStart(2, '0')}`;
  const d = date(v);
  return d ? d.slice(0, 7) : null;
}

function hour(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v < 1 && v > 0 ? v * 24 : v; // Excel time fraction
  const h = parseHour(String(v));
  return Number.isFinite(h) ? h : null;
}

interface Problem {
  title: string;
  severity: QualityIssue['severity'];
  rows: RawRow[];
}

class Collector {
  private map = new Map<string, Problem>();
  add(title: string, severity: QualityIssue['severity'], row: RawRow) {
    let p = this.map.get(title);
    if (!p) this.map.set(title, (p = { title, severity, rows: [] }));
    p.rows.push(row);
  }
  issues(file: DatasetKey): QualityIssue[] {
    return [...this.map.values()].map((p, i) => ({
      id: `${file}-row-${i}`,
      file,
      severity: p.severity,
      title: `${p.title} (${p.rows.length.toLocaleString('en-US')} سجل)`,
      count: p.rows.length,
      records: p.rows.slice(0, EXAMPLES).map(simplify),
    }));
  }
}

function simplify(r: RawRow): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const [k, v] of Object.entries(r)) {
    if (k.startsWith('__')) continue;
    out[k] = v == null ? null : typeof v === 'number' ? v : String(v);
  }
  return out;
}

/** Read one mapped field and record a problem if it is missing or malformed. */
function reader(row: RawRow, mapping: Record<string, string | null>, fields: Record<string, FieldDef>, c: Collector) {
  return function get(key: string): unknown {
    const fd = fields[key];
    const col = mapping[key];
    const raw = col ? row[col] : undefined;
    const empty = raw == null || String(raw).trim() === '';
    if (empty) {
      if (fd.required) c.add(`قيمة ناقصة في «${fd.label}»`, 'warning', row);
      return null;
    }
    let v: unknown;
    switch (fd.kind) {
      case 'number': v = num(raw); break;
      case 'bool': v = bool(raw); break;
      case 'date': v = date(raw); break;
      case 'month': v = month(raw); break;
      case 'hour': v = hour(raw); break;
      case 'day': { const d = parseDay(String(raw)); v = Number.isFinite(d) ? d : null; break; }
      case 'enum': { const k = String(raw).trim().toLowerCase(); v = fd.values?.[k] ?? fd.values?.[String(raw).trim()] ?? null; break; }
      default: v = str(raw);
    }
    if (v == null || (typeof v === 'number' && Number.isNaN(v))) {
      c.add(`قيمة غير مفهومة في «${fd.label}»`, 'warning', row);
      return null;
    }
    return v;
  };
}

export function normalize(
  key: DatasetKey,
  rows: RawRow[],
  mapping: Record<string, string | null>,
  geometries?: LngLat[][][],
): NormalizeResult<unknown> {
  const schema = SCHEMA_BY_KEY[key];
  const missing = missingRequired(schema, mapping);
  if (missing.length) {
    return {
      records: [], issues: [], rowCount: rows.length,
      fatal: `الملف ناقصه أعمدة لازمة: ${missing.map((m) => `«${m.label}»`).join('، ')}. طابق الأعمدة أو نزّل القالب.`,
    };
  }
  if (!rows.length) return { records: [], issues: [], rowCount: 0, fatal: 'الملف فاضي، ما فيه ولا سطر بيانات.' };
  const fields = Object.fromEntries(schema.fields.map((x) => [x.key, x]));
  const c = new Collector();
  const out: unknown[] = [];
  const seen = new Set<string>();

  rows.forEach((row, i) => {
    const get = reader(row, mapping, fields, c);
    switch (key) {
      case 'neighborhoods': {
        const id = get('neighborhood_id') as string | null;
        if (!id) return;
        if (seen.has(id)) { c.add('حارة مكررة بنفس الرمز (انحسبت مرة وحدة)', 'warning', row); return; }
        seen.add(id);
        const pop = get('population') as number | null;
        if (pop != null && pop < 0) c.add('قيمة سالبة في «عدد السكان»', 'error', row);
        const valve = (get('valve_id') as string | null) ?? `nv-${id}`;
        const n: Neighborhood = {
          id,
          name: (get('name') as string | null) ?? id,
          zoneId: (get('zone_id') as string | null) ?? '',
          population: pop != null && pop >= 0 ? pop : null,
          elevationM: get('elevation_m') as number | null,
          endOfLine: (get('end_of_line') as boolean | null) ?? false,
          hasTank: (get('has_tank') as boolean | null) ?? false,
          tankCapacityM3: get('tank_capacity_m3') as number | null,
          networkLengthM: get('network_length_m') as number | null,
          avgPipeDiameterMm: get('avg_pipe_diameter_mm') as number | null,
          valveId: valve,
          hasSeparateValve: (get('has_separate_valve') as boolean | null) ?? true,
          polygons: geometries?.[i] ?? [],
        };
        out.push(n);
        return;
      }
      case 'bigConsumers': {
        const name = get('name') as string | null;
        const nId = get('neighborhood_id') as string | null;
        const need = get('daily_need_m3') as number | null;
        if (!name || !nId) return;
        if (need != null && need < 0) c.add('قيمة سالبة في «الاحتياج اليومي»', 'error', row);
        const b: BigConsumer = {
          name,
          type: ((get('type') as string | null) ?? 'other') as BigConsumer['type'],
          neighborhoodId: nId,
          dailyNeedM3: need != null && need >= 0 ? need : 0,
          critical: get('priority') === 'critical',
        };
        out.push(b);
        return;
      }
      case 'pumping': {
        const d = get('date') as string | null;
        const t = get('target_id') as string | null;
        const v = get('volume_m3') as number | null;
        if (!d || !t) return;
        const k = `${d}|${t}`;
        if (seen.has(k)) { c.add('يوم ضخ مكرر لنفس النقطة (انحسب أول سطر)', 'warning', row); return; }
        seen.add(k);
        if (v != null && v < 0) c.add('كمية ضخ سالبة (ما انحسبت)', 'error', row);
        const p: PumpingRecord = {
          date: d,
          targetId: t,
          volumeM3: v != null && v >= 0 ? v : NaN,
          hours: (get('pump_hours') as number | null) ?? NaN,
          avgPressureBar: get('avg_pressure_bar') as number | null,
        };
        out.push(p);
        return;
      }
      case 'billing': {
        const sub = get('subscriber_id') as string | null;
        const meter = get('meter_id') as string | null;
        const m = get('month') as string | null;
        const v = get('consumption_m3') as number | null;
        if (!sub || !m) return;
        const k = `${sub}|${meter}|${m}`;
        if (seen.has(k)) { c.add('فاتورة مكررة لنفس المشترك والشهر (انحسبت مرة وحدة)', 'warning', row); return; }
        seen.add(k);
        if (v != null && v < 0) c.add('استهلاك سالب (انعلّم وما انحسب بالمجاميع)', 'error', row);
        const b: BillingRecord = {
          subscriberId: sub,
          meterId: meter ?? sub,
          neighborhoodId: (get('neighborhood_id') as string | null) ?? null,
          address: (get('address') as string | null) ?? null,
          month: m,
          consumptionM3: v ?? NaN,
          meterType: ((get('meter_type') as string | null) ?? 'regular') as BillingRecord['meterType'],
        };
        out.push(b);
        return;
      }
      case 'complaints': {
        const d = get('date') as string | null;
        const nId = get('neighborhood_id') as string | null;
        if (!d || !nId) return;
        const x: Complaint = { date: d, neighborhoodId: nId, type: ((get('complaint_type') as string | null) ?? 'other') as Complaint['type'] };
        out.push(x);
        return;
      }
      case 'pastSchedule': {
        const w = get('week_start') as string | null;
        const nId = get('neighborhood_id') as string | null;
        const day = get('day') as number | null;
        const a = get('start_time') as number | null;
        const b = get('end_time') as number | null;
        if (!w || !nId || day == null || a == null || b == null) return;
        const x: PastScheduleRecord = { weekStart: w, neighborhoodId: nId, day, startHour: a, endHour: b };
        out.push(x);
        return;
      }
    }
  });

  return { records: out, issues: c.issues(key), fatal: out.length ? null : 'ما قدرنا نقرأ ولا سطر صالح من الملف. تأكد من مطابقة الأعمدة.', rowCount: rows.length };
}
