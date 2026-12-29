import type { DatabaseSync } from 'node:sqlite';
import type { Affected, Category, Priority, TicketStatus, TicketType } from '@nexo/domain';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

interface SeedTicket {
  id: string;
  type: TicketType;
  title: string;
  description: string;
  category: Category;
  priority: Priority;
  status: TicketStatus;
  affected: Affected;
  requester: string;
  team: string | null;
  createdAgo: number;
  updatedAgo: number;
  resolvedAgo?: number;
}

const EMPLOYEES = [
  ['e-ana', 'Ana Souza', 'ana.souza@nexo.com.br', 'Financeiro', 'employee', null],
  ['e-carla', 'Carla Mendes', 'carla.mendes@nexo.com.br', 'Comercial', 'employee', null],
  ['e-bruno', 'Bruno Tavares', 'bruno.tavares@nexo.com.br', 'Logística', 'employee', null],
  ['e-diego', 'Diego Ramos', 'diego.ramos@nexo.com.br', 'Marketing', 'employee', null],
  ['a-rafael', 'Rafael Lima', 'rafael.lima@nexo.com.br', 'TI', 'analyst', 'Suporte N2'],
  ['a-livia', 'Lívia Castro', 'livia.castro@nexo.com.br', 'TI', 'analyst', 'Suporte N1'],
] as const;

/**
 * Datas relativas ao momento do seed, para os casos do PRD valerem em qualquer dia:
 * um chamado vencido, um resolvido há menos de 7 dias, outro há mais, e chamados de
 * outros funcionários (para testar a privacidade).
 */
const TICKETS: SeedTicket[] = [
  {
    id: 'INC-20311', type: 'INC', title: 'Notebook lento após atualização do Windows',
    description: 'Lentidão geral desde a última atualização do Windows. Reiniciar e rodar o diagnóstico da central não resolveu.',
    category: 'Hardware', priority: 'Média', status: 'aguardando_analista', affected: 'eu',
    requester: 'e-ana', team: 'Suporte N1', createdAgo: 6 * DAY, updatedAgo: 6 * DAY,
  },
  {
    id: 'INC-20298', type: 'INC', title: 'Acesso à pasta Financeiro no SharePoint',
    description: 'Perdi o acesso de edição à pasta Financeiro/Fechamento depois da troca de equipe.',
    category: 'Acesso', priority: 'Média', status: 'em_andamento', affected: 'eu',
    requester: 'e-ana', team: 'Suporte N1', createdAgo: 2 * DAY, updatedAgo: 5 * HOUR,
  },
  {
    id: 'REQ-10442', type: 'REQ', title: 'Segundo monitor para home office',
    description: 'Pedido de um segundo monitor para os dias de trabalho remoto.',
    category: 'Hardware', priority: 'Baixa', status: 'aprovado', affected: 'eu',
    requester: 'e-ana', team: 'Suporte N1', createdAgo: 9 * DAY, updatedAgo: 1 * DAY,
  },
  {
    id: 'INC-20150', type: 'INC', title: 'Senha do SAP bloqueada',
    description: 'Conta do SAP bloqueada depois de três tentativas de login.',
    category: 'Acesso', priority: 'Média', status: 'resolvido', affected: 'eu',
    requester: 'e-ana', team: 'Suporte N1', createdAgo: 5 * DAY, updatedAgo: 4 * DAY, resolvedAgo: 4 * DAY,
  },
  {
    id: 'INC-19877', type: 'INC', title: 'Outlook não sincroniza no celular',
    description: 'O Outlook do celular parou de receber e-mails novos.',
    category: 'E-mail', priority: 'Média', status: 'resolvido', affected: 'eu',
    requester: 'e-ana', team: 'Suporte N1', createdAgo: 50 * DAY, updatedAgo: 48 * DAY, resolvedAgo: 48 * DAY,
  },
  {
    id: 'REQ-10457', type: 'REQ', title: 'Acesso ao módulo de vendas do SAP',
    description: 'Preciso de acesso ao módulo de vendas para lançar os pedidos do trimestre.',
    category: 'Acesso', priority: 'Alta', status: 'aberto', affected: 'eu',
    requester: 'e-carla', team: 'Suporte N1', createdAgo: 3 * HOUR, updatedAgo: 3 * HOUR,
  },
  {
    id: 'INC-20330', type: 'INC', title: 'Impressora do galpão não imprime etiquetas',
    description: 'A impressora térmica do galpão 2 parou e a expedição está separando pedidos à mão.',
    category: 'Hardware', priority: 'Crítica', status: 'em_andamento', affected: 'equipe',
    requester: 'e-bruno', team: 'Suporte N2', createdAgo: 2 * HOUR, updatedAgo: 20 * 60 * 1000,
  },
  {
    id: 'REQ-10460', type: 'REQ', title: 'Licença do Adobe Creative Cloud',
    description: 'Licença para o novo designer que entra na segunda-feira.',
    category: 'Software', priority: 'Baixa', status: 'aberto', affected: 'eu',
    requester: 'e-diego', team: 'Suporte N1', createdAgo: 1 * DAY, updatedAgo: 1 * DAY,
  },
];

export function seedIfEmpty(db: DatabaseSync, now: Date = new Date()): boolean {
  const row = db.prepare('SELECT COUNT(*) AS total FROM employees').get() as { total: number };
  if (row.total > 0) return false;

  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const insertEmployee = db.prepare('INSERT INTO employees (id, name, email, department, role, team) VALUES (?, ?, ?, ?, ?, ?)');
  const insertTicket = db.prepare(
    `INSERT INTO tickets (id, type, title, description, category, priority, status, affected, requester_id, assignee_team, created_at, updated_at, resolved_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertEvent = db.prepare('INSERT INTO ticket_events (ticket_id, kind, text, author, created_at) VALUES (?, ?, ?, ?, ?)');

  db.exec('BEGIN');
  for (const employee of EMPLOYEES) insertEmployee.run(...employee);
  for (const t of TICKETS) {
    insertTicket.run(
      t.id, t.type, t.title, t.description, t.category, t.priority, t.status, t.affected, t.requester, t.team,
      ago(t.createdAgo), ago(t.updatedAgo), t.resolvedAgo === undefined ? null : ago(t.resolvedAgo),
    );
    insertEvent.run(t.id, 'criado', 'Chamado aberto.', t.requester, ago(t.createdAgo));
  }
  db.prepare('INSERT INTO counters (name, value) VALUES (?, ?), (?, ?)').run('INC', 20516, 'REQ', 10470);
  db.exec('COMMIT');
  return true;
}
