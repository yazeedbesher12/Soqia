import type { Dataset, DatasetKey, LngLat, QualityIssue } from '../types';
import { normalize, type RawRow } from './normalize';
import { autoMap, SCHEMA_BY_KEY } from './schema';
import { geojsonToRows, headersOf } from './geojson';
import type { DemoFiles } from '../../data/demo';

export interface ParsedFile {
  key: DatasetKey;
  fileName: string;
  rows: RawRow[];
  headers: string[];
  geometries?: LngLat[][][];
  mapping: Record<string, string | null>;
}

export interface FileState {
  fileName: string;
  rowCount: number;
  recordCount: number;
  fatal: string | null;
  issues: QualityIssue[];
}

export function emptyDataset(source: Dataset['source'] = 'upload'): Dataset {
  return { neighborhoods: [], bigConsumers: [], pumping: [], billing: [], complaints: [], pastSchedule: [], source };
}

/** Normalize each parsed file into the dataset. Files that fail are reported, never thrown. */
export function assemble(files: ParsedFile[], source: Dataset['source']): { dataset: Dataset; files: Partial<Record<DatasetKey, FileState>>; issues: QualityIssue[] } {
  const dataset = emptyDataset(source);
  const states: Partial<Record<DatasetKey, FileState>> = {};
  const issues: QualityIssue[] = [];
  for (const f of files) {
    const res = normalize(f.key, f.rows, f.mapping, f.geometries);
    states[f.key] = { fileName: f.fileName, rowCount: res.rowCount, recordCount: res.records.length, fatal: res.fatal, issues: res.issues };
    if (res.fatal) continue;
    (dataset[f.key] as unknown[]) = res.records;
    issues.push(...res.issues);
  }
  return { dataset, files: states, issues };
}

export function parsedFromRows(key: DatasetKey, fileName: string, rows: RawRow[], geometries?: LngLat[][][]): ParsedFile {
  const headers = headersOf(rows);
  return { key, fileName, rows, headers, geometries, mapping: autoMap(SCHEMA_BY_KEY[key], headers) };
}

export function demoParsedFiles(demo: DemoFiles): ParsedFile[] {
  const geo = geojsonToRows(demo.neighborhoodsGeo);
  return [
    parsedFromRows('neighborhoods', 'neighborhoods.geojson', geo.rows, geo.geometries),
    parsedFromRows('bigConsumers', 'big_consumers.csv', demo.bigConsumers),
    parsedFromRows('pumping', 'pumping.csv', demo.pumping),
    parsedFromRows('billing', 'billing.csv', demo.billing),
    parsedFromRows('complaints', 'complaints.csv', demo.complaints),
    parsedFromRows('pastSchedule', 'past_schedule.csv', demo.pastSchedule),
  ];
}
