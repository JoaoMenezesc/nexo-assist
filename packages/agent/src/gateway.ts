import type { Employee, NewTicketInput, Ticket } from '@nexo/domain';

export interface Actor {
  id: string;
  role: 'employee' | 'analyst';
}

/** Chamados vistos por um ator. O agent só recebe esta interface, já presa ao funcionário logado. */
export interface ActorTickets {
  list(requesterId?: string): Promise<Ticket[]>;
  get(id: string): Promise<Ticket | null>;
  create(input: NewTicketInput): Promise<Ticket>;
  addUpdate(id: string, text: string): Promise<Ticket>;
  transfer(id: string, team: string, summary: string): Promise<Ticket>;
}

export interface TicketsGateway {
  forActor(actor: Actor, onRetry?: () => void): ActorTickets;
  findEmployeeByEmail(email: string): Promise<Employee | null>;
  findEmployee(id: string): Promise<Employee | null>;
}

/** O sistema de chamados não respondeu mesmo depois das tentativas. */
export class TicketsUnavailableError extends Error {
  constructor() {
    super('O sistema de chamados está indisponível no momento.');
  }
}

/** O serviço respondeu, mas recusou a operação (regra de negócio ou validação). */
export class TicketsRejectedError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface HttpGatewayOptions {
  baseUrl: string;
  serviceToken: string;
  /** Total de tentativas por operação. */
  maxAttempts?: number;
  /** Teto de espera entre tentativas. */
  maxWaitMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Cliente HTTP do serviço de chamados. Como o legado cai por alguns segundos, cada operação
 * é repetida respeitando o tempo que o serviço informa. POST só é repetido quando o serviço
 * respondeu 503, ou seja, quando é certo que ele não processou o pedido: assim uma queda
 * de rede no meio da criação não gera chamado duplicado.
 */
export class HttpTicketsGateway implements TicketsGateway {
  private readonly maxAttempts: number;
  private readonly maxWaitMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: HttpGatewayOptions) {
    this.maxAttempts = options.maxAttempts ?? 4;
    this.maxWaitMs = options.maxWaitMs ?? 2500;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? defaultSleep;
  }

  forActor(actor: Actor, onRetry?: () => void): ActorTickets {
    const headers = { 'x-actor-id': actor.id, 'x-actor-role': actor.role };
    const call = <T>(method: 'GET' | 'POST', path: string, body?: unknown) =>
      this.request<T>(method, path, headers, body, onRetry);
    return {
      list: (requesterId) => call<Ticket[]>('GET', `/tickets?requesterId=${encodeURIComponent(requesterId ?? actor.id)}`),
      get: async (id) => {
        try {
          return await call<Ticket>('GET', `/tickets/${encodeURIComponent(id)}`);
        } catch (error) {
          if (error instanceof TicketsRejectedError && error.status === 404) return null;
          throw error;
        }
      },
      create: (input) => call<Ticket>('POST', '/tickets', input),
      addUpdate: (id, text) => call<Ticket>('POST', `/tickets/${encodeURIComponent(id)}/updates`, { text }),
      transfer: (id, team, summary) => call<Ticket>('POST', `/tickets/${encodeURIComponent(id)}/transfer`, { team, summary }),
    };
  }

  async findEmployeeByEmail(email: string): Promise<Employee | null> {
    return this.optional<Employee>(`/employees?email=${encodeURIComponent(email)}`);
  }

  async findEmployee(id: string): Promise<Employee | null> {
    return this.optional<Employee>(`/employees/${encodeURIComponent(id)}`);
  }

  private async optional<T>(path: string): Promise<T | null> {
    try {
      return await this.request<T>('GET', path, {});
    } catch (error) {
      if (error instanceof TicketsRejectedError && error.status === 404) return null;
      throw error;
    }
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    headers: Record<string, string>,
    body?: unknown,
    onRetry?: () => void,
  ): Promise<T> {
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      let waitMs = 400 * attempt;
      try {
        const response = await this.fetchImpl(`${this.options.baseUrl}${path}`, {
          method,
          headers: { 'content-type': 'application/json', 'x-service-token': this.options.serviceToken, ...headers },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(5000),
        });
        if (response.ok) return (await response.json()) as T;
        if (response.status !== 503) {
          const payload = (await response.json().catch(() => ({}))) as { error?: string };
          throw new TicketsRejectedError(response.status, payload.error ?? `Erro ${response.status} no serviço de chamados.`);
        }
        const hinted = Number(response.headers.get('retry-after-ms'));
        if (Number.isFinite(hinted) && hinted > 0) waitMs = hinted + 100;
      } catch (error) {
        if (error instanceof TicketsRejectedError) throw error;
        // Falha de rede ou tempo esgotado: em escrita não dá para saber se o serviço processou.
        if (method === 'POST') throw new TicketsUnavailableError();
      }
      if (attempt < this.maxAttempts) {
        onRetry?.();
        await this.sleep(Math.min(waitMs, this.maxWaitMs));
      }
    }
    throw new TicketsUnavailableError();
  }
}
