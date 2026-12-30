import type { Affected, Category, Priority, Ticket, TicketType } from '@nexo/domain';

/**
 * O que fica registrado de cada resposta do agent. É a base da "visibilidade das decisões":
 * a interface só desenha o que está aqui, e o analista vê o mesmo registro no console.
 */

export const INTENTS = [
  'tirar_duvida',
  'consultar_chamado',
  'complementar_chamado',
  'abrir_chamado',
  'falar_com_analista',
  'fora_do_escopo',
  'conversa',
] as const;
export type Intent = (typeof INTENTS)[number];

export const INTENT_LABEL: Record<Intent, string> = {
  tirar_duvida: 'Tirar uma dúvida',
  consultar_chamado: 'Consultar um chamado',
  complementar_chamado: 'Complementar um chamado',
  abrir_chamado: 'Abrir um chamado',
  falar_com_analista: 'Falar com um analista',
  fora_do_escopo: 'Assunto fora de TI',
  conversa: 'Conversa',
};

/** O que o agent entendeu e por que escolheu o caminho, declarado por ele antes de agir. */
export interface Decision {
  understanding: string;
  intent: Intent;
  /** De 0 a 1. Abaixo do limite, a conversa vai para um analista. */
  confidence: number;
  reason: string;
}

/** Uma ação executada: aparece como "✓ consultou seus chamados" acima da resposta. */
export interface Step {
  id: string;
  tool: string;
  label: string;
  /** Entrada e saída resumidas, para o detalhe ser legível. */
  input: string;
  output: string;
  status: 'ok' | 'erro' | 'bloqueado';
  durationMs: number;
  /** Tentativas extras por indisponibilidade do sistema de chamados. */
  retries: number;
}

export interface TicketView extends Ticket {
  statusLabel: string;
  dueAt: string;
  overdue: boolean;
  slaText: string;
  daysWithoutUpdate: number;
}

export type DraftAction = 'criar' | 'atualizar' | 'reabrir';
export type DraftStatus = 'pendente' | 'confirmado' | 'cancelado';

/** Rascunho mostrado ao funcionário. Nada é gravado no sistema de chamados antes de ele confirmar. */
export interface Draft {
  id: string;
  conversationId: string;
  action: DraftAction;
  status: DraftStatus;
  /** Turno em que foi montado: a confirmação só vale em um turno posterior. */
  createdTurn: number;
  /** Só para atualizar ou reabrir. */
  ticketId: string | null;
  type: TicketType;
  title: string;
  description: string;
  category: Category;
  priority: Priority;
  priorityReason: string;
  affected: Affected;
  dueText: string;
  /** Texto que entra no chamado quando a ação é atualizar ou reabrir. */
  updateText: string | null;
  /** Preenchido depois da confirmação. */
  resultTicketId: string | null;
}

export type Attachment =
  | { kind: 'ticket_list'; tickets: TicketView[] }
  | { kind: 'ticket'; ticket: TicketView }
  | { kind: 'draft'; draft: Draft }
  | { kind: 'options'; question: string; options: string[] };

export const HANDOFF_REASONS = ['pedido', 'critico', 'vencido', 'inseguranca'] as const;
export type HandoffReason = (typeof HANDOFF_REASONS)[number];

export const HANDOFF_LABEL: Record<HandoffReason, string> = {
  pedido: 'O funcionário pediu um analista',
  critico: 'Caso crítico',
  vencido: 'Chamado com prazo vencido',
  inseguranca: 'O agent não teve segurança para decidir',
};

export interface Handoff {
  reason: HandoffReason;
  summary: string;
  ticketId: string | null;
  confidence: number | null;
  team: string;
}

/** Correção aplicada pelo código depois da resposta do modelo. */
export interface GuardNote {
  code: 'decisao_ausente' | 'baixa_confianca' | 'promessa_sem_acao' | 'resposta_vazia' | 'falha_do_modelo';
  message: string;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface TurnResult {
  text: string;
  decision: Decision | null;
  steps: Step[];
  attachments: Attachment[];
  handoff: Handoff | null;
  guards: GuardNote[];
  usage: Usage | null;
  model: string;
  durationMs: number;
}

/** Eventos emitidos durante o turno, para a interface mostrar a resposta em tempo real. */
export type TurnEvent =
  | { type: 'activity'; label: string }
  | { type: 'step'; step: Step }
  | { type: 'decision'; decision: Decision }
  | { type: 'delta'; text: string }
  /** O texto mostrado até aqui era de um passo intermediário e vai ser substituído. */
  | { type: 'text-reset' }
  | { type: 'final'; result: TurnResult };
