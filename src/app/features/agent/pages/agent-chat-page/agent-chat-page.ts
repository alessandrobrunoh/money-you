import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  DOCUMENT,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Chip } from '../../../../shared/ui/chip/chip';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { PromptField } from '../../../../shared/ui/prompt-field/prompt-field';
import { ScrollRow } from '../../../../shared/ui/scroll-row/scroll-row';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentAChatAnswer } from '../../components/agent-a-chat-answer/agent-a-chat-answer';
import {
  AGENT_A_CHAT_REPLIES,
  AGENT_A_CHAT_SUGGESTIONS,
  AGENT_A_CHAT_THREAD,
  ChatMessage,
} from '../../data/agent-a-chat.mock';

/** Delay of the mocked agent reply ("typing…"). */
const TYPING_MS = 1400;

/** 7.2 Agente · Chat — conversation with rich answers, suggestions and composer. */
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
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly messages = signal<readonly ChatMessage[]>(AGENT_A_CHAT_THREAD);
  protected readonly typing = signal(false);
  protected readonly draft = signal('');
  protected readonly suggestions = AGENT_A_CHAT_SUGGESTIONS;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected send(text: string): void {
    const question = text.trim();
    if (!question || this.typing()) return;
    this.append({ id: this.nextId(), from: 'user', text: question });
    this.draft.set('');
    this.typing.set(true);
    this.timer = setTimeout(() => {
      const reply = AGENT_A_CHAT_REPLIES.find((r) => r.match.test(question)) ?? AGENT_A_CHAT_REPLIES.at(-1)!;
      this.typing.set(false);
      this.append({ id: this.nextId(), from: 'agent', answer: reply.answer });
    }, TYPING_MS);
  }

  private nextId(): number {
    return (this.messages().at(-1)?.id ?? 0) + 1;
  }

  private append(message: ChatMessage): void {
    this.messages.update((list) => [...list, message]);
    afterNextRender(
      () => {
        const root = this.document.scrollingElement;
        root?.scrollTo({ top: root.scrollHeight, behavior: 'smooth' });
      },
      { injector: this.injector },
    );
  }
}
