// Every add / edit form in the app: clients (shops), sales, stock, ideas, and collecting debts.

import { $, $$, esc, num, money, today, niceDate, safeUrl, plural } from './util.js';
import { S, put, byId, saleTotal, salePaid, saleDebt, payState, itemsText, stockLeft, soldOf, clientSales, withPayment } from './store.js';
import { districts, regionName, townIndex, coordsFromLink, locate, placeName } from './geo.js';
import { openModal, closeModal, setOnClose, toast, picker, storeImage, imgSrc } from './ui.js';

/* ---------- shared bits ---------- */
export const regionOpts = (sel, first = 'Choose region…') => `<option value="">${first}</option>` +
  districts().slice().sort((a, b) => a.name.localeCompare(b.name)).map(d => `<option value="${d.id}"${d.id === sel ? ' selected' : ''}>${esc(d.name)}</option>`).join('');
export const townOpts = (did, sel) => `<option value="">${did ? 'Whole district / not sure' : 'Choose a region first'}</option>` +
  townIndex(did).slice().sort((a, b) => a.name.localeCompare(b.name)).map(t => `<option value="${esc(t.id)}"${t.id === sel ? ' selected' : ''}>${esc(t.name)}</option>`).join('');
export const payTag = s => { const st = payState(s); return st === 'paid' ? '<span class="tag good">Paid</span>' : st === 'debt' ? '<span class="tag bad">Debt</span>' : `<span class="tag warn">Owes ${money(saleDebt(s))}</span>`; };
const seg = (name, opts, val) => `<div class="seg" data-seg="${name}" role="group">${opts.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${v === val}">${l}</button>`).join('')}</div>`;
function wireSeg(root, name, onPick) {
  const el = $(`[data-seg="${name}"]`, root);
  el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; $$('button', el).forEach(x => x.setAttribute('aria-pressed', x === b)); onPick(b.dataset.v); });
}
const segVal = (root, name) => { const b = $(`[data-seg="${name}"] [aria-pressed=true]`, root); return b ? b.dataset.v : ''; };

/* ---------- clients / shops ---------- */
export function clientModal(c = {}, after) {
  const isNew = !c.id;
  const b = openModal(isNew ? 'New shop / client' : 'Edit ' + (c.name || 'client'), `<form class="form" id="cf" autocomplete="off">
    <label class="full"><span>Shop or client name *</span><input name="name" required value="${esc(c.name)}" placeholder="e.g. Mansour Fashion"></label>
    <label><span>Contact person</span><input name="contact" value="${esc(c.contact)}"></label>
    <label><span>Phone</span><input name="phone" inputmode="tel" value="${esc(c.phone)}"></label>
    <label><span>District *</span><select name="region" required>${regionOpts(c.region)}</select></label>
    <label><span>Town</span><select name="town">${townOpts(c.region, c.town)}</select></label>
    <label class="full"><span>Street / landmark</span><input name="address" value="${esc(c.address)}" placeholder="Main road, next to the pharmacy"></label>
    <label class="full"><span>Google Maps link</span><input name="maps" value="${esc(c.maps)}" placeholder="Paste the shop's link from Google Maps"></label>
    <p class="small full" data-pinnote>${c.lat != null ? `📍 Pinned on the map (${(+c.lat).toFixed(4)}, ${(+c.lng).toFixed(4)})` : 'Tip: a full Google Maps link puts the shop on the map by itself. You can also use “Pin” on the shop card.'}</p>
    <label><span>Type</span><select name="kind">${[['shop', 'Shop (door to door)'], ['person', 'Online customer'], ['both', 'Both']].map(([v, l]) => `<option value="${v}"${(c.kind || 'shop') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    <label><span>Best day to visit</span><input name="bestDay" value="${esc(c.bestDay)}" placeholder="e.g. Tuesday morning"></label>
    <label class="full"><span>Notes</span><textarea name="notes" placeholder="What he likes, sizes he asks for…">${esc(c.notes)}</textarea></label>
    <div class="row full"><button class="btn pri">${isNew ? 'Add shop' : 'Save changes'}</button><button type="button" class="btn" data-x>Cancel</button></div></form>`);
  const f = $('#cf', b);
  let coords = c.lat != null ? { lat: c.lat, lng: c.lng } : null;
  f.region.onchange = () => { f.town.innerHTML = townOpts(f.region.value, ''); };
  f.maps.addEventListener('input', async () => {
    const p = coordsFromLink(f.maps.value.trim());
    if (!p) return;
    coords = p;
    const loc = await locate(p.lat, p.lng);
    if (loc.region) { f.region.value = loc.region; f.town.innerHTML = townOpts(loc.region, loc.town); }
    $('[data-pinnote]', f).textContent = `📍 Found on the map: ${placeName(loc.region, loc.town)}`;
  });
  $('[data-x]', f).onclick = () => closeModal();
  f.onsubmit = async e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f)); v.name = v.name.trim();
    if (!v.name || !v.region) return toast('Name and district are needed', 'bad');
    if (v.maps && !safeUrl(v.maps)) return toast('The map link must start with https://', 'bad');
    const o = { ...c, ...v };
    if (coords) { o.lat = coords.lat; o.lng = coords.lng; }
    const btn = $('button.pri', f); btn.disabled = true;
    try {
      const saved = await put('clients', o);
      if (!isNew) for (const s of clientSales(saved.id)) if (s.clientName !== saved.name) await put('sales', { ...s, clientName: saved.name });
      closeModal(); toast(isNew ? 'Shop added' : 'Saved'); after && after(saved);
    } catch (_) { btn.disabled = false; toast('Could not save — check your connection', 'bad'); }
  };
}

export function clientView(id) {
  const c = byId('clients', id); if (!c) return;
  const sales = clientSales(id).sort((a, b) => b.date.localeCompare(a.date));
  const tot = sales.reduce((a, s) => a + saleTotal(s), 0), debt = sales.reduce((a, s) => a + saleDebt(s), 0);
  const visits = S.visits.filter(v => v.clientId === id).sort((a, b) => b.date.localeCompare(a.date));
  const bought = visits.filter(v => v.bought === true).length;
  openModal(c.name, `<p class="muted">${esc(placeName(c.region, c.town))}${c.phone ? ' · ' + esc(c.phone) : ''}${c.contact ? ' · ' + esc(c.contact) : ''}${c.bestDay ? ' · best: ' + esc(c.bestDay) : ''}</p>
    ${c.notes ? `<p class="small">${esc(c.notes)}</p>` : ''}
    <div class="kpis mt"><div class="kpi ac"><b>${money(tot)}</b><span>Bought in total</span></div><div class="kpi"><b class="${debt > 0 ? 'bad' : ''}">${money(debt)}</b><span>Still owes</span></div><div class="kpi"><b>${visits.length}</b><span>Visits · ${bought} with a sale</span></div></div>
    <div class="row"><button class="btn pri" data-act="sale-new" data-id="${esc(c.id)}">+ Sale</button>${debt > 0 ? `<button class="btn" data-act="collect" data-id="${esc(c.id)}">Collect payment</button>` : ''}<button class="btn" data-act="export-client" data-kind="xlsx" data-id="${esc(c.id)}">Excel</button><button class="btn" data-act="export-client" data-kind="pdf" data-id="${esc(c.id)}">PDF</button><button class="btn ghost" data-act="client-edit" data-id="${esc(c.id)}">Edit shop</button></div>
    <h3 class="mt">What he bought</h3>
    <div class="scroll"><table class="stack"><thead><tr><th>Date</th><th>Products</th><th class="n">Total</th><th>Payment</th><th></th></tr></thead><tbody>${sales.map(s => `<tr><td>${niceDate(s.date)}</td><td>${esc(itemsText(s))}${s.note ? `<div class="small">${esc(s.note)}</div>` : ''}</td><td class="n">${money(saleTotal(s))}</td><td>${payTag(s)}</td><td class="act"><button class="btn sm ghost" data-act="sale-edit" data-id="${esc(s.id)}">Edit</button></td></tr>`).join('') || '<tr><td colspan="5" class="empty">No sales yet.</td></tr>'}</tbody></table></div>
    ${visits.length ? `<h3 class="mt">Visits</h3><div class="chips">${visits.slice(0, 24).map(v => `<span class="tag ${v.bought === true ? 'good' : v.bought === false ? '' : 'warn'}">${niceDate(v.date)}${v.bought === true ? ' · bought' : v.bought === false ? ' · no sale' : ''}</span>`).join('')}</div>` : ''}`, { wide: true });
}

/* ---------- sales ---------- */
const blankItem = () => ({ stockId: '', name: '', qty: 1, price: '', unit: 'pcs' });
function stockOpts(sel) {
  return '<option value="">Choose product…</option>' + S.stock.slice().sort((a, b) => a.name.localeCompare(b.name)).map(st => {
    const l = stockLeft(st);
    return `<option value="${esc(st.id)}"${st.id === sel ? ' selected' : ''}>${esc(st.name)}${st.variant ? ' — ' + esc(st.variant) : ''} · ${l} ${esc(st.unit || 'pcs')} left</option>`;
  }).join('') + `<option value="__other"${sel === '__other' ? ' selected' : ''}>Other (not in stock)…</option>`;
}
const clientOpts = sel => '<option value="">Select from your clients…</option>' + S.clients.slice().sort((a, b) => a.name.localeCompare(b.name)).map(c => `<option value="${esc(c.id)}"${c.id === sel ? ' selected' : ''}>${esc(c.name)} — ${esc(placeName(c.region, c.town))}</option>`).join('');

/**
 * The sale form. Renders into `host`; `done(saved)` is called after saving when the form
 * lives in a pop-up. Returns { refresh, setClient } so live data can update the dropdowns
 * without wiping what has been typed.
 */
export function saleForm(host, s0 = {}, done) {
  const s = { channel: 'd2d', date: today(), items: [], discount: 0, ...JSON.parse(JSON.stringify(s0)) };
  if (!s.items.length) s.items = [blankItem()];
  s.items.forEach(i => { if (!i.stockId && i.name) i.stockId = '__other'; });
  const isNew = !s.id, pay = s.id ? payState(s) : 'paid';
  host.innerHTML = `<form class="form" autocomplete="off">
    <div class="full row between">${seg('ch', [['d2d', 'Door to door'], ['online', 'Online']], s.channel)}<label class="w-date"><span>Date</span><input type="date" name="date" value="${esc(s.date)}"></label></div>
    <label class="full"><span>👤 Choose client</span><div class="row nowrap"><select name="client">${clientOpts(s.clientId)}</select><button type="button" class="btn" data-newc>+ New</button></div></label>
    <label><span>District</span><select name="region">${regionOpts(s.region)}</select></label>
    <label><span>Town</span><select name="town">${townOpts(s.region, s.town)}</select></label>
    <div class="full"><div class="items" data-items></div><button type="button" class="btn sm mt-s" data-additem>+ Add another product</button></div>
    <label><span>Discount ($)</span><input type="number" step="0.01" min="0" name="discount" value="${esc(s.discount || '')}"></label>
    <div class="totalbox"><span>Total</span><b data-total></b></div>
    <div class="full"><span class="lbl">Payment</span>${seg('pay', [['paid', 'Paid'], ['debt', 'Debt'], ['part', 'Paid part']], pay)}</div>
    <label data-partl><span>Amount paid ($)</span><input type="number" step="0.01" min="0" name="paid" value="${esc(pay === 'part' ? s.paid : '')}"></label>
    <div class="full form sub" data-del>
      <label><span>Needs delivery?</span><select name="dneed"><option value="1">Yes — to deliver</option><option value="0">No — picked up</option></select></label>
      <label><span>Delivery status</span><select name="dstat"><option value="pending">Waiting for delivery</option><option value="delivered">Delivered</option></select></label>
      <label class="full"><span>Delivery address</span><input name="daddr" value="${esc(s.delivery && s.delivery.address)}"></label>
    </div>
    <label class="full"><span>Note</span><textarea name="note" placeholder="e.g. He asked for belts next time">${esc(s.note)}</textarea></label>
    <div class="full row"><button class="btn pri big">${isNew ? 'ADD SALE' : 'SAVE CHANGES'}</button>${done ? '<button type="button" class="btn" data-x>Cancel</button>' : ''}</div>
  </form>`;
  const f = $('form', host);
  const upd = () => {
    const ch = segVal(f, 'ch'), p = segVal(f, 'pay');
    $('[data-partl]', f).hidden = p !== 'part';
    $('[data-del]', f).hidden = ch !== 'online';
    const t = s.items.reduce((a, i) => a + num(i.qty) * num(i.price), 0) - num(f.discount.value);
    $('[data-total]', f).textContent = money(Math.max(0, t));
    $$('[data-lt]', f).forEach((el, k) => el.textContent = money(num(s.items[k].qty) * num(s.items[k].price)));
  };
  const draw = () => {
    $('[data-items]', f).innerHTML = s.items.map((it, k) => `<div class="item" data-k="${k}">
      <label class="p"><span>Product</span><select data-f="stockId">${stockOpts(it.stockId)}</select>${it.stockId === '__other' ? `<input data-f="name" placeholder="Product name" value="${esc(it.name)}" class="mt-s">` : ''}</label>
      <label><span>Qty${it.unit && it.unit !== 'pcs' ? ` (${esc(it.unit)})` : ''}</span><input type="number" min="0" step="1" data-f="qty" value="${esc(it.qty)}"></label>
      <label><span>Price each</span><input type="number" min="0" step="0.01" data-f="price" value="${esc(it.price)}"></label>
      <div class="lt" data-lt></div>
      <button type="button" class="btn sm ghost danger" data-rm aria-label="Remove product">✕</button></div>`).join('');
    upd();
  };
  const items = $('[data-items]', f);
  items.addEventListener('input', e => {
    const row = e.target.closest('.item'); if (!row) return;
    const it = s.items[+row.dataset.k], fl = e.target.dataset.f;
    if (fl === 'stockId') {
      const v = e.target.value;
      if (v === '__other') { it.stockId = '__other'; it.name = ''; it.unit = 'pcs'; draw(); const n = $(`.item[data-k="${row.dataset.k}"] [data-f=name]`, f); n && n.focus(); return; }
      const st = byId('stock', v); it.stockId = v;
      if (st) { it.name = st.name + (st.variant ? ' — ' + st.variant : ''); it.unit = st.unit || 'pcs'; if (!num(it.price)) it.price = st.price || ''; }
      draw(); return;
    }
    it[fl] = e.target.value; upd();
  });
  items.addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (!b) return; s.items.splice(+b.closest('.item').dataset.k, 1); if (!s.items.length) s.items.push(blankItem()); draw(); });
  $('[data-additem]', f).onclick = () => { s.items.push(blankItem()); draw(); };
  wireSeg(f, 'ch', upd); wireSeg(f, 'pay', upd);
  f.discount.oninput = upd;
  f.region.onchange = () => { f.town.innerHTML = townOpts(f.region.value, ''); };
  const pickClient = () => {
    const c = byId('clients', f.client.value); if (!c) return;
    if (c.region) { f.region.value = c.region; f.town.innerHTML = townOpts(c.region, c.town); }
    if (c.address && !f.daddr.value) f.daddr.value = c.address;
    if (c.kind === 'person' && isNew && !s0.channel) $(`[data-seg=ch] [data-v=online]`, f).click();
  };
  f.client.onchange = pickClient;
  $('[data-newc]', f).onclick = () => {
    const keep = { ...s, channel: segVal(f, 'ch') };
    if (done) { closeModal(true); clientModal({ region: f.region.value }, o => saleModal({ ...keep, clientId: o.id, region: o.region, town: o.town }, done.after)); }
    else clientModal({ region: f.region.value }, o => { f.client.innerHTML = clientOpts(o.id); pickClient(); });
  };
  const x = $('[data-x]', f); if (x) x.onclick = () => closeModal();
  if (s.delivery) { f.dneed.value = s.delivery.needed === false ? '0' : '1'; f.dstat.value = s.delivery.status || 'pending'; }
  if (s.clientId && !s.region) pickClient();
  draw();
  f.onsubmit = async e => {
    e.preventDefault();
    const c = byId('clients', f.client.value); if (!c) return toast('Choose a client first', 'bad');
    const its = s.items.filter(i => (i.stockId && i.stockId !== '__other') || (i.name || '').trim()).filter(i => num(i.qty) > 0)
      .map(i => ({ stockId: i.stockId && i.stockId !== '__other' ? i.stockId : '', name: (i.name || '').trim() || 'Product', qty: num(i.qty), price: num(i.price), unit: i.unit || 'pcs' }));
    if (!its.length) return toast('Add at least one product with a quantity', 'bad');
    for (const i of its) {
      if (!i.stockId) continue;
      const st = byId('stock', i.stockId), prev = (s0.items || []).filter(p => p.stockId === i.stockId).reduce((a, p) => a + num(p.qty), 0);
      if (st && stockLeft(st) + prev < i.qty) toast(`Only ${stockLeft(st) + prev} ${st.unit || 'pcs'} of ${st.name} were in stock — stock now shows below zero`, 'warn');
    }
    const ch = segVal(f, 'ch'), p = segVal(f, 'pay');
    const o = { ...s, items: its, channel: ch, date: f.date.value || today(), clientId: c.id, clientName: c.name, region: f.region.value || c.region || '', town: f.town.value || '', discount: num(f.discount.value), note: f.note.value.trim() };
    const t = saleTotal(o);
    o.paid = p === 'paid' ? t : p === 'debt' ? 0 : Math.min(num(f.paid.value), t);
    if (!isNew && o.date !== today()) { const extra = o.paid - salePaid(s0); if (extra > 0.001) o.payments = [...(s0.payments || []), { date: today(), amount: +extra.toFixed(2) }]; }
    o.delivery = ch === 'online' ? { needed: f.dneed.value === '1', status: f.dneed.value === '1' ? f.dstat.value : 'delivered', address: f.daddr.value.trim() } : null;
    const btn = $('button.pri', f); btn.disabled = true;
    try {
      const saved = await put('sales', o);
      toast(isNew ? `Sale added — ${money(t)}` : 'Sale updated', 'good');
      if (done) { closeModal(true); await done(saved); } else saleForm(host, { channel: ch });
    } catch (_) { btn.disabled = false; toast('Could not save — check your connection', 'bad'); }
  };
  return {
    refresh() { const v = f.client.value; f.client.innerHTML = clientOpts(v); $$('.item select[data-f=stockId]', f).forEach(sel => { const v2 = sel.value; sel.innerHTML = stockOpts(v2); }); },
    setClient(id) { f.client.innerHTML = clientOpts(id); pickClient(); },
  };
}
export let modalSale = null;
export function saleModal(preset = {}, after) {
  const b = openModal(preset.id ? 'Edit sale' : 'Add sale', '<div></div>', { wide: true, accent: preset.channel === 'online' ? '#b06bff' : undefined });
  const done = async saved => { modalSale = null; after && await after(saved); };
  done.after = after;
  modalSale = saleForm(b.firstChild, preset, done);
  setOnClose(() => { modalSale = null; });
}

/* collect money owed: pick sales with debt and record a payment */
export function collectModal(clientId) {
  const list = S.sales.filter(s => saleDebt(s) > 0 && (!clientId || s.clientId === clientId)).sort((a, b) => a.date.localeCompare(b.date));
  const total = list.reduce((a, s) => a + saleDebt(s), 0);
  const b = openModal(clientId ? 'Collect from ' + (byId('clients', clientId) || {}).name : 'Money to collect', `<p class="muted">${plural(list.length, 'unpaid sale')} · ${money(total)} in total</p>
    <div class="list">${list.map(s => `<div class="card row between"><div><b>${esc(s.clientName)}</b> <span class="muted">· ${niceDate(s.date)} · ${esc(placeName(s.region, s.town))}</span><div class="small">${esc(itemsText(s))} — owes <b class="bad">${money(saleDebt(s))}</b> of ${money(saleTotal(s))}</div></div>
      <form class="row nowrap" data-pay="${esc(s.id)}"><input type="number" min="0" step="0.01" placeholder="${saleDebt(s)}" aria-label="Amount received" style="width:110px"><button class="btn sm pri">Received</button><button type="button" class="btn sm" data-all>All paid</button></form></div>`).join('') || '<div class="empty">Nobody owes you anything right now. 🎉</div>'}</div>`, { wide: true });
  b.addEventListener('click', async e => {
    const all = e.target.closest('[data-all]'); if (!all) return;
    const s = byId('sales', all.closest('form').dataset.pay); if (!s) return;
    const d = saleDebt(s); await put('sales', withPayment(s, d)); toast(`${s.clientName} paid ${money(d)}`, 'good'); collectModal(clientId);
  });
  b.addEventListener('submit', async e => {
    e.preventDefault();
    const s = byId('sales', e.target.dataset.pay); if (!s) return;
    const amt = num($('input', e.target).value); if (amt <= 0) return toast('Type how much you received', 'bad');
    await put('sales', withPayment(s, Math.min(amt, saleDebt(s))));
    toast(`Recorded ${money(amt)} from ${s.clientName}`, 'good'); collectModal(clientId);
  });
}

/* ---------- stock ---------- */
const CATS = ['Shirts', 'Ties', 'Belts', 'Suits', 'Blazers', 'Trousers', 'Jeans', 'Polos', 'T-shirts', 'Shoes', 'Socks', 'Wallets', 'Cufflinks', 'Scarves', 'Bow ties'];
export function stockModal(st = {}) {
  const isNew = !st.id;
  const b = openModal(isNew ? 'Add stock' : 'Edit ' + st.name, `<form class="form" id="sf" autocomplete="off">
    <label><span>Product *</span><input name="name" required list="cats" placeholder="Shirts" value="${esc(st.name)}"></label>
    <label><span>Model / colour / sizes</span><input name="variant" placeholder="White, slim fit, M–XL" value="${esc(st.variant)}"></label>
    <label><span>Quantity bought *</span><input name="qty" type="number" min="0" step="1" required value="${esc(st.qty)}"></label>
    <label><span>Counted in</span><select name="unit">${['pcs', 'dozen', 'box', 'pair', 'set'].map(u => `<option${(st.unit || 'pcs') === u ? ' selected' : ''}>${u}</option>`).join('')}</select></label>
    <label><span>Cost each ($)</span><input name="cost" type="number" min="0" step="0.01" value="${esc(st.cost)}"></label>
    <label><span>Selling price each ($)</span><input name="price" type="number" min="0" step="0.01" value="${esc(st.price)}"></label>
    <label><span>Date bought</span><input name="bought" type="date" value="${esc(st.bought || today())}"></label>
    <label><span>Supplier</span><input name="supplier" value="${esc(st.supplier)}"></label>
    <label><span>Warn me when left is at or below</span><input name="low" type="number" min="0" step="1" value="${esc(st.low ?? 2)}"></label>
    <label><span>Photo</span><input type="file" name="pic" accept="image/*"></label>
    <div class="full preview" data-prev>${imgSrc(st) ? `<img src="${esc(imgSrc(st))}" alt="">` : ''}</div>
    <label class="full"><span>Notes</span><textarea name="note">${esc(st.note)}</textarea></label>
    <datalist id="cats">${CATS.map(x => `<option value="${x}">`).join('')}</datalist>
    ${!isNew ? `<p class="small full">Sold so far: ${soldOf(st.id)} ${esc(st.unit || 'pcs')} · left: ${stockLeft(st)}</p>` : ''}
    <div class="row full"><button class="btn pri">${isNew ? 'Add to stock' : 'Save changes'}</button><button type="button" class="btn" data-x>Cancel</button></div></form>`);
  const f = $('#sf', b), pic = picker(f.pic, $('[data-prev]', f));
  $('[data-x]', f).onclick = () => closeModal();
  f.onsubmit = async e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f)); delete v.pic;
    for (const k of ['qty', 'cost', 'price', 'low']) v[k] = num(v[k]);
    v.name = v.name.trim();
    const btn = $('button.pri', f); btn.disabled = true;
    try {
      const o = { ...st, ...v };
      if (pic()) Object.assign(o, await storeImage(pic(), st.assetId));
      const saved = await put('stock', o);
      const nm = saved.name + (saved.variant ? ' — ' + saved.variant : '');
      if (!isNew) for (const s of S.sales) if ((s.items || []).some(i => i.stockId === saved.id && i.name !== nm)) await put('sales', { ...s, items: s.items.map(i => i.stockId === saved.id ? { ...i, name: nm } : i) });
      closeModal(); toast(isNew ? 'Added to stock' : 'Stock updated', 'good');
    } catch (_) { btn.disabled = false; toast('Could not save — check your connection', 'bad'); }
  };
}
export function stockView(id) {
  const st = byId('stock', id); if (!st) return;
  const moves = [];
  for (const s of S.sales) for (const i of s.items || []) if (i.stockId === id) moves.push({ s, i });
  moves.sort((a, b) => b.s.date.localeCompare(a.s.date));
  const l = stockLeft(st);
  openModal(st.name + (st.variant ? ' — ' + st.variant : ''), `<div class="split">${imgSrc(st) ? `<img class="thumb-lg" src="${esc(imgSrc(st))}" alt="">` : ''}
    <div class="kpis"><div class="kpi ac"><b>${l} ${esc(st.unit || 'pcs')}</b><span>Left of ${num(st.qty)}</span></div><div class="kpi"><b>${soldOf(id)}</b><span>Sold</span></div><div class="kpi"><b>${money(moves.reduce((a, m) => a + num(m.i.qty) * num(m.i.price), 0))}</b><span>Earned from it</span></div></div></div>
    <p class="muted">Bought ${niceDate(st.bought)}${st.supplier ? ' from ' + esc(st.supplier) : ''} · cost ${money(st.cost)} · price ${money(st.price)}</p>
    <h3 class="mt">Where it went</h3>
    <div class="scroll"><table class="stack"><thead><tr><th>Date</th><th>Client</th><th>Place</th><th class="n">Qty</th><th class="n">Price</th></tr></thead><tbody>${moves.map(m => `<tr><td>${niceDate(m.s.date)}</td><td>${esc(m.s.clientName)}</td><td>${esc(placeName(m.s.region, m.s.town))}</td><td class="n">${num(m.i.qty)}</td><td class="n">${money(m.i.price)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Not sold yet.</td></tr>'}</tbody></table></div>
    <div class="row mt"><button class="btn" data-act="stock-edit" data-id="${esc(id)}">Edit</button></div>`, { wide: true });
}

/* ---------- ideas ---------- */
export const IDEA_STATES = [['idea', 'Idea'], ['make', 'Make myself'], ['order', 'Bring to stock'], ['done', 'Done']];
export function ideaModal(it = {}) {
  const isNew = !it.id;
  const b = openModal(isNew ? 'Add an inspiration picture' : 'Edit idea', `<form class="form" id="if" autocomplete="off">
    <label class="full drop"><span>Picture ${isNew ? '*' : ''}</span><input type="file" name="pic" accept="image/*"><em>Choose a screenshot or photo, or drop it here</em></label>
    <div class="full preview" data-prev>${imgSrc(it) ? `<img src="${esc(imgSrc(it))}" alt="">` : ''}</div>
    <label><span>Title</span><input name="title" placeholder="Linen summer shirt" value="${esc(it.title)}"></label>
    <label><span>What to do with it</span><select name="status">${IDEA_STATES.map(([v, l]) => `<option value="${v}"${(it.status || 'idea') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    <label><span>Price you'd sell at ($)</span><input name="price" type="number" min="0" step="0.01" value="${esc(it.price)}"></label>
    <label><span>Where you found it (link)</span><input name="link" placeholder="https://…" value="${esc(it.link)}"></label>
    <label class="full"><span>Notes</span><textarea name="note" placeholder="Colours, fabric, who would buy it…">${esc(it.note)}</textarea></label>
    <div class="row full"><button class="btn pri">${isNew ? 'Save idea' : 'Save changes'}</button><button type="button" class="btn" data-x>Cancel</button></div></form>`);
  const f = $('#if', b), pic = picker(f.pic, $('[data-prev]', f));
  $('[data-x]', f).onclick = () => closeModal();
  f.onsubmit = async e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f)); delete v.pic;
    if (v.link && !safeUrl(v.link)) return toast('The link must start with https://', 'bad');
    if (isNew && !pic()) return toast('Choose a picture first', 'bad');
    const btn = $('button.pri', f); btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const o = { ...it, ...v };
      if (pic()) Object.assign(o, await storeImage(pic(), it.assetId));
      await put('ideas', o); closeModal(); toast('Idea saved', 'good');
    } catch (_) { btn.disabled = false; btn.textContent = 'Try again'; toast('Could not save the picture', 'bad'); }
  };
}
