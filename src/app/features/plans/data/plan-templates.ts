/**
 * Starting points of the plan builder (4.2 "Parti da un modello"). They are product presets, not account data: rows
 * carry a category key that the builder resolves to the account's category id, and no instrument (the user picks the
 * actual instruments later). "Copia piano attivo" is built from the active version at runtime.
 */
import { PlanItemKind } from './plans.dto';

export type PlanTemplateId = 'active' | '60-40' | 'world';

export interface TemplateRow {
  kind: PlanItemKind;
  label: string;
  detail: string;
  /** Portfolio category key (`etf-core`, `liquidita`…). */
  categoryKey: string;
  pct: number;
}

export const PLAN_TEMPLATE_OPTIONS: { id: PlanTemplateId; label: string; icon?: string }[] = [
  { id: 'active', label: 'Copia piano attivo', icon: 'content_copy' },
  { id: '60-40', label: '60/40' },
  { id: 'world', label: 'Tutto mondo' },
];

export const PRESET_ROWS: Record<Exclude<PlanTemplateId, 'active'>, TemplateRow[]> = {
  '60-40': [
    { kind: 'investment', label: 'MSCI World', detail: 'ETF azionario globale', categoryKey: 'etf-core', pct: 60 },
    { kind: 'investment', label: 'Obbligazioni globali', detail: 'ETF obbligazionario', categoryKey: 'etf-core', pct: 40 },
  ],
  world: [
    { kind: 'investment', label: 'FTSE All-World', detail: 'ETF azionario globale', categoryKey: 'etf-core', pct: 80 },
    { kind: 'spending', label: 'Liquidità e spese', detail: 'Conto e salvadanaio', categoryKey: 'liquidita', pct: 20 },
  ],
};
