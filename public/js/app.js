// Rotaie — app shell: wiring between the live store, the map and the panels.
import { api, esc, title, hm, delayChip, debounce, romeDateKey, romeTime, DELAY_LEVELS, CANCELLED, $, $$ } from './util.js';
import { LiveStore } from './live.js';
import { MapView, BASEMAPS } from './map.js';
import { trainsPanel } from './panels/trains.js';
import { detailPanel } from './panels/detail.js';
import { tripPanel } from './panels/trip.js';
import { networkPanel } from './panels/network.js';
import { linesPanel } from './panels/lines.js';
import { searchStations } from './stationfield.js';

const cfg = await api('/api/config');
const store = new LiveStore({ pushIntervalS: cfg.pushIntervalS });
const map = new MapView(document.getElementById('map'), store);

const tabHooks = new Map();
const app = {
  cfg, store, map, stations: [], stationByCode: new Map(), selectedSid: null, activeTab: 'live',
  onTab(name, fn) { if (!tabHooks.has(name)) tabHooks.set(name, []); tabHooks.get(name).push(fn); },
  openTab, toast, selectTrain, selectStation,
  syncLayerMenu() { $$('#layers-menu input').forEach(i => { i.checked = !!map.layers[i.dataset.layer]; }); },
};
window.rotaie = app; // handy from the console

// ---------- stations ----------
try {
  const { stations } = await api('/api/stations');
  app.stations = stations;
  app.stationByCode = new Map(stations.map(s => [s[0], s]));
  map.setStations(stations);
} catch (e) { console.warn('stations', e); }

// ---------- panels ----------
app.detail = detailPanel(app);
app.trains = trainsPanel(app, $('#tab-live'));
app.trip = tripPanel(app, $('#tab-trip'));
app.network = networkPanel(app, $('#tab-network'));
app.lines = linesPanel(app, $('#tab-lines'));

function openTab(name) {
  app.activeTab = name;
  $$('.tabs [role="tab"]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  for (const t of ['live', 'trip', 'network', 'lines']) $(`#tab-${t}`).hidden = t !== name;
  if (name !== 'lines' && map.layers.hotspots) { map.setLayer('hotspots', false); app.syncLayerMenu(); }
  for (const fn of tabHooks.get(name) || []) fn();
  if (window.innerWidth <= 860) $('#board').classList.remove('collapsed');
}
$$('.tabs [role="tab"]').forEach(b => b.addEventListener('click', () => openTab(b.dataset.tab)));

// ---------- selection ----------
function selectTrain(sid) {
  const m = store.metas.get(sid);
  if (!m) return;
  app.selectedSid = sid;
  map.select(sid);
  app.detail.showTrain(m.id);
  if (window.innerWidth <= 860) $('#board').classList.add('collapsed');
}
function selectStation(code) { app.detail.showStation(code); }
map.addEventListener('select-train', (e) => selectTrain(e.detail));
map.addEventListener('select-station', (e) => selectStation(e.detail));

// ---------- search ----------
const q = $('#q'), results = $('#search-results');
let searchCtrl = null, items = [], active = -1;
const runSearch = debounce(async () => {
  const text = q.value.trim();
  if (!text) { results.hidden = true; return; }
  const localSt = searchStations(app.stations, text, 6);
  const isNum = /^[A-Za-z]{0,4}\s*\d{1,5}$/.test(text);
  if (!isNum) renderResults({ trains: [], history: [], stations: localSt.map(s => ({ code: s[0], name: s[1] })) }, false);
  else renderResults({ trains: [], history: [], stations: [] }, true);
  if (!isNum) return;
  searchCtrl?.abort(); searchCtrl = new AbortController();
  try {
    const r = await api(`/api/search?q=${encodeURIComponent(text)}`, { signal: searchCtrl.signal });
    if (q.value.trim() === text) renderResults(r, false);
  } catch (e) { if (e.name !== 'AbortError') renderResults({ trains: [], history: [], stations: [] }, false, e.message); }
}, 180);

function renderResults(r, loading, error) {
  items = [];
  let html = '';
  if (r.trains.length) {
    html += '<h4>Trains today</h4>';
    for (const m of r.trains) {
      items.push({ kind: 'train', m });
      html += `<button class="result" role="option" data-i="${items.length - 1}"><span class="t">${esc(m.c)} ${esc(m.n)}</span><span class="grow">${esc(title(m.on))} – ${esc(title(m.dn))}<small>${m.s === 2 ? 'Arrived' : m.s === 0 ? `Departs ${hm(m.sd)}` : m.ns ? `Next ${esc(title(m.ns))} ${hm(m.nt)}` : 'Running'}</small></span>${delayChip(m.d, { cancelled: m.x & 1, planned: m.s === 0, short: true })}</button>`;
    }
  }
  if (r.history.length) {
    html += '<h4>Train history</h4>';
    for (const h of r.history) {
      items.push({ kind: 'number', h });
      html += `<button class="result" role="option" data-i="${items.length - 1}"><span class="t">${esc(h.cat)} ${esc(h.num)}</span><span class="grow">${esc(title(h.origin))} – ${esc(title(h.dest))}<small>${h.runs} runs recorded, last ${esc(h.last)}</small></span></button>`;
    }
  }
  if (r.stations.length) {
    html += '<h4>Stations</h4>';
    for (const s of r.stations) {
      items.push({ kind: 'station', s });
      html += `<button class="result" role="option" data-i="${items.length - 1}"><span class="grow"><b>${esc(title(s.name))}</b><small>Live board, punctuality and trains calling here</small></span></button>`;
    }
  }
  if (loading) html += '<p class="empty"><span class="spinner"></span> Looking up the train…</p>';
  else if (!items.length) html += `<p class="empty">${esc(error || 'Nothing found. Try a train number like 9519, or a station name.')}</p>`;
  results.innerHTML = html;
  results.hidden = false;
  active = -1;
}
function pick(i) {
  const it = items[i]; if (!it) return;
  results.hidden = true;
  q.blur();
  if (it.kind === 'train') selectTrain(it.m.i);
  if (it.kind === 'number') app.detail.showNumber(it.h.num, { cat: it.h.cat });
  if (it.kind === 'station') selectStation(it.s.code);
}
q.addEventListener('input', runSearch);
q.addEventListener('focus', () => { if (q.value.trim()) runSearch(); });
q.addEventListener('keydown', (e) => {
  const opts = $$('.result', results);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); if (!opts.length) return;
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
    opts.forEach((o, k) => o.setAttribute('aria-selected', String(k === active)));
    opts[active].scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') { e.preventDefault(); pick(Math.max(0, active)); } else if (e.key === 'Escape') { results.hidden = true; q.blur(); }
});
results.addEventListener('mousedown', (e) => { const b = e.target.closest('.result'); if (b) { e.preventDefault(); pick(Number(b.dataset.i)); } });
q.addEventListener('blur', () => setTimeout(() => { results.hidden = true; }, 150));
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !e.target.closest('input, textarea, select')) { e.preventDefault(); q.focus(); }
});

// ---------- header KPIs and clock ----------
function updateKpis() {
  let running = 0, onTime = 0, sum = 0, late = 0;
  for (const m of store.metas.values()) {
    if (m.s !== 1 || (m.x & 1)) continue;
    running++;
    const d = m.d ?? 0;
    if (d <= cfg.onTimeMin) onTime++;
    if (d > cfg.lateMin) late++;
    sum += Math.max(0, d);
  }
  $('#kpi-running').textContent = running ? running.toLocaleString('en') : '—';
  $('#kpi-ontime').textContent = running ? `${Math.round(onTime / running * 100)}%` : '—';
  $('#kpi-avg').textContent = running ? `${(sum / running).toFixed(1)}′` : '—';
  $('#kpi-late').textContent = running ? late.toLocaleString('en') : '—';
}
store.addEventListener('meta', debounce(updateKpis, 400));
setInterval(() => {
  const t = store.clock();
  $('#clock').textContent = hm(t);
  const pill = $('#mode-pill');
  const stale = store.mode === 'live' && (!store.connected || Date.now() - store.lastPosAt > 60000);
  pill.textContent = store.mode === 'replay' ? `Replay ${romeDateKey(t) === romeDateKey() ? '' : romeDateKey(t).slice(5).split('-').reverse().join('/')}`.trim() : stale ? 'Reconnecting' : 'Live';
  pill.className = `mode-pill${store.mode === 'replay' ? ' replay' : stale ? ' offline' : ''}`;
  if (!sliderDragging) {
    $('#tb-slider').value = String(Math.floor((t - romeTime(romeDateKey(t), '00:00')) / 60000));
    $('#tb-time').textContent = hm(t);
    if (store.mode === 'live') $('#tb-date').value = romeDateKey(t);
  }
}, 500);

// ---------- legend ----------
$('#legend').innerHTML = [...DELAY_LEVELS, CANCELLED].map(l => `<span><i style="background:${l.color}"></i>${esc(l.label)}</span>`).join('') +
  '<span><i class="ring"></i>About to depart</span><span>Arrow = moving, dot = at a station</span>';

// ---------- basemap & layers ----------
const bm = $('#basemaps');
bm.innerHTML = Object.entries(BASEMAPS).map(([k, v]) => `<button data-k="${k}" aria-pressed="${k === map.basemap}">${v.name}</button>`).join('');
bm.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  map.setBasemap(b.dataset.k);
  $$('button', bm).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
});
const layersBtn = $('#layers-btn'), layersMenu = $('#layers-menu');
layersBtn.addEventListener('click', () => { layersMenu.hidden = !layersMenu.hidden; layersBtn.setAttribute('aria-expanded', String(!layersMenu.hidden)); });
layersMenu.addEventListener('change', (e) => {
  const i = e.target.closest('input'); if (!i) return;
  map.setLayer(i.dataset.layer, i.checked);
  if (i.dataset.layer === 'hotspots' && i.checked && app.activeTab !== 'lines') openTab('lines');
});
document.addEventListener('click', (e) => { if (!e.target.closest('#map-tools')) { layersMenu.hidden = true; layersBtn.setAttribute('aria-expanded', 'false'); } });

// ---------- time machine ----------
let sliderDragging = false;
const dateEl = $('#tb-date'), slider = $('#tb-slider'), playBtn = $('#tb-play'), speedEl = $('#tb-speed'), liveBtn = $('#go-live');
dateEl.max = romeDateKey();
const replayAt = async (dateKey, minutes, opts = {}) => {
  const t = romeTime(dateKey, `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`);
  const target = Math.min(t, Date.now() - 60000);
  await store.setReplay(target, opts);
  liveBtn.setAttribute('aria-pressed', 'false');
  if (app.detail.current?.kind === 'train') app.detail.showTrain(app.detail.current.key, { fit: false, silent: true });
};
slider.addEventListener('input', () => { sliderDragging = true; const v = Number(slider.value); $('#tb-time').textContent = `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`; });
slider.addEventListener('change', async () => { sliderDragging = false; await replayAt(dateEl.value, Number(slider.value)); });
dateEl.addEventListener('change', () => { if (dateEl.value) replayAt(dateEl.value, Number(slider.value)); });
playBtn.addEventListener('click', async () => {
  if (store.mode !== 'replay') {
    await replayAt(dateEl.value || romeDateKey(), Math.max(0, Number(slider.value) - 120), { playing: true, speed: Number(speedEl.value) });
  } else store.setPlaying(!store.replay.playing);
});
speedEl.addEventListener('change', () => store.setSpeed(Number(speedEl.value)));
liveBtn.addEventListener('click', async () => {
  await store.goLive();
  liveBtn.setAttribute('aria-pressed', 'true');
  dateEl.value = romeDateKey();
});
store.addEventListener('mode', () => {
  const playing = store.mode === 'replay' && store.replay.playing;
  playBtn.textContent = playing ? '❚❚' : '▶';
  playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  if (store.mode === 'replay' && store.clock() > Date.now() - 30000) { store.goLive(); liveBtn.setAttribute('aria-pressed', 'true'); }
});

// ---------- misc ----------
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 2200);
}
$('#sheet-handle').addEventListener('click', () => {
  const b = $('#board');
  if (b.classList.contains('collapsed')) b.classList.remove('collapsed');
  else if (b.classList.contains('expanded')) { b.classList.remove('expanded'); b.classList.add('collapsed'); } else b.classList.add('expanded');
});

// keep the selected train's panel fresh when its data changes
store.addEventListener('meta', debounce(() => {
  if (app.selectedSid && store.mode === 'live' && !store.metas.has(app.selectedSid) && app.detail.current?.kind === 'train') app.selectedSid = null;
}, 1000));

// ---------- start ----------
store.start();
openTab('live');
const hash = new URLSearchParams(location.hash.slice(1));
if (hash.get('train')) app.detail.showTrain(hash.get('train'));
else if (hash.get('station')) app.detail.showStation(hash.get('station'));
