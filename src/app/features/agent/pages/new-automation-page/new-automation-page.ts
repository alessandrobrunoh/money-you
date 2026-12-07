import { ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { ActionHint } from '../../../../shared/ui/action-hint/action-hint';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Chip } from '../../../../shared/ui/chip/chip';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { PromptField } from '../../../../shared/ui/prompt-field/prompt-field';
import { ScrollRow } from '../../../../shared/ui/scroll-row/scroll-row';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentBRuleBlock } from '../../components/agent-b-rule-block/agent-b-rule-block';
import { AgentApi, valueOr } from '../../data/agent-api';
import type { AutomationDraftDto, CreateAutomationDto } from '../../data/agent.dto';
import type { RuleBlock, RuleStep } from '../../data/agent.models';
import {
  DEFAULT_RULE,
  InstrumentLookup,
  isOffline,
  needsAccount,
  parseProblem,
  parseRuleStep,
  parseRuleText,
  ruleFromApi,
  ruleInstrumentIds,
  RuleSpec,
  toBlocks,
} from '../../data/automation-rule';

/** Sentences offered as chips on a new automation (A5: the field starts empty, the examples are one tap away). */
const EXAMPLES: readonly { label: string; text: string }[] = [
  {
    label: 'Notizie sui miei ETF',
    text: 'Se esce una notizia importante su un ETF che ho, leggila e dimmi in 3 righe se cambia qualcosa per il mio piano.',
  },
  { label: 'Calo di Bitcoin', text: 'Se Bitcoin scende del 5% in un giorno, avvisami.' },
  { label: 'Riassunto del lunedì', text: 'Ogni lunedì alle 8 mandami un riassunto della settimana.' },
  { label: 'Fuori target', text: 'Se una categoria esce dal target di oltre 3 punti, proponimi come ribilanciare.' },
];

const PERMISSIONS = 'Può leggere e scrivere note. Non può cambiare target o posizioni senza la tua approvazione.';

/**
 * A neutral QUANDO put before the words of an edited FA / AVVISA block: the parse endpoint wants a whole rule, and
 * only the edited block is taken from its answer.
 */
const STEP_CONTEXT = 'Ogni giorno alle 7:';

/** Automation name from the description: its first clause, at most 80 characters. */
function nameFrom(prompt: string, blocks: readonly RuleBlock[]): string {
  const clause = prompt.trim().split(/[,.;:\n]/)[0]?.trim() ?? '';
  const base = clause || blocks[0]?.title || 'Nuova automazione';
  const name = base.charAt(0).toLocaleUpperCase('it') + base.slice(1);
  return name.length > 80 ? `${name.slice(0, 79).trimEnd()}…` : name;
}

/**
 * 7.11 Nuova automazione: describe it in words (turned into a rule by `POST /agent/automations/parse`), review the
 * QUANDO / FA / AVVISA blocks, try or activate it. With `?id=` the same screen edits a saved automation (owner or
 * household admin) and offers "Elimina" in its menu.
 */
@Component({
  selector: 'mu-new-automation-page',
  imports: [
    TopAppBar,
    IconButton,
    Menu,
    Page,
    PromptField,
    ScrollRow,
    Chip,
    ActionHint,
    ListIcon,
    AgentBRuleBlock,
    Callout,
    BottomActions,
    Button,
    BottomSheet,
    TextField,
  ],
  templateUrl: './new-automation-page.html',
  styleUrl: './new-automation-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewAutomationPage {
  private readonly router = inject(Router);
  private readonly agent = inject(AgentApi);

  /** `?id=` query param (component input binding): the automation to edit. */
  readonly id = input<string>();

  private readonly automationRes = this.agent.automation(this.id);
  protected readonly saved = computed(() => valueOr(this.automationRes, null));
  protected readonly isEdit = computed(() => !!this.id());
  protected readonly loading = computed(() => this.isEdit() && this.automationRes.isLoading());
  private readonly loadError = computed(() => {
    const e = this.automationRes.error();
    return e ? errorMessage(e) : null;
  });
  /** Owner or household admin; anyone else only sees the automation. */
  protected readonly canManage = computed(() => {
    const a = this.saved();
    return !a || this.agent.isAdmin() || a.ownerPersonId === this.agent.personId();
  });

  protected readonly permissions = PERMISSIONS;
  protected readonly examples = EXAMPLES;
  protected readonly prompt = linkedSignal(() => (this.isEdit() ? (this.saved()?.prompt ?? '') : ''));
  /** The rule; `null` on a new automation until the description is read (nothing is proposed before). */
  private readonly spec = linkedSignal<RuleSpec | null>(() => {
    const a = this.saved();
    if (!a) return this.isEdit() ? DEFAULT_RULE : null;
    return ruleFromApi(a) || DEFAULT_RULE;
  });
  protected readonly hasRule = computed(() => this.spec() !== null);
  /** The name the server proposed (or the saved one); `null` derives it from the description. */
  private readonly name = linkedSignal<string | null>(() => this.saved()?.name ?? null);
  /** The account of the last server draft; a new automation is tied to it. */
  private readonly draftAccountId = signal<string | null>(null);
  private readonly names = signal<Record<string, string>>({});
  protected readonly rule = computed(() => {
    const spec = this.spec();
    return spec ? toBlocks(spec, this.names()) : [];
  });
  protected readonly parsing = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly headline = computed(() => {
    if (this.parsing()) return 'Sto capendo cosa vuoi…';
    if (this.loading()) return "Carico l'automazione…";
    const issue = this.problem() ?? this.loadError();
    if (issue) return issue;
    return this.hasRule() ? 'Capito, ecco la regola' : 'Scrivi cosa deve fare, poi premi invio: preparo la regola';
  });
  /** Why "Prova ora" / "Attiva" can't be pressed yet, when the person can fix it. */
  protected readonly saveReason = computed(() =>
    !this.hasRule() && !this.parsing() && !this.isEdit() ? 'Prima descrivi l’automazione e premi invio' : null,
  );
  protected readonly headlineIsError = computed(() => !this.parsing() && !this.loading() && !!(this.problem() ?? this.loadError()));
  protected readonly blocked = computed(
    () =>
      this.parsing() ||
      this.saving() ||
      this.loading() ||
      !this.canManage() ||
      (this.isEdit() && !this.saved()) ||
      !this.hasRule(),
  );

  /**
   * The automation being written: the edited one, or the one "Prova ora" saved (switched off until "Attiva"), so
   * later saves update it instead of duplicating.
   */
  private readonly savedId = linkedSignal<string | null>(() => this.id() ?? null);

  /** Block being edited in the sheet. */
  protected readonly editing = signal<RuleStep | null>(null);
  protected readonly editOpen = signal(false);
  protected readonly draftTitle = signal('');
  protected readonly draftDetail = signal('');
  protected readonly editError = signal<string | null>(null);
  protected readonly editBusy = signal(false);
  protected readonly editingBlock = computed(() => this.rule().find((b) => b.step === this.editing()));

  protected readonly menuItems: MenuItem[] = [{ value: 'delete', label: 'Elimina', icon: 'delete', danger: true }];
  protected readonly confirmOpen = signal(false);
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal<string | null>(null);

  /** Instrument ids whose name was already asked for. */
  private readonly requestedNames = new Set<string>();

  /** Offline fallback only: finds an instrument for a word of the text in the catalog. */
  private readonly lookup: InstrumentLookup = async (word) => {
    const hits = await this.agent.searchInstruments(word);
    const w = word.toLowerCase();
    const hit =
      hits.find((h) => h.ticker?.toLowerCase() === w || h.name.toLowerCase() === w) ??
      hits.find((h) => h.name.toLowerCase().split(/\s+/).includes(w));
    return hit ? { id: hit.id, name: hit.name } : null;
  };

  constructor() {
    // The QUANDO block shows instrument names; drafts and saved rules only carry ids.
    effect(() => {
      const spec = this.spec();
      if (!spec) return;
      const missing = ruleInstrumentIds(spec).filter((id) => !this.requestedNames.has(id));
      if (missing.length) untracked(() => void this.loadNames(missing));
    });
  }

  private async loadNames(ids: readonly string[]): Promise<void> {
    ids.forEach((id) => this.requestedNames.add(id));
    const hits = await Promise.all(ids.map((id) => this.agent.instrument(id).catch(() => null)));
    const found = Object.fromEntries(hits.filter((h) => h !== null).map((h) => [h.id, h.name]));
    this.names.update((n) => ({ ...found, ...n }));
  }

  /** The account a draft is about: the edited automation's, else the active one (the server falls back to a default). */
  private parseAccountId(): string | null {
    return this.isEdit() ? (this.saved()?.accountId ?? null) : this.agent.agentAccountId();
  }

  /** The server's draft, or `null` when the request could not reach the server (other errors are thrown). */
  private async remoteDraft(text: string): Promise<AutomationDraftDto | null> {
    try {
      return await this.agent.parseAutomation(text, this.parseAccountId());
    } catch (err) {
      if (isOffline(err)) return null;
      throw err;
    }
  }

  protected async parse(text: string): Promise<void> {
    const description = text.trim();
    if (!description || this.parsing() || this.loading()) return;
    this.parsing.set(true);
    this.problem.set(null);
    try {
      const draft = await this.remoteDraft(description);
      const fromApi = draft && ruleFromApi(draft);
      if (draft && fromApi) {
        this.spec.set(fromApi);
        this.name.set(draft.name);
        this.draftAccountId.set(draft.accountId);
      } else {
        // OFFLINE FALLBACK: the server could not be reached; the keyword parser understands the common sentences.
        const parsed = await parseRuleText(description, this.lookup);
        this.names.update((n) => ({ ...n, ...parsed.names }));
        this.spec.set(parsed.rule);
        this.name.set(null);
      }
    } catch (err) {
      this.problem.set(parseProblem(err));
    } finally {
      this.parsing.set(false);
    }
  }

  /** An example chip: fill the description and read it at once. */
  protected useExample(text: string): void {
    this.prompt.set(text);
    void this.parse(text);
  }

  protected startEdit(block: RuleBlock): void {
    this.editing.set(block.step);
    this.draftTitle.set(block.title);
    this.draftDetail.set(block.detail);
    this.editError.set(null);
    this.editOpen.set(true);
  }

  /** Re-read the edited block from its words (server first), so the rule stays one the server accepts. */
  protected async saveEdit(): Promise<void> {
    const step = this.editing();
    const title = this.draftTitle().trim();
    if (!step || !title || this.editBusy()) return;
    const words = `${title} ${this.draftDetail().trim()}`.trim();
    const spec = this.spec();
    if (!spec) return;
    this.editBusy.set(true);
    this.editError.set(null);
    try {
      const draft = await this.remoteDraft(step === 'when' ? words : `${STEP_CONTEXT} ${words}`);
      const fromApi = draft && ruleFromApi(draft);
      if (fromApi) {
        if (step === 'when') this.spec.set({ ...spec, trigger: fromApi.trigger });
        else if (step === 'do') this.spec.set({ ...spec, action: fromApi.action });
        else this.spec.set({ ...spec, notify: fromApi.notify });
      } else {
        // OFFLINE FALLBACK (see `parse`).
        const parsed = await parseRuleStep(step, words, spec, this.lookup);
        this.names.update((n) => ({ ...n, ...parsed.names }));
        this.spec.set(parsed.rule);
      }
      this.editOpen.set(false);
    } catch (err) {
      this.editError.set(parseProblem(err));
    } finally {
      this.editBusy.set(false);
    }
  }

  /** "Prova ora": save the rule (a new one switched off), run it once and open the run. */
  protected async tryNow(): Promise<void> {
    await this.save(this.isEdit() ? undefined : false, async (id) => {
      const run = await this.agent.runAutomation(id);
      await this.router.navigate(['/agent/runs', run.id]);
    });
  }

  /** "Attiva" (new automation, switched on) or "Salva" (edited automation, on/off state unchanged). */
  protected async activate(): Promise<void> {
    await this.save(this.isEdit() ? undefined : true, async () => {
      await this.router.navigateByUrl('/agent');
    });
  }

  private async save(enabled: boolean | undefined, then: (id: string) => Promise<void>): Promise<void> {
    const spec = this.spec();
    if (this.blocked() || !spec) return;
    const existing = this.savedId();
    const accountId = this.draftAccountId() ?? this.agent.agentAccountId();
    if (!existing && needsAccount(spec) && !accountId) {
      this.problem.set("Questa regola lavora su un conto: scegli un conto su cui puoi usare l'agente.");
      return;
    }
    const name = this.name() ?? nameFrom(this.prompt(), this.rule());
    const prompt = this.prompt().trim();
    this.saving.set(true);
    this.problem.set(null);
    try {
      let id: string;
      if (existing) {
        id = existing;
        // The account of a saved automation cannot change.
        await this.agent.updateAutomation(id, {
          name,
          prompt,
          trigger: spec.trigger,
          action: spec.action,
          notify: spec.notify,
          ...(enabled === undefined ? {} : { enabled }),
        });
      } else {
        const body: CreateAutomationDto = {
          accountId,
          name,
          prompt,
          trigger: spec.trigger,
          action: spec.action,
          notify: spec.notify,
          enabled: enabled ?? true,
        };
        id = (await this.agent.createAutomation(body)).id;
        this.savedId.set(id);
      }
      await then(id);
    } catch (err) {
      this.problem.set(parseProblem(err));
    } finally {
      this.saving.set(false);
    }
  }

  // ---------- delete (edit mode) ----------

  protected onMenu(value: string): void {
    if (value === 'delete') {
      this.deleteError.set(null);
      this.confirmOpen.set(true);
    }
  }

  protected async remove(): Promise<void> {
    const id = this.id();
    if (!id || this.deleting()) return;
    this.deleting.set(true);
    this.deleteError.set(null);
    try {
      await this.agent.deleteAutomation(id);
      this.confirmOpen.set(false);
      await this.router.navigateByUrl('/agent', { replaceUrl: true });
    } catch (err) {
      this.deleteError.set(errorMessage(err));
    } finally {
      this.deleting.set(false);
    }
  }
}
