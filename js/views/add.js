// Add + tab: the sale form, the client list and the latest sales.

import { $, esc, money, plural, niceDate, relDate } from '../util.js';
import { S, saleTotal, clientSales, clientDebt, itemsText, lastVisit } from '../store.js';
import { placeName } from '../geo.js';
import { saleForm, payTag } from '../forms.js';

let ctl = null, filter = 'all', built = false;
export const addForm = () => ctl;

export function mountAdd() {
  if (built) return; built = true;
  const root = $('#t-add .body');
  root.innerHTML = `<div class="grid2">
    <div class="pane glow" id="addForm"></div>
    <div class="col">
      <div class="pane">
        <div class="row between"><h3>Clients</h3><div class="row"><button class="btn sm" data-act="export-clients">Excel</button><button class="btn sm pri" data-act="client-new">+ New client</button></div></div>
        <div class="row nowrap mt-s"><input id="cSearch" type="search" placeholder="Find a client, town or phone…" autocomplete="off"><div class="seg sm" id="cFilter"><button data-v="all" aria-pressed="true">All</button><button data-v="debt" aria-pressed="false">Owe me</button></div></div>
        <div id="cList" class="list scrolly mt-s"></div>
      </div>
      <div class="pane"><h3>Latest sales</h3><div id="recent" class="list"></div></div>
    </div></div>`;
  ctl = saleForm($('#addForm'), { channel: 'd2d' });
  $('#cSearch').oninput = renderClients;
  $('#cFilter').onclick = e => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.v; [...$('#cFilter').children].forEach(x => x.setAttribute('aria-pressed', x === b)); renderClients(); };
  $('#cList').addEventListener('click', e => { const b = e.target.closest('[data-pick]'); if (b) { ctl.setClient(b.dataset.pick); $('#addForm').scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
}
function renderClients() {
  const q = $('#cSearch').value.trim().toLowerCase();
  const list = S.clients.filter(c => (!q || (c.name + ' ' + placeName(c.region, c.town) + ' ' + (c.phone || '')).toLowerCase().includes(q)) && (filter !== 'debt' || clientDebt(c.id) > 0))
    .sort((a, b) => filter === 'debt' ? clientDebt(b.id) - clientDebt(a.id) : a.name.localeCompare(b.name));
  $('#cList').innerHTML = list.map(c => {
    const ss = clientSales(c.id), debt = clientDebt(c.id), v = lastVisit(c.id);
    return `<div class="crow"><div><b>${esc(c.name)}</b><span class="muted"> · ${esc(placeName(c.region, c.town))}</span>
      <div class="small">${plural(ss.length, 'sale')} · ${money(ss.reduce((a, s) => a + saleTotal(s), 0))}${debt > 0 ? ` · <b class="bad">owes ${money(debt)}</b>` : ''}${v ? ' · visited ' + relDate(v.date) : ''}</div></div>
      <div class="row nowrap"><button class="btn sm" data-pick="${esc(c.id)}">Choose</button><button class="btn sm ghost" data-act="client-view" data-id="${esc(c.id)}">History</button><button class="btn sm ghost" data-act="client-edit" data-id="${esc(c.id)}" aria-label="Edit ${esc(c.name)}">Edit</button><button class="btn sm ghost danger" data-act="client-del" data-id="${esc(c.id)}" aria-label="Delete ${esc(c.name)}">✕</button></div></div>`;
  }).join('') || `<div class="empty">${filter === 'debt' ? 'Nobody owes you money.' : 'No clients yet — tap “+ New client”.'}</div>`;
}
function renderRecent() {
  const list = S.sales.slice().sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt)).slice(0, 8);
  $('#recent').innerHTML = list.map(s => `<div class="crow"><div><b>${esc(s.clientName || '—')}</b> <span class="muted">· ${niceDate(s.date)} · ${s.channel === 'online' ? 'Online' : 'Door to door'}</span><div class="small">${esc(itemsText(s))}</div></div>
    <div class="row nowrap"><b>${money(saleTotal(s))}</b>${payTag(s)}<button class="btn sm ghost" data-act="sale-edit" data-id="${esc(s.id)}">Edit</button><button class="btn sm ghost danger" data-act="sale-del" data-id="${esc(s.id)}" aria-label="Delete sale">✕</button></div></div>`).join('') || '<div class="empty">Your sales will show here.</div>';
}
export function renderAdd() { if (!built) return; ctl.refresh(); renderClients(); renderRecent(); }
