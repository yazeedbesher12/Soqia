// Writes the demo data as real files under sample-data/, in the same formats the app accepts.
// Run: npm run gen:samples
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Papa from 'papaparse';
import { generateDemo } from '../src/data/demo';

const dir = join(process.cwd(), 'sample-data');
mkdirSync(dir, { recursive: true });
const d = generateDemo();
const bom = '﻿';
writeFileSync(join(dir, 'neighborhoods.geojson'), JSON.stringify(d.neighborhoodsGeo, null, 1));
writeFileSync(join(dir, 'neighborhoods.csv'), bom + Papa.unparse(d.neighborhoodsGeo.features.map((f) => f.properties)));
writeFileSync(join(dir, 'big_consumers.csv'), bom + Papa.unparse(d.bigConsumers));
writeFileSync(join(dir, 'pumping.csv'), bom + Papa.unparse(d.pumping));
writeFileSync(join(dir, 'billing.csv'), bom + Papa.unparse(d.billing));
writeFileSync(join(dir, 'complaints.csv'), bom + Papa.unparse(d.complaints));
writeFileSync(join(dir, 'past_schedule.csv'), bom + Papa.unparse(d.pastSchedule));
// The same pumping file with municipality-style Arabic headers, to exercise column mapping.
writeFileSync(join(dir, 'pumping_arabic_headers.csv'), bom + Papa.unparse(d.pumping.map((r) => ({
  'تاريخ القراءة': r.date, 'نقطة القياس': r.target_id, 'الحجم م3': r.volume_m3, 'مدة التشغيل': r.pump_hours, 'الضغط': r.avg_pressure_bar,
}))));
console.log(`wrote sample files to ${dir}`);
