// Ideas: an inspiration board of pictures, with a full-screen viewer.

import { $, esc, money, safeUrl, niceDate } from '../util.js';
import { S, byId } from '../store.js';
import { imgSrc, openModal } from '../ui.js';
import { IDEA_STATES } from '../forms.js';

let filter = 'all', built = false;

function mount() {
  if (built) return; built = true;
  $('#t-ideas .body').innerHTML = `<div class="chips" id="idF"></div><div class="board mt" id="idG"></div>`;
  $('#idF').onclick = e => { const b = e.target.closest('.chip'); if (b) { filter = b.dataset.v; renderIdeas(); } };
}
export function renderIdeas() {
  mount();
  const count = v => S.ideas.filter(i => v === 'all' || (i.status || 'idea') === v).length;
  $('#idF').innerHTML = [['all', 'All'], ...IDEA_STATES].map(([v, l]) => `<button class="chip" data-v="${v}" aria-pressed="${v === filter}">${l} <small>${count(v)}</small></button>`).join('');
  const list = S.ideas.filter(i => filter === 'all' || (i.status || 'idea') === filter).sort((a, b) => b.createdAt - a.createdAt);
  $('#idG').innerHTML = list.map(i => `<figure class="idea">
      <button class="imgbtn" data-act="idea-view" data-id="${esc(i.id)}" aria-label="View ${esc(i.title || 'idea')}">${imgSrc(i) ? `<img src="${esc(imgSrc(i))}" alt="${esc(i.title)}" loading="lazy">` : '<span class="noimg">No picture</span>'}</button>
      <figcaption><div class="row between"><b>${esc(i.title || 'Untitled')}</b><span class="tag">${esc((IDEA_STATES.find(s => s[0] === (i.status || 'idea')) || IDEA_STATES[0])[1])}</span></div>
      ${i.note ? `<p class="small">${esc(i.note)}</p>` : ''}
      <div class="row acts"><button class="btn sm" data-act="idea-stock" data-id="${esc(i.id)}">→ Stock</button><button class="btn sm ghost" data-act="idea-edit" data-id="${esc(i.id)}">Edit</button><button class="btn sm ghost danger" data-act="idea-del" data-id="${esc(i.id)}" aria-label="Delete idea">✕</button></div></figcaption></figure>`).join('')
    || `<div class="emptyhero"><b>Your ideas board is empty</b><p>Found a nice shirt, tie or belt online? Save a screenshot here to make it yourself or bring it into stock.</p><button class="btn pri" data-act="idea-new">+ Add picture</button></div>`;
}
export function ideaView(id) {
  const i = byId('ideas', id); if (!i) return;
  openModal(i.title || 'Idea', `<div class="lightbox">${imgSrc(i) ? `<img src="${esc(imgSrc(i))}" alt="${esc(i.title)}">` : ''}</div>
    ${i.note ? `<p>${esc(i.note)}</p>` : ''}<p class="muted">Saved ${niceDate(new Date(i.createdAt).toISOString().slice(0, 10))}${i.price ? ' · sell at ' + money(i.price) : ''}${safeUrl(i.link) ? ` · <a href="${esc(i.link)}" target="_blank" rel="noopener noreferrer">where you found it ↗</a>` : ''}</p>
    <div class="row"><button class="btn pri" data-act="idea-stock" data-id="${esc(i.id)}">→ Bring to stock</button><button class="btn" data-act="idea-edit" data-id="${esc(i.id)}">Edit</button></div>`, { wide: true });
}
