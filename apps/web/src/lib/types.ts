/** Tipos que a interface recebe das rotas. Só tipos: nada daqui entra no pacote do navegador. */
export type { Attachment, Decision, Draft, GuardNote, Handoff, Step, TicketView, TurnEvent } from '@nexo/agent';
export type { Conversation, ConversationStatus, Message, Trace } from '@/server/store.ts';
export type { SessionUser } from '@/server/auth.ts';

import type { Conversation, Message } from '@/server/store.ts';

export interface ConversationPayload {
  conversation: Conversation;
  messages: Message[];
  limit: number;
  modelKeyMissing: boolean;
}

export interface ConversationSummary extends Conversation {
  preview: string;
  lastAt: string;
}
