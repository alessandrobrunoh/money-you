/** 7.2 Agente · Chat — mock conversation and canned agent replies. */

export interface ChatAllocationRow {
  readonly name: string;
  readonly platform: string;
  readonly amount: number;
  /** Colour of the 8×28 marker (token). */
  readonly color: string;
}

/** Rich answer: split of an amount across positions, with plan adherence. */
export interface ChatAllocationAnswer {
  readonly kind: 'allocation';
  readonly intro: string;
  readonly rows: readonly ChatAllocationRow[];
  readonly score: string;
  readonly scoreNote: string;
  readonly context: string;
}

/** Rich answer: impact of a scenario on the portfolio. */
export interface ChatImpactAnswer {
  readonly kind: 'impact';
  readonly amount: number;
  readonly share: string;
  readonly text: string;
}

/** Plain text answer. */
export interface ChatTextAnswer {
  readonly kind: 'text';
  readonly text: string;
}

export type ChatAnswer = ChatAllocationAnswer | ChatImpactAnswer | ChatTextAnswer;

export type ChatMessage =
  | { readonly id: number; readonly from: 'user'; readonly text: string }
  | { readonly id: number; readonly from: 'agent'; readonly answer: ChatAnswer };

export const AGENT_A_CHAT_THREAD: readonly ChatMessage[] = [
  { id: 1, from: 'user', text: 'Ho 1.000 € da investire questo mese. Dove li metto?' },
  {
    id: 2,
    from: 'agent',
    answer: {
      kind: 'allocation',
      intro: 'Per tornare in linea senza vendere nulla:',
      rows: [
        { name: 'FTSE All-World', platform: 'Trade Republic', amount: 520, color: 'var(--mu-primary)' },
        { name: 'Risparmio Revolut', platform: 'Revolut', amount: 230, color: 'var(--mu-primary-light)' },
        { name: 'Spese mensili', platform: 'Revolut', amount: 160, color: 'var(--mu-inverse-surface)' },
        { name: 'Altri 3 asset', platform: 'TR · Kraken', amount: 90, color: 'var(--mu-outline-variant)' },
      ],
      score: 'Aderenza 94 → 99',
      scoreNote: '· crypto in pausa',
      context: '12 posizioni (2 g fa) · target · 4 regole',
    },
  },
  { id: 3, from: 'user', text: 'E se Bitcoin scende del 50%?' },
  {
    id: 4,
    from: 'agent',
    answer: {
      kind: 'impact',
      amount: -270,
      share: '2,2% del portafoglio',
      text: 'Fondo emergenza e obiettivi non vengono toccati: sono su liquidità.',
    },
  },
];

export const AGENT_A_CHAT_SUGGESTIONS: readonly string[] = ['Sono troppo esposto?', 'Riassunto del mese', 'MacBook?'];

/** Canned replies, matched by keyword (first match wins, last entry is the fallback). */
export const AGENT_A_CHAT_REPLIES: readonly { readonly match: RegExp; readonly answer: ChatAnswer }[] = [
  {
    match: /espost/i,
    answer: {
      kind: 'text',
      text: 'No: il rischio è 5,2 su 10, dentro la tua fascia 4–6. Le crypto sono al 5,9% contro un target del 5%, per questo ho messo in pausa gli acquisti.',
    },
  },
  {
    match: /riassunto|mese/i,
    answer: {
      kind: 'text',
      text: 'A dicembre il portafoglio è salito dell’1,8%. Hai versato tutto il piano e l’aderenza è a 94: manca solo il versamento sul Risparmio Revolut.',
    },
  },
  {
    match: /macbook|comprare|spesa/i,
    answer: {
      kind: 'text',
      text: 'Un MacBook da 1.500 € si può pagare dalla liquidità senza toccare il fondo emergenza. L’obiettivo Giappone 2027 slitterebbe di circa un mese.',
    },
  },
  {
    match: /crolla|scende|calo|perd/i,
    answer: {
      kind: 'impact',
      amount: -410,
      share: '3,3% del portafoglio',
      text: 'Il piano regge: la liquidità copre 6 mesi di spese e gli obiettivi restano in linea.',
    },
  },
  {
    match: /.*/,
    answer: {
      kind: 'text',
      text: 'Ho guardato le tue 12 posizioni e i target del piano: per ora non serve fare nulla. Vuoi che ti avvisi se qualcosa cambia?',
    },
  },
];
