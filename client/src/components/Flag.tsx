import au from 'flag-icons/flags/4x3/au.svg';
import ca from 'flag-icons/flags/4x3/ca.svg';
import ch from 'flag-icons/flags/4x3/ch.svg';
import cn from 'flag-icons/flags/4x3/cn.svg';
import eu from 'flag-icons/flags/4x3/eu.svg';
import gb from 'flag-icons/flags/4x3/gb.svg';
import il from 'flag-icons/flags/4x3/il.svg';
import jp from 'flag-icons/flags/4x3/jp.svg';
import nz from 'flag-icons/flags/4x3/nz.svg';
import us from 'flag-icons/flags/4x3/us.svg';

/** Flag of the country (or the EU) behind a currency. Only these files are bundled. */
const FLAGS: Record<string, string> = { USD: us, EUR: eu, GBP: gb, JPY: jp, CHF: ch, AUD: au, CAD: ca, NZD: nz, CNY: cn, ILS: il };

export const hasFlag = (code: string) => code in FLAGS;

const SIZES = { sm: 'h-3 w-4', md: 'h-4 w-[22px]', lg: 'h-7 w-10' } as const;

export function CurrencyFlag({ code, size = 'sm', className = '' }: { code: string; size?: keyof typeof SIZES; className?: string }) {
  const src = FLAGS[code];
  const box = `inline-block shrink-0 rounded-[2px] ${SIZES[size]} ${className}`;
  if (!src) return <span className={`${box} bg-slate-400/30`} aria-hidden />;
  return <img src={src} alt="" title={code} className={`${box} object-cover shadow-[0_0_0_1px_rgb(0_0_0/0.12)]`} />;
}
