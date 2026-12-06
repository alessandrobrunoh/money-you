import { Pipe, PipeTransform } from '@angular/core';

/** Bullets that replace a hidden figure. */
export const MASK = '••••';

/** Replaces every number in an already formatted string with bullets ("€ 12.480" → "€ ••••"). */
export function maskAmount(text: string, hidden: boolean): string {
  return hidden ? text.replace(/[+−-]?\d[\d.,]*/g, MASK) : text;
}

/**
 * Masks formatted amounts while `HouseholdStore.hideAmounts` is on.
 *
 * @example {{ 12480 | euro | mask: hide() }}
 */
@Pipe({ name: 'mask' })
export class MaskPipe implements PipeTransform {
  transform(text: string, hidden: boolean): string {
    return maskAmount(text, hidden);
  }
}
