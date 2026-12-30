import { describe, expect, it } from 'vitest';
import type { ActorTickets, TicketsGateway } from '@nexo/agent';
import { createWorld, decide, scriptedModel } from '../../../packages/agent/test/helpers.ts';
import type { ScriptedStep } from '../../../packages/agent/test/helpers.ts';
import { decodeSession, encodeSession } from '../src/server/auth.ts';
import type { SessionUser } from '../src/server/auth.ts';
import { ChatError, analystMessage, closeConversation, confirmDraft, getOrCreateConversation, returnToAgent, sendEmployeeMessage, takeConversation } from '../src/server/chat.ts';
import type { ChatDeps } from '../src/server/chat.ts';
import { Store } from '../src/server/store.ts';

const ana: SessionUser = { id: 'e-ana', name: 'Ana Souza', email: 'ana.souza@nexo.com.br', department: 'Financeiro', role: 'employee', team: null };
const carla: SessionUser = { id: 'e-carla', name: 'Carla Mendes', email: 'carla.mendes@nexo.com.br', department: 'Comercial', role: 'employee', team: null };
const rafael: SessionUser = { id: 'a-rafael', name: 'Rafael Lima', email: 'rafael.lima@nexo.com.br', department: 'TI', role: 'analyst', team: 'Suporte N2' };

function setup(steps: ScriptedStep[], messageLimit = 30) {
  const world = createWorld();
  const store = new Store(':memory:');
  const gateway: TicketsGateway = {
    forActor: (actor): ActorTickets => world.session('', 1, actor.id).tickets,
    findEmployee: async () => null,
    findEmployeeByEmail: async () => null,
  };
  const deps: ChatDeps = {
    store, gateway,
    config: { model: scriptedModel(steps), modelName: 'simulado', minConfidence: 0.5, messageLimit, maxMessageLength: 1000, historySize: 16 },
  };
  return { world, store, deps };
}

const draftCall = {
  tool: 'montar_rascunho',
  args: { acao: 'criar', tipo: 'REQ', titulo: 'Teclado novo', descricao: 'Teclado com teclas falhando.', categoria: 'Hardware', afetados: 'eu', trabalho_parado: false, compromisso_no_mesmo_dia: false },
};

describe('conversa do funcionário', () => {
  it('guarda a resposta com o registro das decisões e retoma a mesma conversa depois', async () => {
    const { store, deps } = setup([{ calls: [decide('tirar_duvida')] }, { text: 'O service desk atende das 8h às 18h.' }]);
    const conversation = getOrCreateConversation(store, ana);
    const result = await sendEmployeeMessage(deps, ana, conversation.id, 'Qual o horário?');
    expect(result.agentMessage?.trace?.decision?.intent).toBe('tirar_duvida');
    expect(getOrCreateConversation(store, ana).id).toBe(conversation.id);
    expect(store.listMessages(conversation.id).map((m) => m.role)).toEqual(['user', 'agent']);
  });

  it('barra a mensagem que passa do limite da sessão, sem chamar o modelo', async () => {
    const { store, deps } = setup([{ text: 'um' }, { text: 'dois' }, { text: 'três' }], 2);
    const conversation = getOrCreateConversation(store, ana);
    await sendEmployeeMessage(deps, ana, conversation.id, 'um');
    await sendEmployeeMessage(deps, ana, conversation.id, 'dois');
    await expect(sendEmployeeMessage(deps, ana, conversation.id, 'três')).rejects.toMatchObject({ code: 'limite' });
    expect(store.listMessages(conversation.id).filter((m) => m.role === 'user')).toHaveLength(2);
  });

  it('não deixa um funcionário escrever na conversa nem confirmar o rascunho de outro', async () => {
    const { store, deps } = setup([{ calls: [decide('abrir_chamado')] }, { calls: [draftCall] }, { text: 'Confira:' }]);
    const conversation = getOrCreateConversation(store, ana);
    const sent = await sendEmployeeMessage(deps, ana, conversation.id, 'Preciso de um teclado');
    const attachment = sent.agentMessage?.attachments[0];
    const draftId = attachment?.kind === 'draft' ? attachment.draft.id : '';
    await expect(sendEmployeeMessage(deps, carla, conversation.id, 'oi')).rejects.toBeInstanceOf(ChatError);
    await expect(confirmDraft(deps, carla, draftId)).rejects.toMatchObject({ code: 'proibido' });
  });

  it('cria o chamado só quando o funcionário confirma, e uma vez só', async () => {
    const { world, store, deps } = setup([{ calls: [decide('abrir_chamado')] }, { calls: [draftCall] }, { text: 'Confira:' }]);
    const conversation = getOrCreateConversation(store, ana);
    const before = world.repository.listByRequester({ id: 'e-ana', role: 'employee' }, 'e-ana').length;
    const sent = await sendEmployeeMessage(deps, ana, conversation.id, 'Preciso de um teclado');
    const attachment = sent.agentMessage?.attachments[0];
    const draftId = attachment?.kind === 'draft' ? attachment.draft.id : '';
    expect(world.repository.listByRequester({ id: 'e-ana', role: 'employee' }, 'e-ana')).toHaveLength(before);

    const confirmed = await confirmDraft(deps, ana, draftId);
    expect(confirmed.text).toMatch(/abri o chamado REQ-\d+/);
    await expect(confirmDraft(deps, ana, draftId)).rejects.toMatchObject({ code: 'invalida' });
    expect(world.repository.listByRequester({ id: 'e-ana', role: 'employee' }, 'e-ana')).toHaveLength(before + 1);
    // O card antigo passa a mostrar o rascunho como confirmado.
    const shown = store.listMessages(conversation.id)[1]?.attachments[0];
    expect(shown?.kind === 'draft' && shown.draft.status).toBe('confirmado');
  });

  it('mantém o rascunho pendente quando o sistema de chamados cai na hora de confirmar', async () => {
    const { world, store, deps } = setup([{ calls: [decide('abrir_chamado')] }, { calls: [draftCall] }, { text: 'Confira:' }]);
    const conversation = getOrCreateConversation(store, ana);
    const sent = await sendEmployeeMessage(deps, ana, conversation.id, 'Preciso de um teclado');
    const attachment = sent.agentMessage?.attachments[0];
    const draftId = attachment?.kind === 'draft' ? attachment.draft.id : '';
    world.down = true;
    await expect(confirmDraft(deps, ana, draftId)).rejects.toMatchObject({ code: 'indisponivel' });
    world.down = false;
    expect((await confirmDraft(deps, ana, draftId)).text).toContain('abri o chamado');
  });
});

describe('transferência para analista', () => {
  const handoffSteps: ScriptedStep[] = [
    { calls: [decide('falar_com_analista')] },
    { calls: [{ tool: 'transferir_para_analista', args: { motivo: 'pedido', resumo: 'Ana quer falar com uma pessoa sobre o INC-20311.', chamado_id: 'INC-20311' } }] },
    { text: 'Chamei um analista. Ele já recebeu o resumo.' },
    { calls: [decide('conversa')] },
    { text: 'Voltei. Em que posso ajudar?' },
  ];

  it('pausa o agent enquanto a conversa está com analista e volta quando ela é devolvida', async () => {
    const { store, deps } = setup(handoffSteps);
    const conversation = getOrCreateConversation(store, ana);
    const first = await sendEmployeeMessage(deps, ana, conversation.id, 'Quero falar com um analista');
    expect(first.conversation.status).toBe('waiting');
    expect(first.conversation.handoff?.ticketId).toBe('INC-20311');

    // Aguardando atendente: o agent não responde.
    const waiting = await sendEmployeeMessage(deps, ana, conversation.id, 'Alguém aí?');
    expect(waiting.agentMessage).toBeNull();

    takeConversation(store, rafael, conversation.id);
    analystMessage(store, rafael, conversation.id, 'Oi, Ana. Vou olhar seu notebook agora.');
    const withAnalyst = await sendEmployeeMessage(deps, ana, conversation.id, 'Obrigada');
    expect(withAnalyst.agentMessage).toBeNull();
    expect(store.getConversation(conversation.id)?.status).toBe('analyst');

    returnToAgent(store, rafael, conversation.id);
    const back = await sendEmployeeMessage(deps, ana, conversation.id, 'Mais uma dúvida');
    expect(back.agentMessage?.text).toBe('Voltei. Em que posso ajudar?');
    // O roteiro do modelo só tem dois turnos: se o agent tivesse sido chamado na pausa, a resposta acima seria outra.
    expect(store.listMessages(conversation.id).filter((m) => m.role === 'agent')).toHaveLength(2);
  });

  it('descarta a resposta do agent se um analista assume enquanto ele responde', async () => {
    const { store, deps } = setup([{ calls: [decide('abrir_chamado')] }, { calls: [draftCall] }, { text: 'Confira:' }]);
    const conversation = getOrCreateConversation(store, ana);
    const result = await sendEmployeeMessage(deps, ana, conversation.id, 'Preciso de um teclado', (event) => {
      if (event.type === 'decision') takeConversation(store, rafael, conversation.id);
    });
    expect(result.agentMessage).toBeNull();
    expect(result.conversation.status).toBe('analyst');
    expect(await store.pendingFor(conversation.id)).toBeNull();
  });

  it('só deixa responder e encerrar quem assumiu, e só analista assume', async () => {
    const { store, deps } = setup(handoffSteps);
    const conversation = getOrCreateConversation(store, ana);
    await sendEmployeeMessage(deps, ana, conversation.id, 'Quero falar com um analista');
    expect(() => takeConversation(store, carla, conversation.id)).toThrow(ChatError);
    expect(() => analystMessage(store, rafael, conversation.id, 'oi')).toThrow(ChatError);
    takeConversation(store, rafael, conversation.id);
    closeConversation(store, rafael, conversation.id);
    await expect(sendEmployeeMessage(deps, ana, conversation.id, 'oi')).rejects.toMatchObject({ code: 'encerrada' });
    // Encerrada: a próxima visita abre outra conversa.
    expect(getOrCreateConversation(store, ana).id).not.toBe(conversation.id);
  });
});

describe('sessão', () => {
  it('aceita o cookie assinado e recusa o adulterado ou vencido', () => {
    const { value } = encodeSession(ana, false, 1_000_000);
    expect(decodeSession(value, 1_000_000)?.id).toBe('e-ana');
    const [body, signature] = value.split('.');
    const forged = Buffer.from(JSON.stringify({ ...ana, id: 'e-carla', exp: 9_999_999_999 })).toString('base64url');
    expect(decodeSession(`${forged}.${signature}`, 1_000_000)).toBeNull();
    expect(decodeSession(`${body}.${signature}`, 1_000_000 + 13 * 60 * 60 * 1000)).toBeNull();
  });
});
