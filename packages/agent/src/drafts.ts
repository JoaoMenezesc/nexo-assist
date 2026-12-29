import type { Ticket } from '@nexo/domain';
import type { ActorTickets } from './gateway.ts';
import type { DraftStore, HandoffPort } from './session.ts';
import type { Draft, Handoff } from './trace.ts';

export interface ExecuteDraftDeps {
  conversationId: string;
  tickets: ActorTickets;
  drafts: DraftStore;
  handoff: HandoffPort;
}

export interface ExecuteDraftResult {
  ticket: Ticket;
  handoff: Handoff | null;
  text: string;
}

export class DraftNotPendingError extends Error {
  constructor(id: string) {
    super(`O rascunho ${id} não está mais aguardando confirmação.`);
  }
}

/**
 * Único lugar que grava no sistema de chamados. É chamado pelo botão Confirmar e pela
 * ferramenta de confirmação por texto; nos dois casos o rascunho precisa estar pendente.
 * `claim` troca o estado de forma atômica, então dois cliques não criam dois chamados.
 */
export async function executeDraft(deps: ExecuteDraftDeps, draft: Draft): Promise<ExecuteDraftResult> {
  const claimed = await deps.drafts.claim(draft.id);
  if (!claimed) throw new DraftNotPendingError(draft.id);

  let ticket: Ticket;
  try {
    if (draft.action === 'criar') {
      ticket = await deps.tickets.create({
        type: draft.type,
        title: draft.title,
        description: draft.description,
        category: draft.category,
        priority: draft.priority,
        affected: draft.affected,
      });
    } else {
      if (!draft.ticketId || !draft.updateText) throw new Error('Rascunho de atualização sem chamado ou sem texto.');
      ticket = await deps.tickets.addUpdate(draft.ticketId, draft.updateText);
    }
  } catch (error) {
    // Nada foi gravado: o rascunho volta a ficar pendente para o funcionário tentar de novo.
    await deps.drafts.release(draft.id);
    throw error;
  }
  await deps.drafts.complete(draft.id, ticket.id);

  let handoff: Handoff | null = null;
  let text =
    draft.action === 'criar'
      ? `Pronto: abri o chamado ${ticket.id} com prioridade ${ticket.priority.toLowerCase()}. A primeira resposta chega até ${draft.dueText}.`
      : draft.action === 'reabrir'
        ? `Pronto: reabri o chamado ${ticket.id} com a informação nova. O prazo de resposta voltou a contar.`
        : `Pronto: acrescentei a informação ao chamado ${ticket.id}.`;

  // Caso crítico vai direto para um analista (Anexo A), sem depender do modelo lembrar.
  if (ticket.priority === 'Crítica') {
    handoff = {
      reason: 'critico',
      summary: `Chamado crítico ${ticket.id}: ${ticket.title}. ${ticket.description}`,
      ticketId: ticket.id,
      confidence: null,
      team: 'Suporte N2',
    };
    await deps.tickets.transfer(ticket.id, handoff.team, handoff.summary).catch(() => undefined);
    await deps.handoff.transfer(deps.conversationId, handoff);
    text += ' Como é um caso crítico, já chamei um analista do Suporte N2, que assume esta conversa.';
  }
  return { ticket, handoff, text };
}
