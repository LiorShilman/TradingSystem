import { symbolTicker } from './planning';

/** Economic calendar event (TradingView's public calendar). Times are UTC. */
export interface EconEvent {
  id: string;
  title: string;
  country: string;
  currency: string;
  /** -1 low, 0 medium, 1 high. */
  importance: -1 | 0 | 1;
  date: string;
  period: string;
  actual: number | null;
  forecast: number | null;
  previous: number | null;
  /** "%" / "cf" (suffix) or a currency sign such as "$", "C$", "£" (prefix). */
  unit: string;
  /** "K", "M", "B", "T" — after the number. */
  scale: string;
}

export const IMPORTANCE_LABELS: Record<EconEvent['importance'], string> = { 1: 'גבוהה', 0: 'בינונית', [-1]: 'נמוכה' };

/** Countries we ask for: the major currencies traded at FXCM. */
export const CALENDAR_COUNTRIES = ['US', 'EU', 'DE', 'GB', 'JP', 'CH', 'CA', 'AU', 'NZ', 'CN'] as const;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Parse TradingView's calendar answer; drops anything malformed (never guesses a field). */
export function parseTvCalendar(json: unknown): EconEvent[] {
  const list = (json as { result?: unknown })?.result;
  if (!Array.isArray(list)) throw new Error('תשובה לא צפויה מהלוח הכלכלי');
  const out: EconEvent[] = [];
  for (const raw of list) {
    const e = raw as Record<string, unknown>;
    const imp = e.importance;
    if (typeof e.id !== 'string' || typeof e.title !== 'string' || typeof e.date !== 'string' || typeof e.currency !== 'string' || (imp !== -1 && imp !== 0 && imp !== 1)) continue;
    if (Number.isNaN(Date.parse(e.date))) continue;
    out.push({
      id: e.id,
      title: e.title,
      country: typeof e.country === 'string' ? e.country : '',
      currency: e.currency,
      importance: imp,
      date: new Date(e.date).toISOString(),
      period: typeof e.period === 'string' ? e.period : '',
      actual: num(e.actual),
      forecast: num(e.forecast),
      previous: num(e.previous),
      unit: typeof e.unit === 'string' ? e.unit : '',
      scale: typeof e.scale === 'string' ? e.scale : '',
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || b.importance - a.importance);
}

/** Index CFDs and their currency. */
const INDEX_CURRENCY: Array<[RegExp, string]> = [
  [/^(SPX|NAS|US30|US2000|DJI|NDX|ES|NQ|YM|RTY)/, 'USD'],
  [/^(GER|DE40|DAX|EUSTX|ESTX|FRA)/, 'EUR'],
  [/^(UK100|FTSE)/, 'GBP'],
  [/^(JPN|NIK|JP225)/, 'JPY'],
  [/^(AUS200)/, 'AUD'],
  [/^(HKG|CHN)/, 'CNY'],
];

/** Currencies whose releases move a symbol: both sides of a pair; USD for metals, oil and US indices. */
export function currenciesForSymbol(symbol: string): string[] {
  const t = symbolTicker(symbol).toUpperCase();
  if (/^(XAU|XAG|XPT|XPD)/.test(t) || /OIL|^CL|^WTI|^BRENT|NGAS|COPPER/.test(t)) return ['USD'];
  for (const [re, c] of INDEX_CURRENCY) if (re.test(t)) return [c];
  if (/^[A-Z]{6}$/.test(t)) return [...new Set([t.slice(0, 3), t.slice(3)])];
  return ['USD'];
}

/** As TradingView shows it: "C$-5.36B", "3.1%", "142K", "-30Bcf". */
export function fmtEconValue(v: number | null, e: Pick<EconEvent, 'unit' | 'scale'>): string {
  if (v === null) return '';
  const suffixUnit = e.unit === '%' || e.unit === 'cf';
  return `${suffixUnit ? '' : e.unit}${v}${e.scale}${suffixUnit ? e.unit : ''}`;
}
