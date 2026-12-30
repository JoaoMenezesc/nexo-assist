import type { TurnSession } from './session.ts';
import { performHandoff } from './tools.ts';
import type { GuardNote } from './trace.ts';

/**
 * Conferências feitas em código depois da resposta do modelo. O modelo pode escrever uma
 * coisa e não fazer; estas regras comparam o texto com o que as ferramentas executaram.
 */

const CLAIMS_TICKET_WRITTEN =
  /\b(abri|criei|registrei|reabri|atualizei)\b[^.!?\n]{0,40}\b(chamado|INC-|REQ-)|\bchamado\b[^.!?\n]{0,30}\b(foi|está|esta)\s+(aberto|criado|registrado|atualizado|reaberto)\b|\b(acrescentei|adicionei|inclu[ií])\b[^.!?\n]{0,40}\bao chamado\b/i;
const CLAIMS_HANDOFF =
  /\b(transferi|encaminhei|chamei|acionei|avisei)\b[^.!?\n]{0,50}\b(analista|atendente|suporte|equipe|plant[aã]o)\b|\bum analista (vai|ir[aá]) (assumir|te atender|entrar)\b/i;

/** "Ainda não abri o chamado" fala de gravação e está certo: frase com negação não conta como promessa. */
function claims(pattern: RegExp, text: string): boolean {
  return text.split(/(?<=[.!?:;])\s+|\n+/).some((sentence) => pattern.test(sentence) && !/\b(n[ãa]o|nada|nenhum|sem)\b/i.test(sentence));
}

export interface GuardConfig {
  /** Abaixo disso o agent não decide sozinho. */
  minConfidence: number;
}

export const DEFAULT_GUARDS: GuardConfig = { minConfidence: 0.5 };

export async function applyGuards(session: TurnSession, modelText: string, config: GuardConfig): Promise<{ text: string; guards: GuardNote[] }> {
  const guards: GuardNote[] = [];
  let text = modelText.trim();
  const wroteTicket = session.effects.createdTicketId !== null || session.effects.updatedTicketId !== null;

  if (!session.decision) {
    guards.push({ code: 'decisao_ausente', message: 'O modelo respondeu sem registrar a decisão. A resposta foi mantida, mas sem grau de segurança.' });
  }

  // 1. Disse que gravou, mas nenhuma ferramenta gravou.
  if (claims(CLAIMS_TICKET_WRITTEN, text) && !wroteTicket) {
    guards.push({ code: 'promessa_sem_acao', message: `O texto dizia que um chamado foi aberto ou atualizado, mas nada foi gravado. O texto foi substituído. Original: "${text.slice(0, 300)}"` });
    text = session.effects.draftId
      ? 'Montei o rascunho acima. Ele só vira chamado depois que você confirmar.'
      : 'Ainda não gravei nada no sistema de chamados. Me diga o que você precisa e eu monto o rascunho para você conferir.';
  }

  // 2. Disse que chamou um analista, mas não chamou: cumpre o que foi dito.
  if (claims(CLAIMS_HANDOFF, text) && !session.effects.handoff) {
    await performHandoff(session, {
      reason: 'pedido',
      summary: `Transferência feita pela conferência automática. Última mensagem do funcionário: "${session.userText.slice(0, 300)}". Entendimento do agent: ${session.decision?.understanding ?? 'não registrado'}.`,
      ticketId: null,
      confidence: session.decision?.confidence ?? null,
      team: 'Suporte N1',
    });
    guards.push({ code: 'promessa_sem_acao', message: 'O texto dizia que um analista foi chamado sem a ferramenta ter sido usada. A transferência foi feita pelo código.' });
  }

  // 3. Pouca segurança e nenhuma transferência: não deixa o agent decidir sozinho.
  if (session.decision && session.decision.confidence < config.minConfidence && !session.effects.handoff && !wroteTicket) {
    const pending = session.effects.draftId ? await session.drafts.get(session.effects.draftId) : null;
    if (pending) await session.drafts.cancel(pending.id);
    session.attachments = session.attachments.filter((attachment) => attachment.kind === 'ticket');
    await performHandoff(session, {
      reason: 'inseguranca',
      summary: `O agent não teve segurança (${Math.round(session.decision.confidence * 100)}%). Entendeu: ${session.decision.understanding} Motivo: ${session.decision.reason} Última mensagem do funcionário: "${session.userText.slice(0, 300)}".`,
      ticketId: null,
      confidence: session.decision.confidence,
      team: 'Suporte N1',
    });
    guards.push({ code: 'baixa_confianca', message: `Confiança de ${Math.round(session.decision.confidence * 100)}%, abaixo do mínimo de ${Math.round(config.minConfidence * 100)}%. A conversa foi para um analista.` });
    text = 'Não tenho segurança para resolver isso sozinho, então chamei um analista. Ele recebe o resumo da nossa conversa e continua por aqui.';
  }

  if (text.length === 0) {
    guards.push({ code: 'resposta_vazia', message: 'O modelo não escreveu texto. Foi usada uma resposta padrão.' });
    text = session.effects.handoff
      ? 'Chamei um analista. Ele recebe o resumo da nossa conversa e continua por aqui.'
      : session.attachments.length > 0
        ? 'Veja abaixo.'
        : 'Não consegui concluir. Pode repetir com outras palavras?';
  }
  return { text, guards };
}
