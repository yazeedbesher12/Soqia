import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type { DatasetKey, LngLat } from '../engine/types';
import { geojsonToRows, headersOf } from '../engine/ingest/geojson';
import type { RawRow } from '../engine/ingest/normalize';

export type ReadResult =
  | { ok: true; rows: RawRow[]; headers: string[]; geometries?: LngLat[][][] }
  | { ok: false; error: string };

/** Read a CSV, Excel or GeoJSON file into rows. Never throws: problems come back as a message. */
export async function readAnyFile(file: File, key: DatasetKey): Promise<ReadResult> {
  const name = file.name.toLowerCase();
  try {
    if (name.endsWith('.geojson') || name.endsWith('.json')) {
      if (key !== 'neighborhoods') return { ok: false, error: 'ملفات GeoJSON بس لملف الحارات. هالملف لازم يكون CSV أو Excel.' };
      let json: unknown;
      try {
        json = JSON.parse(await file.text());
      } catch {
        return { ok: false, error: 'الملف مش JSON صالح، يمكن انقطع وقت التصدير.' };
      }
      const g = geojsonToRows(json);
      if (g.error) return { ok: false, error: g.error };
      if (!g.rows.length) return { ok: false, error: 'الملف ما فيه ولا حارة (features فاضية).' };
      return { ok: true, rows: g.rows, headers: headersOf(g.rows), geometries: g.geometries };
    }
    if (name.endsWith('.csv') || name.endsWith('.txt')) {
      const text = (await file.text()).replace(/^﻿/, '');
      const res = Papa.parse<RawRow>(text, { header: true, skipEmptyLines: 'greedy', transformHeader: (h) => h.trim() });
      if (!res.data.length) return { ok: false, error: 'الملف فاضي أو ما فيه سطر عناوين.' };
      const headers = (res.meta.fields ?? []).filter(Boolean);
      if (headers.length < 2) return { ok: false, error: 'ما قدرنا نميّز الأعمدة. تأكد إنه الفاصل فاصلة (,) وإنه أول سطر فيه أسماء الأعمدة.' };
      return { ok: true, rows: res.data, headers };
    }
    if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
      const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      if (!ws) return { ok: false, error: 'ملف الإكسل ما فيه ولا ورقة.' };
      const rows = XLSX.utils.sheet_to_json<RawRow>(ws, { defval: '', raw: true });
      if (!rows.length) return { ok: false, error: `أول ورقة («${wb.SheetNames[0]}») فاضية.` };
      return { ok: true, rows, headers: headersOf(rows) };
    }
    return { ok: false, error: 'نوع الملف مش مدعوم. استخدم CSV أو Excel (xlsx)، أو GeoJSON لملف الحارات.' };
  } catch {
    return { ok: false, error: 'صار خطأ وقت قراءة الملف. جرّب تصدّره من جديد أو احفظه كـ CSV.' };
  }
}
