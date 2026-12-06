/**
 * Parses a number typed the Italian way ("1.308,74", "12,5") or with a dot decimal ("12.5").
 * Returns `NaN` for empty or invalid input.
 */
export function parseItNumber(text: string): number {
  const s = text.trim().replace(/\s|€/g, '');
  if (!s) return NaN;
  const normalised = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  return /^[-+]?\d*\.?\d+$/.test(normalised) ? Number(normalised) : NaN;
}

/** Formats a number for an input field, Italian decimals, no thousands separator ("104,62"). */
export function toFieldText(value: number, decimals = 2): string {
  return value.toFixed(decimals).replace('.', ',');
}
