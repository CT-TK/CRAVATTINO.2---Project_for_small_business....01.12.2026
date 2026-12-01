/**
 * Cravattino cloud sync + daily report — Google Apps Script.
 *
 *  • doPost      syncs the app on every phone/computer (checked against CONFIG.SYNC_KEY):
 *                receives each device's changes, merges them item by item (newest edit wins,
 *                deletions are remembered) and sends back what the other devices changed
 *                The merged data is kept in your Drive → Cravattino reports.
 *  • nightlyReport  runs every night (installed by setup) and emails the day's report + Excel file
 *  • setup       run once from the editor after editing Config.gs
 *  • sendTestReport run from the editor any time to get today's report right now
 *
 * Paste this file unchanged. Settings live in Config.gs.
 */

/* ===================== web endpoint ===================== */

function doGet() {
  return ContentService.createTextOutput('Cravattino report service is running.');
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) || '';
    if (raw.length > 45 * 1024 * 1024) return json_({ ok: false, error: 'Too much data in one go' });
    const body = JSON.parse(raw || '{}');
    if (!keyIsSet_()) return json_({ ok: false, error: 'Set a long SYNC_KEY in Config.gs, then deploy again' });
    if (!safeEqual_(String(body.key || ''), String(CONFIG.SYNC_KEY))) return json_({ ok: false, error: 'Wrong sync key' });

    let out;
    const lock = LockService.getScriptLock();
    lock.waitLock(25000);   // one device at a time, so two phones can't overwrite each other
    try {
      const store = loadStore_();
      if (body.v === 2) mergeInto_(store, body.changes || {}, body.deletes || [], Date.now());
      else if (body.data && typeof body.data === 'object') mergeInto_(store, body.data, [], Date.now()); // older app versions
      if (store.dirty) saveStore_(store);
      PropertiesService.getScriptProperties().setProperty('lastContact', new Date().toISOString());
      out = Object.assign({ ok: true }, changesSince_(store, Number(body.since) || 0));
    } finally { lock.releaseLock(); }

    if (body.action === 'test') { const r = sendDailyReport_({ test: true, force: true }); out.sent = true; out.to = CONFIG.EMAIL; out.day = r.day; }
    return json_(out);
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

/* ---------- merging (pure: no Google services) ---------- */

const COLS_ = ['clients', 'sales', 'stock', 'ideas', 'visits'];
const ID_ = /^[A-Za-z0-9_\-.~:@+]{1,120}$/;
function emptyStore_() { return { v: 2, rev: 0, docs: { clients: {}, sales: {}, stock: {}, ideas: {}, visits: {} }, tomb: {} }; }

/**
 * Apply one device's changes. Per item, the most recent edit wins (updatedAt);
 * a deletion beats any edit made before it. Every accepted change gets the next revision
 * number, so each device can ask for "everything after revision N".
 */
function mergeInto_(store, changes, deletes, now) {
  let n = 0;
  COLS_.forEach(col => {
    (Array.isArray(changes[col]) ? changes[col] : []).forEach(d => {
      if (!d || typeof d !== 'object' || !ID_.test(String(d.id || ''))) return;
      const doc = JSON.parse(JSON.stringify(d)); delete doc._rev;
      if (JSON.stringify(doc).length > 2 * 1024 * 1024) return;
      const u = num_(doc.updatedAt), key = col + '/' + doc.id, t = store.tomb[key], old = store.docs[col][doc.id];
      if (t && t.at >= u) return;                        // deleted after this edit
      if (old && num_(old.updatedAt) > u) return;        // a newer edit is already here
      if (old) { const o = Object.assign({}, old); delete o._rev; if (JSON.stringify(o) === JSON.stringify(doc)) return; }
      doc._rev = ++store.rev; store.docs[col][doc.id] = doc; delete store.tomb[key]; n++;
    });
  });
  (Array.isArray(deletes) ? deletes : []).forEach(d => {
    if (!d || COLS_.indexOf(d.col) < 0 || !ID_.test(String(d.id || ''))) return;
    const at = num_(d.at) || now, old = store.docs[d.col][d.id], key = d.col + '/' + d.id;
    if (old && num_(old.updatedAt) > at) return;       // edited again after the deletion
    if (!old && store.tomb[key]) return;
    delete store.docs[d.col][d.id]; store.tomb[key] = { at: at, _rev: ++store.rev }; n++;
  });
  const cutoff = now - 180 * 864e5;                    // forget deletions after 6 months
  Object.keys(store.tomb).forEach(k => { if (store.tomb[k].at < cutoff) delete store.tomb[k]; });
  store.dirty = store.dirty || n > 0;
  return n;
}
/** Everything that changed after revision `since` (all of it for a new device). */
function changesSince_(store, since) {
  const reset = since > store.rev;                     // the cloud copy was reset: send everything
  if (reset) since = 0;
  const changes = {}, deletes = [];
  COLS_.forEach(col => { changes[col] = Object.keys(store.docs[col]).map(id => store.docs[col][id]).filter(d => d._rev > since); });
  Object.keys(store.tomb).forEach(k => { const t = store.tomb[k]; if (t._rev > since) { const i = k.indexOf('/'); deletes.push({ col: k.slice(0, i), id: k.slice(i + 1), at: t.at }); } });
  return { rev: store.rev, reset: reset, changes: changes, deletes: deletes };
}
function storeArrays_(store) { const o = {}; COLS_.forEach(c => { o[c] = Object.keys(store.docs[c]).map(id => store.docs[c][id]); }); return o; }

/* ===================== setup & triggers ===================== */

/** Run once from the editor (▶ Run → setup). Installs the nightly trigger and checks the settings. */
function setup() {
  if (!keyIsSet_()) throw new Error('First set SYNC_KEY in Config.gs to a long random password (24+ characters).');
  if (!/@/.test(CONFIG.EMAIL) || /example\.com/.test(CONFIG.EMAIL)) throw new Error('First set EMAIL in Config.gs to your address.');
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'nightlyReport').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('nightlyReport').timeBased().everyDays(1)
    .atHour(CONFIG.SEND_AT_HOUR).nearMinute(CONFIG.SEND_AT_MINUTE).inTimezone(CONFIG.TIME_ZONE).create();
  folder_();
  Logger.log('✓ Nightly report scheduled around %s:%s (%s) to %s', CONFIG.SEND_AT_HOUR, ('0' + CONFIG.SEND_AT_MINUTE).slice(-2), CONFIG.TIME_ZONE, CONFIG.EMAIL);
}

function nightlyReport() { sendDailyReport_({}); }

/** Run from the editor to receive today's report now. */
function sendTestReport() { sendDailyReport_({ test: true, force: true }); }

/* ===================== the report ===================== */

function sendDailyReport_(opts) {
  const store = loadStore_(), snap = store.rev ? { data: storeArrays_(store), receivedAt: PropertiesService.getScriptProperties().getProperty('lastContact') } : null;
  const now = new Date();
  let day = Utilities.formatDate(now, CONFIG.TIME_ZONE, 'yyyy-MM-dd');
  if (+Utilities.formatDate(now, CONFIG.TIME_ZONE, 'H') < 6) day = addDays_(day, -1); // ran after midnight → yesterday's report
  if (!snap) {
    MailApp.sendEmail({ to: CONFIG.EMAIL, name: 'Cravattino', subject: 'Cravattino — no data yet', htmlBody: '<p>Your report service is ready, but the app has not sent any data yet.</p><p>Open the app → 📧 Daily email, paste the script address and sync key, and press <b>Save &amp; send a test email</b>.</p>' });
    return { day: day };
  }
  const r = buildReport_(snap.data, day, { receivedAt: snap.receivedAt, now: now.toISOString() });
  if (!opts.force && !CONFIG.SEND_ON_EMPTY_DAYS && !r.today.count && !r.payments.length && !r.visits.total) return { day: day };

  const xlsx = buildWorkbook_(r);
  MailApp.sendEmail({
    to: CONFIG.EMAIL,
    name: 'Cravattino',
    subject: (opts.test ? '[Test] ' : '') + 'Cravattino — ' + r.dayLong + ' — ' + money_(r.today.total) + ' in ' + plural_(r.today.count, 'sale'),
    htmlBody: renderEmail_(r, !!opts.test),
    body: plainText_(r),
    attachments: [xlsx],
  });
  return { day: day };
}

/* ---------- numbers (pure: no Google services, easy to test) ---------- */

function num_(v) { const n = Number(v); return isFinite(n) ? n : 0; }
function saleTotal_(s) { return Math.max(0, (s.items || []).reduce((a, i) => a + num_(i.qty) * num_(i.price), 0) - num_(s.discount)); }
function salePaid_(s) { return Math.min(num_(s.paid), saleTotal_(s)); }
function saleDebt_(s) { return Math.max(0, saleTotal_(s) - salePaid_(s)); }
function units_(s) { return (s.items || []).reduce((a, i) => a + num_(i.qty), 0); }
function itemsText_(s) { return (s.items || []).map(i => i.name + ' ×' + num_(i.qty) + (i.unit && i.unit !== 'pcs' ? ' ' + i.unit : '')).join(', '); }
/** Money received on the day the sale was made (anything recorded later is in payments). */
function paidAtSale_(s) { return Math.max(0, salePaid_(s) - (s.payments || []).reduce((a, p) => a + num_(p.amount), 0)); }

function addDays_(s, n) { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function daysBetween_(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5); }
const DAYS_ = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_ = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function longDate_(s) { const d = new Date(s + 'T00:00:00Z'); return DAYS_[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS_[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }
function shortDate_(s) { if (!s) return ''; const d = new Date(s + 'T00:00:00Z'); return d.getUTCDate() + ' ' + MONTHS_[d.getUTCMonth()].slice(0, 3); }
function money_(v) { const n = Math.round(num_(v) * 100) / 100; return '$' + n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
function plural_(n, w) { return n + ' ' + (n === 1 ? w : w + 's'); }
function pct_(now, before) { if (!before) return now ? 'new' : '—'; const p = Math.round((now - before) / before * 100); return (p >= 0 ? '▲ ' : '▼ ') + Math.abs(p) + '%'; }

function periodStats_(sales, from, to) {
  const xs = sales.filter(s => s.date >= from && s.date <= to);
  const total = xs.reduce((a, s) => a + saleTotal_(s), 0);
  return {
    count: xs.length, total: total, units: xs.reduce((a, s) => a + units_(s), 0),
    paid: xs.reduce((a, s) => a + salePaid_(s), 0), debt: xs.reduce((a, s) => a + saleDebt_(s), 0),
    avg: xs.length ? total / xs.length : 0,
    d2d: xs.filter(s => s.channel !== 'online').reduce((a, s) => a + saleTotal_(s), 0),
    online: xs.filter(s => s.channel === 'online').reduce((a, s) => a + saleTotal_(s), 0),
  };
}

/** Everything the email and the Excel file show, for one day. */
function buildReport_(data, day, meta) {
  const sales = (data.sales || []).filter(s => s && s.date), clients = data.clients || [], stock = data.stock || [], visits = data.visits || [];
  const cById = {}; clients.forEach(c => { cById[c.id] = c; });
  const todays = sales.filter(s => s.date === day).sort((a, b) => num_(a.createdAt) - num_(b.createdAt));
  const today = periodStats_(sales, day, day);

  // money actually received today: paid at the moment of today's sales + payments recorded today on any sale
  const payments = [];
  sales.forEach(s => (s.payments || []).forEach(p => { if (p.date === day) payments.push({ date: s.date, client: s.clientName, place: s.place || '', amount: num_(p.amount), owesNow: saleDebt_(s), sale: itemsText_(s) }); }));
  const collectedAtSale = todays.reduce((a, s) => a + paidAtSale_(s), 0);
  const collectedLater = payments.reduce((a, p) => a + p.amount, 0);

  // best sellers & places
  const prod = {};
  todays.forEach(s => (s.items || []).forEach(i => { const k = i.name || 'Product'; const o = prod[k] || (prod[k] = { name: k, qty: 0, unit: i.unit || 'pcs', amount: 0, orders: 0 }); o.qty += num_(i.qty); o.amount += num_(i.qty) * num_(i.price); o.orders++; }));
  const topProducts = Object.keys(prod).map(k => prod[k]).sort((a, b) => b.amount - a.amount || b.qty - a.qty);
  const place = {};
  todays.forEach(s => { const k = s.place || s.district || 'No place'; const o = place[k] || (place[k] = { place: k, amount: 0, count: 0, units: 0 }); o.amount += saleTotal_(s); o.count++; o.units += units_(s); });
  const byPlace = Object.keys(place).map(k => place[k]).sort((a, b) => b.amount - a.amount);

  // visits
  const vToday = visits.filter(v => v.date === day).map(v => { const c = cById[v.clientId] || {}; return { shop: c.name || 'Deleted shop', place: c.place || '', result: v.bought === true ? 'Bought' : v.bought === false ? 'No sale' : 'Not answered' }; });
  const bought = vToday.filter(v => v.result === 'Bought').length;

  // stock: left = bought − everything ever sold
  const soldAll = {}, soldToday = {};
  sales.forEach(s => (s.items || []).forEach(i => { if (!i.stockId) return; soldAll[i.stockId] = (soldAll[i.stockId] || 0) + num_(i.qty); if (s.date === day) soldToday[i.stockId] = (soldToday[i.stockId] || 0) + num_(i.qty); }));
  const stockRows = stock.map(st => {
    const sold = soldAll[st.id] || 0, left = num_(st.qty) - sold, age = st.bought ? daysBetween_(st.bought, day) : 0;
    return { name: st.name + (st.variant ? ' — ' + st.variant : ''), unit: st.unit || 'pcs', bought: num_(st.qty), sold: sold, soldToday: soldToday[st.id] || 0, left: left, cost: num_(st.cost), price: num_(st.price), boughtOn: st.bought || '', age: age, supplier: st.supplier || '', low: st.low == null || st.low === '' ? 2 : num_(st.low), valueCost: Math.max(0, left) * num_(st.cost), valuePrice: Math.max(0, left) * num_(st.price) };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const unitsLeft = {}; stockRows.forEach(r => { unitsLeft[r.unit] = (unitsLeft[r.unit] || 0) + Math.max(0, r.left); });
  const low = stockRows.filter(r => r.left <= r.low);
  const slow = stockRows.filter(r => r.age >= CONFIG.SLOW_STOCK_DAYS && r.left > 0 && r.sold < r.bought * 0.5);

  // debts (everything still owed, any day)
  const owed = {};
  sales.forEach(s => { const d = saleDebt_(s); if (d <= 0.001) return; const k = s.clientId || s.clientName; const o = owed[k] || (owed[k] = { client: s.clientName, place: s.place || '', phone: (cById[s.clientId] || {}).phone || '', amount: 0, sales: 0, oldest: s.date }); o.amount += d; o.sales++; if (s.date < o.oldest) o.oldest = s.date; });
  const debts = Object.keys(owed).map(k => owed[k]).sort((a, b) => b.amount - a.amount);
  debts.forEach(d => { d.days = daysBetween_(d.oldest, day); });

  const deliveries = sales.filter(s => s.channel === 'online' && s.delivery && s.delivery.needed && s.delivery.status !== 'delivered').sort((a, b) => a.date < b.date ? -1 : 1)
    .map(s => ({ date: s.date, client: s.clientName, place: s.place || '', address: (s.delivery && s.delivery.address) || '', products: itemsText_(s), total: saleTotal_(s), days: daysBetween_(s.date, day) }));
  const newClients = clients.filter(c => c.createdAt && new Date(num_(c.createdAt)).toISOString().slice(0, 10) === day).map(c => ({ name: c.name, place: c.place || '', phone: c.phone || '' }));

  const month0 = day.slice(0, 8) + '01', year0 = day.slice(0, 5) + '01-01';
  const lastMonthSameDay = (() => { const d = new Date(day + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 10); })();
  const receivedAt = meta && meta.receivedAt ? Date.parse(meta.receivedAt) : 0, nowMs = meta && meta.now ? Date.parse(meta.now) : Date.now();

  return {
    day: day, dayLong: longDate_(day),
    staleHours: receivedAt ? Math.round((nowMs - receivedAt) / 36e5) : null,
    lastUpdate: meta && meta.receivedAt ? Utilities_formatTime_(meta.receivedAt) : '',
    today: today, collectedAtSale: collectedAtSale, collectedLater: collectedLater, collected: collectedAtSale + collectedLater,
    compare: [
      { label: 'Today', s: today },
      { label: 'Yesterday', s: periodStats_(sales, addDays_(day, -1), addDays_(day, -1)) },
      { label: 'Same day last week', s: periodStats_(sales, addDays_(day, -7), addDays_(day, -7)) },
      { label: 'This month so far', s: periodStats_(sales, month0, day) },
      { label: 'Last month, same days', s: periodStats_(sales, lastMonthSameDay.slice(0, 8) + '01', lastMonthSameDay) },
      { label: 'This year so far', s: periodStats_(sales, year0, day) },
    ],
    sales: todays.map(s => ({ client: s.clientName, place: s.place || '', channel: s.channel === 'online' ? 'Online' : 'Door to door', products: itemsText_(s), units: units_(s), total: saleTotal_(s), paid: salePaid_(s), debt: saleDebt_(s), note: s.note || '', delivery: s.channel === 'online' && s.delivery ? (s.delivery.needed && s.delivery.status !== 'delivered' ? 'To deliver' : 'Done') : '' })),
    items: [].concat.apply([], todays.map(s => (s.items || []).map(i => ({ client: s.clientName, place: s.place || '', channel: s.channel === 'online' ? 'Online' : 'Door to door', product: i.name, qty: num_(i.qty), unit: i.unit || 'pcs', price: num_(i.price), total: num_(i.qty) * num_(i.price), fromStock: i.stockId ? 'Yes' : 'No' })))),
    topProducts: topProducts, byPlace: byPlace, payments: payments,
    visits: { list: vToday, total: vToday.length, bought: bought, rate: vToday.length ? Math.round(bought / vToday.length * 100) : 0 },
    stock: { rows: stockRows, unitsLeft: unitsLeft, valueCost: stockRows.reduce((a, r) => a + r.valueCost, 0), valuePrice: stockRows.reduce((a, r) => a + r.valuePrice, 0), soldTodayUnits: Object.keys(soldToday).reduce((a, k) => a + soldToday[k], 0), low: low, slow: slow },
    debts: { list: debts, total: debts.reduce((a, d) => a + d.amount, 0) },
    deliveries: deliveries, newClients: newClients,
    totals: { clients: clients.length, ideas: (data.ideas || []).length },
  };
}
function Utilities_formatTime_(iso) {
  try { return Utilities.formatDate(new Date(iso), CONFIG.TIME_ZONE, 'EEE d MMM, HH:mm'); } catch (e) { return String(iso).slice(0, 16).replace('T', ' '); }
}

/* ---------- the email (HTML with inline styles, works in Gmail / Outlook / phone) ---------- */

function esc_(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function renderEmail_(r, test) {
  const T = r.today, y = r.compare[1].s, w = r.compare[2].s;
  const C = { ink: '#14161c', mute: '#6b7280', line: '#e6e8ee', soft: '#f6f7fa', ac: '#2a57d4', good: '#1f8a4c', bad: '#c62d3a', warn: '#a96a00' };
  const td = 'padding:8px 6px;border-bottom:1px solid ' + C.line + ';font-size:14px;vertical-align:top;';
  const th = 'padding:8px 6px;border-bottom:2px solid ' + C.ink + ';font-size:11px;text-transform:uppercase;letter-spacing:.03em;color:' + C.mute + ';text-align:left;';
  const right = 'text-align:right;white-space:nowrap;';
  const h2 = t => '<h2 style="font:700 18px/1.2 Arial,Helvetica,sans-serif;margin:28px 0 10px;color:' + C.ink + ';text-transform:uppercase;letter-spacing:.03em">' + t + '</h2>';
  const table = (head, rows, rightCols) => '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">' +
    '<tr>' + head.map((h, i) => '<th style="' + th + ((rightCols || []).indexOf(i) >= 0 ? right : '') + '">' + esc_(h) + '</th>').join('') + '</tr>' +
    rows.map(row => '<tr>' + row.map((c, i) => '<td style="' + td + ((rightCols || []).indexOf(i) >= 0 ? right : '') + '">' + c + '</td>').join('') + '</tr>').join('') + '</table>';
  const kpi = (label, value, sub, color) => '<td width="33%" style="padding:4px;vertical-align:top"><div style="border:1px solid ' + C.line + ';border-radius:10px;padding:10px 10px;background:#fff">' +
    '<div style="font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:' + C.mute + '">' + label + '</div>' +
    '<div style="font:700 21px/1.2 Arial,Helvetica,sans-serif;color:' + (color || C.ink) + ';word-break:break-word">' + value + '</div>' +
    '<div style="font-size:12px;color:' + C.mute + '">' + (sub || '&nbsp;') + '</div></div></td>';
  const bar = (v, max) => '<div style="background:' + C.soft + ';border-radius:4px;height:8px;width:90px"><div style="background:' + C.ac + ';height:8px;border-radius:4px;width:' + Math.max(3, Math.round(v / (max || 1) * 90)) + 'px"></div></div>';
  const trend = (now, before) => { const p = pct_(now, before); const col = p[0] === '▲' || p === 'new' ? C.good : p[0] === '▼' ? C.bad : C.mute; return '<span style="color:' + col + '">' + p + '</span>'; };

  // headline in plain words
  let headline = T.count ? 'You sold <b>' + money_(T.total) + '</b> in ' + plural_(T.count, 'sale') + ' (' + T.units + ' items) — ' + trend(T.total, y.total) + ' vs yesterday.' : 'No sales were recorded today.';
  if (T.debt > 0) headline += ' <b style="color:' + C.bad + '">' + money_(T.debt) + '</b> of today\'s sales is still owed.';
  if (r.collectedLater > 0) headline += ' You also collected <b>' + money_(r.collectedLater) + '</b> of old debts.';

  let h = '<!doctype html><html><body style="margin:0;background:#eef0f4;font-family:Arial,Helvetica,sans-serif;color:' + C.ink + '">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef0f4"><tr><td align="center" style="padding:12px 4px">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden">' +
    '<tr><td style="background:#0b0d13;padding:20px 18px;color:#e8ebf2"><div style="font:italic 700 30px Georgia,serif;color:#dfe3ea;letter-spacing:.01em">Cravattino</div>' +
    '<div style="font-size:13px;color:#9aa1b4;margin-top:4px">' + (test ? 'TEST · ' : '') + 'Daily report · ' + esc_(r.dayLong) + '</div></td></tr>' +
    '<tr><td style="padding:18px 10px">';
  if (r.staleHours != null && r.staleHours >= 6) h += '<div style="background:#fff6e0;border:1px solid #f0d28a;color:' + C.warn + ';padding:10px 12px;border-radius:8px;font-size:13px;margin-bottom:14px">⚠️ The app last sent data ' + esc_(r.lastUpdate) + ' (' + r.staleHours + ' hours ago). Anything recorded after that is not in this report — open the app with internet to update it.</div>';
  h += '<p style="font-size:16px;line-height:1.5;margin:0 0 14px">' + headline + '</p>';

  h += '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>' +
    kpi('Total sales', money_(T.total), trend(T.total, y.total) + ' vs yesterday', C.ac) +
    kpi('Cash received today', money_(r.collected), money_(r.collectedAtSale) + ' from today · ' + money_(r.collectedLater) + ' old debts', C.good) +
    kpi('New debt today', money_(T.debt), T.debt > 0 ? 'still to collect' : 'all paid', T.debt > 0 ? C.bad : C.ink) + '</tr><tr>' +
    kpi('Sales', T.count, trend(T.count, w.count) + ' vs last ' + DAYS_[new Date(r.day + 'T00:00:00Z').getUTCDay()]) +
    kpi('Items sold', T.units, r.stock.soldTodayUnits + ' from stock') +
    kpi('Average sale', money_(T.avg), trend(T.avg, y.avg) + ' vs yesterday') + '</tr><tr>' +
    kpi('Door to door', money_(T.d2d), T.total ? Math.round(T.d2d / T.total * 100) + '% of today' : '') +
    kpi('Online', money_(T.online), r.deliveries.length ? plural_(r.deliveries.length, 'order') + ' to deliver' : 'nothing to deliver') +
    kpi('Shop visits', r.visits.total, r.visits.total ? r.visits.bought + ' bought · ' + r.visits.rate + '%' : 'none logged') + '</tr></table>';

  h += h2('How today compares') + table(['Period', 'Sales', 'Total', 'Collected', 'Debt', 'Items'],
    r.compare.map(c => [esc_(c.label), c.s.count, money_(c.s.total), money_(c.s.paid), money_(c.s.debt), c.s.units]), [1, 2, 3, 4, 5]);

  if (r.topProducts.length) { const mx = r.topProducts[0].amount; h += h2('What sold the most') + table(['Product', 'Qty', '', 'Amount'], r.topProducts.slice(0, 10).map(p => [esc_(p.name), p.qty + (p.unit !== 'pcs' ? ' ' + esc_(p.unit) : ''), bar(p.amount, mx), money_(p.amount)]), [1, 3]); }
  if (r.byPlace.length) { const mx = r.byPlace[0].amount; h += h2('Where you sold') + table(['Place', 'Sales', '', 'Amount'], r.byPlace.map(p => [esc_(p.place), p.count, bar(p.amount, mx), money_(p.amount)]), [1, 3]); }
  if (r.sales.length) h += h2('Every sale today') + table(['Client', 'Products', 'Total', 'Payment'], r.sales.map(s => [
    '<b>' + esc_(s.client) + '</b><br><span style="color:' + C.mute + ';font-size:12px">' + esc_(s.place) + ' · ' + s.channel + (s.delivery ? ' · ' + s.delivery : '') + '</span>',
    esc_(s.products) + (s.note ? '<br><span style="color:' + C.mute + ';font-size:12px">' + esc_(s.note) + '</span>' : ''),
    money_(s.total),
    s.debt > 0.001 ? '<span style="color:' + (s.paid > 0 ? C.warn : C.bad) + '">' + (s.paid > 0 ? 'Owes ' + money_(s.debt) : 'Debt') + '</span>' : '<span style="color:' + C.good + '">Paid</span>']), [2]);
  if (r.payments.length) h += h2('Old debts collected today') + table(['Client', 'Sale from', 'Received', 'Still owes'], r.payments.map(p => [esc_(p.client) + '<br><span style="color:' + C.mute + ';font-size:12px">' + esc_(p.place) + '</span>', shortDate_(p.date), '<b style="color:' + C.good + '">' + money_(p.amount) + '</b>', money_(p.owesNow)]), [2, 3]);
  if (r.visits.list.length) h += h2('Visits today · ' + r.visits.bought + ' of ' + r.visits.total + ' bought') + table(['Shop', 'Place', 'Result'], r.visits.list.map(v => [esc_(v.shop), esc_(v.place), '<span style="color:' + (v.result === 'Bought' ? C.good : v.result === 'No sale' ? C.mute : C.warn) + '">' + v.result + '</span>']));
  if (r.newClients.length) h += h2('New clients') + table(['Name', 'Place', 'Phone'], r.newClients.map(c => [esc_(c.name), esc_(c.place), esc_(c.phone)]));
  if (r.deliveries.length) h += h2('Online orders waiting for delivery') + table(['Client', 'Products', 'Waiting', 'Total'], r.deliveries.map(d => [esc_(d.client) + '<br><span style="color:' + C.mute + ';font-size:12px">' + esc_(d.address || d.place) + '</span>', esc_(d.products), plural_(d.days, 'day'), money_(d.total)]), [2, 3]);

  const S = r.stock, units = Object.keys(S.unitsLeft).map(u => S.unitsLeft[u] + ' ' + u).join(' · ') || '0';
  h += h2('Stock tonight') + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>' +
    kpi('Left in stock', units, S.rows.length + ' products') + kpi('Value at cost', money_(S.valueCost), 'what you paid') + kpi('Value if all sold', money_(S.valuePrice), money_(S.valuePrice - S.valueCost) + ' profit inside') + '</tr></table>';
  if (S.low.length) h += '<p style="margin:12px 0 6px;font-weight:700;color:' + C.bad + '">Running low</p>' + table(['Product', 'Left', 'Sold today'], S.low.map(x => [esc_(x.name), x.left + ' ' + esc_(x.unit), x.soldToday]), [1, 2]);
  if (S.slow.length) h += '<p style="margin:12px 0 6px;font-weight:700;color:' + C.warn + '">Selling slowly (bought ' + CONFIG.SLOW_STOCK_DAYS + '+ days ago)</p>' + table(['Product', 'Left', 'Days in stock'], S.slow.map(x => [esc_(x.name), x.left + ' of ' + x.bought, x.age]), [1, 2]);
  const movers = S.rows.filter(x => x.soldToday > 0);
  if (movers.length) h += '<p style="margin:12px 0 6px;font-weight:700">Taken out of stock today</p>' + table(['Product', 'Sold today', 'Left now'], movers.map(x => [esc_(x.name), x.soldToday + ' ' + esc_(x.unit), x.left]), [1, 2]);

  if (r.debts.list.length) h += h2('Who owes you · ' + money_(r.debts.total) + ' in total') + table(['Client', 'Owes', 'Since'], r.debts.list.slice(0, 12).map(d => [esc_(d.client) + '<br><span style="color:' + C.mute + ';font-size:12px">' + esc_([d.place, d.phone].filter(Boolean).join(' · ')) + '</span>', '<b style="color:' + C.bad + '">' + money_(d.amount) + '</b>', shortDate_(d.oldest) + ' · ' + plural_(d.days, 'day')]), [1]) + (r.debts.list.length > 12 ? '<p style="color:' + C.mute + ';font-size:13px">…and ' + (r.debts.list.length - 12) + ' more in the Excel file.</p>' : '');

  h += '<p style="margin:26px 0 0;padding-top:14px;border-top:1px solid ' + C.line + ';color:' + C.mute + ';font-size:12px;line-height:1.5">📎 The Excel file has every detail on separate sheets: summary, sales, items, places, payments, visits, stock, debts and deliveries.<br>' +
    'Data last received from the app: ' + esc_(r.lastUpdate || 'unknown') + '. ' + r.totals.clients + ' clients on file.</p>' +
    '</td></tr></table></td></tr></table></body></html>';
  return h;
}

function plainText_(r) {
  const T = r.today;
  return ['Cravattino — ' + r.dayLong, '',
    'Total sales: ' + money_(T.total) + ' in ' + plural_(T.count, 'sale') + ' (' + T.units + ' items)',
    'Cash received today: ' + money_(r.collected), 'New debt today: ' + money_(T.debt),
    'Door to door: ' + money_(T.d2d) + ' · Online: ' + money_(T.online),
    'Visits: ' + r.visits.total + ' (' + r.visits.bought + ' bought)',
    'Stock value at cost: ' + money_(r.stock.valueCost), 'Total owed to you: ' + money_(r.debts.total), '',
    'Full details are in the attached Excel file.'].join('\n');
}

/* ---------- the Excel file ---------- */

/** Sheet definitions: [name, header, rows, money columns (0-based)] */
function sheets_(r) {
  const T = r.today;
  return [
    ['Summary', ['Item', 'Value'], [
      ['Report date', r.dayLong], ['Total sales ($)', T.total], ['Number of sales', T.count], ['Items sold', T.units], ['Average sale ($)', T.avg],
      ['Cash received from today\'s sales ($)', r.collectedAtSale], ['Old debts collected today ($)', r.collectedLater], ['Total cash received today ($)', r.collected],
      ['New debt today ($)', T.debt], ['Door to door ($)', T.d2d], ['Online ($)', T.online],
      ['Shop visits', r.visits.total], ['Visits that bought', r.visits.bought], ['Visit success rate (%)', r.visits.rate],
      ['Stock value at cost ($)', r.stock.valueCost], ['Stock value at selling price ($)', r.stock.valuePrice], ['Items taken from stock today', r.stock.soldTodayUnits],
      ['Total owed to you ($)', r.debts.total], ['Clients who owe you', r.debts.list.length], ['Online orders to deliver', r.deliveries.length],
      ['Data last received from the app', r.lastUpdate]], []],
    ['Compare', ['Period', 'Sales', 'Total ($)', 'Collected ($)', 'Debt ($)', 'Items', 'Door to door ($)', 'Online ($)'],
      r.compare.map(c => [c.label, c.s.count, c.s.total, c.s.paid, c.s.debt, c.s.units, c.s.d2d, c.s.online]), [2, 3, 4, 6, 7]],
    ['Sales today', ['Client', 'Place', 'Channel', 'Products', 'Items', 'Total ($)', 'Paid ($)', 'Debt ($)', 'Delivery', 'Note'],
      r.sales.map(s => [s.client, s.place, s.channel, s.products, s.units, s.total, s.paid, s.debt, s.delivery, s.note]), [5, 6, 7]],
    ['Items today', ['Product', 'Qty', 'Unit', 'Price each ($)', 'Line total ($)', 'Client', 'Place', 'Channel', 'From stock'],
      r.items.map(i => [i.product, i.qty, i.unit, i.price, i.total, i.client, i.place, i.channel, i.fromStock]), [3, 4]],
    ['Best sellers', ['Product', 'Qty', 'Unit', 'Amount ($)', 'Times sold'], r.topProducts.map(p => [p.name, p.qty, p.unit, p.amount, p.orders]), [3]],
    ['Places', ['Place', 'Sales', 'Items', 'Amount ($)'], r.byPlace.map(p => [p.place, p.count, p.units, p.amount]), [3]],
    ['Payments today', ['Client', 'Place', 'Sale date', 'Received ($)', 'Still owes ($)', 'Sale'], r.payments.map(p => [p.client, p.place, p.date, p.amount, p.owesNow, p.sale]), [3, 4]],
    ['Visits today', ['Shop', 'Place', 'Result'], r.visits.list.map(v => [v.shop, v.place, v.result]), []],
    ['Stock', ['Product', 'Unit', 'Bought', 'Sold (all time)', 'Sold today', 'Left', 'Cost each ($)', 'Price each ($)', 'Value left at cost ($)', 'Value left at price ($)', 'Bought on', 'Days in stock', 'Supplier', 'Status'],
      r.stock.rows.map(x => [x.name, x.unit, x.bought, x.sold, x.soldToday, x.left, x.cost, x.price, x.valueCost, x.valuePrice, x.boughtOn, x.age, x.supplier,
        x.left <= x.low ? 'Running low' : (x.age >= CONFIG.SLOW_STOCK_DAYS && x.sold < x.bought * 0.5 ? 'Selling slowly' : 'OK')]), [6, 7, 8, 9]],
    ['Debts', ['Client', 'Place', 'Phone', 'Owes ($)', 'Unpaid sales', 'Oldest unpaid', 'Days'], r.debts.list.map(d => [d.client, d.place, d.phone, d.amount, d.sales, d.oldest, d.days]), [3]],
    ['Deliveries', ['Ordered on', 'Client', 'Place', 'Address', 'Products', 'Total ($)', 'Days waiting'], r.deliveries.map(d => [d.date, d.client, d.place, d.address, d.products, d.total, d.days]), [5]],
  ];
}

function buildWorkbook_(r) {
  const name = 'Cravattino report ' + r.day;
  const ss = SpreadsheetApp.create(name);
  const defs = sheets_(r);
  defs.forEach((def, i) => {
    const sh = i === 0 ? ss.getSheets()[0].setName(def[0]) : ss.insertSheet(def[0]);
    const head = def[1], rows = def[2].length ? def[2] : [[i === 0 ? '' : 'Nothing today'].concat(head.slice(1).map(() => ''))];
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#0b0d13').setFontColor('#ffffff');
    sh.getRange(2, 1, rows.length, head.length).setValues(rows.map(row => row.map(v => typeof v === 'number' ? Math.round(v * 100) / 100 : v == null ? '' : String(v))));
    def[3].forEach(c => sh.getRange(2, c + 1, rows.length, 1).setNumberFormat('$#,##0.00'));
    if (i === 0) [1, 4, 5, 6, 7, 8, 9, 10, 14, 15, 17].forEach(row => sh.getRange(row + 2, 2).setNumberFormat('$#,##0.00'));
    sh.setFrozenRows(1);
    sh.autoResizeColumns(1, head.length);
    if (rows.length > 1) sh.getRange(1, 1, rows.length + 1, head.length).createFilter();
  });
  SpreadsheetApp.flush();
  const url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=xlsx';
  const blob = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } }).getBlob().setName(name + '.xlsx');
  if (CONFIG.KEEP_EXCEL_IN_DRIVE) folder_().createFile(blob.copyBlob());
  DriveApp.getFileById(ss.getId()).setTrashed(true);
  return blob;
}

/* ---------- storage in your Drive ---------- */

function folder_() {
  const p = PropertiesService.getScriptProperties(), id = p.getProperty('folderId');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* deleted: make a new one */ } }
  const f = DriveApp.createFolder('Cravattino reports');
  p.setProperty('folderId', f.getId());
  return f;
}
function saveStore_(store) {
  const p = PropertiesService.getScriptProperties(), copy = Object.assign({}, store); delete copy.dirty;
  const text = JSON.stringify(copy), id = p.getProperty('storeId');
  if (id) { try { DriveApp.getFileById(id).setContent(text); store.dirty = false; return; } catch (e) { /* deleted: make a new one */ } }
  const f = folder_().createFile('cravattino-cloud-data.json', text, MimeType.PLAIN_TEXT);
  p.setProperty('storeId', f.getId()); store.dirty = false;
}
function loadStore_() {
  const p = PropertiesService.getScriptProperties(), id = p.getProperty('storeId');
  if (id) { try { const s = JSON.parse(DriveApp.getFileById(id).getBlob().getDataAsString()); s.dirty = false; return s; } catch (e) { /* missing or unreadable */ } }
  const store = emptyStore_();
  const old = p.getProperty('snapshotId');             // data from the first version of this script
  if (old) { try { const snap = JSON.parse(DriveApp.getFileById(old).getBlob().getDataAsString()); mergeInto_(store, snap.data || {}, [], Date.now()); } catch (e) { } }
  return store;
}

/* ---------- small helpers ---------- */

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function keyIsSet_() { return String(CONFIG.SYNC_KEY).length >= 24 && !/^change-me/.test(CONFIG.SYNC_KEY); }
/** Compare without revealing, through timing, how many characters matched. */
function safeEqual_(a, b) { let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; }
