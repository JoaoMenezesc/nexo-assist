import { HttpTicketsGateway } from '@nexo/agent';
import { env } from './env.ts';
import { Store } from './store.ts';

/**
 * Uma instância por processo. Fica em globalThis porque o Next recarrega os módulos em
 * desenvolvimento e abriria o banco de novo a cada alteração.
 */
const holder = globalThis as typeof globalThis & { __nexo?: { store: Store; gateway: HttpTicketsGateway } };

export function getContext() {
  holder.__nexo ??= {
    store: new Store(env.appDbPath),
    gateway: new HttpTicketsGateway({ baseUrl: env.ticketsUrl, serviceToken: env.ticketsToken }),
  };
  return holder.__nexo;
}
