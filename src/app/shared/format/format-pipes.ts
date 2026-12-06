import { Pipe, PipeTransform } from '@angular/core';
import {
  EuroFormatOptions,
  formatEuro,
  formatNumber,
  formatPercent,
  formatPoints,
  NumberFormatOptions,
  PercentFormatOptions,
} from './format';

/**
 * Euro amount in Italian format.
 *
 * {{ 12480 | euro }}                          → € 12.480
 * {{ 12480.35 | euro: { decimals: 2 } }}      → € 12.480,35
 * {{ 312 | euro: { signed: true } }}          → +€ 312
 * {{ -1508 | euro }}                          → −€ 1.508
 * {{ 12480 | euro: { compact: true } }}       → € 12,5k
 */
@Pipe({ name: 'euro' })
export class EuroPipe implements PipeTransform {
  transform(value: number | null | undefined, opts?: EuroFormatOptions): string {
    return value == null ? '' : formatEuro(value, opts);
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
 */
@Pipe({ name: 'num' })
export class NumberPipe implements PipeTransform {
  transform(value: number | null | undefined, opts?: NumberFormatOptions): string {
    return value == null ? '' : formatNumber(value, opts);
  }
}

/** All formatting pipes, for `imports: [...FORMAT_PIPES]`. */
export const FORMAT_PIPES = [EuroPipe, PercentPipe, PointsPipe, NumberPipe] as const;
