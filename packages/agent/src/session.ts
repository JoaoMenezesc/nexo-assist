import type { Employee } from '@nexo/domain';
import type { ActorTickets } from './gateway.ts';
import type { Article } from './kb.ts';
import type { Attachment, Decision, Draft, Handoff, Step } from './trace.ts';

export interface DraftStore {
  save(draft: Draft): Promise<void>;
  get(id: string): Promise<Draft | null>;
  pendingFor(conversationId: string): Promise<Draft | null>;
  /** Troca pendente por confirmado de forma atômica. Devolve false se outro pedido chegou antes. */
  claim(id: string): Promise<boolean>;
  /** Desfaz o claim quando a gravação no sistema de chamados falha. */
  release(id: string): Promise<void>;
  complete(id: string, ticketId: string): Promise<void>;
  cancel(id: string): Promise<void>;
}

/** Marca a conversa como aguardando atendente. Implementado por quem guarda as conversas. */
export interface HandoffPort {
  transfer(conversationId: string, handoff: Handoff): Promise<void>;
}

/**
 * Tudo o que um turno precisa e tudo o que ele produz. As ferramentas são criadas em volta
 * deste objeto, então a identidade do funcionário vem da sessão logada e nunca de um
 * argumento escolhido pelo modelo.
 */
export interface TurnSession {
  employee: Employee;
  conversationId: string;
  /** Número do turno do funcionário nesta conversa, começando em 1. */
  turn: number;
  userText: string;
  now: Date;
  tickets: ActorTickets;
  articles: Article[];
  drafts: DraftStore;
  handoff: HandoffPort;
  newId: () => string;
  /** Número curto do rascunho, único no banco de quem guarda as conversas. */
  newDraftId: () => string;

  // Produzido durante o turno.
  steps: Step[];
  attachments: Attachment[];
  decision: Decision | null;
  effects: {
    handoff: Handoff | null;
    createdTicketId: string | null;
    updatedTicketId: string | null;
    draftId: string | null;
  };
  /** Contador de novas tentativas da ferramenta em execução. */
  retries: number;
}
