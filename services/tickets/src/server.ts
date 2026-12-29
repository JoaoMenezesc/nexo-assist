import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { CATEGORIES, PRIORITIES, AFFECTED, TICKET_STATUSES, TICKET_TYPES } from '@nexo/domain';
import type { NewTicketInput, TicketStatus } from '@nexo/domain';
import { Instability } from './instability.ts';
import { DomainError, TicketRepository } from './repository.ts';
import type { Actor } from './repository.ts';

export interface ServerOptions {
  repository: TicketRepository;
  /** Segredo compartilhado com a aplicação. Sem ele, ninguém consulta o serviço. */
  serviceToken: string;
  instability?: Instability;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 64 * 1024) throw new HttpError(413, 'Corpo grande demais.');
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('não é objeto');
    return parsed as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'JSON inválido.');
  }
}

function text(body: Record<string, unknown>, field: string, max: number): string {
  const value = body[field];
  if (typeof value !== 'string' || value.trim().length === 0) throw new HttpError(400, `Campo obrigatório: ${field}.`);
  if (value.length > max) throw new HttpError(400, `Campo ${field} passa de ${max} caracteres.`);
  return value.trim();
}

function oneOf<T extends string>(body: Record<string, unknown>, field: string, allowed: readonly T[]): T {
  const value = body[field];
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new HttpError(400, `Campo ${field} deve ser um de: ${allowed.join(', ')}.`);
  }
  return value as T;
}

function actorFrom(req: IncomingMessage): Actor {
  const id = req.headers['x-actor-id'];
  const role = req.headers['x-actor-role'];
  if (typeof id !== 'string' || (role !== 'employee' && role !== 'analyst')) {
    throw new HttpError(400, 'Cabeçalhos x-actor-id e x-actor-role são obrigatórios.');
  }
  return { id, role };
}

export function createTicketServer(options: ServerOptions): Server {
  const { repository, serviceToken, instability } = options;

  return createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const path = url.pathname.replace(/\/+$/, '') || '/';
        const method = req.method ?? 'GET';

        if (method === 'GET' && path === '/health') return send(res, 200, { ok: true });

        if (req.headers['x-service-token'] !== serviceToken) throw new HttpError(401, 'Token de serviço inválido.');

        const downFor = instability?.check() ?? 0;
        if (downFor > 0) {
          throw new HttpError(503, 'Sistema de chamados indisponível no momento.', {
            'retry-after-ms': String(Math.ceil(downFor)),
          });
        }

        // Diretório de funcionários: usado só no login, antes de existir um ator.
        if (method === 'GET' && path === '/employees') {
          const email = url.searchParams.get('email');
          if (!email) throw new HttpError(400, 'Informe o e-mail.');
          const employee = repository.findEmployeeByEmail(email);
          if (!employee) throw new HttpError(404, 'Funcionário não encontrado.');
          return send(res, 200, employee);
        }
        const employeeMatch = /^\/employees\/([\w-]+)$/.exec(path);
        if (method === 'GET' && employeeMatch) {
          const employee = repository.findEmployee(employeeMatch[1] ?? '');
          if (!employee) throw new HttpError(404, 'Funcionário não encontrado.');
          return send(res, 200, employee);
        }

        const actor = actorFrom(req);

        if (method === 'GET' && path === '/tickets') {
          const requesterId = url.searchParams.get('requesterId') ?? actor.id;
          return send(res, 200, repository.listByRequester(actor, requesterId));
        }
        if (method === 'POST' && path === '/tickets') {
          const body = await readJson(req);
          const input: NewTicketInput = {
            type: oneOf(body, 'type', TICKET_TYPES),
            title: text(body, 'title', 120),
            description: text(body, 'description', 2000),
            category: oneOf(body, 'category', CATEGORIES),
            priority: oneOf(body, 'priority', PRIORITIES),
            affected: oneOf(body, 'affected', AFFECTED),
          };
          return send(res, 201, repository.create(actor, input));
        }

        const ticketMatch = /^\/tickets\/([A-Za-z]+-\d+)(\/[a-z]+)?$/.exec(path);
        if (ticketMatch) {
          const id = ticketMatch[1] ?? '';
          const action = ticketMatch[2] ?? '';
          if (method === 'GET' && action === '') return send(res, 200, repository.get(actor, id));
          if (method === 'GET' && action === '/events') return send(res, 200, repository.events(actor, id));
          if (method === 'POST' && action === '/updates') {
            const body = await readJson(req);
            return send(res, 200, repository.addUpdate(actor, id, text(body, 'text', 2000)));
          }
          if (method === 'POST' && action === '/transfer') {
            const body = await readJson(req);
            return send(res, 200, repository.transfer(actor, id, text(body, 'team', 40), text(body, 'summary', 2000)));
          }
          if (method === 'POST' && action === '/status') {
            const body = await readJson(req);
            const status = oneOf<TicketStatus>(body, 'status', TICKET_STATUSES);
            return send(res, 200, repository.setStatus(actor, id, status, text(body, 'note', 500)));
          }
        }

        throw new HttpError(404, 'Rota não encontrada.');
      } catch (error) {
        if (error instanceof HttpError) return send(res, error.status, { error: error.message }, error.headers);
        if (error instanceof DomainError) {
          const status = error.code === 'not_found' ? 404 : error.code === 'forbidden' ? 403 : 422;
          return send(res, status, { error: error.message });
        }
        console.error('[tickets] erro inesperado', error);
        return send(res, 500, { error: 'Erro interno no serviço de chamados.' });
      }
    })();
  });
}
