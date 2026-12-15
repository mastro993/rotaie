// Station picker with local autocomplete (the station list is already in the browser).
import { esc, title } from './util.js';

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[.'’\-/(),]/g, ' ').replace(/\s+/g, ' ').trim();

export function searchStations(list, q, n = 8) {
  const nq = norm(q);
  if (nq.length < 2) return [];
  const toks = nq.split(' ');
  const out = [];
  for (const s of list) {
    const nn = s._n || (s._n = norm(s[1]));
    if (!toks.every(t => nn.includes(t))) continue;
    let score = Math.log1p(s[4] || 0) * 50;
    if (nn === nq) score += 1000; else if (nn.startsWith(nq)) score += 500; else if (nn.split(' ').some(w => w.startsWith(toks[0]))) score += 150;
    out.push([score, s]);
  }
  return out.sort((a, b) => b[0] - a[0]).slice(0, n).map(x => x[1]);
}

/** Creates a labelled station input. Returns { el, get value(), set(code) }. */
export function stationField({ label, placeholder = 'Station', stations, byCode, onChange }) {
  const el = document.createElement('label');
  el.className = 'field';
  el.innerHTML = `<span>${esc(label)}</span><input type="text" autocomplete="off" spellcheck="false" placeholder="${esc(placeholder)}"><button type="button" class="clear" aria-label="Clear ${esc(label)}" hidden>×</button>`;
  const input = el.querySelector('input');
  const clear = el.querySelector('.clear');
  let code = null, box = null, items = [], active = -1;
  const close = () => { box?.remove(); box = null; active = -1; };
  const choose = (s, silent = false) => {
    code = s ? s[0] : null;
    input.value = s ? title(s[1]) : '';
    clear.hidden = !s;
    close();
    if (!silent) onChange?.(code);
  };
  const render = () => {
    close();
    items = searchStations(stations, input.value);
    if (!items.length) return;
    box = document.createElement('div');
    box.className = 'suggest';
    box.setAttribute('role', 'listbox');
    box.innerHTML = items.map((s, i) => `<button type="button" role="option" data-i="${i}" aria-selected="${i === active}">${esc(title(s[1]))}</button>`).join('');
    box.addEventListener('mousedown', (e) => { const b = e.target.closest('button'); if (b) { e.preventDefault(); choose(items[Number(b.dataset.i)]); } });
    el.appendChild(box);
  };
  input.addEventListener('input', () => { code = null; clear.hidden = !input.value; active = -1; render(); });
  input.addEventListener('keydown', (e) => {
    if (!box) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      [...box.children].forEach((b, i) => b.setAttribute('aria-selected', String(i === active)));
    } else if (e.key === 'Enter') { e.preventDefault(); choose(items[Math.max(0, active)]); } else if (e.key === 'Escape') close();
  });
  input.addEventListener('blur', () => setTimeout(close, 150));
  clear.addEventListener('click', (e) => { e.preventDefault(); choose(null); input.focus(); });
  return {
    el,
    get value() { return code; },
    set(c, silent = true) { const s = c ? byCode.get(c) : null; choose(s || null, silent); },
  };
}
