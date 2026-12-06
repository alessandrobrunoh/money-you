import { Goal } from './goal.model';

/** Monthly amount of the investment plan (6.2 "scende da 1.000 a 820 €"). */
export const PLAN_MONTHLY = 1000;

/**
 * Reference "today" of the mock data (mid-February 2026): 6.2 projections are computed from it
 * so that 3.000 € at 180 €/mese by ago 2027 reads "Ci arrivi a luglio 2027 · almeno 162 €/mese".
 */
export const MOCK_TODAY = new Date(2026, 1, 15);

/** Funding sources offered in 6.2. */
export const GOAL_SOURCES = ['Risparmio Revolut', 'Spese mensili', 'FTSE All-World', 'Trading'] as const;

const linear = (from: number, to: number, steps = 8): number[] =>
  Array.from({ length: steps }, (_, i) => Math.round(from + ((to - from) * i) / (steps - 1)));

/** The four goals of 6.1 (texts and numbers from the mockups). */
export const GOALS: Goal[] = [
  {
    id: 'fondo-emergenza',
    name: 'Fondo emergenza',
    description: '6 mesi di spese',
    icon: 'health_and_safety',
    shape: 'cookie',
    tone: 'success',
    saved: 7200,
    target: 7200,
    monthly: 0,
    deadline: 'ott 2025',
    deadlineNote: 'raggiunto',
    status: 'Raggiunto',
    onTrack: true,
    sources: ['Risparmio Revolut', 'Spese mensili'],
    funding: 'Finanziato da Risparmio Revolut · Spese mensili',
    account: 'Personale',
    scenarios: [
      { label: 'Storico · versamenti reali', reachedBy: 'ott 2025', tone: 'success', color: 'var(--mu-success)', values: [1800, 2600, 3400, 4300, 5100, 5900, 6600, 7200] },
    ],
    advice: {
      tone: 'success',
      icon: 'verified',
      title: 'Obiettivo raggiunto',
      text: 'Il fondo copre 6 mesi di spese. Tienilo su liquidità: se lo usi, l’agente ti propone un piano per ricostituirlo.',
    },
  },
  {
    id: 'giappone-2027',
    name: 'Giappone 2027',
    description: 'Viaggio di 3 settimane',
    icon: 'flight',
    shape: 'flower',
    tone: 'primary',
    saved: 1860,
    target: 3000,
    monthly: 180,
    deadline: 'ago 2027',
    deadlineNote: '20 mesi',
    status: 'In linea · ago 2027',
    onTrack: true,
    sources: ['Risparmio Revolut'],
    funding: 'Finanziato da Risparmio Revolut · 180 €/mese',
    account: 'Cointestato',
    scenarios: [
      { label: 'Base · solo conto deposito 2,25%', reachedBy: 'lug 2027', tone: 'success', color: 'var(--mu-primary)', values: [0, 474, 947, 1421, 1868, 2342, 2816, 3000] },
      { label: 'Se salti 3 versamenti', reachedBy: 'ott 2027', tone: 'warning', color: 'var(--mu-tertiary)', dashed: true, values: linear(0, 2526) },
    ],
    advice: {
      tone: 'warning',
      icon: 'warning',
      title: 'Orizzonte breve: niente asset volatili',
      text: 'Mancano meno di 2 anni. Tieni questo obiettivo su liquidità o conto deposito: con un calo del 30% su un ETF azionario perderesti 4 mesi di risparmio.',
    },
  },
  {
    id: 'macbook-pro',
    name: 'MacBook Pro',
    description: 'Nuovo computer per lavoro',
    icon: 'laptop_mac',
    shape: 'square',
    tone: 'warning',
    saved: 1150,
    target: 2800,
    monthly: 40,
    deadline: 'giu 2026',
    deadlineNote: '6 mesi',
    status: 'In ritardo di 2 mesi',
    onTrack: false,
    sources: ['Trading'],
    funding: 'Finanziato da Trading · 40 €/mese',
    account: 'Personale',
    scenarios: [
      { label: 'Base · 40 €/mese da Trading', reachedBy: 'ago 2029', tone: 'error', color: 'var(--mu-warning)', values: [0, 330, 660, 990, 1150, 1390, 1630, 1870] },
      { label: 'Se passi a 120 €/mese', reachedBy: 'ago 2026', tone: 'warning', color: 'var(--mu-primary)', dashed: true, values: [null, null, null, null, 1150, 1700, 2250, 2800] },
    ],
    advice: {
      tone: 'warning',
      icon: 'schedule',
      title: 'In ritardo di 2 mesi',
      text: 'Con 40 €/mese arrivi nel 2029. Sposta 80 €/mese dalle spese mensili per comprarlo entro l’estate senza toccare il piano.',
    },
  },
  {
    id: 'indipendenza',
    name: 'Indipendenza',
    description: 'Rendita da 1.500 €/mese',
    icon: 'beach_access',
    shape: 'gem',
    tone: 'secondary',
    saved: 844,
    target: 450000,
    monthly: 300,
    deadline: '2051',
    deadlineNote: '25 anni',
    status: 'Lungo periodo · 2051',
    onTrack: true,
    sources: ['FTSE All-World'],
    funding: 'Finanziato da FTSE All-World · ETF tematici',
    account: 'Personale',
    scenarios: [
      { label: 'Base · rendimento 6% annuo', reachedBy: '2051', tone: 'success', color: 'var(--mu-secondary)', values: [844, 22000, 52000, 95000, 152000, 230000, 330000, 450000] },
      { label: 'Rendimento 4% annuo', reachedBy: '2055', tone: 'warning', color: 'var(--mu-tertiary)', dashed: true, values: [844, 19000, 42000, 72000, 110000, 160000, 220000, 300000] },
    ],
    advice: {
      tone: 'primary',
      icon: 'stars',
      title: 'Orizzonte lungo: l’azionario lavora per te',
      text: 'Mancano 25 anni: puoi restare su ETF azionari globali. L’agente riduce il rischio gradualmente negli ultimi 5 anni.',
    },
  },
];
