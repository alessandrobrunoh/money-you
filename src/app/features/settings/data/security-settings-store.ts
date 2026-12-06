import { Injectable, computed, signal } from '@angular/core';
import { MuTone } from '../../../shared/ui/tone/tone';
import { AI_ACTIVITY, AiMode, CONNECTED_DEVICES, LOCK_SUMMARY, LockAfter } from './settings.mock';

export interface ProtectionLevel {
  title: string;
  summary: string;
  tone: Extract<MuTone, 'success' | 'warning' | 'error'>;
}

/**
 * Mock security / privacy preferences shared by 1.8 (Sicurezza e privacy),
 * 1.9 (Protezione dispositivo) and 1.10 (AI e privacy).
 * "Nascondi importi" of 1.8 is `HouseholdStore.hideAmounts` (the Home eye toggle), not here.
 */
@Injectable({ providedIn: 'root' })
export class SecuritySettingsStore {
  // 1.8 Accesso
  readonly pin = signal(true);
  readonly faceId = signal(true);
  readonly lockAfter = signal<LockAfter>('30s');
  readonly lockSummary = computed(() => LOCK_SUMMARY[this.lockAfter()]);

  // 1.8 Privacy
  readonly blurInMultitasking = signal(true);

  // 1.8 Protezione dati = 1.9 "Cancella dati locali"
  readonly backupLabel = signal('Ultimo: 28 nov · iCloud');
  readonly eraseAfterFailures = signal(true);

  // 1.9 Difese
  readonly hideInScreenshots = signal(true);
  readonly slowDownAttempts = signal(true);
  readonly logoutAfter14Days = signal(false);
  readonly devices = signal(CONNECTED_DEVICES);

  // 1.10
  readonly aiMode = signal<AiMode>('anon');
  readonly aiActivity = signal(AI_ACTIVITY);

  /** Status card of 1.8. */
  readonly protection = computed<ProtectionLevel>(() => {
    const active = [this.pin() && 'PIN', this.faceId() && 'Face ID', 'backup cifrato'].filter(Boolean) as string[];
    const list = active.length > 1 ? `${active.slice(0, -1).join(', ')} e ${active.at(-1)}` : active[0];
    const summary = `${list[0].toUpperCase()}${list.slice(1)} ${active.length > 1 ? 'attivi' : 'attivo'}`;
    if (!this.pin()) return { title: 'Protezione bassa', summary, tone: 'error' };
    if (!this.eraseAfterFailures() && !this.faceId()) return { title: 'Protezione media', summary, tone: 'warning' };
    return { title: 'Protezione alta', summary, tone: 'success' };
  });

  /** Mock "back up now" when the backup row is tapped. */
  backupNow(): void {
    this.backupLabel.set('Ultimo: adesso · iCloud');
  }

  removeDevice(id: string): void {
    this.devices.update((list) => list.filter((d) => d.id !== id));
  }

  /** "Telefono rubato? Disconnetti tutto": keep only this device. */
  disconnectOthers(): void {
    this.devices.update((list) => list.filter((d) => d.current));
  }

  clearAiHistory(): void {
    this.aiActivity.set({ requests: 0, approved: 0 });
  }
}
