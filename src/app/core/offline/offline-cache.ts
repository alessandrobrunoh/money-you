import { Injectable } from '@angular/core';
import { CacheRecord, ENTRIES, KEYS, KeyRecord, done, openDb, request } from './offline-db';

/** Cached responses older than this are never served and get pruned. */
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** At most this many responses… */
export const MAX_ENTRIES = 400;
/** …and this many bytes of ciphertext, least recently used dropped first. */
export const MAX_BYTES = 20 * 1024 * 1024;

export interface CacheHit<T = unknown> {
  body: T;
  /** Epoch ms when the server sent this response. */
  storedAt: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function recordId(userId: string, url: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`${userId}\n${url}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Encrypted read cache of API responses, so the app can be consulted offline (see `offlineInterceptor`).
 *
 * Each response is stored in IndexedDB encrypted with AES-GCM 256 and a random 96-bit IV per record; the record id
 * (a SHA-256 of user id + URL) is bound in as additional data, so records can't be swapped. The key is random,
 * generated once per user, and **non-extractable**: it is stored in IndexedDB as a `CryptoKey`, never as bytes.
 * Everything (records and key) is wiped on logout, when the session is revoked and when another user signs in.
 * Responses older than 30 days are dropped; the cache is capped by count and size (LRU).
 *
 * Threat model, honestly:
 * - It protects data at rest from casual inspection of the browser profile (files, backups, DevTools of a locked
 *   or signed-out app show ciphertext only) and from other origins, which can't open this database at all. Wiping
 *   the key on logout makes leftover ciphertext unreadable even if the browser hasn't compacted it away yet.
 * - It does **not** protect against anyone who can run JavaScript in this origin while the app is open (an XSS, a
 *   malicious extension, a person holding the unlocked phone): the key is usable by any script of the origin, by
 *   design, so the app can decrypt without asking for anything. Nor against malware with access to the browser's
 *   process memory. The device PIN (1.7) locks the UI but does not wrap this key (follow-up in the docs).
 */
@Injectable({ providedIn: 'root' })
export class OfflineCache {
  /** Bumped by every wipe: a write that started before it is dropped instead of resurrecting old data. */
  private epoch = 0;
  private pruneTimer: ReturnType<typeof setTimeout> | undefined;
  /** Each user's key, once loaded or created. */
  private readonly keys = new Map<string, Promise<CryptoKey>>();

  /** Whether WebCrypto and IndexedDB are both usable (not in some private modes or insecure contexts). */
  get supported(): boolean {
    return typeof indexedDB !== 'undefined' && typeof crypto !== 'undefined' && !!crypto.subtle;
  }

  /** The current wipe generation, captured when a request starts and passed back to `put`. */
  get generation(): number {
    return this.epoch;
  }

  /** Store `body` as the latest response of `url` for `userId`. Never throws. */
  async put(userId: string, url: string, body: unknown, generation: number, storedAt = Date.now()): Promise<void> {
    if (!this.supported || generation !== this.epoch) return;
    try {
      const [key, id] = await Promise.all([this.key(userId), recordId(userId, url)]);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const plain = encoder.encode(JSON.stringify({ url, body }));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(id) }, key, plain);
      if (generation !== this.epoch) return;
      const record: CacheRecord = { id, userId, iv, data, storedAt, usedAt: Date.now(), size: data.byteLength };
      const db = await openDb();
      const tx = db.transaction(ENTRIES, 'readwrite');
      tx.objectStore(ENTRIES).put(record);
      await done(tx);
      this.schedulePrune();
    } catch {
      // Quota, private mode, a wipe racing this write: the cache is best effort.
    }
  }

  /** The cached response of `url` for `userId`, if any and not expired. Never throws. */
  async get<T = unknown>(userId: string, url: string): Promise<CacheHit<T> | null> {
    if (!this.supported) return null;
    try {
      const id = await recordId(userId, url);
      const db = await openDb();
      const record = await request<CacheRecord | undefined>(db.transaction(ENTRIES).objectStore(ENTRIES).get(id));
      if (!record || record.userId !== userId || Date.now() - record.storedAt > MAX_AGE_MS) return null;
      const key = await this.existingKey(userId);
      if (!key) return null;
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: record.iv, additionalData: encoder.encode(id) },
        key,
        record.data,
      );
      const payload = JSON.parse(decoder.decode(plain)) as { url: string; body: T };
      if (payload.url !== url) return null;
      const tx = db.transaction(ENTRIES, 'readwrite');
      tx.objectStore(ENTRIES).put({ ...record, usedAt: Date.now() });
      return { body: payload.body, storedAt: record.storedAt };
    } catch {
      return null;
    }
  }

  /**
   * Called when `userId` signs in: if the cache holds anyone else's data (another user, a leftover of a session that
   * ended without a logout), wipe it first.
   */
  async claim(userId: string): Promise<void> {
    if (!this.supported) return;
    try {
      const db = await openDb();
      const owners = (await request(db.transaction(KEYS).objectStore(KEYS).getAllKeys())) as string[];
      if (owners.some((id) => id !== userId)) await this.wipe();
    } catch {
      // Nothing readable: nothing to protect.
    }
  }

  /** Delete every cached response and every key. Writes still in flight are dropped. */
  async wipe(): Promise<void> {
    this.epoch++;
    this.keys.clear();
    clearTimeout(this.pruneTimer);
    if (!this.supported) return;
    try {
      const db = await openDb();
      const tx = db.transaction([ENTRIES, KEYS], 'readwrite');
      tx.objectStore(ENTRIES).clear();
      tx.objectStore(KEYS).clear();
      await done(tx);
    } catch {
      // IndexedDB unavailable: there is nothing stored either.
    }
  }

  /** Drop expired records, then the least recently used ones until within `MAX_ENTRIES` and `MAX_BYTES`. */
  async prune(now = Date.now()): Promise<void> {
    try {
      const db = await openDb();
      const tx = db.transaction(ENTRIES, 'readwrite');
      const store = tx.objectStore(ENTRIES);
      const all: { id: string; storedAt: number; size: number }[] = [];
      await new Promise<void>((resolve, reject) => {
        // Oldest use first, so what is over the caps is the head of the list.
        const cursor = store.index('usedAt').openCursor();
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (!c) return resolve();
          const r = c.value as CacheRecord;
          all.push({ id: r.id, storedAt: r.storedAt, size: r.size });
          c.continue();
        };
        cursor.onerror = () => reject(cursor.error);
      });
      const fresh = all.filter((r) => now - r.storedAt <= MAX_AGE_MS);
      let bytes = fresh.reduce((sum, r) => sum + r.size, 0);
      let count = fresh.length;
      const drop = new Set(all.filter((r) => now - r.storedAt > MAX_AGE_MS).map((r) => r.id));
      for (const r of fresh) {
        if (count <= MAX_ENTRIES && bytes <= MAX_BYTES) break;
        drop.add(r.id);
        count--;
        bytes -= r.size;
      }
      for (const id of drop) store.delete(id);
      await done(tx);
    } catch {
      // Best effort.
    }
  }

  private schedulePrune(): void {
    clearTimeout(this.pruneTimer);
    this.pruneTimer = setTimeout(() => void this.prune(), 5_000);
  }

  /** The user's key, created on first use. */
  private key(userId: string): Promise<CryptoKey> {
    let key = this.keys.get(userId);
    if (!key) {
      key = this.loadOrCreateKey(userId);
      this.keys.set(userId, key);
      key.catch(() => this.keys.delete(userId));
    }
    return key;
  }

  /** The user's key if one exists (reading never creates one). */
  private existingKey(userId: string): Promise<CryptoKey | null> {
    return this.keys.get(userId) ?? this.existingKeyFromDb(userId);
  }

  private async loadOrCreateKey(userId: string): Promise<CryptoKey> {
    const existing = await this.existingKeyFromDb(userId);
    if (existing) return existing;
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const db = await openDb();
    // `add`, not `put`: if another tab created a key meanwhile, keep theirs and use it.
    const tx = db.transaction(KEYS, 'readwrite');
    tx.objectStore(KEYS).add({ userId, key } satisfies KeyRecord);
    try {
      await done(tx);
      return key;
    } catch {
      const theirs = await this.existingKeyFromDb(userId);
      if (theirs) return theirs;
      throw new Error('Chiave della cache non disponibile');
    }
  }

  private async existingKeyFromDb(userId: string): Promise<CryptoKey | null> {
    const db = await openDb();
    const record = await request<KeyRecord | undefined>(db.transaction(KEYS).objectStore(KEYS).get(userId));
    return record?.key ?? null;
  }
}
