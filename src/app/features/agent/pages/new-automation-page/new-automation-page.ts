import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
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
import {
  AUTOMATION_PERMISSIONS,
  AUTOMATION_PROMPT,
  DEFAULT_RULE,
  parseAutomation,
  RuleBlock,
  RuleStep,
} from '../../data/agent-b-automation.mock';

/** 7.11 Nuova automazione: describe it in words, review the parsed rule, try or activate it. */
@Component({
  selector: 'mu-new-automation-page',
  imports: [
    RouterLink,
    TopAppBar,
    Page,
    PromptField,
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

  protected readonly permissions = AUTOMATION_PERMISSIONS;
  protected readonly prompt = signal(AUTOMATION_PROMPT);
  protected readonly rule = signal<readonly RuleBlock[]>(DEFAULT_RULE);
  protected readonly parsing = signal(false);

  /** Block being edited in the sheet. */
  protected readonly editing = signal<RuleStep | null>(null);
  protected readonly editOpen = signal(false);
  protected readonly draftTitle = signal('');
  protected readonly draftDetail = signal('');
  protected readonly editingBlock = computed(() => this.rule().find((b) => b.step === this.editing()));

  protected parse(text: string): void {
    this.parsing.set(true);
    setTimeout(() => {
      this.rule.set(parseAutomation(text));
      this.parsing.set(false);
    }, 600);
  }

  protected startEdit(block: RuleBlock): void {
    this.editing.set(block.step);
    this.draftTitle.set(block.title);
    this.draftDetail.set(block.detail);
    this.editOpen.set(true);
  }

  protected saveEdit(): void {
    const step = this.editing();
    const title = this.draftTitle().trim();
    if (step && title) {
      this.rule.update((r) => r.map((b) => (b.step === step ? { ...b, title, detail: this.draftDetail().trim() } : b)));
    }
    this.editOpen.set(false);
  }

  protected activate(): void {
    void this.router.navigateByUrl('/agent');
  }
}
