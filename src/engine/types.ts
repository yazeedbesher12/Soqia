// Core data model for Soqia. Everything the engine needs is plain data;
// the UI never computes anything the engine does not also expose.

export type LngLat = [number, number];

export interface Neighborhood {
  id: string;
  name: string;
  zoneId: string;
  population: number | null;
  elevationM: number | null;
  endOfLine: boolean;
  hasTank: boolean;
  tankCapacityM3: number | null;
  networkLengthM: number | null;
  avgPipeDiameterMm: number | null;
  valveId: string;
  hasSeparateValve: boolean;
  /** Outer rings of the neighborhood polygon(s) in lng/lat. Empty when no geometry. */
  polygons: LngLat[][];
}

export type BigConsumerType = 'hospital' | 'school' | 'industry' | 'tourism' | 'mosque' | 'other';

export interface BigConsumer {
  name: string;
  type: BigConsumerType;
  neighborhoodId: string;
  dailyNeedM3: number;
  critical: boolean;
}

export interface PumpingRecord {
  date: string; // YYYY-MM-DD
  targetId: string; // zone id or neighborhood id (entry point)
  volumeM3: number;
  hours: number;
  avgPressureBar: number | null;
}

export interface BillingRecord {
  subscriberId: string;
  meterId: string;
  neighborhoodId: string | null;
  address: string | null;
  month: string; // YYYY-MM
  consumptionM3: number;
  meterType: 'prepaid' | 'regular';
}

export type ComplaintType = 'no_water' | 'low_pressure' | 'break' | 'other';

export interface Complaint {
  date: string;
  neighborhoodId: string;
  type: ComplaintType;
}

export interface PastScheduleRecord {
  weekStart: string; // YYYY-MM-DD (Saturday)
  neighborhoodId: string;
  day: number; // 0 = Saturday ... 6 = Friday
  startHour: number; // 0..24 (fractional allowed)
  endHour: number; // may be <= start when it crosses midnight
}

export interface Dataset {
  neighborhoods: Neighborhood[];
  bigConsumers: BigConsumer[];
  pumping: PumpingRecord[];
  billing: BillingRecord[];
  complaints: Complaint[];
  pastSchedule: PastScheduleRecord[];
  /** Human label of where the data came from. */
  source: 'demo' | 'upload';
}

export interface PriorityWeights {
  elevation: number;
  endOfLine: number;
  compensation: number;
  complaints: number;
}

export interface Settings {
  zoneName: string;
  clientName: string;
  perCapitaLpcd: number;
  defaultLossRate: number; // 0..1
  /** Weekly volume available to the zone. null = derive from the last 4 weeks of pumping. */
  weeklySupplyM3: number | null;
  defaultValveFlowM3h: number;
  valveFlowOverrides: Record<string, number>;
  lowDemandStart: number; // hour
  lowDemandEnd: number; // hour
  deliveredDefinition: 'measured' | 'billed';
  lossGapThreshold: number; // 0..1
  monthlyChangeThreshold: number; // 0..1
  stuckMeterMonths: number;
  pricePerM3: number;
  weights: PriorityWeights;
  slotHours: number;
  maxConcurrentValves: number;
  /** Flow factor for elevated / end-of-line units: longer turn, calmer flow. */
  gentleFlowFactor: number;
  /** A unit is "elevated" when it sits this many metres above the zone's median elevation. */
  highElevationMarginM: number;
  /** Design velocity (m/s) used to estimate a valve's flow from its pipe diameter. */
  designVelocityMs: number;
  sessionsPerWeek: number;
  minLpcdWarning: number;
  maxCompensationBoost: number; // 0..1 extra share for under-served units
  weekStart: string; // YYYY-MM-DD, Saturday
}

/** A valve-controlled distribution unit: one neighborhood, or several sharing a valve. */
export interface Unit {
  id: string; // valve id
  valveId: string;
  name: string;
  memberIds: string[];
  population: number;
  elevationM: number;
  endOfLine: boolean;
  /** Elevated or end-of-line: served at night, gentle flow. */
  isHigh: boolean;
  networkVolumeM3: number;
  fillHours: number;
  flowM3h: number;
  lossRate: number;
  lossRateSource: 'measured' | 'default';
  bigConsumerDailyM3: number;
  criticalDailyM3: number;
  dailyNeedM3: number;
}

export interface Reason {
  kind: 'compensation' | 'night' | 'fill' | 'share' | 'critical' | 'grouped' | 'gentle' | 'complaints' | 'manual' | 'limit';
  text: string;
}

export interface Session {
  id: string;
  unitId: string;
  /** Hours from week start (Saturday 00:00). end may exceed 168 only if wrapping is disabled; we clamp. */
  start: number;
  end: number;
  fillHours: number;
  flowM3h: number;
  reasons: Reason[];
  origin: 'engine' | 'manual';
}

export interface PriorityBreakdown {
  unitId: string;
  elevation: number;
  endOfLine: number;
  compensation: number;
  complaints: number;
  total: number;
  receivedShareLastWeek: number | null; // ratio of fair share received last week
  complaints4w: number;
}

export interface UnitAllocation {
  unitId: string;
  weeklyTargetM3: number;
  deliveryHours: number;
  boost: number;
}

export interface ScheduleResult {
  units: Unit[];
  sessions: Session[];
  allocations: UnitAllocation[];
  priorities: PriorityBreakdown[];
  weeklySupplyM3: number;
  criticalReservedM3: number;
  totalWeeklyNeedM3: number;
  notes: string[];
}

export interface EquityRow {
  unitId: string;
  name: string;
  population: number;
  lpcd: number;
  weeklyHours: number;
}

export interface EquityMetrics {
  rows: EquityRow[];
  max: EquityRow | null;
  min: EquityRow | null;
  gap: number;
  ratio: number;
  cv: number;
  mean: number;
  belowReference: number;
}

export type AlertKind = 'loss_gap' | 'sudden_change' | 'zero_meter' | 'stuck_meter';
export type AlertStatus = 'new' | 'tracking' | 'closed';

export interface Alert {
  id: string;
  kind: AlertKind;
  neighborhoodId: string;
  month: string;
  title: string;
  detail: string;
  possibilities: string[];
  lostM3PerMonth: number;
  lostValueIls: number;
  meterId?: string;
}

export type QualityGrade = 'high' | 'medium' | 'low';

export interface QualityIssue {
  id: string;
  file: DatasetKey;
  severity: 'error' | 'warning' | 'info';
  title: string;
  neighborhoodId?: string;
  /** Up to N example records rendered as key/value rows. */
  records: Record<string, string | number | null>[];
  count: number;
}

export type DatasetKey = 'neighborhoods' | 'bigConsumers' | 'pumping' | 'billing' | 'complaints' | 'pastSchedule';
