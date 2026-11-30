import { ADHERENCE, ADHERENCE_LABELS, type Trade } from './journal';
import { Decimal, dec } from './money';
import { DIRECTION_LABELS, DIRECTIONS } from './planning';
import { toIsrael } from './time';
import type { Currency } from './schemas';

/** What the stats read from a trade. */
export type StatTrade = Pick<Trade, 'id' | 'status' | 'r' | 'netPnl' | 'currency' | 'openedAt' | 'closedAt' | 'symbol' | 'direction' | 'strategy' | 'followedPlan' | 'emotionEntry'>;

export interface GroupStats {
  key: string;
  label: string;
  count: number;
  wins: number;
  /** % of trades with R > 0. */
  winRate: number;
  avgR: string;
  totalR: string;
}

export interface CurvePoint {
  id: string;
  /** closedAt, UTC ISO. */
  t: string;
  r: string;
  cum: string;
}

export const STAT_GROUPS = ['symbol', 'direction', 'strategy', 'weekday', 'hour', 'followedPlan', 'emotion'] as const;
export type StatGroup = (typeof STAT_GROUPS)[number];
export const STAT_GROUP_LABELS: Record<StatGroup, string> = {
  symbol: 'לפי נכס',
  direction: 'לפי כיוון',
  strategy: 'לפי אסטרטגיה',
  weekday: 'לפי יום פתיחה',
  hour: 'לפי שעת פתיחה (שעון ישראל)',
  followedPlan: 'עקבתי אחרי התוכנית?',
  emotion: 'רגש בכניסה (1–5)',
};

export interface JournalStats {
  /** Closed trades with a known R — everything below counts only these. */
  count: number;
  /** Closed trades without R (missing stop / rate) — not counted. */
  excluded: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number;
  /** Average R per trade = expectancy in R. */
  avgR: string | null;
  avgWinR: string | null;
  avgLossR: string | null;
  /** Sum of winning R / |sum of losing R|; null with no losses. */
  profitFactor: string | null;
  totalR: string;
  /** Net P&L per account currency (closed trades with a known P&L). */
  netPnl: Partial<Record<Currency, string>>;
  maxLossStreak: number;
  /** Largest peak-to-trough fall of cumulative R (≥ 0). */
  maxDrawdownR: string;
  curve: CurvePoint[];
  by: Record<StatGroup, GroupStats[]>;
}

const r2 = (d: Decimal) => d.toDecimalPlaces(2).toString();
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);

/** Weekdays in Israel time, Sunday first (luxon: 1 = Monday … 7 = Sunday). */
const WEEKDAY_LABELS: Record<number, string> = { 7: 'ראשון', 1: 'שני', 2: 'שלישי', 3: 'רביעי', 4: 'חמישי', 5: 'שישי', 6: 'שבת' };
const WEEKDAY_ORDER = [7, 1, 2, 3, 4, 5, 6];
/** Opening hour blocks, Israel time (roughly: Asia, London morning, London/NY overlap, NY, late). */
const HOUR_BLOCKS: Array<[number, number]> = [
  [0, 8],
  [8, 12],
  [12, 16],
  [16, 20],
  [20, 24],
];
const hourLabel = ([a, b]: [number, number]) => `${String(a).padStart(2, '0')}:00–${String(b).padStart(2, '0')}:00`;
const NOT_SET = 'לא סומן';

function keysOf(t: StatTrade): Record<StatGroup, { key: string; label: string }> {
  const local = toIsrael(t.openedAt);
  const block = HOUR_BLOCKS.find(([a, b]) => local.hour >= a && local.hour < b)!;
  const strategy = t.strategy.trim();
  return {
    symbol: { key: t.symbol, label: t.symbol },
    direction: { key: t.direction, label: DIRECTION_LABELS[t.direction] },
    strategy: { key: strategy || '-', label: strategy || 'ללא אסטרטגיה' },
    weekday: { key: String(local.weekday), label: WEEKDAY_LABELS[local.weekday]! },
    hour: { key: String(block[0]), label: hourLabel(block) },
    followedPlan: t.followedPlan ? { key: t.followedPlan, label: ADHERENCE_LABELS[t.followedPlan] } : { key: '-', label: NOT_SET },
    emotion: t.emotionEntry ? { key: String(t.emotionEntry.score), label: String(t.emotionEntry.score) } : { key: '-', label: NOT_SET },
  };
}

/** Fixed display order where the categories have one; otherwise most trades first. */
const ORDER: Partial<Record<StatGroup, string[]>> = {
  direction: [...DIRECTIONS],
  weekday: WEEKDAY_ORDER.map(String),
  hour: HOUR_BLOCKS.map(([a]) => String(a)),
  followedPlan: [...ADHERENCE, '-'],
  emotion: ['1', '2', '3', '4', '5', '-'],
};

/** Performance of closed trades. Pure; trades in any order, any accounts (R is currency-free). */
export function journalStats(trades: Iterable<StatTrade>): JournalStats {
  const closed = [...trades].filter((t) => t.status === 'closed');
  const counted = closed.filter((t) => t.r !== null).sort((a, b) => (a.closedAt ?? '').localeCompare(b.closedAt ?? ''));

  let wins = 0;
  let losses = 0;
  let sumWin = new Decimal(0);
  let sumLoss = new Decimal(0);
  let cum = new Decimal(0);
  let peak = new Decimal(0);
  let maxDd = new Decimal(0);
  let streak = 0;
  let maxStreak = 0;
  const curve: CurvePoint[] = [];
  const netPnl: Partial<Record<Currency, Decimal>> = {};
  const groups = Object.fromEntries(STAT_GROUPS.map((g) => [g, new Map<string, { label: string; rs: Decimal[] }>()])) as Record<StatGroup, Map<string, { label: string; rs: Decimal[] }>>;

  for (const t of counted) {
    const r = dec(t.r!);
    if (r.gt(0)) {
      wins++;
      sumWin = sumWin.plus(r);
      streak = 0;
    } else if (r.lt(0)) {
      losses++;
      sumLoss = sumLoss.plus(r);
      streak++;
      maxStreak = Math.max(maxStreak, streak);
    }
    cum = cum.plus(r);
    peak = Decimal.max(peak, cum);
    maxDd = Decimal.max(maxDd, peak.minus(cum));
    curve.push({ id: t.id, t: t.closedAt ?? t.openedAt, r: r.toString(), cum: r2(cum) });
    const k = keysOf(t);
    for (const g of STAT_GROUPS) {
      const m = groups[g];
      const e = m.get(k[g].key) ?? { label: k[g].label, rs: [] };
      e.rs.push(r);
      m.set(k[g].key, e);
    }
  }
  for (const t of closed) if (t.netPnl !== null) netPnl[t.currency] = (netPnl[t.currency] ?? new Decimal(0)).plus(t.netPnl);

  const n = counted.length;
  const by = Object.fromEntries(
    STAT_GROUPS.map((g) => {
      const rows: GroupStats[] = [...groups[g]].map(([key, { label, rs }]) => {
        const total = rs.reduce((s, x) => s.plus(x), new Decimal(0));
        const w = rs.filter((x) => x.gt(0)).length;
        return { key, label, count: rs.length, wins: w, winRate: pct(w, rs.length), avgR: r2(total.div(rs.length)), totalR: r2(total) };
      });
      const order = ORDER[g];
      rows.sort(order ? (a, b) => order.indexOf(a.key) - order.indexOf(b.key) : (a, b) => b.count - a.count || a.label.localeCompare(b.label));
      return [g, rows];
    }),
  ) as Record<StatGroup, GroupStats[]>;

  return {
    count: n,
    excluded: closed.length - n,
    wins,
    losses,
    breakeven: n - wins - losses,
    winRate: pct(wins, n),
    avgR: n ? r2(cum.div(n)) : null,
    avgWinR: wins ? r2(sumWin.div(wins)) : null,
    avgLossR: losses ? r2(sumLoss.div(losses)) : null,
    profitFactor: losses && !sumLoss.isZero() ? r2(sumWin.div(sumLoss.abs())) : null,
    totalR: r2(cum),
    netPnl: Object.fromEntries(Object.entries(netPnl).map(([c, v]) => [c, r2(v!)])),
    maxLossStreak: maxStreak,
    maxDrawdownR: r2(maxDd),
    curve,
    by,
  };
}
