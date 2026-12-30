import { randomUUID } from 'node:crypto';
import type { Employee } from '@nexo/domain';
import {
  ARTICLES,
  DraftNotPendingError,
  HANDOFF_LABEL,
  TicketsUnavailableError,
  confirmClickNote,
  describeForModel,
  executeDraft,
  runTurn,
  toTicketView,
} from '@nexo/agent';
import type { Handoff, HandoffPort, HistoryMessage, TicketsGateway, TurnEvent, TurnSession } from '@nexo/agent';
import type { MastraModelConfig } from '@mastra/core/llm';
import type { SessionUser } from './auth.ts';
import type { Conversation, Message, Store, Trace } from './store.ts';

/** Erros que a rota traduz em resposta HTTP com mensagem para a pessoa. */
export class ChatError extends Error {
  constructor(
    readonly code: 'limite' | 'encerrada' | 'invalida' | 'ocupada' | 'proibido' | 'indisponivel',
    message: string,
  ) {
    super(message);
  }
}

export interface ChatConfig {
  model: MastraModelConfig;
  modelName: string;
  minConfidence: number;
  messageLimit: number;
  maxMessageLength: number;
  historySize: number;
}

export interface ChatDeps {
  store: Store;
  gateway: TicketsGateway;
  config: ChatConfig;
}

const AGENT_NAME = 'Nexo Assist';

/** Um turno por conversa de cada vez: duas abas não disparam dois agents sobre o mesmo estado. */
const busy = new Set<string>();

function handoffPort(store: Store): HandoffPort {
  return {
    async transfer(conversationId: string, handoff: Handoff) {
      // Um analista pode ter assumido enquanto o agent pensava: não tira a conversa dele.
      if (store.getConversation(conversationId)?.status !== 'agent') return;
      store.setStatus(conversationId, 'waiting', null, handoff);
      store.addMessage({ conversationId, role: 'system', author: 'sistema', text: `Transferida para ${handoff.team} · ${HANDOFF_LABEL[handoff.reason]}` });
    },
  };
}

function asEmployee(user: SessionUser): Employee {
  return { id: user.id, name: user.name, email: user.email, department: user.department, role: user.role, team: user.team };
}

/** Histórico em texto para o modelo: só as últimas mensagens, para o custo por conversa não crescer sem teto. */
function historyFor(messages: Message[], size: number): HistoryMessage[] {
  const history: HistoryMessage[] = [];
  for (const message of messages.slice(-size)) {
    if (message.role === 'user') history.push({ role: 'user', content: message.text });
    else if (message.role === 'agent') {
      if (message.trace?.confirmedDraftId) history.push({ role: 'user', content: confirmClickNote(message.trace.confirmedDraftId) });
      history.push({ role: 'assistant', content: describeForModel(message.text, message.attachments, null, message.trace?.steps) });
    } else if (message.role === 'analyst') history.push({ role: 'assistant', content: `[O analista ${message.author} respondeu ao funcionário: ${message.text}]` });
    else history.push({ role: 'assistant', content: `[${message.text}]` });
  }
  // A API exige que a conversa comece por uma mensagem do usuário.
  while (history[0] && history[0].role !== 'user') history.shift();
  return history;
}

function traceOf(result: { decision: Trace['decision']; steps: Trace['steps']; guards: Trace['guards']; usage: Trace['usage']; model: string; durationMs: number }): Trace {
  return { decision: result.decision, steps: result.steps, guards: result.guards, usage: result.usage, model: result.model, durationMs: result.durationMs };
}

export function getOrCreateConversation(store: Store, user: SessionUser): Conversation {
  return store.activeConversationFor(user.id) ?? store.createConversation(user);
}

export interface SendResult {
  userMessage: Message;
  /** null quando a conversa está com um analista: o agent fica em silêncio. */
  agentMessage: Message | null;
  conversation: Conversation;
}

export async function sendEmployeeMessage(
  deps: ChatDeps,
  user: SessionUser,
  conversationId: string,
  rawText: string,
  onEvent?: (event: TurnEvent | { type: 'user'; message: Message }) => void,
): Promise<SendResult> {
  const { store, config } = deps;
  const text = rawText.trim();
  if (text.length === 0) throw new ChatError('invalida', 'Escreva uma mensagem.');
  if (text.length > config.maxMessageLength) throw new ChatError('invalida', `A mensagem passa de ${config.maxMessageLength} caracteres.`);

  const conversation = store.getConversation(conversationId);
  if (!conversation || conversation.employeeId !== user.id) throw new ChatError('proibido', 'Conversa não encontrada.');
  if (conversation.status === 'closed') throw new ChatError('encerrada', 'Esta conversa foi encerrada. Comece uma nova.');
  if (busy.has(conversationId)) throw new ChatError('ocupada', 'Ainda estou respondendo a mensagem anterior.');

  busy.add(conversationId);
  try {
    if (!store.countUserMessage(conversationId, config.messageLimit)) {
      throw new ChatError('limite', `Esta sessão chegou ao limite de ${config.messageLimit} mensagens. Comece uma nova conversa para continuar.`);
    }
    const previous = store.listMessages(conversationId);
    const userMessage = store.addMessage({ conversationId, role: 'user', author: user.name, text });
    onEvent?.({ type: 'user', message: userMessage });

    // Com analista (ou esperando um), o agent não responde. A mensagem fica para o analista.
    if (conversation.status !== 'agent') {
      return { userMessage, agentMessage: null, conversation: store.getConversation(conversationId) as Conversation };
    }

    const session: TurnSession = {
      employee: asEmployee(user),
      conversationId,
      turn: conversation.userMessages + 1,
      userText: text,
      now: new Date(),
      tickets: deps.gateway.forActor({ id: user.id, role: 'employee' }, () => { session.retries += 1; }),
      articles: ARTICLES,
      drafts: store,
      handoff: handoffPort(store),
      newId: () => randomUUID().slice(0, 8),
      newDraftId: () => store.newDraftId(),
      steps: [],
      attachments: [],
      decision: null,
      effects: { handoff: null, createdTicketId: null, updatedTicketId: null, draftId: null },
      retries: 0,
    };

    const result = await runTurn({
      session,
      history: historyFor(previous, config.historySize),
      model: config.model,
      modelName: config.modelName,
      guards: { minConfidence: config.minConfidence },
      onEvent,
    });

    // Se um analista assumiu durante o turno, a resposta do agent é descartada: quem fala agora é ele.
    const after = store.getConversation(conversationId) as Conversation;
    if (after.status === 'analyst' || after.status === 'closed') {
      if (session.effects.draftId) await store.cancel(session.effects.draftId);
      return { userMessage, agentMessage: null, conversation: after };
    }

    const agentMessage = store.addMessage({ conversationId, role: 'agent', author: AGENT_NAME, text: result.text, attachments: result.attachments, trace: traceOf(result) });
    return { userMessage, agentMessage, conversation: store.getConversation(conversationId) as Conversation };
  } finally {
    busy.delete(conversationId);
  }
}

/**
 * Botão Confirmar. A gravação é feita aqui, em código, sem passar pelo modelo: a decisão
 * já foi tomada pelo funcionário e não há nada para o modelo interpretar.
 */
export async function confirmDraft(deps: ChatDeps, user: SessionUser, draftId: string): Promise<Message> {
  const { store } = deps;
  const draft = await store.get(draftId);
  const conversation = draft ? store.getConversation(draft.conversationId) : null;
  if (!draft || !conversation || conversation.employeeId !== user.id) throw new ChatError('proibido', 'Rascunho não encontrado.');
  if (conversation.status !== 'agent') throw new ChatError('invalida', 'A conversa está com um analista. Peça a ele para seguir com o chamado.');

  const started = Date.now();
  let retries = 0;
  const tickets = deps.gateway.forActor({ id: user.id, role: 'employee' }, () => { retries += 1; });
  try {
    const result = await executeDraft({ conversationId: conversation.id, tickets, drafts: store, handoff: handoffPort(store) }, draft);
    const trace: Trace = {
      decision: {
        understanding: `${user.name} confirmou o rascunho ${draft.id} pelo botão.`,
        intent: draft.action === 'criar' ? 'abrir_chamado' : 'complementar_chamado',
        confidence: 1,
        reason: 'Confirmação explícita. A gravação foi feita pelo código, sem interpretação do modelo.',
      },
      steps: [{
        id: randomUUID().slice(0, 8), tool: 'executar_rascunho', label: 'gravou no sistema de chamados',
        input: JSON.stringify({ rascunho: draft.id, acao: draft.action }), output: JSON.stringify({ chamado: result.ticket.id, prioridade: result.ticket.priority }),
        status: 'ok', durationMs: Date.now() - started, retries,
      }],
      guards: [],
      usage: null,
      model: 'sem modelo (ação do botão)',
      confirmedDraftId: draft.id,
      durationMs: Date.now() - started,
    };
    return store.addMessage({
      conversationId: conversation.id, role: 'agent', author: AGENT_NAME, text: result.text,
      attachments: [{ kind: 'ticket', ticket: toTicketView(result.ticket, new Date()) }], trace,
    });
  } catch (error) {
    if (error instanceof DraftNotPendingError) throw new ChatError('invalida', 'Este rascunho já foi confirmado ou cancelado.');
    if (error instanceof TicketsUnavailableError) throw new ChatError('indisponivel', 'O sistema de chamados não respondeu. O rascunho continua aqui: tente confirmar de novo em instantes.');
    throw error;
  }
}

export async function cancelDraft(deps: ChatDeps, user: SessionUser, draftId: string): Promise<Message> {
  const { store } = deps;
  const draft = await store.get(draftId);
  const conversation = draft ? store.getConversation(draft.conversationId) : null;
  if (!draft || !conversation || conversation.employeeId !== user.id) throw new ChatError('proibido', 'Rascunho não encontrado.');
  if (draft.status !== 'pendente') throw new ChatError('invalida', 'Este rascunho já foi confirmado ou cancelado.');
  await store.cancel(draft.id);
  return store.addMessage({ conversationId: conversation.id, role: 'agent', author: AGENT_NAME, text: 'Rascunho cancelado. Nada foi gravado no sistema de chamados.' });
}

/** Encerra a conversa atual do funcionário e abre outra (usado quando o limite de mensagens acaba). */
export function startNewConversation(store: Store, user: SessionUser): Conversation {
  const current = store.activeConversationFor(user.id);
  if (current) {
    if (current.status !== 'agent') throw new ChatError('invalida', 'Você está em atendimento com um analista. Aguarde ele encerrar.');
    store.addMessage({ conversationId: current.id, role: 'system', author: 'sistema', text: 'Conversa encerrada pelo funcionário' });
    store.setStatus(current.id, 'closed', null);
  }
  return store.createConversation(user);
}

// Ações do analista

function conversationForAnalyst(store: Store, analyst: SessionUser, id: string): Conversation {
  if (analyst.role !== 'analyst') throw new ChatError('proibido', 'Só analistas usam o console.');
  const conversation = store.getConversation(id);
  if (!conversation) throw new ChatError('proibido', 'Conversa não encontrada.');
  return conversation;
}

export function takeConversation(store: Store, analyst: SessionUser, id: string): Conversation {
  const conversation = conversationForAnalyst(store, analyst, id);
  if (conversation.status === 'closed') throw new ChatError('encerrada', 'A conversa já foi encerrada.');
  if (conversation.status === 'analyst' && conversation.analystId !== analyst.id) {
    throw new ChatError('invalida', `${conversation.analystName} já está atendendo.`);
  }
  store.setStatus(id, 'analyst', { id: analyst.id, name: analyst.name });
  store.addMessage({ conversationId: id, role: 'system', author: 'sistema', text: `${analyst.name} assumiu · agent pausado` });
  return store.getConversation(id) as Conversation;
}

function ownConversation(store: Store, analyst: SessionUser, id: string): Conversation {
  const conversation = conversationForAnalyst(store, analyst, id);
  if (conversation.status !== 'analyst' || conversation.analystId !== analyst.id) {
    throw new ChatError('invalida', 'Assuma o atendimento antes.');
  }
  return conversation;
}

export function analystMessage(store: Store, analyst: SessionUser, id: string, rawText: string): Message {
  ownConversation(store, analyst, id);
  const text = rawText.trim();
  if (text.length === 0 || text.length > 2000) throw new ChatError('invalida', 'Mensagem vazia ou longa demais.');
  return store.addMessage({ conversationId: id, role: 'analyst', author: `${analyst.name} · ${analyst.team ?? 'Suporte'}`, text });
}

/** Devolve a conversa: o agent volta a responder a partir da próxima mensagem do funcionário. */
export function returnToAgent(store: Store, analyst: SessionUser, id: string): Conversation {
  const conversation = conversationForAnalyst(store, analyst, id);
  if (conversation.status === 'closed' || conversation.status === 'agent') throw new ChatError('invalida', 'A conversa não está com analista.');
  if (conversation.status === 'analyst' && conversation.analystId !== analyst.id) throw new ChatError('invalida', `${conversation.analystName} está atendendo.`);
  store.setStatus(id, 'agent', null, null);
  store.addMessage({ conversationId: id, role: 'system', author: 'sistema', text: `${analyst.name} devolveu a conversa ao agent` });
  return store.getConversation(id) as Conversation;
}

export function closeConversation(store: Store, analyst: SessionUser, id: string): Conversation {
  ownConversation(store, analyst, id);
  store.addMessage({ conversationId: id, role: 'system', author: 'sistema', text: `Atendimento encerrado por ${analyst.name}` });
  store.setStatus(id, 'closed', { id: analyst.id, name: analyst.name });
  return store.getConversation(id) as Conversation;
}
