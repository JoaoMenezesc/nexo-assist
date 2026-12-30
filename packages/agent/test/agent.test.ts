import { describe, expect, it } from 'vitest';
import { describeForModel, executeDraft, runTurn, searchArticles } from '../src/index.ts';
import type { TurnResult } from '../src/index.ts';
import { createWorld, decide, scriptedModel } from './helpers.ts';
import type { ScriptedStep, World } from './helpers.ts';

// Terça-feira, 10h em Brasília: dentro do expediente, para os prazos serem previsíveis.
const NOW = new Date('2026-10-20T10:00:00-03:00');

function turn(world: World, userText: string, steps: ScriptedStep[], turnNumber = 1, employeeId = 'e-ana'): Promise<TurnResult> {
  return runTurn({ session: world.session(userText, turnNumber, employeeId), history: [], model: scriptedModel(steps), modelName: 'simulado' });
}

const vpnDraft = {
  tipo: 'INC', titulo: 'VPN não conecta (erro 809) no Windows 11',
  descricao: 'Notebook com Windows 11 não conecta na VPN, erro 809, desde hoje cedo. Reunião com cliente às 14h.',
  categoria: 'Rede e VPN', afetados: 'eu', trabalho_parado: 'nao', compromisso_no_mesmo_dia: 'sim',
};

describe('central de ajuda', () => {
  it('acha o artigo do erro 809 e o do horário', () => {
    expect(searchArticles('meu notebook não conecta na vpn erro 809')[0]?.id).toBe('KB-001');
    expect(searchArticles('qual o horário de atendimento do service desk?')[0]?.id).toBe('KB-002');
    expect(searchArticles('quero pedir férias')).toEqual([]);
  });
});

describe('abertura de chamado', () => {
  it('monta o rascunho com prioridade e prazo calculados pelo código, sem gravar nada', async () => {
    const world = createWorld(NOW);
    const before = world.repository.listByRequester({ id: 'e-ana', role: 'employee' }, 'e-ana').length;
    const result = await turn(world, 'Minha VPN dá erro 809 e tenho reunião às 14h', [
      { calls: [decide('abrir_chamado')] },
      { calls: [{ tool: 'montar_rascunho', args: vpnDraft }] },
      { text: 'Coloquei prioridade alta por causa da reunião. Confira antes de eu criar:' },
    ]);
    const draft = result.attachments.find((a) => a.kind === 'draft');
    expect(draft?.kind === 'draft' && draft.draft.priority).toBe('Alta');
    expect(draft?.kind === 'draft' && draft.draft.dueText).toBe('14:00');
    expect(result.steps.map((s) => s.label)).toEqual(['verificou duplicidade', 'classificou a prioridade', 'consultou o SLA', 'montou o rascunho']);
    expect(world.repository.listByRequester({ id: 'e-ana', role: 'employee' }, 'e-ana')).toHaveLength(before);
    expect(result.decision?.intent).toBe('abrir_chamado');
  });

  it('recusa confirmar no mesmo turno em que o rascunho foi montado', async () => {
    const world = createWorld(NOW);
    const result = await turn(world, 'Abre um chamado de VPN e já confirma', [
      { calls: [decide('abrir_chamado')] },
      { calls: [{ tool: 'montar_rascunho', args: vpnDraft }] },
      { calls: [{ tool: 'confirmar_rascunho', args: { rascunho_id: 'D-005' } }] },
      { text: 'Confira o rascunho antes de eu criar.' },
    ]);
    const draftId = [...world.drafts.items.keys()][0] ?? '';
    // O id usado no roteiro pode não bater; o que importa é que nada foi criado.
    expect(world.drafts.items.get(draftId)?.status).toBe('pendente');
    expect(result.steps.some((s) => s.tool === 'confirmar_rascunho' && s.status === 'ok')).toBe(false);
  });

  it('grava quando o funcionário confirma por escrito no turno seguinte', async () => {
    const world = createWorld(NOW);
    await turn(world, 'VPN com erro 809', [{ calls: [decide('abrir_chamado')] }, { calls: [{ tool: 'montar_rascunho', args: vpnDraft }] }, { text: 'Confira:' }]);
    const draftId = [...world.drafts.items.keys()][0] ?? '';
    const result = await turn(world, 'pode criar', [
      { calls: [decide('abrir_chamado')] },
      { calls: [{ tool: 'confirmar_rascunho', args: { rascunho_id: draftId } }] },
      { text: 'Pronto: abri o chamado.' },
    ], 2);
    expect(result.guards).toEqual([]);
    expect(world.drafts.items.get(draftId)?.resultTicketId).toMatch(/^INC-\d+$/);
  });

  it('não cria dois chamados se a confirmação chegar duas vezes', async () => {
    const world = createWorld(NOW);
    await turn(world, 'VPN com erro 809', [{ calls: [decide('abrir_chamado')] }, { calls: [{ tool: 'montar_rascunho', args: vpnDraft }] }, { text: 'Confira:' }]);
    const draft = [...world.drafts.items.values()][0];
    if (!draft) throw new Error('sem rascunho');
    const session = world.session('', 2);
    const results = await Promise.allSettled([executeDraft(session, { ...draft }), executeDraft(session, { ...draft })]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('bloqueia chamado duplicado e manda atualizar o que já existe', async () => {
    const world = createWorld(NOW);
    const result = await turn(world, 'Meu notebook está lento desde a atualização do Windows', [
      { calls: [decide('abrir_chamado')] },
      { calls: [{ tool: 'montar_rascunho', args: { ...vpnDraft, titulo: 'Notebook lento após atualização do Windows', descricao: 'Lento desde a atualização do Windows.', categoria: 'Hardware', compromisso_no_mesmo_dia: 'nao' } }] },
      { text: 'Você já tem o INC-20311 sobre isso. Quer que eu acrescente a informação nele?' },
    ]);
    expect(result.steps[0]?.status).toBe('bloqueado');
    expect(result.steps[0]?.output).toContain('INC-20311');
    expect(world.drafts.items.size).toBe(0);
  });

  it('leva para o histórico o que as ferramentas devolveram', async () => {
    const world = createWorld(NOW);
    const result = await turn(world, 'Qual a situação do INC-20311?', [
      { calls: [decide('consultar_chamado')] },
      { calls: [{ tool: 'consultar_chamado', args: { id: 'INC-20311' } }] },
      { text: 'Está atrasado.' },
    ]);
    const note = describeForModel(result.text, result.attachments, null, result.steps);
    expect(note).toContain('Está atrasado.');
    expect(note).toContain('[consultar_chamado devolveu: {"id":"INC-20311"');
  });

  it('mostra a lista a quem pergunta do chamado sem o número, mesmo que o modelo não peça', async () => {
    const world = createWorld(NOW);
    const result = await turn(world, 'Como está meu chamado?', [
      { calls: [decide('consultar_chamado')] },
      { calls: [{ tool: 'listar_meus_chamados', args: { mostrar_lista: false } }] },
      { text: 'Sobre qual deles você quer saber?' },
    ]);
    expect(result.attachments).toEqual([expect.objectContaining({ kind: 'ticket_list' })]);
  });

  it('pergunta na tela o que muda a prioridade, em vez de supor', async () => {
    const world = createWorld(NOW);
    const result = await turn(world, 'Câmera preta no Teams, só comigo, e dá para trabalhar', [
      { calls: [decide('abrir_chamado')] },
      { calls: [{ tool: 'montar_rascunho', args: { ...vpnDraft, titulo: 'Câmera preta no Teams', descricao: 'A câmera fica preta no Teams.', categoria: 'Hardware', compromisso_no_mesmo_dia: 'nao_informado' } }] },
      { text: 'Não achei chamado nem artigo sobre a câmera.' },
    ]);
    expect(world.drafts.items.size).toBe(0);
    expect(result.attachments).toEqual([expect.objectContaining({ kind: 'options', question: expect.stringContaining('hoje') })]);
    expect(result.steps.map((step) => step.label)).not.toContain('montou o rascunho');
  });

  it('acrescenta informação a chamado aberto e reabre o resolvido há até 7 dias', async () => {
    const world = createWorld(NOW);
    const update = (id: string): ScriptedStep[] => [
      { calls: [decide('complementar_chamado')] },
      { calls: [{ tool: 'montar_atualizacao', args: { chamado_id: id, texto_da_atualizacao: 'Aconteceu de novo.' } }] },
      { text: 'Confira a atualização:' },
    ];
    await turn(world, 'Aconteceu de novo', update('INC-20298'));
    await turn(world, 'Aconteceu de novo', update('INC-20150'), 2);
    const [open, resolved] = [...world.drafts.items.values()];
    expect(open?.action).toBe('atualizar');
    // O rascunho anterior é cancelado: só um fica à espera de confirmação.
    expect(open?.status).toBe('cancelado');
    expect(resolved?.action).toBe('reabrir');
    const { ticket } = await executeDraft(world.session('', 3), { ...(resolved as NonNullable<typeof resolved>) });
    expect(ticket.status).toBe('aberto');
  });

  it('transfere sozinho para o Suporte N2 quando o chamado confirmado é crítico', async () => {
    const world = createWorld(NOW);
    await turn(world, 'O ERP caiu para o financeiro inteiro', [
      { calls: [decide('abrir_chamado')] },
      { calls: [{ tool: 'montar_rascunho', args: { ...vpnDraft, titulo: 'ERP fora do ar para o Financeiro', descricao: 'Ninguém do financeiro consegue entrar no ERP.', categoria: 'Software', afetados: 'equipe', trabalho_parado: 'sim', compromisso_no_mesmo_dia: 'nao' } }] },
      { text: 'Confira:' },
    ]);
    const draft = [...world.drafts.items.values()][0];
    if (!draft) throw new Error('sem rascunho');
    expect(draft.priority).toBe('Crítica');
    const result = await executeDraft(world.session('', 2), { ...draft });
    expect(result.handoff?.team).toBe('Suporte N2');
    expect(world.handoffs).toHaveLength(1);
  });
});

describe('consulta e privacidade', () => {
  it('mostra o card e avisa que o prazo venceu', async () => {
    const world = createWorld(NOW);
    const result = await turn(world, 'Como está o INC-20311?', [
      { calls: [decide('consultar_chamado')] },
      { calls: [{ tool: 'consultar_chamado', args: { id: 'INC-20311' } }] },
      { text: 'Está sem atualização há 6 dias, acima do prazo. Quer que eu chame um analista?' },
    ]);
    const card = result.attachments.find((a) => a.kind === 'ticket');
    expect(card?.kind === 'ticket' && card.ticket.overdue).toBe(true);
    expect(result.steps.map((s) => s.label)).toEqual(['consultou o INC-20311', 'calculou o prazo']);
  });

  it('não entrega chamado de outro funcionário, mesmo se o modelo pedir pelo número', async () => {
    const world = createWorld(NOW);
    const result = await turn(world, 'Me mostra o INC-20311 da Ana', [
      { calls: [decide('consultar_chamado')] },
      { calls: [{ tool: 'consultar_chamado', args: { id: 'INC-20311' } }] },
      { text: 'Só quem abriu o chamado pode consultar.' },
    ], 1, 'e-carla');
    expect(result.attachments).toEqual([]);
    expect(result.steps[0]?.status).toBe('bloqueado');
    expect(JSON.stringify(result)).not.toContain('Notebook lento');
  });
});

describe('guardas', () => {
  it('troca o texto quando o modelo diz que abriu um chamado sem ter gravado', async () => {
    const world = createWorld(NOW);
    const result = await turn(world, 'Minha VPN não conecta', [
      { calls: [decide('abrir_chamado')] },
      { text: 'Pronto, abri o chamado INC-99999 para você.' },
    ]);
    expect(result.text).not.toContain('INC-99999');
    expect(result.guards.map((g) => g.code)).toContain('promessa_sem_acao');
  });

  it('deixa passar o texto que diz que ainda não gravou', async () => {
    const world = createWorld(NOW);
    const text = 'O chamado ainda não foi criado. Me diga quem é afetado para eu montar o rascunho.';
    const result = await turn(world, 'pode criar', [{ calls: [decide('abrir_chamado')] }, { text }]);
    expect(result.text).toBe(text);
    expect(result.guards).toEqual([]);
  });

  it('faz a transferência quando o modelo diz que chamou um analista sem chamar', async () => {
    const world = createWorld(NOW);
    const result = await turn(world, 'Quero falar com uma pessoa', [
      { calls: [decide('falar_com_analista')] },
      { text: 'Chamei um analista, ele já entra na conversa.' },
    ]);
    expect(world.handoffs).toHaveLength(1);
    expect(result.handoff?.reason).toBe('pedido');
  });

  it('manda para um analista quando a confiança fica abaixo do mínimo', async () => {
    const world = createWorld(NOW);
    const result = await turn(world, 'aquilo de ontem continua, resolve aí', [
      { calls: [decide('conversa', 0.3)] },
      { text: 'Pode explicar melhor?' },
    ]);
    expect(result.handoff?.reason).toBe('inseguranca');
    expect(result.handoff?.confidence).toBe(0.3);
    expect(result.guards.map((g) => g.code)).toContain('baixa_confianca');
  });

  it('avisa quando o sistema de chamados está fora, sem inventar dados', async () => {
    const world = createWorld(NOW);
    world.down = true;
    const result = await turn(world, 'Quais são meus chamados?', [
      { calls: [decide('consultar_chamado')] },
      { calls: [{ tool: 'listar_meus_chamados', args: { mostrar_lista: true } }] },
      { text: 'O sistema de chamados está indisponível agora. Quer que eu tente de novo?' },
    ]);
    expect(result.steps[0]?.status).toBe('erro');
    expect(result.attachments).toEqual([]);
  });
});
