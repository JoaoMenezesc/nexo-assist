import type { ChatDeps } from './chat.ts';
import { getContext } from './context.ts';
import { env } from './env.ts';

export function chatDeps(): ChatDeps {
  const { store, gateway } = getContext();
  return {
    store,
    gateway,
    config: {
      model: env.model,
      modelName: env.model,
      minConfidence: env.minConfidence,
      messageLimit: env.messageLimit,
      maxMessageLength: env.maxMessageLength,
      historySize: env.historySize,
    },
  };
}
