import { getOrCreateConversation, startNewConversation } from '@/server/chat.ts';
import { getContext } from '@/server/context.ts';
import { env } from '@/server/env.ts';
import { assertSameOrigin, errorResponse, json, requireUser } from '@/server/http.ts';

/** A conversa em aberto do funcionário, com as mensagens. É o que a tela busca ao abrir e ao esperar o analista. */
export async function GET(): Promise<Response> {
  try {
    const user = await requireUser('employee');
    const { store } = getContext();
    const conversation = getOrCreateConversation(store, user);
    return json({ conversation, messages: store.listMessages(conversation.id), limit: env.messageLimit, modelKeyMissing: env.modelKeyMissing });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const user = await requireUser('employee');
    const conversation = startNewConversation(getContext().store, user);
    return json({ conversation, messages: [], limit: env.messageLimit, modelKeyMissing: env.modelKeyMissing });
  } catch (error) {
    return errorResponse(error);
  }
}
