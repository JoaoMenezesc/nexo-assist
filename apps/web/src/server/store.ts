import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Attachment, Draft, DraftStore, Handoff, TurnResult } from '@nexo/agent';

/**
 * Banco da aplicação: conversas, mensagens e rascunhos. É separado do banco do serviço
 * de chamados. Tudo o que define o estado de uma conversa (com o agent, aguardando
 * atendente, com analista, encerrada) está aqui, então sobrevive a reinício.
 */

export type ConversationStatus = 'agent' | 'waiting' | 'analyst' | 'closed';
export type MessageRole = 'user' | 'agent' | 'analyst' | 'system';

export interface Conversation {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeDepartment: string;
  status: ConversationStatus;
  analystId: string | null;
  analystName: string | null;
  handoff: Handoff | null;
  userMessages: number;
  createdAt: string;
  updatedAt: string;
}

/** Registro das decisões guardado com cada resposta do agent. */
export type Trace = Omit<TurnResult, 'text' | 'attachments' | 'handoff'> & {
  /** Preenchido quando a resposta veio do botão Confirmar, e não do modelo. */
  confirmedDraftId?: string;
};

export interface Message {
  id: string;
  conversationId: string;
  role: MessageRole;
  author: string;
  text: string;
  attachments: Attachment[];
  trace: Trace | null;
  createdAt: string;
}

interface ConversationRow {
  id: string; employee_id: string; employee_name: string; employee_department: string; status: string;
  analyst_id: string | null; analyst_name: string | null; handoff: string | null; user_messages: number;
  created_at: string; updated_at: string;
}
interface MessageRow {
  id: string; conversation_id: string; role: string; author: string; text: string;
  attachments: string; trace: string | null; created_at: string;
}

function toConversation(row: ConversationRow): Conversation {
  return {
    id: row.id, employeeId: row.employee_id, employeeName: row.employee_name, employeeDepartment: row.employee_department,
    status: row.status as ConversationStatus, analystId: row.analyst_id, analystName: row.analyst_name,
    handoff: row.handoff ? (JSON.parse(row.handoff) as Handoff) : null, userMessages: row.user_messages,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}
function toMessage(row: MessageRow): Message {
  return {
    id: row.id, conversationId: row.conversation_id, role: row.role as MessageRole, author: row.author, text: row.text,
    attachments: JSON.parse(row.attachments) as Attachment[], trace: row.trace ? (JSON.parse(row.trace) as Trace) : null,
    createdAt: row.created_at,
  };
}

export class Store implements DraftStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL,
        employee_name TEXT NOT NULL,
        employee_department TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('agent', 'waiting', 'analyst', 'closed')),
        analyst_id TEXT,
        analyst_name TEXT,
        handoff TEXT,
        user_messages INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS conversations_employee ON conversations(employee_id, created_at);
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id),
        seq INTEGER NOT NULL,
        role TEXT NOT NULL,
        author TEXT NOT NULL,
        text TEXT NOT NULL,
        attachments TEXT NOT NULL DEFAULT '[]',
        trace TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation_id, seq);
      CREATE TABLE IF NOT EXISTS drafts (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id),
        status TEXT NOT NULL,
        data TEXT NOT NULL
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  // Conversas

  createConversation(employee: { id: string; name: string; department: string }): Conversation {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(`INSERT INTO conversations (id, employee_id, employee_name, employee_department, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'agent', ?, ?)`)
      .run(id, employee.id, employee.name, employee.department, now, now);
    return this.getConversation(id) as Conversation;
  }

  getConversation(id: string): Conversation | null {
    const row = this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as ConversationRow | undefined;
    return row ? toConversation(row) : null;
  }

  /** A conversa em aberto do funcionário: é ela que ele retoma quando volta outro dia. */
  activeConversationFor(employeeId: string): Conversation | null {
    const row = this.db
      .prepare(`SELECT * FROM conversations WHERE employee_id = ? AND status != 'closed' ORDER BY created_at DESC LIMIT 1`)
      .get(employeeId) as ConversationRow | undefined;
    return row ? toConversation(row) : null;
  }

  listConversations(): Conversation[] {
    const rows = this.db.prepare('SELECT * FROM conversations WHERE user_messages > 0 ORDER BY updated_at DESC LIMIT 100').all() as unknown as ConversationRow[];
    return rows.map(toConversation);
  }

  setStatus(id: string, status: ConversationStatus, analyst: { id: string; name: string } | null, handoff?: Handoff | null): void {
    const now = new Date().toISOString();
    if (handoff !== undefined) {
      this.db.prepare('UPDATE conversations SET status = ?, analyst_id = ?, analyst_name = ?, handoff = ?, updated_at = ? WHERE id = ?')
        .run(status, analyst?.id ?? null, analyst?.name ?? null, handoff ? JSON.stringify(handoff) : null, now, id);
    } else {
      this.db.prepare('UPDATE conversations SET status = ?, analyst_id = ?, analyst_name = ?, updated_at = ? WHERE id = ?')
        .run(status, analyst?.id ?? null, analyst?.name ?? null, now, id);
    }
  }

  /**
   * Conta a mensagem do funcionário só se ainda couber no limite. O teste e o incremento
   * estão no mesmo UPDATE, então duas abas não passam do limite.
   */
  countUserMessage(id: string, limit: number): boolean {
    const result = this.db.prepare('UPDATE conversations SET user_messages = user_messages + 1, updated_at = ? WHERE id = ? AND user_messages < ?')
      .run(new Date().toISOString(), id, limit);
    return result.changes === 1;
  }

  // Mensagens

  addMessage(input: { conversationId: string; role: MessageRole; author: string; text: string; attachments?: Attachment[]; trace?: Trace | null }): Message {
    const id = randomUUID();
    const now = new Date().toISOString();
    const next = this.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM messages WHERE conversation_id = ?').get(input.conversationId) as { seq: number };
    this.db
      .prepare('INSERT INTO messages (id, conversation_id, seq, role, author, text, attachments, trace, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.conversationId, next.seq, input.role, input.author, input.text, JSON.stringify(input.attachments ?? []), input.trace ? JSON.stringify(input.trace) : null, now);
    this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, input.conversationId);
    return { id, conversationId: input.conversationId, role: input.role, author: input.author, text: input.text, attachments: input.attachments ?? [], trace: input.trace ?? null, createdAt: now };
  }

  /** Mensagens com o estado atual de cada rascunho, e não o de quando a mensagem foi gravada. */
  listMessages(conversationId: string): Message[] {
    const rows = this.db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq').all(conversationId) as unknown as MessageRow[];
    return rows.map(toMessage).map((message) => ({
      ...message,
      attachments: message.attachments.map((attachment) => {
        if (attachment.kind !== 'draft') return attachment;
        const current = this.readDraft(attachment.draft.id);
        return current ? { kind: 'draft' as const, draft: current } : attachment;
      }),
    }));
  }

  lastMessage(conversationId: string): Message | null {
    const row = this.db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq DESC LIMIT 1').get(conversationId) as MessageRow | undefined;
    return row ? toMessage(row) : null;
  }

  // Rascunhos (DraftStore do agent)

  private readDraft(id: string): Draft | null {
    const row = this.db.prepare('SELECT status, data FROM drafts WHERE id = ?').get(id) as { status: string; data: string } | undefined;
    if (!row) return null;
    return { ...(JSON.parse(row.data) as Draft), status: row.status as Draft['status'] };
  }

  newDraftId(): string {
    for (;;) {
      const id = `D-${Math.floor(100 + Math.random() * 900)}${Math.floor(Math.random() * 10)}`;
      if (!this.readDraft(id)) return id;
    }
  }

  async save(draft: Draft): Promise<void> {
    this.db.prepare('INSERT INTO drafts (id, conversation_id, status, data) VALUES (?, ?, ?, ?)').run(draft.id, draft.conversationId, draft.status, JSON.stringify(draft));
  }
  async get(id: string): Promise<Draft | null> {
    return this.readDraft(id);
  }
  async pendingFor(conversationId: string): Promise<Draft | null> {
    const row = this.db.prepare(`SELECT id FROM drafts WHERE conversation_id = ? AND status = 'pendente' LIMIT 1`).get(conversationId) as { id: string } | undefined;
    return row ? this.readDraft(row.id) : null;
  }
  async claim(id: string): Promise<boolean> {
    return this.db.prepare(`UPDATE drafts SET status = 'confirmado' WHERE id = ? AND status = 'pendente'`).run(id).changes === 1;
  }
  async release(id: string): Promise<void> {
    this.db.prepare(`UPDATE drafts SET status = 'pendente' WHERE id = ? AND status = 'confirmado'`).run(id);
  }
  async complete(id: string, ticketId: string): Promise<void> {
    const draft = this.readDraft(id);
    if (!draft) return;
    this.db.prepare(`UPDATE drafts SET status = 'confirmado', data = ? WHERE id = ?`).run(JSON.stringify({ ...draft, status: 'confirmado', resultTicketId: ticketId }), id);
  }
  async cancel(id: string): Promise<void> {
    this.db.prepare(`UPDATE drafts SET status = 'cancelado' WHERE id = ? AND status = 'pendente'`).run(id);
  }
}
