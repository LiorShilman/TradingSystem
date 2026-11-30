import { Fragment, useEffect, useMemo, useState } from 'react';
import { IMPORTANCE_LABELS, fmtEconValue, formatIsrael, toIsrael, type EconEvent } from '@trading/shared';
import { CurrencyFlag } from '../components/Flag';
import { ErrorBox, PageTitle } from '../components/ui';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';

interface CalendarState {
  events: EconEvent[];
  fetchedAt: string | null;
  error: string | null;
}

const MAJORS = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD', 'CNY'];
const IMPACT_COLOR: Record<EconEvent['importance'], string> = { 1: 'bg-red-500', 0: 'bg-amber-500', [-1]: 'bg-slate-400 dark:bg-slate-500' };

/** Impact as 1–3 bars (low / medium / high) — the label is in the tooltip and for screen readers. */
function Impact({ level }: { level: EconEvent['importance'] }) {
  const n = level + 2;
  return (
    <span className="inline-flex items-end gap-0.5" title={`חשיבות ${IMPORTANCE_LABELS[level]}`} dir="ltr">
      {[1, 2, 3].map((i) => (
        <span key={i} className={`w-1 rounded-sm ${i <= n ? IMPACT_COLOR[level] : 'bg-slate-200 dark:bg-slate-700'}`} style={{ height: 4 + i * 3 }} />
      ))}
      <span className="sr-only">{IMPORTANCE_LABELS[level]}</span>
    </span>
  );
}

const FILTERS_KEY = 'calendarFilters';
interface Filters {
  minImp: -1 | 0 | 1;
  currencies: string[];
  showPast: boolean;
}
function loadFilters(): Filters {
  const d: Filters = { minImp: 0, currencies: [], showPast: false };
  try {
    const v = JSON.parse(localStorage.getItem(FILTERS_KEY) ?? 'null') as Partial<Filters> | null;
    if (!v) return d;
    return {
      minImp: v.minImp === 1 || v.minImp === 0 || v.minImp === -1 ? v.minImp : d.minImp,
      currencies: Array.isArray(v.currencies) ? v.currencies.filter((c) => MAJORS.includes(c)) : d.currencies,
      showPast: v.showPast === true,
    };
  } catch {
    return d;
  }
}

function dayTitle(iso: string, now: number) {
  const d = toIsrael(iso).startOf('day');
  const today = toIsrael(new Date(now).toISOString()).startOf('day');
  const diff = Math.round(d.diff(today, 'days').days);
  const name = d.setLocale('en').toFormat('cccc, MMM d');
  return diff === 0 ? `Today · ${name}` : diff === 1 ? `Tomorrow · ${name}` : diff === -1 ? `Yesterday · ${name}` : name;
}

export function CalendarPage() {
  const cal = useAsync(() => api<CalendarState>('/calendar'), []);
  // Filters are remembered on this device.
  const saved = useMemo(loadFilters, []);
  const [minImp, setMinImp] = useState<-1 | 0 | 1>(saved.minImp);
  const [currencies, setCurrencies] = useState<Set<string>>(new Set(saved.currencies));
  const [showPast, setShowPast] = useState(saved.showPast);
  useEffect(() => {
    try {
      localStorage.setItem(FILTERS_KEY, JSON.stringify({ minImp, currencies: [...currencies], showPast }));
    } catch {
      /* private mode — filters just won't persist */
    }
  }, [minImp, currencies, showPast]);
  // Re-render every minute so "past" and the now line move.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);

  const days = useMemo(() => {
    const list = (cal.data?.events ?? []).filter(
      (e) => e.importance >= minImp && (!currencies.size || currencies.has(e.currency)) && (showPast || Date.parse(e.date) >= now - 2 * 3600000),
    );
    const byDay = new Map<string, EconEvent[]>();
    for (const e of list) {
      const d = toIsrael(e.date).toFormat('yyyy-MM-dd');
      byDay.set(d, [...(byDay.get(d) ?? []), e]);
    }
    return [...byDay];
  }, [cal.data, minImp, currencies, showPast, now]);

  const toggle = (c: string) =>
    setCurrencies((s) => {
      const n = new Set(s);
      if (n.has(c)) n.delete(c);
      else n.add(c);
      return n;
    });

  const seg = (on: boolean) => `px-3 py-1.5 transition ${on ? 'bg-sky-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`;
  const chip = (on: boolean) => `rounded-md px-2 py-1 text-xs font-semibold transition ${on ? 'bg-sky-600 text-white' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`;
  const num = 'py-1.5 text-right font-mono text-[13px] tabular-nums';

  return (
    <div className="space-y-4">
      <PageTitle>לוח כלכלי</PageTitle>
      <ErrorBox message={cal.error ?? (cal.data?.error && !cal.data.fetchedAt ? `הלוח הכלכלי לא זמין כרגע (${cal.data.error})` : null)} />
      {cal.data?.error && cal.data.fetchedAt && <p className="text-xs text-amber-700 dark:text-amber-400">העדכון האחרון נכשל ({cal.data.error}) — מוצג העותק מ-{formatIsrael(cal.data.fetchedAt, 'HH:mm')}.</p>}

      {/* Filters */}
      <div className="card flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
        <div className="flex overflow-hidden rounded-lg border border-slate-300 text-sm dark:border-slate-700">
          {([1, 0, -1] as const).map((v) => (
            <button key={v} className={seg(minImp === v)} onClick={() => setMinImp(v)}>
              {v === 1 ? 'חשובים' : v === 0 ? 'בינוני ומעלה' : 'הכל'}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          <button className={chip(!currencies.size)} onClick={() => setCurrencies(new Set())}>
            כל המטבעות
          </button>
          {MAJORS.map((c) => (
            <button key={c} className={`${chip(currencies.has(c))} inline-flex items-center gap-1.5 font-mono`} dir="ltr" onClick={() => toggle(c)}>
              <CurrencyFlag code={c} />
              {c}
            </button>
          ))}
        </div>
        <label className="ms-auto flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-400">
          <input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} />
          הצג אירועים שעברו
        </label>
      </div>

      {cal.data && !days.length && <p className="card text-sm text-slate-500">אין אירועים בבחירה הזאת.</p>}

      {days.length > 0 && (
        <div className="card overflow-x-auto p-0">
          {/* LTR like the data (English names, numbers): names line up on the left, numbers on the right. */}
          <table className="w-full min-w-[57rem] table-fixed text-sm" dir="ltr">
            <colgroup>
              <col className="w-20" />
              <col className="w-24" />
              <col className="w-20" />
              <col />
              <col className="w-32" />
              <col className="w-32" />
              <col className="w-32" />
              <col className="w-32" />
            </colgroup>
            <thead className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Time</th>
                <th className="py-2 text-left font-medium">Cur.</th>
                <th className="py-2 text-left font-medium">
                  Impact
                </th>
                <th className="py-2 text-left font-medium">Event</th>
                <th className="py-2 text-left font-medium">Period</th>
                <th className="py-2 text-right font-medium">Actual</th>
                <th className="py-2 text-right font-medium">Forecast</th>
                <th className="px-3 py-2 text-right font-medium">Previous</th>
              </tr>
            </thead>
            <tbody>
              {days.map(([day, list]) => {
                const nowIdx = list.findIndex((e) => Date.parse(e.date) >= now);
                const isToday = toIsrael(list[0]!.date).hasSame(toIsrael(new Date(now).toISOString()), 'day');
                return (
                  <Fragment key={day}>
                    <tr className="bg-slate-50 dark:bg-slate-800/50">
                      <td colSpan={8} className="px-3 py-1.5 text-left text-xs font-semibold text-slate-700 dark:text-slate-300">
                        <span>
                        {dayTitle(list[0]!.date, now)}</span>
                      </td>
                    </tr>
                    {list.map((e, i) => {
                      const past = Date.parse(e.date) < now;
                      const time = formatIsrael(e.date, 'HH:mm');
                      const sameTime = i > 0 && formatIsrael(list[i - 1]!.date, 'HH:mm') === time;
                      return (
                        <Fragment key={e.id}>
                          {isToday && i === nowIdx && (
                            <tr>
                              <td colSpan={8} className="p-0">
                                <div className="flex items-center gap-2 px-3 py-0.5">
                                  <span className="text-[10px] font-bold text-sky-600 dark:text-sky-400">Now {formatIsrael(new Date(now).toISOString(), 'HH:mm')}</span>
                                  <span className="h-px flex-1 bg-sky-500" />
                                </div>
                              </td>
                            </tr>
                          )}
                          <tr
                            className={`${sameTime ? '' : 'border-t border-slate-100 dark:border-slate-800/70'} hover:bg-slate-50 dark:hover:bg-slate-800/40 ${past ? 'opacity-50' : ''} ${e.importance === 1 ? 'font-medium' : ''}`}
                          >
                            <td className="px-3 py-1.5 text-left font-mono text-[13px] tabular-nums text-slate-600 dark:text-slate-400">{sameTime ? '' : time}</td>
                            <td className="py-1.5 text-left font-mono text-xs font-semibold">
                          <span className="inline-flex items-center gap-1.5">
                            <CurrencyFlag code={e.currency} />
                            {e.currency}
                          </span>
                        </td>
                            <td className="py-1.5">
                              <Impact level={e.importance} />
                            </td>
                            <td className={`truncate py-1.5 pr-3 text-left ${e.importance === -1 ? 'text-slate-500 dark:text-slate-400' : ''}`} title={e.title}>
                              {e.title}
                            </td>
                            <td className="truncate py-1.5 pr-2 text-left text-xs font-normal text-slate-500 dark:text-slate-400" title={e.period}>
                              {e.period}
                            </td>
                            <td className={`${num} font-bold`}>
                              {fmtEconValue(e.actual, e)}
                            </td>
                            <td className={`${num} text-slate-600 dark:text-slate-400`}>
                              {fmtEconValue(e.forecast, e)}
                            </td>
                            <td className={`${num} px-3 text-slate-600 dark:text-slate-400`}>
                              {fmtEconValue(e.previous, e)}
                            </td>
                          </tr>
                        </Fragment>
                      );
                    })}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-slate-500">
        מקור: הלוח הכלכלי של TradingView · שעון ישראל
        {cal.data?.fetchedAt && ` · עודכן ${formatIsrael(cal.data.fetchedAt, 'HH:mm')}`}
      </p>
    </div>
  );
}

/** "⚠ Non Farm Payrolls (USD) בעוד 3 שעות" for a plan's symbol: high-importance events in the next 24h. */
export function UpcomingEvents({ symbol }: { symbol: string }) {
  const up = useAsync(() => api<{ events: EconEvent[]; ok: boolean }>(`/calendar/upcoming?symbol=${encodeURIComponent(symbol)}&hours=24&min=1`), [symbol]);
  const events = up.data?.events ?? [];
  if (!events.length) return null;
  const inText = (iso: string) => {
    const mins = Math.round((Date.parse(iso) - Date.now()) / 60000);
    return mins < 60 ? `בעוד ${Math.max(0, mins)} דק׳` : `בעוד ${Math.round(mins / 60)} שעות`;
  };
  return (
    <div className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
      {events.map((e) => (
        <p key={e.id}>
          ⚠ <span dir="ltr">{e.title}</span> (<span dir="ltr" className="inline-flex items-center gap-1 align-middle"><CurrencyFlag code={e.currency} />{e.currency}</span>) {inText(e.date)} · {formatIsrael(e.date, 'HH:mm')}
          {e.forecast !== null && <span className="text-xs"> · תחזית <span dir="ltr">{fmtEconValue(e.forecast, e)}</span></span>}
        </p>
      ))}
    </div>
  );
}
