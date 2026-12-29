import { TicketsUnavailableError, toTicketView } from '@nexo/agent';
import { getContext } from '@/server/context.ts';
import { HttpError, errorResponse, json, requireUser } from '@/server/http.ts';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const analyst = await requireUser('analyst');
    const { id } = await context.params;
    const { store, gateway } = getContext();
    const conversation = store.getConversation(id);
    if (!conversation) throw new HttpError(404, 'Conversa não encontrada.');

    // O painel de chamados é complemento: se o legado estiver fora, a conversa abre mesmo assim.
    let tickets: ReturnType<typeof toTicketView>[] | null = null;
    try {
      const now = new Date();
      tickets = (await gateway.forActor({ id: analyst.id, role: 'analyst' }).list(conversation.employeeId)).map((ticket) => toTicketView(ticket, now));
    } catch (error) {
      if (!(error instanceof TicketsUnavailableError)) throw error;
    }
    return json({ conversation, messages: store.listMessages(id), tickets });
  } catch (error) {
    return errorResponse(error);
  }
}
