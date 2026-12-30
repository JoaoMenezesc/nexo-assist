import { describe, expect, it } from 'vitest';
import { addBusinessDays, addBusinessHours, classifyPriority, dueDate, findDuplicate, missingFact, slaStatus } from '../src/index.ts';
import type { Ticket } from '../src/index.ts';

/** Monta um instante no horário de Brasília. */
const brt = (iso: string) => new Date(`${iso}-03:00`);

describe('prioridade', () => {
  it('é crítica quando algo está parado para uma equipe ou para a empresa', () => {
    expect(classifyPriority({ type: 'INC', affected: 'equipe', blocked: true, deadlineToday: false }).priority).toBe('Crítica');
    expect(classifyPriority({ type: 'INC', affected: 'empresa', blocked: true, deadlineToday: false }).priority).toBe('Crítica');
  });
  it('é alta quando impede uma pessoa de trabalhar ou há compromisso no mesmo dia', () => {
    expect(classifyPriority({ type: 'INC', affected: 'eu', blocked: true, deadlineToday: false }).priority).toBe('Alta');
    expect(classifyPriority({ type: 'INC', affected: 'eu', blocked: false, deadlineToday: true }).priority).toBe('Alta');
    expect(classifyPriority({ type: 'REQ', affected: 'eu', blocked: false, deadlineToday: true }).priority).toBe('Alta');
  });
  it('é média quando atrapalha mas há alternativa', () => {
    expect(classifyPriority({ type: 'INC', affected: 'eu', blocked: false, deadlineToday: false }).priority).toBe('Média');
    expect(classifyPriority({ type: 'INC', affected: 'equipe', blocked: false, deadlineToday: false }).priority).toBe('Média');
  });
  it('é baixa para pedido sem urgência', () => {
    expect(classifyPriority({ type: 'REQ', affected: 'eu', blocked: false, deadlineToday: false }).priority).toBe('Baixa');
  });
});

describe('o que falta perguntar', () => {
  it('pergunta quem é afetado antes de tudo', () => {
    expect(missingFact({ type: 'INC', affected: null, blocked: true, deadlineToday: true })).toBe('affected');
  });
  it('não pergunta o que não muda a prioridade', () => {
    expect(missingFact({ type: 'INC', affected: 'equipe', blocked: true, deadlineToday: null })).toBeNull();
    expect(missingFact({ type: 'INC', affected: 'eu', blocked: null, deadlineToday: true })).toBeNull();
  });
  it('pergunta quando a resposta mudaria a prioridade', () => {
    expect(missingFact({ type: 'INC', affected: 'eu', blocked: false, deadlineToday: null })).toBe('deadlineToday');
    expect(missingFact({ type: 'INC', affected: 'equipe', blocked: null, deadlineToday: true })).toBe('blocked');
    expect(missingFact({ type: 'REQ', affected: 'eu', blocked: null, deadlineToday: null })).toBe('blocked');
  });
});

describe('prazos', () => {
  it('conta 4 horas úteis dentro do mesmo dia', () => {
    expect(addBusinessHours(brt('2026-10-20T09:43:00'), 4)).toEqual(brt('2026-10-20T13:43:00'));
  });
  it('passa as horas que sobram para o próximo dia útil', () => {
    // Sexta, 16h: 2 horas na sexta e 2 na segunda.
    expect(addBusinessHours(brt('2026-10-23T16:00:00'), 4)).toEqual(brt('2026-10-26T10:00:00'));
  });
  it('começa a contar na abertura quando o chamado chega fora do expediente', () => {
    expect(addBusinessHours(brt('2026-10-24T22:00:00'), 4)).toEqual(brt('2026-10-26T12:00:00'));
  });
  it('pula o fim de semana ao contar dias úteis', () => {
    // Quinta + 3 dias úteis = terça.
    expect(addBusinessDays(brt('2026-10-22T14:20:00'), 3)).toEqual(brt('2026-10-27T14:20:00'));
  });
  it('conta o prazo crítico em horas corridas, por causa do plantão', () => {
    expect(dueDate('Crítica', brt('2026-10-24T23:30:00'))).toEqual(brt('2026-10-25T00:30:00'));
  });
  it('marca como vencido o chamado aberto sem atualização além do prazo', () => {
    const base = { priority: 'Média' as const, updatedAt: brt('2026-10-15T14:20:00').toISOString() };
    expect(slaStatus({ ...base, status: 'aguardando_analista' }, brt('2026-10-21T10:00:00')).overdue).toBe(true);
    expect(slaStatus({ ...base, status: 'aguardando_analista' }, brt('2026-10-16T10:00:00')).overdue).toBe(false);
    expect(slaStatus({ ...base, status: 'resolvido' }, brt('2026-10-21T10:00:00')).overdue).toBe(false);
  });
});

describe('duplicidade', () => {
  const now = brt('2026-10-21T10:00:00');
  const ticket = (over: Partial<Ticket>): Ticket => ({
    id: 'INC-1',
    type: 'INC',
    title: 'Notebook lento após atualização do Windows',
    description: 'Lentidão geral desde a atualização.',
    category: 'Hardware',
    priority: 'Média',
    status: 'aguardando_analista',
    affected: 'eu',
    requesterId: 'e1',
    assigneeTeam: null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    resolvedAt: null,
    ...over,
  });

  it('sugere atualizar o chamado aberto sobre o mesmo problema', () => {
    const match = findDuplicate({ title: 'Notebook muito lento', description: 'Ficou lento depois da atualização do Windows', category: 'Hardware' }, [ticket({})], now);
    expect(match?.suggestion).toBe('atualizar');
  });
  it('sugere reabrir o chamado resolvido há até 7 dias', () => {
    const resolved = ticket({ id: 'INC-2', title: 'Senha do SAP bloqueada', description: 'Conta bloqueada no SAP.', category: 'Acesso', status: 'resolvido', resolvedAt: brt('2026-10-17T10:00:00').toISOString() });
    const match = findDuplicate({ title: 'SAP bloqueou minha senha de novo', description: 'Senha do SAP bloqueada outra vez', category: 'Acesso' }, [resolved], now);
    expect(match?.suggestion).toBe('reabrir');
  });
  it('ignora chamado resolvido há mais de 7 dias e chamado de outra categoria', () => {
    const old = ticket({ status: 'resolvido', resolvedAt: brt('2026-10-01T10:00:00').toISOString() });
    expect(findDuplicate({ title: 'Notebook lento', description: 'lento', category: 'Hardware' }, [old], now)).toBeNull();
    expect(findDuplicate({ title: 'Notebook lento', description: 'lento', category: 'Software' }, [ticket({})], now)).toBeNull();
  });
});
