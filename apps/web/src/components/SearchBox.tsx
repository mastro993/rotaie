// Header search: station names are matched locally, train numbers ask the server.
import type { LiveMeta, SearchResponse } from '@rotaie/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useActions } from '../lib/actions';
import { searchQuery } from '../lib/api';
import { useApp } from '../lib/app-context';
import { hm, title } from '../lib/format';
import { DelayChip, Spinner } from './DelayChip';
import { searchStations } from './StationField';

type Item = { kind: 'train'; m: LiveMeta } | { kind: 'number'; h: SearchResponse['history'][number] } | { kind: 'station'; code: string; name: string };

const isNumber = (s: string) => /^[A-Za-z]{0,4}\s*\d{1,5}$/.test(s);

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const nextLabel = (m: LiveMeta) => (m.s === 2 ? 'Arrived' : m.s === 0 ? `Departs ${hm(m.sd)}` : m.ns ? `Next ${title(m.ns)} ${hm(m.nt)}` : 'Running');

export function SearchBox() {
  const { stations } = useApp();
  const actions = useActions();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const q = useDebounced(text.trim(), 180);
  const numeric = isNumber(q);
  const remote = useQuery({ ...searchQuery(q), enabled: open && numeric });

  // '/' focuses the search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target as HTMLElement | null)?.closest('input, textarea, select')) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const items: Item[] = [];
  if (numeric) {
    for (const m of remote.data?.trains ?? []) items.push({ kind: 'train', m });
    for (const h of remote.data?.history ?? []) items.push({ kind: 'number', h });
    for (const s of remote.data?.stations ?? []) items.push({ kind: 'station', code: s.code, name: s.name });
  } else if (q) {
    for (const s of searchStations(stations, q, 6)) items.push({ kind: 'station', code: s[0], name: s[1] });
  }

  const pick = (it: Item | undefined) => {
    if (!it) return;
    setOpen(false);
    input.current?.blur();
    if (it.kind === 'train') {
      if (it.m.i) actions.selectTrain(it.m.i);
      else actions.openTrain(it.m.id);
    }
    if (it.kind === 'number') actions.openNumber(it.h.num, it.h.cat);
    if (it.kind === 'station') actions.openStation(it.code);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length) return;
      setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(items[Math.max(0, active)]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      input.current?.blur();
    }
  };

  const groups: { title: string; kind: Item['kind'] }[] = [
    { title: 'Trains today', kind: 'train' },
    { title: 'Train history', kind: 'number' },
    { title: 'Stations', kind: 'station' },
  ];
  const loading = numeric && (remote.isFetching || q !== text.trim()) && !items.length;
  const showList = open && !!text.trim();

  return (
    <search className="search">
      <label className="sr-only" htmlFor="q">
        Search a train number or a station
      </label>
      <input
        id="q"
        ref={input}
        type="search"
        autoComplete="off"
        spellCheck={false}
        placeholder="Train number or station"
        value={text}
        role="combobox"
        aria-expanded={showList}
        aria-controls="search-results"
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
      />
      <kbd className="search-key">/</kbd>
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ARIA combobox pattern */}
      <div id="search-results" className="results" role="listbox" hidden={!showList}>
        {groups.map((g) => {
          const list = items.map((it, i) => [it, i] as const).filter(([it]) => it.kind === g.kind);
          if (!list.length) return null;
          return (
            <div key={g.kind}>
              <h4>{g.title}</h4>
              {list.map(([it, i]) => (
                <button
                  type="button"
                  key={i}
                  className="result"
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ARIA combobox pattern
                  role="option"
                  aria-selected={i === active}
                  ref={i === active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(it);
                  }}
                >
                  <ResultRow it={it} />
                </button>
              ))}
            </div>
          );
        })}
        {loading ? (
          <p className="empty">
            <Spinner /> Looking up the train…
          </p>
        ) : !items.length ? (
          <p className="empty">{remote.error?.message ?? 'Nothing found. Try a train number like 9519, or a station name.'}</p>
        ) : null}
      </div>
    </search>
  );
}

function ResultRow({ it }: { it: Item }) {
  if (it.kind === 'train') {
    const m = it.m;
    return (
      <>
        <span className="t">
          {m.c} {m.n}
        </span>
        <span className="grow">
          {title(m.on)} – {title(m.dn)}
          <small>{nextLabel(m)}</small>
        </span>
        <DelayChip delay={m.d} cancelled={!!(m.x & 1)} planned={m.s === 0} short />
      </>
    );
  }
  if (it.kind === 'number') {
    const h = it.h;
    return (
      <>
        <span className="t">
          {h.cat} {h.num}
        </span>
        <span className="grow">
          {title(h.origin)} – {title(h.dest)}
          <small>
            {h.runs} runs recorded, last {h.last}
          </small>
        </span>
      </>
    );
  }
  return (
    <span className="grow">
      <b>{title(it.name)}</b>
      <small>Live board, punctuality and trains calling here</small>
    </span>
  );
}
