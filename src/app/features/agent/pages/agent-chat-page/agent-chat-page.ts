import { afterNextRender, ChangeDetectionStrategy, Component, DOCUMENT, inject, Injector, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { Chip } from '../../../../shared/ui/chip/chip';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { PromptField } from '../../../../shared/ui/prompt-field/prompt-field';
import { ScrollRow } from '../../../../shared/ui/scroll-row/scroll-row';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentAChatAnswer } from '../../components/agent-a-chat-answer/agent-a-chat-answer';
import { AgentApi } from '../../data/agent-api';
import type { ChatMessage } from '../../data/agent.models';
import { toChatMessage } from '../../data/agent-view';

/** Suggested questions under the thread (UI copy, not data). */
const SUGGESTIONS: readonly string[] = ['Sono troppo esposto?', 'Riassunto del mese', 'MacBook?'];

/**
 * 7.2 Agente · Chat — the latest conversation with rich answers, suggestions and composer. Questions go to
 * `/agent/threads/{id}/messages` with the active account; the agent only answers and proposes (D9).
 */
@Component({
  selector: 'mu-agent-chat-page',
  imports: [RouterLink, TopAppBar, Page, Icon, IconButton, ListIcon, Chip, ScrollRow, PromptField, AgentAChatAnswer],
  templateUrl: './agent-chat-page.html',
  styleUrl: './agent-chat-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentChatPage {
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly agent = inject(AgentApi);

  private threadId: string | null = null;

  protected readonly messages = signal<readonly ChatMessage[]>([]);
  protected readonly typing = signal(false);
  protected readonly draft = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly suggestions = SUGGESTIONS;

  constructor() {
    void this.load();
  }

  /** Reopen the most recent conversation. */
  private async load(): Promise<void> {
    try {
      const [latest] = await this.agent.threads();
      if (!latest) return;
      this.threadId = latest.id;
      const rows = await this.agent.messages(latest.id);
      this.messages.set(rows.map(toChatMessage));
      this.scrollToEnd('instant');
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  protected async send(text: string): Promise<void> {
    const question = text.trim();
    if (!question || this.typing()) return;
    const pendingId = `pending-${Date.now()}`;
    this.error.set(null);
    this.append({ id: pendingId, from: 'user', text: question });
    this.draft.set('');
    this.typing.set(true);
    try {
      this.threadId ??= (await this.agent.createThread()).id;
      const exchange = await this.agent.sendMessage(this.threadId, question);
      this.messages.update((list) => list.filter((m) => m.id !== pendingId));
      this.append(toChatMessage(exchange.message), toChatMessage(exchange.reply));
    } catch (err) {
      this.messages.update((list) => list.filter((m) => m.id !== pendingId));
      this.draft.set(question);
      this.error.set(errorMessage(err));
    } finally {
      this.typing.set(false);
    }
  }

  private append(...items: ChatMessage[]): void {
    this.messages.update((list) => [...list, ...items]);
    this.scrollToEnd('smooth');
  }

  private scrollToEnd(behavior: ScrollBehavior): void {
    afterNextRender(
      () => {
        const root = this.document.scrollingElement;
        root?.scrollTo({ top: root.scrollHeight, behavior });
      },
      { injector: this.injector },
    );
  }
}
