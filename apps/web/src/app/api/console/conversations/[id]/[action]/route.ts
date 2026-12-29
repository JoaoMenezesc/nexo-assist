import { analystMessage, closeConversation, returnToAgent, takeConversation } from '@/server/chat.ts';
import { getContext } from '@/server/context.ts';
import { HttpError, assertSameOrigin, errorResponse, json, readBody, requireUser } from '@/server/http.ts';

export async function POST(request: Request, context: { params: Promise<{ id: string; action: string }> }): Promise<Response> {
  try {
    assertSameOrigin(request);
    const analyst = await requireUser('analyst');
    const { id, action } = await context.params;
    const { store } = getContext();
    switch (action) {
      case 'take':
        return json({ conversation: takeConversation(store, analyst, id) });
      case 'return':
        return json({ conversation: returnToAgent(store, analyst, id) });
      case 'close':
        return json({ conversation: closeConversation(store, analyst, id) });
      case 'message': {
        const body = await readBody(request);
        return json({ message: analystMessage(store, analyst, id, typeof body.text === 'string' ? body.text : '') });
      }
      default:
        throw new HttpError(404, 'Ação desconhecida.');
    }
  } catch (error) {
    return errorResponse(error);
  }
}
