// Right-hand sheet: train, station, train-number history and segment views.
import { api, esc, title, hm, delayText, delayChip, level, DELAY_LEVELS, duration, dayShort, WEEKDAYS } from '../util.js';
import { bars, line } from '../charts.js';

export function detailPanel(app) {
  const el = document.getElementById('detail');
  let current = null; // { kind, key }
  let timer = null;
  let ctrl = null;

  const open = () => { el.hidden = false; document.body.classList.add('has-detail'); };
  const close = () => {
    el.hidden = true; document.body.classList.remove('has-detail');
    current = null; clearInterval(timer);
    app.map.select(null); app.map.showRoute(null); app.map.follow = false; app.selectedSid = null;
    history.replaceState(null, '', location.pathname);
  };
  const head = (inner) => `<div class="d-head"><button class="close" aria-label="Close">×</button>${inner}</div>`;
  const loading = (label) => { el.innerHTML = head(`<p class="d-title">${esc(label)}</p><p class="d-sub"><span class="spinner"></span> Loading…</p>`); el.querySelector('.close').onclick = close; open(); };
  const fail = (label, err) => { el.innerHTML = head(`<p class="d-title">${esc(label)}</p>`) + `<div class="d-body"><p class="empty-state">${esc(err.message)}</p></div>`; el.querySelector('.close').onclick = close; };

  // ---------------- train ----------------
  async function showTrain(id, { fit = true, silent = false } = {}) {
    current = { kind: 'train', key: id };
    clearInterval(timer);
    if (!silent) loading('Train');
    ctrl?.abort(); ctrl = new AbortController();
    const replayT = app.store.mode === 'replay' ? `?t=${Math.round(app.store.clock())}` : '';
    let d;
    try { d = await api(`/api/train/${encodeURIComponent(id)}${replayT}`, { signal: ctrl.signal }); } catch (e) { if (e.name !== 'AbortError') fail('Train', e); return; }
    if (current?.key !== id) return;
    renderTrain(d, fit);
    history.replaceState(null, '', `#train=${encodeURIComponent(id)}`);
    if (d.live) timer = setInterval(() => showTrain(id, { fit: false, silent: true }), 30000);
  }

  function renderTrain(d, fit) {
    const prevScroll = el.querySelector('.d-body')?.scrollTop || 0;
    const sameTrain = el.dataset.train === d.id;
    el.dataset.train = d.id;
    const lv = level(d.delay, d.cancelled);
    const statusLine = {
      planned: d.stops[0] ? `Departs ${hm(d.stops[0].estDep ?? d.stops[0].schedDep)} from ${title(d.stops[0].name)}` : 'Not departed yet',
      running: d.nextStop >= 0 ? `Next stop ${title(d.stops[d.nextStop].name)} at ${hm(d.stops[d.nextStop].estArr ?? d.stops[d.nextStop].estDep)}` : 'Running',
      arrived: `Arrived ${hm(d.stops.at(-1)?.actArr ?? d.stops.at(-1)?.estArr)}`,
      cancelled: 'Cancelled', unknown: 'No recent updates',
    }[d.status] || '';
    const seen = d.lastDet ? `Last detected at ${title(d.lastDet.name)}, ${hm(d.lastDet.t)}` : '';
    app.selectedSid = d.sid;
    if (d.sid) app.map.select(d.sid);
    app.map.showRoute(d);
    if (fit && d.geometry.coords.length) app.map.fitTo(d.geometry.coords);

    el.innerHTML = head(`
      <p class="d-title">${esc(d.cat)} ${esc(d.num)}<small>${esc(d.catName !== d.cat ? d.catName : '')}</small></p>
      <div class="d-route">${esc(title(d.origin.name))}<span class="arrow">→</span>${esc(title(d.dest.name))}</div>
      <div class="d-sub">${esc(d.operator)}${d.division ? `, ${esc(d.division)}` : ''}${d.duration ? ` · ${esc(d.duration)} h journey` : ''}${d.orientation ? ` · ${esc(d.orientation)}` : ''}</div>
      <div class="d-status">${delayChip(d.delay, { cancelled: d.cancelled, planned: d.status === 'planned' })}<span>${esc(statusLine)}</span></div>
      ${seen ? `<div class="d-sub">${esc(seen)}${d.updatedAt ? `. Updated ${hm(d.updatedAt)}` : ''}</div>` : ''}
      <div class="d-actions">
        ${d.live && d.sid ? `<button data-act="follow" aria-pressed="${app.map.follow}">Follow on map</button>` : ''}
        <button data-act="fit">Show whole route</button>
        <button data-act="history">Full history</button>
        <button data-act="share">Copy link</button>
      </div>`) + `<div class="d-body">
        ${d.notes?.length ? `<p class="notes${d.cancelled ? ' cancelled' : ''}">${d.notes.map(esc).join('<br>')}</p>` : ''}
        <h4>Stops</h4>
        <ol class="stops">${stopsHtml(d)}</ol>
        ${d.delaySeries.length > 1 ? `<h4>Delay during the journey</h4><div id="dchart"></div>` : ''}
        <h4>Last 30 days</h4>
        ${historyHtml(d.history)}
        <div id="hstrip"></div>
      </div>`;
    el.querySelector('.close').onclick = close;
    el.querySelectorAll('.d-actions button').forEach(b => b.addEventListener('click', () => {
      const a = b.dataset.act;
      if (a === 'follow') { app.map.follow = !app.map.follow; b.setAttribute('aria-pressed', String(app.map.follow)); if (app.map.follow && app.map.selectedPos) app.map.flyTo(app.map.selectedPos, 11); }
      if (a === 'fit') app.map.fitTo(d.geometry.coords);
      if (a === 'history') showNumber(d.num, { cat: d.cat });
      if (a === 'share') { navigator.clipboard?.writeText(location.href).then(() => app.toast('Link copied')); }
    }));
    app.map.addEventListener('follow', () => el.querySelector('[data-act="follow"]')?.setAttribute('aria-pressed', 'false'), { once: true });
    if (d.delaySeries.length > 1) {
      const pts = d.delaySeries.map(([t, v, place]) => ({ x: t, y: v, tip: `<b>${hm(t)}</b> ${delayText(v)}${place ? `<br>${esc(title(place))}` : ''}` }));
      const t0 = pts[0].x, t1 = pts.at(-1).x;
      el.querySelector('#dchart').appendChild(line(pts, { step: true, unit: '′', ariaLabel: 'Delay over the journey', xTicks: [{ x: t0, label: hm(t0) }, { x: t1, label: hm(t1) }] }));
    }
    el.querySelector('#hstrip').appendChild(dayStrip(d.history.recent));
    el.querySelectorAll('.stop[data-code]').forEach(s => s.addEventListener('click', () => showStation(s.dataset.code)));
    if (sameTrain) el.querySelector('.d-body').scrollTop = prevScroll;
    open();
  }

  function stopsHtml(d) {
    let hereMarked = false;
    return d.stops.map((s, i) => {
      const sched = s.schedArr ?? s.schedDep;
      const exp = s.actArr ?? s.actDep ?? s.estArr ?? s.estDep;
      const dDelay = s.actArr ? s.delayArr : s.actDep ? s.delayDep : d.status === 'running' && !s.passed ? d.delay : null;
      const changed = exp && sched && Math.round((exp - sched) / 60000) !== 0;
      const depLine = s.schedArr && s.schedDep && s.schedDep - s.schedArr >= 120000 ? `<small>dep. ${hm(s.actDep ?? s.estDep ?? s.schedDep)}</small>` : '';
      const platChanged = s.platAct && s.platSched && s.platAct !== s.platSched;
      const plat = s.platAct || s.platSched ? `<span class="plat${platChanged ? ' changed' : ''}" title="${platChanged ? `Platform changed from ${esc(s.platSched)}` : 'Platform'}">${esc(s.platAct || s.platSched)}</span>` : '';
      const atNow = d.geometry.pos?.state === 'at' && d.geometry.pos.from === i;
      const isHere = d.status === 'running' && d.geometry.pos?.state === 'moving' && d.geometry.pos.from === i && !hereMarked;
      if (isHere) hereMarked = true;
      const cls = ['stop', s.passed ? 'passed' : '', s.cancelled ? 'cancelled' : '', isHere ? 'here' : '', atNow ? 'at' : ''].join(' ');
      const kind = s.actArr || s.actDep ? 'actual' : 'expected';
      return `<li class="${cls}" data-code="${esc(s.code)}" style="cursor:pointer">
        <span class="node"></span>
        <span><span class="name">${esc(title(s.name))}</span>${plat}
          <span class="meta">${s.cancelled ? 'Stop cancelled' : dDelay != null && (s.passed || d.status === 'running') ? `${delayText(dDelay)}${s.tpl ? ' · from usual timetable' : ''}` : s.tpl ? 'From usual timetable' : ''}</span></span>
        <span class="times">${changed ? `<s>${hm(sched)}</s>` : ''}<span class="exp${changed && exp > sched ? ' late' : ''}" title="${kind}">${hm(changed ? exp : sched)}</span>${depLine}</span>
      </li>`;
    }).join('');
  }

  function historyHtml(h) {
    const s = h.summary;
    if (!s?.runs) return '<p class="hint">No history for this train number yet. It builds up as the collector runs.</p>';
    return `<div class="kv">
      <div><span class="v">${s.onTime != null ? `${s.onTime}%` : '—'}</span><span class="k">arrived on time (within 5 min)</span></div>
      <div><span class="v">${s.median != null ? `${s.median}′` : '—'}</span><span class="k">typical delay</span></div>
      <div><span class="v">${s.p90 != null ? `${s.p90}′` : '—'}</span><span class="k">on a bad day (9 in 10 within)</span></div>
    </div>
    <p class="hint">${s.runs} runs observed${s.cancelled ? `, ${s.cancelled} cancelled (${s.cancelRate}%)` : ', none cancelled'}. Bars show the delay at the final stop each day.</p>`;
  }

  function dayStrip(recent) {
    const wrap = document.createElement('div');
    wrap.className = 'daystrip';
    const max = Math.max(15, ...recent.map(r => r.d ?? 0));
    for (const r of recent) {
      const s = document.createElement('span');
      if (r.c) { s.className = 'c'; s.style.height = '100%'; s.title = `${dayShort(r.date)}: cancelled`; } else if (r.d != null) {
        s.style.height = `${Math.max(6, (Math.max(0, r.d) / max) * 100)}%`;
        s.style.background = level(r.d).color;
        s.title = `${dayShort(r.date)}: ${delayText(r.d)}`;
      } else { s.style.height = '3px'; s.style.background = 'var(--rule)'; s.title = `${dayShort(r.date)}: ${r.s}`; }
      wrap.appendChild(s);
    }
    return wrap;
  }

  // ---------------- train number history ----------------
  async function showNumber(num, { cat = '' } = {}) {
    current = { kind: 'number', key: num };
    clearInterval(timer);
    loading(`${cat} ${num}`.trim());
    let d;
    try { d = await api(`/api/train-number/${encodeURIComponent(num)}?days=60`); } catch (e) { return fail(num, e); }
    const s = d.summary;
    const last = d.runs.at(-1);
    el.innerHTML = head(`<p class="d-title">${esc(last?.cat || cat)} ${esc(num)}<small>history</small></p>
      <div class="d-route">${last ? `${esc(title(last.origin))}<span class="arrow">→</span>${esc(title(last.dest))}` : ''}</div>
      <div class="d-sub">Last ${d.days} days, ${s.runs} runs observed</div>`) + `<div class="d-body">
      ${historyHtml({ summary: s })}
      <div id="strip"></div>
      <h4>Where it loses time</h4>
      <p class="hint">Average delay at each stop, and how much it changes from the previous one.</p>
      <table class="table"><thead><tr><th>Stop</th><th class="n">Avg delay</th><th class="n">Change</th></tr></thead>
      <tbody>${d.perStop.map(p => `<tr><td>${esc(title(p.name))}</td><td class="n">${p.arr ?? p.dep ?? '—'}′</td><td class="n" style="color:${p.gain > 1 ? '#B23A10' : 'inherit'}">${p.gain == null ? '' : `${p.gain > 0 ? '+' : ''}${p.gain}′`}</td></tr>`).join('')}</tbody></table>
      <h4>Runs</h4>
      <table class="table"><thead><tr><th>Day</th><th>Route</th><th class="n">At destination</th></tr></thead>
      <tbody>${[...d.runs].reverse().map(r => `<tr class="click" data-id="${esc(r.id)}"><td>${dayShort(r.date)}</td><td>${esc(r.dep || '')} ${esc(title(r.origin))} – ${esc(title(r.dest))}</td><td class="n">${r.cancelled ? 'cancelled' : r.finalDelay != null ? delayText(r.finalDelay, { short: true }) : esc(r.status)}</td></tr>`).join('')}</tbody></table>
    </div>`;
    el.querySelector('.close').onclick = close;
    el.querySelector('#strip').appendChild(dayStrip(d.runs.map(r => ({ date: r.date, d: r.finalDelay, c: r.cancelled, s: r.status }))));
    el.querySelectorAll('tr.click').forEach(tr => tr.addEventListener('click', () => showTrain(tr.dataset.id)));
    open();
  }

  // ---------------- station ----------------
  async function showStation(code, { fly = true } = {}) {
    current = { kind: 'station', key: code };
    clearInterval(timer);
    const st = app.stationByCode.get(code);
    loading(st ? title(st[1]) : 'Station');
    if (fly && st) app.map.flyTo([st[2], st[3]], 12);
    let info, board;
    try {
      [info, board] = await Promise.all([api(`/api/station/${encodeURIComponent(code)}`), api(`/api/station/${encodeURIComponent(code)}/board`).catch(() => null)]);
    } catch (e) { return fail('Station', e); }
    if (current?.key !== code) return;
    history.replaceState(null, '', `#station=${encodeURIComponent(code)}`);
    const s = info.stats;
    let tab = 'dep';
    el.innerHTML = head(`<p class="d-title">${esc(title(info.station.name))}</p>
      <div class="d-sub">${s.calls ? `${s.calls.toLocaleString('en')} train calls in the last ${s.days} days` : 'No history yet'}</div>
      <div class="d-actions"><button data-act="calling">Show trains calling here</button><button data-act="from">Plan a trip from here</button><button data-act="to">Plan a trip to here</button></div>`) +
      `<div class="d-body">
        <div class="board-tabs" role="tablist"><button data-k="dep" role="tab" aria-selected="true">Departures</button><button data-k="arr" role="tab" aria-selected="false">Arrivals</button></div>
        <div id="sboard"></div>
        ${info.heading.length ? `<h4>Approaching now</h4><table class="table"><tbody>${info.heading.map(m => `<tr class="click" data-sid="${m.i}"><td class="n" style="text-align:left;width:46px">${hm(m.eta)}</td><td><b>${esc(m.c)} ${esc(m.n)}</b> from ${esc(title(m.on))}</td><td class="n">${delayChip(m.d, { short: true })}</td></tr>`).join('')}</tbody></table>` : ''}
        <h4>Punctuality here, last ${s.days} days</h4>
        ${s.departures.measured ? `<div class="kv">
          <div><span class="v">${s.departures.onTime}%</span><span class="k">departures on time</span></div>
          <div><span class="v">${s.departures.avg}′</span><span class="k">average departure delay</span></div>
          <div><span class="v">${s.departures.p90}′</span><span class="k">9 in 10 leave within</span></div></div>
          <p class="hint">Average departure delay by hour of the day.</p><div id="shour"></div>
          ${s.worstTrains.length ? `<h4>Least punctual trains here</h4><table class="table"><thead><tr><th>Train</th><th class="n">Calls</th><th class="n">Avg delay</th><th class="n">Late</th></tr></thead><tbody>
          ${s.worstTrains.map(w => `<tr class="click" data-num="${esc(w.num)}"><td>${esc(w.train)}</td><td class="n">${w.n}</td><td class="n">${w.avg}′</td><td class="n">${w.late}%</td></tr>`).join('')}</tbody></table>` : ''}`
        : '<p class="hint">Not enough history yet. Statistics appear after the collector has watched this station for a while.</p>'}
      </div>`;
    el.querySelector('.close').onclick = close;
    const renderBoard = () => {
      const list = board ? (tab === 'dep' ? board.departures : board.arrivals) : [];
      el.querySelector('#sboard').innerHTML = !board ? '<p class="empty-state">Live board unavailable right now.</p>' : !list.length ? '<p class="empty-state">No trains in the next 90 minutes.</p>' :
        `<table class="sboard"><tbody>${list.map(x => {
          const exp = x.sched + Math.max(0, x.delay || 0) * 60000;
          return `<tr class="${x.done ? 'done' : ''}" data-id="${esc(x.runId || '')}" data-sid="${x.sid ?? ''}">
            <td class="t">${x.delay > 0 ? `<s>${hm(x.sched)}</s>${hm(exp)}` : hm(x.sched)}</td>
            <td class="tn">${esc(x.cat)} ${esc(x.num)}</td>
            <td>${esc(title(x.other))}</td>
            <td style="text-align:right">${x.cancelled ? delayChip(0, { cancelled: true }) : x.notStarted && !x.delay ? '' : delayChip(x.delay, { short: true })}${x.platAct || x.platSched ? `<span class="plat${x.platAct && x.platSched && x.platAct !== x.platSched ? ' changed' : ''}">${esc(x.platAct || x.platSched)}</span>` : ''}</td></tr>`;
        }).join('')}</tbody></table>`;
      el.querySelectorAll('#sboard tr').forEach(tr => tr.addEventListener('click', () => {
        if (tr.dataset.sid) app.selectTrain(Number(tr.dataset.sid)); else if (tr.dataset.id) showTrain(tr.dataset.id);
      }));
    };
    el.querySelectorAll('.board-tabs button').forEach(b => b.addEventListener('click', () => {
      tab = b.dataset.k; el.querySelectorAll('.board-tabs button').forEach(x => x.setAttribute('aria-selected', String(x === b))); renderBoard();
    }));
    renderBoard();
    if (s.departures.measured) {
      el.querySelector('#shour').appendChild(bars(s.byHour.map(b => ({
        value: b.avg, tick: b.h % 3 === 0 ? String(b.h) : '', tip: b.n ? `<b>${b.h}:00–${b.h + 1}:00</b><br>${b.avg} min average, ${b.late}% late<br>${b.n} calls` : `${b.h}:00 no trains`,
      })), { unit: '′', ariaLabel: 'Average departure delay by hour' }));
    }
    el.querySelectorAll('tr.click[data-sid]').forEach(tr => tr.addEventListener('click', () => app.selectTrain(Number(tr.dataset.sid))));
    el.querySelectorAll('tr.click[data-num]').forEach(tr => tr.addEventListener('click', () => showNumber(tr.dataset.num)));
    el.querySelectorAll('.d-actions button').forEach(b => b.addEventListener('click', () => {
      if (b.dataset.act === 'calling') { app.trains.setStationFilter('calling', code); app.openTab('live'); }
      if (b.dataset.act === 'from') { app.trip.set({ from: code }); app.openTab('trip'); }
      if (b.dataset.act === 'to') { app.trip.set({ to: code }); app.openTab('trip'); }
    }));
    timer = setInterval(async () => {
      if (current?.key !== code) return;
      try { board = await api(`/api/station/${encodeURIComponent(code)}/board`); renderBoard(); } catch { /* keep old */ }
    }, 60000);
    open();
  }

  // ---------------- segment (between two consecutive stations) ----------------
  async function showSegment(p, days) {
    current = { kind: 'segment', key: `${p.a}|${p.b}` };
    clearInterval(timer);
    loading(`${p.from} – ${p.to}`);
    let c;
    try { c = await api(`/api/corridor?from=${encodeURIComponent(p.a)}&to=${encodeURIComponent(p.b)}&days=${days}`); } catch (e) { return fail('Segment', e); }
    const s = c.summary;
    el.innerHTML = head(`<p class="d-title" style="font-size:24px">${esc(title(c.fromStation.name))}<span style="color:var(--yellow)"> → </span>${esc(title(c.toStation.name))}</p>
      <div class="d-sub">Last ${c.days} days, ${s.runs} trains</div>`) + `<div class="d-body">
      <div class="kv"><div><span class="v">${s.avgGain != null ? `${s.avgGain > 0 ? '+' : ''}${s.avgGain}′` : '—'}</span><span class="k">delay gained here on average</span></div>
      <div><span class="v">${s.onTime != null ? `${s.onTime}%` : '—'}</span><span class="k">arrive on time</span></div>
      <div><span class="v">${s.cancelRate ?? 0}%</span><span class="k">cancelled</span></div></div>
      <h4>Trains on this stretch</h4>
      <table class="table"><thead><tr><th>Train</th><th>Dep.</th><th class="n">Gained</th><th class="n">On time</th></tr></thead>
      <tbody>${c.trains.sort((a, b) => (b.gain ?? 0) - (a.gain ?? 0)).slice(0, 40).map(t => `<tr class="click" data-num="${esc(t.num)}"><td>${esc(t.cat)} ${esc(t.num)}</td><td>${esc(t.dep || '')}</td><td class="n">${t.gain != null ? `${t.gain > 0 ? '+' : ''}${t.gain}′` : '—'}</td><td class="n">${t.stats.onTime != null ? `${t.stats.onTime}%` : '—'}</td></tr>`).join('')}</tbody></table>
    </div>`;
    el.querySelector('.close').onclick = close;
    el.querySelectorAll('tr.click').forEach(tr => tr.addEventListener('click', () => showNumber(tr.dataset.num)));
    open();
  }

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !el.hidden && !e.target.closest('input')) close(); });
  return {
    showTrain, showStation, showNumber, showSegment, close,
    get current() { return current; },
    refreshIfTrain(sid) { if (current?.kind === 'train' && app.selectedSid === sid) showTrain(current.key, { fit: false, silent: true }); },
  };
}

export { DELAY_LEVELS, WEEKDAYS, duration };
