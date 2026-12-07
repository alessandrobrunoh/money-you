/**
 * Starting points of the plan builder (4.2 "Parti da un modello"). They are product presets, not account data: rows
 * carry a category role (`equity`, `bond`, `cash`…) that the builder resolves to the account's category with that
 * role, and no instrument (the user picks the actual instruments in the row sheet). "Copia piano attivo" is built from
 * the active version at runtime.
 */
import { PlanItemKind } from './plans.dto';

export type PlanTemplateId = 'active' | '60-40' | 'world';

/** Category roles of `routes/portfolio/categories.rs` the presets use. */
export type CategoryRole = 'cash' | 'equity' | 'bond';

export interface TemplateRow {
  kind: PlanItemKind;
  label: string;
  /** Role of the portfolio category the row goes to. */
  categoryRole: CategoryRole;
  pct: number;
}

export const PLAN_TEMPLATE_OPTIONS: { id: PlanTemplateId; label: string; icon?: string }[] = [
  { id: 'active', label: 'Copia piano attivo', icon: 'content_copy' },
  { id: '60-40', label: '60/40' },
  { id: 'world', label: 'Tutto mondo' },
];

export const PRESET_ROWS: Record<Exclude<PlanTemplateId, 'active'>, TemplateRow[]> = {
  '60-40': [
    { kind: 'investment', label: 'Azionario globale', categoryRole: 'equity', pct: 60 },
    { kind: 'investment', label: 'Obbligazioni globali', categoryRole: 'bond', pct: 40 },
  ],
  world: [
    { kind: 'investment', label: 'Azionario globale', categoryRole: 'equity', pct: 80 },
    { kind: 'savings', label: 'Liquidità', categoryRole: 'cash', pct: 20 },
  ],
};

/**
 * The category a preset creates when the account has none with the role it needs (`POST /accounts/{a}/categories`).
 * Only bonds can be missing: every account starts with cash and equity categories.
 */
export const MISSING_CATEGORY: Partial<Record<CategoryRole, { key: string; label: string; color: string; role: CategoryRole }>> = {
  bond: { key: 'obbligazioni', label: 'Obbligazioni', color: 'secondary', role: 'bond' },
};
