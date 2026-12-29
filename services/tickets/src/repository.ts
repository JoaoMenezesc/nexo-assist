import type { DatabaseSync } from 'node:sqlite';
import type { Employee, NewTicketInput, Ticket, TicketEvent, TicketStatus } from '@nexo/domain';
import { REOPEN_WINDOW_DAYS, isOpen } from '@nexo/domain';

interface TicketRow {
  id: string; type: string; title: string; description: string; category: string; priority: string;
  status: string; affected: string; requester_id: string; assignee_team: string | null;
  created_at: string; updated_at: string; resolved_at: string | null;
}

function toTicket(row: TicketRow): Ticket {
  return {
    id: row.id,
    type: row.type as Ticket['type'],
    title: row.title,
    description: row.description,
    category: row.category as Ticket['category'],
    priority: row.priority as Ticket['priority'],
    status: row.status as TicketStatus,
    affected: row.affected as Ticket['affected'],
    requesterId: row.requester_id,
    assigneeTeam: row.assignee_team,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at,
  };
}

export class DomainError extends Error {
  constructor(
    readonly code: 'not_found' | 'forbidden' | 'invalid',
    message: string,
  ) {
    super(message);
  }
}

/** Quem está fazendo a chamada. Funcionário só enxerga o que abriu; analista enxerga tudo. */
export interface Actor {
  id: string;
  role: 'employee' | 'analyst';
}

export class TicketRepository {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
  ) {}

  findEmployeeByEmail(email: string): Employee | null {
    const row = this.db.prepare('SELECT * FROM employees WHERE email = ?').get(email.trim().toLowerCase());
    return (row as Employee | undefined) ?? null;
  }

  findEmployee(id: string): Employee | null {
    const row = this.db.prepare('SELECT * FROM employees WHERE id = ?').get(id);
    return (row as Employee | undefined) ?? null;
  }

  listByRequester(actor: Actor, requesterId: string): Ticket[] {
    if (actor.role === 'employee' && actor.id !== requesterId) {
      throw new DomainError('forbidden', 'Um funcionário só pode listar os próprios chamados.');
    }
    const rows = this.db
      .prepare('SELECT * FROM tickets WHERE requester_id = ? ORDER BY updated_at DESC')
      .all(requesterId) as unknown as TicketRow[];
    return rows.map(toTicket);
  }

  /**
   * Chamado de outra pessoa responde igual a chamado que não existe, para o número
   * não servir de teste de existência.
   */
  get(actor: Actor, id: string): Ticket {
    const row = this.db.prepare('SELECT * FROM tickets WHERE id = ?').get(id.toUpperCase()) as TicketRow | undefined;
    if (!row || (actor.role === 'employee' && row.requester_id !== actor.id)) {
      throw new DomainError('not_found', `Chamado ${id} não encontrado.`);
    }
    return toTicket(row);
  }

  events(actor: Actor, id: string): TicketEvent[] {
    const ticket = this.get(actor, id);
    const rows = this.db
      .prepare('SELECT id, ticket_id AS ticketId, kind, text, author, created_at AS createdAt FROM ticket_events WHERE ticket_id = ? ORDER BY id')
      .all(ticket.id);
    return rows as unknown as TicketEvent[];
  }

  create(actor: Actor, input: NewTicketInput): Ticket {
    const now = this.now().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE counters SET value = value + 1 WHERE name = ?').run(input.type);
      const counter = this.db.prepare('SELECT value FROM counters WHERE name = ?').get(input.type) as { value: number };
      const id = `${input.type}-${counter.value}`;
      this.db
        .prepare(
          `INSERT INTO tickets (id, type, title, description, category, priority, status, affected, requester_id, assignee_team, created_at, updated_at, resolved_at)
           VALUES (?, ?, ?, ?, ?, ?, 'aberto', ?, ?, 'Suporte N1', ?, ?, NULL)`,
        )
        .run(id, input.type, input.title, input.description, input.category, input.priority, input.affected, actor.id, now, now);
      this.addEvent(id, 'criado', 'Chamado aberto pelo Nexo Assist após confirmação do funcionário.', actor.id, now);
      this.db.exec('COMMIT');
      return this.get(actor, id);
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Acrescenta informação. Chamado resolvido há até 7 dias volta a ficar aberto. */
  addUpdate(actor: Actor, id: string, text: string): Ticket {
    const ticket = this.get(actor, id);
    const now = this.now();
    let status = ticket.status;
    let kind: TicketEvent['kind'] = 'atualizado';
    if (!isOpen(ticket.status)) {
      const resolvedAt = ticket.resolvedAt ? new Date(ticket.resolvedAt) : null;
      const withinWindow =
        ticket.status === 'resolvido' &&
        resolvedAt !== null &&
        now.getTime() - resolvedAt.getTime() <= REOPEN_WINDOW_DAYS * 24 * 60 * 60 * 1000;
      if (!withinWindow) {
        throw new DomainError('invalid', `O chamado ${ticket.id} está encerrado há mais de ${REOPEN_WINDOW_DAYS} dias e não pode ser reaberto.`);
      }
      status = 'aberto';
      kind = 'reaberto';
    }
    const iso = now.toISOString();
    this.db.prepare('UPDATE tickets SET status = ?, updated_at = ?, resolved_at = CASE WHEN ? = \'reaberto\' THEN NULL ELSE resolved_at END WHERE id = ?').run(status, iso, kind, ticket.id);
    this.addEvent(ticket.id, kind, text, actor.id, iso);
    return this.get(actor, ticket.id);
  }

  /** Registra a transferência no chamado. Não muda o prazo: quem assume ainda precisa responder. */
  transfer(actor: Actor, id: string, team: string, summary: string): Ticket {
    const ticket = this.get(actor, id);
    const iso = this.now().toISOString();
    this.db.prepare('UPDATE tickets SET assignee_team = ?, status = CASE WHEN status = \'aberto\' THEN \'aguardando_analista\' ELSE status END WHERE id = ?').run(team, ticket.id);
    this.addEvent(ticket.id, 'transferido', summary, actor.id, iso);
    return this.get(actor, ticket.id);
  }

  setStatus(actor: Actor, id: string, status: TicketStatus, note: string): Ticket {
    if (actor.role !== 'analyst') throw new DomainError('forbidden', 'Só analistas mudam o status.');
    const ticket = this.get(actor, id);
    const iso = this.now().toISOString();
    this.db.prepare('UPDATE tickets SET status = ?, updated_at = ?, resolved_at = ? WHERE id = ?').run(status, iso, status === 'resolvido' ? iso : null, ticket.id);
    this.addEvent(ticket.id, status === 'resolvido' ? 'resolvido' : 'nota', note, actor.id, iso);
    return this.get(actor, ticket.id);
  }

  private addEvent(ticketId: string, kind: TicketEvent['kind'], text: string, author: string, createdAt: string): void {
    this.db.prepare('INSERT INTO ticket_events (ticket_id, kind, text, author, created_at) VALUES (?, ?, ?, ?, ?)').run(ticketId, kind, text, author, createdAt);
  }
}
