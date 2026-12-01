// Map geography: districts (loaded at start), towns (loaded per district on demand),
// projection between lat/lng and map units, and point-in-shape lookups.

let META = null;
const townCache = new Map();
const ringCache = new Map();

export async function loadGeo() {
  const r = await fetch('data/districts.json');
  if (!r.ok) throw new Error('map data');
  META = await r.json();
  return META;
}
export const geo = () => META;
export const districts = () => META ? META.districts : [];
export const district = id => districts().find(d => d.id === id);
export const regionName = id => (district(id) || {}).name || (id ? 'Unknown area' : '—');
/** Lightweight index of every town (id, name, label point), available before town shapes load. */
export const townIndex = did => (META && META.towns[did]) || [];
export const allTowns = () => META ? Object.entries(META.towns).flatMap(([did, l]) => l.map(t => ({ ...t, did }))) : [];
export const townName = (tid) => { if (!tid || !META) return ''; const did = tid.split('--')[0]; const t = townIndex(did).find(x => x.id === tid); return t ? t.name : ''; };
export const placeName = (did, tid) => { const t = townName(tid); return t ? `${t}, ${regionName(did)}` : regionName(did); };

export async function loadTowns(did) {
  if (townCache.has(did)) return townCache.get(did);
  const p = fetch(`data/towns/${did}.json`).then(r => { if (!r.ok) throw new Error('towns'); return r.json(); });
  townCache.set(did, p);
  try { return await p; } catch (e) { townCache.delete(did); throw e; }
}

/* projection — must match tools/build_map.py */
export function project(lat, lng) {
  const p = META.projection;
  return [(lng - p.lon0) * p.k * p.cos, (p.lat0 - lat) * p.k];
}
export function unproject(x, y) {
  const p = META.projection;
  return { lat: +(p.lat0 - y / p.k).toFixed(6), lng: +(p.lon0 + x / (p.k * p.cos)).toFixed(6) };
}

/* point in SVG path (M…L…Z rings only, as written by the build script) */
function rings(d) {
  if (ringCache.has(d)) return ringCache.get(d);
  const out = d.split('Z').filter(Boolean).map(s => s.replace('M', '').split('L').map(p => p.split(',').map(Number)));
  ringCache.set(d, out);
  return out;
}
export function inPath(d, x, y) {
  let c = false;
  for (const r of rings(d)) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [x1, y1] = r[j], [x2, y2] = r[i];
    if ((y1 > y) !== (y2 > y) && x < (x2 - x1) * (y - y1) / (y2 - y1) + x1) c = !c;
  }
  return c;
}
/** Which district and town contain a lat/lng. */
export async function locate(lat, lng) {
  const [x, y] = project(lat, lng);
  const d = districts().find(d => inPath(d.d, x, y));
  if (!d) return { region: '', town: '' };
  let town = '';
  try { const ts = await loadTowns(d.id); const t = ts.find(t => inPath(t.d, x, y)); if (t) town = t.id; } catch (_) { /* towns unavailable: district is enough */ }
  return { region: d.id, town };
}

/** Pull coordinates out of a pasted Google Maps link, when the link carries them. */
export function coordsFromLink(url) {
  if (!url) return null;
  const pats = [/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /@(-?\d+\.\d+),(-?\d+\.\d+)/, /[?&](?:q|query|destination|ll|center)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i];
  for (const re of pats) {
    const m = url.match(re);
    if (m) { const lat = +m[1], lng = +m[2]; if (lat > 32.9 && lat < 34.8 && lng > 35 && lng < 36.8) return { lat, lng }; }
  }
  return null;
}

export const mapsSearch = q => 'https://www.google.com/maps/search/' + encodeURIComponent(q);
export const mapsPoint = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
/** Google Maps directions through up to 10 stops, in the given order. */
export function mapsRoute(stops) {
  const s = stops.slice(0, 10).map(p => p.lat != null ? `${p.lat},${p.lng}` : p.q);
  const dest = s.pop();
  return `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${encodeURIComponent(dest)}${s.length ? '&waypoints=' + encodeURIComponent(s.join('|')) : ''}`;
}
