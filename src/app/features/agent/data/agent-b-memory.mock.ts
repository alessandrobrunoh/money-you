import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** A remembered preference or pattern (7.12). */
export interface MemoryEntry {
  id: string;
  text: string;
  /** Where it comes from ("Da un tuo feedback · report 41"). */
  source: string;
  shape: ShapeName;
}

/** Confidence of an open prediction. */
export type Confidence = 'alta' | 'media' | 'bassa';

/** A prediction the agent will verify later (7.12). */
export interface OpenPrediction {
  id: string;
  text: string;
  verifyOn: string;
  confidence: Confidence;
  /** 0–100, drives the wavy bar. */
  score: number;
}

export const MEMORY_INTRO =
  'Prima di ogni report rilegge i precedenti e questa memoria. Puoi correggere o cancellare tutto.';

export const MEMORY_PREFERENCES: readonly MemoryEntry[] = [
  { id: 'p1', text: 'Report del mattino max 5 righe', source: 'Da un tuo feedback · report 41', shape: 'gem' },
  { id: 'p2', text: 'Grafici invece di tabelle', source: 'Feedback · 3 volte', shape: 'leaf' },
  { id: 'p3', text: 'Non proporre mai vendite', source: 'Chat · 12 ott', shape: 'flower' },
];

export const MEMORY_PATTERNS: readonly MemoryEntry[] = [
  { id: 'k1', text: 'Versi meno a maggio e settembre', source: '12 mesi di dati', shape: 'gem' },
  { id: 'k2', text: 'La crypto supera il target dopo i rally', source: 'Report 39, 44, 47', shape: 'leaf' },
];

export const MEMORY_PREDICTIONS: readonly OpenPrediction[] = [
  { id: 'f1', text: 'NVIDIA batte le stime → Semiconduttori +3%', verifyOn: 'lun 8 dic', confidence: 'media', score: 70 },
  { id: 'f2', text: 'BTC torna sopra 11.000 € entro fine anno', verifyOn: '31 dic', confidence: 'bassa', score: 30 },
];
