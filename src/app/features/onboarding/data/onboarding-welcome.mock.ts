import type { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** One expressive shape of the welcome hero, absolutely placed on a 390×280 canvas. */
export interface HeroShape {
  readonly shape: ShapeName;
  readonly size: number;
  readonly x: number;
  readonly y: number;
  readonly color: string;
  readonly contentColor?: string;
  readonly icon?: string;
  readonly iconSize?: number;
  /** Slow rotation of the background (illustration feel). */
  readonly spin?: boolean;
}

export interface WelcomeFeature {
  readonly icon: string;
  readonly text: string;
}

export interface WelcomeSlide {
  readonly id: string;
  readonly title: string;
  readonly features: readonly WelcomeFeature[];
  readonly shapes: readonly HeroShape[];
}

/** 1.1 "Benvenuto": first slide is the mockup; the other two continue the carousel. */
export const WELCOME_SLIDES: readonly WelcomeSlide[] = [
  {
    id: 'piano',
    title: 'Il tuo piano, rispettato. Senza fogli Excel.',
    features: [
      { icon: 'donut_large', text: 'Controlli se il portafoglio segue le tue percentuali' },
      { icon: 'stars', text: 'Un agente legge mercati e notizie al posto tuo' },
      { icon: 'encrypted', text: 'Dati cifrati sul telefono, nessun accesso ai tuoi soldi' },
    ],
    shapes: [
      { shape: 'cookie', size: 150, x: 30, y: 20, color: 'var(--mu-primary-container)', contentColor: 'var(--mu-on-primary-container)', icon: 'pie_chart', iconSize: 57, spin: true },
      { shape: 'flower', size: 120, x: 200, y: 10, color: 'var(--mu-tertiary-container)', contentColor: 'var(--mu-on-tertiary-container)', icon: 'stars', iconSize: 46, spin: true },
      { shape: 'square', size: 160, x: 180, y: 115, color: 'var(--mu-primary)', contentColor: 'var(--mu-on-primary)', icon: 'shield_lock', iconSize: 61 },
      { shape: 'pill', size: 110, x: 50, y: 160, color: 'var(--mu-secondary-container)', contentColor: 'var(--mu-on-secondary-container)', icon: 'newspaper', iconSize: 42 },
      { shape: 'circle', size: 50, x: 320, y: 225, color: 'var(--mu-warning-container)' },
    ],
  },
  {
    id: 'agente',
    title: "L'agente lavora mentre dormi.",
    features: [
      { icon: 'wb_twilight', text: 'Un report ogni mattina: cosa è cambiato e perché' },
      { icon: 'notifications_active', text: 'Ti avvisa solo quando una notizia tocca i tuoi asset' },
      { icon: 'rule', text: 'Propone, non esegue: ogni azione la approvi tu' },
    ],
    shapes: [
      { shape: 'burst', size: 150, x: 200, y: 20, color: 'var(--mu-tertiary-container)', contentColor: 'var(--mu-on-tertiary-container)', icon: 'stars', iconSize: 57, spin: true },
      { shape: 'gem', size: 120, x: 40, y: 10, color: 'var(--mu-primary-container)', contentColor: 'var(--mu-on-primary-container)', icon: 'wb_twilight', iconSize: 46 },
      { shape: 'square', size: 160, x: 50, y: 115, color: 'var(--mu-tertiary)', contentColor: 'var(--mu-on-tertiary)', icon: 'newspaper', iconSize: 61 },
      { shape: 'leaf', size: 110, x: 230, y: 160, color: 'var(--mu-secondary-container)', contentColor: 'var(--mu-on-secondary-container)', icon: 'notifications_active', iconSize: 42 },
      { shape: 'circle', size: 50, x: 20, y: 225, color: 'var(--mu-success-container)' },
    ],
  },
  {
    id: 'famiglia',
    title: 'Tutta la famiglia, un solo patrimonio.',
    features: [
      { icon: 'group', text: 'Un profilo per persona, ognuno con il suo PIN' },
      { icon: 'savings', text: 'Conti cointestati, obiettivi e conti dei figli' },
      { icon: 'visibility_off', text: 'Ognuno vede solo quello che decidi tu' },
    ],
    shapes: [
      { shape: 'clover', size: 150, x: 120, y: 10, color: 'var(--mu-success-container)', contentColor: 'var(--mu-on-success-container)', icon: 'family_restroom', iconSize: 57, spin: true },
      { shape: 'cookie4', size: 110, x: 20, y: 120, color: 'var(--mu-primary-container)', contentColor: 'var(--mu-on-primary-container)', icon: 'face', iconSize: 42 },
      { shape: 'square', size: 130, x: 140, y: 145, color: 'var(--mu-primary)', contentColor: 'var(--mu-on-primary)', icon: 'pin', iconSize: 52 },
      { shape: 'flower', size: 96, x: 285, y: 120, color: 'var(--mu-tertiary-container)', contentColor: 'var(--mu-on-tertiary-container)', icon: 'child_care', iconSize: 40 },
      { shape: 'circle', size: 50, x: 300, y: 30, color: 'var(--mu-warning-container)' },
    ],
  },
];
