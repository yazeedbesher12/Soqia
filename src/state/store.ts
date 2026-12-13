import { create } from 'zustand';
import { get as idbGet, set as idbSet, clear as idbClear } from 'idb-keyval';
import type { AlertStatus, Dataset, DatasetKey, QualityIssue, Session, Settings } from '../engine/types';
import { DEFAULT_SETTINGS } from '../engine/settings';
import { assemble, demoParsedFiles, type FileState, type ParsedFile } from '../engine/ingest/assemble';
import { DEMO_WEEK_START, generateDemo } from '../data/demo';
import { addDays, weekStartOf } from '../engine/time';

export type Route =
  | 'upload' | 'map' | 'neighborhood' | 'schedule' | 'loss' | 'equity' | 'settings'
  | 'whatsapp' | 'residents' | 'operator' | 'scada' | 'villages';

export interface ApprovedVersion {
  id: string;
  approvedAt: string; // ISO datetime
  weekStart: string;
  sessions: Session[];
  changes: string[];
  gapBefore: number;
  gapProposed: number;
  gapApproved: number;
  cvApproved: number;
  note: string;
}

export interface AlertState {
  status: AlertStatus;
  note: string;
}

interface State {
  ready: boolean;
  loggedIn: boolean;
  route: Route;
  settings: Settings;
  source: Dataset['source'] | null;
  parsedFiles: ParsedFile[];
  fileStates: Partial<Record<DatasetKey, FileState>>;
  dataset: Dataset | null;
  fileIssues: QualityIssue[];
  draft: Session[] | null;
  approvals: ApprovedVersion[];
  alertStates: Record<string, AlertState>;
  mappingMemory: Record<string, Record<string, string | null>>;
  osmBackground: boolean;
  /** Neighborhood open on the neighborhood page (and the one the map returns to). */
  focusNb: string | null;

  hydrate(): Promise<void>;
  login(): void;
  logout(): void;
  go(r: Route): void;
  openNb(id: string): void;
  loadDemo(): void;
  setFile(f: ParsedFile): void;
  removeFile(key: DatasetKey): void;
  updateSettings(patch: Partial<Settings>): void;
  resetSettings(): void;
  setDraft(s: Session[] | null): void;
  approve(v: ApprovedVersion): void;
  setAlertState(id: string, s: Partial<AlertState>): void;
  rememberMapping(signature: string, mapping: Record<string, string | null>): void;
  setOsm(on: boolean): void;
  clearAll(): Promise<void>;
}

const K = {
  settings: 'soqia:settings',
  source: 'soqia:source',
  files: 'soqia:files',
  draft: 'soqia:draft',
  approvals: 'soqia:approvals',
  alerts: 'soqia:alerts',
  mappings: 'soqia:mappings',
};

function rebuild(files: ParsedFile[], source: Dataset['source']) {
  const { dataset, files: states, issues } = assemble(files, source);
  const usable = dataset.neighborhoods.length > 0;
  return { dataset: usable ? dataset : null, fileStates: states, fileIssues: issues };
}

/** Saturday of the week that follows the last day of pumping data. */
function weekAfterData(ds: Dataset | null): string | null {
  if (!ds || !ds.pumping.length) return null;
  const last = ds.pumping.reduce((m, p) => (p.date > m ? p.date : m), ds.pumping[0].date);
  return weekStartOf(addDays(last, 1));
}

async function save(key: string, value: unknown) {
  try {
    await idbSet(key, value);
  } catch {
    /* storage can be unavailable (private mode); the app keeps working in memory */
  }
}

export const useStore = create<State>((set, get) => ({
  ready: false,
  loggedIn: false,
  route: 'upload',
  settings: DEFAULT_SETTINGS,
  source: null,
  parsedFiles: [],
  fileStates: {},
  dataset: null,
  fileIssues: [],
  draft: null,
  approvals: [],
  alertStates: {},
  mappingMemory: {},
  osmBackground: false,
  focusNb: null,

  async hydrate() {
    try {
      const [settings, source, files, draft, approvals, alerts, mappings] = await Promise.all([
        idbGet(K.settings), idbGet(K.source), idbGet(K.files), idbGet(K.draft), idbGet(K.approvals), idbGet(K.alerts), idbGet(K.mappings),
      ]);
      const s: Settings = { ...DEFAULT_SETTINGS, ...(settings ?? {}), weights: { ...DEFAULT_SETTINGS.weights, ...(settings?.weights ?? {}) } };
      let parsed: ParsedFile[] = [];
      if (source === 'demo') parsed = demoParsedFiles(generateDemo());
      else if (Array.isArray(files)) parsed = files;
      const built = parsed.length ? rebuild(parsed, source ?? 'upload') : { dataset: null, fileStates: {}, fileIssues: [] };
      set({
        ready: true,
        settings: s,
        source: source ?? null,
        parsedFiles: parsed,
        ...built,
        draft: draft ?? null,
        approvals: approvals ?? [],
        alertStates: alerts ?? {},
        mappingMemory: mappings ?? {},
        route: built.dataset ? 'schedule' : 'upload',
      });
    } catch {
      set({ ready: true });
    }
  },

  login: () => set({ loggedIn: true }),
  logout: () => set({ loggedIn: false }),
  go: (route) => {
    set({ route });
    window.scrollTo({ top: 0 });
  },
  openNb: (id) => {
    set({ route: 'neighborhood', focusNb: id });
    window.scrollTo({ top: 0 });
  },

  loadDemo() {
    const parsed = demoParsedFiles(generateDemo());
    const built = rebuild(parsed, 'demo');
    const settings = { ...get().settings, weekStart: DEMO_WEEK_START };
    set({ source: 'demo', parsedFiles: parsed, ...built, settings, draft: null });
    save(K.source, 'demo');
    save(K.files, null);
    save(K.settings, settings);
    save(K.draft, null);
  },

  setFile(f) {
    const others = get().source === 'demo' ? [] : get().parsedFiles.filter((x) => x.key !== f.key);
    const parsed = [...others, f];
    const built = rebuild(parsed, 'upload');
    const wk = weekAfterData(built.dataset);
    const settings = wk && f.key === 'pumping' ? { ...get().settings, weekStart: wk } : get().settings;
    set({ source: 'upload', parsedFiles: parsed, ...built, settings, draft: null });
    save(K.source, 'upload');
    save(K.files, parsed);
    save(K.settings, settings);
    save(K.draft, null);
  },

  removeFile(key) {
    const parsed = get().parsedFiles.filter((x) => x.key !== key);
    const built = parsed.length ? rebuild(parsed, 'upload') : { dataset: null, fileStates: {}, fileIssues: [] };
    set({ source: parsed.length ? 'upload' : null, parsedFiles: parsed, ...built, draft: null });
    save(K.source, parsed.length ? 'upload' : null);
    save(K.files, parsed);
  },

  updateSettings(patch) {
    const settings = { ...get().settings, ...patch };
    set({ settings });
    save(K.settings, settings);
  },

  resetSettings() {
    const settings = { ...DEFAULT_SETTINGS, weekStart: get().settings.weekStart };
    set({ settings });
    save(K.settings, settings);
  },

  setDraft(draft) {
    set({ draft });
    save(K.draft, draft);
  },

  approve(v) {
    const approvals = [v, ...get().approvals];
    set({ approvals });
    save(K.approvals, approvals);
  },

  setAlertState(id, s) {
    const cur = get().alertStates[id] ?? { status: 'new', note: '' };
    const alertStates = { ...get().alertStates, [id]: { ...cur, ...s } };
    set({ alertStates });
    save(K.alerts, alertStates);
  },

  rememberMapping(signature, mapping) {
    const mappingMemory = { ...get().mappingMemory, [signature]: mapping };
    set({ mappingMemory });
    save(K.mappings, mappingMemory);
  },

  setOsm: (on) => set({ osmBackground: on }),

  async clearAll() {
    try {
      await idbClear();
    } catch {
      /* ignore */
    }
    set({
      settings: DEFAULT_SETTINGS, source: null, parsedFiles: [], fileStates: {}, dataset: null, fileIssues: [],
      draft: null, approvals: [], alertStates: {}, mappingMemory: {}, route: 'upload',
    });
  },
}));
