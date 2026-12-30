import { getOrCreateConversation, startNewConversation } from '@/server/chat.ts';
import { getContext } from '@/server/context.ts';
import { env } from '@/server/env.ts';
import { HttpError, assertSameOrigin, errorResponse, json, requireUser } from '@/server/http.ts';

/**
 * Sem parâmetro, devolve a conversa em aberto do funcionário (ou cria uma). Com ?id=, devolve
 * aquela conversa mesmo encerrada: é o que a tela consulta para receber as mensagens do
 * analista, inclusive a última antes de ele encerrar.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const user = await requireUser('employee');
    const { store } = getContext();
    const id = new URL(request.url).searchParams.get('id');
    const conversation = id ? store.getConversation(id) : getOrCreateConversation(store, user);
    if (!conversation || conversation.employeeId !== user.id) throw new HttpError(404, 'Conversa não encontrada.');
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
