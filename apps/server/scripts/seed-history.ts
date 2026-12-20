// Fills a demo database with N past days of synthetic history (mock network only),
// so the performance views have something to show. Never point this at real data.
import { addDays, MIN, today } from '@rotaie/shared';
import { Store } from '../src/db';
import { newRun, type Run, type Stop } from '../src/runs';
import { dayRuns, STATIONS } from './mock/network';

export function seedHistory(dataDir: string, days: number): number {
  const store = new Store(dataDir);
  const italo = new Map(STATIONS.filter((s) => s[5]).map((s) => [s[5] as string, s[0]]));
  const name = new Map(STATIONS.map((s) => [s[0], s[1]]));
  let total = 0;
  for (let d = days; d >= 1; d--) {
    const key = addDays(today(), -d);
    const runs = dayRuns(key).map((r): Run => {
      const stops = r.stops.map((s, i): Stop => {
        const code = r.src === 'italo' ? (italo.get(s.code) ?? s.code) : s.code;
        const dd = Math.max(0, s.delay);
        const gone = r.cancelled || s.cancelled;
        return {
          code,
          name: name.get(code) ?? code,
          schedArr: s.arr,
          schedDep: s.dep,
          actArr: gone || s.arr == null ? null : s.arr + s.delay * MIN,
          actDep: gone || s.dep == null ? null : s.dep + dd * MIN,
          delayArr: gone || s.arr == null ? null : s.delay,
          delayDep: gone || s.dep == null ? null : dd,
          platSched: '3',
          platAct: '3',
          kind: i === 0 ? 'P' : i === r.stops.length - 1 ? 'A' : 'F',
          cancelled: s.cancelled,
          passed: !gone,
        };
      });
      const first = stops[0]!;
      const last = stops[stops.length - 1]!;
      const served = [...stops].reverse().find((s) => s.actArr != null);
      const run = newRun({
        id: r.src === 'italo' ? `IT:${r.num}:${key}` : `VT:${first.code}:${r.num}:${key}`,
        src: r.src,
        num: r.num,
        cat: r.cat,
        op: r.op,
        date: key,
        originCode: first.code,
        originName: first.name,
        destCode: last.code,
        destName: last.name,
        schedDep: first.schedDep,
        schedArr: last.schedArr,
        delay: served?.delayArr ?? 0,
      });
      Object.assign(run, {
        stops,
        actDep: first.actDep,
        actArr: last.actArr,
        status: r.cancelled ? 'cancelled' : 'arrived',
        cancelled: r.cancelled,
        partial: r.partial,
        maxDelay: Math.max(0, ...r.stops.map((s) => s.delay)),
        finalDelay: r.cancelled ? null : (last.delayArr ?? served?.delayArr ?? null),
        firstSeen: first.schedDep ?? Date.now(),
        notes: r.partial ? ['Partially cancelled'] : [],
        _newDelays: r.cancelled ? [] : stops.filter((s) => s.actDep || s.actArr).map((s) => [s.actDep || s.actArr, s.delayDep ?? s.delayArr, s.name]),
      });
      return run;
    });
    store.saveRuns(runs);
    total += runs.length;
    console.log(`${key}: ${runs.length} runs`);
  }
  store.close();
  console.log(`seeded ${total} runs into ${dataDir}`);
  return total;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedHistory(process.env.DATA_DIR || 'data-demo', Number(process.argv[2] || 21));
}
