import { describe, expect, it } from 'vitest';
import { HttpTicketsGateway, TicketsUnavailableError } from '../src/index.ts';

function gateway(responses: Array<Response | Error>) {
  const calls: string[] = [];
  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    calls.push(init?.method ?? 'GET');
    const next = responses.shift();
    if (!next) throw new Error('sem resposta roteirizada');
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  const client = new HttpTicketsGateway({ baseUrl: 'http://tickets', serviceToken: 't', fetchImpl, sleep: async () => undefined });
  return { tickets: client.forActor({ id: 'e-ana', role: 'employee' }), calls };
}

const down = () => new Response(JSON.stringify({ error: 'fora' }), { status: 503, headers: { 'retry-after-ms': '50' } });
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe('cliente do serviço de chamados', () => {
  it('repete a leitura até o serviço voltar', async () => {
    const { tickets, calls } = gateway([down(), down(), ok([])]);
    expect(await tickets.list()).toEqual([]);
    expect(calls).toHaveLength(3);
  });
  it('desiste depois das tentativas e avisa que está indisponível', async () => {
    const { tickets } = gateway([down(), down(), down(), down()]);
    await expect(tickets.list()).rejects.toBeInstanceOf(TicketsUnavailableError);
  });
  it('repete a criação quando o serviço respondeu 503, porque nada foi gravado', async () => {
    const { tickets, calls } = gateway([down(), ok({ id: 'INC-1' })]);
    await tickets.create({ type: 'INC', title: 't', description: 'd', category: 'Outros', priority: 'Baixa', affected: 'eu' });
    expect(calls).toEqual(['POST', 'POST']);
  });
  it('não repete a criação quando a rede cai no meio, para não duplicar o chamado', async () => {
    const { tickets, calls } = gateway([new Error('socket hang up'), ok({ id: 'INC-1' })]);
    await expect(tickets.create({ type: 'INC', title: 't', description: 'd', category: 'Outros', priority: 'Baixa', affected: 'eu' })).rejects.toBeInstanceOf(TicketsUnavailableError);
    expect(calls).toEqual(['POST']);
  });
});
