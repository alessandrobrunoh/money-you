import { TokenResponse } from '../api/models';

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms when the access token expires. */
  expiresAt: number;
  sessionId: string;
}

const KEY = 'mu.session';

/**
 * Where the session's tokens live between reloads.
 *
 * The refresh token is kept in `localStorage` so the app survives a reload; it rotates on every use and the server
 * revokes the whole session if an old one is replayed. A future hardening step is an httpOnly cookie set by the API.
 */
export const tokenStorage = {
  read(): StoredTokens | null {
    try {
      const raw = localStorage.getItem(KEY);
      return raw ? (JSON.parse(raw) as StoredTokens) : null;
    } catch {
      return null;
    }
  },

  write(t: TokenResponse): StoredTokens {
    const stored: StoredTokens = {
      accessToken: t.accessToken,
      refreshToken: t.refreshToken,
      expiresAt: Date.now() + t.expiresIn * 1000,
      sessionId: t.sessionId,
    };
    try {
      localStorage.setItem(KEY, JSON.stringify(stored));
    } catch {
      // Private mode or blocked storage: the session lasts until the tab closes.
    }
    return stored;
  },

  clear(): void {
    try {
      localStorage.removeItem(KEY);
    } catch {
      // ignore
    }
  },
};
