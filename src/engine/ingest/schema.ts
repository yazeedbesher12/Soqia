import type { DatasetKey } from '../types';

export type FieldKind = 'string' | 'number' | 'bool' | 'date' | 'month' | 'hour' | 'day' | 'enum';

export interface FieldDef {
  key: string;
  label: string;
  required: boolean;
  kind: FieldKind;
  aliases: string[];
  /** For enums: accepted spellings → canonical value. */
  values?: Record<string, string>;
  example: string;
}

export interface FileSchema {
  key: DatasetKey;
  fileName: string;
  title: string;
  description: string;
  accepts: string;
  fields: FieldDef[];
  required: boolean;
}

const f = (key: string, label: string, kind: FieldKind, required: boolean, example: string, aliases: string[] = [], values?: Record<string, string>): FieldDef => ({
  key, label, kind, required, example, aliases, values,
});

export const SCHEMAS: FileSchema[] = [
  {
    key: 'neighborhoods',
    fileName: 'neighborhoods.geojson',
    title: 'الحارات (من GIS)',
    description: 'حدود الحارات وخصائصها. GeoJSON بيعطي الحدود للخريطة، وCSV بيشتغل بدون خريطة.',
    accepts: '.geojson,.json,.csv,.xlsx,.xls',
    required: true,
    fields: [
      f('neighborhood_id', 'رمز الحارة', 'string', true, 'N03', ['id', 'رمز الحارة', 'رمز_الحارة', 'nbhd_id', 'code']),
      f('name', 'اسم الحارة', 'string', true, 'الضاحية', ['اسم الحارة', 'الاسم', 'name_ar', 'nbhd_name']),
      f('zone_id', 'المنطقة', 'string', false, 'Z-02', ['zone', 'المنطقة', 'رمز المنطقة', 'pressure_zone']),
      f('population', 'عدد السكان', 'number', true, '1237', ['pop', 'السكان', 'عدد السكان']),
      f('elevation_m', 'الارتفاع (م)', 'number', true, '742', ['elevation', 'الارتفاع', 'elev', 'z']),
      f('end_of_line', 'آخر الخط', 'bool', false, 'نعم', ['آخر الخط', 'eol', 'end_line']),
      f('has_tank', 'في خزان', 'bool', false, 'نعم', ['خزان', 'tank']),
      f('tank_capacity_m3', 'سعة الخزان (م³)', 'number', false, '60', ['tank_capacity', 'سعة الخزان']),
      f('network_length_m', 'طول الشبكة (م)', 'number', false, '6870', ['network_length', 'طول الشبكة', 'pipe_length_m']),
      f('avg_pipe_diameter_mm', 'متوسط قطر الأنابيب (مم)', 'number', false, '150', ['pipe_diameter_mm', 'قطر الأنابيب', 'diameter_mm', 'dn']),
      f('valve_id', 'رمز المحبس', 'string', true, 'V-07', ['valve', 'المحبس', 'رمز المحبس']),
      f('has_separate_valve', 'إلها محبس منفصل', 'bool', false, 'نعم', ['separate_valve', 'محبس منفصل']),
    ],
  },
  {
    key: 'bigConsumers',
    fileName: 'big_consumers.csv',
    title: 'المستهلكين الكبار',
    description: 'مستشفيات ومدارس ومصانع واحتياجها اليومي. الحرج بينحجزله قبل التوزيع.',
    accepts: '.csv,.xlsx,.xls',
    required: false,
    fields: [
      f('name', 'الاسم', 'string', true, 'مستشفى رفيديا', ['الاسم', 'consumer_name']),
      f('type', 'النوع', 'enum', true, 'مستشفى', ['النوع', 'category'], {
        'مستشفى': 'hospital', hospital: 'hospital', 'مدرسة': 'school', school: 'school', 'صناعة': 'industry', 'مصنع': 'industry', industry: 'industry',
        'سياحة': 'tourism', 'فندق': 'tourism', tourism: 'tourism', 'مسجد': 'mosque', mosque: 'mosque', 'غيره': 'other', 'أخرى': 'other', other: 'other',
      }),
      f('neighborhood_id', 'رمز الحارة', 'string', true, 'N01', ['رمز الحارة', 'nbhd_id']),
      f('daily_need_m3', 'الاحتياج اليومي (م³)', 'number', true, '18.4', ['daily_need', 'الاحتياج اليومي', 'need_m3']),
      f('priority', 'الأولوية', 'enum', true, 'حرج', ['الأولوية'], { 'حرج': 'critical', critical: 'critical', 'عادي': 'normal', normal: 'normal' }),
    ],
  },
  {
    key: 'pumping',
    fileName: 'pumping.csv',
    title: 'الضخ (من SCADA)',
    description: 'الكميات اليومية عند مدخل المنطقة أو مدخل كل حارة.',
    accepts: '.csv,.xlsx,.xls',
    required: false,
    fields: [
      f('date', 'التاريخ', 'date', true, '2026-11-28', ['التاريخ', 'day', 'timestamp']),
      f('target_id', 'رمز المنطقة أو نقطة الدخول', 'string', true, 'N03', ['zone_or_entry', 'entry_point', 'رمز المنطقة', 'نقطة الدخول', 'neighborhood_id', 'zone_id']),
      f('volume_m3', 'الكمية (م³)', 'number', true, '163.4', ['volume', 'الكمية', 'flow_m3']),
      f('pump_hours', 'ساعات الضخ', 'number', false, '10', ['hours', 'ساعات الضخ']),
      f('avg_pressure_bar', 'متوسط الضغط (بار)', 'number', false, '0.7', ['pressure', 'الضغط', 'pressure_bar']),
    ],
  },
  {
    key: 'billing',
    fileName: 'billing.csv',
    title: 'الفوترة',
    description: 'الاستهلاك الشهري لكل مشترك، بأرقام المشتركين بدون أسماء.',
    accepts: '.csv,.xlsx,.xls',
    required: false,
    fields: [
      f('subscriber_id', 'رقم المشترك', 'string', true, 'S-10482', ['subscriber', 'رقم المشترك', 'account_no']),
      f('meter_id', 'رقم العداد', 'string', true, 'M-58120', ['meter', 'رقم العداد', 'meter_no']),
      f('neighborhood_id', 'رمز الحارة', 'string', false, 'N03', ['رمز الحارة', 'nbhd_id']),
      f('address', 'العنوان', 'string', false, 'الضاحية، شارع المدارس', ['العنوان']),
      f('month', 'الشهر', 'month', true, '2026-11', ['الشهر', 'period', 'billing_month']),
      f('consumption_m3', 'الاستهلاك (م³)', 'number', true, '11.6', ['consumption', 'الاستهلاك', 'usage_m3']),
      f('meter_type', 'نوع العداد', 'enum', false, 'مسبق الدفع', ['نوع العداد', 'type'], {
        'مسبق الدفع': 'prepaid', prepaid: 'prepaid', 'مسبق': 'prepaid', 'عادي': 'regular', regular: 'regular', postpaid: 'regular',
      }),
    ],
  },
  {
    key: 'complaints',
    fileName: 'complaints.csv',
    title: 'الشكاوى',
    description: 'شكاوى السكان حسب الحارة والنوع.',
    accepts: '.csv,.xlsx,.xls',
    required: false,
    fields: [
      f('date', 'التاريخ', 'date', true, '2026-11-30', ['التاريخ']),
      f('neighborhood_id', 'رمز الحارة', 'string', true, 'N03', ['رمز الحارة', 'nbhd_id']),
      f('complaint_type', 'نوع الشكوى', 'enum', true, 'ما وصلت مي', ['type', 'نوع الشكوى'], {
        'ما وصلت مي': 'no_water', 'ما وصلت المي': 'no_water', 'انقطاع': 'no_water', no_water: 'no_water',
        'ضغط ضعيف': 'low_pressure', low_pressure: 'low_pressure', 'كسر': 'break', break: 'break', 'غيره': 'other', other: 'other',
      }),
    ],
  },
  {
    key: 'pastSchedule',
    fileName: 'past_schedule.csv',
    title: 'الجدول الفعلي السابق',
    description: 'الأدوار اللي انعطت فعلاً بالأسابيع الماضية، للمقارنة والتعويض.',
    accepts: '.csv,.xlsx,.xls',
    required: false,
    fields: [
      f('week_start', 'بداية الأسبوع', 'date', true, '2026-11-28', ['بداية الأسبوع', 'week']),
      f('neighborhood_id', 'رمز الحارة', 'string', true, 'N03', ['رمز الحارة', 'nbhd_id']),
      f('day', 'اليوم', 'day', true, 'الأحد', ['اليوم', 'weekday']),
      f('start_time', 'ساعة البداية', 'hour', true, '10:00', ['start', 'ساعة البداية', 'from']),
      f('end_time', 'ساعة النهاية', 'hour', true, '16:00', ['end', 'ساعة النهاية', 'to']),
    ],
  },
];

export const SCHEMA_BY_KEY = Object.fromEntries(SCHEMAS.map((s) => [s.key, s])) as Record<DatasetKey, FileSchema>;

export function normHeader(h: string): string {
  return String(h).trim().toLowerCase().replace(/[\s_\-]+/g, '').replace(/[ًٌٍَُِّْ]/g, '');
}

/** Auto-match file columns to schema fields. Returns fieldKey → column name. */
export function autoMap(schema: FileSchema, headers: string[]): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  const byNorm = new Map(headers.map((h) => [normHeader(h), h]));
  for (const fd of schema.fields) {
    const candidates = [fd.key, fd.label, ...fd.aliases].map(normHeader);
    out[fd.key] = candidates.map((c) => byNorm.get(c)).find((x) => x != null) ?? null;
  }
  return out;
}

export function missingRequired(schema: FileSchema, mapping: Record<string, string | null>): FieldDef[] {
  return schema.fields.filter((fd) => fd.required && !mapping[fd.key]);
}

/** CSV template with the header row and one example row. */
export function templateCsv(schema: FileSchema): string {
  const fields = schema.fields;
  const head = fields.map((x) => x.key).join(',');
  const ex = fields.map((x) => (x.example.includes(',') || x.example.includes('،') ? `"${x.example}"` : x.example)).join(',');
  return `${head}\n${ex}\n`;
}
