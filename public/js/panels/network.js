// "Network" tab: punctuality of the whole network, now and for any past day.
import { api, esc, title, delayChip, level, DELAY_LEVELS, CANCELLED, romeDateKey, dayShort, dayLabel } from '../util.js';
import { bars, line, shareBar } from '../charts.js';

const GROUP_NAMES = { trenitalia: 'Trenitalia', tper: 'Trenitalia Tper', trenord: 'Trenord', italo: 'Italo', other: 'Other' };
const HIST_COLORS = ['#0B9B8A', '#5DB9AD', '#E9B000', '#E2531F', '#991648', '#5E0E2C'];

export function networkPanel(app, root) {
  root.innerHTML = `
    <h3>Network punctuality</h3>
    <div class="row2"><label class="field"><span>Day</span><input type="date" id="ndate"></label></div>
    <div id="nbody"><p class="empty-state"><span class="spinner"></span> Loading…</p></div>`;
  const dateEl = root.querySelector('#ndate');
  dateEl.value = romeDateKey();
  dateEl.max = romeDateKey();
  dateEl.addEventListener('change', load);
  const body = root.querySelector('#nbody');
  let timer = null, trend = null;

  async function load() {
    clearTimeout(timer);
    let d;
    try {
      [d, trend] = await Promise.all([api(`/api/overview?date=${dateEl.value}`), trend ? Promise.resolve(trend) : api('/api/trend?days=30')]);
    } catch (e) { body.innerHTML = `<p class="empty-state">${esc(e.message)}</p>`; return; }
    render(d);
    if (dateEl.value === romeDateKey() && app.activeTab === 'network') timer = setTimeout(load, 60000);
  }

  function render(d) {
    const s = d.summary;
    const isToday = d.date === romeDateKey();
    const now = d.now;
    body.innerHTML = `
      ${now ? `<h3>Right now</h3><div class="kv">
        <div><span class="v">${now.running.toLocaleString('en')}</span><span class="k">trains running${now.network?.running ? ` (RFI counts ${now.network.running.toLocaleString('en')})` : ''}</span></div>
        <div><span class="v">${now.onTime != null ? `${now.onTime}%` : '—'}</span><span class="k">within 5 min of schedule</span></div>
        <div><span class="v">${now.late15}</span><span class="k">running 15+ min late</span></div></div>` : ''}
      <h3>${isToday ? 'Arrived so far today' : dayLabel(d.date)}</h3>
      ${s.measured ? `<div class="kv">
        <div><span class="v">${s.onTime}%</span><span class="k">arrived on time (within 5 min)</span></div>
        <div><span class="v">${s.within15}%</span><span class="k">within 15 minutes</span></div>
        <div><span class="v">${s.cancelled}</span><span class="k">cancelled (${s.cancelRate}%)</span></div></div>
        <p class="hint">${s.measured.toLocaleString('en')} completed runs. Median delay ${s.median} min, 9 in 10 within ${s.p90} min${s.partial ? `, ${s.partial} partially cancelled` : ''}.</p>
        <div id="nhist"></div>
        <h3>By hour of arrival</h3><p class="hint">Average delay at the final stop, in minutes.</p><div id="nhour"></div>
        <h3>By operator</h3>${table(d.byGroup, k => GROUP_NAMES[k] || k)}
        <h3>By category</h3>${table(d.byCategory, k => k)}` : '<p class="empty-state">No completed runs recorded for this day yet.</p>'}
      ${trend?.days?.length > 1 ? '<h3>Last 30 days</h3><p class="hint">Share of runs arriving on time, per day.</p><div id="ntrend"></div>' : ''}
      ${now?.worstNow?.length ? `<h3>Most delayed right now</h3><div class="rows">${now.worstNow.map(m => `<button class="trow" data-sid="${m.i}"><span class="tn">${esc(m.c)} ${esc(m.n)}</span><span class="route"><b>${esc(title(m.on))} – ${esc(title(m.dn))}</b><span>${m.ld ? `Last seen ${esc(title(m.ld))}` : ''}</span></span><span class="right">${delayChip(m.d, { short: true })}</span></button>`).join('')}</div>` : ''}
      ${d.worst?.length ? `<h3>${isToday ? 'Worst delays today' : 'Worst delays that day'}</h3><table class="table"><tbody>${d.worst.map(w => `<tr class="click" data-id="${esc(w.id)}"><td><b>${esc(w.cat)} ${esc(w.num)}</b><br><span style="color:var(--paper-dim)">${esc(title(w.origin))} – ${esc(title(w.dest))}</span></td><td class="n">${delayChip(w.delay, { short: true })}</td></tr>`).join('')}</tbody></table>` : ''}
      ${d.cancelled?.length ? `<h3>Cancelled</h3><table class="table"><tbody>${d.cancelled.map(w => `<tr class="click" data-id="${esc(w.id)}"><td><b>${esc(w.cat)} ${esc(w.num)}</b> ${esc(w.dep || '')}</td><td>${esc(title(w.origin))} – ${esc(title(w.dest))}</td></tr>`).join('')}</tbody></table>` : ''}`;
    if (s.measured) {
      const total = d.histogram.reduce((a, h) => a + h.n, 0) || 1;
      const hist = document.createElement('div');
      hist.appendChild(shareBar(d.histogram.map((h, i) => ({ value: h.n, color: HIST_COLORS[i], label: `${h.label} min` })), { ariaLabel: 'Arrival delay distribution' }));
      const legend = document.createElement('div');
      legend.className = 'hist-legend';
      legend.innerHTML = d.histogram.map((h, i) => `<span><i style="background:${HIST_COLORS[i]}"></i>${esc(h.label)} min <b>${Math.round(h.n / total * 100)}%</b></span>`).join('');
      hist.appendChild(legend);
      body.querySelector('#nhist').appendChild(hist);
      body.querySelector('#nhour').appendChild(bars(d.byHour.map(b => ({
        value: b.avg, color: b.avg != null ? level(Math.round(b.avg)).color : undefined, tick: b.h % 3 === 0 ? String(b.h) : '',
        tip: b.n ? `<b>${b.h}:00–${b.h + 1}:00</b><br>${b.avg} min average<br>${b.late}% late, ${b.n} runs` : `${b.h}:00 no arrivals`,
      })), { unit: '′', ariaLabel: 'Average delay by hour' }));
    }
    if (trend?.days?.length > 1) {
      const pts = trend.days.map((x, i) => ({ x: i, y: x.onTime, tip: `<b>${dayShort(x.date)}</b><br>${x.onTime != null ? `${x.onTime}%` : '—'} on time<br>${x.avg ?? '—'} min average, ${x.cancelled} cancelled` }));
      body.querySelector('#ntrend').appendChild(line(pts, { unit: '%', ariaLabel: 'On-time share per day', xTicks: [{ x: 0, label: dayShort(trend.days[0].date) }, { x: pts.length - 1, label: dayShort(trend.days.at(-1).date) }] }));
    }
    body.querySelectorAll('.trow').forEach(b => b.addEventListener('click', () => app.selectTrain(Number(b.dataset.sid))));
    body.querySelectorAll('tr.click').forEach(tr => tr.addEventListener('click', () => app.detail.showTrain(tr.dataset.id)));
  }

  function table(rows, name) {
    return `<table class="table"><thead><tr><th></th><th class="n">Runs</th><th class="n">On time</th><th class="n">Avg</th><th class="n">Canc.</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${esc(name(r.key))}</td><td class="n">${r.runs}</td><td class="n">${r.onTime != null ? `${r.onTime}%` : '—'}</td><td class="n">${r.avg != null ? `${r.avg}′` : '—'}</td><td class="n">${r.cancelled}</td></tr>`).join('')}</tbody></table>`;
  }

  app.onTab('network', load);
  return { load };
}

export { DELAY_LEVELS, CANCELLED };
