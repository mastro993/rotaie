import { describe, expect, it } from 'vitest';
import { delayLevel } from './delay';
import { categoryOf, isHighSpeed, operatorInfo } from './operators';
import { normName, searchKey, title } from './text';
import { addDays, dateKey, hm, hmToMs, isDateKey } from './time';

describe('delay levels', () => {
  it('bands minutes of delay', () => {
    expect(delayLevel(0).key).toBe('ok');
    expect(delayLevel(5).key).toBe('ok');
    expect(delayLevel(6).key).toBe('warn');
    expect(delayLevel(30).key).toBe('late');
    expect(delayLevel(31).key).toBe('bad');
    expect(delayLevel(null).key).toBe('ok');
    expect(delayLevel(40, true).key).toBe('cancelled');
  });
});

describe('station names', () => {
  it('normalises abbreviations and accents', () => {
    expect(normName('Firenze S.M.N.')).toBe('FIRENZE SANTA MARIA NOVELLA');
    expect(normName('Milano C.le')).toBe('MILANO CENTRALE');
    expect(searchKey('Forlì')).toBe('FORLI');
  });
  it('title-cases for display', () => {
    expect(title('MILANO CENTRALE')).toBe('Milano Centrale');
    expect(title('REGGIO DI CALABRIA')).toBe('Reggio di Calabria');
    expect(title(null)).toBe('');
  });
});

describe('Europe/Rome time', () => {
  it('formats and parses wall-clock times', () => {
    expect(hm(hmToMs('2026-07-01', '23:59'))).toBe('23:59');
    expect(dateKey(Date.parse('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(isDateKey('2026-12-20')).toBe(true);
    expect(isDateKey('20/12/2026')).toBe(false);
  });
});

describe('operators and categories', () => {
  it('reads the category from ViaggiaTreno fields', () => {
    expect(categoryOf({ compNumeroTreno: 'FR 9519' })).toBe('FR');
    expect(isHighSpeed('FR')).toBe(true);
    expect(isHighSpeed('REG')).toBe(false);
    expect(operatorInfo(null).group).toBeTypeOf('string');
  });
});
