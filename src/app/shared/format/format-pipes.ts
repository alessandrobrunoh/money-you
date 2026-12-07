import { Pipe, PipeTransform } from '@angular/core';
import {
  DateInput,
  DayFormatOptions,
  formatAgo,
  formatDateTime,
  formatDay,
  formatMonth,
  formatTime,
  formatWhen,
} from './dates';
import {
  EuroFormatOptions,
  formatEuro,
  formatNumber,
  formatPercent,
  formatPoints,
  formatPrice,
  NumberFormatOptions,
  PercentFormatOptions,
} from './format';
import { maskAmount } from './privacy';

/**
 * Euro amount in Italian format. Impure on purpose: it re-runs when "Nascondi importi" flips.
 *
 * {{ 12480 | euro }}                          → € 12.480
 * {{ 12480.35 | euro: { decimals: 2 } }}      → € 12.480,35
 * {{ 312 | euro: { signed: true } }}          → +€ 312
 * {{ -1508 | euro }}                          → −€ 1.508
 * {{ 12480 | euro: { compact: true } }}       → € 12,5k
 * {{ 180 | euro: { per: 'mese' } }}           → € 180/mese
 * (amounts hidden)                            → € ••••
 */
@Pipe({ name: 'euro', pure: false })
export class EuroPipe implements PipeTransform {
  transform(value: number | null | undefined, opts?: EuroFormatOptions): string {
    return value == null ? '' : formatEuro(value, opts);
  }
}

/**
 * Price or quote per unit: 2 decimals (0 from € 10.000), optional unit. Not masked (it reveals no wealth).
 *
 * {{ 73.28 | price }}          → € 73,28
 * {{ 73.28 | price: 'quota' }} → € 73,28/quota
 * {{ 88000 | price: 'BTC' }}   → € 88.000/BTC
 */
@Pipe({ name: 'price' })
export class PricePipe implements PipeTransform {
  transform(value: number | null | undefined, per?: string): string {
    return value == null ? '' : formatPrice(value, per);
  }
}

/**
 * Masks the numbers of a text written elsewhere (e.g. by the server) while amounts are hidden.
 * Prefer `euro` for numbers you format yourself.
 *
 * {{ suggestion.text | mask }}   → "Versa € •••• in VWCE"
 */
@Pipe({ name: 'mask', pure: false })
export class MaskPipe implements PipeTransform {
  transform(text: string | null | undefined, hidden?: boolean): string {
    return text == null ? '' : maskAmount(text, hidden);
  }
}

/**
 * Percentage (value in percentage units, 1 decimal by default).
 *
 * {{ 37.1 | pct }}                       → 37,1%
 * {{ 2.9 | pct: { signed: true } }}      → +2,9%
 * {{ 0.371 | pct: { fraction: true } }}  → 37,1%
 * {{ 44 | pct: { decimals: 0 } }}        → 44%
 */
@Pipe({ name: 'pct' })
export class PercentPipe implements PipeTransform {
  transform(value: number | null | undefined, opts?: PercentFormatOptions): string {
    return value == null ? '' : formatPercent(value, opts);
  }
}

/**
 * Percentage-point delta, signed by default.
 *
 * {{ -2.4 | pts }}  → −2,4 pt
 * {{ 0.8 | pts }}   → +0,8 pt
 */
@Pipe({ name: 'pts' })
export class PointsPipe implements PipeTransform {
  transform(value: number | null | undefined, opts?: NumberFormatOptions): string {
    return value == null ? '' : formatPoints(value, opts);
  }
}

/**
 * Plain number with Italian separators and U+2212 minus.
 *
 * {{ 0.0495 | num: { decimals: 4 } }}       → 0,0495
 * {{ -12 | num }}                           → −12
 * {{ 15 | num: { signed: true } }}          → +15
 * {{ 12480 | num: { compact: true } }}      → 12,5k
 */
@Pipe({ name: 'num' })
export class NumberPipe implements PipeTransform {
  transform(value: number | null | undefined, opts?: NumberFormatOptions): string {
    return value == null ? '' : formatNumber(value, opts);
  }
}

/**
 * Calendar day, year only when it is not the current one.
 *
 * {{ '2026-12-03' | day }}                       → 3 dic
 * {{ '2025-12-03' | day }}                       → 3 dic 2025
 * {{ iso | day: { weekday: true } }}             → mar 8 dic
 * {{ iso | day: { month: 'long' } }}             → 3 dicembre
 */
@Pipe({ name: 'day' })
export class DayPipe implements PipeTransform {
  transform(value: DateInput | null | undefined, opts?: DayFormatOptions): string {
    return value == null || value === '' ? '' : formatDay(value, opts);
  }
}

/**
 * Month name, year only when it is not the current one.
 *
 * {{ '2026-11' | month }}                        → nov
 * {{ '2025-11' | month: { month: 'long' } }}     → novembre 2025
 */
@Pipe({ name: 'month' })
export class MonthPipe implements PipeTransform {
  transform(value: DateInput | null | undefined, opts?: Omit<DayFormatOptions, 'weekday'>): string {
    return value == null || value === '' ? '' : formatMonth(value, opts);
  }
}

/**
 * Local time, date and time, or a moment near today.
 *
 * {{ iso | time }}       → 07:00
 * {{ iso | dateTime }}   → mar 8 dic, 07:00
 * {{ iso | when }}       → oggi 16:00 · domani 07:00 · mar 8 dic, 07:00
 * {{ iso | ago }}        → 12 min fa · ieri · 3 dic
 */
@Pipe({ name: 'time' })
export class TimePipe implements PipeTransform {
  transform(value: DateInput | null | undefined): string {
    return value == null || value === '' ? '' : formatTime(value);
  }
}

@Pipe({ name: 'dateTime' })
export class DateTimePipe implements PipeTransform {
  transform(value: DateInput | null | undefined, opts?: Pick<DayFormatOptions, 'year' | 'weekday'>): string {
    return value == null || value === '' ? '' : formatDateTime(value, opts);
  }
}

@Pipe({ name: 'when' })
export class WhenPipe implements PipeTransform {
  transform(value: DateInput | null | undefined): string {
    return value == null || value === '' ? '' : formatWhen(value);
  }
}

@Pipe({ name: 'ago' })
export class AgoPipe implements PipeTransform {
  transform(value: DateInput | null | undefined): string {
    return value == null || value === '' ? '' : formatAgo(value);
  }
}

/** All formatting pipes, for `imports: [...FORMAT_PIPES]`. */
export const FORMAT_PIPES = [
  EuroPipe,
  PricePipe,
  MaskPipe,
  PercentPipe,
  PointsPipe,
  NumberPipe,
  DayPipe,
  MonthPipe,
  TimePipe,
  DateTimePipe,
  WhenPipe,
  AgoPipe,
] as const;
