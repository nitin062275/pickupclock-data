// Builds PickupClock's restaurant tiles from OpenStreetMap (P-18).
// Runs monthly on GitHub Actions in the public "pickupclock-data" repo; no server, no cost.
//   node build.mjs            → all US states (takes a few hours, polite to the free Overpass server)
//   node build.mjs TX         → one state, for testing
// Output: tiles/<lat>_<lon>.json and index.json. Data © OpenStreetMap contributors (ODbL).
import { mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','PR'];
const OVERPASS = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const KINDS = 'restaurant|fast_food|cafe|food_court|ice_cream';

export function stateQuery(code) {
  return `[out:json][timeout:900];
area["ISO3166-2"="US-${code}"]["admin_level"="4"]->.a;
nwr["amenity"~"^(${KINDS})$"](area.a);
out center tags;`;
}

/** Overpass elements → one row per place: [latE5, lonE5, name, id]. Places without a location are skipped. */
export function toRows(elements) {
  const rows = [];
  for (const e of elements) {
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const name = (e.tags?.name || e.tags?.brand || 'Restaurant').slice(0, 60);
    rows.push([Math.round(lat * 1e5), Math.round(lon * 1e5), name, `${e.type[0]}${e.id}`]);
  }
  return rows;
}

/** Group rows into 1°×1° tiles (same key rule as the app's tileKey), dropping duplicates across state borders. */
export function toTiles(rows, updated) {
  const seen = new Set();
  const tiles = new Map();
  for (const r of rows) {
    if (seen.has(r[3])) continue;
    seen.add(r[3]);
    const key = `${Math.floor(r[0] / 1e5)}_${Math.floor(r[1] / 1e5)}`;
    if (!tiles.has(key)) tiles.set(key, { v: 1, tile: key, updated, r: [] });
    tiles.get(key).r.push(r);
  }
  return tiles;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchState(code) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch(OVERPASS, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'PickupClock-data/1.0 (monthly build)' },
      body: 'data=' + encodeURIComponent(stateQuery(code)),
    });
    if (res.ok) return (await res.json()).elements ?? [];
    console.warn(`${code}: HTTP ${res.status}, retry ${attempt}/5`);
    await sleep(60000 * attempt); // busy server: wait longer each time
  }
  throw new Error(`${code}: Overpass failed 5 times`);
}

async function main() {
  const states = process.argv.slice(2).length ? process.argv.slice(2) : STATES;
  const updated = new Date().toISOString().slice(0, 10);
  const rows = [];
  for (const code of states) {
    const els = await fetchState(code);
    const r = toRows(els);
    console.log(`${code}: ${r.length} places`);
    if (r.length === 0) throw new Error(`${code}: no places, refusing to publish an empty state`);
    rows.push(...r);
    await sleep(20000); // be polite to the free server
  }
  const tiles = toTiles(rows, updated);
  await rm('tiles', { recursive: true, force: true });
  await mkdir('tiles', { recursive: true });
  for (const [key, t] of tiles) await writeFile(`tiles/${key}.json`, JSON.stringify(t));
  const index = { updated, places: rows.length, tiles: [...tiles.keys()].sort(), credit: '© OpenStreetMap contributors' };
  await writeFile('index.json', JSON.stringify(index, null, 1));
  console.log(`Wrote ${tiles.size} tiles, ${(await readdir('tiles')).length} files`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
