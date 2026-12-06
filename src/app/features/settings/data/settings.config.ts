import { PreferencesDto } from '../../../core/api/models';
import { ButtonGroupOption } from '../../../shared/ui/button-group/button-group';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { MuTextTone, MuTone } from '../../../shared/ui/tone/tone';

/** 1.9 "Blocca l'app dopo": seconds in the background before the PIN is asked again. */
export const LOCK_OPTIONS: ButtonGroupOption<number>[] = [
  { value: 0, label: 'Subito' },
  { value: 30, label: '30 s' },
  { value: 120, label: '2 min' },
  { value: 300, label: '5 min' },
];

/** Text used by 1.8 "Blocco automatico". */
export function lockSummary(seconds: number): string {
  if (seconds <= 0) return 'Subito';
  return seconds < 60 ? `Dopo ${seconds} s` : `Dopo ${Math.round(seconds / 60)} min`;
}

/** 1.10 "Dove gira il modello" = `PreferencesDto.aiMode`. */
export type AiMode = PreferencesDto['aiMode'];

export interface AiModeOption {
  value: AiMode;
  headline: string;
  description: string;
  icon: string;
  shape: ShapeName;
}

/**
 * `on_device` keeps its API name, but the answers come from a simple deterministic engine on Money You's server:
 * no external AI provider, no data sent to third parties.
 */
export const AI_MODES: AiModeOption[] = [
  { value: 'on_device', headline: 'Senza AI esterna', description: 'Risposte più semplici, calcolate sul nostro server: nessun dato a terzi', icon: 'dns', shape: 'square' },
  { value: 'cloud_anonymized', headline: 'Cloud anonimizzato', description: 'Invia solo % e nomi asset, mai importi o piattaforme', icon: 'cloud_sync', shape: 'cookie' },
  { value: 'cloud_full', headline: 'Cloud completo', description: 'Risposte più precise, invia anche gli importi', icon: 'cloud', shape: 'circle' },
];

/** 1.10 "Cosa può fare" (fixed policy of the backend, D2/D9: not user editable). */
export interface AiPermission {
  label: string;
  answer: string;
  icon: string;
  tone: MuTone;
  answerTone: MuTextTone;
}

export const AI_PERMISSIONS: AiPermission[] = [
  { label: 'Leggere allocazione e target', answer: 'Sì', icon: 'check', tone: 'success', answerTone: 'success' },
  { label: 'Proporre modifiche ai target', answer: 'Sì', icon: 'check', tone: 'success', answerTone: 'success' },
  { label: 'Salvare modifiche', answer: 'Sempre con la tua approvazione', icon: 'pin', tone: 'warning', answerTone: 'warning' },
  { label: 'Muovere denaro o fare ordini', answer: 'Mai, non è possibile', icon: 'block', tone: 'error', answerTone: 'error' },
  { label: 'Seguire istruzioni trovate nelle notizie', answer: 'Mai', icon: 'block', tone: 'error', answerTone: 'error' },
];
