// "Trains" tab: filters (operator, category, delay, status, stations) and the live list.
import { ALL_LEVELS, type DelayLevelKey, GROUP_NAMES, type LiveMeta, type OperatorGroup } from '@rotaie/shared';
import { useStore } from '@tanstack/react-store';
import { useEffect, useState } from 'react';
import { DelayChip } from '../components/DelayChip';
import { StationField } from '../components/StationField';
import { useActions } from '../lib/actions';
import { useApp, useLiveVersion } from '../lib/app-context';
import { matchTrain } from '../lib/filters';
import { hm, isMobile, plural, title } from '../lib/format';
import { activeFilterCount, type Filters, NO_FILTERS, type StatusFilter, setFilters, ui } from '../lib/ui-store';

const GROUPS: [OperatorGroup, string][] = [
  ['trenitalia', 'Trenitalia'],
  ['tper', 'Tper'],
  ['trenord', 'Trenord'],
  ['italo', 'Italo'],
  ['other', 'Other'],
];
const CATS = ['FR', 'FA', 'FB', 'ITA', 'IC', 'ICN', 'EC', 'EN', 'RV', 'REG'];
const LEVEL_NAMES: Record<DelayLevelKey, string> = { ok: 'On time', warn: '6–15 min', late: '16–30 min', bad: 'Over 30 min', cancelled: 'Cancelled' };
const STATUSES: [StatusFilter, string][] = [
  ['all', 'All'],
  ['running', 'Running'],
  ['waiting', 'About to depart'],
];

type Sort = 'delay' | 'next' | 'num' | 'dep';
const SORTS: Record<Sort, (a: LiveMeta, z: LiveMeta) => number> = {
  delay: (a, z) => (z.x & 1) - (a.x & 1) || (z.d ?? 0) - (a.d ?? 0),
  next: (a, z) => (a.nt ?? Number.POSITIVE_INFINITY) - (z.nt ?? Number.POSITIVE_INFINITY),
  num: (a, z) => Number(a.n) - Number(z.n),
  dep: (a, z) => (a.sd ?? 0) - (z.sd ?? 0),
};

const PAGE = 120;

function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

export function TrainsPanel() {
  const f = useStore(ui, (s) => s.filters);
  const [open, setOpen] = useState(() => !isMobile());
  const n = activeFilterCount(f);
  return (
    <>
      <button type="button" className="filters-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        Filters <span className="count">{n ? `${n} active` : ''}</span>
      </button>
      {open ? <FilterForm f={f} /> : null}
      <TrainList f={f} />
    </>
  );
}

function Chips<T extends string>({
  label,
  items,
  active,
  onToggle,
}: {
  label: string;
  items: [T, React.ReactNode][];
  active: (v: T) => boolean;
  onToggle: (v: T) => void;
}) {
  return (
    <div className="filter-group">
      <span className="lbl">{label}</span>
      <div className="chips">
        {items.map(([v, text]) => (
          <button type="button" key={v} className="fchip" aria-pressed={active(v)} onClick={() => onToggle(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function FilterForm({ f }: { f: Filters }) {
  return (
    <div>
      <Chips label="Operator" items={GROUPS} active={(v) => f.groups.includes(v)} onToggle={(v) => setFilters({ groups: toggle(f.groups, v) })} />
      <Chips label="Category" items={CATS.map((c) => [c, c])} active={(v) => f.cats.includes(v)} onToggle={(v) => setFilters({ cats: toggle(f.cats, v) })} />
      <Chips
        label="Delay"
        items={ALL_LEVELS.map((l) => [
          l.key,
          <>
            <i className="sw" style={{ background: l.color }} />
            {LEVEL_NAMES[l.key]}
          </>,
        ])}
        active={(v) => f.levels.includes(v)}
        onToggle={(v) => setFilters({ levels: toggle(f.levels, v) })}
      />
      <Chips label="Status" items={STATUSES} active={(v) => f.status === v} onToggle={(v) => setFilters({ status: v })} />
      <StationField label="Calling at" placeholder="Any station" value={f.calling} onChange={(calling) => setFilters({ calling })} />
      <div className="row2">
        <StationField label="Departing from" placeholder="Origin" value={f.origin} onChange={(origin) => setFilters({ origin })} />
        <StationField label="Arriving at" placeholder="Destination" value={f.dest} onChange={(dest) => setFilters({ dest })} />
      </div>
      <div className="row2">
        <label className="fchip" style={{ justifySelf: 'start' }}>
          <input type="checkbox" style={{ margin: 0 }} checked={f.inView} onChange={(e) => setFilters({ inView: e.target.checked })} /> Only trains in map view
        </label>
        <button type="button" className="linkish" style={{ justifySelf: 'end' }} onClick={() => setFilters(NO_FILTERS)}>
          Clear filters
        </button>
      </div>
    </div>
  );
}

function TrainList({ f }: { f: Filters }) {
  const { live, map } = useApp();
  const { selectTrain } = useActions();
  const selected = useStore(ui, (s) => s.selectedSid);
  const [sort, setSort] = useState<Sort>('delay');
  const [limit, setLimit] = useState(PAGE);
  const [, setMoved] = useState(0);
  useLiveVersion(['meta'], 700);

  // A new filter starts the list from the top.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the filters change
  useEffect(() => setLimit(PAGE), [f]);

  // "Only trains in map view" follows the map.
  useEffect(() => {
    if (!map || !f.inView) return;
    return map.on('moveend', () => setMoved((x) => x + 1));
  }, [map, f.inView]);

  const rt = live.renderTime();
  const b = f.inView && map ? map.bounds() : null;
  let list = [...live.metas.values()].filter((m) => matchTrain(f, m) && (m.s <= 1 || live.pos.has(m.i)));
  if (b)
    list = list.filter((m) => {
      const p = live.sample(m.i, rt);
      return p && b.contains([p.lon, p.lat]);
    });
  list.sort(SORTS[sort]);

  return (
    <>
      <div className="list-head">
        <strong>{plural(list.length, 'train')}</strong>
        <select className="inline" aria-label="Sort trains" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="delay">Most delayed first</option>
          <option value="next">Next arrival first</option>
          <option value="num">By train number</option>
          <option value="dep">By departure time</option>
        </select>
      </div>
      <div className="rows">
        {!list.length ? (
          <p className="empty-state" style={{ padding: '12px 16px' }}>
            {live.metas.size
              ? 'No train matches these filters. Clear a filter or zoom out.'
              : 'Waiting for the first trains… the collector needs a minute after starting.'}
          </p>
        ) : (
          list.slice(0, limit).map((m) => <TrainRow key={m.i} m={m} selected={m.i === selected} onClick={() => selectTrain(m.i)} />)
        )}
        {list.length > limit ? (
          <button type="button" className="btn ghost more" onClick={() => setLimit(limit + PAGE)}>
            Show {Math.min(PAGE, list.length - limit)} more
          </button>
        ) : null}
      </div>
    </>
  );
}

export function TrainRow({ m, selected = false, onClick }: { m: LiveMeta; selected?: boolean; onClick: () => void }) {
  const planned = m.s === 0;
  return (
    <button type="button" className={`trow${selected ? ' sel' : ''}`} onClick={onClick}>
      <span className="tn">
        {m.c} {m.n}
        <small>{m.g === 'tper' ? 'Tper' : GROUP_NAMES[m.g]}</small>
      </span>
      <span className="route">
        <b>
          {title(m.on)} – {title(m.dn)}
        </b>
        <span>
          {m.ns ? (
            <>
              {planned ? 'Departs' : 'Next'} <span className="t">{hm(m.nt)}</span> {title(m.ns)}
              {m.np ? ` · pl. ${m.np}` : ''}
            </>
          ) : m.s === 2 ? (
            'Arrived'
          ) : (
            ''
          )}
        </span>
      </span>
      <span className="right">
        <DelayChip delay={m.d} cancelled={!!(m.x & 1)} planned={planned} short />
      </span>
    </button>
  );
}
