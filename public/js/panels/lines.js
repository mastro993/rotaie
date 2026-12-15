// "Lines" tab: where delay builds up (map layer + ranking) and the busiest relations.
import { api, esc, title } from '../util.js';

export function linesPanel(app, root) {
  root.innerHTML = `
    <h3>Where delay builds up</h3>
    <p class="hint">Each stretch between two consecutive stops is coloured by the delay trains gain on it on average. Thicker means more trains.</p>
    <div class="row2">
      <label class="field"><span>Period</span><select id="ldays"><option value="1">Today</option><option value="7" selected>Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></label>
      <label class="field"><span>Map layer</span><select id="lshow"><option value="on" selected>Shown</option><option value="off">Hidden</option></select></label>
    </div>
    <div class="legend-inline" style="display:flex;gap:10px;font-size:12px;color:var(--paper-dim);margin:2px 0 6px">
      <span><i class="sw" style="display:inline-block;width:18px;height:4px;background:#0B9B8A;vertical-align:middle"></i> holds time</span>
      <span><i class="sw" style="display:inline-block;width:18px;height:4px;background:#E9B000;vertical-align:middle"></i> +1.5 min</span>
      <span><i class="sw" style="display:inline-block;width:18px;height:4px;background:#E2531F;vertical-align:middle"></i> +3 min</span>
      <span><i class="sw" style="display:inline-block;width:18px;height:4px;background:#991648;vertical-align:middle"></i> +5 min or more</span>
    </div>
    <div id="lseg"><p class="empty-state"><span class="spinner"></span> Loading…</p></div>
    <h3>Busiest relations</h3>
    <p class="hint">Origin to destination, with the share of runs arriving on time. Open one to see every train on it.</p>
    <div id="lroutes"></div>`;
  const daysEl = root.querySelector('#ldays');
  const showEl = root.querySelector('#lshow');
  const nameOf = (code) => { const s = app.stationByCode.get(code); return s ? title(s[1]) : code; };
  let segs = [];

  async function load() {
    const days = Number(daysEl.value);
    const box = root.querySelector('#lseg');
    try {
      const d = await api(`/api/segments?days=${days}`);
      segs = d.segments;
      app.map.setSegments(segs, nameOf);
      app.map.setLayer('hotspots', showEl.value === 'on');
      const worst = [...segs].sort((a, b) => b.gain - a.gain).slice(0, 15);
      box.innerHTML = segs.length ? `<table class="table"><thead><tr><th>Stretch</th><th class="n">Trains</th><th class="n">Gained</th></tr></thead><tbody>
        ${worst.map((s, i) => `<tr class="click" data-i="${segs.indexOf(s)}"><td>${esc(nameOf(s.a))} – ${esc(nameOf(s.b))}</td><td class="n">${s.n}</td><td class="n">${s.gain > 0 ? '+' : ''}${s.gain}′</td></tr>`).join('')}</tbody></table>`
        : '<p class="empty-state">Not enough history for this period yet.</p>';
      box.querySelectorAll('tr.click').forEach(tr => tr.addEventListener('click', () => {
        const s = segs[Number(tr.dataset.i)];
        app.map.fitTo([s.ca, s.cb], { maxZoom: 10 });
        app.detail.showSegment({ a: s.a, b: s.b, from: nameOf(s.a), to: nameOf(s.b) }, Math.max(days, 7));
      }));
    } catch (e) { box.innerHTML = `<p class="empty-state">${esc(e.message)}</p>`; }
    try {
      const r = await api(`/api/routes?days=${Math.max(days, 7)}`);
      root.querySelector('#lroutes').innerHTML = r.routes.length ? `<table class="table"><thead><tr><th>Relation</th><th class="n">Runs</th><th class="n">On time</th><th class="n">Avg</th></tr></thead><tbody>
        ${r.routes.map(x => `<tr class="click" data-oc="${esc(x.oc)}" data-dc="${esc(x.dc)}"><td>${esc(title(x.origin))} – ${esc(title(x.dest))}</td><td class="n">${x.runs}</td><td class="n">${x.onTime != null ? `${x.onTime}%` : '—'}</td><td class="n">${x.avg != null ? `${x.avg}′` : '—'}</td></tr>`).join('')}</tbody></table>`
        : '<p class="empty-state">No relations recorded yet.</p>';
      root.querySelectorAll('#lroutes tr.click').forEach(tr => tr.addEventListener('click', () => { app.trip.set({ from: tr.dataset.oc, to: tr.dataset.dc }); app.openTab('trip'); }));
    } catch { /* ignore */ }
  }
  daysEl.addEventListener('change', load);
  showEl.addEventListener('change', () => { app.map.setLayer('hotspots', showEl.value === 'on'); app.syncLayerMenu(); });
  app.map.addEventListener('select-segment', (e) => {
    const p = e.detail;
    app.detail.showSegment({ a: p.a, b: p.b, from: p.from, to: p.to }, Math.max(Number(daysEl.value), 7));
  });
  let loaded = false;
  app.onTab('lines', () => { if (!loaded) { loaded = true; load(); } else app.map.setLayer('hotspots', showEl.value === 'on'); app.syncLayerMenu(); });
  return { load };
}
