// Data layer. The app talks only to this module; swap the adapter to move storage
// (for example to Firebase or Supabase) without touching the views.
//
// Collections: clients, sales, stock, ideas, visits — one document per item.

import { num, uid, today } from './util.js';

export const S = { clients: [], sales: [], stock: [], ideas: [], visits: [] };
export const COLS = Object.keys(S);
export const caps = { db: null, assets: null, downloads: null, mode: 'starting' };
/** Hooks for cloud sync (js/sync.js): told about every local change. */
export const track = { put: null, del: null, replaced: null };

const listeners = new Set();
export const onChange = fn => listeners.add(fn);
let version = 0;
function changed(col) { version++; soldMemo = null; for (const fn of listeners) fn(col); }

/* ---------- adapters ---------- */
// On this device: plain JSON, or — once a passcode is set — AES-GCM encrypted (see lock.js).
export const LS_KEY = 'cravattino.v2', LS_ENC = 'cravattino.v2.enc';
export const vault = { key: null, salt: null, iter: 0, encrypt: null };
let saving = Promise.resolve();
const local = {
  raw() { try { return localStorage.getItem(LS_KEY) || localStorage.getItem('cravattino'); } catch (_) { return null; } },
  encrypted() { try { return localStorage.getItem(LS_ENC); } catch (_) { return null; } },
  fill(j) { for (const c of COLS) S[c] = sanitize(c, j && j[c]); },
  save() {
    const snapshot = JSON.stringify(S);
    // writes are chained so an older encryption can never land after a newer one
    saving = saving.then(async () => {
      try {
        if (vault.key) { localStorage.setItem(LS_ENC, JSON.stringify(await vault.encrypt(snapshot))); localStorage.removeItem(LS_KEY); localStorage.removeItem('cravattino'); }
        else localStorage.setItem(LS_KEY, snapshot);
      } catch (e) { storageError(e); }
    });
    return saving;
  },
};
let warned = false;
function storageError(e) { if (!warned) { warned = true; for (const fn of listeners) fn('!storage', e); } }
export const flush = () => saving;
export const saveLocal = () => local.save();
export const isLocal = () => caps.mode === 'local';
export const hasPasscode = () => !!local.encrypted();

/**
 * @param status  called with 'local' | 'ok' | 'slow' | 'error'
 * @param unlock  called when this device's data is encrypted; resolves to the decrypted data
 */
export async function init(status, unlock) {
  const use = n => (window.claude && window.claude.use) ? window.claude.use(n).catch(() => null) : Promise.resolve(null);
  [caps.db, caps.assets, caps.downloads] = await Promise.all([use('db'), use('assets'), use('downloads')]);
  if (!caps.db) {
    caps.mode = 'local';
    const enc = local.encrypted();
    if (enc) local.fill(await unlock(JSON.parse(enc)));
    else { let j = null; try { j = JSON.parse(local.raw() || 'null'); } catch (_) { } local.fill(j); }
    status('local'); changed('*'); return;
  }
  caps.mode = 'cloud';
  let ready = 0;
  const timer = setTimeout(() => status('slow'), 10000);
  COLS.forEach((c, i) => caps.db.collection(c).onSnapshot(snap => {
    S[c] = sanitize(c, snap.docs.map(d => ({ ...d.data(), id: d.id })));
    if (!snap.metadata.fromCache) { ready |= 1 << i; if (ready === (1 << COLS.length) - 1) { clearTimeout(timer); status('ok'); } }
    changed(c);
  }, () => { clearTimeout(timer); status('error'); }));
}

export async function put(col, obj) {
  const doc = JSON.parse(JSON.stringify({ ...obj, id: obj.id || uid(), updatedAt: Date.now() }));
  if (!doc.createdAt) doc.createdAt = Date.now();
  if (caps.db) await caps.db.collection(col).doc(doc.id).set(doc);
  const a = S[col], i = a.findIndex(x => x.id === doc.id);
  i >= 0 ? (a[i] = doc) : a.push(doc);
  if (!caps.db) { local.save(); if (track.put) track.put(col, doc.id); }
  changed(col);
  return doc;
}
export async function del(col, id) {
  if (caps.db) await caps.db.collection(col).doc(id).delete();
  S[col] = S[col].filter(x => x.id !== id);
  if (!caps.db) { local.save(); if (track.del) track.del(col, id); }
  changed(col);
}
/** Apply changes that came from another device (cloud sync). Not reported back as local changes. */
export async function applyRemote(upserts, removals) {
  let n = 0;
  for (const col of COLS) {
    const incoming = sanitize(col, upserts[col] || []);
    if (incoming.length) { const byId = new Map(S[col].map(x => [x.id, x])); for (const d of incoming) { byId.set(d.id, d); n++; } S[col] = [...byId.values()]; }
  }
  for (const { col, id } of removals) if (COLS.includes(col) && S[col].some(x => x.id === id)) { S[col] = S[col].filter(x => x.id !== id); n++; }
  if (n) { await local.save(); changed('*'); }
  return n;
}

/** Replace every collection at once (restore from a backup). */
export async function replaceAll(data) {
  const clean = {}; for (const c of COLS) clean[c] = sanitize(c, data[c]);
  if (caps.db) {
    for (const c of COLS) {
      const keep = new Set(clean[c].map(x => x.id));
      for (const old of S[c]) if (!keep.has(old.id)) await caps.db.collection(c).doc(old.id).delete();
      for (const doc of clean[c]) await caps.db.collection(c).doc(doc.id).set(doc);
    }
  }
  const removed = []; for (const c of COLS) { const keep = new Set(clean[c].map(x => x.id)); for (const o of S[c]) if (!keep.has(o.id)) removed.push({ col: c, id: o.id }); }
  for (const c of COLS) S[c] = clean[c].map(d => ({ ...d, updatedAt: Date.now() }));
  if (!caps.db) { await local.save(); if (track.replaced) track.replaced(removed); }
  changed('*');
}
export const snapshot = () => JSON.parse(JSON.stringify(S));

/* ---------- validation: anything loaded from storage or a backup file passes through here ---------- */
const ID = /^[A-Za-z0-9_\-.~:@+]{1,120}$/;
const str = (v, n = 2000) => typeof v === 'string' ? v.slice(0, n) : v == null ? '' : String(v).slice(0, n);
const numOr = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REGION = v => /^[a-z]{2,20}$/.test(v || '') ? v : '';
const TOWN = v => /^[a-z]{2,20}--[a-z0-9-]{1,80}$/.test(v || '') ? v : '';
const SHAPES = {
  clients: o => ({ name: str(o.name, 200), contact: str(o.contact, 200), phone: str(o.phone, 60), region: REGION(o.region), town: TOWN(o.town), address: str(o.address, 300), maps: str(o.maps, 1000), kind: ['shop', 'person', 'both'].includes(o.kind) ? o.kind : 'shop', bestDay: str(o.bestDay, 100), notes: str(o.notes), ...(Number.isFinite(+o.lat) && Number.isFinite(+o.lng) && o.lat !== null && o.lat !== '' ? { lat: +o.lat, lng: +o.lng } : {}) }),
  sales: o => ({ date: DATE.test(o.date) ? o.date : '1970-01-01', channel: o.channel === 'online' ? 'online' : 'd2d', clientId: str(o.clientId, 120), clientName: str(o.clientName, 200), region: REGION(o.region), town: TOWN(o.town), discount: numOr(o.discount), paid: numOr(o.paid), note: str(o.note),
    items: (Array.isArray(o.items) ? o.items : []).slice(0, 200).map(i => ({ stockId: str(i && i.stockId, 120), name: str(i && i.name, 200), qty: numOr(i && i.qty), price: numOr(i && i.price), unit: str((i && i.unit) || 'pcs', 20) })),
    payments: (Array.isArray(o.payments) ? o.payments : []).slice(0, 200).map(p => ({ date: DATE.test(p && p.date) ? p.date : '', amount: numOr(p && p.amount) })),
    delivery: o.delivery && typeof o.delivery === 'object' ? { needed: o.delivery.needed !== false, status: o.delivery.status === 'delivered' ? 'delivered' : 'pending', address: str(o.delivery.address, 300), deliveredOn: str(o.delivery.deliveredOn, 10) } : null }),
  stock: o => ({ name: str(o.name, 200), variant: str(o.variant, 200), qty: numOr(o.qty), unit: str(o.unit || 'pcs', 20), cost: numOr(o.cost), price: numOr(o.price), bought: DATE.test(o.bought) ? o.bought : '', supplier: str(o.supplier, 200), low: o.low === '' || o.low == null ? 2 : numOr(o.low, 2), note: str(o.note), assetId: str(o.assetId, 200), data: /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(o.data || '') ? o.data : '' }),
  ideas: o => ({ title: str(o.title, 200), status: ['idea', 'make', 'order', 'done'].includes(o.status) ? o.status : 'idea', price: str(o.price, 20), link: /^https:\/\//i.test(o.link || '') ? str(o.link, 1000) : '', note: str(o.note), assetId: str(o.assetId, 200), data: /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(o.data || '') ? o.data : '' }),
  visits: o => ({ clientId: str(o.clientId, 120), date: DATE.test(o.date) ? o.date : '1970-01-01', bought: o.bought === true ? true : o.bought === false ? false : null, saleId: str(o.saleId, 120) }),
};
export function sanitize(col, arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set(), out = [];
  for (const o of arr.slice(0, 20000)) {
    if (!o || typeof o !== 'object' || !ID.test(o.id || '') || seen.has(o.id)) continue;
    seen.add(o.id);
    out.push(normalize(col)({ id: o.id, createdAt: numOr(o.createdAt, Date.now()), updatedAt: numOr(o.updatedAt, 0), ...SHAPES[col](o) }));
  }
  return out;
}

/* Older versions of the app stored "anjar" as its own region; it is a town in Zahle. */
function normalize(col) {
  return o => {
    if ((col === 'clients' || col === 'sales') && o.region === 'anjar') { o.region = 'zahle'; o.town = o.town || 'zahle--anjar'; }
    return o;
  };
}

/* ---------- derived values ---------- */
export const byId = (col, id) => S[col].find(x => x.id === id);
export const saleTotal = s => Math.max(0, (s.items || []).reduce((a, i) => a + num(i.qty) * num(i.price), 0) - num(s.discount));
export const salePaid = s => Math.min(num(s.paid), saleTotal(s));
export const saleDebt = s => Math.max(0, saleTotal(s) - salePaid(s));
export const saleUnits = s => (s.items || []).reduce((a, i) => a + num(i.qty), 0);
export const payState = s => { const t = saleTotal(s), p = salePaid(s); return p >= t - 0.001 ? 'paid' : p <= 0 ? 'debt' : 'part'; };
export const itemsText = s => (s.items || []).map(i => `${i.name} ×${num(i.qty)}${i.unit && i.unit !== 'pcs' ? ' ' + i.unit : ''}`).join(', ');
/** Settle a sale's debt, keeping a dated record of the money received (the daily report counts it). */
export const withPayment = (s, amount, date = today()) => amount > 0 ? { ...s, paid: Math.min(saleTotal(s), salePaid(s) + amount), payments: [...(s.payments || []), { date, amount: +amount.toFixed(2) }] } : s;
export const needsDelivery = s => s.channel === 'online' && s.delivery && s.delivery.needed && s.delivery.status !== 'delivered';

let soldMemo = null;
export function soldOf(stockId) {
  if (!soldMemo) { soldMemo = new Map(); for (const s of S.sales) for (const i of s.items || []) if (i.stockId) soldMemo.set(i.stockId, (soldMemo.get(i.stockId) || 0) + num(i.qty)); }
  return soldMemo.get(stockId) || 0;
}
export const stockLeft = st => num(st.qty) - soldOf(st.id);
export const lowAt = st => st.low == null || st.low === '' ? 2 : num(st.low);

export const clientSales = cid => S.sales.filter(s => s.clientId === cid);
export const clientDebt = cid => clientSales(cid).reduce((a, s) => a + saleDebt(s), 0);
export const lastVisit = cid => S.visits.filter(v => v.clientId === cid).sort((a, b) => (b.date + String(b.createdAt)).localeCompare(a.date + String(a.createdAt)))[0];
export const visitedToday = cid => S.visits.some(v => v.clientId === cid && v.date === today());
export const getVersion = () => version;
