import { useMemo } from 'react';
import { useStore } from './store';
import { analyze, type Analysis } from '../engine/analyze';
import type { Session } from '../engine/types';
import { equityMetrics, scheduleRows } from '../engine/equity';

let cache: { key: unknown[]; value: Analysis } | null = null;

/** Engine output for the current data and settings. Cached across components. */
export function useAnalysis(): Analysis | null {
  const dataset = useStore((s) => s.dataset);
  const fileIssues = useStore((s) => s.fileIssues);
  const settings = useStore((s) => s.settings);
  return useMemo(() => {
    if (!dataset) return null;
    const key = [dataset, fileIssues, settings];
    if (cache && cache.key.every((k, i) => k === key[i])) return cache.value;
    const value = analyze(dataset, fileIssues, settings);
    cache = { key, value };
    return value;
  }, [dataset, fileIssues, settings]);
}

/** The sessions the manager is looking at: their draft if any, otherwise the proposal. */
export function useWorkingSessions(a: Analysis | null): Session[] {
  const draft = useStore((s) => s.draft);
  return useMemo(() => {
    if (!a) return [];
    if (!draft) return a.schedule.sessions;
    const ids = new Set(a.units.map((u) => u.id));
    // Drop sessions for units that no longer exist (data changed since the draft).
    return draft.filter((x) => ids.has(x.unitId));
  }, [a, draft]);
}

export function useLatestApproval() {
  const approvals = useStore((s) => s.approvals);
  const week = useStore((s) => s.settings.weekStart);
  return approvals.find((v) => v.weekStart === week) ?? null;
}

export function useApprovedEquity(a: Analysis | null) {
  const v = useLatestApproval();
  const settings = useStore((s) => s.settings);
  return useMemo(() => {
    if (!a || !v) return null;
    return equityMetrics(scheduleRows(a.units, v.sessions, settings), settings);
  }, [a, v, settings]);
}
