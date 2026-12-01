// Stocks: what's left (sales are deducted automatically), stock value, alerts and the full list.

import { $, $$, esc, num, money, niceDate, daysAgo, plural } from '../util.js';
import { S, soldOf, stockLeft, lowAt } from '../store.js';
import { imgSrc } from '../ui.js';
import { hbars } from '../charts.js';
import { exportStock } from '../export.js';

const AGES = [['all', 'All stock', 0], ['1m', 'Bought 1+ month ago', 30], ['3m', '3+ months ago', 90], ['6m', '6+ months ago', 180]];
let age = 'all', q = '', built = false;

function rows() {
  const min = AGES.find(a => a[0] === age)[2];
  return S.stock.filter(st => (!min || daysAgo(st.bought) >= min) && (!q || [st.name, st.variant, st.supplier].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => (a.bought || '').localeCompare(b.bought || ''));
}
const title = () => 'Stock - ' + AGES.find(a => a[0] === age)[1];

function mount() {
  if (built) return; built = true;
  const el = $('#t-stocks .body');
  el.innerHTML = `<div class="kpis" id="stK"></div>
    <div class="grid2 mt"><div class="pane"><h3>What's left</h3><div id="stBars"></div></div><div class="pane"><h3>Needs attention</h3><div id="stAlerts"></div></div></div>
    <div class="pane mt"><div class="row between"><div class="chips" id="stAge"></div><input id="stQ" type="search" placeholder="Search stock…" class="w-search" aria-label="Search stock"></div>
      <div class="scroll mt-s"><table class="stack" id="stT"></table></div></div>`;
  $('#stAge').onclick = e => { const b = e.target.closest('.chip'); if (b) { age = b.dataset.v; renderStock(); } };
  $('#stQ').oninput = e => { q = e.target.value.trim().toLowerCase(); renderStock(); };
  $('#t-stocks [data-exp]').onclick = e => { const b = e.target.closest('[data-kind]'); if (b) exportStock(rows(), title(), b.dataset.kind); };
}

export function renderStock() {
  mount();
  const all = S.stock, byU = {}; let cost = 0, val = 0, earned = 0;
  for (const st of all) { const l = Math.max(0, stockLeft(st)); byU[st.unit || 'pcs'] = (byU[st.unit || 'pcs'] || 0) + l; cost += l * num(st.cost); val += l * num(st.price); }
  for (const s of S.sales) for (const i of s.items || []) if (i.stockId) earned += num(i.qty) * num(i.price);
  $('#stK').innerHTML = `<div class="kpi ac"><span>Left in stock</span><b>${Object.entries(byU).map(([u, n]) => `${n} <small>${esc(u)}</small>`).join(' · ') || '0'}</b></div>
    <div class="kpi"><span>Stock value at cost</span><b>${money(cost)}</b></div>
    <div class="kpi"><span>Value if all sold</span><b>${money(val)}</b></div>
    <div class="kpi"><span>Profit still in stock</span><b>${money(val - cost)}</b></div>
    <div class="kpi"><span>Sold from stock so far</span><b>${money(earned)}</b></div>`;
  const m = {}; for (const st of all) { const k = st.name; m[k] = m[k] || { v: 0, u: st.unit || 'pcs', t: 0 }; m[k].v += Math.max(0, stockLeft(st)); m[k].t += num(st.qty); }
  $('#stBars').innerHTML = hbars(Object.entries(m).map(([k, o]) => ({ label: k, value: o.v, text: `${o.v} of ${o.t} ${o.u}` })), 10, 'Add your first stock to see it here.');
  const low = all.filter(st => stockLeft(st) <= lowAt(st)), slow = all.filter(st => daysAgo(st.bought) >= 90 && stockLeft(st) > 0 && soldOf(st.id) < num(st.qty) * .5);
  const line = (st, txt, cls) => `<button class="rowlink" data-act="stock-view" data-id="${esc(st.id)}"><b>${esc(st.name)}${st.variant ? ' — ' + esc(st.variant) : ''}</b><span class="${cls}">${txt}</span></button>`;
  $('#stAlerts').innerHTML = (low.length ? `<p class="eyebrow">Running low</p>` + low.map(st => line(st, `${stockLeft(st)} ${esc(st.unit || 'pcs')} left`, 'bad')).join('') : '') +
    (slow.length ? `<p class="eyebrow mt-s">Bought 3+ months ago, selling slowly</p>` + slow.map(st => line(st, `${stockLeft(st)} left · ${daysAgo(st.bought)} days`, 'warn')).join('') : '') || '<div class="empty">All good — nothing low, nothing sitting too long.</div>';
  $('#stAge').innerHTML = AGES.map(([v, l]) => `<button class="chip" data-v="${v}" aria-pressed="${v === age}">${l}</button>`).join('');
  const r = rows();
  $('#stT').innerHTML = `<thead><tr><th></th><th>Product</th><th>Bought on</th><th class="n">Bought</th><th class="n">Sold</th><th class="n">Left</th><th class="n">Cost</th><th class="n">Price</th><th>Supplier</th><th></th></tr></thead><tbody>` +
    (r.map(st => { const l = stockLeft(st), pct = num(st.qty) ? Math.max(0, l) / num(st.qty) * 100 : 0; return `<tr><td class="ph">${imgSrc(st) ? `<img src="${esc(imgSrc(st))}" alt="" loading="lazy">` : '<i></i>'}</td>
      <td><button class="link" data-act="stock-view" data-id="${esc(st.id)}">${esc(st.name)}</button>${st.variant ? `<div class="small">${esc(st.variant)}</div>` : ''}</td>
      <td class="nw">${niceDate(st.bought)}<div class="small">${plural(daysAgo(st.bought), 'day')} ago</div></td>
      <td class="n">${num(st.qty)} ${esc(st.unit || 'pcs')}</td><td class="n">${soldOf(st.id)}</td>
      <td class="n"><b class="${l <= lowAt(st) ? 'bad' : ''}">${l}</b><span class="meter"><i style="width:${pct.toFixed(0)}%"></i></span></td>
      <td class="n">${money(st.cost)}</td><td class="n">${money(st.price)}</td><td>${esc(st.supplier)}</td>
      <td class="act"><button class="btn sm ghost" data-act="stock-edit" data-id="${esc(st.id)}">Edit</button><button class="btn sm ghost danger" data-act="stock-del" data-id="${esc(st.id)}" aria-label="Delete ${esc(st.name)}">✕</button></td></tr>`; }).join('')
      || `<tr><td colspan="10" class="empty">${all.length ? 'No stock matches.' : 'No stock yet — tap “+ Add stock”.'}</td></tr>`) + '</tbody>';
}
