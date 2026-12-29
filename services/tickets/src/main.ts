import { resolve } from 'node:path';
import { openDatabase } from './db.ts';
import { Instability } from './instability.ts';
import { TicketRepository } from './repository.ts';
import { seedIfEmpty } from './seed.ts';
import { createTicketServer } from './server.ts';

const port = Number(process.env.TICKETS_PORT ?? 4010);
const dbPath = resolve(process.env.TICKETS_DB_PATH ?? '../../data/tickets.db');
const serviceToken = process.env.TICKETS_SERVICE_TOKEN ?? 'dev-token';
const failureRate = Number(process.env.TICKETS_FAILURE_RATE ?? 0.08);

const db = openDatabase(dbPath);
if (seedIfEmpty(db)) console.log('[tickets] banco vazio: dados de exemplo criados');

const server = createTicketServer({
  repository: new TicketRepository(db),
  serviceToken,
  instability: new Instability(failureRate),
});

server.listen(port, () => {
  console.log(`[tickets] ouvindo em http://localhost:${port} (banco: ${dbPath}, chance de queda: ${failureRate})`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
