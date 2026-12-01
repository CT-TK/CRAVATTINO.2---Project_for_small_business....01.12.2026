// Small shared helpers: DOM, escaping, numbers, money and dates.

export const $ = (q, r = document) => r.querySelector(q);
export const $$ = (q, r = document) => [...r.querySelectorAll(q)];

/** Escape a value before it joins an HTML string. Every stored value goes through this. */
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
export const money = v => '$' + num(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const compact = v => { const n = num(v); return n >= 10000 ? '$' + (n / 1000).toFixed(n >= 100000 ? 0 : 1) + 'k' : money(n); };
export const plural = (n, w, p = w + 's') => `${n} ${n === 1 ? w : p}`;
export const safeUrl = u => /^https:\/\//i.test(u || '') ? u : '';

/* dates are stored as local YYYY-MM-DD strings */
export const iso = d => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 6e4); return z.toISOString().slice(0, 10); };
export const today = () => iso(new Date());
export const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); };
export const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);
export const daysAgo = s => daysBetween(s || today(), today());
export const niceDate = s => s ? new Date(s + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
export const shortDate = s => s ? new Date(s + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
export const relDate = s => { const n = daysAgo(s); return n === 0 ? 'today' : n === 1 ? 'yesterday' : n < 0 ? niceDate(s) : n < 7 ? `${n} days ago` : niceDate(s); };

export const debounce = (fn, ms = 180) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
