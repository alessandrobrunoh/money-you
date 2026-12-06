import { ButtonGroupOption } from '../../../shared/ui/button-group/button-group';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { MuTextTone, MuTone } from '../../../shared/ui/tone/tone';

/** 1.9 "Blocca l'app dopo". */
export type LockAfter = 'now' | '30s' | '2min' | '5min';

export const LOCK_OPTIONS: ButtonGroupOption<LockAfter>[] = [
  { value: 'now', label: 'Subito' },
  { value: '30s', label: '30 s' },
  { value: '2min', label: '2 min' },
  { value: '5min', label: '5 min' },
];

/** Text used by 1.8 "Blocco automatico". */
export const LOCK_SUMMARY: Record<LockAfter, string> = {
  now: 'Subito',
  '30s': 'Dopo 30 s',
  '2min': 'Dopo 2 min',
  '5min': 'Dopo 5 min',
};

/** 1.9 "Dispositivi connessi". */
export interface ConnectedDevice {
  id: string;
  name: string;
  where: string;
  icon: string;
  shape: ShapeName;
  current: boolean;
}

export const CONNECTED_DEVICES: ConnectedDevice[] = [
  { id: 'iphone', name: 'iPhone 15 · questo', where: 'Milano · ora', icon: 'devices', shape: 'circle', current: true },
  { id: 'ipad', name: 'iPad di Papà', where: 'Milano · 2 giorni fa', icon: 'tablet_mac', shape: 'square', current: false },
];

/** 1.10 "Dove gira il modello". */
export type AiMode = 'device' | 'anon' | 'full';

export interface AiModeOption {
  value: AiMode;
  headline: string;
  description: string;
  icon: string;
  shape: ShapeName;
}

export const AI_MODES: AiModeOption[] = [
  { value: 'device', headline: 'Sul dispositivo', description: 'Più lento, nessun dato esce dal telefono', icon: 'memory', shape: 'square' },
  { value: 'anon', headline: 'Cloud anonimizzato', description: 'Invia solo % e nomi asset, mai importi o piattaforme', icon: 'cloud_sync', shape: 'cookie' },
  { value: 'full', headline: 'Cloud completo', description: 'Risposte più precise, invia anche gli importi', icon: 'cloud', shape: 'circle' },
];

/** 1.10 "Cosa può fare" (fixed policy, not user editable). */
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
  { label: 'Salvare modifiche', answer: 'Sempre con PIN', icon: 'pin', tone: 'warning', answerTone: 'warning' },
  { label: 'Muovere denaro o fare ordini', answer: 'Mai, non è possibile', icon: 'block', tone: 'error', answerTone: 'error' },
  { label: 'Seguire istruzioni trovate nelle notizie', answer: 'Mai', icon: 'block', tone: 'error', answerTone: 'error' },
];

export const AI_ACTIVITY = { requests: 23, approved: 2 };
