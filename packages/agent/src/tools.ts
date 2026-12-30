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
  missingFact,
  SLA_TEXT,
} from '@nexo/domain';
import { DraftNotPendingError, executeDraft } from './drafts.ts';
import { TicketsRejectedError, TicketsUnavailableError } from './gateway.ts';
import { searchArticles } from './kb.ts';
import type { TurnSession } from './session.ts';
import { HANDOFF_REASONS, INTENTS } from './trace.ts';
import type { Draft, Handoff, Step } from './trace.ts';
import { toTicketView } from './views.ts';

const UNKNOWN = 'nao_informado';
const YES_NO_UNKNOWN = z.enum(['sim', 'nao', UNKNOWN]);

function known(value: z.infer<typeof YES_NO_UNKNOWN>): boolean | null {
  return value === UNKNOWN ? null : value === 'sim';
}

/** Perguntas do Anexo A, feitas só quando a resposta muda a prioridade. */
const QUESTIONS = {
  affected: { question: 'Isso acontece só com você ou com mais gente?', options: ['Só comigo', 'Minha equipe', 'Toda a empresa', 'Não sei'] },
  blocked: { question: 'Você consegue continuar trabalhando enquanto isso?', options: ['Sim, consigo', 'Não, parou tudo'] },
  deadlineToday: { question: 'Alguma reunião, entrega ou prazo de hoje depende disso?', options: ['Sim, tem hoje', 'Não, nada hoje'] },
};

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
    const stopped = blocked || 'falta_saber' in output;
    record(blocked ? 'bloqueado' : 'ok', output, stopped ? [label] : [label, ...extraLabels]);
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
  /** Uma pergunta por vez: se já há uma na tela, a segunda não entra. */
  function ask(question: string, options: string[]): boolean {
    if (session.attachments.some((attachment) => attachment.kind === 'options')) return false;
    session.attachments.push({ kind: 'options', question, options });
    return true;
  }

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
        // Quem pergunta do chamado sem dizer o número precisa escolher um: isso não depende de o modelo pedir a lista.
        const choosing = session.decision?.intent === 'consultar_chamado' && !/\b(INC|REQ)-\d+/i.test(session.userText);
        const show = (input.mostrar_lista || choosing) && open.length > 0;
        if (show) session.attachments.push({ kind: 'ticket_list', tickets: open });
        return {
          abertos: open.map((t) => ({ id: t.id, titulo: t.title, categoria: t.category, status: t.statusLabel, prazo_vencido: t.overdue, dias_sem_atualizacao: t.daysWithoutUpdate })),
          resolvidos_recentes: tickets
            .filter((t) => t.status === 'resolvido' && t.daysWithoutUpdate <= 7)
            .map((t) => ({ id: t.id, titulo: t.title, categoria: t.category, resolvido_ha_dias: t.daysWithoutUpdate })),
          lista_exibida: show,
          ...(show && { orientacao: 'A lista já está na tela para ele escolher. Não repita os chamados no texto.' }),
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
          // Com o chamado certo na tela, a lista para escolher sobra.
          session.attachments = session.attachments.filter((attachment) => attachment.kind !== 'ticket_list');
          session.attachments.push({ kind: 'ticket', ticket: view });
          return {
            id: view.id, titulo: view.title, descricao: view.description, categoria: view.category, prioridade: view.priority,
            status: view.statusLabel, equipe: view.assigneeTeam, prazo_da_prioridade: view.slaText,
            ultima_atualizacao: view.daysWithoutUpdate === 0 ? 'hoje' : `há ${view.daysWithoutUpdate} dia(s)`, prazo_vencido: view.overdue,
            orientacao: view.overdue ? 'Prazo vencido: explique o atraso e ofereça chamar um analista.' : 'Dentro do prazo.',
          };
        },
        ['calculou o prazo'],
      ),
  });

  /** Guarda o rascunho, mostra o card e devolve ao modelo o que ele precisa para explicar. */
  async function presentDraft(fields: Pick<Draft, 'action' | 'ticketId' | 'type' | 'title' | 'description' | 'category' | 'affected' | 'priority' | 'priorityReason' | 'updateText'>) {
    const previous = await session.drafts.pendingFor(session.conversationId);
    if (previous) await session.drafts.cancel(previous.id);
    const draft: Draft = {
      id: session.newDraftId(),
      conversationId: session.conversationId,
      status: 'pendente',
      createdTurn: session.turn,
      dueText: formatDue(dueDate(fields.priority, session.now), session.now),
      resultTicketId: null,
      ...fields,
    };
    await session.drafts.save(draft);
    session.attachments.push({ kind: 'draft', draft });
    session.effects.draftId = draft.id;
    return draft;
  }

  const SHOWN = 'O rascunho está na tela com os botões Confirmar, Editar e Cancelar. Peça para conferir, sem citar o número do rascunho nem repetir o conteúdo dele. Se havia um rascunho anterior, já foi cancelado sozinho. Nada foi gravado ainda: não diga que o chamado foi aberto ou atualizado.';

  const montarRascunho = createTool({
    id: 'montar_rascunho',
    description:
      'Monta o rascunho de um chamado NOVO e mostra ao funcionário para confirmar. NÃO grava nada. A prioridade e o prazo são calculados pelo sistema. Verifica duplicidade sozinha. Para acrescentar informação a um chamado que já existe, use montar_atualizacao.',
    inputSchema: z.object({
      tipo: z.enum(TICKET_TYPES).describe('INC quando algo parou de funcionar; REQ para pedido de acesso, equipamento ou software.'),
      titulo: z.string().max(100),
      descricao: z.string().max(1500).describe('Relato para o analista, só com o que o funcionário contou: o que acontece, desde quando, mensagem de erro, sistema, o que já foi tentado. Não escreva o que ele não disse, nem que algo não foi informado, nem nome e e-mail, que o chamado já traz.'),
      categoria: z.enum(CATEGORIES),
      afetados: z.enum([...AFFECTED, UNKNOWN]).describe('Quem é afetado. nao_informado se ele não contou; eu se ele respondeu que não sabe.'),
      trabalho_parado: YES_NO_UNKNOWN.describe('sim se impede o trabalho; nao se ele contou que consegue seguir de outro jeito ou que não tem pressa; nao_informado se ele não falou disso. Não deduza.'),
      compromisso_no_mesmo_dia: YES_NO_UNKNOWN.describe('sim se ele citou reunião, entrega ou prazo hoje que depende disso; nao se ele contou que não há ou que não tem pressa; nao_informado se ele não falou disso. Não deduza.'),
    }),
    execute: async (input) =>
      step(
        session,
        'montar_rascunho',
        'verificou duplicidade',
        input,
        async () => {
          const duplicate = findDuplicate({ title: input.titulo, description: input.descricao, category: input.categoria }, await session.tickets.list(), session.now);
          if (duplicate) {
            const { ticket, suggestion } = duplicate;
            return {
              bloqueado: true,
              motivo: `Já existe o chamado ${ticket.id} ("${ticket.title}") sobre o mesmo problema${suggestion === 'reabrir' ? ', resolvido há menos de 7 dias' : ''}.`,
              orientacao: `Não abra outro. Diga isso ao funcionário e use montar_atualizacao com chamado_id="${ticket.id}" para ${suggestion === 'reabrir' ? 'reabrir com' : 'acrescentar'} o relato de agora. Se ele disser que é outro problema, peça o que diferencia e descreva isso no título.`,
            };
          }
          const affected = input.afetados === UNKNOWN ? null : input.afetados;
          const facts = { type: input.tipo, affected, blocked: known(input.trabalho_parado), deadlineToday: known(input.compromisso_no_mesmo_dia) };
          const missing = missingFact(facts);
          if (missing || affected === null) {
            const { question, options } = QUESTIONS[missing ?? 'affected'];
            ask(question, options);
            return {
              falta_saber: question,
              orientacao: 'A pergunta já está na tela com os botões, porque a resposta muda a prioridade. O rascunho ainda não foi montado. Escreva uma frase com o que você encontrou, sem repetir a pergunta.',
            };
          }
          // O que ainda é desconhecido aqui não muda o resultado, então o valor assumido é indiferente.
          const { priority, reason } = classifyPriority({ ...facts, affected, blocked: facts.blocked ?? false, deadlineToday: facts.deadlineToday ?? false });
          const draft = await presentDraft({
            action: 'criar', ticketId: null, updateText: null, type: input.tipo, title: input.titulo, description: input.descricao,
            category: input.categoria, affected, priority, priorityReason: reason,
          });
          return {
            rascunho_id: draft.id,
            prioridade: priority,
            motivo_da_prioridade: reason,
            prazo_de_resposta: `${SLA_TEXT[priority]} (até ${draft.dueText})`,
            orientacao: `${SHOWN} Explique em uma frase a prioridade e o prazo.${priority === 'Crítica' ? ' Por ser crítico, um analista assume a conversa assim que o funcionário confirmar.' : ''}`,
          };
        },
        ['classificou a prioridade', 'consultou o SLA', 'montou o rascunho'],
      ),
  });

  const montarAtualizacao = createTool({
    id: 'montar_atualizacao',
    description:
      'Monta o rascunho para acrescentar informação a um chamado do funcionário e mostra para confirmar. NÃO grava nada. Serve para chamado aberto e para chamado resolvido há até 7 dias, que é reaberto. A prioridade do chamado não muda, então não pergunte sobre impacto nem urgência.',
    inputSchema: z.object({
      chamado_id: z.string().regex(/^(INC|REQ)-\d+$/i),
      texto_da_atualizacao: z.string().max(1500).describe('A informação nova, fiel ao que o funcionário escreveu.'),
    }),
    execute: async (input) =>
      step(
        session,
        'montar_atualizacao',
        `consultou o ${input.chamado_id.toUpperCase()}`,
        input,
        async () => {
          const ticket = await session.tickets.get(input.chamado_id.toUpperCase());
          if (!ticket) return { bloqueado: true, motivo: 'Chamado não encontrado entre os chamados deste funcionário.' };
          if (ticket.status === 'cancelado') return { bloqueado: true, motivo: 'Chamado cancelado não pode ser atualizado. Ofereça abrir um novo.' };
          const action = isOpen(ticket.status) ? 'atualizar' : 'reabrir';
          const draft = await presentDraft({
            action, ticketId: ticket.id, updateText: input.texto_da_atualizacao, type: ticket.type, title: ticket.title, description: ticket.description,
            category: ticket.category, affected: ticket.affected, priority: ticket.priority, priorityReason: 'Prioridade do chamado existente.',
          });
          return { rascunho_id: draft.id, acao: action, orientacao: SHOWN };
        },
        ['montou o rascunho'],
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
    description: 'Mostra uma pergunta com respostas rápidas em botões. Use quando faltar uma informação com poucas respostas possíveis (sistema operacional, qual chamado, sim ou não). Quem é afetado, trabalho parado e compromisso hoje quem pergunta é montar_rascunho. Uma pergunta por vez.',
    inputSchema: z.object({
      pergunta: z.string().max(120),
      opcoes: z.array(z.string().max(40)).min(2).max(4),
    }),
    execute: async (input) => {
      if (!ask(input.pergunta, input.opcoes)) return { exibido: false, orientacao: 'Já há uma pergunta na tela. Faça uma por vez.' };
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
    montar_atualizacao: montarAtualizacao,
    confirmar_rascunho: confirmarRascunho,
    perguntar_com_opcoes: perguntarComOpcoes,
    transferir_para_analista: transferirParaAnalista,
  };
}
