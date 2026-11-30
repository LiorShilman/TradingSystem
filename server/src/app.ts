import { currenciesForSymbol, normalizeSymbol } from '@trading/shared';
import express from 'express';
import { AlertEngine } from './alerts';
import { CalendarHub, type CalendarFetcher } from './calendar';
import { CandleHub } from './candles';
import { advisorRouter, type AdvisorModel } from './routes/advisor';
import type { FxcmgrClient } from './broker';
import { FileStore, type BinaryFetcher } from './files';
import type { Fetcher } from './fx';
import { adminAuth, errorHandler } from './http';
import { accountsRouter } from './routes/accounts';
import { alertsRouter, webhookRouter } from './routes/alerts';
import { brokerRouter, type BrokerDefaults } from './routes/broker';
import { cashflowsRouter } from './routes/cashflows';
import { exportRouter } from './routes/export';
import { fxRouter } from './routes/fx';
import { filesRouter, planningRouter } from './routes/planning';
import { QuoteHub } from './quotes';
import { SpecHub } from './specs';
import type { TvQuoteClient } from './tradingview';
import { quotesRouter } from './routes/quotes';
import { settingsRouter } from './routes/settings';
import { telegramRouter } from './routes/telegram';
import { tradesRouter } from './routes/trades';
import { watchlistsRouter } from './routes/watchlists';
import { Telegram } from './telegram';
import type { Store } from './store/types';

export interface AppOptions {
  adminKey: string;
  /** Where screenshots are written. */
  filesDir: string;
  fxFetcher?: Fetcher;
  fxcmgrClient?: FxcmgrClient;
  binaryFetcher?: BinaryFetcher;
  brokerDefaults?: BrokerDefaults;
  telegram?: Telegram;
  webhookSecret?: string | null;
  publicUrl?: string | null;
  webhookUrl?: string | null;
  /** TradingView price fallback for pairs FXCM doesn't update. Off unless given (tests stay offline). */
  tvQuoteClient?: TvQuoteClient | null;
  /** Chart advisor (Claude). Null/absent → the advisor answers 503. */
  advisorModel?: AdvisorModel | null;
  /** TradingView economic calendar. Off unless given (tests stay offline). */
  calendarFetcher?: CalendarFetcher | null;
}

export function createApp(store: Store, opts: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback'); // behind IIS on the same machine
  // The advisor takes a chart screenshot (base64) in the body.
  app.use('/api/advisor', express.json({ limit: '8mb' }));
  app.use(express.json({ limit: '1mb' }));

  const files = new FileStore(opts.filesDir, opts.adminKey);
  const quoteHub = new QuoteHub(store, { fxcmgr: opts.fxcmgrClient, tv: opts.tvQuoteClient });
  app.locals.quoteHub = quoteHub;
  const specHub = new SpecHub(store, opts.fxcmgrClient);
  const candleHub = new CandleHub(store, opts.fxcmgrClient);
  const calendar = new CalendarHub(
    opts.calendarFetcher ??
      (async () => {
        throw new Error('הלוח הכלכלי כבוי');
      }),
  );
  const telegram = opts.telegram ?? new Telegram(null, store);
  const alertEngine = new AlertEngine(store, telegram, { publicUrl: opts.publicUrl, isLive: (s) => quoteHub.isLive(s) });
  app.locals.alertEngine = alertEngine;
  const api = express.Router();

  // Public: liveness only, no data.
  api.get('/health', async (_req, res) => {
    try {
      await store.ping();
      res.json({ ok: true, db: 'ok' });
    } catch {
      res.status(503).json({ ok: false, db: 'unreachable' });
    }
  });
  // Public but signed: images for <img> tags.
  api.use('/files', filesRouter(store, files));
  // Public, secret in the body: TradingView alerts.
  api.use(webhookRouter(alertEngine, opts.webhookSecret ?? null));

  api.use(adminAuth(opts.adminKey));
  api.get('/auth/check', (_req, res) => {
    res.json({ ok: true });
  });
  api.use(brokerRouter(store, opts.brokerDefaults ?? { fxcmgrUrl: 'http://localhost:11000', fxcmgrHost: '' }, opts.fxcmgrClient));
  api.use('/accounts', accountsRouter(store));
  api.use('/cashflows', cashflowsRouter(store));
  api.use('/settings', settingsRouter(store));
  api.use('/fx', fxRouter(store, { fetcher: opts.fxFetcher, fxcmgrClient: opts.fxcmgrClient }));
  api.use('/quotes', quotesRouter(quoteHub));
  // Any change to plans/ideas/assets → the alert engine reloads its cached copy.
  api.use((req, res, next) => {
    if (req.method !== 'GET') res.on('finish', () => alertEngine.invalidate());
    next();
  });
  api.use(planningRouter(store, files, opts.binaryFetcher));
  api.use('/trades', tradesRouter(store, files, specHub));
  // CFD spec from the broker (null for currency pairs and non-FXCM symbols).
  api.get('/instruments/spec', async (req, res) => {
    const s = typeof req.query.symbol === 'string' ? normalizeSymbol(req.query.symbol) : null;
    res.json(s ? await specHub.get(s) : null);
  });
  api.use('/watchlists', watchlistsRouter(store));
  api.use('/advisor', advisorRouter(store, { quoteHub, candles: candleHub, specs: specHub, calendar }, opts.advisorModel ?? null));
  // Economic calendar: the whole window, or what's coming for one symbol's currencies.
  api.get('/calendar', async (_req, res) => {
    res.json(await calendar.get());
  });
  api.get('/calendar/upcoming', async (req, res) => {
    const symbol = typeof req.query.symbol === 'string' ? normalizeSymbol(req.query.symbol) : null;
    const hours = Math.min(168, Math.max(1, Number(req.query.hours) || 24));
    const min = Number(req.query.min) === 0 ? 0 : Number(req.query.min) === -1 ? -1 : 1;
    const currencies = symbol ? currenciesForSymbol(symbol) : [];
    res.json({ currencies, ...(await calendar.around(currencies, { hours, minImportance: min })) });
  });
  api.use('/alerts', alertsRouter(store, alertEngine, { secret: opts.webhookSecret ?? null, publicUrl: opts.publicUrl ?? null, webhookUrl: opts.webhookUrl ?? null }));
  api.use('/telegram', telegramRouter(store, telegram));
  api.use('/export', exportRouter(store));
  api.use((_req, res) => {
    res.status(404).json({ error: 'נתיב לא קיים' });
  });

  app.use('/api', api);
  app.use(errorHandler);
  return app;
}
