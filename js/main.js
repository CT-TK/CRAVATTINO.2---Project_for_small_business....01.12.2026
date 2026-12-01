// Cravattino — entry point. Loads the map data, starts storage, routes between tabs,
// and handles every button that carries data-act="…" in one place.

import { $, $$, money, today } from './util.js';
import { S, init, onChange, put, del, byId, saleTotal, saleDebt, withPayment } from './store.js';
import { loadGeo } from './geo.js';
import { initModal, ask, toast, modalOpen, dropAsset } from './ui.js';
import { clientModal, clientView, saleModal, collectModal, stockModal, stockView, ideaModal, modalSale } from './forms.js';
import { mountMap, renderMap, focusClient, startPin, mapPlace } from './views/map.js';
import { mountAdd, renderAdd, addForm } from './views/add.js';
import { renderSales } from './views/sales.js';
import { renderStock } from './views/stock.js';
import { renderIdeas, ideaView } from './views/ideas.js';
import { exportSales, exportClients } from './export.js';
import { unlockScreen, securityModal, lockNow } from './lock.js';
import { syncModal, startSync } from './sync.js';

const TABS = ['map', 'add', 'd2d', 'online', 'stocks', 'ideas'];
let TAB = 'map', ready = false;

function go(t) {
  if (!TABS.includes(t)) t = 'map';
  TAB = t;
  document.body.dataset.tab = t;
  $$('#nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.t === t));
  $$('main > section').forEach(s => s.hidden = s.id !== 't-' + t);
  if (location.hash.slice(1) !== t) history.replaceState(null, '', '#' + t);
  render();
}
function render() {
  if (!ready) return;
  try {
    if (TAB === 'map') renderMap();
    else if (TAB === 'add') { mountAdd(); renderAdd(); }
    else if (TAB === 'd2d' || TAB === 'online') renderSales(TAB);
    else if (TAB === 'stocks') renderStock();
    else if (TAB === 'ideas') renderIdeas();
    const owed = S.sales.reduce((a, s) => a + saleDebt(s), 0);
    $('#navDebt').textContent = owed > 0 ? money(owed) : '';
  } catch (e) { console.error(e); }
}

/* one handler for every action button in the app */
const actions = {
  'tab': id => go(id),
  'focus': id => { go('map'); focusClient(id); },
  'client-new': () => { const p = TAB === 'map' ? mapPlace() : {}; clientModal(p, o => { if (TAB === 'add' && addForm()) addForm().setClient(o.id); if (TAB === 'map' && o.lat == null) startPin(o.id); }); },
  'client-edit': id => clientModal(byId('clients', id)),
  'client-view': id => clientView(id),
  'client-del': async id => {
    const c = byId('clients', id); if (!c) return;
    if (!await ask(`Delete ${c.name}? Their past sales stay in your reports.`)) return;
    await del('clients', id);
    for (const v of S.visits.filter(v => v.clientId === id)) await del('visits', v.id);
    toast(c.name + ' deleted');
  },
  'pin': id => { go('map'); startPin(id); },
  'visit': async id => { await put('visits', { clientId: id, date: today(), bought: null }); toast('Visit logged — did he buy anything?'); },
  'visit-yes': id => { const v = byId('visits', id); if (v) saleModal({ clientId: v.clientId, channel: 'd2d' }, async sale => { await put('visits', { ...v, bought: true, saleId: sale.id }); }); },
  'visit-no': async id => { const v = byId('visits', id); if (v) { await put('visits', { ...v, bought: false }); toast('Noted — no sale this time'); } },
  'sale-new': id => saleModal({ clientId: id || '', channel: TAB === 'online' ? 'online' : 'd2d' }),
  'sale-edit': id => { const s = byId('sales', id); if (s) saleModal(s); },
  'sale-del': async id => { const s = byId('sales', id); if (s && await ask(`Delete this ${money(saleTotal(s))} sale to ${s.clientName}? Its items go back into stock.`)) { await del('sales', id); toast('Sale deleted'); } },
  'sale-paid': async id => { const s = byId('sales', id); if (s) { const d = saleDebt(s); await put('sales', withPayment(s, d)); toast(`${s.clientName} paid ${money(d)}`, 'good'); } },
  'deliv': async id => { const s = byId('sales', id); if (s) { await put('sales', { ...s, delivery: { ...(s.delivery || {}), needed: true, status: 'delivered', deliveredOn: today() } }); toast('Marked as delivered', 'good'); } },
  'collect': id => collectModal(id),
  'stock-new': () => stockModal(),
  'stock-edit': id => stockModal(byId('stock', id)),
  'stock-view': id => stockView(id),
  'stock-del': async id => { const st = byId('stock', id); if (st && await ask(`Delete ${st.name} from stock? Past sales keep their record.`)) { dropAsset(st); await del('stock', id); toast('Removed from stock'); } },
  'idea-new': () => ideaModal(),
  'idea-edit': id => ideaModal(byId('ideas', id)),
  'idea-view': id => ideaView(id),
  'idea-stock': async id => { const i = byId('ideas', id); if (!i) return; await put('ideas', { ...i, status: 'order' }); stockModal({ name: i.title || '', note: i.note || '', price: i.price || '' }); },
  'idea-del': async id => { const i = byId('ideas', id); if (i && await ask(`Delete this idea${i.title ? ' (' + i.title + ')' : ''}?`)) { dropAsset(i); await del('ideas', id); toast('Idea deleted'); } },
  'security': () => securityModal(),
  'sync': () => syncModal(),
  'lock': () => lockNow(),
  'export-clients': () => exportClients('xlsx'),
  'export-client': (id, b) => { const c = byId('clients', id); if (c) exportSales(S.sales.filter(s => s.clientId === id).sort((a, x) => x.date.localeCompare(a.date)), c.name + ' history', b.dataset.kind); },
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const fn = actions[b.dataset.act]; if (!fn) return;
  e.preventDefault();
  try { await fn(b.dataset.id, b); } catch (err) { console.error(err); toast('Something went wrong — check your connection and try again', 'bad'); }
});

/* ---------- start ---------- */
(async function start() {
  initModal();
  $('#nav').onclick = e => { const b = e.target.closest('button'); if (b) go(b.dataset.t); };
  addEventListener('hashchange', () => go(location.hash.slice(1)));
  const status = $('#sync');
  const say = (t, cls = '') => { status.textContent = t; status.className = cls; };
  try { await loadGeo(); } catch (_) { say('Map data could not load', 'bad'); }
  mountMap();
  ready = true;
  go(location.hash.slice(1) || 'map');
  let pending = false;
  onChange(col => {
    if (col === '!storage') { toast('This browser is out of storage space — download a backup and remove old pictures', 'bad'); return; }
    if (pending) return; pending = true;
    requestAnimationFrame(() => {
      pending = false; render();
      if (modalOpen && modalSale) modalSale.refresh();
    });
  });
  await init(st => {
    if (st === 'local') { const enc = !!localStorage.getItem('cravattino.v2.enc'); say(enc ? 'Encrypted on this device' : 'Saved on this device — no passcode', enc ? 'ok' : 'warn'); $('#lockBtn').hidden = !enc; }
    else if (st === 'ok') say('All changes saved', 'ok');
    else if (st === 'slow') say('Can’t reach your data yet…', 'warn');
    else say('Sync problem — reopen the page', 'bad');
  }, unlockScreen);
  startSync();
  // offline copy of the app (GitHub Pages / any https host); not available inside claude.ai
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost') && !window.claude) {
    navigator.serviceWorker.register('sw.js').catch(() => { });
  }
})();
