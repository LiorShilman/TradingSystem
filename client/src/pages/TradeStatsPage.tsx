import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { STAT_GROUPS, STAT_GROUP_LABELS, formatIsrael, journalStats, type Account, type Currency, type GroupStats, type Trade } from '@trading/shared';
import { ErrorBox, Money, PageTitle } from '../components/ui';
import { api } from '../lib/api';
import { useActiveAccount } from '../lib/activeAccount';
import { useAccounts } from '../lib/trades';
import { useAsync } from '../lib/useAsync';

type Period = 'all' | '30' | '90' | '365';
const PERIOD_LABELS: Record<Period, string> = { all: 'הכל', '30': '30 יום', '90': '90 יום', '365': 'שנה' };
/** Below this, percentages swing a lot from one trade. */
const RELIABLE = 20;

// LTR isolate (⁦…⁩) keeps "-1.2R" in order inside Hebrew text.
const signed = (r: string | null) => (r === null ? '—' : `⁦${Number(r) > 0 ? '+' : ''}${r}R⁩`);
const rTone = (r: string | null) => (r === null || Number(r) === 0 ? '' : Number(r) > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400');

export function TradeStatsPage() {
  const trades = useAsync(() => api<Trade[]>('/trades'), []);
  const accounts = useAccounts();
  const { active } = useActiveAccount();
  const [accountId, setAccountId] = useState(active?.id ?? '');
  useEffect(() => setAccountId(active?.id ?? ''), [active?.id]);
  const [period, setPeriod] = useState<Period>('all');
  const [symbol, setSymbol] = useState('');
  const [realOnly, setRealOnly] = useState(true);

  const accById = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.id, a])), [accounts.data]);
  const isPractice = (a: Account | undefined) => !!a && (a.kind === 'demo' || a.isArchived);

  const selected = useMemo(() => {
    const since = period === 'all' ? '' : new Date(Date.now() - Number(period) * 86400000).toISOString();
    return (trades.data ?? []).filter(
      (t) =>
        (!accountId || t.accountId === accountId) &&
        (accountId || !realOnly || !isPractice(accById.get(t.accountId))) &&
        (!since || (t.closedAt ?? '') >= since) &&
        (!symbol || t.symbol.toUpperCase().includes(symbol.toUpperCase())),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trades.data, accountId, realOnly, period, symbol, accById]);
  const s = useMemo(() => journalStats(selected), [selected]);
  const byId = useMemo(() => new Map(selected.map((t) => [t.id, t])), [selected]);

  return (
    <div className="space-y-6">
      <PageTitle
        actions={
          <Link to="/trades" className="btn-ghost">
            → ליומן
          </Link>
        }
      >
        ביצועים
      </PageTitle>
      <ErrorBox message={trades.error ?? accounts.error} />

      {/* Filters: one row above everything they control. */}
      <div className="flex flex-wrap items-center gap-2">
        <select className="input w-auto" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          <option value="">כל החשבונות</option>
          {(accounts.data ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {isPractice(a) ? (a.isArchived ? ' (ארכיון)' : ' (דמו)') : ''}
            </option>
          ))}
        </select>
        <div className="flex overflow-hidden rounded-lg border border-slate-300 text-sm dark:border-slate-700">
          {(Object.keys(PERIOD_LABELS) as Period[]).map((p) => (
            <button key={p} className={`px-3 py-1.5 ${period === p ? 'bg-sky-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`} onClick={() => setPeriod(p)}>
              {PERIOD_LABELS[p]}
            </button>
          ))}
        </div>
        <input className="input w-36" placeholder="נכס" value={symbol} onChange={(e) => setSymbol(e.target.value)} dir="ltr" />
        {!accountId && (
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={realOnly} onChange={(e) => setRealOnly(e.target.checked)} />
            בלי דמו וארכיון
          </label>
        )}
      </div>

      {trades.data && s.count === 0 ? (
        <p className="card text-sm text-slate-500">אין עסקאות סגורות בבחירה הזאת.{s.excluded ? ` (${s.excluded} סגורות בלי R — חסר סטופ או שער.)` : ''}</p>
      ) : (
        trades.data && (
          <>
            {s.count < RELIABLE && (
              <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
                {s.count} עסקאות בלבד — עד בערך {RELIABLE} עסקאות כל עסקה מזיזה את האחוזים הרבה. קרא את המספרים ככיוון, לא כמסקנה.
              </p>
            )}

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Tile label="עסקאות סגורות" value={String(s.count)} sub={`${s.wins} רווח · ${s.losses} הפסד · ${s.breakeven} איפוס${s.excluded ? ` · ${s.excluded} בלי R` : ''}`} />
              <Tile label="אחוז הצלחה" value={`${s.winRate}%`} sub={s.avgWinR ? `רווח ממוצע ${signed(s.avgWinR)} · הפסד ממוצע ${signed(s.avgLossR)}` : undefined} />
              <Tile label="תוחלת לעסקה" value={signed(s.avgR)} tone={rTone(s.avgR)} sub="R ממוצע לכל עסקה" />
              <Tile label="Profit factor" value={s.profitFactor ?? '—'} sub={s.profitFactor ? 'סך R ברווחים ÷ סך R בהפסדים' : 'אין עדיין הפסדים'} />
              <Tile label="R מצטבר" value={signed(s.totalR)} tone={rTone(s.totalR)} />
              <div className="card">
                <p className="text-xs text-slate-500">רווח נטו</p>
                {Object.entries(s.netPnl).map(([c, v]) => (
                  <p key={c} className="text-xl font-bold tabular-nums">
                    <Money value={v} currency={c as Currency} colored />
                  </p>
                ))}
                {!Object.keys(s.netPnl).length && <p className="text-xl font-bold">—</p>}
              </div>
              <Tile label="רצף הפסדים מקסימלי" value={String(s.maxLossStreak)} sub="עסקאות מפסידות ברצף" />
              <Tile label="ירידה מקסימלית" value={Number(s.maxDrawdownR) ? `-${s.maxDrawdownR}R` : '0R'} tone={Number(s.maxDrawdownR) ? 'text-red-600 dark:text-red-400' : ''} sub="מהשיא של ה-R המצטבר" />
            </div>

            <section className="card space-y-2">
              <h2 className="font-semibold">R מצטבר לאורך זמן</h2>
              <RCurve points={s.curve} label={(id) => byId.get(id)?.symbol ?? ''} />
            </section>

            <div className="grid gap-4 lg:grid-cols-2">
              {STAT_GROUPS.map((g) => (
                <GroupTable key={g} title={STAT_GROUP_LABELS[g]} rows={s.by[g]} />
              ))}
            </div>
          </>
        )
      )}
    </div>
  );
}

function Tile({ label, value, sub, tone = '' }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="card">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`text-xl font-bold tabular-nums ${tone}`} dir="ltr" style={{ textAlign: 'right' }}>
        {value}
      </p>
      {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
    </div>
  );
}

function GroupTable({ title, rows }: { title: string; rows: GroupStats[] }) {
  if (!rows.length) return null;
  return (
    <section className="card space-y-2">
      <h3 className="font-semibold">{title}</h3>
      <table className="w-full text-sm">
        <thead className="text-xs text-slate-500">
          <tr className="text-start">
            <th className="py-1 text-start font-normal"></th>
            <th className="py-1 text-start font-normal">עסקאות</th>
            <th className="py-1 text-start font-normal">הצלחה</th>
            <th className="py-1 text-start font-normal">R ממוצע</th>
            <th className="py-1 text-start font-normal">סך R</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="py-1.5">
                <span dir="auto">{r.label}</span>
              </td>
              <td className="py-1.5">{r.count}</td>
              <td className="py-1.5">{r.winRate}%</td>
              <td className={`py-1.5 ${rTone(r.avgR)}`}>
                <span dir="ltr">{signed(r.avgR)}</span>
              </td>
              <td className={`py-1.5 ${rTone(r.totalR)}`}>
                <span dir="ltr">{signed(r.totalR)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// ---------- cumulative R chart (inline SVG, time runs left → right) ----------
const H = 240;
const PAD = { top: 12, right: 12, bottom: 24, left: 44 };
const STEPS = [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100];

function RCurve({ points, label }: { points: Array<{ id: string; t: string; r: string; cum: string }>; label: (id: string) => string }) {
  const navigate = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(e!.contentRect.width));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  // Start at 0 before the first trade, so the first step is visible.
  const ys = [0, ...points.map((p) => Number(p.cum))];
  const lo = Math.min(0, ...ys);
  const hi = Math.max(0, ...ys);
  const step = STEPS.find((s) => (hi - lo) / s <= 5) ?? 100;
  const yMin = Math.floor(lo / step) * step;
  const yMax = Math.max(Math.ceil(hi / step) * step, yMin + step);
  const ticks: number[] = [];
  for (let v = yMin; v <= yMax + 1e-9; v += step) ticks.push(Number(v.toFixed(4)));

  const iw = Math.max(10, w - PAD.left - PAD.right);
  const ih = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (ys.length > 1 ? (i / (ys.length - 1)) * iw : iw / 2);
  const y = (v: number) => PAD.top + ((yMax - v) / (yMax - yMin)) * ih;
  const path = ys.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');

  function onMove(e: React.PointerEvent<SVGRectElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left + PAD.left;
    const i = Math.round(((px - PAD.left) / iw) * (ys.length - 1));
    setHover(Math.min(points.length, Math.max(1, i))); // index into ys; 0 is the start point
  }

  const hp = hover !== null ? points[hover - 1] : null;
  return (
    <div ref={box} className="relative" dir="ltr">
      <svg width={w} height={H} className="block" role="img" aria-label="R מצטבר לאורך זמן">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={w - PAD.right} y1={y(v)} y2={y(v)} className={v === 0 ? 'stroke-slate-400 dark:stroke-slate-500' : 'stroke-slate-200 dark:stroke-slate-800'} strokeWidth={1} strokeDasharray={v === 0 ? undefined : '2 3'} />
            <text x={PAD.left - 6} y={y(v)} dy="0.32em" textAnchor="end" className="fill-slate-500 text-[11px]">
              {v > 0 ? `+${v}` : v}R
            </text>
          </g>
        ))}
        {points.length > 0 && (
          <>
            <text x={PAD.left} y={H - 6} className="fill-slate-500 text-[11px]">
              {formatIsrael(points[0]!.t, 'dd/MM/yy')}
            </text>
            <text x={w - PAD.right} y={H - 6} textAnchor="end" className="fill-slate-500 text-[11px]">
              {formatIsrael(points[points.length - 1]!.t, 'dd/MM/yy')}
            </text>
          </>
        )}
        <path d={path} fill="none" strokeWidth={2} strokeLinejoin="round" className="stroke-sky-600 dark:stroke-sky-400" />
        {hp && hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H - PAD.bottom} className="stroke-slate-400 dark:stroke-slate-500" strokeWidth={1} />
            <circle cx={x(hover)} cy={y(ys[hover]!)} r={5} strokeWidth={2} className="fill-sky-600 stroke-white dark:fill-sky-400 dark:stroke-slate-900" />
          </g>
        )}
        {/* Hit area: the whole plot, the crosshair snaps to the nearest trade. Click opens it. */}
        <rect
          x={PAD.left}
          y={PAD.top}
          width={iw}
          height={ih}
          fill="transparent"
          className={hp ? 'cursor-pointer' : ''}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          onClick={() => hp && navigate(`/trades/${hp.id}`)}
        />
      </svg>
      {hp && hover !== null && (
        <div
          className="pointer-events-none absolute z-10 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs shadow-md dark:border-slate-700 dark:bg-slate-800"
          style={{ left: Math.min(x(hover) + 10, w - 170), top: Math.max(0, y(ys[hover]!) - 56) }}
          dir="rtl"
        >
          <div className="text-sm font-bold tabular-nums" dir="ltr" style={{ textAlign: 'right' }}>
            {Number(hp.cum) > 0 ? '+' : ''}
            {hp.cum}R
          </div>
          <div className="text-slate-500">
            <span dir="ltr">{label(hp.id)}</span> · <span dir="ltr">{signed(hp.r)}</span> · {formatIsrael(hp.t, 'dd/MM/yy')}
          </div>
        </div>
      )}
    </div>
  );
}
