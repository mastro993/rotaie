// Fills a demo database with N past days of synthetic history (mock network only),
// so the performance views have something to show. Never point this at real data.
import { Store } from '../src/db.js';
import { addDays, today } from '../src/time.js';
import { dayRuns, STATIONS } from './mock/network.js';

const dataDir = process.env.DATA_DIR || 'data-demo';
const days = Number(process.argv[2] || 21);
const store = new Store(dataDir);
const italo = new Map(STATIONS.filter(s => s[5]).map(s => [s[5], s[0]]));
const name = new Map(STATIONS.map(s => [s[0], s[1]]));
const MIN = 60000;

let total = 0;
for (let d = days; d >= 1; d--) {
  const key = addDays(today(), -d);
  const runs = dayRuns(key).map(r => {
    const stops = r.stops.map((s, i) => {
      const code = r.src === 'italo' ? italo.get(s.code) : s.code;
      const dd = Math.max(0, s.delay);
      return {
        code, name: name.get(code), schedArr: s.arr, schedDep: s.dep,
        actArr: r.cancelled || s.cancelled || s.arr == null ? null : s.arr + s.delay * MIN,
        actDep: r.cancelled || s.cancelled || s.dep == null ? null : s.dep + dd * MIN,
        delayArr: r.cancelled || s.cancelled || s.arr == null ? null : s.delay,
        delayDep: r.cancelled || s.cancelled || s.dep == null ? null : dd,
        platSched: '3', platAct: '3', kind: i === 0 ? 'P' : i === r.stops.length - 1 ? 'A' : 'F', cancelled: s.cancelled,
      };
    });
    const first = stops[0], last = stops[stops.length - 1];
    const served = [...stops].reverse().find(s => s.actArr != null);
    return {
      id: r.src === 'italo' ? `IT:${r.num}:${key}` : `VT:${first.code}:${r.num}:${key}`,
      src: r.src, num: r.num, cat: r.cat, op: r.op, date: key,
      originCode: first.code, originName: first.name, destCode: last.code, destName: last.name,
      schedDep: first.schedDep, schedArr: last.schedArr, actDep: first.actDep, actArr: last.actArr,
      status: r.cancelled ? 'cancelled' : 'arrived', cancelled: r.cancelled, partial: r.partial,
      delay: served?.delayArr ?? 0, maxDelay: Math.max(0, ...r.stops.map(s => s.delay)), finalDelay: r.cancelled ? null : (last.delayArr ?? served?.delayArr ?? null),
      firstSeen: first.schedDep, notes: r.partial ? ['Partially cancelled'] : [], stops,
      _newDelays: r.cancelled ? [] : stops.filter(s => s.actDep || s.actArr).map(s => [s.actDep || s.actArr, s.delayDep ?? s.delayArr, s.name]),
    };
  });
  store.saveRuns(runs);
  total += runs.length;
  console.log(`${key}: ${runs.length} runs`);
}
console.log(`seeded ${total} runs into ${dataDir}`);
