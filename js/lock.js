// Security & backup.
//
// • Passcode lock: when a passcode is set, everything this device stores is encrypted with
//   AES-GCM 256. The key is derived from the passcode with PBKDF2-SHA-256 (600,000 rounds)
//   and a random salt. The passcode itself is never stored. Without it the data can't be read, by
//   anyone, including you, so keep a backup.
// • Auto-lock after a chosen idle time.
// • Backups: download everything as a file (encrypted when a passcode is set), restore it on
//   any device, or erase this device.

import { $, esc, today, plural } from './util.js';
import { S, COLS, vault, LS_KEY, LS_ENC, isLocal, hasPasscode, saveLocal, flush, replaceAll, snapshot, sanitize, caps } from './store.js';
import { openModal, closeModal, setOnClose, toast, ask } from './ui.js';

const ITER = 600000;
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const cryptoOk = () => !!(window.crypto && crypto.subtle);

async function deriveKey(pass, salt, iter = ITER) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(key, salt, iter, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text));
  return { app: 'cravattino', v: 1, alg: 'AES-GCM-256/PBKDF2-SHA256', iter, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}
async function open(env, pass) {
  const salt = unb64(env.salt), key = await deriveKey(pass, salt, env.iter);
  const text = dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, key, unb64(env.ct)));
  return { key, salt, iter: env.iter, data: JSON.parse(text) };
}
function useKey(key, salt, iter) {
  Object.assign(vault, { key, salt, iter, encrypt: text => seal(key, salt, iter, text) });
}

/* ---------- lock screen ---------- */
const TRIES = 'cravattino.tries';
const tries = () => { try { return JSON.parse(localStorage.getItem(TRIES) || '{"n":0,"t":0}'); } catch (_) { return { n: 0, t: 0 }; } };
const setTries = v => { try { localStorage.setItem(TRIES, JSON.stringify(v)); } catch (_) { } };

/** Show the lock screen until the right passcode opens `env`. Resolves to the decrypted data. */
export function unlockScreen(env) {
  return new Promise(resolve => {
    const el = $('#lock'); el.hidden = false; document.body.classList.add('locked');
    const f = $('#lockForm'), msg = $('#lockMsg'), inp = $('#lockPass');
    setTimeout(() => inp.focus(), 50);
    f.onsubmit = async e => {
      e.preventDefault();
      const t = tries(), wait = t.n >= 5 ? Math.min(300, 2 ** (t.n - 4) * 15) * 1000 - (Date.now() - t.t) : 0;
      if (wait > 0) { msg.textContent = `Too many wrong tries. Wait ${Math.ceil(wait / 1000)} seconds.`; return; }
      const btn = $('button', f); btn.disabled = true; msg.textContent = 'Unlocking…';
      try {
        const r = await open(env, inp.value);
        useKey(r.key, r.salt, r.iter); setTries({ n: 0, t: 0 });
        el.hidden = true; document.body.classList.remove('locked'); inp.value = ''; msg.textContent = '';
        startIdle(); resolve(r.data);
      } catch (_) {
        const n = tries().n + 1; setTries({ n, t: Date.now() });
        msg.textContent = n >= 5 ? 'Wrong passcode. Next try is slowed down.' : 'Wrong passcode.';
        inp.select();
      } finally { btn.disabled = false; }
    };
    $('#lockForgot').onclick = () => {
      msg.innerHTML = 'Your data is encrypted with this passcode — it can’t be reset. Restore a backup file instead, or erase this device to start again.';
      $('#lockReset').hidden = false;
    };
    $('#lockReset').onclick = () => eraseDevice(true);
  });
}

/* ---------- auto-lock ---------- */
const IDLE = 'cravattino.idle';
let idleT;
function startIdle() {
  const mins = +(localStorage.getItem(IDLE) || 15);
  clearTimeout(idleT);
  if (!vault.key || !mins) return;
  const reset = () => { clearTimeout(idleT); idleT = setTimeout(lockNow, mins * 60000); };
  ['pointerdown', 'keydown', 'scroll'].forEach(ev => addEventListener(ev, reset, { passive: true }));
  reset();
}
export async function lockNow() { await flush(); vault.key = null; location.reload(); }

/* ---------- settings ---------- */
export function securityModal() {
  const local = isLocal(), locked = hasPasscode(), idle = localStorage.getItem(IDLE) || '15';
  const counts = COLS.map(c => plural(S[c].length, { clients: 'client', sales: 'sale', stock: 'stock item', ideas: 'idea', visits: 'visit' }[c])).join(' · ');
  const b = openModal('Security & backup', `
    <div class="secstat ${local ? (locked ? 'good' : 'warn') : 'good'}"><b>${local ? (locked ? '🔒 Encrypted on this device' : '⚠️ Saved on this device without a passcode') : '☁️ Saved to your Claude account'}</b>
      <p class="small">${local ? (locked ? 'Your data is stored encrypted (AES-256). It opens only with your passcode.' : 'Anyone who uses this browser can open the app and see your clients and sales. Set a passcode to encrypt them.') : 'Only you can open this page and change its data.'}</p>
      <p class="small">${counts}</p></div>
    ${local ? `<h3 class="mt">Passcode</h3>
      ${!cryptoOk() ? '<p class="bad">This browser can’t encrypt here — open the app over https (GitHub Pages does this).</p>' : locked ? `
      <div class="row"><button class="btn" data-sec="change">Change passcode</button><button class="btn" data-sec="lock">Lock now</button><button class="btn ghost danger" data-sec="remove">Remove passcode</button></div>
      <label class="mt-s" style="max-width:300px"><span>Lock by itself after</span><select id="secIdle">${[['5', '5 minutes idle'], ['15', '15 minutes idle'], ['30', '30 minutes idle'], ['60', '1 hour idle'], ['0', 'Never']].map(([v, l]) => `<option value="${v}"${v === idle ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`
      : `<form class="form" id="secSet"><label><span>New passcode (6+ characters)</span><input type="password" name="p1" minlength="6" autocomplete="new-password" required></label><label><span>Type it again</span><input type="password" name="p2" minlength="6" autocomplete="new-password" required></label>
         <p class="small full">⚠️ If you forget it, the data can’t be recovered — download a backup first.</p><div class="full"><button class="btn pri">Encrypt with passcode</button></div></form>`}` : ''}
    <h3 class="mt">Backup</h3>
    <p class="small">Keep a copy on your computer or Google Drive. ${local ? 'This is the only way to move your data to another phone or browser.' : ''}${local && locked ? ' The backup is encrypted with your passcode.' : ' The file holds your client list — keep it private.'}</p>
    <div class="row"><button class="btn pri" data-sec="backup">⬇ Download backup</button><label class="btn" style="display:inline-flex">⬆ Restore from backup<input type="file" id="secRestore" accept=".json,application/json" hidden></label></div>
    ${local ? `<h3 class="mt">Danger zone</h3><button class="btn ghost danger" data-sec="erase">Erase all data on this device</button>` : ''}`);
  b.addEventListener('click', async e => {
    const a = e.target.closest('[data-sec]'); if (!a) return;
    const k = a.dataset.sec;
    if (k === 'backup') downloadBackup();
    else if (k === 'lock') lockNow();
    else if (k === 'erase') eraseDevice();
    else if (k === 'remove') {
      if (!await ask('Remove the passcode? Your data will be stored on this device without encryption.', 'Remove passcode')) return;
      vault.key = null; await saveLocal(); localStorage.removeItem(LS_ENC); toast('Passcode removed'); securityModal();
    } else if (k === 'change') changePass();
  });
  const sf = $('#secSet', b);
  if (sf) sf.onsubmit = async e => {
    e.preventDefault();
    if (sf.p1.value !== sf.p2.value) return toast('The two passcodes are different', 'bad');
    await setPass(sf.p1.value); toast('Encrypted — your data now needs the passcode', 'good'); securityModal();
  };
  const idleSel = $('#secIdle', b);
  if (idleSel) idleSel.onchange = () => { localStorage.setItem(IDLE, idleSel.value); startIdle(); toast('Saved'); };
  $('#secRestore', b).onchange = e => { const f = e.target.files[0]; if (f) restoreBackup(f); };
}
async function setPass(p) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  useKey(await deriveKey(p, salt), salt, ITER);
  await saveLocal(); startIdle();
}
function changePass() {
  const b = openModal('Change passcode', `<form class="form" id="cp"><label class="full"><span>Current passcode</span><input type="password" name="old" autocomplete="current-password" required></label>
    <label><span>New passcode</span><input type="password" name="p1" minlength="6" autocomplete="new-password" required></label><label><span>Type it again</span><input type="password" name="p2" minlength="6" autocomplete="new-password" required></label>
    <div class="full"><button class="btn pri">Change passcode</button></div></form>`);
  $('#cp', b).onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    if (f.p1.value !== f.p2.value) return toast('The two new passcodes are different', 'bad');
    try { await open(JSON.parse(localStorage.getItem(LS_ENC)), f.old.value); } catch (_) { return toast('Current passcode is wrong', 'bad'); }
    await setPass(f.p1.value); closeModal(); toast('Passcode changed', 'good');
  };
}

/* ---------- backup & restore ---------- */
async function downloadBackup() {
  const body = JSON.stringify({ app: 'cravattino', kind: 'backup', v: 1, created: new Date().toISOString(), data: snapshot() });
  const file = vault.key ? JSON.stringify(await vault.encrypt(body)) : body;
  const name = `cravattino-backup-${today()}${vault.key ? '-encrypted' : ''}.json`;
  if (caps.downloads) { try { await caps.downloads.save({ filename: name, data: file }); toast('Backup saved', 'good'); } catch (e) { if (e && e.code !== 'declined') toast('Could not save the backup', 'bad'); } return; }
  const u = URL.createObjectURL(new Blob([file], { type: 'application/json' })), a = document.createElement('a');
  a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
  toast('Backup saved: ' + name, 'good');
}
async function restoreBackup(file) {
  if (file.size > 60 * 1024 * 1024) return toast('That file is too big to be a Cravattino backup', 'bad');
  let j; try { j = JSON.parse(await file.text()); } catch (_) { return toast('That is not a Cravattino backup file', 'bad'); }
  if (j && j.ct && j.iv && j.salt) {
    const pass = await promptPass('This backup is encrypted. Type the passcode it was made with.');
    if (pass == null) return;
    try { j = (await open(j, pass)).data; } catch (_) { return toast('Wrong passcode for this backup', 'bad'); }
  }
  if (!j || j.app !== 'cravattino' || !j.data) return toast('That is not a Cravattino backup file', 'bad');
  const n = COLS.map(c => sanitize(c, j.data[c]).length), total = n.reduce((a, b) => a + b, 0);
  if (!await ask(`Replace everything with this backup from ${esc(String(j.created || '').slice(0, 10))}? It has ${total} items (${n[0]} clients, ${n[1]} sales, ${n[2]} stock). What is here now will be replaced.`, 'Replace with backup', true)) return;
  try { await replaceAll(j.data); toast('Backup restored', 'good'); } catch (_) { toast('Restore failed — nothing was lost, try again', 'bad'); }
}
function promptPass(message) {
  return new Promise(res => {
    const b = openModal('Passcode', `<form id="pp" class="form"><p class="full">${esc(message)}</p><label class="full"><span>Passcode</span><input type="password" name="p" required autocomplete="current-password"></label><div class="full row"><button class="btn pri">Open</button></div></form>`);
    let done = false;
    $('#pp', b).onsubmit = e => { e.preventDefault(); done = true; const v = e.target.p.value; closeModal(); res(v); };
    setOnClose(() => { if (!done) res(null); });
  });
}
async function eraseDevice(fromLock) {
  const b = openModal('Erase this device', `<form id="er" class="form"><p class="full">This deletes every client, sale, stock item, idea and visit stored in this browser. It can’t be undone. Type <b>ERASE</b> to confirm.</p><label class="full"><span>Type ERASE</span><input name="w" autocomplete="off" required></label><div class="full"><button class="btn no">Erase everything</button></div></form>`);
  if (fromLock) { $('#lock').hidden = true; }
  $('#er', b).onsubmit = e => {
    e.preventDefault();
    if (e.target.w.value.trim() !== 'ERASE') return toast('Type ERASE in capitals to confirm', 'bad');
    for (const k of [LS_KEY, LS_ENC, 'cravattino', TRIES, IDLE]) try { localStorage.removeItem(k); } catch (_) { }
    location.reload();
  };
  if (fromLock) setOnClose(() => location.reload());
}
