// Prints the engine's view of the demo data. Dev aid: `npx vite-node scripts/inspect-demo.ts`
import { generateDemo } from '../src/data/demo';
import { assemble, demoParsedFiles } from '../src/engine/ingest/assemble';
import { analyze } from '../src/engine/analyze';
import { DEFAULT_SETTINGS } from '../src/engine/settings';
import { weekHourLabel } from '../src/engine/time';

const { dataset, issues, files } = assemble(demoParsedFiles(generateDemo()), 'demo');
for (const [k, f] of Object.entries(files)) console.log(k, f!.recordCount, f!.fatal ?? '');
const a = analyze(dataset, issues, DEFAULT_SETTINGS);
console.log('summary', a.quality.summary);
console.log('issues', a.quality.issues.map((i) => i.title));
console.log('supply', a.supply);
for (const u of a.units) {
  const p = a.schedule.priorities.find((x) => x.unitId === u.id)!;
  const b = a.before.rows.find((r) => r.unitId === u.id)!;
  const q = a.proposed.rows.find((r) => r.unitId === u.id)!;
  console.log(u.id, u.name.padEnd(28), 'high', u.isHigh, 'flow', u.flowM3h.toFixed(1), 'fill', u.fillHours.toFixed(1), 'loss', u.lossRate.toFixed(3), 'prio', p.total.toFixed(1), 'share', p.receivedShareLastWeek?.toFixed(2), 'before', b.lpcd.toFixed(1), b.weeklyHours, 'after', q.lpcd.toFixed(1), q.weeklyHours);
}
console.log('before gap', a.before.gap.toFixed(1), 'cv', a.before.cv.toFixed(3), 'after gap', a.proposed.gap.toFixed(1), 'cv', a.proposed.cv.toFixed(3));
for (const s of a.schedule.sessions) console.log(s.unitId, weekHourLabel(s.start), '→', weekHourLabel(s.end), s.reasons.map((r) => r.kind).join(','));
console.log(a.schedule.notes);
for (const al of a.alerts) console.log(al.kind, al.neighborhoodId, al.title, al.lostM3PerMonth, al.lostValueIls);
for (const [id, st] of a.stats) console.log(id, st.n.name, st.lpcdBefore.toFixed(1), st.quality.grade, st.complaints4w, st.forecast?.value.toFixed(0));
console.log('zone forecast', a.zoneForecast);
