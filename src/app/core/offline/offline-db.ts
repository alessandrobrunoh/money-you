/**
 * The IndexedDB database behind the offline cache: `mu-offline`, with two object stores.
 *
 * - `keys`: one record per user, `{ userId, key }`, where `key` is a non-extractable AES-GCM `CryptoKey`. IndexedDB
 *   stores it by structured clone, which keeps it non-extractable: scripts can use it, nobody can read its bytes.
 * - `entries`: one encrypted API response per record (see `CacheRecord`).
 */

export const DB_NAME = 'mu-offline';
const DB_VERSION = 1;

export const KEYS = 'keys';
export const ENTRIES = 'entries';

export interface KeyRecord {
  userId: string;
  key: CryptoKey;
}

/** One cached response. Only `userId` and the two timestamps are in clear; URL and body are inside `data`. */
export interface CacheRecord {
  /** Hex SHA-256 of `userId` + URL: the URL itself is never stored in clear. */
  id: string;
  userId: string;
  /** Random 96-bit AES-GCM nonce, new for every write. */
  iv: Uint8Array<ArrayBuffer>;
  /** Ciphertext of `{ url, body }` as JSON, authenticated with `id` as additional data. */
  data: ArrayBuffer;
  /** Epoch ms when the server sent this response. */
  storedAt: number;
  /** Epoch ms of the last write or offline read (LRU order). */
  usedAt: number;
  /** Ciphertext size in bytes (for the size cap). */
  size: number;
}

let opening: Promise<IDBDatabase> | null = null;

/** The shared connection, opened (and upgraded) on first use. Rejects when IndexedDB is unavailable. */
export function openDb(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB non disponibile'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS, { keyPath: 'userId' });
      if (!db.objectStoreNames.contains(ENTRIES)) {
        const entries = db.createObjectStore(ENTRIES, { keyPath: 'id' });
        entries.createIndex('userId', 'userId');
        entries.createIndex('usedAt', 'usedAt');
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab upgrading or deleting the database: let it, and reopen on next use.
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB bloccato da un’altra scheda'));
  });
  opening.catch(() => (opening = null));
  return opening;
}

/** Wraps an `IDBRequest` in a promise. */
export function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Resolves when the transaction commits, rejects when it fails or aborts. */
export function done(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transazione annullata'));
  });
}
