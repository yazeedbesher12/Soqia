import type { Dataset, Neighborhood, Settings, Unit } from './types';
import { median, sum } from './stats';
import type { LossRate } from './loss';

/** Network volume (m³) = π × (d/2)² × L, with d in millimetres and L in metres. */
export function networkVolumeM3(diameterMm: number, lengthM: number): number {
  const r = diameterMm / 1000 / 2;
  return Math.PI * r * r * lengthM;
}

/** Hours to fill the network = volume ÷ flow. */
export function fillHours(volumeM3: number, flowM3h: number): number {
  return flowM3h > 0 ? volumeM3 / flowM3h : 0;
}

/**
 * Daily need (m³) = (population × per-capita ÷ 1000 + big consumers) ÷ (1 − loss).
 */
export function dailyNeedM3(population: number, lpcd: number, bigConsumersM3: number, lossRate: number): number {
  const safeLoss = Math.min(Math.max(lossRate, 0), 0.9);
  return (population * lpcd / 1000 + bigConsumersM3) / (1 - safeLoss);
}

/** Estimated valve flow from pipe diameter at a design velocity: Q = v × A (m³/h). */
export function flowFromDiameter(diameterMm: number, velocityMs: number): number {
  const r = diameterMm / 1000 / 2;
  return Math.PI * r * r * velocityMs * 3600;
}

export function valveFlow(valveId: string, diameterMm: number | null, s: Settings): { flow: number; source: 'override' | 'diameter' | 'default' } {
  const o = s.valveFlowOverrides[valveId];
  if (o && o > 0) return { flow: o, source: 'override' };
  if (diameterMm && diameterMm > 0) return { flow: flowFromDiameter(diameterMm, s.designVelocityMs), source: 'diameter' };
  return { flow: s.defaultValveFlowM3h, source: 'default' };
}

/** Group neighborhoods into valve units. Neighborhoods without a separate valve share their valve id. */
export function groupByValve(neighborhoods: Neighborhood[]): Map<string, Neighborhood[]> {
  const m = new Map<string, Neighborhood[]>();
  for (const n of neighborhoods) {
    const key = n.valveId || `nv-${n.id}`;
    const arr = m.get(key);
    if (arr) arr.push(n);
    else m.set(key, [n]);
  }
  return m;
}

export function buildUnits(ds: Dataset, s: Settings, losses: Map<string, LossRate>): Unit[] {
  const groups = groupByValve(ds.neighborhoods);
  const elevs = ds.neighborhoods.map((n) => n.elevationM).filter((x): x is number => x != null);
  const medElev = median(elevs);
  const units: Unit[] = [];
  for (const [valveId, members] of groups) {
    const pops = members.map((m) => m.population ?? 0);
    const population = sum(pops);
    const elevationM = Math.max(...members.map((m) => m.elevationM ?? medElev));
    const endOfLine = members.some((m) => m.endOfLine);
    const isHigh = endOfLine || elevationM >= medElev + s.highElevationMarginM;
    const netVol = sum(members.map((m) => networkVolumeM3(m.avgPipeDiameterMm ?? 100, m.networkLengthM ?? 0)));
    const diam = Math.max(...members.map((m) => m.avgPipeDiameterMm ?? 0));
    const baseFlow = valveFlow(valveId, diam || null, s).flow;
    const flowM3h = isHigh ? baseFlow * s.gentleFlowFactor : baseFlow;

    const bcs = ds.bigConsumers.filter((b) => members.some((m) => m.id === b.neighborhoodId));
    const bigDaily = sum(bcs.map((b) => b.dailyNeedM3));
    const critDaily = sum(bcs.filter((b) => b.critical).map((b) => b.dailyNeedM3));

    // Population-weighted loss across members.
    let lossNum = 0;
    let anyMeasured = false;
    for (const m of members) {
      const l = losses.get(m.id);
      const rate = l ? l.rate : s.defaultLossRate;
      if (l && l.source === 'measured') anyMeasured = true;
      lossNum += rate * (m.population ?? 0);
    }
    const lossRate = population > 0 ? lossNum / population : s.defaultLossRate;

    units.push({
      id: valveId,
      valveId,
      name: members.map((m) => m.name).join(' + '),
      memberIds: members.map((m) => m.id),
      population,
      elevationM,
      endOfLine,
      isHigh,
      networkVolumeM3: netVol,
      fillHours: fillHours(netVol, flowM3h),
      flowM3h,
      lossRate,
      lossRateSource: anyMeasured ? 'measured' : 'default',
      bigConsumerDailyM3: bigDaily,
      criticalDailyM3: critDaily,
      dailyNeedM3: dailyNeedM3(population, s.perCapitaLpcd, bigDaily, lossRate),
    });
  }
  return units.sort((a, b) => a.id.localeCompare(b.id));
}
