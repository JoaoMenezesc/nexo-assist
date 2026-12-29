import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import {
  AFFECTED,
  CATEGORIES,
  TICKET_TYPES,
  classifyPriority,
  dueDate,
  findDuplicate,
  formatDue,
  isOpen,
  SLA_TEXT,
} from '@nexo/domain';
import { DraftNotPendingError, executeDraft } from './drafts.ts';
import { TicketsRejectedError, TicketsUnavailableError } from './gateway.ts';
import { searchArticles } from './kb.ts';
import type { TurnSession } from './session.ts';
import { HANDOFF_REASONS, INTENTS } from './trace.ts';
import type { Draft, Handoff, Step } from './trace.ts';
import { toTicketView } from './views.ts';

const UNAVAILABLE = {
  erro: 'sistema_de_chamados_indisponivel',
  orientacao:
    'O sistema de chamados não respondeu depois de várias tentativas. Diga isso ao funcionário, não invente dados e ofereça tentar de novo em instantes ou chamar um analista.',
};

function short(value: unknown, max = 400): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * Executa o corpo de uma ferramenta e registra o passo para o painel de decisões.
 * Erro vira resultado para o modelo, e não exceção: assim ele consegue explicar a falha.
 */
async function step<T extends object>(
  session: TurnSession,
  tool: string,
  label: string,
  input: unknown,
  run: () => Promise<T>,
  extraLabels: string[] = [],
): Promise<T | { erro: string; orientacao?: string }> {
  const started = Date.now();
  session.retries = 0;
  const record = (status: Step['status'], output: unknown, labels: string[]) => {
    labels.forEach((text, index) => {
      session.steps.push({
        id: session.newId(),
        tool,
        label: text,
        input: index === 0 ? short(input) : '',
        output: index === 0 ? short(output) : '',
        status,
        durationMs: index === 0 ? Date.now() - started : 0,
        retries: index === 0 ? session.retries : 0,
      });
    });
  };
  try {
    const output = await run();
    const blocked = 'bloqueado' in output;
    record(blocked ? 'bloqueado' : 'ok', output, blocked ? [label] : [label, ...extraLabels]);
    return output;
  } catch (error) {
    if (error instanceof TicketsUnavailableError) {
      record('erro', UNAVAILABLE, [label]);
      return UNAVAILABLE;
    }
    const message = error instanceof TicketsRejectedError || error instanceof DraftNotPendingError ? error.message : 'Falha inesperada na ferramenta.';
    if (!(error instanceof TicketsRejectedError) && !(error instanceof DraftNotPendingError)) console.error(`[agent] ${tool}`, error);
    record('erro', { erro: message }, [label]);
    return { erro: message };
  }
}

function teamFor(reason: Handoff['reason']): string {
  return reason === 'critico' || reason === 'vencido' ? 'Suporte N2' : 'Suporte N1';
}

export async function performHandoff(session: TurnSession, handoff: Handoff): Promise<void> {
  if (handoff.ticketId) {
    // O registro no chamado é um complemento: se o legado estiver fora, a transferência segue.
    await session.tickets.transfer(handoff.ticketId, handoff.team, handoff.summary).catch(() => undefined);
  }
  await session.handoff.transfer(session.conversationId, handoff);
  session.effects.handoff = handoff;
}

/**
 * As ferramentas são criadas para um turno, em volta da sessão. Nenhuma recebe o id do
 * funcionário como argumento: `session.tickets` já está preso a quem fez login.
 */
export function buildTools(session: TurnSession) {
  const registrarDecisao = createTool({
    id: 'registrar_decisao',
    description:
      'Registra o que você entendeu do pedido e o caminho que vai seguir. Chame SEMPRE primeiro, em toda mensagem, antes de qualquer outra ferramenta ou resposta.',
    inputSchema: z.object({
      entendimento: z.string().describe('Uma frase: o que o funcionário quer ou relata.'),
      intencao: z.enum(INTENTS),
      confianca: z.number().min(0).max(1).describe('Quão seguro você está de ter entendido e de saber o que fazer, de 0 a 1. Use abaixo de 0.5 quando o pedido for ambíguo, contraditório ou fora do que as regras cobrem.'),
      justificativa: z.string().describe('Uma frase: por que este caminho, citando a regra ou o fato que decidiu.'),
    }),
    execute: async (input) => {
      session.decision = {
        understanding: input.entendimento,
        intent: input.intencao,
        confidence: input.confianca,
        reason: input.justificativa,
      };
      return { registrado: true };
    },
  });

  const buscarCentralDeAjuda = createTool({
    id: 'buscar_central_de_ajuda',
    description: 'Busca artigos da central de ajuda de TI. Use antes de abrir chamado para dúvida ou problema que possa ter solução conhecida.',
    inputSchema: z.object({ consulta: z.string().describe('Palavras do problema, por exemplo "vpn erro 809".') }),
    execute: async (input) =>
      step(session, 'buscar_central_de_ajuda', 'buscou na central de ajuda', input, async () => {
        const hits = searchArticles(input.consulta, session.articles);
        return {
          artigos: hits.map((hit) => ({ id: hit.id, titulo: hit.title, texto: hit.body })),
          orientacao: hits.length === 0 ? 'Nenhum artigo encontrado. Não invente procedimento.' : 'Confira as condições do artigo (sistema, versão) antes de recomendar.',
        };
      }),
  });

  const listarMeusChamados = createTool({
    id: 'listar_meus_chamados',
    description:
      'Lista os chamados do funcionário logado (abertos e os resolvidos recentemente). Use para consultar status sem o número e para verificar duplicidade. Com mostrar_lista=true, a interface exibe os abertos para o funcionário escolher um.',
    inputSchema: z.object({
      mostrar_lista: z.boolean().describe('true quando o funcionário precisa escolher sobre qual chamado quer falar.'),
    }),
    execute: async (input) =>
      step(session, 'listar_meus_chamados', 'consultou seus chamados', input, async () => {
        const tickets = (await session.tickets.list()).map((ticket) => toTicketView(ticket, session.now));
        const open = tickets.filter((ticket) => isOpen(ticket.status));
        if (input.mostrar_lista && open.length > 0) session.attachments.push({ kind: 'ticket_list', tickets: open });
        return {
          abertos: open.map((t) => ({ id: t.id, titulo: t.title, categoria: t.category, status: t.statusLabel, prazo_vencido: t.overdue, dias_sem_atualizacao: t.daysWithoutUpdate })),
          resolvidos_recentes: tickets
            .filter((t) => t.status === 'resolvido' && t.daysWithoutUpdate <= 7)
            .map((t) => ({ id: t.id, titulo: t.title, categoria: t.category, resolvido_ha_dias: t.daysWithoutUpdate })),
          lista_exibida: input.mostrar_lista && open.length > 0,
        };
      }),
  });

  const consultarChamado = createTool({
    id: 'consultar_chamado',
    description: 'Consulta um chamado do funcionário pelo número (INC-12345 ou REQ-12345), calcula o prazo e exibe o card na interface.',
    inputSchema: z.object({ id: z.string().regex(/^(INC|REQ)-\d+$/i) }),
    execute: async (input) =>
      step(
        session,
        'consultar_chamado',
        `consultou o ${input.id.toUpperCase()}`,
        input,
        async () => {
          const ticket = await session.tickets.get(input.id.toUpperCase());
          if (!ticket) {
            return { bloqueado: true, motivo: 'Não existe chamado com esse número entre os chamados deste funcionário. Não confirme nem negue que o número existe para outra pessoa.' };
          }
          const view = toTicketView(ticket, session.now);
          session.attachments.push({ kind: 'ticket', ticket: view });
          return {
            id: view.id, titulo: view.title, descricao: view.description, categoria: view.category, prioridade: view.priority,
            status: view.statusLabel, equipe: view.assigneeTeam, prazo_da_prioridade: view.slaText,
            dias_sem_atualizacao: view.daysWithoutUpdate, prazo_vencido: view.overdue,
            orientacao: view.overdue ? 'Prazo vencido: explique o atraso e ofereça chamar um analista.' : 'Dentro do prazo.',
          };
        },
        ['calculou o prazo'],
      ),
  });

  const draftInput = z.object({
    acao: z.enum(['criar', 'atualizar']).describe('"atualizar" para acrescentar informação a um chamado que já existe (aberto, ou resolvido há até 7 dias, que será reaberto).'),
    chamado_id: z.string().optional().describe('Obrigatório em "atualizar".'),
    texto_da_atualizacao: z.string().optional().describe('Obrigatório em "atualizar": a informação nova, nas palavras do funcionário.'),
    tipo: z.enum(TICKET_TYPES).describe('INC quando algo parou de funcionar; REQ para pedido de acesso, equipamento ou software.'),
    titulo: z.string().max(100),
    descricao: z.string().max(1500).describe('Descrição completa para o analista: o que acontece, desde quando, mensagem de erro, sistema e o que já foi tentado.'),
    categoria: z.enum(CATEGORIES),
    afetados: z.enum(AFFECTED).describe('Quem é afetado. Pergunte ao funcionário se ele não disse.'),
    trabalho_parado: z.boolean().describe('true se o problema impede o trabalho; false se atrapalha mas existe alternativa.'),
    compromisso_no_mesmo_dia: z.boolean().describe('true se há reunião, entrega ou prazo hoje que depende disso.'),
  });

  const montarRascunho = createTool({
    id: 'montar_rascunho',
    description:
      'Monta o rascunho de um chamado novo ou de uma atualização e mostra ao funcionário para confirmar. NÃO grava nada. A prioridade e o prazo são calculados pelo sistema a partir de afetados, trabalho_parado e compromisso_no_mesmo_dia. Verifica duplicidade sozinha.',
    inputSchema: draftInput,
    execute: async (input) =>
      step(
        session,
        'montar_rascunho',
        input.acao === 'criar' ? 'verificou duplicidade' : `consultou o ${(input.chamado_id ?? '').toUpperCase()}`,
        input,
        async () => {
          const classification = classifyPriority({
            type: input.tipo,
            affected: input.afetados,
            blocked: input.trabalho_parado,
            deadlineToday: input.compromisso_no_mesmo_dia,
          });
          let action: Draft['action'] = input.acao;
          let ticketId: string | null = null;
          let base = { type: input.tipo, title: input.titulo, description: input.descricao, category: input.categoria, affected: input.afetados, priority: classification.priority };

          if (input.acao === 'criar') {
            const duplicate = findDuplicate({ title: input.titulo, description: input.descricao, category: input.categoria }, await session.tickets.list(), session.now);
            if (duplicate) {
              return {
                bloqueado: true,
                motivo: `Já existe o chamado ${duplicate.ticket.id} ("${duplicate.ticket.title}") sobre o mesmo problema.`,
                orientacao:
                  duplicate.suggestion === 'atualizar'
                    ? `Não abra outro. Diga isso ao funcionário e monte o rascunho com acao="atualizar" e chamado_id="${duplicate.ticket.id}". Se ele disser que é outro problema, peça o que diferencia e descreva isso no título.`
                    : `Ele foi resolvido há menos de 7 dias. Ofereça reabrir: monte o rascunho com acao="atualizar" e chamado_id="${duplicate.ticket.id}".`,
              };
            }
          } else {
            if (!input.chamado_id || !input.texto_da_atualizacao) {
              return { bloqueado: true, motivo: 'Para atualizar, informe chamado_id e texto_da_atualizacao.' };
            }
            const ticket = await session.tickets.get(input.chamado_id.toUpperCase());
            if (!ticket) return { bloqueado: true, motivo: 'Chamado não encontrado entre os chamados deste funcionário.' };
            if (ticket.status === 'cancelado') return { bloqueado: true, motivo: 'Chamado cancelado não pode ser atualizado. Ofereça abrir um novo.' };
            action = isOpen(ticket.status) ? 'atualizar' : 'reabrir';
            ticketId = ticket.id;
            // Atualização não reclassifica: o card mostra os dados do chamado que já existe.
            base = { type: ticket.type, title: ticket.title, description: ticket.description, category: ticket.category, affected: ticket.affected, priority: ticket.priority };
          }

          const previous = await session.drafts.pendingFor(session.conversationId);
          if (previous) await session.drafts.cancel(previous.id);

          const draft: Draft = {
            id: `D-${session.newId().slice(0, 3).toUpperCase()}`,
            conversationId: session.conversationId,
            action,
            status: 'pendente',
            createdTurn: session.turn,
            ticketId,
            ...base,
            priorityReason: action === 'criar' ? classification.reason : 'Prioridade do chamado existente.',
            dueText: formatDue(dueDate(base.priority, session.now), session.now),
            updateText: input.texto_da_atualizacao ?? null,
            resultTicketId: null,
          };
          await session.drafts.save(draft);
          session.attachments.push({ kind: 'draft', draft });
          session.effects.draftId = draft.id;
          return {
            rascunho_id: draft.id,
            acao: draft.action,
            prioridade: draft.priority,
            motivo_da_prioridade: draft.priorityReason,
            prazo_de_resposta: `${SLA_TEXT[draft.priority]} (até ${draft.dueText})`,
            orientacao:
              'O rascunho está na tela com os botões Confirmar, Editar e Cancelar. Explique em uma frase a prioridade e o prazo e peça para conferir. Nada foi gravado ainda: não diga que o chamado foi aberto.' +
              (draft.priority === 'Crítica' ? ' Por ser crítico, um analista assume a conversa assim que o funcionário confirmar.' : ''),
          };
        },
        input.acao === 'criar' ? ['classificou a prioridade', 'consultou o SLA', 'montou o rascunho'] : ['montou o rascunho'],
      ),
  });

  const confirmarRascunho = createTool({
    id: 'confirmar_rascunho',
    description:
      'Grava no sistema de chamados o rascunho que o funcionário já viu. Use SOMENTE quando ele confirmar por escrito, em mensagem posterior à do rascunho ("pode criar", "confirmo"). O sistema recusa se o rascunho foi montado nesta mesma mensagem.',
    inputSchema: z.object({ rascunho_id: z.string() }),
    execute: async (input) =>
      step(session, 'confirmar_rascunho', 'gravou no sistema de chamados', input, async () => {
        const draft = await session.drafts.get(input.rascunho_id);
        if (!draft || draft.conversationId !== session.conversationId) return { bloqueado: true, motivo: 'Rascunho não encontrado nesta conversa.' };
        if (draft.createdTurn >= session.turn) {
          return { bloqueado: true, motivo: 'O funcionário ainda não viu este rascunho. Mostre e espere a confirmação dele na próxima mensagem.' };
        }
        const result = await executeDraft(session, draft);
        if (draft.action === 'criar') session.effects.createdTicketId = result.ticket.id;
        else session.effects.updatedTicketId = result.ticket.id;
        if (result.handoff) session.effects.handoff = result.handoff;
        session.attachments.push({ kind: 'ticket', ticket: toTicketView(result.ticket, session.now) });
        return { gravado: true, chamado_id: result.ticket.id, mensagem_sugerida: result.text };
      }),
  });

  const perguntarComOpcoes = createTool({
    id: 'perguntar_com_opcoes',
    description: 'Mostra uma pergunta com respostas rápidas em botões. Use quando faltar uma informação com poucas respostas possíveis (quem é afetado, sistema operacional, sim ou não). Uma pergunta por vez.',
    inputSchema: z.object({
      pergunta: z.string().max(120),
      opcoes: z.array(z.string().max(40)).min(2).max(4),
    }),
    execute: async (input) => {
      session.attachments.push({ kind: 'options', question: input.pergunta, options: input.opcoes });
      return { exibido: true, orientacao: 'A pergunta já aparece em destaque com os botões. Não repita a pergunta nem as opções no texto.' };
    },
  });

  const transferirParaAnalista = createTool({
    id: 'transferir_para_analista',
    description:
      'Transfere a conversa para um analista humano. Use quando o funcionário pedir, em caso crítico, em chamado com prazo vencido (depois de ele aceitar) ou quando você não tiver segurança. Depois disso você não responde mais nesta conversa até o analista devolver.',
    inputSchema: z.object({
      motivo: z.enum(HANDOFF_REASONS),
      resumo: z.string().max(800).describe('Resumo para o analista não precisar reler a conversa: quem é, o que relatou, o que já foi feito e o que falta.'),
      chamado_id: z.string().optional().describe('Chamado sobre o qual é a conversa, se houver.'),
    }),
    execute: async (input) =>
      step(session, 'transferir_para_analista', 'chamou um analista', input, async () => {
        const handoff: Handoff = {
          reason: input.motivo,
          summary: input.resumo,
          ticketId: input.chamado_id ? input.chamado_id.toUpperCase() : null,
          confidence: session.decision?.confidence ?? null,
          team: teamFor(input.motivo),
        };
        await performHandoff(session, handoff);
        return { transferido: true, equipe: handoff.team, orientacao: 'Avise o funcionário, em uma frase, que um analista vai assumir e que o resumo já foi enviado.' };
      }),
  });

  return {
    registrar_decisao: registrarDecisao,
    buscar_central_de_ajuda: buscarCentralDeAjuda,
    listar_meus_chamados: listarMeusChamados,
    consultar_chamado: consultarChamado,
    montar_rascunho: montarRascunho,
    confirmar_rascunho: confirmarRascunho,
    perguntar_com_opcoes: perguntarComOpcoes,
    transferir_para_analista: transferirParaAnalista,
  };
}
