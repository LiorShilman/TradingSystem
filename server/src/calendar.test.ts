import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from './app';
import { CalendarHub, type CalendarFetcher } from './calendar';
import type { AdvisorModel } from './routes/advisor';
import { createMemoryStore } from './store/memory';

const KEY = 'test-admin-key-0123456789abcdef0123456789';
const auth = { 'x-admin-key': KEY };
const TMP = path.join(os.tmpdir(), `trading-cal-${process.pid}`);
const H = 3600000;
const at = (hours: number) => new Date(Date.now() + hours * H).toISOString();

const events = () => ({
  status: 'ok',
  result: [
    { id: 'a', title: 'Non Farm Payrolls', country: 'US', currency: 'USD', importance: 1, date: at(3), forecast: 150, previous: 142, scale: 'K' },
    { id: 'b', title: 'ECB Rate Decision', country: 'EU', currency: 'EUR', importance: 1, date: at(5), forecast: 2.15, previous: 2.15, unit: '%' },
    { id: 'c', title: 'Building Permits', country: 'US', currency: 'USD', importance: -1, date: at(4) },
    { id: 'd', title: 'ISM Services', country: 'US', currency: 'USD', importance: 0, date: at(30) },
    { id: 'e', title: 'CPI', country: 'US', currency: 'USD', importance: 1, date: at(-2), actual: 3.1, forecast: 3.0, previous: 2.9, unit: '%' },
  ],
});

describe('economic calendar', () => {
  it('upcoming for a symbol: its currencies, high importance, within the hours asked', async () => {
    const app = createApp(createMemoryStore(), { adminKey: KEY, filesDir: TMP, calendarFetcher: async () => events() });
    const gold = (await request(app).get('/api/calendar/upcoming?symbol=FX:XAUUSD&hours=24').set(auth)).body;
    expect(gold.currencies).toEqual(['USD']);
    expect(gold.events.map((e: { id: string }) => e.id)).toEqual(['a']);
    const eur = (await request(app).get('/api/calendar/upcoming?symbol=FX:EURUSD&hours=48&min=0').set(auth)).body;
    expect(eur.events.map((e: { id: string }) => e.id)).toEqual(['a', 'b', 'd']);
  });

  it('keeps the last good copy when TradingView fails; off when no fetcher (tests stay offline)', async () => {
    let t = Date.now();
    let fail = false;
    const fetcher: CalendarFetcher = async () => {
      if (fail) throw new Error('HTTP 403');
      return events();
    };
    const hub = new CalendarHub(fetcher, () => t);
    expect((await hub.get()).events).toHaveLength(5);
    fail = true;
    t += 31 * 60 * 1000;
    const s = await hub.get();
    expect(s.events).toHaveLength(5);
    expect(s.error).toBe('HTTP 403');

    const off = createApp(createMemoryStore(), { adminKey: KEY, filesDir: TMP });
    expect((await request(off).get('/api/calendar').set(auth)).body).toMatchObject({ events: [], fetchedAt: null, error: 'הלוח הכלכלי כבוי' });
  });

  it('the advisor gets the events (with results of recent ones)', async () => {
    let data = '';
    const model: AdvisorModel = async (req) => {
      data = (req.messages[0]!.content as Array<{ type: string; text?: string }>).find((b) => b.text?.startsWith('DATA'))!.text!;
      return { content: [{ type: 'text', text: 'ok' }], text: 'ok', stopReason: 'end_turn' };
    };
    const app = createApp(createMemoryStore(), { adminKey: KEY, filesDir: TMP, calendarFetcher: async () => events(), advisorModel: model });
    const s = (await request(app).post('/api/advisor/sessions').set(auth).send({ symbol: 'FX:XAUUSD', question: 'x' }).expect(201)).body;
    for (let i = 0; i < 50 && !data; i++) await new Promise((r) => setTimeout(r, 10));
    expect(data).toContain('Economic calendar (TradingView), USD events');
    expect(data).toContain('[HIGH] Non Farm Payrolls');
    expect(data).toContain('forecast 150K, previous 142K');
    expect(data).toContain('[HIGH] CPI');
    expect(data).toContain('actual 3.1%');
    expect(data).not.toContain('Building Permits'); // low importance
    expect(data).not.toContain('ECB'); // not a gold currency
    const v = (await request(app).get(`/api/advisor/sessions/${s.id}`).set(auth)).body;
    expect(v.included).toContain('לוח כלכלי (1 אירועים חשובים קרובים)');
  });
});
