// Cloud sync between all your phones and computers + the nightly email report.
//
// Your Google account is the cloud: a small Google Apps Script you set up once
// (email-report/SETUP.md) keeps the merged data in your Google Drive and sends the report.
//
// How it stays safe and in step:
//  • Every change is saved on the device first (works offline), then sent ~2 seconds later.
//  • Each device sends only what changed and gets back only what other devices changed.
//  • Same item edited on two devices: the most recent edit wins. Deletions are synced too.
//  • Nothing is lost while offline: changes wait in a queue until the internet is back.

import { $, esc } from './util.js';
import { S, COLS, isLocal, onChange, track, applyRemote } from './store.js';
import { placeName, regionName } from './geo.js';
import { openModal, toast } from './ui.js';

const CFG = 'cravattino.email', STATE = 'cravattino.sync';
const read = k => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch (_) { return {}; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { } };
const cfg = () => read(CFG);
const setCfg = c => write(CFG, c);
let st = { rev: 0, dirty: {}, dels: [], seq: 0, ...read(STATE) };
const saveSt = () => write(STATE, st);

const validUrl = u => /^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,}\/exec$/.test(u || '');
export const syncOn = () => { const c = cfg(); return !!(c.on && validUrl(c.url) && c.key); };
const waiting = () => Object.keys(st.dirty).length + st.dels.length;

/* ---------- change tracking ---------- */
function markPut(col, id) { st.dirty[col + '/' + id] = ++st.seq; saveSt(); soon(); }
function markDel(col, id) { delete st.dirty[col + '/' + id]; st.dels.push({ col, id, at: Date.now() }); saveSt(); soon(); }
function markAll() { for (const c of COLS) for (const d of S[c]) st.dirty[c + '/' + d.id] = ++st.seq; saveSt(); }
track.put = markPut; track.del = markDel;
track.replaced = removed => { markAll(); for (const r of removed) st.dels.push({ ...r, at: Date.now() }); saveSt(); soon(); };

/** What the report needs besides the raw items: place names, filled in on the device. */
function outgoing(col, d) { return col === 'clients' || col === 'sales' ? { ...d, place: placeName(d.region, d.town), district: regionName(d.region) } : d; }

/* ---------- talking to your Google script ---------- */
let busy = null, again = false, timer = null;
async function call(action) {
  const c = cfg(), sent = {}, changes = {};
  for (const k of Object.keys(st.dirty)) {
    const i = k.indexOf('/'), col = k.slice(0, i), id = k.slice(i + 1), d = (S[col] || []).find(x => x.id === id);
    sent[k] = st.dirty[k];
    if (d) (changes[col] = changes[col] || []).push(outgoing(col, d));
  }
  const dels = st.dels.slice();
  const r = await fetch(c.url, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ v: 2, key: c.key, action, since: st.rev, changes, deletes: dels }) });
  let j = null; try { j = await r.json(); } catch (_) { }
  if (!j || !j.ok) throw new Error((j && j.error) || 'Your Google script did not answer — check the address');
  // what we sent is now in the cloud (unless it was changed again while sending)
  for (const k of Object.keys(sent)) if (st.dirty[k] === sent[k]) delete st.dirty[k];
  st.dels = st.dels.slice(dels.length);
  // bring in what the other devices changed; anything still waiting here is sent next time
  const up = {}, rm = [];
  for (const col of COLS) up[col] = (j.changes && j.changes[col] || []).filter(d => !st.dirty[col + '/' + d.id]);
  for (const d of j.deletes || []) if (!st.dirty[d.col + '/' + d.id]) rm.push(d);
  st.rev = j.rev || 0;
  if (j.reset) markAll();             // the cloud copy was emptied: send everything again
  saveSt();
  await applyRemote(up, rm);
  setCfg({ ...cfg(), last: Date.now(), lastError: '' });
  showStatus();
  if (j.reset || waiting()) soon();
  return j;
}
export function syncNow(action = 'sync') {
  if (!syncOn()) return Promise.resolve();
  if (busy) { again = true; return busy; }
  busy = call(action).catch(e => { setCfg({ ...cfg(), lastError: String(e.message || e) }); showStatus(); throw e; })
    .finally(() => { busy = null; if (again) { again = false; syncNow().catch(() => { }); } });
  return busy;
}
function soon(ms = 2000) { if (!syncOn()) return; clearTimeout(timer); timer = setTimeout(() => syncNow().catch(() => { }), ms); }

function showStatus() {
  if (!syncOn()) return;
  const c = cfg(), el = $('#sync'), n = waiting();
  if (!navigator.onLine) { el.textContent = n ? `Offline — ${n} change${n === 1 ? '' : 's'} waiting` : 'Offline — saved on this device'; el.className = 'warn'; return; }
  if (c.lastError) { el.textContent = 'Sync problem — tap ☁️'; el.className = 'bad'; return; }
  el.textContent = n ? 'Syncing…' : 'Synced ✓'; el.className = n ? 'warn' : 'ok';
}

export function startSync() {
  if (!isLocal()) return;
  onChange(col => { if (col === '!storage') return; });
  addEventListener('online', () => { showStatus(); syncNow().catch(() => { }); });
  addEventListener('offline', showStatus);
  document.addEventListener('visibilitychange', () => { if (syncOn()) syncNow().catch(() => { }); });
  setInterval(() => { if (document.visibilityState === 'visible') syncNow().catch(() => { }); }, 90000);
  if (syncOn()) { showStatus(); setTimeout(() => syncNow().catch(() => { }), 800); }
}

/* ---------- connection code: the easy way to add another phone or computer ---------- */
const toCode = (u, k) => 'CRAV1.' + btoa(JSON.stringify({ u, k })).replace(/=+$/, '');
function fromCode(s) { try { if (!/^CRAV1\./.test(s)) return null; const j = JSON.parse(atob(s.slice(6))); return validUrl(j.u) && j.k ? j : null; } catch (_) { return null; } }

export function syncModal() {
  const c = cfg(), local = isLocal(), on = syncOn(), n = waiting();
  const last = c.last ? new Date(c.last).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'never';
  const b = openModal('Sync & daily email', local ? `
    <p class="muted">Connect every phone and computer to your Google account. Everything you add, edit or delete on one shows up on the others, a copy is always safe in your Google Drive, and every night after 11 pm you get the day's report with an Excel file.</p>
    <div class="secstat ${on ? (c.lastError ? 'warn' : 'good') : ''}"><b>${on ? (c.lastError ? '⚠️ Could not sync' : '☁️ This device is connected') : 'This device is not connected'}</b>
      <p class="small">${on ? `Last synced: ${esc(last)} · ${n ? n + ' change' + (n === 1 ? '' : 's') + ' waiting to be sent' : 'nothing waiting'}${c.lastError ? '<br>' + esc(c.lastError) : ''}` : 'First time? Set up your Google script once (email-report/SETUP.md), then paste its address and key here. Already set up on another device? Paste the connection code from that device.'}</p></div>
    <form class="form mt" id="snf" autocomplete="off">
      <label class="full"><span>Connection code — or your script's Web app URL</span><input name="url" value="${esc(c.url)}" placeholder="CRAV1.…  or  https://script.google.com/macros/s/…/exec"></label>
      <label class="full"><span>Sync key (not needed with a connection code)</span><input name="key" type="password" value="${esc(c.key)}" autocomplete="off"></label>
      <div class="full row"><button class="btn pri">${on ? 'Save & sync now' : 'Connect this device'}</button>${on ? '<button type="button" class="btn" data-sn="test">Send me a test report</button><button type="button" class="btn" data-sn="code">Copy code for another device</button><button type="button" class="btn ghost danger" data-sn="off">Disconnect</button>' : ''}</div>
    </form>
    <p class="small mt">The connection code and key open your data — share them only with your own devices. Data travels over HTTPS to your own Google account; it stays saved on this device too, so the app works offline.</p>`
    : `<p>Here on claude.ai your data already syncs between devices through your Claude account. The nightly email and Google sync are part of the GitHub version of the app.</p>`);
  if (!local) return;
  const f = $('#snf', b);
  f.onsubmit = async e => {
    e.preventDefault();
    let url = f.url.value.trim(), key = f.key.value.trim();
    const code = fromCode(url); if (code) { url = code.u; key = code.k; }
    if (!validUrl(url)) return toast('Paste the connection code, or the Web app URL (https://script.google.com/macros/s/…/exec)', 'bad');
    if (key.length < 24) return toast('The sync key must be at least 24 characters — copy it from Config.gs', 'bad');
    const first = !syncOn() || url !== c.url;
    setCfg({ ...cfg(), url, key, on: true, lastError: '' });
    if (first) { st.rev = 0; markAll(); }           // first time: send this device's data, receive everyone else's
    const btn = $('button.pri', f); btn.disabled = true; btn.textContent = 'Syncing…';
    try { await syncNow(); toast(first ? 'Connected ✓ — this device is in sync' : 'Synced ✓', 'good'); syncModal(); }
    catch (err) { toast(String(err.message || err), 'bad'); btn.disabled = false; btn.textContent = 'Try again'; }
  };
  b.addEventListener('click', async e => {
    const a = e.target.closest('[data-sn]'); if (!a) return;
    const k = a.dataset.sn;
    if (k === 'off') { setCfg({ ...cfg(), on: false }); $('#sync').textContent = 'Saved on this device'; toast('Disconnected — your data stays on this device'); syncModal(); }
    if (k === 'code') { try { await navigator.clipboard.writeText(toCode(cfg().url, cfg().key)); toast('Copied — paste it on your other phone or computer', 'good'); } catch (_) { toast('Could not copy — select the code below and copy it', 'warn'); const p = document.createElement('p'); p.className = 'small'; p.style.wordBreak = 'break-all'; p.textContent = toCode(cfg().url, cfg().key); f.after(p); } }
    if (k === 'test') { a.disabled = true; a.textContent = 'Sending… (about 20 seconds)'; try { const j = await syncNow('test'); toast(`Test report sent to ${(j && j.to) || 'your email'} ✓`, 'good'); } catch (err) { toast(String(err.message || err), 'bad'); } a.disabled = false; a.textContent = 'Send me a test report'; }
  });
}
