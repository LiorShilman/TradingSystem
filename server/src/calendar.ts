import { CALENDAR_COUNTRIES, parseTvCalendar, type EconEvent } from '@trading/shared';

/** Raw calendar JSON for a UTC window. Injectable for tests. */
export type CalendarFetcher = (fromIso: string, toIso: string) => Promise<unknown>;

const CAL_URL = 'https://economic-calendar.tradingview.com/events';

/**
 * TradingView's public economic calendar (no account, no key). Unofficial: it answers only with a
 * tradingview.com Origin. If it changes or refuses, the calendar is simply empty with an error — never guessed.
 */
export const defaultCalendarFetcher: CalendarFetcher = async (from, to) => {
  const url = `${CAL_URL}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&countries=${CALENDAR_COUNTRIES.join(',')}`;
  const res = await fetch(url, {
    headers: { Origin: 'https://www.tradingview.com', 'User-Agent': 'Mozilla/5.0 (trading-journal)' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`לוח כלכלי: HTTP ${res.status}`);
  return res.json();
};

const TTL_MS = 30 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

export interface CalendarState {
  events: EconEvent[];
  /** When the events were fetched; null = never. */
  fetchedAt: string | null;
  /** Last fetch error (events may be older then). */
  error: string | null;
}

/** One window (yesterday → 8 days ahead), refreshed every 30 minutes; the last good copy is kept on error. */
export class CalendarHub {
  private state: CalendarState = { events: [], fetchedAt: null, error: null };
  private lastTry = 0;
  private inflight: Promise<void> | null = null;

  constructor(
    private fetcher: CalendarFetcher = defaultCalendarFetcher,
    private now: () => number = Date.now,
  ) {}

  async get(): Promise<CalendarState> {
    const age = this.state.fetchedAt ? this.now() - Date.parse(this.state.fetchedAt) : Infinity;
    const due = age >= TTL_MS && this.now() - this.lastTry >= (this.state.error ? RETRY_MS : 0);
    if (due) {
      this.inflight ??= this.refresh().finally(() => (this.inflight = null));
      await this.inflight;
    }
    return this.state;
  }

  private async refresh() {
    this.lastTry = this.now();
    const t = this.now();
    try {
      const events = parseTvCalendar(await this.fetcher(new Date(t - DAY).toISOString(), new Date(t + 8 * DAY).toISOString()));
      this.state = { events, fetchedAt: new Date(t).toISOString(), error: null };
    } catch (e) {
      this.state = { ...this.state, error: e instanceof Error ? e.message : 'הלוח הכלכלי לא זמין' };
    }
  }

  /** Events for some currencies in [now - pastHours, now + hours], at least minImportance. */
  async around(currencies: string[], opts: { hours: number; pastHours?: number; minImportance: -1 | 0 | 1 }): Promise<{ events: EconEvent[]; ok: boolean }> {
    const s = await this.get();
    const now = this.now();
    const from = now - (opts.pastHours ?? 0) * 3600000;
    const to = now + opts.hours * 3600000;
    const cur = new Set(currencies);
    return {
      ok: !!s.fetchedAt,
      events: s.events.filter((e) => {
        const t = Date.parse(e.date);
        return t >= from && t <= to && e.importance >= opts.minImportance && cur.has(e.currency);
      }),
    };
  }
}
