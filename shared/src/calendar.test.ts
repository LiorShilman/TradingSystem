import { describe, expect, it } from 'vitest';
import { currenciesForSymbol, fmtEconValue, parseTvCalendar } from './calendar';

describe('economic calendar', () => {
  it('parses TradingView events, drops malformed ones, sorts by time', () => {
    const ev = parseTvCalendar({
      status: 'ok',
      result: [
        { id: '2', title: 'ISM Manufacturing PMI', country: 'US', currency: 'USD', importance: 1, date: '2026-12-01T15:00:00.000Z', period: 'Nov. 2026', actual: null, forecast: 55.1, previous: 55.5 },
        { id: '1', title: 'Inflation Rate YoY Flash', country: 'EU', currency: 'EUR', importance: 1, date: '2026-12-01T10:00:00.000Z', forecast: 3.9, previous: 4, unit: '%' },
        { id: '3', title: 'broken', currency: 'USD', importance: 5, date: '2026-12-01T10:00:00.000Z' },
        { id: '4', title: 'no date', currency: 'USD', importance: 0 },
      ],
    });
    expect(ev.map((e) => e.id)).toEqual(['1', '2']);
    expect(ev[0]).toMatchObject({ currency: 'EUR', forecast: 3.9, previous: 4, actual: null, unit: '%' });
    expect(() => parseTvCalendar({ status: 'error' })).toThrow();
  });

  it('currencies that move a symbol', () => {
    expect(currenciesForSymbol('FX:EURUSD')).toEqual(['EUR', 'USD']);
    expect(currenciesForSymbol('FX:XAUUSD')).toEqual(['USD']);
    expect(currenciesForSymbol('FX:USOIL')).toEqual(['USD']);
    expect(currenciesForSymbol('FX:SPX500')).toEqual(['USD']);
    expect(currenciesForSymbol('FX:GER30')).toEqual(['EUR']);
    expect(currenciesForSymbol('FX:GBPJPY')).toEqual(['GBP', 'JPY']);
  });

  it('values as TradingView shows them', () => {
    expect(fmtEconValue(-5.36, { unit: 'C$', scale: 'B' })).toBe('C$-5.36B');
    expect(fmtEconValue(3.1, { unit: '%', scale: '' })).toBe('3.1%');
    expect(fmtEconValue(142, { unit: '', scale: 'K' })).toBe('142K');
    expect(fmtEconValue(-30, { unit: 'cf', scale: 'B' })).toBe('-30Bcf');
    expect(fmtEconValue(null, { unit: '%', scale: '' })).toBe('');
  });
});
