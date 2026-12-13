// The bundled Nablus basemap (built by scripts/build-basemap.mjs) and its projection.
import base from '../data/nablus/basemap.json';
import areas from '../data/nablus/areas.json';
import details from '../data/nablus/details.json';
import terrainUrl from '../data/nablus/terrain.jpg';
import type { LngLat } from '../engine/types';

export { base, areas, terrainUrl };
export type XY = [number, number];
export type BBox = [number, number, number, number];

const mx = (lon: number) => (lon + 180) / 360;
const my = (lat: number) => { const s = Math.sin((lat * Math.PI) / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
export { mx, my };
export const EXT = base.extent;
export const BW = base.width, BH = base.height;
const BSCALE = BW / (mx(EXT.e) - mx(EXT.w));
export const baseP = ([lon, lat]: LngLat | number[]): XY => [(mx(lon) - mx(EXT.w)) * BSCALE, (my(lat) - my(EXT.n)) * BSCALE];
export const LAYERS = base.layers as Record<string, string>;

/** A point on a pipe or the trunk main: x, y in basemap units, ground elevation in metres. */
export type XYE = [number, number, number];
export interface NeighborhoodDetail {
  bbox: BBox;
  pipes: { c: string; p: XYE[] }[];
  trunk: XYE[];
  entry: XYE;
  high: XYE;
  /** Along the trunk main: [metres from the valve, ground elevation]. */
  profile: [number, number][];
  /** Building outline path, elevation, centre x, centre y, footprint m². */
  bldgs: [string, number, number, number, number][];
}
export const METERS_PER_UNIT: number = details.metersPerUnit;
export const DETAILS = details.neighborhoods as unknown as Record<string, NeighborhoodDetail>;

export function inBase(rings: LngLat[][]): boolean {
  const pts = rings.flat();
  return pts.length > 0 && pts.every(([lon, lat]) => lon > EXT.w && lon < EXT.e && lat > EXT.s && lat < EXT.n);
}

export function ringsD(rings: XY[][]): string {
  const d1 = (v: number) => Math.round(v * 10) / 10;
  return rings.map((r) => 'M' + r.map((p) => `${d1(p[0])},${d1(p[1])}`).join('L') + 'Z').join('');
}

// ── Estimated pressure: an illustration, not a hydraulic model ──
// Pressure falls as the ground rises from the valve to the highest street. The measured average
// sits in the middle of that range.
export type PressureClass = 'dry' | 'weak' | 'ok' | 'good';
export const PRESSURE_CLASSES: { id: PressureClass; label: string; color: string }[] = [
  { id: 'good', label: 'ضغط جيد (2 بار وأكثر)', color: '#1d5d81' },
  { id: 'ok', label: 'مقبول (1 – 2 بار)', color: '#7fb1cf' },
  { id: 'weak', label: 'ضعيف (0.3 – 1 بار)', color: '#e0a03a' },
  { id: 'dry', label: 'ما بتوصل غالبًا (أقل من 0.3)', color: '#b5441b' },
];
export const PRESSURE_COLOR = Object.fromEntries(PRESSURE_CLASSES.map((c) => [c.id, c.color])) as Record<PressureClass, string>;
export function pressureModel(d: NeighborhoodDetail, avgBar: number | null) {
  const lo = d.entry[2], hi = Math.max(d.high[2], lo + 1);
  const avg = avgBar ?? 2;
  const at = (e: number) => Math.max(0, avg * (1.6 - (1.4 * (e - lo)) / (hi - lo)));
  const cls = (bar: number): PressureClass => (bar < 0.3 ? 'dry' : bar < 1 ? 'weak' : bar < 2 ? 'ok' : 'good');
  return { at, cls, classAt: (e: number) => cls(at(e)) };
}
