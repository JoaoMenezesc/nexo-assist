import type { Affected, Priority, TicketType } from './types.ts';

/**
 * Regra de prioridade do Anexo A: impacto (quantas pessoas) + urgência (compromisso em risco).
 * Fica em código, e não no prompt, para o mesmo relato sempre dar a mesma prioridade.
 */
export interface PriorityInput {
  type: TicketType;
  affected: Affected;
  /** O trabalho parou (true) ou só atrapalha e existe alternativa (false). */
  blocked: boolean;
  /** Há um compromisso no mesmo dia que depende disso. */
  deadlineToday: boolean;
}

export interface PriorityResult {
  priority: Priority;
  reason: string;
}

export function classifyPriority(input: PriorityInput): PriorityResult {
  const { type, affected, blocked, deadlineToday } = input;

  if (blocked && affected !== 'eu') {
    const who = affected === 'empresa' ? 'a empresa' : 'uma equipe';
    return { priority: 'Crítica', reason: `Algo parado para ${who}.` };
  }
  if (blocked) {
    return { priority: 'Alta', reason: 'Impede uma pessoa de trabalhar.' };
  }
  if (deadlineToday) {
    return { priority: 'Alta', reason: 'Há um compromisso no mesmo dia.' };
  }
  if (type === 'REQ') {
    return { priority: 'Baixa', reason: 'Pedido sem urgência.' };
  }
  return { priority: 'Média', reason: 'Atrapalha, mas há alternativa.' };
}
