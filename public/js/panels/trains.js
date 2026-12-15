// "Trains" tab: filters (operator, category, delay, status, stations) and the live list.
import { esc, title, hm, delayChip, level, DELAY_LEVELS, CANCELLED, debounce } from '../util.js';
import { stationField } from '../stationfield.js';

const GROUPS = [['trenitalia', 'Trenitalia'], ['tper', 'Tper'], ['trenord', 'Trenord'], ['italo', 'Italo'], ['other', 'Other']];
const CATS = ['FR', 'FA', 'FB', 'ITA', 'IC', 'ICN', 'EC', 'EN', 'RV', 'REG'];
const LEVELS = [['ok', 'On time'], ['warn', '6–15 min'], ['late', '16–30 min'], ['bad', 'Over 30 min'], ['cancelled', 'Cancelled']];
const LEVEL_COLOR = Object.fromEntries([...DELAY_LEVELS, CANCELLED].map(l => [l.key, l.color]));

export function trainsPanel(app, root) {
  const f = app.filters = { groups: new Set(), cats: new Set(), levels: new Set(), status: 'all', calling: null, origin: null, dest: null, inView: false };
  let sort = 'delay', limit = 120;

  root.innerHTML = `
    <button class="filters-toggle" aria-expanded="true" id="ft">Filters <span class="count" id="fcount"></span></button>
    <div id="fbody">
      <div class="filter-group"><span class="lbl">Operator</span><div class="chips" data-f="groups">${GROUPS.map(([k, n]) => `<button class="fchip" data-v="${k}" aria-pressed="false">${n}</button>`).join('')}</div></div>
      <div class="filter-group"><span class="lbl">Category</span><div class="chips" data-f="cats">${CATS.map(c => `<button class="fchip" data-v="${c}" aria-pressed="false">${c}</button>`).join('')}</div></div>
      <div class="filter-group"><span class="lbl">Delay</span><div class="chips" data-f="levels">${LEVELS.map(([k, n]) => `<button class="fchip" data-v="${k}" aria-pressed="false"><i class="sw" style="background:${LEVEL_COLOR[k]}"></i>${n}</button>`).join('')}</div></div>
      <div class="filter-group"><span class="lbl">Status</span><div class="chips" data-f="status">
        <button class="fchip" data-v="all" aria-pressed="true">All</button><button class="fchip" data-v="running" aria-pressed="false">Running</button><button class="fchip" data-v="waiting" aria-pressed="false">About to depart</button></div></div>
      <div id="st-fields"></div>
      <div class="row2"><label class="fchip" style="justify-self:start"><input type="checkbox" id="inview" style="margin:0"> Only trains in map view</label>
      <button class="linkish" id="reset" style="justify-self:end">Clear filters</button></div>
    </div>
    <div class="list-head"><strong id="lcount">—</strong>
      <select class="inline" id="sort" aria-label="Sort trains"><option value="delay">Most delayed first</option><option value="next">Next arrival first</option><option value="num">By train number</option><option value="dep">By departure time</option></select></div>
    <div class="rows" id="rows"></div>`;

  if (window.innerWidth <= 860) { root.querySelector('#fbody').hidden = true; root.querySelector('#ft').setAttribute('aria-expanded', 'false'); }
  const fields = root.querySelector('#st-fields');
  const mk = (label, key) => {
    const s = stationField({ label, placeholder: 'Any station', stations: app.stations, byCode: app.stationByCode, onChange: (code) => { f[key] = code; changed(); } });
    fields.appendChild(s.el);
    return s;
  };
  const calling = mk('Calling at', 'calling');
  const row = document.createElement('div'); row.className = 'row2'; fields.appendChild(row);
  const origin = stationField({ label: 'Departing from', placeholder: 'Origin', stations: app.stations, byCode: app.stationByCode, onChange: (c) => { f.origin = c; changed(); } });
  const dest = stationField({ label: 'Arriving at', placeholder: 'Destination', stations: app.stations, byCode: app.stationByCode, onChange: (c) => { f.dest = c; changed(); } });
  row.append(origin.el, dest.el);
  app.stationFilters = { calling, origin, dest };

  root.querySelectorAll('.chips').forEach(group => group.addEventListener('click', (e) => {
    const b = e.target.closest('.fchip'); if (!b) return;
    const key = group.dataset.f, v = b.dataset.v;
    if (key === 'status') { f.status = v; group.querySelectorAll('.fchip').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }
    else { f[key].has(v) ? f[key].delete(v) : f[key].add(v); b.setAttribute('aria-pressed', String(f[key].has(v))); }
    changed();
  }));
  root.querySelector('#ft').addEventListener('click', (e) => {
    const body = root.querySelector('#fbody'); const open = body.hidden; body.hidden = !open; e.currentTarget.setAttribute('aria-expanded', String(open));
  });
  root.querySelector('#inview').addEventListener('change', (e) => { f.inView = e.target.checked; renderList(); });
  root.querySelector('#sort').addEventListener('change', (e) => { sort = e.target.value; renderList(); });
  root.querySelector('#reset').addEventListener('click', () => {
    f.groups.clear(); f.cats.clear(); f.levels.clear(); f.status = 'all'; f.calling = f.origin = f.dest = null;
    calling.set(null); origin.set(null); dest.set(null);
    root.querySelectorAll('.fchip[data-v]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === 'all')));
    changed();
  });

  const match = (m) => {
    if (f.groups.size && !f.groups.has(m.g)) return false;
    if (f.cats.size && !f.cats.has(m.c)) return false;
    if (f.levels.size && !f.levels.has(level(m.d, m.x & 1).key)) return false;
    if (f.status === 'running' && m.s !== 1) return false;
    if (f.status === 'waiting' && m.s !== 0) return false;
    if (f.calling && !(m.st || []).includes(f.calling)) return false;
    if (f.origin && m.oc !== f.origin && (m.st || [])[0] !== f.origin) return false;
    if (f.dest && m.dc !== f.dest && (m.st || []).at(-1) !== f.dest) return false;
    return true;
  };
  app.matchTrain = match;

  function changed() {
    const n = f.groups.size + f.cats.size + f.levels.size + (f.status !== 'all') + !!f.calling + !!f.origin + !!f.dest;
    root.querySelector('#fcount').textContent = n ? `${n} active` : '';
    app.map.setFilter(match);
    limit = 120;
    renderList();
  }

  function renderList() {
    const rt = app.store.renderTime();
    const b = f.inView ? app.map.bounds() : null;
    let list = [...app.store.metas.values()].filter(m => match(m) && (m.s <= 1 || app.store.pos.has(m.i)));
    if (b) list = list.filter(m => { const p = app.store.sample(m.i, rt); return p && b.contains([p.lon, p.lat]); });
    const cmp = {
      delay: (a, z) => (z.x & 1) - (a.x & 1) || (z.d ?? 0) - (a.d ?? 0),
      next: (a, z) => (a.nt ?? Infinity) - (z.nt ?? Infinity),
      num: (a, z) => Number(a.n) - Number(z.n),
      dep: (a, z) => (a.sd ?? 0) - (z.sd ?? 0),
    }[sort];
    list.sort(cmp);
    root.querySelector('#lcount').textContent = `${list.length.toLocaleString('en')} train${list.length === 1 ? '' : 's'}`;
    const rows = root.querySelector('#rows');
    if (!list.length) {
      rows.innerHTML = `<p class="empty-state" style="padding:12px 16px">${app.store.metas.size ? 'No train matches these filters. Clear a filter or zoom out.' : 'Waiting for the first trains… the collector needs a minute after starting.'}</p>`;
      return;
    }
    rows.innerHTML = list.slice(0, limit).map(m => {
      const planned = m.s === 0;
      const next = m.ns ? `${planned ? 'Departs' : 'Next'} <span class="t">${hm(m.nt)}</span> ${esc(title(m.ns))}${m.np ? ` · pl. ${esc(m.np)}` : ''}` : (m.s === 2 ? 'Arrived' : '');
      return `<button class="trow${m.i === app.selectedSid ? ' sel' : ''}" data-sid="${m.i}">
        <span class="tn">${esc(m.c)} ${esc(m.n)}<small>${esc(opName(m))}</small></span>
        <span class="route"><b>${esc(title(m.on))} – ${esc(title(m.dn))}</b><span>${next}</span></span>
        <span class="right">${delayChip(m.d, { cancelled: m.x & 1, planned, short: true })}</span></button>`;
    }).join('') + (list.length > limit ? `<button class="btn ghost more" id="more">Show ${Math.min(120, list.length - limit)} more</button>` : '');
    rows.querySelector('#more')?.addEventListener('click', () => { limit += 120; renderList(); });
  }
  root.querySelector('#rows').addEventListener('click', (e) => { const r = e.target.closest('.trow'); if (r) app.selectTrain(Number(r.dataset.sid)); });

  const opName = (m) => ({ trenitalia: 'Trenitalia', tper: 'Tper', trenord: 'Trenord', italo: 'Italo', other: 'Other' }[m.g] || '');
  const throttled = debounce(renderList, 700);
  app.store.addEventListener('meta', throttled);
  app.map.map.on('moveend', () => { if (f.inView) renderList(); });
  app.onTab('live', renderList);
  changed();
  return { refresh: renderList, setStationFilter(kind, code) { f[kind] = code; ({ calling, origin, dest })[kind].set(code); changed(); } };
}
