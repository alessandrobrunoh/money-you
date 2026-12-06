import { Injectable, computed, signal } from '@angular/core';
import { AssetCategory, CategoryId } from '../models/finance';

/**
 * Mock portfolio of the active account (values from mockups 2.1 / 2.2).
 * Shared by Home, allocation detail, plans, targets and rebalance screens.
 */
@Injectable({ providedIn: 'root' })
export class PortfolioStore {
  readonly totalValue = signal(12480.35);
  readonly monthDelta = signal(312);
  /** Plan adherence score 0–100 ("94 aderenza"). */
  readonly adherence = signal(94);

  readonly categories = signal<AssetCategory[]>([
    { id: 'liquidita', label: 'Liquidità', color: 'var(--mu-cat-cash)', value: 4630, actualPct: 37.1, targetPct: 37.6, positions: 3 },
    { id: 'etf-core', label: 'ETF core', color: 'var(--mu-cat-etf)', value: 5142, actualPct: 41.2, targetPct: 43.6, positions: 2 },
    { id: 'tematici', label: 'Tematici', color: 'var(--mu-cat-thematic)', value: 1548, actualPct: 12.4, targetPct: 11.6, positions: 4 },
    { id: 'crypto', label: 'Crypto', color: 'var(--mu-cat-crypto)', value: 736, actualPct: 5.9, targetPct: 3.6, positions: 4 },
    { id: 'trading', label: 'Trading', color: 'var(--mu-cat-trading)', value: 175, actualPct: 1.4, targetPct: 1.6, positions: 1 },
  ]);

  /** Net worth over the last 12 months (hero sparkline on Home). */
  readonly history = signal<number[]>([10120, 10380, 10290, 10840, 10960, 10780, 11240, 11390, 11310, 11720, 11980, 12480]);

  category(id: CategoryId | string): AssetCategory | undefined {
    return this.categories().find((c) => c.id === id);
  }

  /** Categories whose drift from target exceeds the tolerance (±2 pt by default). */
  readonly outOfTarget = computed(() =>
    this.categories().filter((c) => Math.abs(c.actualPct - c.targetPct) >= 2),
  );
}
