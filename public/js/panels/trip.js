// "Plan a trip" tab: direct trains between two stations with live status, history and risk.
import { api, esc, title, hm, delayChip, duration, romeDateKey, WEEKDAYS, WEEKDAY_NAMES } from '../util.js';
import { stationField } from '../stationfield.js';
import { bars } from '../charts.js';

const RISK_TEXT = { low: 'Low risk', medium: 'Some risk', high: 'High risk', unknown: 'Not enough data' };

export function tripPanel(app, root) {
  const now = new Date();
  root.innerHTML = `
    <h3>Plan a trip</h3>
    <p class="hint">Direct trains between two stations, with how they performed on this stretch over recent weeks.</p>
    <div id="tf"></div>
    <div class="row3">
      <label class="field"><span>Day</span><input type="date" id="tdate"></label>
      <label class="field"><span>From time</span><input type="time" id="ttime"></label>
    </div>
    <div class="row2">
      <label class="field"><span>History window</span><select id="tdays"><option value="14">2 weeks</option><option value="28" selected>4 weeks</option><option value="60">2 months</option><option value="120">4 months</option></select></label>
      <div class="field"><span>&nbsp;</span><button class="btn" id="tgo">Find trains</button></div>
    </div>
    <div id="tres"></div>`;
  const tf = root.querySelector('#tf');
  const from = stationField({ label: 'From', placeholder: 'Departure station', stations: app.stations, byCode: app.stationByCode });
  const swap = document.createElement('button'); swap.className = 'swap'; swap.type = 'button'; swap.textContent = '⇅'; swap.setAttribute('aria-label', 'Swap stations');
  const to = stationField({ label: 'To', placeholder: 'Arrival station', stations: app.stations, byCode: app.stationByCode });
  tf.style.display = 'grid';
  tf.append(from.el, swap, to.el);
  const dateEl = root.querySelector('#tdate'), timeEl = root.querySelector('#ttime'), daysEl = root.querySelector('#tdays');
  dateEl.value = romeDateKey();
  timeEl.value = hm(now.getTime());
  swap.addEventListener('click', () => { const a = from.value, b = to.value; from.set(b); to.set(a); });
  root.querySelector('#tgo').addEventListener('click', run);
  const out = root.querySelector('#tres');
  let last = null;

  async function run() {
    if (!from.value || !to.value) { out.innerHTML = '<p class="empty-state">Choose a departure and an arrival station.</p>'; return; }
    if (from.value === to.value) { out.innerHTML = '<p class="empty-state">Departure and arrival are the same station.</p>'; return; }
    out.innerHTML = '<p class="empty-state"><span class="spinner"></span> Looking up trains and their history…</p>';
    const qs = new URLSearchParams({ from: from.value, to: to.value, date: dateEl.value, time: timeEl.value || '00:00', days: daysEl.value });
    let d;
    try { d = await api(`/api/trip?${qs}`); } catch (e) { out.innerHTML = `<p class="empty-state">${esc(e.message)}</p>`; return; }
    last = d;
    render(d);
  }

  function render(d) {
    const s = d.summary;
    const wd = (new Date(`${d.date}T12:00:00Z`).getUTCDay() + 6) % 7;
    const isToday = d.date === romeDateKey();
    const trains = d.trains;
    out.innerHTML = `
      <h3>${esc(title(d.from.name))} → ${esc(title(d.to.name))}</h3>
      ${s.runs ? `<div class="kv">
        <div><span class="v">${s.onTime != null ? `${s.onTime}%` : '—'}</span><span class="k">arrive on time</span></div>
        <div><span class="v">${s.p90 != null ? `${s.p90}′` : '—'}</span><span class="k">9 in 10 arrive within</span></div>
        <div><span class="v">${s.cancelRate ?? 0}%</span><span class="k">cancelled</span></div></div>
        <p class="hint">${s.runs.toLocaleString('en')} journeys on this stretch in the last ${d.days} days. Delay ${s.avgGain > 0 ? `grows by ${s.avgGain} min` : 'does not grow'} on average between the two stations.</p>
        <p class="hint" style="margin-bottom:2px">Average arrival delay by departure hour</p><div id="thour"></div>` : `<p class="hint">No history for this stretch yet${trains.length ? ', showing today’s trains only' : ''}.</p>`}
      <div class="list-head"><strong>${trains.length} direct train${trains.length === 1 ? '' : 's'} ${isToday ? 'from' : 'usually running from'} ${esc(d.time)}</strong></div>
      ${trains.length ? trains.map((t, i) => tripRow(t, i, wd)).join('') : '<p class="empty-state">No direct trains found. Try an earlier time, a longer history window, or nearby stations.</p>'}
      ${d.solutions?.length ? `<h3>Official timetable, including changes</h3>${d.solutions.map(solutionHtml).join('')}` : ''}`;
    if (s.runs) {
      out.querySelector('#thour').appendChild(bars(d.byHour.map(b => ({
        value: b.avg, tick: b.h % 3 === 0 ? String(b.h) : '',
        tip: b.n ? `<b>Leaving ${b.h}:00–${b.h + 1}:00</b><br>${b.avg} min average arrival delay<br>${b.late}% late, ${b.n} journeys` : `${b.h}:00 no trains`,
      })), { unit: '′', ariaLabel: 'Average arrival delay by departure hour' }));
    }
    out.querySelectorAll('.trip').forEach(row => row.addEventListener('click', () => {
      const t = trains[Number(row.dataset.i)];
      if (t.live?.sid) app.selectTrain(t.live.sid);
      else if (t.live?.runId) app.detail.showTrain(t.live.runId);
      else app.detail.showNumber(t.num, { cat: t.cat });
    }));
  }

  function tripRow(t, i, wd) {
    const s = t.stats;
    const L = t.live;
    const depEst = L && L.depEst && L.depSched && L.depEst - L.depSched >= 60000 ? hm(L.depEst) : null;
    const arrEst = L && L.arrEst && L.arrSched && L.arrEst - L.arrSched >= 60000 ? hm(L.arrEst) : null;
    const status = L ? (L.cancelled ? delayChip(0, { cancelled: true }) : L.status === 'planned' ? delayChip(L.delay, { planned: true, short: true }) : delayChip(L.delay, { short: true })) : '';
    const wdays = t.weekdays ? `<span class="wd" title="Days it ran in the window">${t.weekdays.map((n, k) => `<i class="${n ? 'on' : ''}${k === wd ? ' today' : ''}" title="${WEEKDAY_NAMES[k]}: ${n} run${n === 1 ? '' : 's'}">${WEEKDAYS[k]}</i>`).join('')}</span>` : '';
    return `<div class="trip" data-i="${i}" tabindex="0" role="button">
      <div class="times">${esc(t.dep || '—')}${depEst ? `<span class="est">exp. ${depEst}</span>` : ''}<br><span class="arr">${esc(t.arr || '—')}</span>${arrEst ? `<span class="est">exp. ${arrEst}</span>` : ''}</div>
      <div class="what"><b>${esc(t.cat)} ${esc(t.num)}</b> ${status}
        <small>${esc(title(t.origin))} – ${esc(title(t.dest))}</small>
        <small>${duration(t.duration)}${L?.platform ? `, platform ${esc(L.platform)}` : ''}</small></div>
      <div><span class="risk risk-${t.risk.level}" title="${esc(t.risk.label)}">${RISK_TEXT[t.risk.level]}</span></div>
      <div class="stats">${s ? `<span><b>${s.onTime != null ? `${s.onTime}%` : '—'}</b> on time</span><span>usually <b>${s.median ?? 0} min</b> late, bad days <b>${s.p90 ?? 0} min</b></span>${s.cancelled ? `<span><b>${s.cancelRate}%</b> cancelled</span>` : ''}` : '<span>No history yet</span>'} ${wdays}</div>
    </div>`;
  }

  function solutionHtml(sol) {
    return `<div class="trip" style="cursor:default">
      <div class="times">${hm(Date.parse(sol.legs[0]?.dep))}<br><span class="arr">${hm(Date.parse(sol.legs.at(-1)?.arr))}</span></div>
      <div class="what">${sol.legs.map(l => `<b>${esc(l.cat)} ${esc(l.num)}</b> <small>${esc(title(l.from))} ${hm(Date.parse(l.dep))} – ${esc(title(l.to))} ${hm(Date.parse(l.arr))}${l.stats ? `, ${l.stats.onTime}% on time` : ''}</small>`).join('')}
        <small>${sol.legs.length > 1 ? `${sol.legs.length - 1} change${sol.legs.length > 2 ? 's' : ''}, ` : ''}${esc(sol.duration || '')}</small></div>
      <div>${sol.legs.map(l => `<span class="risk risk-${l.risk.level}">${RISK_TEXT[l.risk.level]}</span>`).join('<br>')}</div>
    </div>`;
  }

  return {
    set({ from: f, to: t }) { if (f) from.set(f); if (t) to.set(t); if (from.value && to.value) run(); },
    run,
  };
}
