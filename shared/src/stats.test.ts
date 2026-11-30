import { describe, expect, it } from 'vitest';
import { journalStats, type StatTrade } from './stats';

let n = 0;
// openedAt in UTC; Israel is UTC+2 in winter.
const t = (r: string | null, over: Partial<StatTrade> = {}): StatTrade => {
  n++;
  return {
    id: `t${n}`,
    status: 'closed',
    r,
    netPnl: r === null ? null : String(Number(r) * 100),
    currency: 'USD',
    openedAt: `2026-11-${String(n).padStart(2, '0')}T08:00:00.000Z`,
    closedAt: `2026-11-${String(n).padStart(2, '0')}T12:00:00.000Z`,
    symbol: 'FX:EURUSD',
    direction: 'long',
    strategy: '',
    followedPlan: null,
    emotionEntry: null,
    ...over,
  };
};

describe('journal stats', () => {
  it('win rate, average R, profit factor, streak and drawdown', () => {
    n = 0;
    // Sequence of R: +2, -1, -1, -1, +3, 0, -0.5  → cum 2, 1, 0, -1, 2, 2, 1.5
    const s = journalStats([t('2'), t('-1'), t('-1'), t('-1'), t('3'), t('0'), t('-0.5'), t(null), { ...t('5'), status: 'open' }]);
    expect(s).toMatchObject({
      count: 7,
      excluded: 1, // closed without R
      wins: 2,
      losses: 4,
      breakeven: 1,
      winRate: 28.6,
      avgR: '0.21', // 1.5 / 7
      avgWinR: '2.5',
      avgLossR: '-0.88', // -3.5 / 4
      profitFactor: '1.43', // 5 / 3.5
      totalR: '1.5',
      netPnl: { USD: '150' },
      maxLossStreak: 3,
      maxDrawdownR: '3', // peak 2 → trough -1
    });
    expect(s.curve.map((p) => p.cum)).toEqual(['2', '1', '0', '-1', '2', '2', '1.5']);
  });

  it('breakdowns: by plan adherence, weekday and hour in Israel time, strategy', () => {
    n = 0;
    const s = journalStats([
      t('2', { followedPlan: 'yes', strategy: 'פריצה', openedAt: '2026-11-29T06:30:00.000Z' }), // Sunday 08:30 Israel
      t('1', { followedPlan: 'yes', strategy: 'פריצה', openedAt: '2026-11-30T21:30:00.000Z' }), // Monday 23:30 Israel
      t('-1', { followedPlan: 'no', direction: 'short', openedAt: '2026-11-30T22:30:00.000Z' }), // Tuesday 00:30 Israel
    ]);
    expect(s.by.followedPlan.map((g) => [g.label, g.count, g.winRate, g.avgR])).toEqual([
      ['כן', 2, 100, '1.5'],
      ['לא', 1, 0, '-1'],
    ]);
    expect(s.by.weekday.map((g) => g.label)).toEqual(['ראשון', 'שני', 'שלישי']);
    expect(s.by.hour.map((g) => g.label)).toEqual(['00:00–08:00', '08:00–12:00', '20:00–24:00']);
    expect(s.by.strategy.map((g) => [g.label, g.count])).toEqual([
      ['פריצה', 2],
      ['ללא אסטרטגיה', 1],
    ]);
    expect(s.by.direction.map((g) => g.label)).toEqual(['קנייה', 'מכירה']);
  });

  it('nothing closed → zeros, no division by zero', () => {
    expect(journalStats([])).toMatchObject({ count: 0, winRate: 0, avgR: null, profitFactor: null, totalR: '0', maxDrawdownR: '0', curve: [] });
  });
});
