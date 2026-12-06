import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { ApiError } from './api-error';

/** Base path of the API. In development `proxy.conf.json` forwards it to the Rust server on :8080. */
export const API_BASE = '/api/v1';

/** `API_BASE` + path, e.g. `api('/accounts/' + id + '/portfolio')`, for `httpResource` URLs. */
export function api(path: string): string {
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
}

export type QueryParams = Record<string, string | number | boolean | null | undefined>;

function toParams(query?: QueryParams): HttpParams | undefined {
  if (!query) return undefined;
  let params = new HttpParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== null && v !== undefined && v !== '') params = params.set(k, String(v));
  }
  return params;
}

/**
 * Promise-based client for commands and one-off reads. Errors are always thrown as {@link ApiError}.
 * For reactive reads that depend on signals (e.g. the active account), prefer `httpResource(() => api(...))`.
 * The bearer token and refresh are handled by `authInterceptor`.
 */
@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly http = inject(HttpClient);

  get<T>(path: string, query?: QueryParams): Promise<T> {
    return this.run(this.http.get<T>(api(path), { params: toParams(query) }));
  }

  post<T>(path: string, body: unknown = {}): Promise<T> {
    return this.run(this.http.post<T>(api(path), body));
  }

  put<T>(path: string, body: unknown): Promise<T> {
    return this.run(this.http.put<T>(api(path), body));
  }

  patch<T>(path: string, body: unknown): Promise<T> {
    return this.run(this.http.patch<T>(api(path), body));
  }

  delete<T = void>(path: string): Promise<T> {
    return this.run(this.http.delete<T>(api(path)));
  }

  private async run<T>(request: Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(request);
    } catch (err) {
      throw ApiError.from(err);
    }
  }
}
