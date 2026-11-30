import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { dec, pipSize, symbolTicker } from '@trading/shared';
import { CurrencyFlag } from './Flag';

// Windows doesn't render flag emojis, so currency flags are SVG files (components/Flag); CCY keeps colors and names.
const CCY: Record<string, { sign: string; cls: string; accent: string; name: string }> = {
  USD: { sign: '$', cls: 'bg-emerald-500/15 text-emerald-600 ring-emerald-500/30 dark:text-emerald-300', accent: 'border-s-emerald-500', name: 'דולר אמריקאי' },
  EUR: { sign: '€', cls: 'bg-blue-500/15 text-blue-600 ring-blue-500/30 dark:text-blue-300', accent: 'border-s-blue-500', name: 'אירו' },
  GBP: { sign: '£', cls: 'bg-violet-500/15 text-violet-600 ring-violet-500/30 dark:text-violet-300', accent: 'border-s-violet-500', name: 'לירה שטרלינג' },
  JPY: { sign: '¥', cls: 'bg-rose-500/15 text-rose-600 ring-rose-500/30 dark:text-rose-300', accent: 'border-s-rose-500', name: 'ין יפני' },
  CHF: { sign: '₣', cls: 'bg-red-500/15 text-red-600 ring-red-500/30 dark:text-red-300', accent: 'border-s-red-500', name: 'פרנק שווייצרי' },
  AUD: { sign: 'A$', cls: 'bg-amber-500/15 text-amber-600 ring-amber-500/30 dark:text-amber-300', accent: 'border-s-amber-500', name: 'דולר אוסטרלי' },
  CAD: { sign: 'C$', cls: 'bg-orange-500/15 text-orange-600 ring-orange-500/30 dark:text-orange-300', accent: 'border-s-orange-500', name: 'דולר קנדי' },
  CNY: { sign: '元', cls: 'bg-yellow-500/15 text-yellow-600 ring-yellow-500/30 dark:text-yellow-300', accent: 'border-s-yellow-500', name: 'יואן סיני' },
  NZD: { sign: 'N$', cls: 'bg-teal-500/15 text-teal-600 ring-teal-500/30 dark:text-teal-300', accent: 'border-s-teal-500', name: 'דולר ניו זילנדי' },
};

/** Accent border class and Hebrew name of a currency (for section headers). */
export const currencyMeta = (code: string) => CCY[code] ?? { sign: code[0] ?? '?', cls: 'bg-slate-500/15 text-slate-500 ring-slate-500/30', accent: 'border-s-slate-500', name: code };


/** "1.09830" → big "1.0983" + small "0" (the pipette), like TradingView. */
function Price({ value }: { value: string }) {
  const [rawInt = '', frac = ''] = value.split('.');
  // Thousands separators for big prices (BTC 61,749.38; market caps); small prices stay as quoted.
  const int = rawInt.length > 4 ? Number(rawInt).toLocaleString('en-US') : rawInt;
  const pipette = frac.length >= 3 ? frac.slice(-1) : '';
  const main = pipette ? `${int}.${frac.slice(0, -1)}` : frac ? `${int}.${frac}` : int;
  return (
    <span dir="ltr" className="tabular-nums">
      <span className="text-2xl font-semibold tracking-tight">{main}</span>
      {pipette && <sup className="ms-px text-sm font-medium opacity-70">{pipette}</sup>}
    </span>
  );
}

function Sparkline({ points, up }: { points: Array<[number, string]>; up: boolean }) {
  const id = useRef(`g${Math.random().toString(36).slice(2)}`).current;
  if (points.length < 2) return <div className="flex h-10 items-center justify-center text-[11px] text-slate-400">אוסף נתונים…</div>;
  const ys = points.map(([, p]) => Number(p)); // display only — no money math here
  const min = Math.min(...ys);
  const max = Math.max(...ys);
  const span = max - min || 1;
  const W = 100;
  const H = 32;
  const xy = ys.map((y, i) => [(i / (ys.length - 1)) * W, H - ((y - min) / span) * (H - 4) - 2] as const);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  const area = `${line} L${W},${H} L0,${H} Z`;
  const color = up ? 'rgb(16 185 129)' : 'rgb(244 63 94)';
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-10 w-full" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export interface PairTileProps {
  symbol: string;
  price: string | null;
  points: Array<[number, string]>;
  activePlans?: number;
  ideas?: number;
  /** Price is inside the entry zone of an active plan. */
  inZone?: boolean;
  /** Where the price came from: 'fxcmgr' (the broker) or 'tradingview' (fallback). */
  source?: string;
  /** Minutes the price is behind real time (TradingView without a subscription). */
  delayedMin?: number;
  /** Instrument name from TradingView. */
  name?: string;
  /** Edit mode: remove from the watchlist. */
  onRemove?: () => void;
  /** Prices were loaded and neither FXCM nor TradingView has this symbol. */
  noSource?: boolean;
  /** TradingView reports the market closed: a still price is expected, not a fault. */
  closed?: boolean;
  /** Best bid / ask, when the source has them. */
  bid?: string;
  ask?: string;
}

export function PairTile({ symbol, price, points, activePlans = 0, ideas = 0, inZone = false, source, delayedMin, name, onRemove, noSource = false, closed = false, bid, ask }: PairTileProps) {
  const t = symbolTicker(symbol);
  const exchange = symbol.split(':')[0] ?? '';
  const base = t.slice(0, 3);
  const quote = t.slice(3);
  // Currency badges only for real currency pairs; anything else (gold, crypto, indices, stocks) gets a plain header.
  const isPair = /^[A-Z]{6}$/.test(t) && !!CCY[base] && !!CCY[quote];
  // FXCM's own feed on TradingView: a frozen price there means FXCM, not a closed market.
  const fxcmLike = exchange === 'FX';

  // Flash green/red when the price moves.
  const prev = useRef<string | null>(null);
  const [flash, setFlash] = useState<'up' | 'down' | null>(null);
  // Direction of the last tick: the price stays green/red until the next move, as on a dealing screen.
  const [tick, setTick] = useState<'up' | 'down' | null>(null);
  useEffect(() => {
    if (price && prev.current && price !== prev.current) {
      const d = dec(price).gt(dec(prev.current)) ? 'up' : 'down';
      setFlash(d);
      setTick(d);
      const tm = setTimeout(() => setFlash(null), 900);
      prev.current = price;
      return () => clearTimeout(tm);
    }
    prev.current = price;
  }, [price]);

  const minutes = points.length >= 2 ? Math.round((points.at(-1)![0] - points[0]![0]) / 60000) : 0;
  // Live FX moves within seconds; a price identical for 5+ minutes means the feed is frozen
  // (typically a pair missing from the FXCM subscription list). Never present it as live.
  const stale = minutes >= 5 && new Set(points.map((p) => p[1])).size === 1;
  // Sampled within the last minute (the server samples every 20s) and actually moving.
  const fresh = !stale && !closed && points.length > 0 && Date.now() - points.at(-1)![0] < 60_000;
  const first = points[0]?.[1];
  const last = price ?? points.at(-1)?.[1];
  const changePct = !stale && !closed && first && last && points.length >= 2 ? dec(last).minus(dec(first)).div(dec(first)).times(100) : null;
  const up = changePct ? !changePct.isNegative() : true;
  // Spread in pips for currency pairs and gold/silver, in price units otherwise (indices, oil, crypto).
  const pipQuoted = isPair || /^X(AU|AG)/.test(t);
  const spread = bid && ask ? (pipQuoted ? dec(ask).minus(dec(bid)).div(pipSize(symbol)).toFixed(1) : dec(ask).minus(dec(bid)).toString()) : null;
  const tickColor = stale || closed ? '' : tick === 'up' ? 'text-emerald-600 dark:text-emerald-400' : tick === 'down' ? 'text-rose-600 dark:text-rose-400' : '';

  const tile = (
    <Link
      to={`/assets/${encodeURIComponent(symbol)}`}
      className={`group relative flex h-full flex-col gap-2 overflow-hidden rounded-2xl border bg-gradient-to-br p-4 transition duration-300 hover:-translate-y-0.5 hover:shadow-lg
        ${inZone ? 'border-amber-400 shadow-[0_0_0_1px_rgb(251_191_36),0_0_24px_-4px_rgb(251_191_36/0.6)]' : 'border-slate-200 hover:border-sky-400 dark:border-slate-800 dark:hover:border-sky-500/60'}
        from-white to-slate-50 dark:from-slate-900 dark:to-slate-950
        ${flash === 'up' ? 'bg-emerald-500/10' : flash === 'down' ? 'bg-rose-500/10' : ''}`}
    >
      {/* flash overlay */}
      <span
        aria-hidden
        className={`pointer-events-none absolute inset-0 transition-opacity duration-700 ${flash ? 'opacity-100' : 'opacity-0'} ${flash === 'up' ? 'bg-emerald-500/10' : 'bg-rose-500/10'}`}
      />

      {/* Row 1: name (currency flags for real pairs) */}
      <div className="relative flex items-center gap-2.5" dir="ltr">
        {isPair ? (
          <>
            <div className="flex shrink-0 items-center gap-1">
              <CurrencyFlag code={base} size="md" />
              <CurrencyFlag code={quote} size="md" />
            </div>
            <span className="min-w-0 truncate text-[15px] font-semibold tracking-wide">
              {base}
              <span className="mx-0.5 font-normal text-slate-400">/</span>
              {quote}
            </span>
          </>
        ) : (
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold tracking-wide">
              {t} <span className="text-[10px] font-normal text-slate-400">{exchange}</span>
            </div>
            {name && <div className="truncate text-[11px] text-slate-500" title={name}>{name}</div>}
          </div>
        )}
        {source === 'tradingview' && fxcmLike && (
          <span className="ms-auto shrink-0 rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-600 dark:text-indigo-300" title="FXCM לא מעדכן את הנכס הזה — המחיר מ-TradingView">
            TV
          </span>
        )}
      </div>

      {/* Row 2: price + change */}
      <div className="relative flex items-end justify-between gap-2" dir="ltr">
        <div className={`flex items-center gap-1 ${stale ? 'opacity-50' : ''} ${tickColor} transition-colors duration-300`} title="הצבע לפי כיוון השינוי האחרון במחיר">
          {price ? <Price value={price} /> : <span className="text-2xl font-semibold text-slate-400">—</span>}
          {tickColor && (
            <span className="text-[10px]" aria-hidden>
              {tick === 'up' ? '▲' : '▼'}
            </span>
          )}
        </div>
        {changePct && (
          <span
            className={`mb-1 shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums ${up ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'}`}
            title={`שינוי ב-${minutes} הדקות האחרונות`}
          >
            {up ? '▲' : '▼'} {changePct.abs().toFixed(2)}%
          </span>
        )}
      </div>

      {spread !== null && !closed && (
        <div className="relative -mt-1 flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums text-slate-500" dir="ltr">
          <span>
            BID <span className="text-slate-700 dark:text-slate-300">{bid}</span>
          </span>
          <span className="rounded bg-slate-500/10 px-1.5 py-px text-[10px]" title={pipQuoted ? 'מרווח בפיפס' : 'מרווח (Ask פחות Bid)'}>
            {spread}
          </span>
          <span>
            ASK <span className="text-slate-700 dark:text-slate-300">{ask}</span>
          </span>
        </div>
      )}

      <div className="relative -mx-1">
        {noSource && !price ? (
          <div className="flex h-10 items-center justify-center rounded-lg bg-slate-500/10 text-[11px] text-slate-500" title="FXCM לא מכיר את הסימול (או שאינו ברשימת המינוי), ו-TradingView לא מחזיר לו מחיר">
            אין מקור מחיר לסימול הזה
          </div>
        ) : closed ? (
          <div className="flex h-10 items-center justify-center gap-1.5 rounded-lg bg-slate-500/10 text-[11px] font-medium text-slate-500 dark:text-slate-400" title="לפי TradingView השוק סגור עכשיו (סוף שבוע, חג או מחוץ לשעות המסחר) — המחיר האחרון ידוע">
            🌙 השוק סגור
          </div>
        ) : stale ? (
          <div
            className="flex h-10 items-center justify-center rounded-lg bg-amber-500/10 text-[11px] font-medium text-amber-600 dark:text-amber-400"
            title={fxcmLike ? 'המחיר זהה כבר מספר דקות — FXCM לא מעדכן, ו-TradingView לא זמין כרגע' : 'המחיר לא זז כבר מספר דקות — ייתכן שהמסחר סגור עכשיו'}
          >
            {fxcmLike ? '⚠ המחיר לא מתעדכן' : 'אין תנועה — מסחר סגור?'}
          </div>
        ) : (
          <Sparkline points={price && points.length ? [...points, [Date.now(), price]] : points} up={up} />
        )}
      </div>

      <div className="relative flex min-h-5 flex-wrap items-center gap-1.5 text-[11px]">
        {inZone && <span className="rounded-full bg-amber-400/20 px-2 py-0.5 font-semibold text-amber-600 dark:text-amber-300">🎯 באזור כניסה</span>}
        {activePlans > 0 && <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-sky-600 dark:text-sky-300">{activePlans} תוכניות</span>}
        {ideas > 0 && <span className="rounded-full bg-slate-500/15 px-2 py-0.5 text-slate-600 dark:text-slate-300">{ideas} רעיונות</span>}
        {delayedMin ? (
          <span className="ms-auto rounded bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-300" title="מחיר מ-TradingView בלי מינוי לנתונים בזמן אמת — לא נשלחות עליו התראות">
            מאוחר {delayedMin} דק׳
          </span>
        ) : null}
        {fresh && !delayedMin && (
          <span className="ms-auto inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400" title={minutes > 0 ? `הגרף והשינוי באחוזים: ${minutes} הדקות האחרונות` : undefined}>
            <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
            חי
          </span>
        )}
      </div>
    </Link>
  );
  if (!onRemove) return tile;
  return (
    <div className="relative h-full">
      {tile}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`הסר את ${symbol} מהרשימה`}
        title="הסר מהרשימה"
        className="absolute -top-2 -left-2 z-[1] flex size-7 items-center justify-center rounded-full bg-rose-600 text-sm font-bold text-white shadow-lg hover:bg-rose-500"
      >
        ✕
      </button>
    </div>
  );
}
