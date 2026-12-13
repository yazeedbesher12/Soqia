// Builds the offline Nablus basemap bundled with the app (run once, needs internet):
//   node scripts/build-basemap.mjs
// Sources: OpenStreetMap (streets, buildings, land use; ODbL) and AWS Terrain Tiles (elevation).
// Outputs: src/data/nablus/terrain.jpg, src/data/nablus/basemap.json, src/data/nablus/areas.json
// Raw downloads are cached in scripts/.cache so re-runs are offline.

import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { contours } from 'd3-contour';
import { Delaunay } from 'd3-delaunay';
import polygonClipping from 'polygon-clipping';

const ROOT = process.cwd();
const CACHE = join(ROOT, 'scripts', '.cache');
const OUT = join(ROOT, 'src', 'data', 'nablus');
mkdirSync(CACHE, { recursive: true });
mkdirSync(OUT, { recursive: true });

// City extent (s, w, n, e).
const S = 32.192, W = 35.208, N = 32.247, E = 35.312;
const Z = 14;
const WIDTH = 1000; // projected units across the extent

// ── Projection (Web Mercator) ───────────────────────────────────────
const mx = (lon) => (lon + 180) / 360;
const my = (lat) => { const s = Math.sin((lat * Math.PI) / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
const X0 = mx(W), Y0 = my(N);
const SCALE = WIDTH / (mx(E) - X0);
const HEIGHT = (my(S) - Y0) * SCALE;
const P = ([lon, lat]) => [(mx(lon) - X0) * SCALE, (my(lat) - Y0) * SCALE];
const unP = ([x, y]) => {
  const X = x / SCALE + X0, Y = y / SCALE + Y0;
  const lon = X * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * Y))) * 180) / Math.PI;
  return [lon, lat];
};

// ── Helpers ─────────────────────────────────────────────────────────
async function cached(name, fetcher) {
  const f = join(CACHE, name);
  if (existsSync(f)) return readFileSync(f);
  const buf = Buffer.from(await fetcher());
  writeFileSync(f, buf);
  return buf;
}
const UA = { 'User-Agent': 'basemap-builder/0.1', Accept: '*/*' };

function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const [fx, fy] = pts[0], [lx, ly] = pts[pts.length - 1];
  if (Math.hypot(fx - lx, fy - ly) < 1e-9) {
    // Closed ring: split at the point farthest from the start and simplify both halves.
    let far = 1, best = -1;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = Math.hypot(pts[i][0] - fx, pts[i][1] - fy);
      if (d > best) { best = d; far = i; }
    }
    const a = simplify(pts.slice(0, far + 1), tol);
    const b = simplify(pts.slice(far), tol);
    return [...a, ...b.slice(1)];
  }
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let max = 0, idx = -1;
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-9;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len;
      if (d > max) { max = d; idx = i; }
    }
    if (max > tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

const r1 = (v) => Math.round(v * 10) / 10;
/** Compact SVG path: absolute move, relative lines, one decimal. */
function pathD(lines, closed = false) {
  let d = '';
  for (const line of lines) {
    if (line.length < 2) continue;
    let [px, py] = [r1(line[0][0]), r1(line[0][1])];
    d += `M${px} ${py}`;
    let seg = '';
    for (let i = 1; i < line.length; i++) {
      const x = r1(line[i][0]), y = r1(line[i][1]);
      const dx = r1(x - px), dy = r1(y - py);
      if (dx === 0 && dy === 0) continue;
      seg += `${seg ? ' ' : 'l'}${dx} ${dy}`;
      px = x; py = y;
    }
    d += seg + (closed ? 'z' : '');
  }
  return d.replace(/(^|[ lMz-])0\./g, '$1.').replace(/ -/g, '-');
}

function polygonArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return a / 2;
}

// ── 1. Elevation ────────────────────────────────────────────────────
const tx0 = Math.floor(mx(W) * 2 ** Z), tx1 = Math.floor(mx(E) * 2 ** Z);
const ty0 = Math.floor(my(N) * 2 ** Z), ty1 = Math.floor(my(S) * 2 ** Z);
const tilesW = tx1 - tx0 + 1, tilesH = ty1 - ty0 + 1;
const mosaicW = tilesW * 256, mosaicH = tilesH * 256;
const mosaic = new Float32Array(mosaicW * mosaicH);
for (let tx = tx0; tx <= tx1; tx++) {
  for (let ty = ty0; ty <= ty1; ty++) {
    const buf = await cached(`terrarium-${Z}-${tx}-${ty}.png`, async () => {
      const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${tx}/${ty}.png`);
      if (!r.ok) throw new Error(`tile ${tx},${ty}: ${r.status}`);
      return r.arrayBuffer();
    });
    const png = PNG.sync.read(buf);
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
      const i = (y * 256 + x) * 4;
      const e = png.data[i] * 256 + png.data[i + 1] + png.data[i + 2] / 256 - 32768;
      mosaic[((ty - ty0) * 256 + y) * mosaicW + (tx - tx0) * 256 + x] = e;
    }
  }
}
// Crop to the extent.
const gx0 = Math.round(mx(W) * 2 ** Z * 256) - tx0 * 256;
const gy0 = Math.round(my(N) * 2 ** Z * 256) - ty0 * 256;
const gw = Math.round(mx(E) * 2 ** Z * 256) - tx0 * 256 - gx0;
const gh = Math.round(my(S) * 2 ** Z * 256) - ty0 * 256 - gy0;
let elev = new Float32Array(gw * gh);
for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) elev[y * gw + x] = mosaic[(gy0 + y) * mosaicW + gx0 + x];
function blur(src, w, h, passes) {
  let a = src;
  for (let p = 0; p < passes; p++) {
    const b = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        s += a[yy * w + xx]; n++;
      }
      b[y * w + x] = s / n;
    }
    a = b;
  }
  return a;
}
elev = blur(elev, gw, gh, 1);
const pxToUnit = WIDTH / gw;
const metersPerPx = (156543.03 * Math.cos((((S + N) / 2) * Math.PI) / 180)) / 2 ** Z;
const elevAt = ([x, y]) => {
  const gx = Math.max(0, Math.min(gw - 1, Math.round(x / pxToUnit)));
  const gy = Math.max(0, Math.min(gh - 1, Math.round(y / pxToUnit)));
  return elev[gy * gw + gx];
};
let eMin = Infinity, eMax = -Infinity;
for (const v of elev) { if (v < eMin) eMin = v; if (v > eMax) eMax = v; }
console.log(`elevation grid ${gw}x${gh}, ${metersPerPx.toFixed(1)} m/px, ${eMin.toFixed(0)}–${eMax.toFixed(0)} m`);

// ── 2. Terrain image: hypsometric tint × hillshade, upscaled 2× ─────
const tint = [
  [400, [228, 233, 218]],
  [520, [234, 236, 222]],
  [620, [238, 235, 220]],
  [740, [236, 229, 214]],
  [860, [229, 221, 206]],
  [960, [222, 213, 199]],
];
function tintAt(e) {
  if (e <= tint[0][0]) return tint[0][1];
  for (let i = 1; i < tint.length; i++) {
    if (e <= tint[i][0]) {
      const t = (e - tint[i - 1][0]) / (tint[i][0] - tint[i - 1][0]);
      return tint[i - 1][1].map((c, k) => c + (tint[i][1][k] - c) * t);
    }
  }
  return tint[tint.length - 1][1];
}
const UP = 2;
const iw = gw * UP, ih = gh * UP;
const img = Buffer.alloc(iw * ih * 4);
const az = (315 * Math.PI) / 180, alt = (40 * Math.PI) / 180;
const sample = (x, y) => {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const g = (a, b) => elev[Math.min(gh - 1, Math.max(0, b)) * gw + Math.min(gw - 1, Math.max(0, a))];
  return g(x0, y0) * (1 - fx) * (1 - fy) + g(x0 + 1, y0) * fx * (1 - fy) + g(x0, y0 + 1) * (1 - fx) * fy + g(x0 + 1, y0 + 1) * fx * fy;
};
for (let y = 0; y < ih; y++) {
  for (let x = 0; x < iw; x++) {
    const gxp = x / UP, gyp = y / UP;
    const dzdx = (sample(gxp + 1, gyp) - sample(gxp - 1, gyp)) / (2 * metersPerPx);
    const dzdy = (sample(gxp, gyp + 1) - sample(gxp, gyp - 1)) / (2 * metersPerPx);
    const slope = Math.atan(1.6 * Math.hypot(dzdx, dzdy));
    const aspect = Math.atan2(dzdy, -dzdx);
    let shade = Math.cos(alt) * Math.cos(slope) + Math.sin(alt) * Math.sin(slope) * Math.cos(az - aspect);
    shade = Math.max(0, Math.min(1, shade));
    const c = tintAt(sample(gxp, gyp));
    const k = 0.62 + 0.45 * shade;
    const i = (y * iw + x) * 4;
    img[i] = Math.min(255, c[0] * k);
    img[i + 1] = Math.min(255, c[1] * k);
    img[i + 2] = Math.min(255, c[2] * k);
    img[i + 3] = 255;
  }
}
const jpg = jpeg.encode({ data: img, width: iw, height: ih }, 78);
writeFileSync(join(OUT, 'terrain.jpg'), jpg.data);
console.log(`terrain.jpg ${iw}x${ih}, ${(jpg.data.length / 1024).toFixed(0)} KB`);

// ── 3. Contours ─────────────────────────────────────────────────────
const step = 20;
const levels = [];
for (let v = Math.ceil(eMin / step) * step; v <= eMax; v += step) levels.push(v);
const cgen = contours().size([gw, gh]).thresholds(levels);
const minor = [], index = [], labels = [];
const onBorder = ([x, y]) => x <= 0.6 || y <= 0.6 || x >= gw - 0.6 || y >= gh - 0.6;
for (const c of cgen(Array.from(elev))) {
  const isIndex = c.value % 100 === 0;
  for (const poly of c.coordinates) {
    for (const ring of poly) {
      // Split rings where they run along the grid edge (those are artefacts, not contours).
      let cur = [];
      const lines = [];
      for (const p of ring) {
        if (onBorder(p)) { if (cur.length > 1) lines.push(cur); cur = []; continue; }
        cur.push([p[0] * pxToUnit, p[1] * pxToUnit]);
      }
      if (cur.length > 1) lines.push(cur);
      for (const l of lines) {
        const s = simplify(l, 0.35);
        if (s.length < 3) continue;
        (isIndex ? index : minor).push(s);
        if (isIndex && l.length > 120) {
          const m = l[Math.floor(l.length / 2)], m2 = l[Math.floor(l.length / 2) + 3];
          let ang = (Math.atan2(m2[1] - m[1], m2[0] - m[0]) * 180) / Math.PI;
          if (ang > 90) ang -= 180;
          if (ang < -90) ang += 180;
          labels.push([r1(m[0]), r1(m[1]), Math.round(ang), c.value]);
        }
      }
    }
  }
}
console.log(`contours: ${minor.length} minor, ${index.length} index, ${labels.length} labels`);

// ── 4. OpenStreetMap ────────────────────────────────────────────────
const bb = `${S},${W},${N},${E}`;
const osmRaw = await cached('osm.json', async () => {
  const q = `[out:json][timeout:120];(way["highway"](${bb});way["building"](${bb});way["landuse"](${bb});way["natural"](${bb});way["leisure"](${bb});way["amenity"="university"](${bb}););out geom;`;
  const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...UA } });
  if (!r.ok) throw new Error(`overpass ${r.status}`);
  return r.arrayBuffer();
});
const osm = JSON.parse(osmRaw.toString('utf8'));
const ways = osm.elements.filter((e) => e.type === 'way' && e.geometry);
const toPts = (w) => w.geometry.map((g) => P([g.lon, g.lat]));
const roads = { major: [], secondary: [], minor: [], service: [], path: [] };
const buildings = [];
const land = { green: [], wood: [], farm: [], cemetery: [] };
const streetNames = [];
const rawRoads = []; // unsimplified, for the neighborhood network
const rawBuildings = [];
for (const w of ways) {
  const t = w.tags ?? {};
  const pts = toPts(w);
  if (t.highway) {
    const h = t.highway.replace('_link', '');
    const cls = ['motorway', 'trunk', 'primary'].includes(h) ? 'major'
      : ['secondary', 'tertiary'].includes(h) ? 'secondary'
      : ['residential', 'unclassified', 'living_street', 'road'].includes(h) ? 'minor'
      : h === 'service' ? 'service'
      : ['footway', 'steps', 'pedestrian', 'path', 'track', 'cycleway'].includes(h) ? 'path' : null;
    if (cls) roads[cls].push(simplify(pts, 0.12));
    if (cls && cls !== 'path') rawRoads.push({ cls, pts });
    const nm = t['name:ar'] || (/[؀-ۿ]/.test(t.name ?? '') ? t.name : null);
    if (nm && (cls === 'major' || cls === 'secondary')) streetNames.push({ name: nm, pts });
  } else if (t.building) {
    if (pts.length >= 4) { buildings.push(simplify(pts, 0.08)); rawBuildings.push(simplify(pts, 0.05)); }
  } else {
    const v = t.landuse || t.natural || t.leisure;
    const cls = ['park', 'garden', 'grass', 'pitch', 'meadow', 'recreation_ground', 'playground'].includes(v) ? 'green'
      : ['forest', 'wood', 'orchard', 'scrub', 'vineyard'].includes(v) ? 'wood'
      : ['farmland', 'farmyard', 'plant_nursery', 'greenhouse_horticulture'].includes(v) ? 'farm'
      : ['cemetery', 'grave_yard'].includes(v) ? 'cemetery' : null;
    if (cls && pts.length >= 4) land[cls].push(simplify(pts, 0.2));
  }
}
console.log(`osm: ${buildings.length} buildings, roads ${Object.entries(roads).map(([k, v]) => `${k}:${v.length}`).join(' ')}, land ${Object.entries(land).map(([k, v]) => `${k}:${v.length}`).join(' ')}`);

// Longest named major streets, for labels along the street.
const byName = new Map();
for (const s of streetNames) {
  const len = s.pts.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - s.pts[i - 1][0], p[1] - s.pts[i - 1][1]) : 0), 0);
  const cur = byName.get(s.name);
  if (!cur || len > cur.len) byName.set(s.name, { ...s, len });
}
const streets = [...byName.values()].filter((s) => s.len > 25).sort((a, b) => b.len - a.len).slice(0, 18).map((s) => {
  let pts = simplify(s.pts, 0.6);
  // Text reads right-to-left along the path; keep paths running east→west so Arabic labels sit upright.
  if (pts[0][0] < pts[pts.length - 1][0]) pts = [...pts].reverse();
  return { name: s.name, d: pathD([pts]), len: Math.round(s.len) };
});

// ── 5. Urban area from building density ─────────────────────────────
const CELL = 4;
const uw = Math.ceil(WIDTH / CELL), uh = Math.ceil(HEIGHT / CELL);
let dens = new Float32Array(uw * uh);
const mark = ([x, y], v = 1) => {
  const i = Math.floor(y / CELL) * uw + Math.floor(x / CELL);
  if (i >= 0 && i < dens.length) dens[i] += v;
};
for (const b of buildings) mark(b[0]);
for (const r of [...roads.minor, ...roads.secondary, ...roads.major]) for (const p of r) mark(p, 0.4);
dens = blur(dens, uw, uh, 9);
const urbanC = contours().size([uw, uh]).thresholds([0.045])(Array.from(dens))[0];
let urban = urbanC.coordinates
  .map((poly) => poly[0].map(([x, y]) => [x * CELL, y * CELL]))
  .sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)))[0];
urban = simplify(urban, 1.2);
console.log(`urban outline: ${urban.length} points`);

// ── 6. Neighborhoods and pressure zones ─────────────────────────────
// Seeds at the neighborhoods' approximate real locations; other zones are illustrative.
const NB = [
  { id: 'N01', name: 'رفيديا', at: [35.2400, 32.2236] },
  { id: 'N02', name: 'المخفية', at: [35.2492, 32.2178] },
  { id: 'N03', name: 'الضاحية', at: [35.2678, 32.2262] },
  { id: 'N04', name: 'الجبل الشمالي', at: [35.2560, 32.2300] },
  { id: 'N05', name: 'المساكن الشعبية', at: [35.2770, 32.2212] },
  { id: 'N06', name: 'شارع عمّان', at: [35.2850, 32.2178] },
  { id: 'N07', name: 'خلة العامود', at: [35.2705, 32.2148] },
  { id: 'N08', name: 'البلدة القديمة', at: [35.2605, 32.2203] },
  { id: 'N09', name: 'عراق التايه', at: [35.2600, 32.2130] },
];
const ZONES = [
  { id: 'Z-01', name: 'منطقة ضغط الغرب', at: [35.2225, 32.2268] },
  { id: 'Z-03', name: 'منطقة ضغط عيبال', at: [35.2560, 32.2380] },
  { id: 'Z-04', name: 'منطقة ضغط الشرق', at: [35.2990, 32.2240] },
  { id: 'Z-05', name: 'منطقة ضغط جرزيم', at: [35.2790, 32.2030] },
  { id: 'Z-06', name: 'منطقة ضغط الجنوب الغربي', at: [35.2330, 32.2120] },
  { id: 'Z-07', name: 'منطقة ضغط الشمال الغربي', at: [35.2300, 32.2380] },
];const seeds = [...NB, ...ZONES].map((s) => P(s.at));
const vor = Delaunay.from(seeds).voronoi([-50, -50, WIDTH + 50, HEIGHT + 50]);
const wob = ([x, y]) => {
  const a = 3.2;
  return [
    x + a * (0.6 * Math.sin(x * 0.083 + y * 0.051 + 1.3) + 0.4 * Math.sin(x * 0.21 - y * 0.17 + 0.7)),
    y + a * (0.6 * Math.sin(x * 0.061 - y * 0.092 + 2.1) + 0.4 * Math.sin(-x * 0.19 + y * 0.23 + 0.2)),
  ];
};
function organic(cell) {
  const out = [];
  for (let i = 0; i < cell.length - 1; i++) {
    const [a, b] = [cell[i], cell[i + 1]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2.5));
    for (let k = 0; k < n; k++) out.push(wob([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]));
  }
  out.push(out[0]);
  return out;
}
const clipToUrban = (ring) => {
  const res = polygonClipping.intersection([ring], [urban]);
  if (!res.length) return null;
  return res.sort((a, b) => Math.abs(polygonArea(b[0])) - Math.abs(polygonArea(a[0])))[0][0];
};
const cells = seeds.map((_, i) => clipToUrban(organic(vor.cellPolygon(i))));
const toLL = (ring) => ring.map((p) => unP(p).map((v) => Math.round(v * 1e6) / 1e6));

function ringStats(ring) {
  // Elevation sampled over the polygon: median of a grid of interior points.
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  const vals = [];
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += 2) for (let y = Math.min(...ys); y <= Math.max(...ys); y += 2) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      if ((ring[i][1] > y) !== (ring[j][1] > y) && x < ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) inside = !inside;
    }
    if (inside) vals.push(elevAt([x, y]));
  }
  vals.sort((a, b) => a - b);
  return { median: vals[Math.floor(vals.length / 2)], min: vals[Math.floor(vals.length * 0.03)], max: vals[Math.floor(vals.length * 0.97)], area: Math.abs(polygonArea(ring)) };
}

// ── 6b. Neighborhood detail: an illustrative water network laid on the real streets ──
// Pipes follow the streets inside each neighborhood. Water enters at the lowest street node (the
// valve) and the trunk main runs to the highest node the street graph reaches. Not the real network.
const M_PER_UNIT = ((E - W) * 111320 * Math.cos((((S + N) / 2) * Math.PI) / 180)) / WIDTH;
const inRing = (ring, x, y) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    if ((ring[i][1] > y) !== (ring[j][1] > y) && x < ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) inside = !inside;
  }
  return inside;
};
const e0 = (v) => Math.round(v);
function detailFor(ring) {
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  const bx0 = Math.min(...xs), bx1 = Math.max(...xs), by0 = Math.min(...ys), by1 = Math.max(...ys);
  const nodes = new Map();
  const node = (x, y) => {
    const k = `${Math.round(x * 2)},${Math.round(y * 2)}`;
    let nd = nodes.get(k);
    if (!nd) { nd = { x, y, e: elevAt([x, y]), adj: [] }; nodes.set(k, nd); }
    return nd;
  };
  const runs = [];
  for (const r of rawRoads) {
    if (r.pts.every(([x, y]) => x < bx0 || x > bx1 || y < by0 || y > by1)) continue;
    let cur = [];
    const flush = () => { if (cur.length > 1) runs.push({ cls: r.cls, pts: cur }); cur = []; };
    for (let i = 0; i < r.pts.length; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      const steps = b ? Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.2)) : 1;
      for (let s = 0; s < steps; s++) {
        const p = b ? [a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps] : a;
        if (inRing(ring, p[0], p[1])) cur.push(p); else flush();
      }
    }
    flush();
  }
  for (const run of runs) {
    for (let i = 1; i < run.pts.length; i++) {
      const a = node(...run.pts[i - 1]), b = node(...run.pts[i]);
      if (a === b) continue;
      const w = Math.hypot(a.x - b.x, a.y - b.y);
      a.adj.push([b, w]); b.adj.push([a, w]);
    }
  }
  // Largest connected piece of the street graph.
  const seen = new Set();
  let best = [];
  for (const nd of nodes.values()) {
    if (seen.has(nd)) continue;
    const comp = [nd]; seen.add(nd);
    for (let i = 0; i < comp.length; i++) for (const [m] of comp[i].adj) if (!seen.has(m)) { seen.add(m); comp.push(m); }
    if (comp.length > best.length) best = comp;
  }
  const entry = best.reduce((m, nd) => (nd.e < m.e ? nd : m), best[0]);
  const dist = new Map([[entry, 0]]), prev = new Map();
  const queue = [entry];
  while (queue.length) {
    let bi = 0;
    for (let i = 1; i < queue.length; i++) if (dist.get(queue[i]) < dist.get(queue[bi])) bi = i;
    const u = queue.splice(bi, 1)[0];
    for (const [v, w] of u.adj) {
      const d = dist.get(u) + w;
      if (d < (dist.get(v) ?? Infinity)) { if (!dist.has(v)) queue.push(v); dist.set(v, d); prev.set(v, u); }
    }
  }
  const high = best.reduce((m, nd) => (nd.e > m.e ? nd : m), best[0]);
  const trunk = [];
  for (let nd = high; nd; nd = prev.get(nd)) trunk.unshift(nd);
  const withE = (pts) => pts.map(([x, y]) => [r1(x), r1(y), e0(elevAt([x, y]))]);
  const profile = [];
  let acc = 0;
  trunk.forEach((nd, i) => {
    if (i) acc += Math.hypot(nd.x - trunk[i - 1].x, nd.y - trunk[i - 1].y) * M_PER_UNIT;
    if (i === 0 || i === trunk.length - 1 || i % 3 === 0) profile.push([Math.round(acc), e0(nd.e)]);
  });
  const bldgs = [];
  for (const b of rawBuildings) {
    let cx = 0, cy = 0;
    for (const p of b) { cx += p[0]; cy += p[1]; }
    cx /= b.length; cy /= b.length;
    if (!inRing(ring, cx, cy)) continue;
    bldgs.push([pathD([b], true), e0(elevAt([cx, cy])), r1(cx), r1(cy), Math.round(Math.abs(polygonArea(b)) * M_PER_UNIT ** 2)]);
  }
  return {
    bbox: [bx0, by0, bx1, by1].map(r1),
    pipes: runs.map((run) => ({ c: run.cls, p: withE(simplify(run.pts, 0.25)) })),
    trunk: withE(simplify(trunk.map((nd) => [nd.x, nd.y]), 0.25)),
    entry: [r1(entry.x), r1(entry.y), e0(entry.e)],
    high: [r1(high.x), r1(high.y), e0(high.e)],
    profile,
    bldgs,
  };
}

if (process.env.DEBUG_MAP) {
  const b64 = readFileSync(join(OUT, 'terrain.jpg')).toString('base64');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="2000">
<image href="data:image/jpeg;base64,${b64}" width="${WIDTH}" height="${HEIGHT}"/>
<path d="${pathD(index)}" fill="none" stroke="#8a6d4a" stroke-width=".5"/>
<path d="${pathD(buildings, true)}" fill="#7a7368" opacity=".6"/>
<path d="${pathD(roads.major)}${pathD(roads.secondary)}" fill="none" stroke="#c9862b" stroke-width="1"/>
<path d="${pathD([urban], true)}" fill="none" stroke="red" stroke-width="1"/>
${labels.map(([x, y, , v]) => `<text x="${x}" y="${y}" font-size="6" fill="#6b4f2e">${v}</text>`).join('')}
${[...NB, ...ZONES].map((s) => { const [x, y] = P(s.at); return `<circle cx="${x}" cy="${y}" r="3" fill="blue"/><text x="${x + 4}" y="${y}" font-size="9" fill="blue">${s.name} ${Math.round(elevAt([x, y]))}</text>`; }).join('')}
${cells.map((c, i) => c ? `<path d="${pathD([c], true)}" fill="${i < NB.length ? "rgba(14,74,107,.25)" : "rgba(120,120,120,.12)"}" stroke="#0e4a6b" stroke-width="1"/>` : "").join("")}
${Array.from({ length: 21 }, (_, i) => `<line x1="${i * 50}" y1="0" x2="${i * 50}" y2="${HEIGHT}" stroke="#000" stroke-width=".2"/><text x="${i * 50 + 1}" y="8" font-size="6">${unP([i * 50, 0])[0].toFixed(3)}</text>`).join('')}
${Array.from({ length: 14 }, (_, i) => `<line x1="0" y1="${i * 50}" x2="${WIDTH}" y2="${i * 50}" stroke="#000" stroke-width=".2"/><text x="1" y="${i * 50 - 1}" font-size="6">${unP([0, i * 50])[1].toFixed(4)}</text>`).join('')}
</svg>`;
  writeFileSync(process.env.DEBUG_MAP, `<html><body style="margin:0">${svg}</body></html>`);
  console.log('debug map written');
  process.exit(0);
}

const neighborhoods = NB.map((nb, i) => {
  const ring = cells[i];
  const st = ringStats(ring);
  console.log(`${nb.id} ${nb.name.padEnd(16)} elev median ${st.median.toFixed(0)} max ${st.max.toFixed(0)} area ${(st.area * (10.4 ** 2) / 1e4).toFixed(0)} ha`);
  return { id: nb.id, name: nb.name, elevation: Math.round(st.median), elevationMin: Math.round(st.min), elevationMax: Math.round(st.max), ring: toLL(simplify(ring, 0.4)) };
});
// The data zone is the union of its neighborhoods.
const centralUnion = polygonClipping.union(...cells.slice(0, NB.length).map((c) => [c]));
const centralRing = centralUnion.sort((a, b) => Math.abs(polygonArea(b[0])) - Math.abs(polygonArea(a[0])))[0][0];
const zones = [
  { id: 'Z-02', name: 'منطقة ضغط الوسط', hasData: true, ring: toLL(simplify(centralRing, 0.4)) },
  ...ZONES.map((z, k) => ({ id: z.id, name: z.name, hasData: false, ring: cells[NB.length + k] ? toLL(simplify(cells[NB.length + k], 0.4)) : null })).filter((z) => z.ring),
];

// ── 7. Write ────────────────────────────────────────────────────────
const basemap = {
  attribution: '© مساهمو OpenStreetMap، بيانات الارتفاع: AWS Terrain Tiles',
  extent: { s: S, w: W, n: N, e: E },
  width: WIDTH,
  height: r1(HEIGHT),
  contourStep: step,
  layers: {
    contourMinor: pathD(minor),
    contourIndex: pathD(index),
    buildings: pathD(buildings, true),
    roadMajor: pathD(roads.major),
    roadSecondary: pathD(roads.secondary),
    roadMinor: pathD(roads.minor),
    roadService: pathD(roads.service),
    roadPath: pathD(roads.path),
    landGreen: pathD(land.green, true),
    landWood: pathD(land.wood, true),
    landFarm: pathD(land.farm, true),
    landCemetery: pathD(land.cemetery, true),
    urban: pathD([urban], true),
  },
  contourLabels: labels,
  streets,
};
writeFileSync(join(OUT, 'basemap.json'), JSON.stringify(basemap));
writeFileSync(join(OUT, 'areas.json'), JSON.stringify({ zones, neighborhoods }, null, 1));
const kb = (s) => (Buffer.byteLength(s) / 1024).toFixed(0);
const details = Object.fromEntries(NB.map((nb, i) => [nb.id, detailFor(cells[i])]));
for (const [id, d] of Object.entries(details)) console.log(`${id} pipes ${d.pipes.length} trunk ${d.trunk.length} entry ${d.entry[2]} high ${d.high[2]} len ${d.profile.at(-1)[0]} m, ${d.bldgs.length} buildings`);
writeFileSync(join(OUT, 'details.json'), JSON.stringify({ metersPerUnit: M_PER_UNIT, neighborhoods: details }));
console.log(`details.json ${kb(JSON.stringify(details))} KB`);
console.log('layer sizes KB:', Object.fromEntries(Object.entries(basemap.layers).map(([k, v]) => [k, kb(v)])));
console.log(`basemap.json ${kb(JSON.stringify(basemap))} KB`);
