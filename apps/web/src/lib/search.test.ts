import type { LiveMeta } from '@rotaie/shared';
import { parseSearchWith } from '@tanstack/react-router';
import { describe, expect, it } from 'vitest';
import { matchTrain } from './filters';
import { detailSearch, keepDetail, tripSearch } from './search';
import { NO_FILTERS } from './ui-store';

const parse = parseSearchWith((v) => v);

describe('URL search params', () => {
  it('keeps train numbers and station codes as strings', () => {
    const s = detailSearch.parse(parse('?number=9520&cat=FR&segDays=14'));
    expect(s).toMatchObject({ number: '9520', cat: 'FR', segDays: 14 });
  });

  it('drops invalid values instead of failing the page', () => {
    const s = tripSearch.parse(parse('?from=S01700&date=yesterday&time=9am&days=3'));
    expect(s).toEqual({
      from: 'S01700',
      date: undefined,
      time: undefined,
      days: undefined,
      to: undefined,
      train: undefined,
      station: undefined,
      number: undefined,
      cat: undefined,
      seg: undefined,
      segDays: undefined,
    });
  });

  it('carries only the detail sheet across tabs', () => {
    expect(keepDetail({ train: 'VT:1', from: 'S1', days: 30 })).toEqual({ train: 'VT:1' });
  });
});

describe('train filters', () => {
  const meta = (over: Partial<LiveMeta>): LiveMeta => ({
    i: 1,
    id: 'VT:S1:1:2026-12-20',
    n: '1',
    c: 'REG',
    o: 1,
    g: 'trenitalia',
    on: 'A',
    dn: 'B',
    oc: 'S1',
    dc: 'S3',
    d: 0,
    s: 1,
    x: 0,
    sd: null,
    sa: null,
    ns: null,
    nt: null,
    np: null,
    ld: null,
    lt: null,
    st: ['S1', 'S2', 'S3'],
    u: 0,
    ...over,
  });

  it('matches operator, delay band and calling station', () => {
    expect(matchTrain(NO_FILTERS, meta({}))).toBe(true);
    expect(matchTrain({ ...NO_FILTERS, groups: ['italo'] }, meta({}))).toBe(false);
    expect(matchTrain({ ...NO_FILTERS, levels: ['late'] }, meta({ d: 20 }))).toBe(true);
    expect(matchTrain({ ...NO_FILTERS, levels: ['late'] }, meta({ d: 20, x: 1 }))).toBe(false);
    expect(matchTrain({ ...NO_FILTERS, calling: 'S2' }, meta({}))).toBe(true);
    expect(matchTrain({ ...NO_FILTERS, dest: 'S2' }, meta({}))).toBe(false);
    expect(matchTrain({ ...NO_FILTERS, status: 'waiting' }, meta({}))).toBe(false);
  });
});
