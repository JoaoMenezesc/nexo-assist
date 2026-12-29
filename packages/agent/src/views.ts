import type { Ticket } from '@nexo/domain';
import { STATUS_LABEL, daysSince, slaStatus } from '@nexo/domain';
import type { Attachment, Handoff, TicketView } from './trace.ts';

export function toTicketView(ticket: Ticket, now: Date): TicketView {
  const sla = slaStatus(ticket, now);
  return {
    ...ticket,
    statusLabel: STATUS_LABEL[ticket.status],
    dueAt: sla.dueAt,
    overdue: sla.overdue,
    slaText: sla.slaText,
    daysWithoutUpdate: daysSince(ticket.updatedAt, now),
  };
}

/**
 * O histórico enviado ao modelo é só texto. Os cards que o funcionário viu entram como uma
 * nota curta, para o modelo saber, no turno seguinte, que existe um rascunho ou uma pergunta aberta.
 */
export function describeForModel(text: string, attachments: Attachment[], handoff: Handoff | null): string {
  const notes: string[] = [];
  for (const attachment of attachments) {
    if (attachment.kind === 'draft') {
      const d = attachment.draft;
      notes.push(`[rascunho ${d.id} mostrado: ação ${d.action}, "${d.title}", ${d.category}, prioridade ${d.priority}, situação ${d.status}]`);
    } else if (attachment.kind === 'ticket') {
      const t = attachment.ticket;
      notes.push(`[card do chamado ${t.id} mostrado: "${t.title}", ${t.statusLabel}${t.overdue ? ', prazo vencido' : ''}]`);
    } else if (attachment.kind === 'ticket_list') {
      notes.push(`[lista para escolha mostrada: ${attachment.tickets.map((t) => t.id).join(', ')}]`);
    } else {
      notes.push(`[pergunta com opções mostrada: "${attachment.question}" (${attachment.options.join(' / ')})]`);
    }
  }
  if (handoff) notes.push(`[conversa transferida para ${handoff.team}]`);
  return [text, ...notes].filter((part) => part.length > 0).join('\n');
}
