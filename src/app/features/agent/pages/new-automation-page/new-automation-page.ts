import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { PromptField } from '../../../../shared/ui/prompt-field/prompt-field';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentBRuleBlock } from '../../components/agent-b-rule-block/agent-b-rule-block';
import { AgentApi } from '../../data/agent-api';
import type { CreateAutomationDto } from '../../data/agent.dto';
import type { RuleBlock, RuleStep } from '../../data/agent.models';
import {
  DEFAULT_RULE,
  InstrumentLookup,
  needsAccount,
  parseRuleStep,
  parseRuleText,
  ruleFromApi,
  RuleSpec,
  toBlocks,
} from '../../data/automation-rule';

const PROMPT =
  'Se esce una notizia importante su un ETF che ho, leggila e dimmi in 3 righe se cambia qualcosa per il mio piano.';

const PERMISSIONS = 'Può leggere e scrivere note. Non può cambiare target o posizioni senza la tua approvazione.';

/** Automation name from the description: its first clause, at most 80 characters. */
function nameFrom(prompt: string, blocks: readonly RuleBlock[]): string {
  const clause = prompt.trim().split(/[,.;:\n]/)[0]?.trim() ?? '';
  const base = clause || blocks[0]?.title || 'Nuova automazione';
  const name = base.charAt(0).toLocaleUpperCase('it') + base.slice(1);
  return name.length > 80 ? `${name.slice(0, 79).trimEnd()}…` : name;
}

/** 7.11 Nuova automazione: describe it in words, review the parsed rule, try or activate it. */
@Component({
  selector: 'mu-new-automation-page',
  imports: [TopAppBar, Page, PromptField, ListIcon, AgentBRuleBlock, Callout, BottomActions, Button, BottomSheet, TextField],
  templateUrl: './new-automation-page.html',
  styleUrl: './new-automation-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewAutomationPage {
  private readonly router = inject(Router);
  private readonly agent = inject(AgentApi);

  protected readonly permissions = PERMISSIONS;
  protected readonly prompt = signal(PROMPT);
  private readonly spec = signal<RuleSpec>(DEFAULT_RULE);
  private readonly names = signal<Record<string, string>>({});
  protected readonly rule = computed(() => toBlocks(this.spec(), this.names()));
  protected readonly parsing = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly saving = signal(false);

  /** Automation saved by "Prova ora" (switched off until "Attiva"): later saves update it instead of duplicating. */
  private createdId: string | null = null;

  /** Block being edited in the sheet. */
  protected readonly editing = signal<RuleStep | null>(null);
  protected readonly editOpen = signal(false);
  protected readonly draftTitle = signal('');
  protected readonly draftDetail = signal('');
  protected readonly editError = signal<string | null>(null);
  protected readonly editingBlock = computed(() => this.rule().find((b) => b.step === this.editing()));

  private readonly lookup: InstrumentLookup = async (word) => {
    const hits = await this.agent.searchInstruments(word);
    const w = word.toLowerCase();
    const hit =
      hits.find((h) => h.ticker?.toLowerCase() === w || h.name.toLowerCase() === w) ??
      hits.find((h) => h.name.toLowerCase().split(/\s+/).includes(w));
    return hit ? { id: hit.id, name: hit.name } : null;
  };

  protected async parse(text: string): Promise<void> {
    const description = text.trim();
    if (!description || this.parsing()) return;
    this.parsing.set(true);
    this.problem.set(null);
    try {
      const fromApi = await this.agent
        .parseAutomation(description)
        .then(ruleFromApi)
        .catch(() => null);
      if (fromApi) {
        this.spec.set(fromApi);
      } else {
        // LOCAL FALLBACK while POST /agent/automations/parse is missing.
        const parsed = await parseRuleText(description, this.lookup);
        this.names.update((n) => ({ ...n, ...parsed.names }));
        this.spec.set(parsed.rule);
      }
    } catch (err) {
      this.problem.set(err instanceof ApiError ? errorMessage(err) : (err as Error).message);
    } finally {
      this.parsing.set(false);
    }
  }

  protected startEdit(block: RuleBlock): void {
    this.editing.set(block.step);
    this.draftTitle.set(block.title);
    this.draftDetail.set(block.detail);
    this.editError.set(null);
    this.editOpen.set(true);
  }

  /** Re-read the edited block from its words, so the rule stays one the server accepts. */
  protected async saveEdit(): Promise<void> {
    const step = this.editing();
    const title = this.draftTitle().trim();
    if (!step || !title) return;
    try {
      const parsed = await parseRuleStep(step, `${title} ${this.draftDetail().trim()}`, this.spec(), this.lookup);
      this.names.update((n) => ({ ...n, ...parsed.names }));
      this.spec.set(parsed.rule);
      this.editOpen.set(false);
    } catch (err) {
      this.editError.set(err instanceof ApiError ? errorMessage(err) : (err as Error).message);
    }
  }

  /** "Prova ora": save the rule switched off, run it once and open the run. */
  protected async tryNow(): Promise<void> {
    await this.save(false, async (id) => {
      const run = await this.agent.runAutomation(id);
      await this.router.navigate(['/agent/runs', run.id]);
    });
  }

  protected async activate(): Promise<void> {
    await this.save(true, async () => {
      await this.router.navigateByUrl('/agent');
    });
  }

  private async save(enabled: boolean, then: (id: string) => Promise<void>): Promise<void> {
    if (this.saving() || this.parsing()) return;
    const spec = this.spec();
    const accountId = this.agent.agentAccountId();
    if (needsAccount(spec) && !accountId) {
      this.problem.set("Questa regola lavora su un conto: scegli un conto su cui puoi usare l'agente.");
      return;
    }
    const body: CreateAutomationDto = {
      accountId,
      name: nameFrom(this.prompt(), this.rule()),
      prompt: this.prompt().trim(),
      trigger: spec.trigger,
      action: spec.action,
      notify: spec.notify,
      enabled,
    };
    this.saving.set(true);
    this.problem.set(null);
    try {
      let id: string;
      if (this.createdId) {
        id = this.createdId;
        const { name, prompt, trigger, action, notify } = body;
        await this.agent.updateAutomation(id, { name, prompt, trigger, action, notify, enabled });
      } else {
        id = (await this.agent.createAutomation(body)).id;
        this.createdId = id;
      }
      await then(id);
    } catch (err) {
      this.problem.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }
}
