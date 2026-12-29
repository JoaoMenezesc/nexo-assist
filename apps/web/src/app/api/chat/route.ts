import { ChatError, sendEmployeeMessage } from '@/server/chat.ts';
import { chatDeps } from '@/server/deps.ts';
import { assertSameOrigin, errorResponse, readBody, requireUser } from '@/server/http.ts';

export const maxDuration = 60;

/**
 * Envia a mensagem do funcionário e devolve a resposta como Server-Sent Events:
 * as ações do agent aparecem conforme acontecem, e o texto chega em pedaços.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const user = await requireUser('employee');
    const body = await readBody(request);
    const conversationId = typeof body.conversationId === 'string' ? body.conversationId : '';
    const text = typeof body.text === 'string' ? body.text : '';
    const deps = chatDeps();
    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: unknown) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          } catch {
            // O navegador fechou a conexão. O turno segue até o fim e fica gravado.
          }
        };
        try {
          const result = await sendEmployeeMessage(deps, user, conversationId, text, (event) => {
            // O resultado completo vai no evento "done", já com o id da mensagem gravada.
            if (event.type !== 'final') send(event);
          });
          send({ type: 'done', agentMessage: result.agentMessage, conversation: result.conversation });
        } catch (error) {
          if (error instanceof ChatError) send({ type: 'error', code: error.code, message: error.message });
          else {
            console.error('[web] falha no chat', error);
            send({ type: 'error', code: 'interno', message: 'Não consegui responder agora. Tente de novo.' });
          }
        } finally {
          try {
            controller.close();
          } catch {
            // já fechado
          }
        }
      },
    });
    return new Response(stream, {
      headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
