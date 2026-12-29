import { cancelDraft, confirmDraft } from '@/server/chat.ts';
import { chatDeps } from '@/server/deps.ts';
import { HttpError, assertSameOrigin, errorResponse, json, requireUser } from '@/server/http.ts';

export async function POST(request: Request, context: { params: Promise<{ id: string; action: string }> }): Promise<Response> {
  try {
    assertSameOrigin(request);
    const user = await requireUser('employee');
    const { id, action } = await context.params;
    const deps = chatDeps();
    if (action !== 'confirm' && action !== 'cancel') throw new HttpError(404, 'Ação desconhecida.');
    const message = action === 'confirm' ? await confirmDraft(deps, user, id) : await cancelDraft(deps, user, id);
    const conversation = deps.store.getConversation(message.conversationId);
    return json({ message, conversation });
  } catch (error) {
    return errorResponse(error);
  }
}
