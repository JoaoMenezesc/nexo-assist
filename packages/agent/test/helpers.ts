import { MastraLanguageModelV2Mock, simulateReadableStream } from '@mastra/core/test-utils/llm-mock';
import type { Employee, Ticket } from '@nexo/domain';
import { openDatabase } from '../../../services/tickets/src/db.ts';
import { DomainError, TicketRepository } from '../../../services/tickets/src/repository.ts';
import { seedIfEmpty } from '../../../services/tickets/src/seed.ts';
import { ARTICLES, TicketsRejectedError, TicketsUnavailableError } from '../src/index.ts';
import type { ActorTickets, Draft, DraftStore, Handoff, TurnSession } from '../src/index.ts';

export type ScriptedCall = { tool: string; args: Record<string, unknown> };
/** Um passo do modelo: chamadas de ferramenta ou o texto final. */
export type ScriptedStep = { calls: ScriptedCall[] } | { text: string };

/** Modelo simulado: devolve os passos na ordem, um por chamada. Não gasta token nem depende de rede. */
export function scriptedModel(steps: ScriptedStep[]) {
  let index = 0;
  return new MastraLanguageModelV2Mock({
    doStream: async () => {
      const step = steps[index] ?? { text: '' };
      index += 1;
      const usage = { inputTokens: 100, outputTokens: 20, totalTokens: 120 };
      const chunks: unknown[] = [{ type: 'stream-start', warnings: [] }];
      if ('calls' in step) {
        step.calls.forEach((call, i) => {
          chunks.push({ type: 'tool-call', toolCallId: `call-${index}-${i}`, toolName: call.tool, input: JSON.stringify(call.args) });
        });
        chunks.push({ type: 'finish', finishReason: 'tool-calls', usage });
      } else {
        chunks.push({ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: step.text }, { type: 'text-end', id: 't' });
        chunks.push({ type: 'finish', finishReason: 'stop', usage });
      }
      return { stream: simulateReadableStream({ chunks }) as ReadableStream<never> };
    },
  });
}

export class MemoryDrafts implements DraftStore {
  readonly items = new Map<string, Draft>();
  async save(draft: Draft) { this.items.set(draft.id, { ...draft }); }
  async get(id: string) { return this.items.get(id) ?? null; }
  async pendingFor(conversationId: string) {
    return [...this.items.values()].find((d) => d.conversationId === conversationId && d.status === 'pendente') ?? null;
  }
  async claim(id: string) {
    const draft = this.items.get(id);
    if (!draft || draft.status !== 'pendente') return false;
    draft.status = 'confirmado';
    return true;
  }
  async release(id: string) { const d = this.items.get(id); if (d) d.status = 'pendente'; }
  async complete(id: string, ticketId: string) { const d = this.items.get(id); if (d) { d.status = 'confirmado'; d.resultTicketId = ticketId; } }
  async cancel(id: string) { const d = this.items.get(id); if (d) d.status = 'cancelado'; }
}

export interface World {
  repository: TicketRepository;
  drafts: MemoryDrafts;
  handoffs: Handoff[];
  /** Enquanto true, toda chamada ao sistema de chamados falha. */
  down: boolean;
  session(userText: string, turn?: number, employeeId?: string): TurnSession;
}

export function createWorld(now: Date = new Date()): World {
  const db = openDatabase(':memory:');
  seedIfEmpty(db, now);
  const repository = new TicketRepository(db, () => now);
  const drafts = new MemoryDrafts();
  const handoffs: Handoff[] = [];
  let counter = 0;

  const world: World = {
    repository,
    drafts,
    handoffs,
    down: false,
    session(userText, turn = 1, employeeId = 'e-ana') {
      const employee = repository.findEmployee(employeeId) as Employee;
      const actor = { id: employee.id, role: 'employee' as const };
      const guard = async <T>(run: () => T): Promise<T> => {
        if (world.down) throw new TicketsUnavailableError();
        try {
          return run();
        } catch (error) {
          if (error instanceof DomainError) throw new TicketsRejectedError(error.code === 'not_found' ? 404 : 422, error.message);
          throw error;
        }
      };
      const tickets: ActorTickets = {
        list: () => guard(() => repository.listByRequester(actor, actor.id)),
        get: async (id) => {
          try {
            return await guard<Ticket>(() => repository.get(actor, id));
          } catch (error) {
            if (error instanceof TicketsRejectedError && error.status === 404) return null;
            throw error;
          }
        },
        create: (input) => guard(() => repository.create(actor, input)),
        addUpdate: (id, text) => guard(() => repository.addUpdate(actor, id, text)),
        transfer: (id, team, summary) => guard(() => repository.transfer(actor, id, team, summary)),
      };
      return {
        employee,
        conversationId: 'c-1',
        turn,
        userText,
        now,
        tickets,
        articles: ARTICLES,
        drafts,
        handoff: { transfer: async (_id, handoff) => { handoffs.push(handoff); } },
        newId: () => `${(counter += 1).toString(36).padStart(3, '0')}x`,
        newDraftId: () => `D-${(counter += 1).toString().padStart(3, '0')}`,
        steps: [],
        attachments: [],
        decision: null,
        effects: { handoff: null, createdTicketId: null, updatedTicketId: null, draftId: null },
        retries: 0,
      };
    },
  };
  return world;
}

export const decide = (intencao: string, confianca = 0.9): ScriptedCall => ({
  tool: 'registrar_decisao',
  args: { entendimento: 'Entendimento de teste.', intencao, confianca, justificativa: 'Justificativa de teste.' },
});
