import type { LngLat } from '../types';
import type { RawRow } from './normalize';

interface Geometry {
  type: string;
  coordinates: unknown;
}

/** Feature properties become rows; polygon outer rings are kept aligned by index. */
export function geojsonToRows(json: unknown): { rows: RawRow[]; geometries: LngLat[][][]; error: string | null } {
  const fc = json as { type?: string; features?: { properties?: Record<string, unknown>; geometry?: Geometry | null }[] };
  if (!fc || fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) {
    return { rows: [], geometries: [], error: 'الملف مش GeoJSON صالح: لازم يكون FeatureCollection.' };
  }
  const rows: RawRow[] = [];
  const geometries: LngLat[][][] = [];
  for (const f of fc.features) {
    rows.push({ ...(f.properties ?? {}) });
    geometries.push(outerRings(f.geometry ?? null));
  }
  return { rows, geometries, error: null };
}

function outerRings(g: Geometry | null): LngLat[][] {
  if (!g) return [];
  if (g.type === 'Polygon') {
    const c = g.coordinates as number[][][];
    return c?.[0] ? [c[0].map(([x, y]) => [x, y] as LngLat)] : [];
  }
  if (g.type === 'MultiPolygon') {
    const c = g.coordinates as number[][][][];
    return (c ?? []).map((poly) => poly[0].map(([x, y]) => [x, y] as LngLat));
  }
  return [];
}

export function headersOf(rows: RawRow[]): string[] {
  const s = new Set<string>();
  for (const r of rows.slice(0, 50)) for (const k of Object.keys(r)) s.add(k);
  return [...s];
}
