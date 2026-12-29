import { getContext } from '@/server/context.ts';
import { errorResponse, json, requireUser } from '@/server/http.ts';

export async function GET(): Promise<Response> {
  try {
    await requireUser('analyst');
    const { store } = getContext();
    const conversations = store.listConversations().map((conversation) => {
      const last = store.lastMessage(conversation.id);
      return { ...conversation, preview: last?.text ?? '', lastAt: last?.createdAt ?? conversation.updatedAt };
    });
    return json({ conversations });
  } catch (error) {
    return errorResponse(error);
  }
}
