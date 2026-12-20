// Mock of the ViaggiaTreno and Italo endpoints, for development without hitting the real
// services. Responses have the same shape as the real ones; the network data is synthetic.
import http from 'node:http';
import { addDays, MIN } from '@rotaie/shared';
import { byCode, dayRuns, type MockRun, STATIONS, todayKey } from './mock/network';

let cache: { key: string | null; runs: MockRun[] } = { key: null, runs: [] };

function runsFor(key: string): MockRun[] {
  if (cache.key !== key) cache = { key, runs: [...dayRuns(addDays(key, -1)), ...dayRuns(key)] };
  return cache.runs;
}

const italoCodeToVt = new Map(STATIONS.filter((s) => s[5]).map((s) => [s[5] as string, s[0]]));
const name = (c: string) => byCode.get(c)?.[1] ?? c;

function stopState(run: MockRun, now: number) {
  return run.stops.map((s, i) => {
    const actArr = !s.cancelled && s.arr != null && s.arr + s.delay * MIN <= now ? s.arr + s.delay * MIN : null;
    const depDelay = Math.max(0, s.delay);
    const actDep = !s.cancelled && s.dep != null && s.dep + depDelay * MIN <= now ? s.dep + depDelay * MIN : null;
    return { ...s, i, actArr, actDep, depDelay };
  });
}

function andamento(run: MockRun, now: number) {
  const st = stopState(run, now);
  const passed = st.filter((s) => s.actArr || s.actDep);
  const last = passed[passed.length - 1];
  const first = st[0]!;
  const fin = st[st.length - 1]!;
  const label = run.cat === 'FR' ? ` FR ${run.num}` : `${run.cat} ${run.num}`;
  const plat = String(1 + (Number(run.num) % 12));
  return {
    numeroTreno: Number(run.num),
    categoria: run.cat === 'FR' ? '' : run.cat,
    compNumeroTreno: label,
    codiceCliente: run.op,
    origine: name(first.code),
    destinazione: name(fin.code),
    idOrigine: first.code,
    idDestinazione: fin.code,
    orarioPartenza: first.dep,
    orarioArrivo: fin.arr,
    dataPartenzaTreno: run.day,
    ritardo: run.cancelled ? 0 : last ? last.delay : 0,
    stazioneUltimoRilevamento: last ? name(last.code) : '--',
    oraUltimoRilevamento: last ? last.actDep || last.actArr : null,
    nonPartito: !passed.length,
    arrivato: !!fin.actArr,
    circolante: true,
    provvedimento: run.cancelled ? 1 : run.partial ? 2 : 0,
    tipoTreno: run.cancelled ? 'ST' : run.partial ? 'PP' : 'PG',
    subTitle: run.partial ? 'Treno limitato per guasto alla linea' : '',
    compDurata: `${Math.floor(((fin.arr ?? 0) - (first.dep ?? 0)) / 3600000)}:${String(Math.round(((fin.arr ?? 0) - (first.dep ?? 0)) / MIN) % 60).padStart(2, '0')}`,
    compOrientamento: ['--', run.cat === 'FR' ? 'Executive in testa' : '--'],
    fermate: st.map((s, i) => ({
      id: s.code,
      stazione: name(s.code),
      progressivo: i + 1,
      programmata: s.dep ?? s.arr,
      arrivo_teorico: s.arr,
      partenza_teorica: s.dep,
      arrivoReale: s.actArr,
      partenzaReale: s.actDep,
      effettiva: s.actDep || s.actArr,
      ritardoArrivo: s.actArr ? s.delay : 0,
      ritardoPartenza: s.actDep ? s.depDelay : 0,
      ritardo: s.delay,
      actualFermataType: s.cancelled ? 3 : s.actArr || s.actDep ? 1 : 0,
      tipoFermata: i === 0 ? 'P' : i === st.length - 1 ? 'A' : 'F',
      binarioProgrammatoArrivoDescrizione: plat,
      binarioProgrammatoPartenzaDescrizione: plat,
      binarioEffettivoArrivoDescrizione: s.actArr ? plat : null,
      binarioEffettivoPartenzaDescrizione: s.actDep ? plat : null,
    })),
  };
}

function board(code: string, now: number, kind: 'dep' | 'arr') {
  const out = [];
  for (const run of runsFor(todayKey())) {
    if (run.src !== 'vt') continue;
    const s = run.stops.find((x) => x.code === code);
    if (!s) continue;
    const t = kind === 'dep' ? s.dep : s.arr;
    if (t == null || t < now - 20 * MIN || t > now + 95 * MIN) continue;
    const a = andamento(run, now);
    out.push({
      numeroTreno: Number(run.num),
      codOrigine: run.stops[0]!.code,
      dataPartenzaTreno: run.day,
      categoria: run.cat === 'FR' ? '' : run.cat,
      compNumeroTreno: a.compNumeroTreno,
      codiceCliente: run.op,
      destinazione: a.destinazione,
      origine: a.origine,
      orarioPartenza: kind === 'dep' ? t : null,
      orarioArrivo: kind === 'arr' ? t : null,
      ritardo: a.ritardo,
      provvedimento: a.provvedimento,
      binarioProgrammatoPartenzaDescrizione: '3',
      binarioProgrammatoArrivoDescrizione: '3',
      inStazione: false,
      nonPartito: a.nonPartito,
    });
  }
  return out.sort((a, b) => (a.orarioPartenza ?? a.orarioArrivo ?? 0) - (b.orarioPartenza ?? b.orarioArrivo ?? 0));
}

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });

function italoBoard(itCode: string, now: number) {
  const vt = italoCodeToVt.get(itCode);
  const arr = [];
  const dep = [];
  for (const run of runsFor(todayKey())) {
    if (run.src !== 'italo' || run.cancelled) continue;
    const st = run.stops.map((s) => ({ ...s, code: italoCodeToVt.get(s.code) ?? s.code }));
    const s = st.find((x) => x.code === vt);
    if (!s) continue;
    const item = (t: number, other: string) => ({
      DescrizioneLocalita: name(other),
      Numero: run.num,
      Ritardo: Math.max(0, s.delay),
      OraPassaggio: hhmm(t),
      NuovoOrario: hhmm(t + Math.max(0, s.delay) * MIN),
      Binario: '',
      Descrizione: ' ',
      InfoRoute: '',
      Informazioni: '',
    });
    if (s.dep != null) {
      const est = s.dep + Math.max(0, s.delay) * MIN;
      if (est >= now - MIN && s.dep <= now + 75 * MIN) dep.push(item(s.dep, st[st.length - 1]!.code));
    }
    if (s.arr != null) {
      const est = s.arr + Math.max(0, s.delay) * MIN;
      if (est >= now - MIN && s.arr <= now + 75 * MIN) arr.push(item(s.arr, st[0]!.code));
    }
  }
  return { IsEmpty: false, DescrizioneLocalita: null, LastUpdate: hhmm(now), ListaTreniArrivo: arr, ListaTreniPartenza: dep };
}

export function startMockUpstream(port = Number(process.env.MOCK_PORT || 9090)): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const p = url.pathname;
    const now = Date.now();
    const json = (v: unknown) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(v));
    };
    const text = (v: string) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(v);
    };
    const VT = '/infomobilita/resteasy/viaggiatreno/';
    if (p.startsWith(VT)) {
      const [ep, ...args] = p.slice(VT.length).split('/').map(decodeURIComponent);
      if (ep === 'elencoStazioni') {
        if (args[0] !== '1') return json([]);
        return json(
          STATIONS.map((s) => ({
            codStazione: s[0],
            codiceStazione: s[0],
            codReg: 1,
            tipoStazione: 1,
            lat: s[3],
            lon: s[4],
            localita: { nomeLungo: s[1], nomeBreve: s[2], id: s[0] },
          })),
        );
      }
      if (ep === 'partenze') return json(board(args[0] ?? '', now, 'dep'));
      if (ep === 'arrivi') return json(board(args[0] ?? '', now, 'arr'));
      if (ep === 'statistiche') return json({ treniGiorno: 400, treniCircolanti: 120, ultimoAggiornamento: now });
      if (ep === 'andamentoTreno') {
        const run = runsFor(todayKey()).find((r) => r.src === 'vt' && r.num === args[1] && r.stops[0]?.code === args[0] && String(r.day) === args[2]);
        return run ? json(andamento(run, now)) : text('');
      }
      if (ep === 'cercaNumeroTrenoTrenoAutocomplete') {
        const runs = runsFor(todayKey()).filter((r) => r.src === 'vt' && r.num === args[0] && r.day >= now - 86400000);
        return text(runs.map((r) => `${r.num} - ${name(r.stops[0]!.code)} - x|${r.num}-${r.stops[0]!.code}-${r.day}`).join('\n'));
      }
      if (ep === 'soluzioniViaggioNew') {
        res.writeHead(500);
        return res.end();
      }
      res.writeHead(404);
      return res.end();
    }
    if (p === '/api/getStations') {
      return json({
        count: 99,
        stations: STATIONS.filter((s) => s[5]).map((s) => ({
          stationCode: s[5],
          name: s[2].replace('C.le', 'Centrale'),
          latitude: String(s[3] + 0.0007),
          longitude: String(s[4] - 0.0005),
          isItaloStation: true,
        })),
      });
    }
    if (p === '/api/RicercaStazioneService') return json(italoBoard(url.searchParams.get('CodiceStazione') ?? '', now));
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.MOCK_PORT || 9090);
  await startMockUpstream(port);
  console.log(`mock upstream on http://localhost:${port}`);
}
