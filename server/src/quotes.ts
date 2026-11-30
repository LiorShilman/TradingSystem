import { Decimal, decStr, parseFxcmgrQuote, parseFxcmgrQuotes, type FxcmgrConfig, type FxcmgrOfferQuote, type TvQuote } from '@trading/shared';
import { defaultFxcmgrClient, type FxcmgrClient } from './broker';
import { activeFxcmgr } from './fx';
import type { Store } from './store/types';
import type { TvQuoteClient } from './tradingview';

export type QuoteSource = 'fxcmgr' | 'tradingview';

export interface Quote {
  /** Bid for FXCM and TradingView FX (as charts show it); last trade otherwise. */
  price: string;
  at: string;
  source: QuoteSource;
  /** Best bid / ask — FXCM only (TradingView's scanner bid/ask are out of step with its price). */
  bid?: string;
  ask?: string;
  /** Minutes behind real time (TradingView without a data subscription); absent = real time. */
  delayedMin?: number;
  /** Instrument description from TradingView, when known. */
  name?: string;
  /** TradingView reports the market closed (weekend, holiday, outside hours) — a still price is expected, not a fault. */
  closed?: true;
}

/**
 * FXCM offer names for TradingView "FX:" tickers that aren't 6-letter pairs, most likely first.
 * The index CFDs in this account are the futures-based ones with an "F" suffix (SPX500F, NAS100F,
 * US2000F — verified 27/11/2026); the plain names are kept as a fallback for other account types.
 */
const FXCM_CFDS: Record<string, readonly string[]> = {
  USOIL: ['USOil'],
  UKOIL: ['UKOil'],
  SPX500: ['SPX500F', 'SPX500'],
  NAS100: ['NAS100F', 'NAS100'],
  US2000: ['US2000F', 'US2000'],
  US30: ['US30F', 'US30'],
  GER30: ['GER30F', 'GER30'],
  UK100: ['UK100F', 'UK100'],
  JPN225: ['JPN225F', 'JPN225'],
  FRA40: ['FRA40F', 'FRA40'],
  AUS200: ['AUS200F', 'AUS200'],
  NGAS: ['NGAS'],
  COPPER: ['Copper'],
};

/**
 * FXCM offer names to try for a TradingView symbol: only the "FX:" exchange (TradingView's FXCM feed) —
 * "BITSTAMP:BTCUSD" also has 6 letters but is not an FXCM pair. Gold/silver are XAU/USD, XAG/USD.
 */
export function fxcmOffers(symbol: string): readonly string[] {
  const [ex, t] = symbol.split(':');
  if (ex !== 'FX' || !t) return [];
  if (/^[A-Z]{6}$/.test(t)) return [`${t.slice(0, 3)}/${t.slice(3)}`];
  return FXCM_CFDS[t] ?? [];
}

/** An offer FXCM doesn't serve (not in the subscription) is retried only this often. */
const UNKNOWN_OFFER_RETRY_MS = 10 * 60 * 1000;
/** An offer FXCM has answered before that now fails (bridge restarting / reconnecting) is retried sooner. */
const KNOWN_OFFER_RETRY_MS = 30 * 1000;

/** A page polls about every 2s: FXCM is asked at most this often (one batch request to the local bridge). */
const FRESH_MS = 1_500;
/** TradingView's scanner is unofficial: never asked more often than this per symbol. */
const TV_FRESH_MS = 15_000;
/** The active bridge config is read from the store at most this often. */
const CFG_FRESH_MS = 30_000;
/** An older bridge without models=Quotes (or a failed batch): one request per pair, batch retried after this. */
const BATCH_RETRY_MS = 60_000;
const HISTORY_MS = 60 * 60 * 1000; // keep one hour
/** Sparkline resolution: prices arrive every ~2s, history keeps a point at most this often. */
const HISTORY_STEP_MS = 15_000;
const SAMPLE_MS = 20_000;
/** An FXCM price unchanged this long is treated as frozen (pair missing from the FXCM subscription list). */
export const FXCM_FROZEN_MS = 3 * 60 * 1000;

export interface QuoteHubOptions {
  fxcmgr?: FxcmgrClient;
  /** TradingView fallback; null = FXCM only. */
  tv?: TvQuoteClient | null;
  now?: () => number;
}

interface FxPrice {
  price: string;
  bid?: string;
  ask?: string;
}

/**
 * Live prices + a short in-memory history for sparklines.
 * Source per symbol: FXCM (the broker) while it streams the offer and its price moves; TradingView when
 * FXCM doesn't stream that offer (not in the subscription) or its price has been frozen for FXCM_FROZEN_MS.
 * FXCM keeps being polled, so a pair that comes alive there switches back. History holds only prices
 * actually observed — nothing interpolated — and restarts when the source changes, so a jump between
 * feeds never looks like a price move.
 */
export class QuoteHub {
  private latest = new Map<string, { q: Quote; t: number }>();
  private history = new Map<string, Array<[number, string]>>();
  private historySource = new Map<string, QuoteSource>();
  /** Last FXCM price per symbol and since when it has been that price. */
  private fxcm = new Map<string, { price: string; since: number }>();
  private tvCache = new Map<string, { q: TvQuote; t: number }>();
  private cfgCache: { v: FxcmgrConfig | null; t: number } | null = null;
  private batchRetryAt = -Infinity;
  private fxcmgr: FxcmgrClient;
  private tv: TvQuoteClient | null;
  private now: () => number;

  constructor(
    private store: Store,
    opts: QuoteHubOptions = {},
  ) {
    this.fxcmgr = opts.fxcmgr ?? defaultFxcmgrClient;
    this.tv = opts.tv ?? null;
    this.now = opts.now ?? Date.now;
  }

  /** Offer → when to ask FXCM again after a failure (one-request-per-pair path). */
  private offerRetryAt = new Map<string, number>();
  /** Offers FXCM has served at least once. */
  private knownOffers = new Set<string>();
  private names = new Map<string, string>();

  private record(symbol: string, p: FxPrice, source: QuoteSource, delayedMin = 0, closed = false) {
    const now = this.now();
    const name = this.names.get(symbol);
    const q: Quote = {
      price: p.price,
      at: new Date(now).toISOString(),
      source,
      ...(p.bid && p.ask ? { bid: p.bid, ask: p.ask } : {}),
      ...(delayedMin ? { delayedMin } : {}),
      ...(name ? { name } : {}),
      ...(closed ? { closed: true as const } : {}),
    };
    this.latest.set(symbol, { q, t: now });
    const prevSource = this.historySource.get(symbol);
    this.historySource.set(symbol, source);
    const h = prevSource && prevSource !== source ? [] : (this.history.get(symbol) ?? []);
    if (!h.length || now - h.at(-1)![0] >= HISTORY_STEP_MS) h.push([now, p.price]);
    while (h.length && h[0]![0] < now - HISTORY_MS) h.shift();
    this.history.set(symbol, h);
    return q;
  }

  private noteFxcm(symbol: string, price: string) {
    const prev = this.fxcm.get(symbol);
    if (!prev || prev.price !== price) this.fxcm.set(symbol, { price, since: this.now() });
  }

  private fxcmFrozen(symbol: string) {
    const s = this.fxcm.get(symbol);
    return !!s && this.now() - s.since >= FXCM_FROZEN_MS;
  }

  private async bridgeConfig() {
    if (!this.cfgCache || this.now() - this.cfgCache.t >= CFG_FRESH_MS) this.cfgCache = { v: await activeFxcmgr(this.store), t: this.now() };
    return this.cfgCache.v;
  }

  /**
   * FXCM prices for the symbols, in one bridge request (models=Quotes). Streaming offers land in `live`;
   * offers FXCM knows but doesn't stream land in `idle` (shown only when TradingView has nothing).
   * Falls back to one /subscribe request per pair for an older bridge.
   */
  private async fromFxcm(cfg: FxcmgrConfig, symbols: string[]) {
    const live: Record<string, FxPrice> = {};
    const idle: Record<string, FxPrice> = {};
    const offers = [...new Set(symbols.flatMap((s) => fxcmOffers(s)))];
    if (!offers.length) return { live, idle };

    if (this.now() >= this.batchRetryAt) {
      let rows: Record<string, FxcmgrOfferQuote> | null = null;
      try {
        rows = parseFxcmgrQuotes(await this.fxcmgr(cfg, '/trading/get_model', `models=Quotes:${offers.join(',')}`));
      } catch {
        this.batchRetryAt = this.now() + BATCH_RETRY_MS;
      }
      if (rows) {
        for (const symbol of symbols) {
          const row = fxcmOffers(symbol)
            .map((o) => rows![o])
            .find(Boolean);
          if (!row) continue;
          const p = { price: row.bid, bid: row.bid, ask: row.ask };
          if (row.streaming) {
            live[symbol] = p;
            this.noteFxcm(symbol, row.bid);
          } else idle[symbol] = p;
        }
        return { live, idle };
      }
    }

    for (const symbol of symbols) {
      for (const offer of fxcmOffers(symbol)) {
        if (this.now() < (this.offerRetryAt.get(offer) ?? -Infinity)) continue;
        try {
          const price = decStr(new Decimal(parseFxcmgrQuote(await this.fxcmgr(cfg, '/subscribe', `pairs=${offer}`))));
          live[symbol] = { price };
          this.noteFxcm(symbol, price);
          this.offerRetryAt.delete(offer);
          this.knownOffers.add(offer);
          break;
        } catch {
          // Never served: not in the FXCM subscription. Served before: the bridge is restarting or reconnecting.
          this.offerRetryAt.set(offer, this.now() + (this.knownOffers.has(offer) ? KNOWN_OFFER_RETRY_MS : UNKNOWN_OFFER_RETRY_MS));
        }
      }
    }
    return { live, idle };
  }

  /** TradingView quotes, each symbol asked at most every TV_FRESH_MS. */
  private async fromTv(symbols: string[]): Promise<Record<string, TvQuote>> {
    const out: Record<string, TvQuote> = {};
    const ask: string[] = [];
    for (const s of symbols) {
      const hit = this.tvCache.get(s);
      if (hit && this.now() - hit.t < TV_FRESH_MS) out[s] = hit.q;
      else ask.push(s);
    }
    if (!this.tv || !ask.length) return out;
    try {
      const got = await this.tv(ask);
      for (const [s, q] of Object.entries(got)) {
        out[s] = q;
        this.tvCache.set(s, { q, t: this.now() });
        if (q.name) this.names.set(s, q.name);
      }
    } catch (e) {
      console.error('[quotes] TradingView:', e instanceof Error ? e.message : e);
    }
    return out;
  }

  /** Fresh quotes for symbols; fetches the stale ones. Symbols without any source are absent. */
  async get(symbols: string[]): Promise<Record<string, Quote>> {
    const out: Record<string, Quote> = {};
    const stale = symbols.filter((s) => {
      const hit = this.latest.get(s);
      if (hit && this.now() - hit.t < FRESH_MS) {
        out[s] = hit.q;
        return false;
      }
      return true;
    });
    if (!stale.length) return out;

    const cfg = await this.bridgeConfig();
    const { live, idle } = cfg ? await this.fromFxcm(cfg, stale) : { live: {}, idle: {} };
    const needTv = stale.filter((s) => !(s in live) || this.fxcmFrozen(s));
    const tvq = needTv.length ? await this.fromTv(needTv) : {};

    for (const symbol of stale) {
      const tv = needTv.includes(symbol) ? tvq[symbol] : undefined;
      const fx = live[symbol] ?? idle[symbol];
      // A frozen FXCM price is still returned when TradingView has nothing — the UI marks it as not updating.
      if (tv) out[symbol] = this.record(symbol, { price: tv.price }, 'tradingview', tv.delayedMin, tv.closed); // TradingView's scanner bid/ask lag its close (even ask < bid): not shown
      else if (fx) out[symbol] = this.record(symbol, fx, 'fxcmgr');
    }
    return out;
  }

  /**
   * The price actually moved within the window. A frozen feed (or right after a restart) is never
   * treated as live — alerts skip it.
   */
  isLive(symbol: string, windowMs = 15 * 60 * 1000): boolean {
    if (this.latest.get(symbol)?.q.delayedMin) return false; // delayed data never triggers alerts
    const since = this.now() - windowMs;
    const recent = (this.history.get(symbol) ?? []).filter(([t]) => t >= since);
    return new Set(recent.map(([, p]) => p)).size > 1;
  }

  historyFor(symbols: string[]): Record<string, Array<[number, string]>> {
    return Object.fromEntries(symbols.map((s) => [s, this.history.get(s) ?? []]));
  }

  /** Background sampling of every watched symbol (watchlists, plans, trades…), so sparklines fill even with no page open. */
  startSampler(symbols_: () => Promise<string[]>, onTick?: (quotes: Record<string, Quote>) => Promise<void>) {
    const tick = async () => {
      try {
        // Force a refresh by treating everything as stale for this tick.
        const symbols = [...new Set(await symbols_())];
        for (const s of symbols) this.latest.delete(s);
        const quotes = await this.get(symbols);
        if (onTick) await onTick(quotes);
      } catch (e) {
        console.error('[quotes]', e instanceof Error ? e.message : e);
      }
    };
    void tick();
    const t = setInterval(tick, SAMPLE_MS);
    t.unref();
    return () => clearInterval(t);
  }
}
