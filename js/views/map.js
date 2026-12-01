// Home: the Lebanon map. Real district borders, towns drawn when you open a district,
// shop pins, pan/zoom (mouse, wheel, touch, pinch), pin-dropping and route planning.

import { $, $$, esc, money, plural, today, addDays, relDate, reducedMotion, clamp, compact } from '../util.js';
import { S, put, byId, saleTotal, clientSales, clientDebt, lastVisit, visitedToday, saleDebt, needsDelivery } from '../store.js';
import { geo, districts, district, regionName, townIndex, townName, loadTowns, project, unproject, locate, mapsSearch, mapsPoint, mapsRoute, allTowns, placeName } from '../geo.js';
import { tip, toast } from '../ui.js';
import { hbars } from '../charts.js';
import { clientModal } from '../forms.js';

const M = { did: '', tid: '', colorBy: 'sales', vb: null, full: null, towns: [], pin: null, route: false, picked: [], hl: '' };
let svg, built = false;

/* ---------- static frame ---------- */
export function mountMap() {
  if (built) return; built = true;
  $('#t-map .mapbody').innerHTML = `
    <div class="kstrip" id="homeK"></div>
    <div class="mapgrid">
      <div class="stage">
        <div class="stagebar"><nav class="crumbs" id="crumbs" aria-label="Map level"></nav>
          <div class="seg sm" id="colorBy" role="group" aria-label="Colour the map by">${[['sales', 'Sales'], ['visits', 'Visits'], ['shops', 'Shops']].map(([v, l]) => `<button data-v="${v}" aria-pressed="${v === M.colorBy}">${l}</button>`).join('')}</div></div>
        <svg id="map" role="img" aria-label="Map of Lebanon by district" tabindex="-1"></svg>
        <div class="zoomctl"><button aria-label="Zoom in" data-z="in">+</button><button aria-label="Zoom out" data-z="out">−</button><button aria-label="Show all Lebanon" data-z="home" title="All Lebanon">⌂</button></div>
        <div class="legend" id="legend"></div>
        <div class="pinbar" id="pinbar" hidden><span></span><button class="btn sm" data-pin="skip">Cancel</button></div>
        <p class="credit">Boundaries: GADM 4.1</p>
      </div>
      <aside class="side" id="side"></aside>
    </div>`;
  svg = $('#map');
  buildSvg();
  wireMap();
  $('#colorBy').onclick = e => { const b = e.target.closest('button'); if (!b) return; M.colorBy = b.dataset.v; $$('#colorBy button').forEach(x => x.setAttribute('aria-pressed', x === b)); paint(); };
  $('.zoomctl').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.z === 'home') goHome(); else zoomBy(b.dataset.z === 'in' ? .6 : 1.65); };
  $('#pinbar [data-pin=skip]').onclick = () => endPin();
  $('#side').addEventListener('change', e => { if (e.target.matches('[data-route]')) { const id = e.target.dataset.route; M.picked = e.target.checked ? [...M.picked, id] : M.picked.filter(x => x !== id); renderRouteBar(); } });
  const nav = e => {
    const b = e.target.closest('[data-nav]'); if (!b) return;
    const [lvl, id] = b.dataset.nav.split(':');
    if (lvl === 'home') goHome(); else if (lvl === 'd') openDistrict(id); else if (lvl === 't') openTown(id);
    else if (lvl === 'route') { M.route = !M.route; M.picked = []; renderSide(); }
  };
  $('#side').addEventListener('click', nav); $('#crumbs').addEventListener('click', nav);
  wireSearch();
}

function buildSvg() {
  const G = geo(), [x0, y0, x1, y1] = G.view;
  M.full = { x: x0 - 40, y: y0 - 80, w: x1 - x0 + 80, h: y1 - y0 + 200 };
  const paths = cls => districts().map(d => `<path class="${cls}" d="${d.d}"/>`).join('');
  let grat = '';
  for (let la = 33; la <= 34.75; la += .25) { const a = project(la, 34.8), b = project(la, 36.9); grat += `M${a[0].toFixed(0)},${a[1].toFixed(0)}H${b[0].toFixed(0)}`; }
  for (let lo = 35; lo <= 36.75; lo += .25) { const a = project(32.8, lo), b = project(34.9, lo); grat += `M${a[0].toFixed(0)},${a[1].toFixed(0)}V${b[1].toFixed(0)}`; }
  const sea = project(33.62, 35.2);
  svg.innerHTML = `<defs>
      <radialGradient id="seaG" cx="30%" cy="45%" r="80%"><stop offset="0" stop-color="#0f1d36"/><stop offset=".6" stop-color="#0a1222"/><stop offset="1" stop-color="#06080f"/></radialGradient>
      <filter id="blur18" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="18"/></filter>
      <filter id="blur6" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="6"/></filter>
      <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".25"/></linearGradient>
    </defs>
    <rect x="-3000" y="-3000" width="8000" height="8000" fill="url(#seaG)"/>
    <path class="grat" d="${grat}"/>
    <text class="sea" x="${sea[0]}" y="${sea[1]}" transform="rotate(-66 ${sea[0]} ${sea[1]})">MEDITERRANEAN SEA</text>
    <g class="glow" filter="url(#blur18)">${paths('g')}</g>
    <g class="depth" transform="translate(0 9)" filter="url(#blur6)">${paths('s')}</g>
    <g class="depth2" transform="translate(0 4)">${paths('s')}</g>
    <g id="gD">${districts().map(d => `<path class="dist" data-d="${d.id}" tabindex="0" role="button" aria-label="${esc(d.name)}" d="${d.d}"/>`).join('')}</g>
    <g class="sheen" pointer-events="none">${districts().map(d => `<path d="${d.d}" fill="url(#sheen)"/>`).join('')}</g>
    <g id="gT"></g>
    <g id="gDL" pointer-events="none">${districts().map(d => `<g class="dl" data-d="${d.id}"><text class="dn" x="${d.c[0]}" y="${d.c[1]}">${esc(d.name.toUpperCase())}</text><text class="dc" x="${d.c[0]}" y="${d.c[1]}" dy="1.25em"></text></g>`).join('')}</g>
    <g id="gTL" pointer-events="none"></g>
    <g id="gP"></g>`;
  setVB(fitBox([M.full.x, M.full.y, M.full.x + M.full.w, M.full.y + M.full.h], 0));
}

/* ---------- view box: fit, animate, pan, zoom ---------- */
function aspect() { const r = svg.getBoundingClientRect(); return r.width && r.height ? r.width / r.height : .8; }
function fitBox(b, pad = .1) {
  const ar = aspect(); let w = (b[2] - b[0]) * (1 + pad * 2), h = (b[3] - b[1]) * (1 + pad * 2);
  if (w / h < ar) w = h * ar; else h = w / ar;
  return { x: (b[0] + b[2]) / 2 - w / 2, y: (b[1] + b[3]) / 2 - h / 2, w, h };
}
function setVB(v) {
  M.vb = v;
  svg.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
  const r = svg.getBoundingClientRect();
  M.k = r.width ? Math.max(v.w / r.width, v.h / r.height) : 1;
  svg.style.setProperty('--k', M.k.toFixed(4));
  scaleMarks();
}
let anim = 0;
function animateTo(t, ms = 700) {
  cancelAnimationFrame(anim);
  if (reducedMotion()) return setVB(t);
  const f = { ...M.vb }, t0 = performance.now(), ease = p => p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
  const step = now => {
    const p = Math.min(1, (now - t0) / ms), e = ease(p);
    setVB({ x: f.x + (t.x - f.x) * e, y: f.y + (t.y - f.y) * e, w: f.w + (t.w - f.w) * e, h: f.h + (t.h - f.h) * e });
    if (p < 1) anim = requestAnimationFrame(step);
  };
  anim = requestAnimationFrame(step);
}
function toUser(cx, cy) { const p = svg.createSVGPoint(); p.x = cx; p.y = cy; return p.matrixTransform(svg.getScreenCTM().inverse()); }
function zoomAt(cx, cy, f, smooth) {
  const v = M.vb, u = toUser(cx, cy), w = clamp(v.w * f, 18, M.full.w * 1.8), k = w / v.w;
  const t = { x: u.x - (u.x - v.x) * k, y: u.y - (u.y - v.y) * k, w, h: v.h * k };
  smooth ? animateTo(t, 320) : setVB(t);
}
function zoomBy(f) { const r = svg.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, f, true); }

function wireMap() {
  const pts = new Map(); let start = null, moved = false, downT = null;
  svg.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    svg.setPointerCapture(e.pointerId);
    downT = e.target; moved = false;
    start = { vb: { ...M.vb }, pts: new Map(pts) };
    cancelAnimationFrame(anim);
  });
  svg.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return hover(e);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const r = svg.getBoundingClientRect(), k = start.vb.w / r.width;
    if (pts.size === 1) {
      const p0 = start.pts.get(e.pointerId); if (!p0) return;
      const dx = e.clientX - p0.x, dy = e.clientY - p0.y;
      if (!moved && Math.hypot(dx, dy) < 6) return;
      moved = true; tip(null); svg.classList.add('dragging');
      setVB({ ...start.vb, x: start.vb.x - dx * k, y: start.vb.y - dy * k });
    } else if (pts.size === 2) {
      moved = true;
      const [a, b] = [...pts.values()], ids = [...pts.keys()], a0 = start.pts.get(ids[0]), b0 = start.pts.get(ids[1]);
      if (!a0 || !b0) { start = { vb: { ...M.vb }, pts: new Map(pts) }; return; }
      const d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y), d1 = Math.hypot(a.x - b.x, a.y - b.y), f = clamp(d0 / d1, .05, 20);
      const m0 = { x: (a0.x + b0.x) / 2 - r.left, y: (a0.y + b0.y) / 2 - r.top }, m1 = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
      const w = clamp(start.vb.w * f, 18, M.full.w * 1.8), kk = w / start.vb.w;
      const ux = start.vb.x + m0.x * k, uy = start.vb.y + m0.y * k;
      setVB({ x: ux - m1.x * k * kk, y: uy - m1.y * k * kk, w, h: start.vb.h * kk });
    }
  });
  const up = e => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId); svg.classList.remove('dragging');
    if (pts.size) { start = { vb: { ...M.vb }, pts: new Map(pts) }; return; }
    if (!moved && e.type === 'pointerup') clickAt(downT, e);
  };
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  svg.addEventListener('pointerleave', () => tip(null));
  svg.addEventListener('wheel', e => { e.preventDefault(); tip(null); zoomAt(e.clientX, e.clientY, Math.exp(clamp(e.deltaY, -120, 120) * .0022)); }, { passive: false });
  svg.addEventListener('keydown', e => { const p = e.target.closest && e.target.closest('.dist'); if (p && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDistrict(p.dataset.d); } });
  new ResizeObserver(() => { if (!M.vb) return; const v = M.vb; setVB(fitBox([v.x, v.y, v.x + v.w, v.y + v.h], 0)); }).observe(svg);
}

/* ---------- clicks & hover ---------- */
async function clickAt(t, e) {
  if (M.pin) return dropPin(e);
  const pin = t.closest && t.closest('.pin'); if (pin) return focusClient(pin.dataset.c);
  const town = t.closest && t.closest('.town'); if (town) return town.dataset.t === M.tid ? openDistrict(M.did) : openTown(town.dataset.t);
  const d = t.closest && t.closest('.dist'); if (d) { if (d.dataset.d !== M.did) openDistrict(d.dataset.d); else if (M.tid) openDistrict(M.did); }
}
function hover(e) {
  const t = e.target;
  const pin = t.closest && t.closest('.pin');
  if (pin) { const c = byId('clients', pin.dataset.c); if (c) return tip(`<b>${esc(c.name)}</b><br>${esc(placeName(c.region, c.town))}<br>${statusText(c)}`, e.clientX, e.clientY); }
  const town = t.closest && t.closest('.town');
  if (town) { const st = stats(x => x.town === town.dataset.t); return tip(`<b>${esc(townName(town.dataset.t))}</b><br>${plural(st.shops, 'shop')} · ${money(st.sales)} sold`, e.clientX, e.clientY); }
  const d = t.closest && t.closest('.dist');
  if (d) { const st = stats(x => x.region === d.dataset.d); return tip(`<b>${esc(regionName(d.dataset.d))}</b> <span class="muted">${esc(district(d.dataset.d).gov)}</span><br>${plural(st.shops, 'shop')} · ${money(st.sales)} sold · ${st.visits} visits (30 days)`, e.clientX, e.clientY); }
  tip(null);
}

/* ---------- levels ---------- */
export function goHome() {
  M.did = ''; M.tid = ''; M.towns = []; M.route = false;
  $('#gT').innerHTML = ''; $('#gTL').innerHTML = '';
  svg.classList.remove('zoomed');
  animateTo(fitBox([M.full.x, M.full.y, M.full.x + M.full.w, M.full.y + M.full.h], 0));
  refresh();
}
export async function openDistrict(did, keepView) {
  const d = district(did); if (!d) return;
  const changed = M.did !== did;
  M.did = did; M.tid = ''; if (changed) { M.route = false; M.picked = []; }
  svg.classList.add('zoomed');
  if (!keepView) animateTo(fitBox(d.b, .12));
  refresh();
  if (changed || !M.towns.length) {
    $('#gT').innerHTML = ''; $('#gTL').innerHTML = '';
    try { M.towns = await loadTowns(did); } catch (_) { M.towns = []; toast('Could not load the towns of ' + d.name, 'bad'); }
    if (M.did !== did) return;
    $('#gT').innerHTML = M.towns.map(t => `<path class="town" data-t="${esc(t.id)}" d="${t.d}"/>`).join('');
    $('#gTL').innerHTML = M.towns.map(t => `<text class="tl" data-t="${esc(t.id)}" x="${t.c[0]}" y="${t.c[1]}"></text>`).join('');
    paint(); scaleMarks();
  }
}
export async function openTown(tid) {
  const did = tid.split('--')[0];
  if (M.did !== did) await openDistrict(did, true);
  M.tid = tid;
  const t = M.towns.find(x => x.id === tid);
  if (t) { const xs = [], ys = []; for (const m of t.d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)) { xs.push(+m[1]); ys.push(+m[2]); } animateTo(fitBox([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], .9)); }
  refresh();
}
export function focusClient(id) {
  const c = byId('clients', id); if (!c) return;
  M.hl = id;
  const go = c.town ? openTown(c.town) : c.region ? openDistrict(c.region) : Promise.resolve();
  Promise.resolve(go).then(() => {
    if (c.lat != null) { const [x, y] = project(c.lat, c.lng); const w = Math.min(M.vb.w, 60); animateTo({ x: x - w / 2, y: y - w / aspect() / 2, w, h: w / aspect() }); }
    renderSide();
    setTimeout(() => { const el = document.getElementById('shop-' + id); if (el) { el.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' }); el.classList.add('flash'); } }, 80);
  });
}

/* ---------- pin dropping ---------- */
export function startPin(clientId) {
  const c = byId('clients', clientId); if (!c) return;
  M.pin = clientId;
  if (c.town) openTown(c.town); else if (c.region) openDistrict(c.region);
  $('#pinbar span').innerHTML = `📌 Tap the exact spot of <b>${esc(c.name)}</b> on the map — zoom in for precision`;
  $('#pinbar').hidden = false; svg.classList.add('pinning');
  $('#map').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
}
function endPin() { M.pin = null; $('#pinbar').hidden = true; svg.classList.remove('pinning'); }
async function dropPin(e) {
  const c = byId('clients', M.pin); endPin(); if (!c) return;
  const u = toUser(e.clientX, e.clientY), p = unproject(u.x, u.y), loc = await locate(p.lat, p.lng);
  if (!loc.region) return toast('That spot is outside Lebanon — try again', 'bad');
  await put('clients', { ...c, lat: p.lat, lng: p.lng, region: loc.region, town: loc.town || c.town || '' });
  toast(`${c.name} pinned in ${placeName(loc.region, loc.town)}`, 'good');
  M.hl = c.id; renderSide();
}

/* ---------- painting ---------- */
const since30 = () => addDays(today(), -29);
function stats(match) {
  const shops = S.clients.filter(match), ids = new Set(shops.map(c => c.id)), from = since30();
  return { shops: shops.length, sales: S.sales.filter(match).reduce((a, s) => a + saleTotal(s), 0), visits: S.visits.filter(v => ids.has(v.clientId) && v.date >= from).length };
}
function metric(key, field) {
  const m = {};
  if (M.colorBy === 'sales') for (const s of S.sales) { const k = s[field]; if (k) m[k] = (m[k] || 0) + saleTotal(s); }
  else if (M.colorBy === 'shops') for (const c of S.clients) { const k = c[field]; if (k) m[k] = (m[k] || 0) + 1; }
  else { const from = since30(); for (const v of S.visits) { if (v.date < from) continue; const c = byId('clients', v.clientId); const k = c && c[field]; if (k) m[k] = (m[k] || 0) + 1; } }
  return m;
}
const STOPS = [[38, 48, 70], [46, 92, 186], [120, 186, 255], [214, 236, 255]];
function heat(t) {
  const x = clamp(t, 0, 1) * (STOPS.length - 1), i = Math.min(STOPS.length - 2, Math.floor(x)), u = x - i;
  return `rgb(${STOPS[i].map((v, j) => Math.round(v + (STOPS[i + 1][j] - v) * u))})`;
}
function paint() {
  const dm = metric('d', 'region'), dmax = Math.max(0, ...Object.values(dm));
  $$('#gD .dist').forEach(p => { const v = dm[p.dataset.d] || 0; p.style.fill = v ? heat(.18 + .82 * Math.sqrt(v / dmax)) : ''; p.classList.toggle('on', p.dataset.d === M.did); });
  const shopsBy = {}; for (const c of S.clients) shopsBy[c.region] = (shopsBy[c.region] || 0) + 1;
  $$('#gDL .dl').forEach(g => { const n = shopsBy[g.dataset.d] || 0; g.querySelector('.dc').textContent = n ? plural(n, 'shop') : ''; g.classList.toggle('on', g.dataset.d === M.did); });
  const tm = metric('t', 'town'), tvals = M.towns.map(t => tm[t.id] || 0), tmax = Math.max(0, ...tvals);
  const tshops = {}; for (const c of S.clients) if (c.town) tshops[c.town] = (tshops[c.town] || 0) + 1;
  $$('#gT .town').forEach(p => { const v = tm[p.dataset.t] || 0; p.style.fill = v ? heat(.25 + .75 * Math.sqrt(v / tmax)) : ''; p.classList.toggle('on', p.dataset.t === M.tid); });
  $$('#gTL .tl').forEach(tx => { const t = M.towns.find(x => x.id === tx.dataset.t), n = tshops[tx.dataset.t] || 0; tx.textContent = t ? t.name + (n ? ` · ${n}` : '') : ''; tx.classList.toggle('has', n > 0); tx.classList.toggle('on', tx.dataset.t === M.tid); });
  const max = M.did ? tmax : dmax, unit = { sales: 'Sales', visits: 'Visits in the last 30 days', shops: 'Shops saved' }[M.colorBy];
  $('#legend').innerHTML = `<span>${unit}${M.did ? ' by town' : ' by district'}</span><i></i><span class="ends"><em>0</em><em>${M.colorBy === 'sales' ? compact(max) : max}</em></span>`;
  drawPins(); scaleMarks();
}
function pinState(c) {
  const v = lastVisit(c.id);
  if (v && v.bought == null) return 'ask';
  if (visitedToday(c.id)) return 'today';
  if (clientSales(c.id).some(s => s.date >= since30())) return 'bought';
  if (v && v.date >= since30()) return 'seen';
  return 'new';
}
const PIN_TEXT = { ask: 'Waiting for your answer: did he buy?', today: 'Visited today', bought: 'Bought in the last 30 days', seen: 'Visited, no sale lately', new: 'Not visited in 30 days' };
const statusText = c => esc(PIN_TEXT[pinState(c)]);
function drawPins() {
  $('#gP').innerHTML = S.clients.filter(c => c.lat != null).map(c => { const [x, y] = project(c.lat, c.lng); return `<g class="pin p-${pinState(c)}${c.id === M.hl ? ' hl' : ''}" data-c="${esc(c.id)}" data-x="${x.toFixed(2)}" data-y="${y.toFixed(2)}"><circle class="halo" r="11"/><path class="drop" d="M0,0 C-7,-9 -9,-13 -9,-17 A9,9 0 1 1 9,-17 C9,-13 7,-9 0,0Z"/><circle class="eye" cy="-17" r="3.4"/></g>`; }).join('');
}
function scaleMarks() {
  if (!svg) return;
  const k = M.k || 1, s = 1.15 * Math.min(k, M.full ? M.full.w / 700 : k);
  // district labels: hide the ones that would not fit at this zoom, unless you have shops there
  $$('#gDL .dl').forEach(g => { const d = district(g.dataset.d); const fits = (d.r * 3.8) / k >= d.name.length * 6; g.style.display = fits || g.querySelector('.dc').textContent || d.id === 'beirut' ? '' : 'none'; });
  $$('#gP .pin').forEach(p => p.setAttribute('transform', `translate(${p.dataset.x} ${p.dataset.y}) scale(${s})`));
  // town labels: only where they fit at this zoom, or where you have shops
  $$('#gTL .tl').forEach(tx => { const t = M.towns.find(x => x.id === tx.dataset.t); if (!t) return; const fits = (t.r * 2) / k > tx.textContent.length * 6.2; tx.style.display = fits || tx.classList.contains('has') || tx.classList.contains('on') ? '' : 'none'; });
  clearTimeout(scaleMarks.t); scaleMarks.t = setTimeout(declutter, 90);
}
/* hide labels that would overlap one already shown: your places first, then the biggest areas */
function declutter() {
  const placed = [];
  const pass = (els, prio) => els.filter(el => el.style.display !== 'none').sort((a, b) => prio(b) - prio(a)).forEach(el => {
    let bb; try { bb = el.getBBox(); } catch (_) { return; }
    const pad = 2 * M.k, box = [bb.x - pad, bb.y - pad, bb.x + bb.width + pad, bb.y + bb.height + pad];
    if (placed.some(p => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1])) el.style.display = 'none';
    else placed.push(box);
  });
  const dr = id => { const d = district(id); return d ? d.r : 0; };
  pass($$('#gDL .dl'), g => (g.classList.contains('on') ? 1e6 : 0) + (g.querySelector('.dc').textContent ? 1e5 : 0) + dr(g.dataset.d));
  const tr = id => { const t = M.towns.find(x => x.id === id); return t ? t.r : 0; };
  pass($$('#gTL .tl'), t => (t.classList.contains('on') ? 1e6 : 0) + (t.classList.contains('has') ? 1e5 : 0) + tr(t.dataset.t));
}

/* ---------- side panel ---------- */
function crumbs() {
  const d = district(M.did), parts = [`<button data-nav="home"${!M.did ? ' aria-current="true"' : ''}>Lebanon</button>`];
  if (d) parts.push(`<button data-nav="d:${d.id}"${!M.tid ? ' aria-current="true"' : ''}>${esc(d.name)}</button>`);
  if (M.tid) parts.push(`<button data-nav="t:${esc(M.tid)}" aria-current="true">${esc(townName(M.tid))}</button>`);
  $('#crumbs').innerHTML = parts.join('<span>›</span>');
}
export function shopCard(c, opts = {}) {
  const v = lastVisit(c.id), sales = clientSales(c.id), debt = clientDebt(c.id), tot = sales.reduce((a, s) => a + saleTotal(s), 0);
  const loc = c.lat != null ? mapsPoint(c.lat, c.lng) : '';
  const link = loc || (/^https:\/\//.test(c.maps || '') ? c.maps : mapsSearch(`${c.name} ${placeName(c.region, c.town)} Lebanon`));
  const st = pinState(c);
  const badge = v ? `<span class="tag ${v.bought === true ? 'good' : v.bought === false ? '' : 'warn'}">Visited ${relDate(v.date)}${v.bought === true ? ' · bought' : v.bought === false ? ' · no sale' : ''}</span>` : '<span class="tag">Not visited yet</span>';
  return `<article class="shop s-${st}${c.id === M.hl ? ' hl' : ''}" id="shop-${esc(c.id)}">
    <div class="row between top">${M.route && opts.route !== false ? `<label class="chk"><input type="checkbox" data-route="${esc(c.id)}"${M.picked.includes(c.id) ? ' checked' : ''}><span class="sr">Add to route</span></label>` : ''}<h4><button class="link" data-act="client-view" data-id="${esc(c.id)}">${esc(c.name)}</button></h4>${badge}</div>
    <div class="meta">${c.town && opts.place !== false ? `<span>📍 ${esc(townName(c.town))}</span>` : ''}${c.phone ? `<span>${esc(c.phone)}</span>` : ''}${c.contact ? `<span>${esc(c.contact)}</span>` : ''}${sales.length ? `<span>${plural(sales.length, 'sale')} · ${money(tot)}</span>` : ''}${debt > 0 ? `<span class="bad">owes ${money(debt)}</span>` : ''}${c.lat == null ? '<span class="muted">not pinned</span>' : ''}</div>
    ${c.notes ? `<p class="small">${esc(c.notes)}</p>` : ''}
    <div class="row acts"><a class="btn sm" href="${esc(link)}" target="_blank" rel="noopener noreferrer">📍 Location</a><button class="btn sm" data-act="visit" data-id="${esc(c.id)}">✓ Visited</button><button class="btn sm" data-act="sale-new" data-id="${esc(c.id)}">+ Sale</button><button class="btn sm ghost" data-act="pin" data-id="${esc(c.id)}">📌 ${c.lat != null ? 'Move pin' : 'Pin'}</button><button class="btn sm ghost" data-act="client-edit" data-id="${esc(c.id)}">Edit</button><button class="btn sm ghost danger" data-act="client-del" data-id="${esc(c.id)}">Delete</button></div>
    ${v && v.bought == null ? `<div class="ask"><b>Did he buy anything?</b><div class="row"><button class="btn yes" data-act="visit-yes" data-id="${esc(v.id)}">YES</button><button class="btn no" data-act="visit-no" data-id="${esc(v.id)}">NO</button></div></div>` : ''}
  </article>`;
}
function order(list) {
  const rank = { ask: 0, new: 1, seen: 2, bought: 3, today: 4 };
  return list.sort((a, b) => rank[pinState(a)] - rank[pinState(b)] || ((lastVisit(a.id) || {}).date || '').localeCompare((lastVisit(b.id) || {}).date || '') || a.name.localeCompare(b.name));
}
function renderSide() {
  crumbs();
  const side = $('#side');
  if (!M.did) {
    const byD = {}; for (const s of S.sales) if (s.region) byD[s.region] = (byD[s.region] || 0) + saleTotal(s);
    const due = order(S.clients.filter(c => c.kind !== 'person' && !visitedToday(c.id) && (!lastVisit(c.id) || lastVisit(c.id).date < addDays(today(), -21)))).slice(0, 5);
    const todays = S.clients.filter(c => visitedToday(c.id));
    side.innerHTML = `<p class="eyebrow">All of Lebanon</p><h2>Pick a district to start</h2>
      <p class="muted">${plural(S.clients.length, 'shop')} saved in ${plural(new Set(S.clients.map(c => c.region)).size, 'district')}. Tap a district on the map, or search a town above.</p>
      ${todays.length ? `<h3 class="mt">Visited today</h3><div class="list">${todays.map(c => shopCard(c, { route: false })).join('')}</div>` : ''}
      <h3 class="mt">Where you sell the most</h3>${hbars(Object.entries(byD).map(([k, v]) => ({ label: regionName(k), value: v, text: money(v) })), 6, 'Your first sale will light up its district on the map.')}
      <h3 class="mt">Time to go back</h3><div class="list">${due.map(c => `<button class="rowlink" data-act="focus" data-id="${esc(c.id)}"><b>${esc(c.name)}</b><span>${esc(placeName(c.region, c.town))} · ${lastVisit(c.id) ? 'last visit ' + relDate(lastVisit(c.id).date) : 'never visited'}</span></button>`).join('') || '<div class="empty">Nobody is waiting — every shop was visited in the last three weeks.</div>'}</div>`;
    return;
  }
  const d = district(M.did), here = S.clients.filter(c => c.region === M.did && (!M.tid || c.town === M.tid));
  const st = stats(x => x.region === M.did && (!M.tid || x.town === M.tid)), place = M.tid ? townName(M.tid) : d.name;
  const tcount = {}; if (!M.tid) for (const c of S.clients) if (c.region === M.did && c.town) tcount[c.town] = (tcount[c.town] || 0) + 1;
  side.innerHTML = `<p class="eyebrow">${esc(M.tid ? d.name + ' district' : d.gov + ' governorate')}</p><h2>${esc(place)}</h2>
    <div class="mini"><span><b>${st.shops}</b> shops</span><span><b>${st.visits}</b> visits · 30 days</span><span><b>${money(st.sales)}</b> sold</span></div>
    <div class="row mt-s"><a class="btn pri" href="${esc(mapsSearch(`men's clothing store in ${place}, Lebanon`))}" target="_blank" rel="noopener noreferrer">🔎 Men's wear shops in ${esc(place)}</a><button class="btn" data-act="client-new">+ Add shop</button>${here.length > 1 ? `<button class="btn ${M.route ? 'on' : ''}" data-nav="route">🧭 ${M.route ? 'Cancel route' : 'Plan route'}</button>` : ''}</div>
    <p class="small">The search opens Google Maps. Add the shops you'll visit, then pin them so they show here.</p>
    ${Object.keys(tcount).length ? `<div class="chips mt-s">${Object.entries(tcount).sort((a, b) => b[1] - a[1]).map(([t, n]) => `<button class="chip" data-nav="t:${esc(t)}">${esc(townName(t))} · ${n}</button>`).join('')}</div>` : ''}
    <div id="routebar"></div>
    <div class="list mt-s">${order(here).map(c => shopCard(c, { place: !M.tid })).join('') || `<div class="empty">No shops saved in ${esc(place)} yet. Use the search button to find them on Google Maps, then tap “+ Add shop”.</div>`}</div>`;
  renderRouteBar();
}
function renderRouteBar() {
  const el = $('#routebar'); if (!el) return;
  el.innerHTML = M.route ? `<div class="routebar"><span>${M.picked.length ? plural(M.picked.length, 'stop') + ' picked' + (M.picked.length > 10 ? ' — Google Maps takes the first 10' : '') : 'Tick the shops you want to visit'}</span>${M.picked.length ? `<a class="btn sm pri" href="${esc(routeLink())}" target="_blank" rel="noopener noreferrer">Open route in Google Maps</a>` : ''}</div>` : '';
}
function routeLink() {
  const cs = M.picked.map(id => byId('clients', id)).filter(Boolean);
  // nearest-neighbour order for pinned shops, keeping your first pick as the start
  const withXY = cs.filter(c => c.lat != null), rest = cs.filter(c => c.lat == null), path = [];
  let cur = withXY.shift(); while (cur) { path.push(cur); let best = -1, bd = 1e9; withXY.forEach((c, i) => { const d = Math.hypot(c.lat - cur.lat, c.lng - cur.lng); if (d < bd) { bd = d; best = i; } }); cur = best >= 0 ? withXY.splice(best, 1)[0] : null; }
  const stops = [...path, ...rest].map(c => c.lat != null ? { lat: c.lat, lng: c.lng } : { q: `${c.name}, ${placeName(c.region, c.town)}, Lebanon` });
  return mapsRoute(stops);
}
export const mapPlace = () => ({ region: M.did, town: M.tid });

function renderKpis() {
  const t = today(), m0 = t.slice(0, 8) + '01';
  const sum = f => S.sales.filter(f).reduce((a, s) => a + saleTotal(s), 0);
  const debt = S.sales.reduce((a, s) => a + saleDebt(s), 0), vis = S.visits.filter(v => v.date === t), deliv = S.sales.filter(needsDelivery).length;
  $('#homeK').innerHTML = `<div class="k"><span>Today</span><b>${money(sum(s => s.date === t))}</b><em>${plural(S.sales.filter(s => s.date === t).length, 'sale')}</em></div>
    <div class="k"><span>This month</span><b>${money(sum(s => s.date >= m0 && s.date <= t))}</b><em>since ${new Date(m0 + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</em></div>
    <button class="k" data-act="collect"><span>To collect</span><b class="${debt > 0 ? 'bad' : ''}">${money(debt)}</b><em>tap to collect</em></button>
    <div class="k"><span>Visits today</span><b>${vis.length}</b><em>${vis.filter(v => v.bought === true).length} bought</em></div>
    <button class="k" data-act="tab" data-id="online"><span>To deliver</span><b>${deliv}</b><em>online orders</em></button>`;
}

/* ---------- search: towns and shops ---------- */
function wireSearch() {
  const inp = $('#mapSearch'), box = $('#mapResults');
  const run = () => {
    const q = inp.value.trim().toLowerCase();
    if (q.length < 2) { box.hidden = true; return; }
    const shops = S.clients.filter(c => (c.name + ' ' + (c.contact || '') + ' ' + (c.phone || '')).toLowerCase().includes(q)).slice(0, 6);
    const towns = allTowns().filter(t => t.name.toLowerCase().includes(q)).sort((a, b) => a.name.toLowerCase().indexOf(q) - b.name.toLowerCase().indexOf(q) || a.name.length - b.name.length).slice(0, 7);
    const ds = districts().filter(d => d.name.toLowerCase().includes(q));
    box.innerHTML = [...ds.map(d => `<button data-go="d:${d.id}"><b>${esc(d.name)}</b><span>District · ${esc(d.gov)}</span></button>`),
      ...towns.map(t => `<button data-go="t:${esc(t.id)}"><b>${esc(t.name)}</b><span>Town · ${esc(regionName(t.did))}</span></button>`),
      ...shops.map(c => `<button data-go="c:${esc(c.id)}"><b>${esc(c.name)}</b><span>Your shop · ${esc(placeName(c.region, c.town))}</span></button>`)].join('') || '<div class="empty">No town or shop matches.</div>';
    box.hidden = false;
  };
  inp.addEventListener('input', run); inp.addEventListener('focus', run);
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { const b = box.querySelector('button'); if (b) b.click(); } if (e.key === 'Escape') box.hidden = true; });
  document.addEventListener('click', e => { if (!e.target.closest('.search')) box.hidden = true; });
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-go]'); if (!b) return;
    const [k, id] = b.dataset.go.split(/:(.*)/s);
    box.hidden = true; inp.value = '';
    if (k === 'd') openDistrict(id); else if (k === 't') openTown(id); else focusClient(id);
  });
}

function refresh() { paint(); renderSide(); renderKpis(); }
export function renderMap() { if (!built) return; refresh(); }
