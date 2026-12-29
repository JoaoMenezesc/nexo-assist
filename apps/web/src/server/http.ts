import { TicketsUnavailableError } from '@nexo/agent';
import type { Role } from '@nexo/domain';
import { currentUser } from './auth.ts';
import type { SessionUser } from './auth.ts';
import { ChatError } from './chat.ts';

const STATUS: Record<ChatError['code'], number> = { limite: 429, encerrada: 409, invalida: 400, ocupada: 409, proibido: 404, indisponivel: 503 };

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof ChatError) return json({ error: error.message, code: error.code }, STATUS[error.code]);
  if (error instanceof HttpError) return json({ error: error.message }, error.status);
  if (error instanceof TicketsUnavailableError) return json({ error: 'O sistema de chamados não respondeu. Tente de novo em instantes.', code: 'indisponivel' }, 503);
  console.error('[web] erro inesperado', error);
  return json({ error: 'Erro interno. Tente de novo.' }, 500);
}

/** Recusa POST vindo de outro site: o cookie é SameSite=Lax, e isto cobre o que sobra. */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== request.headers.get('host')) throw new HttpError(403, 'Origem não permitida.');
}

export async function requireUser(role: Role): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) throw new HttpError(401, 'Sessão expirada. Entre de novo.');
  if (user.role !== role) throw new HttpError(403, 'Sem permissão.');
  return user;
}

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json();
    if (typeof body === 'object' && body !== null && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    // cai no erro abaixo
  }
  throw new HttpError(400, 'Corpo inválido.');
}
