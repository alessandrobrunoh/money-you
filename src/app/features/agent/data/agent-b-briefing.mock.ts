import { ChartSegment } from '../../../shared/charts';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { MuTone } from '../../../shared/ui/tone/tone';

/** One of the three "In 30 secondi" KPIs (7.8). */
export interface BriefingKpi {
  id: string;
  icon: string;
  shape: ShapeName;
  value: string;
  label: string;
}

/** Visual shown under an actionable briefing card's text. */
export type BriefingVisual =
  | { kind: 'target'; value: number; max: number; target: number; color: string; label: string }
  | { kind: 'wavy'; value: number; label: string }
  | { kind: 'split'; segments: ChartSegment[]; label: string };

/** Actionable briefing card (7.8). */
export interface BriefingAction {
  id: string;
  title: string;
  body: string;
  icon: string;
  shape: ShapeName;
  /** Tone of the leading shape. */
  tone: MuTone;
  /** Icon colour override (MacBook uses primary on a secondary shape). */
  iconColor?: string;
  radius: number;
  visual: BriefingVisual;
  cta: string;
  /** Primary CTA look: filled (first card) or tertiary container. */
  ctaVariant: 'filled' | 'tertiary';
  /** Text shown once the user applies the suggestion. */
  appliedText: string;
}

export const BRIEFING_MONTH = 'dicembre';

export const BRIEFING_KPIS: readonly BriefingKpi[] = [
  { id: 'month', icon: 'trending_up', shape: 'cookie', value: '+€ 312', label: 'questo mese' },
  { id: 'plan', icon: 'task_alt', shape: 'flower', value: '94%', label: 'piano seguito' },
  { id: 'crypto', icon: 'warning', shape: 'burst', value: '6,3%', label: 'crypto oltre limite' },
];

export const BRIEFING_ACTIONS: readonly BriefingAction[] = [
  {
    id: 'crypto',
    title: 'Crypto al 6,3%, limite 5%',
    body: 'BTC +18% nel mese. Metti in pausa gli acquisti crypto per 2 mesi e torni nel target.',
    icon: 'currency_bitcoin',
    shape: 'gem',
    tone: 'warning',
    radius: 36,
    visual: { kind: 'target', value: 6.3, max: 8, target: 5, color: 'var(--mu-warning)', label: 'Crypto 6,3% con limite 5%' },
    cta: 'Applica pausa',
    ctaVariant: 'filled',
    appliedText: 'Acquisti crypto in pausa fino a febbraio',
  },
  {
    id: 'macbook',
    title: 'MacBook in ritardo di 2 mesi',
    body: 'Sposta 20 €/mese dal Trading: arrivi a giugno come previsto.',
    icon: 'laptop_mac',
    shape: 'leaf',
    tone: 'secondary',
    iconColor: 'var(--mu-primary)',
    radius: 24,
    visual: { kind: 'wavy', value: 37.5, label: 'Obiettivo MacBook al 37%' },
    cta: 'Sposta 20 €',
    ctaVariant: 'tertiary',
    appliedText: '20 €/mese spostati dal Trading al MacBook',
  },
  {
    id: 'cash',
    title: 'Liquidità in eccesso',
    body: '1.100 € oltre il fondo emergenza di 6 mesi, fermi allo 0%. Un conto deposito rende il 2,25%.',
    icon: 'savings',
    shape: 'flower',
    tone: 'success',
    radius: 24,
    visual: {
      kind: 'split',
      label: 'Liquidità: fondo emergenza e eccesso',
      segments: [
        { value: 6000, color: 'var(--mu-success)', label: 'Fondo emergenza' },
        { value: 1100, color: 'var(--mu-warning)', label: 'In eccesso' },
      ],
    },
    cta: 'Vedi opzioni',
    ctaVariant: 'tertiary',
    appliedText: 'Opzioni salvate: te le ripropongo nel report di domenica',
  },
];
