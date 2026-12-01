// Charts: ranked horizontal bars (HTML) and a sales-over-time column chart (SVG, sized to its box).

import { esc, money, compact } from './util.js';
import { tip } from './ui.js';

/** rows: [{label, value, text}] — ranked, top `max`. */
export function hbars(rows, max = 8, empty = 'Nothing in this period yet.') {
  const a = rows.filter(r => r.value > 0).sort((x, y) => y.value - x.value).slice(0, max);
  const top = Math.max(1, ...a.map(r => r.value));
  return a.length ? `<div class="bars">${a.map((r, i) => `<div class="bar" title="${esc(r.label)}: ${esc(r.text)}"><span class="bl">${i === 0 ? '<i class="crown">★</i>' : ''}${esc(r.label)}</span><span class="bt"><i style="width:${(r.value / top * 100).toFixed(1)}%"></i></span><em>${esc(r.text)}</em></div>`).join('')}</div>` : `<div class="empty">${empty}</div>`;
}

/** Column chart of totals per bucket. Redraws itself when its box changes size. */
export function timeChart(box, buckets) {
  if (box._ro) box._ro.disconnect();
  const svg = box.querySelector('svg') || box.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
  const draw = () => {
    const W = box.clientWidth, H = box.clientHeight; if (!W || !H) return;
    const padL = W < 520 ? 8 : 52, padB = 26, padT = 12, padR = 8;
    const max = Math.max(1, ...buckets.map(b => b.value));
    const nice = niceMax(max), cw = (W - padL - padR) / Math.max(1, buckets.length);
    const bw = Math.max(2, Math.min(42, cw - 2)), y = v => padT + (H - padT - padB) * (1 - v / nice);
    let s = '';
    if (W >= 520) for (let k = 0; k <= 4; k++) { const v = nice * k / 4; s += `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${padL - 8}" y="${y(v) + 4}" class="ax" text-anchor="end">${compact(v)}</text>`; }
    else s += `<line x1="${padL}" x2="${W - padR}" y1="${y(0)}" y2="${y(0)}" class="grid"/>`;
    const every = Math.ceil(buckets.length / Math.max(2, Math.floor((W - padL) / 64)));
    buckets.forEach((b, i) => {
      const x = padL + i * cw + (cw - bw) / 2, h = y(0) - y(b.value);
      if (b.value > 0) s += `<path class="col" d="M${x},${y(0)}v${-Math.max(0, h - 4)}q0,-4 4,-4h${bw - 8}q4,0 4,4v${Math.max(0, h - 4)}z"/>`;
      s += `<rect class="hit" x="${padL + i * cw}" y="${padT}" width="${cw}" height="${H - padT - padB}" data-i="${i}"/>`;
      if (i % every === 0) s += `<text x="${x + bw / 2}" y="${H - 8}" class="ax" text-anchor="middle">${esc(b.short)}</text>`;
    });
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = s;
  };
  svg.onpointermove = e => {
    const r = e.target.closest && e.target.closest('.hit'); if (!r) return tip(null);
    const b = buckets[+r.dataset.i];
    svg.querySelectorAll('.hit.on').forEach(x => x.classList.remove('on')); r.classList.add('on');
    tip(`<b>${esc(b.label)}</b><br>${money(b.value)} · ${b.count} sale${b.count === 1 ? '' : 's'}`, e.clientX, e.clientY);
  };
  svg.onpointerleave = () => { tip(null); svg.querySelectorAll('.hit.on').forEach(x => x.classList.remove('on')); };
  box._ro = new ResizeObserver(draw); box._ro.observe(box);
  draw();
}
function niceMax(v) { const p = Math.pow(10, Math.floor(Math.log10(v))); const m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }
