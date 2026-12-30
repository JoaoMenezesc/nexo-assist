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

/** O que se sabe até agora. `null` é o que o funcionário ainda não contou. */
export interface PriorityFacts {
  type: TicketType;
  affected: Affected | null;
  blocked: boolean | null;
  deadlineToday: boolean | null;
}

/**
 * Diz qual informação ainda precisa ser perguntada, ou `null` se já dá para classificar.
 * Só pede o que pode mudar a prioridade: com o trabalho de uma equipe parado, por exemplo,
 * é crítico com ou sem compromisso hoje, e a pergunta seria à toa.
 */
export function missingFact(facts: PriorityFacts): 'affected' | 'blocked' | 'deadlineToday' | null {
  const { affected } = facts;
  if (affected === null) return 'affected';
  const options = (value: boolean | null) => (value === null ? [true, false] : [value]);
  const outcomes = new Set(
    options(facts.blocked).flatMap((blocked) =>
      options(facts.deadlineToday).map((deadlineToday) => classifyPriority({ type: facts.type, affected, blocked, deadlineToday }).priority),
    ),
  );
  if (outcomes.size === 1) return null;
  return facts.blocked === null ? 'blocked' : 'deadlineToday';
}
