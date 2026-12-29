import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ticket } from '@nexo/domain';
import { openDatabase } from '../src/db.ts';
import { Instability } from '../src/instability.ts';
import { TicketRepository } from '../src/repository.ts';
import { seedIfEmpty } from '../src/seed.ts';
import { createTicketServer } from '../src/server.ts';

const TOKEN = 'teste';
let server: Server;
let base: string;

async function call(path: string, actor: { id: string; role: string } | null, init: RequestInit = {}, token = TOKEN) {
  const headers: Record<string, string> = { 'x-service-token': token, 'content-type': 'application/json' };
  if (actor) {
    headers['x-actor-id'] = actor.id;
    headers['x-actor-role'] = actor.role;
  }
  const response = await fetch(`${base}${path}`, { ...init, headers });
  return { status: response.status, body: (await response.json()) as unknown };
}

const ana = { id: 'e-ana', role: 'employee' };
const carla = { id: 'e-carla', role: 'employee' };
const rafael = { id: 'a-rafael', role: 'analyst' };

beforeAll(async () => {
  const db = openDatabase(':memory:');
  seedIfEmpty(db);
  server = createTicketServer({ repository: new TicketRepository(db), serviceToken: TOKEN });
  await new Promise<void>((done) => server.listen(0, done));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((done) => server.close(() => done())));

describe('privacidade', () => {
  it('recusa chamadas sem o token de serviço', async () => {
    expect((await call('/tickets', ana, {}, 'errado')).status).toBe(401);
  });
  it('lista só os chamados de quem pergunta', async () => {
    const { body } = await call('/tickets', ana);
    const tickets = body as Ticket[];
    expect(tickets.length).toBeGreaterThan(0);
    expect(tickets.every((ticket) => ticket.requesterId === 'e-ana')).toBe(true);
  });
  it('não deixa um funcionário listar os chamados de outro', async () => {
    expect((await call('/tickets?requesterId=e-ana', carla)).status).toBe(403);
  });
  it('responde 404 para chamado de outra pessoa, igual a chamado inexistente', async () => {
    const other = await call('/tickets/INC-20311', carla);
    const missing = await call('/tickets/INC-99999', carla);
    expect(other.status).toBe(404);
    expect(missing.status).toBe(404);
  });
  it('não deixa atualizar chamado de outra pessoa', async () => {
    const result = await call('/tickets/INC-20311/updates', carla, { method: 'POST', body: JSON.stringify({ text: 'oi' }) });
    expect(result.status).toBe(404);
  });
  it('deixa o analista ver os chamados de qualquer funcionário', async () => {
    expect((await call('/tickets?requesterId=e-ana', rafael)).status).toBe(200);
    expect((await call('/tickets/INC-20311', rafael)).status).toBe(200);
  });
});

describe('chamados', () => {
  it('cria com número sequencial por tipo e valida os campos', async () => {
    const created = await call('/tickets', carla, {
      method: 'POST',
      body: JSON.stringify({ type: 'INC', title: 'VPN não conecta', description: 'Erro 809 desde ontem.', category: 'Rede e VPN', priority: 'Alta', affected: 'eu' }),
    });
    expect(created.status).toBe(201);
    expect((created.body as Ticket).id).toMatch(/^INC-\d+$/);
    expect((created.body as Ticket).requesterId).toBe('e-carla');

    const invalid = await call('/tickets', carla, { method: 'POST', body: JSON.stringify({ type: 'INC', title: 'x' }) });
    expect(invalid.status).toBe(400);
  });
  it('reabre chamado resolvido há até 7 dias e recusa o que passou disso', async () => {
    const reopened = await call('/tickets/INC-20150/updates', ana, { method: 'POST', body: JSON.stringify({ text: 'Bloqueou de novo.' }) });
    expect((reopened.body as Ticket).status).toBe('aberto');
    const old = await call('/tickets/INC-19877/updates', ana, { method: 'POST', body: JSON.stringify({ text: 'Voltou.' }) });
    expect(old.status).toBe(422);
  });
});

describe('instabilidade', () => {
  it('fica fora do ar por uma janela e depois volta', () => {
    let now = 0;
    const rolls = [0.01, 0.5, 0.9, 0.9];
    const instability = new Instability(0.1, 1000, 2000, () => rolls.shift() ?? 0.9, () => now);
    expect(instability.check()).toBe(1500);
    now = 1000;
    expect(instability.check()).toBe(500);
    now = 1600;
    expect(instability.check()).toBe(0);
  });
});
