// Shared UI pieces: modal, confirm dialog, toast, tooltip and image handling.

import { $, esc } from './util.js';
import { caps } from './store.js';

let onClose = null, lastFocus = null;
export let modalOpen = false;

export function openModal(title, html, { wide = false, accent } = {}) {
  if (modalOpen) closeModal(true);
  lastFocus = document.activeElement;
  const m = $('#modal');
  $('#mTitle').textContent = title;
  $('#mBody').innerHTML = html;
  m.querySelector('.box').classList.toggle('wide', wide);
  if (accent) m.style.setProperty('--ac', accent); else m.style.removeProperty('--ac');
  m.classList.add('on');
  document.body.classList.add('locked');
  modalOpen = true;
  setTimeout(() => { const f = $('#mBody').querySelector('input:not([type=hidden]):not([type=file]),select,textarea'); if (f && matchMedia('(pointer:fine)').matches) f.focus(); }, 30);
  return $('#mBody');
}
export function setOnClose(fn) { onClose = fn; }
export function closeModal(silent) {
  const m = $('#modal');
  m.classList.remove('on');
  $('#mBody').innerHTML = '';
  document.body.classList.remove('locked');
  modalOpen = false;
  const f = onClose; onClose = null;
  if (!silent && f) f();
  if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
}
export function initModal() {
  $('#mClose').onclick = () => closeModal();
  $('#modal').addEventListener('mousedown', e => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && modalOpen) closeModal(); });
}

export function ask(message, ok = 'Delete', danger = true) {
  return new Promise(res => {
    const b = openModal('Are you sure?', `<p>${esc(message)}</p><div class="row mt"><button class="btn ${danger ? 'no' : 'pri'}" data-ok>${esc(ok)}</button><button class="btn" data-no>Cancel</button></div>`);
    setOnClose(() => res(false));
    b.querySelector('[data-ok]').onclick = () => { onClose = null; closeModal(); res(true); };
    b.querySelector('[data-no]').onclick = () => closeModal();
  });
}

export function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg; t.className = 'on ' + kind;
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', 2800);
}

/* floating tooltip used by the map and charts */
export function tip(html, x, y) {
  const t = $('#tip');
  if (html == null) { t.classList.remove('on'); return; }
  t.innerHTML = html; t.classList.add('on');
  const w = t.offsetWidth, h = t.offsetHeight;
  t.style.left = Math.min(innerWidth - w - 8, Math.max(8, x - w / 2)) + 'px';
  t.style.top = (y - h - 14 < 8 ? y + 18 : y - h - 14) + 'px';
}

/* ---------- pictures ---------- */
export function shrinkImage(file, max = 1400) {
  return new Promise((res, rej) => {
    const img = new Image(), u = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(u);
      c.toBlob(b => b ? res({ blob: b, canvas: c }) : rej(new Error('image')), 'image/jpeg', .84);
    };
    img.onerror = () => { URL.revokeObjectURL(u); rej(new Error('not an image')); };
    img.src = u;
  });
}
/** Store a picture: in the artifact's asset store when available, otherwise as a small inline image. */
export async function storeImage(pending, oldAssetId) {
  if (caps.assets) {
    const r = await caps.assets.upload(pending.blob);
    if (oldAssetId) caps.assets.delete(oldAssetId).catch(() => { });
    return { assetId: r.id, data: null };
  }
  const c = pending.canvas, k = Math.min(1, 720 / Math.max(c.width, c.height)), c2 = document.createElement('canvas');
  c2.width = Math.round(c.width * k); c2.height = Math.round(c.height * k);
  c2.getContext('2d').drawImage(c, 0, 0, c2.width, c2.height);
  return { assetId: null, data: c2.toDataURL('image/jpeg', .72) };
}
export const imgSrc = o => o && o.assetId ? '/_blob/' + encodeURIComponent(o.assetId) : (o && /^data:image\/(jpeg|png|webp);base64,/.test(o.data || '') ? o.data : '');
export function dropAsset(o) { if (o && o.assetId && caps.assets) caps.assets.delete(o.assetId).catch(() => { }); }

/** Wire a file input + preview box; returns a getter for the chosen picture. */
export function picker(input, preview) {
  let pending = null;
  input.addEventListener('change', async () => {
    const f = input.files[0]; if (!f) return;
    try {
      pending = await shrinkImage(f);
      preview.innerHTML = '';
      const im = new Image(); im.src = URL.createObjectURL(pending.blob); im.alt = 'Chosen picture'; preview.append(im);
    } catch (_) { toast('That file is not a picture', 'bad'); }
  });
  return () => pending;
}
