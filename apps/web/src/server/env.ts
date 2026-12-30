import { resolve } from 'node:path';

function number(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && process.env[name] !== undefined && process.env[name] !== '' ? value : fallback;
}

const DEV_SECRET = 'nexo-dev-secret-troque-em-producao';

export const env = {
  ticketsUrl: process.env.TICKETS_URL ?? 'http://localhost:4010',
  ticketsToken: process.env.TICKETS_SERVICE_TOKEN ?? 'dev-token',
  appDbPath: resolve(/*turbopackIgnore: true*/ process.env.APP_DB_PATH ?? '../../data/app.db'),
  /** Modelo no formato do Mastra: provedor/modelo. A chave vem da variável do provedor. */
  model: process.env.NEXO_MODEL ?? 'anthropic/claude-haiku-5-5',
  minConfidence: number('NEXO_MIN_CONFIDENCE', 0.5),
  messageLimit: number('NEXO_MESSAGE_LIMIT', 30),
  maxMessageLength: 1000,
  historySize: 16,
  get sessionSecret(): string {
    const secret = process.env.SESSION_SECRET;
    if (secret && secret.length >= 16) return secret;
    if (process.env.NODE_ENV === 'production') throw new Error('Defina SESSION_SECRET (16 caracteres ou mais) em produção.');
    return DEV_SECRET;
  },
  /** Sem a chave do provedor o agent não responde; a interface avisa em vez de falhar calada. */
  get modelKeyMissing(): boolean {
    const provider = this.model.split('/')[0] ?? '';
    const variable = { anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', google: 'GOOGLE_GENERATIVE_AI_API_KEY' }[provider];
    return variable !== undefined && !process.env[variable];
  },
};
