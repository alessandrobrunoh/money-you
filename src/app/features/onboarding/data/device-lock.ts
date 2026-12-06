import { Injectable, computed, inject, signal } from '@angular/core';
import { DevicePin, SessionService, devicePins } from '../../../core/auth/session';

/**
 * The device PIN of 1.7 / 1.9 (decision D8: the PIN stays on the device and never reaches the server).
 *
 * - The PIN is stored only as a salted PBKDF2-SHA256 hash, per user, through `devicePins` (core session), which
 *   locks the app when it is reopened with a saved session or resumed after `lockAfterSeconds`.
 * - Wrong PINs are counted on the device: after 3 the next attempt waits (5 s, doubling, up to 5 min) when
 *   "Rallenta i tentativi" is on; after 10 the session and the PIN are wiped when "Cancella dati locali" is on.
 */

const ITERATIONS = 210_000;
const PREFS_KEY = 'mu.device-prefs';
const FAILURES_KEY = 'mu.device-pin-failures';
export const MAX_PIN_FAILURES = 10;
const SLOWDOWN_AFTER = 3;

export interface DevicePrefs {
  /** After 10 wrong PINs sign out and forget the PIN on this device. */
  eraseAfterFailures: boolean;
  /** Growing wait after 3 wrong PINs. */
  slowDownAttempts: boolean;
}

const DEFAULT_PREFS: DevicePrefs = { eraseAfterFailures: true, slowDownAttempts: true };

interface Failures {
  count: number;
  /** Epoch ms before which no attempt is accepted. */
  until: number;
}

export type PinCheck =
  | { kind: 'ok' }
  | { kind: 'wrong'; remaining: number | null }
  | { kind: 'wait'; seconds: number }
  | { kind: 'erased' };

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...(JSON.parse(raw) as T) } : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked: the setting lasts until the tab closes.
  }
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    256,
  );
  return toBase64(new Uint8Array(bits));
}

/** Constant-time comparison of two base64 strings. */
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

@Injectable({ providedIn: 'root' })
export class DeviceLock {
  private readonly session = inject(SessionService);
  /** Bumped on every write so the computed values re-read storage. */
  private readonly version = signal(0);

  private readonly userId = computed(() => this.session.me()?.user.id ?? null);

  /** The PIN record of the signed-in user on this device. */
  readonly pin = computed<DevicePin | null>(() => {
    this.version();
    return devicePins.read(this.userId());
  });
  readonly hasPin = computed(() => this.pin() !== null);
  readonly lockAfterSeconds = computed(() => this.pin()?.lockAfterSeconds ?? 30);

  readonly prefs = computed<DevicePrefs>(() => {
    this.version();
    return readJson(PREFS_KEY, DEFAULT_PREFS);
  });

  /** Save a new 6-digit PIN (replacing the old one), keeping the auto-lock delay. */
  async setPin(pin: string): Promise<void> {
    const userId = this.userId();
    if (!userId || !/^\d{6}$/.test(pin)) return;
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await derive(pin, salt, ITERATIONS);
    devicePins.write(userId, {
      salt: toBase64(salt),
      hash,
      iterations: ITERATIONS,
      lockAfterSeconds: this.lockAfterSeconds(),
    });
    this.resetFailures(userId);
    this.version.update((v) => v + 1);
  }

  removePin(): void {
    const userId = this.userId();
    if (!userId) return;
    devicePins.write(userId, null);
    this.resetFailures(userId);
    this.session.unlock();
    this.version.update((v) => v + 1);
  }

  setLockAfter(seconds: number): void {
    const userId = this.userId();
    const pin = this.pin();
    if (!userId || !pin) return;
    devicePins.write(userId, { ...pin, lockAfterSeconds: seconds });
    this.version.update((v) => v + 1);
  }

  setPrefs(patch: Partial<DevicePrefs>): void {
    writeJson(PREFS_KEY, { ...this.prefs(), ...patch });
    this.version.update((v) => v + 1);
  }

  /** Wrong attempts so far (for the hint under the dots). */
  failures(): number {
    return this.readFailures(this.userId()).count;
  }

  /** Check a PIN. Does not unlock by itself: the caller calls `session.unlock()` on `ok`. */
  async check(pin: string): Promise<PinCheck> {
    const userId = this.userId();
    const record = this.pin();
    if (!userId || !record) return { kind: 'ok' };
    const failures = this.readFailures(userId);
    const now = Date.now();
    if (failures.until > now) return { kind: 'wait', seconds: Math.ceil((failures.until - now) / 1000) };

    const hash = await derive(pin, fromBase64(record.salt), record.iterations);
    if (same(hash, record.hash)) {
      this.resetFailures(userId);
      return { kind: 'ok' };
    }

    const count = failures.count + 1;
    const prefs = this.prefs();
    if (prefs.eraseAfterFailures && count >= MAX_PIN_FAILURES) {
      this.removePin();
      await this.session.logout();
      return { kind: 'erased' };
    }
    const wait = prefs.slowDownAttempts && count >= SLOWDOWN_AFTER ? Math.min(300, 5 * 2 ** (count - SLOWDOWN_AFTER)) : 0;
    writeJson(`${FAILURES_KEY}.${userId}`, { count, until: wait ? now + wait * 1000 : 0 });
    return { kind: 'wrong', remaining: prefs.eraseAfterFailures ? MAX_PIN_FAILURES - count : null };
  }

  private readFailures(userId: string | null): Failures {
    return userId ? readJson<Failures>(`${FAILURES_KEY}.${userId}`, { count: 0, until: 0 }) : { count: 0, until: 0 };
  }

  private resetFailures(userId: string): void {
    try {
      localStorage.removeItem(`${FAILURES_KEY}.${userId}`);
    } catch {
      // ignore
    }
  }
}
