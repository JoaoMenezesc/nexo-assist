import { Agent } from '@mastra/core/agent';
import type { MastraModelConfig } from '@mastra/core/llm';
import { DEFAULT_GUARDS, applyGuards } from './guards.ts';
import type { GuardConfig } from './guards.ts';
import { INSTRUCTIONS, turnContext } from './prompt.ts';
import type { TurnSession } from './session.ts';
import { buildTools } from './tools.ts';
import type { TurnEvent, TurnResult, Usage } from './trace.ts';

export interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface RunTurnOptions {
  session: TurnSession;
  /** Mensagens anteriores da conversa, da mais antiga para a mais nova, sem a mensagem atual. */
  history: HistoryMessage[];
  model: MastraModelConfig;
  modelName: string;
  guards?: GuardConfig;
  maxSteps?: number;
  onEvent?: (event: TurnEvent) => void;
}

const TOOL_ACTIVITY: Record<string, string> = {
  registrar_decisao: 'entendendo o pedido',
  buscar_central_de_ajuda: 'buscando na central de ajuda',
  listar_meus_chamados: 'consultando seus chamados',
  consultar_chamado: 'consultando o chamado',
  montar_rascunho: 'montando o rascunho',
  montar_atualizacao: 'montando a atualização',
  confirmar_rascunho: 'gravando no sistema de chamados',
  perguntar_com_opcoes: 'preparando a pergunta',
  transferir_para_analista: 'chamando um analista',
};

/**
 * Um turno do agent: uma mensagem do funcionário entra, uma resposta com o registro das
 * decisões sai. O Mastra cuida do laço modelo → ferramenta → modelo; o que é regra do
 * service desk está nas ferramentas e nas guardas.
 */
export async function runTurn(options: RunTurnOptions): Promise<TurnResult> {
  const { session, history, onEvent } = options;
  const started = Date.now();
  const emit = (event: TurnEvent) => onEvent?.(event);

  const agent = new Agent({
    id: 'nexo-assist',
    name: 'Nexo Assist',
    // O texto fixo (ferramentas e instruções) se repete a cada passo: marcar o cache na Anthropic
    // reduz custo e espera. Outros provedores ignoram esta opção.
    instructions: {
      role: 'system',
      content: INSTRUCTIONS,
      providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
    },
    model: options.model,
    tools: buildTools(session),
  });

  const pendingDraft = await session.drafts.pendingFor(session.conversationId);
  const messages = [
    ...history,
    {
      role: 'user' as const,
      content: `<contexto>\n${turnContext(session.employee, session.now, pendingDraft)}\n</contexto>\n\n${session.userText}`,
    },
  ];

  // Só o texto do último passo é a resposta. Se o modelo escrever antes de usar uma ferramenta
  // ("vou consultar..."), esse trecho é trocado quando a resposta de verdade começa.
  let modelText = '';
  let toolSinceText = false;
  let usage: Usage | null = null;
  let failed = false;
  let seenSteps = 0;
  let decisionSent = false;

  try {
    const stream = await agent.stream(messages, {
      maxSteps: options.maxSteps ?? 8,
      // Tetos: as respostas são curtas, e ninguém espera um minuto por uma no chat.
      modelSettings: { maxOutputTokens: 4000, timeout: { totalMs: 45_000 } },
    });
    for await (const chunk of stream.fullStream) {
      if (chunk.type === 'text-delta') {
        if (toolSinceText && modelText !== '') {
          modelText = '';
          emit({ type: 'text-reset' });
        }
        toolSinceText = false;
        modelText += chunk.payload.text;
        emit({ type: 'delta', text: chunk.payload.text });
      } else if (chunk.type === 'tool-call') {
        toolSinceText = true;
        emit({ type: 'activity', label: TOOL_ACTIVITY[chunk.payload.toolName] ?? 'trabalhando' });
      } else if (chunk.type === 'tool-result') {
        if (session.decision && !decisionSent) {
          decisionSent = true;
          emit({ type: 'decision', decision: session.decision });
        }
        for (; seenSteps < session.steps.length; seenSteps += 1) {
          const step = session.steps[seenSteps];
          if (step) emit({ type: 'step', step });
        }
      } else if (chunk.type === 'error') {
        throw chunk.payload.error instanceof Error ? chunk.payload.error : new Error(String(chunk.payload.error));
      }
    }
    const total = await stream.usage;
    usage = { inputTokens: total.inputTokens ?? 0, outputTokens: total.outputTokens ?? 0 };
  } catch (error) {
    failed = true;
    console.error('[agent] falha no modelo', error);
  }

  let text: string;
  let guards: TurnResult['guards'];
  if (failed) {
    // Se uma ferramenta já gravou ou transferiu antes da falha, isso precisa ser dito.
    const done = session.effects.createdTicketId ?? session.effects.updatedTicketId;
    text = done
      ? `O chamado ${done} foi gravado, mas tive um problema ao terminar a resposta. Pode seguir por aqui.`
      : session.effects.handoff
        ? 'Chamei um analista, que continua por aqui.'
        : 'Tive um problema para responder agora e não fiz nenhuma alteração. Tente de novo em instantes ou peça um analista.';
    guards = [{ code: 'falha_do_modelo', message: 'A chamada ao modelo falhou. Resposta padrão, montada a partir do que as ferramentas já tinham feito.' }];
  } else {
    ({ text, guards } = await applyGuards(session, modelText, options.guards ?? DEFAULT_GUARDS));
  }

  const result: TurnResult = {
    text,
    decision: session.decision,
    steps: session.steps,
    attachments: session.attachments,
    handoff: session.effects.handoff,
    guards,
    usage,
    model: options.modelName,
    durationMs: Date.now() - started,
  };
  emit({ type: 'final', result });
  return result;
}
