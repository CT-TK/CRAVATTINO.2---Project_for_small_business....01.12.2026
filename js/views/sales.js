// Sales D2D and Sales Online dashboards: filters, headline numbers with change vs the
// previous period, sales over time, best sellers, regions, deliveries and the full table.

import { $, $$, esc, money, plural, today, addDays, niceDate, shortDate, daysBetween } from '../util.js';
import { S, saleTotal, salePaid, saleDebt, saleUnits, itemsText, needsDelivery } from '../store.js';
import { regionName, townName, placeName } from '../geo.js';
import { regionOpts, payTag } from '../forms.js';
import { hbars, timeChart } from '../charts.js';
import { exportSales } from '../export.js';

export const RANGES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', '1 week'], ['month', '1 month'], ['3m', '3 months'], ['all', 'All time']];
const F = { d2d: { r: 'week', reg: '', q: '', by: 'region' }, online: { r: 'week', reg: '', q: '', by: 'region' } };
const built = {};

/** [from, to] for a range key, plus the same-length period before it. */
function span(r) {
  const t = today();
  const m = { today: [t, t], yesterday: [addDays(t, -1), addDays(t, -1)], week: [addDays(t, -6), t], month: [addDays(t, -29), t], '3m': [addDays(t, -89), t] }[r];
  if (!m) return { from: '', to: t, prev: null };
  const n = daysBetween(m[0], m[1]) + 1;
  return { from: m[0], to: m[1], prev: [addDays(m[0], -n), addDays(m[0], -1)] };
}
const ofChannel = ch => S.sales.filter(s => (s.channel || 'd2d') === ch);
function filtered(ch, range) {
  const st = F[ch], { from, to } = range || span(st.r);
  return ofChannel(ch).filter(s => (!from || s.date >= from) && s.date <= to && (!st.reg || s.region === st.reg) &&
    (!st.q || [s.clientName, itemsText(s), s.note, townName(s.town)].join(' ').toLowerCase().includes(st.q)))
    .sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
}
function buckets(ch) {
  const st = F[ch], { from, to } = span(st.r), list = filtered(ch, { from: '', to: today() });
  const out = [], add = (a, b, label, short) => { const xs = list.filter(s => s.date >= a && s.date <= b); out.push({ label, short, value: xs.reduce((x, s) => x + saleTotal(s), 0), count: xs.length }); };
  if (st.r === 'all') {
    const first = list.length ? list[list.length - 1].date : today();
    let d = new Date(first.slice(0, 7) + '-01T12:00'); const end = new Date(today() + 'T12:00'); let guard = 0;
    while (d <= end && guard++ < 36) { const a = d.toISOString().slice(0, 10), n = new Date(d); n.setMonth(n.getMonth() + 1); const b = addDays(n.toISOString().slice(0, 10), -1); add(a, b, d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }), d.toLocaleDateString('en-GB', { month: 'short' })); d = n; }
    return out.slice(-24);
  }
  if (st.r === '3m') { for (let i = 12; i >= 0; i--) { const b = addDays(to, -7 * i), a = addDays(b, -6); add(a, b, `Week of ${niceDate(a)}`, shortDate(a)); } return out; }
  const a0 = st.r === 'month' ? from : addDays(to, -6);
  for (let d = a0; d <= to; d = addDays(d, 1)) add(d, d, new Date(d + 'T12:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' }), st.r === 'month' ? shortDate(d) : new Date(d + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short' }));
  return out;
}
const delta = (now, before) => {
  if (before == null) return '';
  if (!before) return now ? '<em class="up">new</em>' : '';
  const p = Math.round((now - before) / before * 100);
  return `<em class="${p >= 0 ? 'up' : 'down'}">${p >= 0 ? '▲' : '▼'} ${Math.abs(p)}%</em>`;
};

function mount(ch) {
  if (built[ch]) return; built[ch] = true;
  const el = $('#t-' + ch + ' .body'), st = F[ch];
  el.innerHTML = `<div class="filters pane">
      <div class="chips" data-rng>${RANGES.map(([v, l]) => `<button class="chip" data-v="${v}">${l}</button>`).join('')}</div>
      <div class="row nowrap grow"><select data-reg aria-label="Region"></select><input data-q type="search" placeholder="Client, product, town…" aria-label="Search"></div>
    </div>
    ${ch === 'online' ? '<div class="pane glow mt" data-delivbox><div class="row between"><h3>Orders that need delivery</h3><span class="tag warn" data-dcount></span></div><div class="list" data-deliv></div></div>' : ''}
    <div class="kpis mt" data-k></div>
    <div class="pane mt"><div class="row between"><h3>Sales over time</h3><span class="muted small" data-tlabel></span></div><div class="fig" data-chart></div></div>
    <div class="grid2 mt"><div class="pane"><h3>What sold the most</h3><div data-top></div></div>
      <div class="pane"><div class="row between"><h3>Which region bought</h3><div class="seg sm" data-by><button data-v="region" aria-pressed="true">Districts</button><button data-v="town" aria-pressed="false">Towns</button></div></div><div data-regs></div></div></div>
    <div class="pane mt"><div class="row between"><h3>All sales in this period</h3><div class="row"><button class="btn sm" data-x="xlsx">Excel</button><button class="btn sm" data-x="pdf">PDF</button></div></div><div class="scroll"><table class="stack" data-tbl></table></div></div>`;
  $('[data-rng]', el).onclick = e => { const b = e.target.closest('.chip'); if (b) { st.r = b.dataset.v; renderSales(ch); } };
  $('[data-reg]', el).onchange = e => { st.reg = e.target.value; renderSales(ch); };
  $('[data-q]', el).oninput = e => { st.q = e.target.value.trim().toLowerCase(); renderSales(ch); };
  $('[data-by]', el).onclick = e => { const b = e.target.closest('button'); if (!b) return; st.by = b.dataset.v; $$('[data-by] button', el).forEach(x => x.setAttribute('aria-pressed', x === b)); renderSales(ch); };
  const title = () => `${ch === 'd2d' ? 'Sales D2D' : 'Sales online'} - ${RANGES.find(r => r[0] === st.r)[1]}${st.reg ? ' - ' + regionName(st.reg) : ''}`;
  $$('[data-x]', el).forEach(b => b.onclick = () => exportSales(filtered(ch), title(), b.dataset.x));
  $('#t-' + ch + ' [data-exp]').onclick = e => { const b = e.target.closest('[data-kind]'); if (b) exportSales(filtered(ch), title(), b.dataset.kind); };
}

export function renderSales(ch) {
  mount(ch);
  const el = $('#t-' + ch + ' .body'), st = F[ch], sp = span(st.r), list = filtered(ch);
  const prev = sp.prev ? filtered(ch, { from: sp.prev[0], to: sp.prev[1] }) : null;
  $$('[data-rng] .chip', el).forEach(b => b.setAttribute('aria-pressed', b.dataset.v === st.r));
  $('[data-reg]', el).innerHTML = regionOpts(st.reg, 'All regions');
  const tot = list.reduce((a, s) => a + saleTotal(s), 0), paid = list.reduce((a, s) => a + salePaid(s), 0), units = list.reduce((a, s) => a + saleUnits(s), 0);
  const ptot = prev && prev.reduce((a, s) => a + saleTotal(s), 0), pun = prev && prev.reduce((a, s) => a + saleUnits(s), 0);
  const avg = list.length ? tot / list.length : 0, pavg = prev && prev.length ? ptot / prev.length : (prev ? 0 : null);
  const rl = RANGES.find(r => r[0] === st.r)[1].toLowerCase();
  $('#t-' + ch + ' [data-sub]').textContent = `${plural(list.length, 'sale')} · ${rl}${st.reg ? ' · ' + regionName(st.reg) : ''}${sp.from ? ` · ${shortDate(sp.from)}${sp.from !== sp.to ? ' – ' + shortDate(sp.to) : ''}` : ''}`;
  $('[data-k]', el).innerHTML = `<div class="kpi ac"><span>Total sales</span><b>${money(tot)}</b>${delta(tot, ptot)}</div>
    <div class="kpi"><span>Collected</span><b>${money(paid)}</b></div>
    <div class="kpi"><span>Still in debt</span><b class="${tot - paid > 0 ? 'bad' : ''}">${money(tot - paid)}</b></div>
    <div class="kpi"><span>Items sold</span><b>${units}</b>${delta(units, pun)}</div>
    <div class="kpi"><span>Average sale</span><b>${money(avg)}</b>${delta(avg, pavg)}</div>`;
  $('[data-tlabel]', el).textContent = st.r === 'all' ? 'by month' : st.r === '3m' ? 'by week' : st.r === 'month' ? 'by day' : 'last 7 days';
  timeChart($('[data-chart]', el), buckets(ch));
  const byP = {}; for (const s of list) for (const i of s.items || []) { const k = i.name || 'Product'; byP[k] = byP[k] || { q: 0, v: 0, u: i.unit }; byP[k].q += +i.qty || 0; byP[k].v += (+i.qty || 0) * (+i.price || 0); }
  $('[data-top]', el).innerHTML = hbars(Object.entries(byP).map(([k, o]) => ({ label: k, value: o.q, text: `${o.q} ${o.u && o.u !== 'pcs' ? o.u : 'sold'} · ${money(o.v)}` })));
  const byR = {}; for (const s of list) { const k = st.by === 'town' ? (s.town ? placeName(s.region, s.town) : regionName(s.region) + ' (no town)') : regionName(s.region); byR[k] = byR[k] || { v: 0, n: 0 }; byR[k].v += saleTotal(s); byR[k].n++; }
  $('[data-regs]', el).innerHTML = hbars(Object.entries(byR).map(([k, o]) => ({ label: k, value: o.v, text: `${money(o.v)} · ${plural(o.n, 'sale')}` })));
  $('[data-tbl]', el).innerHTML = `<thead><tr><th>Date</th><th>Client</th><th>Place</th><th>Products</th><th class="n">Total</th><th>Payment</th>${ch === 'online' ? '<th>Delivery</th>' : ''}<th></th></tr></thead><tbody>` +
    (list.map(s => `<tr><td class="nw">${niceDate(s.date)}</td><td><button class="link" data-act="client-view" data-id="${esc(s.clientId)}">${esc(s.clientName)}</button></td><td>${esc(placeName(s.region, s.town))}</td><td>${esc(itemsText(s))}${s.note ? `<div class="small">${esc(s.note)}</div>` : ''}</td><td class="n">${money(saleTotal(s))}</td><td>${payTag(s)}</td>${ch === 'online' ? `<td>${needsDelivery(s) ? '<span class="tag warn">To deliver</span>' : '<span class="tag good">Done</span>'}</td>` : ''}<td class="act">${saleDebt(s) > 0 ? `<button class="btn sm" data-act="sale-paid" data-id="${esc(s.id)}">Paid</button>` : ''}<button class="btn sm ghost" data-act="sale-edit" data-id="${esc(s.id)}">Edit</button><button class="btn sm ghost danger" data-act="sale-del" data-id="${esc(s.id)}" aria-label="Delete sale">✕</button></td></tr>`).join('')
      || `<tr><td colspan="8" class="empty">No ${ch === 'd2d' ? 'door-to-door' : 'online'} sales ${rl === 'all time' ? 'yet' : 'in this period'}.</td></tr>`) + '</tbody>';
  if (ch === 'online') {
    const pend = S.sales.filter(needsDelivery).sort((a, b) => a.date.localeCompare(b.date));
    $('[data-dcount]', el).textContent = pend.length ? plural(pend.length, 'order') : 'All delivered';
    $('[data-deliv]', el).innerHTML = pend.map(s => `<div class="crow"><div><b>${esc(s.clientName)}</b> <span class="muted">· ${esc(placeName(s.region, s.town))} · ordered ${niceDate(s.date)}</span><div class="small">${esc(itemsText(s))}${s.delivery.address ? ' · 📍 ' + esc(s.delivery.address) : ''}</div></div>
      <div class="row nowrap"><b>${money(saleTotal(s))}</b>${payTag(s)}<button class="btn sm yes" data-act="deliv" data-id="${esc(s.id)}">✓ Delivered</button><button class="btn sm ghost" data-act="sale-edit" data-id="${esc(s.id)}">Edit</button></div></div>`).join('') || '<div class="empty">Nothing waiting — every order is delivered.</div>';
  }
}
