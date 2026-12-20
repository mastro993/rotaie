// Station picker with local autocomplete (the station list is already in the browser).
import { type CompactStation, searchKey } from '@rotaie/shared';
import { useId, useState } from 'react';
import { useApp } from '../lib/app-context';
import { title } from '../lib/format';

const keys = new WeakMap<CompactStation, string>();
const keyOf = (s: CompactStation) => {
  let k = keys.get(s);
  if (k === undefined) {
    k = searchKey(s[1]);
    keys.set(s, k);
  }
  return k;
};

export function searchStations(list: CompactStation[], q: string, n = 8): CompactStation[] {
  const nq = searchKey(q);
  if (nq.length < 2) return [];
  const toks = nq.split(' ');
  const first = toks[0] ?? '';
  const out: [number, CompactStation][] = [];
  for (const s of list) {
    const nn = keyOf(s);
    if (!toks.every((t) => nn.includes(t))) continue;
    let score = Math.log1p(s[4] || 0) * 50;
    if (nn === nq) score += 1000;
    else if (nn.startsWith(nq)) score += 500;
    else if (nn.split(' ').some((w) => w.startsWith(first))) score += 150;
    out.push([score, s]);
  }
  return out
    .sort((a, b) => b[0] - a[0])
    .slice(0, n)
    .map((x) => x[1]);
}

export function StationField({
  label,
  placeholder = 'Station',
  value,
  onChange,
}: {
  label: string;
  placeholder?: string;
  value: string | null | undefined;
  onChange: (code: string | null) => void;
}) {
  const { stations, stationByCode } = useApp();
  const nameOf = (code: string | null | undefined) => {
    const s = code ? stationByCode.get(code) : null;
    return s ? title(s[1]) : '';
  };
  const [text, setText] = useState(() => nameOf(value));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();

  // Follow changes made from outside (swap, reset, links).
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setText(nameOf(value));
  }

  const items = open ? searchStations(stations, text) : [];
  const choose = (s: CompactStation | null) => {
    setText(s ? title(s[1]) : '');
    setOpen(false);
    setActive(-1);
    onChange(s ? s[0] : null);
  };

  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="text"
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={text}
        role="combobox"
        aria-expanded={items.length > 0}
        aria-controls={listId}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setActive(-1);
          if (value) onChange(null);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!items.length) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            choose(items[Math.max(0, active)] ?? null);
          } else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {text ? (
        <button
          type="button"
          className="clear"
          aria-label={`Clear ${label}`}
          onClick={(e) => {
            e.preventDefault();
            choose(null);
          }}
        >
          ×
        </button>
      ) : null}
      {items.length > 0 && (
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ARIA combobox pattern
        <div className="suggest" role="listbox" id={listId}>
          {items.map((s, i) => (
            <button
              type="button"
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ARIA combobox pattern
              role="option"
              key={s[0]}
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(s);
              }}
            >
              {title(s[1])}
            </button>
          ))}
        </div>
      )}
    </label>
  );
}
