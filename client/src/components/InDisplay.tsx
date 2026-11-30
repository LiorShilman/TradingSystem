import { convert, effectiveRates, type Currency, type FxSnapshot, type Settings } from '@trading/shared';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { Money } from './ui';

/** The display currency (₪ by default) and effective rates, the same ones the accounts page uses. */
export function useDisplayRates() {
  const settings = useAsync(() => api<Settings>('/settings'), []);
  const fx = useAsync(() => api<FxSnapshot | null>('/fx'), []);
  if (!settings.data || fx.loading) return null;
  return { display: settings.data.displayCurrency, rates: effectiveRates(fx.data, settings.data.rates).rates };
}

/** "≈ ₪16,837.73" under an amount in another currency; nothing when it is already in the display currency or no rate is known. */
export function InDisplay({ value, currency, fx, colored = false, className = 'text-sm text-slate-500' }: { value: string; currency: Currency; fx: ReturnType<typeof useDisplayRates>; colored?: boolean; className?: string }) {
  if (!fx || fx.display === currency) return null;
  const v = convert(value, currency, fx.display, fx.rates);
  if (v === null) return <div className="text-xs text-amber-600">חסר שער ל-{currency}</div>;
  return (
    <div className={className}>
      ≈ <Money value={v} currency={fx.display} colored={colored} />
    </div>
  );
}
