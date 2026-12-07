import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject } from '@angular/core';
import { ApiClient, api } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import { HoldingDto } from '../../../core/data/portfolio.models';
import { HouseholdStore } from '../../../core/data/household-store';
import { PortfolioStore } from '../../../core/data/portfolio-store';
import {
  ConnectionDto,
  ConnectionMethod,
  CreateHoldingBody,
  CreatePlatformBody,
  CreateTransactionBody,
  CsvImportBody,
  ImportDto,
  ImportRowInput,
  InstrumentDto,
  PlatformDto,
  RecordedDto,
  TransactionDto,
  TransactionPageDto,
  UpdateHoldingBody,
  UpdatePlatformBody,
} from './positions.dto';

/** PSD2 consents last 180 days. */
export const PSD2_CONSENT_DAYS = 180;

/**
 * Connections and catalog platforms of the active account, plus the positions commands
 * (`/accounts/{id}/connections|holdings|transactions|imports`). Holdings themselves come from {@link PortfolioStore}.
 */
@Injectable({ providedIn: 'root' })
export class PositionsApi {
  private readonly session = inject(SessionService);
  private readonly client = inject(ApiClient);
  private readonly store = inject(PortfolioStore);
  private readonly household = inject(HouseholdStore);

  readonly accountId = computed(() => (this.session.me() ? this.session.activeAccountId() : null));
  /** `portfolio.write`: record, edit and close positions, manage connections. */
  readonly canWrite = computed(() => this.session.can('portfolio.write'));
  /**
   * Adding, renaming and deleting platforms of your own is for adult members of the household: minors and external
   * viewers get 403 `household.member`.
   */
  readonly canManagePlatforms = computed(() => {
    const me = this.session.me();
    if (!me || me.person.householdRole === 'external') return false;
    return this.household.personRows().find((p) => p.isMe)?.kind !== 'minor';
  });

  private readonly connectionsRes = httpResource<ConnectionDto[]>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/connections`) : undefined;
  });
  private readonly platformsRes = httpResource<PlatformDto[]>(() => (this.session.me() ? api('/platforms') : undefined));

  readonly connections = computed(() => (this.connectionsRes.hasValue() ? this.connectionsRes.value() : []));
  /** Connections that still feed the account (not disconnected), oldest first. */
  readonly activeConnections = computed(() => this.connections().filter((c) => c.status !== 'disconnected'));
  readonly connectionsLoaded = computed(() => this.connectionsRes.hasValue());
  readonly platforms = computed(() => (this.platformsRes.hasValue() ? this.platformsRes.value() : []));
  readonly platformsLoaded = computed(() => this.platformsRes.hasValue());

  /** Holdings of the active account (shared store). */
  readonly holdings = computed<HoldingDto[]>(() => this.store.holdings());

  reloadConnections(): void {
    this.connectionsRes.reload();
  }

  /* ───────── platforms (standard catalogue + the user's own) ───────── */

  /** Adds a platform of your own. A name already in use answers 409. */
  async createPlatform(body: CreatePlatformBody): Promise<PlatformDto> {
    const p = await this.client.post<PlatformDto>('/platforms', { ...body, name: body.name.trim() });
    this.platformsRes.reload();
    return p;
  }

  /** Renames, retypes or recolours a platform you added. */
  async updatePlatform(id: string, body: UpdatePlatformBody): Promise<PlatformDto> {
    const p = await this.client.patch<PlatformDto>(`/platforms/${id}`, {
      ...body,
      ...(body.name !== undefined ? { name: body.name.trim() } : {}),
    });
    this.platformsRes.reload();
    // holdings and connections embed the platform: refresh its name there too
    this.store.reload();
    this.reloadConnections();
    return p;
  }

  /** Deletes a platform you added; 409 while positions or connections use it. */
  async deletePlatform(id: string): Promise<void> {
    await this.client.delete(`/platforms/${id}`);
    this.platformsRes.reload();
  }

  private path(suffix: string): string {
    const id = this.accountId();
    if (!id) throw new Error('No active account');
    return `/accounts/${id}${suffix}`;
  }

  /* ───────── connections ───────── */

  /**
   * Connects a catalogue platform with the chosen integration method (its first one by default). A disconnected
   * connection to the same platform is reactivated instead, switching its method when the platform offers it.
   */
  async connect(platform: PlatformDto, chosen?: ConnectionMethod): Promise<ConnectionDto> {
    const method = chosen ?? platform.integrationMethods?.[0] ?? 'manual';
    const disconnected = this.connections().filter((c) => c.platformId === platform.id && c.status === 'disconnected');
    const old =
      disconnected.find((c) => c.method === method) ??
      (platform.integrationMethods?.includes(method) ? disconnected[0] : undefined);
    const consentExpiresAt = method === 'psd2' ? consentExpiry() : undefined;
    const result = old
      ? await this.client.patch<ConnectionDto>(this.path(`/connections/${old.id}`), {
          status: 'active',
          ...(old.method !== method ? { method } : {}),
          ...(consentExpiresAt ? { consentExpiresAt } : {}),
        })
      : await this.client.post<ConnectionDto>(this.path('/connections'), {
          platformId: platform.id,
          method,
          ...(consentExpiresAt ? { consentExpiresAt } : {}),
        });
    this.reloadConnections();
    return result;
  }

  async renewConsent(id: string): Promise<ConnectionDto> {
    const result = await this.client.patch<ConnectionDto>(this.path(`/connections/${id}`), {
      status: 'active',
      consentExpiresAt: consentExpiry(),
    });
    this.reloadConnections();
    return result;
  }

  /** Stops the connection; its holdings keep their data. */
  async disconnect(id: string): Promise<void> {
    await this.client.patch<ConnectionDto>(this.path(`/connections/${id}`), { status: 'disconnected' });
    this.reloadConnections();
    this.store.reload();
  }

  /** Refreshes every active connection, then the portfolio. Returns how many failed. */
  async syncAll(): Promise<number> {
    const results = await Promise.allSettled(
      this.activeConnections().map((c) => this.client.post<ConnectionDto>(this.path(`/connections/${c.id}/sync`))),
    );
    this.reloadConnections();
    this.store.reload();
    return results.filter((r) => r.status === 'rejected').length;
  }

  /* ───────── holdings ───────── */

  async createHolding(body: CreateHoldingBody): Promise<HoldingDto> {
    const h = await this.client.post<HoldingDto>(this.path('/holdings'), body);
    this.store.reload();
    return h;
  }

  async updateHolding(id: string, body: UpdateHoldingBody): Promise<HoldingDto> {
    const h = await this.client.patch<HoldingDto>(this.path(`/holdings/${id}`), body);
    this.store.reload();
    return h;
  }

  /** `DELETE` closes the holding: it leaves the portfolio, its history stays for taxes. */
  async closeHolding(id: string): Promise<void> {
    await this.client.delete(this.path(`/holdings/${id}`));
    this.store.reload();
  }

  async createTransaction(body: CreateTransactionBody): Promise<RecordedDto> {
    const recorded = await this.client.post<RecordedDto>(this.path('/transactions'), body);
    this.store.reload();
    return recorded;
  }

  /**
   * Cancels a recorded operation with the opposite entry dated today (`POST …/transactions/{id}/reverse`): nothing
   * is deleted, both stay in the history and stop counting. 409 when it was already reversed, is itself a reversal,
   * the position is closed or a sale would leave fewer units than zero.
   */
  async reverseTransaction(id: string, note?: string): Promise<RecordedDto> {
    const recorded = await this.client.post<RecordedDto>(this.path(`/transactions/${id}/reverse`), note ? { note } : {});
    this.store.reload();
    return recorded;
  }

  /** Every transaction of a holding, newest first (pages of 200). */
  async transactions(holdingId: string, accountId = this.accountId()): Promise<TransactionDto[]> {
    if (!accountId) return [];
    const out: TransactionDto[] = [];
    let before: string | undefined;
    for (let page = 0; page < 10; page++) {
      const res = await this.client.get<TransactionPageDto>(`/accounts/${accountId}/transactions`, {
        holding: holdingId,
        limit: 200,
        before,
      });
      out.push(...res.items);
      if (!res.nextCursor) break;
      before = res.nextCursor;
    }
    return out;
  }

  /** Catalogue instrument with exactly this ticker, if any. */
  async findByTicker(ticker: string): Promise<InstrumentDto | null> {
    const found = await this.client.get<InstrumentDto[]>('/instruments', { q: ticker, limit: 25 });
    return found.find((i) => i.ticker.toUpperCase() === ticker.toUpperCase()) ?? null;
  }

  /* ───────── imports ───────── */

  createImport(body: {
    fileName: string;
    source: 'csv' | 'screenshot_ai';
    platformId?: string;
    rows: ImportRowInput[];
  }): Promise<ImportDto> {
    return this.client.post<ImportDto>(this.path('/imports'), body);
  }

  /** Parses a bank or broker CSV export on the server into a pending import to review (3.7). */
  createCsvImport(body: CsvImportBody): Promise<ImportDto> {
    return this.client.post<ImportDto>(this.path('/imports/csv'), body);
  }

  /** Discards a pending import (nothing is recorded). */
  rejectImport(id: string): Promise<ImportDto> {
    return this.client.post<ImportDto>(this.path(`/imports/${id}/reject`));
  }

  async confirmImport(id: string, rows: { id: string; quantity?: number }[]): Promise<ImportDto> {
    const result = await this.client.post<ImportDto>(this.path(`/imports/${id}/confirm`), { rows });
    this.store.reload();
    this.reloadConnections();
    return result;
  }
}

function consentExpiry(): string {
  return new Date(Date.now() + PSD2_CONSENT_DAYS * 86_400_000).toISOString();
}
